/**
 * 任务动作（宿主无关）
 * =====================
 *
 * 🔴 这个文件修的是一个**真实的架构违规**，不是"顺手整理"。
 *
 * ADR-0003 §2.1 说业务逻辑必须在 `packages/` 里。但"新建任务"到底是哪些字段、
 * "完成"是写 `completedAt` 还是 `completed`、软删除该发 `DEL` 还是改标志位 ——
 * 这些**全是产品语义**，而它们原本在应用壳里各写了一份：
 *
 *   apps/web/src/features/tasks/store.ts   7 处 op 构造
 *   apps/node-host/src/host.ts             3 处 op 构造
 *
 * 两边的行为**已经不一致了**（例如 entityId 的生成方式），而且移动端落地
 * 就会变成第三份。分歧本身不一定立刻出 bug，但它保证了**同一个操作在不同
 * 平台上产生不同的 op** —— 而这正是同步系统里最难查的一类问题：
 * 两台设备看起来在做同一件事，op 日志里却不是同一种东西。
 *
 * 所以：**op 的构造只有这里一份。** 宿主的 UI 层只负责收集用户输入并调用它。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 两个不能改的细节（都是踩过的坑，不是风格偏好）：
 *
 * 1. **"完成"用 `completedAt` 的有无表示，不另设 `completed` 布尔。**
 *    两个字段必然会在某个路径上不一致，而那时没有"对的"那个。
 *
 * 2. **清除类字段要写 `null`，不能写 `undefined`。**
 *    `undefined` 会被 `JSON.stringify` 丢掉，于是载荷里那个键**根本不存在**，
 *    对端收到后既不会设置也不会清除 —— 「取消完成」/「清除截止时间」在另一端
 *    **静默失效**（本地看起来是对的，因为本地状态还留着旧值）。
 *    reducer 负责把 `null` 变成真正的字段删除。
 * ─────────────────────────────────────────────────────────────────────────
 */

import {
  MAX_DURATION_MINUTES,
  MIN_DURATION_MINUTES,
  Priority,
  byCreatedAtOrder,
  byPinnedFirst,
  isAbandoned,
  dueLocalDateOf,
  isLive,
  isValidRecurrenceRule,
  trashedIn,
  nextAfterCompletion,
  nextOccurrence,
  normalizeExDates,
  withExDate,
  parseLocalDate,
  startOfDay,
  toLocalDate,
  today,
  validateNewChildPosition,
  validateParentChange,
  appendChecklistItem,
  updateChecklistItemText as checklistSetText,
  removeChecklistItem as checklistRemoveItem,
  toggleChecklistItem as checklistToggleItem,
  reorderChecklistItem as checklistReorderItem,
  setChecklistItemReminder as checklistSetReminder,
  shouldAutoCompleteFromChecklist,
  type QuadrantTaskPatch,
  type Task,
} from '@heyta/domain';
import { repeatPresetRule, type RepeatPresetId } from './repeat-presets.js';
import { trackProductEvent } from './product-events.js';
import { createReminderActions } from './reminder-actions.js';
import type { MaterializedState, OpIntent } from '@heyta/op-log';
import type { EntityType } from '@heyta/shared-schema';
import { OpType } from '@heyta/sync-core';

import { newTaskId } from './ids.js';
import { clampDurationMinutes } from './ai-duration.js';
import { writeDurationIntoNote } from './duration-note.js';
/**
 * 🔴 任务完成一个**重复**任务时，它的提醒要跟着新的截止走
 * （见 `reminder-actions.ts` 里那个函数的文件头）。
 *
 * ⚠️ 这**不构成运行时循环依赖**：`reminder-actions.ts` 对 `./actions.js` 的引用是
 * `import type`（编译后被抹掉），所以运行时只有一条边 `actions → reminder-actions`。
 */
import { planRepeatReminderUpdates } from './reminder-actions.js';
import { mergeChecklistIntoNote } from './ai-breakdown.js';
import { createTaskPlanner, noteWithoutDependency, retainedDependencies } from './task-planning.js';

/**
 * 动作层需要引擎能力的最小面。
 *
 * 刻意**不用**具体的 `OpLogEngine` 类型：动作层只该知道"我能派发 intent、
 * 我能读状态"。收窄接口让这个文件能在不搭起整个引擎的情况下被测试，
 * 也让它不可能不小心绕开 op-log 去改状态（它压根没有 `setState`）。
 */
export interface ActionContext {
  dispatch(intent: OpIntent): Promise<unknown>;
  /** Run a synchronous state-dependent decision inside the op-log queue. */
  dispatchChecked?<T>(
    build: (state: MaterializedState) => { intent?: OpIntent; value: T },
  ): Promise<T>;
  getState(): MaterializedState;
}

/** 建任务时可覆盖的字段。与 `addTask` 的 `over` 参数同义。 */
export interface NewTaskFields {
  priority?: Priority;
  dueDate?: number;
  dueDateLocal?: string;
  projectId?: string;
  important?: boolean;
  /**
   * 备注（Markdown）。
   *
   * 🔴 **字段名是 `note`（单数），必须与 `Task.note` 一致。**
   * 这里曾经叫 `notes` —— 而 `payload: { title, priority, ...over }` 会把它
   * **原样**写成载荷里的 `notes` 字段。实测确认：`create(t, { notes: 'x' })` 之后
   * `task.note === undefined`、`task.notes === 'x'`。
   * 也就是说这条备注**会同步到每一台设备，而没有任何视图读得到它**
   * （视图读的是 `Task.note`）—— 数据没丢，但那和丢了没区别。
   *
   * 这正是 AGENTS.md #20 的形状：字段名差一个字母，静默失效，不报错。
   * ⚠️ **拦住改名的不是测试，是 `typecheck`**（接口字段名，`TS2561`）；
   * `repeat-actions.spec.ts` 里那条测试守的是**运行时落点**（载荷键 → `Task` 字段）。
   * 别把功劳记错 —— 我最初就写成了"测试会红"，实测它是绿的。
   */
  note?: string;
  dependencyRefs?: Task['dependencyRefs'];
  /**
   * 排期起点（epoch ms，ADR-0043）。「点空白建任务带日期」（goal §3.2 手势 4）
   * 的落点：既有建任务 op **带上日期字段**，一次 CRT 完成、不 fan-out。
   */
  startDate?: number;
  startDateLocal?: string;
  /**
   * 时间段的**时长**（分钟），与 `startDate` 成对（ADR-0043）。
   *
   * 捕获框的「时间段」（S7）一次 Create op 带上 `startDate + durationMinutes`，
   * 与时间线拖拽（`setSchedule`）落到同一对字段 —— 两条路径共用一份时间线投影，
   * 不会"拖出来的有起止、捕获出来的只有起点"。
   *
   * ⚠️ 字段名必须与 `Task.durationMinutes` 逐字一致（`entities.ts:344`）：
   * `create` 把 `over` 原样铺进载荷，差一个字母就会写进一个没人读的字段
   * （`note`/`notes` 血案，见 `repeat-actions.spec.ts` 的运行时落点断言）。
   * 可选、省略即"不带这个字段"（不是写成 undefined）。
   */
  durationMinutes?: number;
  /**
   * 重复**预设**（S6）：`daily | weekly | weekdays | monthly | yearly`。
   *
   * 🔴 它**不是** `Task` 字段，不会被原样写进载荷。`create()` 会把它派生成
   * `repeatRule`（RRULE 串）+ `repeatDtstart`（锚点）两个 `Task` 字段再落库 ——
   * 派生的锚点语义与 {@link setRepeat} **同源**：已有截止日就用它，否则用今天并补上截止日。
   * 这样"捕获时勾一个重复"与"事后在详情里设重复"落成同一对字段，不出现"有规则没锚点"的半截任务。
   */
  repeatPreset?: RepeatPresetId;
  /**
   * 标签 id 列表（③）：创建时随同一条 Create op 落到 `Task.tagIds`。
   *
   * 🔴 `create()` 会对它**去重 + 校验存在性**（与 `setTags` 同源）——写进悬空 id
   * 会让任务上挂一个任何视图都查不到的标签。空数组写成 `null`（与 `setTags` 一致）。
   */
  tagIds?: string[];
  /**
   * 提醒（S6）：相对截止时间的提前量（ms）。**需有 `dueDate`**，否则 `create()` 抛错
   * （不静默建一条莫名其妙的绝对提醒）。提醒是独立 `Reminder` 实体 ⇒ `create()` 会在
   * 任务 Create op 之后补一条 Reminder Create op（**两条 op / 两个实体**，不是拆一个意图）。
   */
  reminderOffsetMs?: number;
}

/** Fields accepted by the local API's single-task detail patch. */
export interface TaskDetailsPatch {
  title?: string;
  priority?: Priority;
  /** Presence means set/clear dueDate; omission leaves it unchanged. */
  dueDate?: number;
  completed?: boolean;
  /**
   * 指派人（ADR-0062 决策 7 / ADR-0088）。**存在即设/清**：字符串 = 指派给该成员 id；
   * `null` = 清除指派（个人任务缺席 = 未指派）。语义只对共享清单内的任务有意义。
   * 省略 = 不动这一格。
   */
  assigneeUserId?: string | null;
}

export interface TaskActionsOptions {
  /**
   * 时间源。默认 `Date.now`。
   *
   * 可注入的理由与 `OpLogEngine.now` 相同：`completedAt` 是**写进载荷的数据**，
   * 不是日志元数据；若它来自真实时钟而引擎用注入时钟，测试里两者会不一致，
   * 于是"完成时间"这类断言只能靠容忍误差 —— 那等于没断言。
   */
  now?: () => number;
  /**
   * 实体 id 生成器。默认 `newTaskId()`。
   *
   * 可注入的理由和 `now` 一样，但更硬：**不注入就没法稳定地断言顺序**。
   * 列表按 (createdAt, id) 排序，而 id 是随机的 —— 三条随机 id 恰好已经是
   * 升序的概率是 1/6，于是"排序真的生效了吗"这类断言会**随机变红**。
   * 一个随机失败的测试比没有测试更糟：它教人忽略红色。
   */
  newTaskId?: () => string;
}

/**
 * 完成动作的可选幂等上下文。
 *
 * 只有系统小组件 drain 会传 receipt；普通界面调用保持原有语义。
 */
export interface TaskCompletionOptions {
  widgetReceipt?: string;
}

export interface TaskActions {
  /**
   * 新建任务。返回新实体 id。
   *
   * 空标题**抛错**而不静默忽略：这个 API 的调用方是程序（测试、CLI、脚本），
   * 静默返回会让调用方以为建成功了。UI 层要"用户按了空回车就什么都不做"，
   * 应当自己在调用前判断 —— 那是**交互**决策，不是**数据**决策。
   */
  create(title: string, over?: NewTaskFields): Promise<string>;

  /**
   * 在 `parentId` 下**新建一条子任务**（详情面板里就地添加走的就是这里）。
   *
   * 🔴 **一条 op，不是「create + setParent」两条。**
   * 挂一个子任务是一个用户意图。拆两条的后果是中间态可被看见：新任务会先以
   * **顶级任务**的身份出现在列表里；而如果随后那条 `setParent` 被拒（超深 /
   * 超子数），它就**永久留成一条多余的顶级任务** —— op-log 没有"撤回上一条 op"
   * 这回事，界面只能提示失败，脏数据却已经写下去了。
   * `CREATE` 载荷里直接带 `parentId` 则要么成立、要么一条都没写。
   *
   * ⚠️ **上限校验在这个动作里，不在界面里**：`NewTaskFields` 刻意**没有** `parentId`
   * 字段，就是为了不让 `create(title, {parentId})` 成为一条绕过
   * `MAX_SUBTASK_DEPTH` / `MAX_SUBTASK_CHILDREN` 的后门路径。
   * 校验用领域层的 `validateNewChildPosition` —— 四端必须给同一个答案（§3.5）。
   *
   * 产品语义（住在这里）：子任务**继承父所在的清单**。不继承的话，
   * 「在项目里加一个子任务」会把子任务丢进收集箱，而它在项目视图里不再出现 ——
   * 用户看到的就是"加完就不见了"。父在收集箱时，子任务也在收集箱。
   *
   * 失败时 `throw`，原因串与 `setParent` 用同一份词表（`parent_not_found` /
   * `depth_exceeded` / `children_exceeded`），因为界面走的是同一张
   * 「原因 → 人话」映射表（`packages/ui/src/subtasks/model.ts`）。
   */
  createSubtask(parentId: string, title: string): Promise<string>;

  /** 改标题。 */
  rename(entityId: string, title: string): Promise<void>;
  /** 显式设置完成态（幂等，不像 `toggle` 依赖当前状态）。 */
  setCompleted(entityId: string, completed: boolean, options?: TaskCompletionOptions): Promise<void>;
  /** 批量设置完成态：一个用户意图、一个带 entityIds 的 BATCH op。 */
  bulkSetCompleted(entityIds: readonly string[], completed: boolean): Promise<void>;
  /** 在完成/未完成之间切换。 */
  toggleCompleted(entityId: string): Promise<void>;
  /** 软删除（发 `DEL` op，由 reducer 转成墓碑 `deletedAt`）。 */
  remove(entityId: string): Promise<void>;
  /** 批量软删除：一个用户意图、一个 BATCH op。 */
  bulkRemove(entityIds: readonly string[]): Promise<void>;
  /** 撤销一批软删除：一个反向 BATCH op。 */
  bulkRestore(entityIds: readonly string[]): Promise<void>;
  /**
   * 从回收站恢复。
   *
   * ═════════════════════════════════════════════════════════════════════
   * 🔴 **为什么是"写一条新 op 覆盖"，而不是"清墓碑"或"只改本地状态"。**
   *
   * 1. **必须发 op。** 只把本地的 `deletedAt` 抹掉，另一台设备回放不到任何东西，
   *    它那边条目仍是删除状态 —— 而且下次同步会把墓碑再推回来。
   *    这就是"本地生效了但没同步"的那半个 bug（op-log 纪律，§3.4）。
   *
   * 2. **发的是一条普通 `UPD`，payload 是 `{ deletedAt: null }`。**
   *    reducer 早有约定：**载荷里某个键为 `null` = 显式清除该字段**
   *    （见 `op-log/src/state.ts` 的 `toDelete`）。于是 `deletedAt` 真的消失、
   *    条目回到存活状态。**不需要新的 op 类型、不需要改 reducer、不需要
   *    bump schema** —— 老客户端回放同一条 `UPD` 会得到**逐字相同**的结果
   *    （`null` → 删字段是既有语义），这就是可加性/向前兼容。
   *
   *    反过来，"清墓碑"（真去删 op-log 里那条 DEL / 删实体记录）做不到同步：
   *    op-log 是只追加的事实日志，删掉一条本地事实不会让别的设备也删；
   *    而"写一个 `deleted: false` 之类的布尔"会引入**第二个删除真相来源**，
   *    两个字段迟早不一致 —— 与 `completedAt` 不设 `completed` 布尔同一条理由。
   *
   * 3. **原字段全都在。** DELETE 分支只往墓碑上盖 `deletedAt` / `updatedAt` /
   *    时钟（`{ ...existing, deletedAt }`），标题、备注、清单、标签、日期、
   *    重复规则**一个都没丢**。所以恢复能把它们全部还原 —— 见
   *    `trash-actions.spec.ts` 里逐字段的断言。
   * ═════════════════════════════════════════════════════════════════════
   *
   * 已经彻底删除（`purgedAt` 存在）的条目**拒绝恢复**：那是不可逆的。
   * 本来就没被删除时**不发 op**（没有用户意图要落库，发空 op 只是噪声），
   * 并**返回 `false`** —— 与便签/清单/习惯那三类的 `restore*()` 同一个形状。
   * 🔴 `false` 不是失败，是"没产生 op"：它区分的是"写了新事实"与"已经是那个状态"，
   * 所以宿主可以照它说不同的话（CLI 就是第一个消费者）。
   */
  restore(entityId: string): Promise<boolean>;
  /**
   * 彻底删除（purge）—— 回收站里的**不可逆**动作。
   *
   * 发一条 `UPD`，写入可加性标记 `purgedAt`（见 `EntityBase.purgedAt`）：
   *   - 回收站按 `purgedAt` 过滤，所以它从这里消失；
   *   - `deletedAt` **保留** —— 墓碑不能被清掉，否则离线端会把它当成
   *     "从未删除"又同步回来；
   *   - `restore()` 从此拒绝它，因此对用户而言是真的不可恢复。
   *
   * 🔴 **对依赖诚实**：这**不**抹掉 op-log 里的历史载荷（只追加的日志），
   * 也不是加密擦除。它关闭的是"恢复"这条路，以及"回收站里继续看得到"。
   * 真要物理擦除需要协议级支持，不在本轮范围。
   *
   * 只能对**已软删除**的条目用：对一条活着的任务发 purge 会让它在
   * 没有任何墓碑的情况下从视图里消失，而离线端完全不知道发生过什么。
   *
   * 已经彻底过就**返回 `false`** 且不重复写 op（同 `restore()` 那一格）。
   */
  purge(entityId: string): Promise<boolean>;
  setPriority(entityId: string, priority: Priority): Promise<void>;
  /** 一次 AI 取舍 = 一条 BATCH op；每条任务可以有不同优先级。 */
  bulkSetPriorities(entries: readonly { id: string; priority: Priority }[]): Promise<void>;
  /** 四象限的"重要"维度。 */
  setImportant(entityId: string, important: boolean): Promise<void>;
  /**
   * 置顶 / 取消置顶（写 `Task.pinnedAt`，见
   * [ADR-0083](../../../docs/adr/0083-task-abandonment-fifth-state-and-share-boundary.md) §3.2）。
   *
   * 🔴 置顶**只改同一分组内的顺序**，不改排程 —— 这一条判断住在这里，
   * 不许由各宿主在渲染时自己排。
   */
  setPinned(entityId: string, pinned: boolean): Promise<void>;
  /** 手动拖拽排序：写 `Task.order`（一次拖动 = 一条 op）。 */
  setOrder(entityId: string, order: number): Promise<void>;
  /**
   * 放弃 / 恢复（写 `Task.abandonedAt`，任务的第五个独立状态，
   * 见 [ADR-0083](../../../docs/adr/0083-task-abandonment-fifth-state-and-share-boundary.md) §3.1）。
   *
   * 🔴 它**不碰** `completedAt`：放弃的任务不计入完成率，也不该被"完成即推进"顺移。
   * ⚠️ 默认列表出口不含已放弃那一层归 list 分裂（ADR-0048 I5），不在本方法里判。
   */
  setAbandoned(entityId: string, abandoned: boolean): Promise<void>;
  /** Validate and write task details as one UPDATE op. */
  patchDetails(entityId: string, patch: TaskDetailsPatch): Promise<void>;
  /**
   * **一次拖放 = 一条 op。**
   *
   * 拖进某个象限同时决定"重要"和"紧急"两件事，而紧急是从 `dueDate` 推导的 ——
   * 所以一个拖放意图天然要写两个字段。
   *
   * 🔴 **为什么不能拆成 `setImportant` + `setDueDate` 两次调用**：
   *   - 那是**两条 op**，而 AGENTS.md §3.4 要求"一个用户意图 = 一个 op"；
   *   - 更糟的是**中间态是可见的**：第一秒"重要但截止时间还没改"，
   *     如果这时同步或崩溃，用户会得到一个"改了一半"的任务。
   *     `apps/web` 的 `QuadrantBoard` 原来就是这么写的，注释还写着
   *     "一次操作 = 一条 op"，而代码是两次 `await`。
   *
   * 投放计划由领域层的纯函数 `planQuadrantDrop` 算出来 —— 那是产品语义，
   * 有穷举测试（4 象限 × 3 种截止时间状态）。这里只负责**原子地写下去**。
   */
  setQuadrantDrop(entityId: string, plan: QuadrantTaskPatch): Promise<void>;
  /** 整组覆盖子项清单（id 缺失则生成）。一意图一 op。 */
  setChecklist(
    entityId: string,
    items: readonly { id?: string; text: string; done?: boolean }[],
  ): Promise<void>;
  /** 追加一条子项，返回新条目 id。 */
  addChecklistItem(entityId: string, text: string): Promise<string>;
  /** 改某一条的文本。 */
  updateChecklistItemText(entityId: string, itemId: string, text: string): Promise<void>;
  /** 删某一条。 */
  removeChecklistItem(entityId: string, itemId: string): Promise<void>;
  /** 勾选/取消；子项全勾时按 `shouldAutoCompleteFromChecklist` **原子地**把父任务置完成。 */
  toggleChecklistItem(entityId: string, itemId: string, done: boolean): Promise<void>;
  /** 把某一条移到 `toIndex`（越界夹取）。 */
  reorderChecklistItem(entityId: string, itemId: string, toIndex: number): Promise<void>;
  /**
   * 设 / 清某一条**检查项**自己的提醒时刻（epoch ms；`undefined` = 清除）。
   *
   * 🔴 这是**检查项级**提醒，不是任务级 `REMINDER` 实体（见 `entities.ts`
   * 的 `TaskChecklistItem.reminderAt`）。它内联在 `Task.checklist` 里 ⇒
   * 写它是**一条 TASK `UPD`**（一意图一 op），与"勾选 / 改字"同一条通道。
   *
   * 失败在写之前 `throw`：任务不存在、条目不存在、或时刻不是正整数 epoch ms。
   * "这一刻在不在过去 / 太远"由宿主用 `reminderRejection` 判（这里只有数据搬运）。
   */
  setChecklistItemReminder(
    entityId: string,
    itemId: string,
    reminderAt: number | undefined,
  ): Promise<void>;
  /** 传 `undefined` 表示清除截止时间（会写成 `null`，见文件头第 2 条）。 */
  setDueDate(entityId: string, dueDate: number | undefined, dueDateLocal?: string): Promise<void>;
  /**
   * 顺延：把**逾期**任务的截止时间推到**今天**，保留原来的时刻
   * （"昨天 09:00 逾期" → "今天 09:00"）。滴答的分组「顺延」就是这个语义。
   *
   * 🔴 **"推到哪、保不保留时刻"是产品语义**，所以它住在这里而不是界面里 ——
   * 界面只说"用户要顺延这一条"。写成 `setDueDate(id, 今天零点)` 那种
   * 界面自己算日期的形状，下一端抄第二遍时就会有一端丢掉时刻。
   *
   * 幂等边界（都不产生 op，直接 return）：
   *   - 任务不存在或已删除（`taskOf` 过滤）；
   *   - 没有截止时间 —— 没有日期就无所谓"延"；
   *   - 已完成 —— 完成的任务不该被改日期；
   *   - **不逾期**（截止在今天或未来）—— "顺延到今天"对它们是倒退。
   *     界面上的按钮只出现在逾期分组头，但动作层不信任这一点：
   *     按钮会过时（同步刚把任务改成非逾期，列表还没重渲染），
   *     让动作层把"只能顺延逾期任务"钉死才是真的钉死。
   */
  postponeToToday(entityId: string): Promise<void>;
  /**
   * 排期（时间线 P2，[ADR-0043](../docs/adr/0043-timeline-p2-task-start-date-duration.md)）。
   *
   * 🔴 **一次拖放意图 = 一条 op**，与 `setQuadrantDrop` 同一条纪律：
   * 「泳道拖上轴」「拖条移动」「拖边改时长」在界面上是三种手势，
   * 但它们都是"写这个任务的时间坐标"这一个意图 —— 拆成多次调用就会产生
   * 中间态可见的半截排期（那条注释里的"改了一半"事故在排期面上会重演）。
   *
   * 🔴 **「字段在不在对象里」是有语义的**（与整组覆盖的 `setTags` 相反）：
   *   - `{ startDate }` —— 移动：只改起点，**时长不动**；
   *   - `{ durationMinutes }` —— 改时长：起点不动；
   *   - `{ startDate, durationMinutes }` —— 从泳道拖上轴：一次定两个；
   *   - `{ startDate: undefined }` —— 显式清除该字段（写成 `null`，老约定）。
   *   没有出现在对象里的字段**绝不进 payload**（字段级 LWW 不碰它）。
   *
   * 产品语义（住在这里，不在界面里 —— §3.5）：
   *   - `durationMinutes` **夹取**到 `[MIN, MAX]` 并取整（与 `buildTimeline` 同一档）：
   *     拖边算出来的像素时长不该原样进库；
   *   - 非法值（NaN / Infinity / ≤ 0 的起点）**写之前 throw** —— 让动作层把
   *     "垃圾不进 op-log"钉死，界面算错时不会静默写坏一条排期。
   *
   * ⚠️ `dueDate` **不在本动作的管辖区**：它是"什么时候到期"（日历/提醒/象限），
   * 排期拖拽不碰它 —— 归 `setDueDate` / `setQuadrantDrop`。
   */
  setSchedule(
    entityId: string,
    schedule: { startDate?: number; startDateLocal?: string; durationMinutes?: number },
  ): Promise<void>;
  /**
   * 改备注（Markdown）。传 `undefined` 表示清除（同样写成 `null`）。
   *
   * 🔴 **为什么必须有这个动作**：`create` 能带 `note`，但改不了 ——
   * 于是"把 AI 拆解出的清单写进备注"这类能力**没有任何落点**。
   * 一个只能创建时写一次的字段，会让所有"事后生成内容"的功能无处可去。
   *
   * ⚠️ 字段名是 `note`（单数），与 `Task.note` 一致 ——
   * 理由见 `NewTaskFields.note` 上那段（曾经写成 `notes`，
   * 数据同步到了每台设备却没有任何视图读得到）。
   */
  setNote(entityId: string, note: string | undefined): Promise<void>;
  changeDependency(task: Task, change: { add: string; english: boolean } | { remove: string }): Promise<void>;
  /** Set the replaceable AI estimate line using the latest queued note snapshot. */
  setTaskEstimate(entityId: string, minutes: number): Promise<'updated' | 'unchanged' | 'not-found'>;
  /** Read, merge, and append a checklist under one serialized write decision. */
  appendChecklist(entityId: string, items: readonly string[]): Promise<'appended' | 'unchanged' | 'not-found'>;
  /** 传 `undefined` 表示移出项目（会写成 `null`）。 */
  moveToProject(entityId: string, projectId: string | undefined): Promise<void>;
  /** 批量移动到清单：一个用户意图、一个 BATCH op。 */
  bulkMoveToProject(entityIds: readonly string[], projectId: string | undefined): Promise<void>;

  /**
   * 改任务的**父**（子任务语义，B1-3 的写路径）。
   *
   * `undefined` = 提为顶级任务（写成 `null`，与 `setDueDate` / `setNote` 同一条约定）。
   *
   * 🔴 **失败时 `throw`，且必须在写之前 throw。** 拒绝原因见
   * `ParentChangeRejection`，其中 `cycle` 最要紧：把 A 的父设成 A 的后代
   * 会造出一个**环**，后果是树构建/折叠/计数**无限递归**（栈溢出，整屏打不开）。
   *
   * ⚠️ 校验用领域层的 `validateParentChange`，**不在这里自己算** ——
   * 那是四端必须给出一致答案的产品语义（AGENTS.md §3.5）。
   */
  setParent(entityId: string, parentId: string | undefined): Promise<void>;

  /**
   * 覆盖式设置任务的标签集合（**一次调用 = 一条 op**）。
   *
   * 🔴 **为什么是"整组覆盖"而不是 `addTag` / `removeTag`。**
   * `Task.tagIds` 对 reducer 而言是**普通字段**，合并语义是字段级 LWW
   * （`op-log/src/state.ts` 只覆盖 payload 里出现的字段，数组整体替换）。
   * 若做成 add/remove，就必须让 reducer 认识"数组求并集/差集"这种**新的合并语义**
   * —— 那是线协议级别的改动。而"一个用户意图 = 一条 op"（AGENTS.md §3.4）
   * 用整组覆盖就能满足：界面上点亮一个标签，由界面算出新的整组，写**一条** op。
   *
   * ⚠️ **代价要如实说，不要粉饰**：两台设备**同时**给同一个任务加**不同**的标签时，
   * 字段级 LWW 会丢掉一边（后写的那一组赢）。这与 `projectId` / `note` 的冲突行为
   * 同类，**不是这里新引入的**；要真正做集合合并需要给 reducer 加集合语义，
   * 那是另一份 ADR。本轮不假装它能合并。
   *
   * 传**空数组**表示清空（写成 `null`，与 `setDueDate` / `setNote` 同一条约定：
   * `[]` 和"没有这个字段"是同一件事的两种表示，只留一种）。
   */
  setTags(entityId: string, tagIds: string[]): Promise<void>;

  /**
   * 设置重复规则（RFC 5545 RRULE 串）。传 `undefined` 表示取消重复。
   *
   * 🔴 **规则串由调用方从 `Recurrence.*` 构造，不要手拼** ——
   * `setRepeat(id, 'FREQ=WEEKLY;BYDAY=MO')` 这种字面串在调用点看不出对错，
   * 而拼错一个分号只会静默变成另一条规则。
   *
   * 产品语义（都在这里，不在界面里）：
   *   - **锚点钉一次**：`repeatDtstart` 取"设规则那一刻的截止日"，之后不再变。
   *     不这么做的话，"每两周的周三"会随着 `dueDate` 每次推进而整体漂移。
   *   - **重复需要一个起点**：任务原本没有截止日时，顺手把它设成**今天**。
   *     否则会出现"有规则、没日子"的任务 —— 它在任何一个日期视图里都不出现。
   */
  setRepeat(entityId: string, rule: string | undefined): Promise<void>;

  /**
   * 开/关这条任务的「完成后顺延」档（落在 `Task.repeatAfterCompletion`）。
   *
   * 一个用户意图 = 一个 op（§3.4）：换节奏是 `setRepeat`，改"从哪一天往后推"是这一枚，
   * 两者不许合成一个动作 —— 界面上它们也是两处不同的控件。
   *
   * 关掉时写 `null` 而不是 `false`：这样"从未设过"与"设过又关掉"在数据上同形，
   * 历史任务不需要一个迁移去解释，读取侧一律 `=== true` 才算开。
   */
  setRepeatAfterCompletion(entityId: string, on: boolean): Promise<void>;

  /**
   * 取某个任务的重复规则；没有规则（或规则串已损坏）时返回 `undefined`。
   *
   * 视图层要靠它决定"要不要画那个重复图标"，也要靠它显示 `describeRecurrence`。
   * 规则串损坏时返回 `undefined` 而不是把坏串透出去：`occurrencesInRange`
   * 遇到非法规则会**抛错**，而 "这一条任务的规则坏了" 不该让整个日期视图白屏。
   */
  repeatOf(entityId: string): { rule: string; dtstart: string; exDates: string[] } | undefined;

  /**
   * 「跳过这一次」（`docs/plans/package-b-2026-11.md` R3）。
   *
   * 语义：**当前那一次不做了，但规则不变** —— 把这一天记进 `Task.exDates`
   *（求值侧唯一的排除集，见 `recurrence.ts`），并把到期日推进到**下一次没被跳过**的出现。
   *
   * 🔴 **一条 op**：`{ exDates, dueDate, dueDateLocal }` 原子生效 ——
   * 只写 `exDates` 不推进日期，任务会在原处不动（用户点了像没反应）；
   * 只推进日期不记 `exDates`，那么"跳过"这件事在数据里根本没发生（规则一改就回来）。
   * 两件事必须同一条 op，否则中间态是一次静默的错误。
   *
   * 🔴 **可撤销**：它是普通单实体 `UPD`（不带宽带标记），所以
   * `packages/op-log/src/history.ts` 的 `undo()` 能算出反向意图。
   * 这也是这里**不**顺带重排提醒的原因（那要带 `heytaTaskRepeatCompletion` 标记，
   * 而那条 op 会被历史栈判成 `batch` 而不可撤销）—— 代价与取舍写在计划文档里。
   *
   * 抛错的三种情况都**不写任何 op**：任务不存在、不是重复任务、
   * 规则已经走到尽头（`COUNT`/`UNTIL` 用尽 —— 没有"下一次"可跳）。
   */
  skipOccurrence(entityId: string): Promise<{ skipped: string; next: string }>;

  /** 未删除的任务，按创建时间排序（同刻按 id 字典序，保证跨端顺序一致）。 */
  listTasks(): Task[];
  /**
   * **只含已放弃**（且未删除）的任务，顺序与 `listTasks()` 同一条。
   *
   * 🔴 这一对分裂出口是 [ADR-0048](../../../docs/adr/0048-deletion-four-states-and-the-no-physical-erase-boundary.md)
   * 的 I5（「隐藏由层负责，不由调用点负责」）在放弃这一态上的落点，
   * 形状照 `project-actions.ts:148/:155` 那对 `listProjects()` / `listArchivedProjects()`。
   * 宿主**不许**自己拿 `listTasks()` 再 filter 一遍 —— 那正是 I5 拦的形状，
   * 而它的表现是"同一件事两端不同答案，且都不报错"。
   */
  listAbandonedTasks(): Task[];
  /**
   * 回收站：**已软删除且未彻底删除**的任务，最近删除的排在最前面。
   *
   * 排序必须跨端一致（同刻按 id 字典序），否则同一份数据在两台设备上
   * 顺序不同而没有任何一处报错 —— 与 `listTasks()` 的同一条理由。
   */
  listTrashed(): Task[];
  /**
   * 未删除**且未完成**的任务，顺序同 `listTasks()`。
   *
   * 🔴 存在的理由是"未完成"是**产品语义**：它此前在两处各写了一遍
   * （`apps/web` 的 `selectVisibleTasks` 与 `apps/mobile` 的 `TasksScreen` 分组），
   * 而专注页要选任务时会变成第三遍。`completedAt === undefined` 看起来只有一行，
   * 但"什么算完成"一旦改动（比如将来允许"部分完成"），三处就会分叉。
   */
  listPendingTasks(): Task[];
  /** 取单个未删除任务；不存在或已删除返回 `undefined`。 */
  findTask(entityId: string): Task | undefined;
}

export function createTaskActions(
  ctx: ActionContext,
  options: TaskActionsOptions = {},
): TaskActions {
  const now = options.now ?? Date.now;
  const makeId = options.newTaskId ?? newTaskId;
  // 提醒是独立 Reminder 实体（reminder-actions）；捕获「设提醒」时在任务建好后补一条 op。
  const reminderActions = createReminderActions(ctx, options.now === undefined ? {} : { now: options.now });

  const taskOf = (entityId: string): Task | undefined => {
    const task = ctx.getState().tasks[entityId];
    if (task === undefined || task.deletedAt !== undefined) return undefined;
    return task;
  };

  const update = async (entityId: string, payload: Record<string, unknown>): Promise<void> => {
    const changesCompletion = 'completedAt' in payload || payload.heytaTaskRepeatCompletion === 1;
    const before = changesCompletion ? taskOf(entityId) : undefined;
    await ctx.dispatch({
      entityType: 'TASK' as EntityType,
      entityId,
      opType: OpType.Update,
      payload,
    });
    if (!before) return;
    const after = taskOf(entityId);
    if (!after) return;
    if (payload.heytaTaskRepeatCompletion === 1 && before.dueDate !== after.dueDate) {
      trackProductEvent('task_completed');
    } else if ((before.completedAt === undefined) !== (after.completedAt === undefined)) {
      trackProductEvent(after.completedAt === undefined ? 'task_reopened' : 'task_completed');
    }
  };

  /**
   * 读任务的重复规则。规则缺失**或规则串已损坏**都返回 `undefined`。
   *
   * 为什么不把坏串透出去：`occurrencesInRange` / `nextOccurrence` 对非法规则会**抛错**，
   * 而"某一条任务的规则坏了"不该让整个日期视图白屏。坏规则在读取侧退化成"不重复"，
   * 数据仍在 op-log 里，用户可以把规则重设一遍。
   */
  const repeatOf = (
    task: Task | undefined,
  ): { rule: string; dtstart: string; exDates: string[] } | undefined => {
    if (task === undefined) return undefined;
    const { repeatRule, repeatDtstart } = task;
    if (repeatRule === undefined || repeatDtstart === undefined) return undefined;
    if (!isValidRecurrenceRule(repeatRule)) return undefined;
    // `exDates` 走 `normalizeExDates`（去重 + 升序 + 截上限）：读取侧拿到的一定是
    // 规范形，调用方不必再猜"这里面的顺序算不算语义"。
    return { rule: repeatRule, dtstart: repeatDtstart, exDates: normalizeExDates(task.exDates) };
  };

  /**
   * 勾选/取消勾选一个任务 —— 重复任务走的是**另一条语义**。
   *
   * 🔴 **完成一个重复任务 = 把到期日推进到下一次，而不是写 `completedAt`。**
   *
   * 写 `completedAt` 会让它掉进「已完成」分组并且**再也不出来** —— 而"每周一"的任务
   * 恰恰是下周还要做的。上游 `nextAfterCompletion` 的注释把这层说得很清楚：
   * 重复的是一条**实例**，不是那条任务本身。
   *
   * ⚠️ **推进的基准分两档**（2026-11-06 起；默认那一档的规矩一字未改）：
   *  · **固定排期（默认，也是所有历史任务的样子）**：从**当前到期日**往后推。
   *    用完成时刻的话：一条 9/14(周一) 的任务在 9/13(周日) 被提前勾掉，
   *    "下一个 9/14 之后的周一"仍然是 9/14 —— 到期日纹丝不动，用户会以为勾选没生效。
   *    所以固定排期一律从当前到期日往后推，"每周一"永远落在周一。
   *  · **完成后顺延（`Task.repeatAfterCompletion === true`）**：从**完成那一天**往后推。
   *    这一档要的就是"错过两周不把那两个周期还回来"，因此它**故意**不承担上面那条不漂移的保证。
   *
   * 规则已经走到尽头（`UNTIL`/`COUNT` 用尽 → `nextOccurrence` 返回 `undefined`）时
   * **退回普通完成**：这一次是最后一件，之后就没有了。
   */
  const widgetReceiptsOf = (task: Task): string[] =>
    Array.isArray(task.widgetCompletionReceipts)
      ? task.widgetCompletionReceipts.filter((value): value is string => typeof value === 'string')
      : [];

  const withWidgetReceipt = (
    task: Task,
    receipt: string | undefined,
    payload: Record<string, unknown>,
  ): Record<string, unknown> => {
    if (receipt === undefined) return payload;
    // The active native queue is capped at 50 intents. Retain twice that
    // window durably without allowing a task record to grow without bound.
    const next = [...widgetReceiptsOf(task).filter((value) => value !== receipt), receipt].slice(-100);
    return { ...payload, widgetCompletionReceipts: next };
  };

  const completeTask = async (
    entityId: string,
    task: Task,
    options: TaskCompletionOptions = {},
  ): Promise<void> => {
    const receipt = options.widgetReceipt;
    if (receipt !== undefined) {
      if (widgetReceiptsOf(task).includes(receipt)) {
        // The TASK op already committed before a previous drain was interrupted.
        // Its reminder patches were part of that same operation, so replay is
        // a durable no-op and never advances the occurrence again.
        return;
      }
    }

    const repeat = repeatOf(task);
    if (repeat === undefined) {
      await update(entityId, withWidgetReceipt(task, receipt, { completedAt: now() }));
      return;
    }

    // 🔴 两档的差别**只在基准**，规则串与锚点都不动（见 `Task.repeatAfterCompletion`）：
    //   · 完成后顺延 ⇒ 从"完成那一天"往后找下一次（错过两周不会把那两个周期还回来）；
    //   · 固定排期（默认、含字段为 `undefined` 的历史任务）⇒ 从当前到期日往后推，节奏不漂。
    const afterCompletion = task.repeatAfterCompletion === true;
    const from = afterCompletion ? today(now()) : dueLocalDateOf(task) ?? repeat.dtstart;
    // 「跳过这一次」的排除集也要喂进去：否则"跳掉那一天之后再勾完成"会把
    // 被跳过的那一次**又还回来**（用户跳过两次就永远在这个日期上打转）。
    const next = afterCompletion
      ? nextAfterCompletion(repeat.rule, repeat.dtstart, from, { exDates: repeat.exDates })
      : nextOccurrence(repeat.rule, repeat.dtstart, from, { exDates: repeat.exDates });
    if (next === undefined) {
      await update(entityId, withWidgetReceipt(task, receipt, { completedAt: now() }));
      return;
    }

    // 只动到期日：`completedAt` 保持不存在，任务仍然是"待办"。
    // 要把它标成完成必须显式清掉规则，否则两种状态会互相打架。
    const nextDueMs = parseLocalDate(next).getTime();
    const reminderUpdates = planRepeatReminderUpdates(ctx, entityId, nextDueMs);
    await update(entityId, {
      heytaTaskRepeatCompletion: 1,
      task: withWidgetReceipt(task, receipt, {
        dueDate: nextDueMs,
        ...(task.dueDateLocal !== undefined ? { dueDateLocal: next } : {}),
      }),
      reminders: reminderUpdates,
    });

  };

  /**
   * `create` 与 `createSubtask` 共用的那条 CREATE 发射。
   *
   * 抽出来的理由是**不想要两份 trim / 两个 id 生成 / 两种默认优先级**：
   * 这两个动作是同一件事（建一条任务），差别只在载荷里有没有 `parentId`。
   * `over` 收到的是**展开后的匿名对象**，所以能直接当 `Record<string, unknown>` 用
   * （`NewTaskFields` 是 interface，直接传会撞 TS 的"缺索引签名"）。
   */
  const dispatchCreate = async (
    title: string,
    over: Record<string, unknown>,
  ): Promise<string> => {
    const trimmed = title.trim();
    if (trimmed === '') throw new Error('任务标题不能为空');

    const entityId = makeId();
    await ctx.dispatch({
      entityType: 'TASK' as EntityType,
      entityId,
      opType: OpType.Create,
      payload: { title: trimmed, priority: Priority.None, ...over },
    });
    trackProductEvent('task_created');
    return entityId;
  };

  return {
    async create(title, over = {}) {
      const { repeatPreset, tagIds, reminderOffsetMs, ...rest } = over;

      // 提醒（S6）：必须有截止时间才能建「提前 N」提醒（否则是莫名绝对时刻）。先校验，避免"任务建了、提醒没建"的半截。
      if (reminderOffsetMs !== undefined && rest.dueDate === undefined) {
        throw new Error('设提醒需要先设截止时间');
      }

      // 标签（③）：去重 + 校验存在（与 setTags 同源）；空集合写 null 而非 []。
      let preparedTagIds: string[] | null | undefined;
      if (tagIds !== undefined) {
        const unique = [...new Set(tagIds)];
        for (const id of unique) {
          const tag = ctx.getState().tags[id];
          if (tag === undefined || tag.deletedAt !== undefined) {
            throw new Error(`找不到标签「${id}」`);
          }
        }
        preparedTagIds = unique.length === 0 ? null : unique;
      }

      /*
       * 🔴 重复预设 → `repeatRule` + `repeatDtstart`，随**同一条** Create op 落地。
       * 锚点与 `setRepeat` 同源：已有截止日就用它，否则用今天并补上截止日（否则会出现
       * "有规则、没日子"的任务）。规则无法构造（非法锚点）时**当没设**。
       */
      let repeatExtra: Record<string, unknown> = {};
      if (repeatPreset !== undefined) {
        const anchor = dueLocalDateOf({ dueDate: rest.dueDate }) ?? today(now());
        const rule = repeatPresetRule(repeatPreset, anchor);
        if (rule !== undefined) {
          repeatExtra = {
            repeatRule: rule,
            repeatDtstart: anchor,
            ...(rest.dueDate === undefined ? { dueDate: startOfDay(now()) } : {}),
          };
        }
      }

      const createdId = await dispatchCreate(title, {
        ...rest,
        ...(preparedTagIds === undefined ? {} : { tagIds: preparedTagIds }),
        ...repeatExtra,
      });
      // 提醒：任务已建（含其截止时间）⇒ 补一条 Reminder Create op（第二个实体、第二条 op）。
      if (reminderOffsetMs !== undefined) {
        await reminderActions.createReminderBeforeDue(createdId, reminderOffsetMs);
      }
      return createdId;
    },

    async createSubtask(parentId, title) {
      const verdict = validateNewChildPosition(Object.values(ctx.getState().tasks), parentId);
      if (!verdict.ok) {
        // 与 `setParent` 同一个形状：原因在括号里（界面用 `rejectionReasonOf` 取），
        // 括号外那半句是给人看的上下文。**不降级成静默空操作**。
        throw new Error(`建子任务被拒绝（${verdict.reason}）：父 ${parentId}`);
      }
      const parent = taskOf(parentId);
      return dispatchCreate(title, {
        parentId: verdict.parentId,
        // 子任务继承父所在的清单（见接口上那条注释）。父已在收集箱时这里是空对象，
        // 于是载荷里**没有** `projectId` —— 与"显式写成 null"是两回事，
        // 前者是"不给这个字段"，后者才是"清掉它"（文件头第 2 条）。
        ...(parent?.projectId !== undefined ? { projectId: parent.projectId } : {}),
      });
    },

    async rename(entityId, title) {
      const trimmed = title.trim();
      if (trimmed === '') throw new Error('任务标题不能为空');
      if (taskOf(entityId) === undefined) throw new Error(`找不到任务「${entityId}」`);
      await update(entityId, { title: trimmed });
    },

    async setCompleted(entityId, completed, options) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      if (completed) {
        await completeTask(entityId, task, options);
        return;
      }
      // null 而不是 undefined —— 见文件头第 2 条。
      const receipt = options?.widgetReceipt;
      if (receipt !== undefined && widgetReceiptsOf(task).includes(receipt)) return;
      await update(entityId, withWidgetReceipt(task, receipt, { completedAt: null }));
    },

    async bulkSetCompleted(entityIds, completed) {
      const ids = [...new Set(entityIds)];
      if (ids.length === 0) return;
      const [first, ...rest] = ids;
      if (first === undefined) return;
      const tasks = ids.map(taskOf);
      if (tasks.some((task) => task === undefined)) {
        throw new Error('批量完成包含不存在的任务');
      }
      if (completed && tasks.some((task) => task?.repeatRule !== undefined)) {
        throw new Error('重复任务请逐条完成');
      }
      await ctx.dispatch({
        entityType: 'TASK' as EntityType,
        entityId: first,
        ...(rest.length === 0 ? {} : { entityIds: rest }),
        opType: OpType.Batch,
        payload: { completedAt: completed ? now() : null },
      });
    },

    async toggleCompleted(entityId) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      if (task.completedAt === undefined) {
        await completeTask(entityId, task);
        return;
      }
      await update(entityId, { completedAt: null });
    },

    async remove(entityId) {
      // 软删除（墓碑）。物理删除会让同步端永远看不到这次删除。
      await ctx.dispatch({
        entityType: 'TASK' as EntityType,
        entityId,
        opType: OpType.Delete,
        payload: {},
      });
    },

    async bulkRemove(entityIds) {
      const ids = [...new Set(entityIds)];
      if (ids.length === 0) return;
      const [first, ...rest] = ids;
      if (first === undefined) return;
      if (ids.some((id) => taskOf(id) === undefined)) {
        throw new Error('批量删除包含不存在的任务');
      }
      await ctx.dispatch({
        entityType: 'TASK' as EntityType,
        entityId: first,
        ...(rest.length === 0 ? {} : { entityIds: rest }),
        opType: OpType.Delete,
        payload: {},
      });
    },

    async bulkRestore(entityIds) {
      const ids = [...new Set(entityIds)];
      if (ids.length === 0) return;
      const [first, ...rest] = ids;
      if (first === undefined) return;
      const tasks = ids.map((id) => ctx.getState().tasks[id]);
      if (tasks.some((task) => task === undefined || task.purgedAt !== undefined)) {
        throw new Error('批量撤销包含无法恢复的任务');
      }
      await ctx.dispatch({
        entityType: 'TASK' as EntityType,
        entityId: first,
        ...(rest.length === 0 ? {} : { entityIds: rest }),
        opType: OpType.Batch,
        payload: { deletedAt: null },
      });
    },

    async restore(entityId) {
      // 直接读桶，**不用 `taskOf`**：那个辅助函数把墓碑过滤掉了，
      // 而这里恰恰要处理墓碑。
      const task = ctx.getState().tasks[entityId];
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      if (task.purgedAt !== undefined) {
        // 不可逆是 purge 的核心语义，必须在动作层真的拦住，
        // 而不是只靠界面不画那个按钮。
        throw new Error(`任务「${entityId}」已被彻底删除，无法恢复`);
      }
      // 本来就没删除：不产生 op。见 `TaskActions.restore` 的注释。
      if (task.deletedAt === undefined) return false;

      // 🔴 `null` = 显式清除 `deletedAt`（reducer 的既有约定）。
      // 不要写 `deletedAt: undefined` —— 那会被 JSON 丢掉，
      // 对端既不清除也不报错，"恢复"在另一台设备上静默失效。
      // 原字段（标题/备注/清单/标签/日期/重复规则）本来就在墓碑里，无需重写。
      await update(entityId, { deletedAt: null });
      return true;
    },

    async purge(entityId) {
      const task = ctx.getState().tasks[entityId];
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      if (task.deletedAt === undefined) {
        throw new Error(`任务「${entityId}」不在回收站里，不能彻底删除`);
      }
      // 已彻底删除：幂等，不重复发 op。
      if (task.purgedAt !== undefined) return false;

      // 只加标记，**不清 `deletedAt`** —— 墓碑留着，离线端才不会复活它。
      await update(entityId, { purgedAt: now() });
      return true;
    },

    setPriority(entityId, priority) {
      return update(entityId, { priority });
    },

    async patchDetails(entityId, patch) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);

      // Validate every named field before constructing or dispatching anything.
      if ('title' in patch && (typeof patch.title !== 'string' || patch.title.trim() === '')) {
        throw new Error('任务标题不能为空');
      }
      if ('priority' in patch && ![Priority.None, Priority.Low, Priority.Medium, Priority.High].includes(patch.priority!)) {
        throw new Error(`任务「${entityId}」的优先级无效`);
      }
      if ('dueDate' in patch && patch.dueDate !== undefined &&
          (typeof patch.dueDate !== 'number' || !Number.isFinite(patch.dueDate))) {
        throw new Error(`任务「${entityId}」的截止日期无效`);
      }
      if ('completed' in patch && typeof patch.completed !== 'boolean') {
        throw new Error(`任务「${entityId}」的完成状态无效`);
      }
      if ('assigneeUserId' in patch && patch.assigneeUserId != null &&
          typeof patch.assigneeUserId !== 'string') {
        throw new Error(`任务「${entityId}」的指派人无效`);
      }

      const completed = patch.completed;
      const repeat = repeatOf(task);
      if (completed === true && repeat !== undefined) {
        // Repeating completion advances the occurrence and reschedules reminders;
        // folding it into a generic patch would silently lose that semantic.
        if (Object.keys(patch).some((key) => key !== 'completed')) {
          throw new Error('重复任务不能与其他字段一起完成');
        }
        await completeTask(entityId, task);
        return;
      }

      const payload: Record<string, unknown> = {};
      if ('title' in patch) payload.title = patch.title!.trim();
      if ('priority' in patch) payload.priority = patch.priority;
      if ('dueDate' in patch) {
        payload.dueDate = patch.dueDate ?? null;
        payload.dueDateLocal = null;
      }
      if ('completed' in patch) payload.completedAt = completed === true ? now() : null;
      // 指派人：`null` = 清除（reducer 的既有约定，见文件头第 2 条：`undefined` 会丢、
      // `null` 才真的清）。空串在宿主层已归一成 `null`，这里只处理 string | null。
      if ('assigneeUserId' in patch) payload.assigneeUserId = patch.assigneeUserId ?? null;
      if (Object.keys(payload).length > 0) await update(entityId, payload);
    },

    async bulkSetPriorities(entries) {
      if (entries.length === 0) return;
      const seen = new Set<string>();
      for (const entry of entries) {
        if (typeof entry.id !== 'string' || entry.id === '') {
          throw new Error('批量优先级包含空任务 id');
        }
        if (seen.has(entry.id)) throw new Error(`批量优先级包含重复任务「${entry.id}」`);
        seen.add(entry.id);
        if (![Priority.None, Priority.Low, Priority.Medium, Priority.High].includes(entry.priority)) {
          throw new Error(`任务「${entry.id}」的优先级无效`);
        }
        if (taskOf(entry.id) === undefined) throw new Error(`找不到任务「${entry.id}」`);
      }
      const [first, ...rest] = entries;
      if (first === undefined) return;
      await ctx.dispatch({
        entityType: 'TASK' as EntityType,
        entityId: first.id,
        ...(rest.length > 0 ? { entityIds: rest.map((entry) => entry.id) } : {}),
        opType: OpType.Batch,
        payload: {
          heytaTaskPriorityBatch: 1,
          items: entries.map((entry) => ({ id: entry.id, priority: entry.priority })),
        },
      });
    },

    setImportant(entityId, important) {
      return update(entityId, { important });
    },

    async setPinned(entityId, pinned) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      // 幂等：已经是那个状态就不写 op —— 界面上"连点两下置顶"是常事，
      // 随机写两条会让 op-log 里多一条什么都没改的噪音。
      if ((task.pinnedAt !== undefined) === pinned) return;
      // null 而不是 undefined —— 见文件头第 2 条（`undefined` = 不改，`null` = 清除）。
      await update(entityId, { pinnedAt: pinned ? now() : null });
    },

    async setOrder(entityId, order) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      /**
       * 写入侧只拦一件事：**必须是有限数**。
       *
       * 🔴 这里**不**设上界，理由是第一版设错了、实测被打红：
       * 手动档的排序键是 `order ?? (MANUAL_ORDER_FALLBACK_BASE + createdAt)`
       * （`task-order.ts`），而"把一条任务拖到两条**从没排过序**的任务之间"时
       * `planManualReorder` 算出的中值**就落在 1e12 以上的那一段**（合成键 ≈ 2.7e12）。
       * 把它当"非法区间"拦掉，等于让最常见的首次拖动直接被拒。
       *
       * 那一段的性质要说清（别再按"禁区"理解）：
       *   · **`≥ 1e12` 不是保留区**，它只是"没排过序的任务的合成键"落在那一段；
       *   · "显式 `order` 一律排在未排序之前"只在**导入的小整数**（滴答的 `Order`）下成立；
       *     一旦用户在合成段里拖过，写进去的中值就是显式值，语义仍然正确
       *     （它就是那两条邻居之间的一个数）；
       *   · 所以唯一需要守的是 `Number.isFinite` —— 写进 `NaN`/`Infinity` 会让比较器
       *     整个失效（`a - b` 变 NaN ⇒ 排序退化成原序，且不报错）。
       */
      if (!Number.isFinite(order)) throw new Error(`排序位置必须是有限数（收到 ${String(order)}）`);
      if (task.order === order) return;
      await update(entityId, { order });
    },

    async setAbandoned(entityId, abandoned) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      if ((task.abandonedAt !== undefined) === abandoned) return;
      /**
       * 🔴 **只写这一个字段。** 放弃不碰 `completedAt`
       * （[ADR-0083](../../../docs/adr/0083-task-abandonment-fifth-state-and-share-boundary.md) §3.1 第 3 条）：
       * 写成"放弃即完成"会让它凭空进完成率，而且重复任务的"完成即推进"
       * 会把它顺移到下一个周期 —— 用户说的是"我不做了"，系统却每周再问他一次。
       */
      await update(entityId, { abandonedAt: abandoned ? now() : null });
    },

    setQuadrantDrop(entityId, plan) {
      // ⚠️ **只有 `dueDate !== undefined` 时才把 dueDate 放进 payload。**
      //    `undefined` 在这里的语义是"不用改"，而 `null` 是"清除" ——
      //    把 `undefined` 直接塞进 payload 会让 reducer 把它当成一次
      //    "写入 undefined"，在 `dueDate` 这个 `?: number` 字段上表现为
      //    **静默清除**（同 AGENTS.md #20 的形状）。
      const payload: Record<string, unknown> = { important: plan.important };
      if (plan.dueDate !== undefined) {
        payload.dueDate = plan.dueDate;
        payload.dueDateLocal = null;
      }
      // 跨象限拖到某个上下位置：顺序与象限合并成同一条 op（`undefined` = 不改）。
      if (plan.order !== undefined) {
        payload.order = plan.order;
      }
      return update(entityId, payload);
    },

    async setDueDate(entityId, dueDate, dueDateLocal) {
      // undefined → null：null 能穿过 JSON 表达"清除"。
      if (dueDateLocal !== undefined) {
        if (dueDate === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(dueDateLocal)) {
          throw new Error('非法的仅日期截止');
        }
        parseLocalDate(dueDateLocal);
      }
      return update(entityId, {
        dueDate: dueDate ?? null,
        dueDateLocal: dueDateLocal ?? null,
      });
    },

    async postponeToToday(entityId) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      // 幂等边界见接口注释：这些情况不产生 op。
      if (
        task.dueDate === undefined ||
        task.completedAt !== undefined ||
        (dueLocalDateOf(task) ?? toLocalDate(task.dueDate)) >= today(now())
      ) {
        return;
      }
      const timeOfDay = task.dueDate - startOfDay(task.dueDate);
      await update(entityId, {
        dueDate: startOfDay(now()) + timeOfDay,
        ...(task.dueDateLocal !== undefined ? { dueDateLocal: today(now()) } : {}),
      });
    },

    async setSchedule(entityId, schedule) {
      // 存在性 throw（与 rename 同一条纪律）：静默成功会让用户以为排上了。
      if (taskOf(entityId) === undefined) throw new Error(`找不到任务「${entityId}」`);
      const payload: Record<string, unknown> = {};
      // 「字段在不在」见接口注释：只有调用方**点名**的字段才进 payload。
      if ('startDate' in schedule) {
        const v = schedule.startDate;
        if (v === undefined) {
          payload.startDate = null; // 显式清除（老约定：null 穿过 JSON）
        } else if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
          throw new Error(`非法的排期起点：${String(v)}`);
        } else {
          payload.startDate = v;
        }
        if (schedule.startDateLocal !== undefined) {
          if (v === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(schedule.startDateLocal)) {
            throw new Error('非法的仅日期排期起点');
          }
          parseLocalDate(schedule.startDateLocal);
        }
        // A named epoch write is an instant/legacy projection. Date-only callers
        // must opt in explicitly; otherwise stale local text would survive a drag.
        payload.startDateLocal = schedule.startDateLocal ?? null;
      } else if ('startDateLocal' in schedule) {
        if (schedule.startDateLocal !== undefined) {
          if (taskOf(entityId)?.startDate === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(schedule.startDateLocal)) {
            throw new Error('非法的仅日期排期起点');
          }
          parseLocalDate(schedule.startDateLocal);
        }
        payload.startDateLocal = schedule.startDateLocal ?? null;
      }
      if ('durationMinutes' in schedule) {
        const v = schedule.durationMinutes;
        if (v === undefined) {
          payload.durationMinutes = null;
        } else if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
          throw new Error(`非法的排期时长：${String(v)}`);
        } else {
          // 拖边算出来的像素时长在这里夹取：与 buildTimeline 同一档 [5, 480]。
          payload.durationMinutes = Math.min(
            MAX_DURATION_MINUTES,
            Math.max(MIN_DURATION_MINUTES, Math.round(v)),
          );
        }
      }
      if (Object.keys(payload).length === 0) return; // 幂等：没点名任何字段就不写
      return update(entityId, payload);
    },

    setNote(entityId, note) {
      const payload = (task?: Task) => {
        if (!task?.dependencyRefs?.length) return { note: note ?? null };
        const refs = retainedDependencies(task, note);
        return { note: note ?? null, dependencyRefs: refs.length ? refs : null };
      };
      if (!ctx.dispatchChecked) return update(entityId, payload(taskOf(entityId)));
      return ctx.dispatchChecked(state => ({
        value: undefined,
        intent: { entityType: 'TASK' as EntityType, entityId, opType: OpType.Update, payload: payload(state.tasks[entityId]) },
      }));
    },

    async changeDependency(expected, change) {
      if (!ctx.dispatchChecked) throw new Error('前置任务需要串行状态写入能力');
      const entityId = expected.id;
      await ctx.dispatchChecked(state => {
        const current = state.tasks[entityId];
        if (!current || !isLive(current) || current.purgedAt !== undefined ||
            current.note !== expected.note || current.projectId !== expected.projectId ||
            JSON.stringify(current.dependencyRefs) !== JSON.stringify(expected.dependencyRefs)) {
          throw new Error('dependency_changed');
        }
        const adding = 'add' in change;
        const note = adding
          ? createTaskPlanner(state, now()).noteWithDependency(current, change.add, change.english)
          : noteWithoutDependency(current, change.remove);
        if (note === null || (adding && !note)) throw new Error('invalid_dependency');
        const refs = retainedDependencies(current, note);
        if (adding) refs.push({ title: state.tasks[change.add]!.title, taskId: change.add });
        return {
          value: undefined,
          intent: {
            entityType: 'TASK' as EntityType, entityId, opType: OpType.Update,
            payload: { note: note ?? null, dependencyRefs: refs.length ? refs : null },
          },
        };
      });
    },

    setTaskEstimate(entityId, minutes) {
      if (ctx.dispatchChecked === undefined) {
        throw new Error('任务估时需要串行状态写入能力');
      }
      if (!Number.isInteger(minutes) || !Number.isFinite(minutes) || minutes < 0) {
        throw new Error('任务估时必须是非负整数分钟');
      }
      // Capture the caller-owned scalar before entering the serialized queue.
      // The note itself is deliberately read inside the queue so a concurrent
      // edit cannot be overwritten by a stale snapshot.
      const snapshot = clampDurationMinutes(minutes);
      return ctx.dispatchChecked((state) => {
        const task = state.tasks[entityId];
        if (task === undefined || task.deletedAt !== undefined) {
          return { value: 'not-found' as const };
        }
        const nextNote = writeDurationIntoNote(task.note, snapshot);
        if (nextNote === task.note) return { value: 'unchanged' as const };
        return {
          value: 'updated' as const,
          intent: {
            entityType: 'TASK' as EntityType,
            entityId,
            opType: OpType.Update,
            payload: { note: nextNote },
          },
        };
      });
    },

    async appendChecklist(entityId, items) {
      if (ctx.dispatchChecked === undefined) {
        throw new Error('清单追加需要串行状态写入能力');
      }
      if (!Array.isArray(items) || items.some((item) => typeof item !== 'string')) {
        throw new Error('清单条目必须是字符串数组');
      }
      // dispatchChecked may wait behind another write. Capture the caller-owned
      // array before entering that queue so a later caller mutation cannot
      // change the checklist selected by the serialized builder.
      const snapshot = [...items];
      return ctx.dispatchChecked((state) => {
        const task = state.tasks[entityId];
        if (task === undefined || task.deletedAt !== undefined) {
          return { value: 'not-found' as const };
        }
        const nextNote = mergeChecklistIntoNote(task.note, snapshot);
        if (nextNote === task.note) return { value: 'unchanged' as const };
        return {
          value: 'appended' as const,
          intent: {
            entityType: 'TASK' as EntityType,
            entityId,
            opType: OpType.Update,
            payload: { note: nextNote },
          },
        };
      });
    },

    // 🔴 **必须是 `async`**：校验失败时 `throw` 要变成一个被拒绝的 Promise，
    // 与接口签名一致。非 async 会同步抛出，而调用方 `void actions.setParent(...)`
    // 接不住（与 `setTags` 同一个坑，那条注释里有完整记录）。
    async setParent(entityId, parentId) {
      const verdict = validateParentChange(
        Object.values(ctx.getState().tasks),
        entityId,
        parentId,
      );
      if (!verdict.ok) {
        // 把领域层的封闭集合翻成一句能定位的话。**不吞、不降级成静默空操作** ——
        // 静默的后果是"用户以为移好了，树没变"，而本仓吃过这一类。
        throw new Error(`改父被拒绝（${verdict.reason}）：${entityId} → ${parentId ?? '顶级'}`);
      }
      // `undefined` → `null`：null 能穿过 JSON 表达"清除"（与 setNote 同）。
      return update(entityId, { parentId: verdict.parentId ?? null });
    },

    moveToProject(entityId, projectId) {
      return update(entityId, { projectId: projectId ?? null });
    },

    async bulkMoveToProject(entityIds, projectId) {
      const ids = [...new Set(entityIds)];
      if (ids.length === 0) return;
      const [first, ...rest] = ids;
      if (first === undefined) return;
      if (ids.some((id) => taskOf(id) === undefined)) {
        throw new Error('批量移动包含不存在的任务');
      }
      await ctx.dispatch({
        entityType: 'TASK' as EntityType,
        entityId: first,
        ...(rest.length === 0 ? {} : { entityIds: rest }),
        opType: OpType.Batch,
        payload: { projectId: projectId ?? null },
      });
    },

    // 🔴 **必须是 `async`。** 校验失败时 `throw` 会变成一个**被拒绝的 Promise** ——
    // 与接口签名（`Promise<void>`）一致。写成非 async 的话它会**同步抛出**：
    // 调用方 `void actions.setTags(...)` 或 `.catch(...)` 都接不住，
    // 异常会直接穿过 React 的事件处理函数冒到顶层。
    // （这是本仓库"接口说的是 Promise、实际同步抛"的第 N 次 —— 测试当场抓到了。）
    async setTags(entityId, tagIds) {
      // 去重：界面上"点两次同一个标签"不该写出 `[a, a]` —— 那样这条任务的
      // 标签数会比标签总数还多，而没有任何一处会报错。
      const unique = [...new Set(tagIds)];

      /**
       * 🔴 **每个标签都必须真的存在且没被删。**
       *
       * 写进一个悬空 id 的后果是"任务上挂着一个任何视图都查不到的标签"：
       * 界面上表现为"标签数对不上"，而 op-log 里只有一条看起来完全正常的 UPD。
       * 这类"数据里有个引用、视图里找不到目标"最难查，所以在**写入侧**就拦住。
       *
       * （`setDueDate` / `setNote` 之类的同类动作不校验任务是否存在 —— 这里
       *   保持与它们一致的形状：只校验**本动作新引入**的那个风险，即标签引用。）
       */
      for (const id of unique) {
        const tag = ctx.getState().tags[id];
        if (tag === undefined || tag.deletedAt !== undefined) {
          throw new Error(`找不到标签「${id}」`);
        }
      }

      // 空集合写 `null` 而不是 `[]` —— 见接口注释。
      await update(entityId, { tagIds: unique.length === 0 ? null : unique });
    },

    async setRepeat(entityId, rule) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);

      if (rule === undefined) {
        // 两个字段一起清：只清一个会留下"有锚点、没规则"的半截状态。
        await update(entityId, { repeatRule: null, repeatDtstart: null });
        return;
      }

      if (!isValidRecurrenceRule(rule)) throw new Error(`无效的重复规则：${rule}`);

      // 锚点钉一次：已有截止日就用它，否则用今天 —— 并顺手把截止日补上。
      // 不补的话会出现"有规则、没日子"的任务，它在任何日期视图里都不出现。
      const anchor = dueLocalDateOf(task) ?? today(now());
      await update(entityId, {
        repeatRule: rule,
        repeatDtstart: anchor,
        ...(task.dueDate === undefined ? { dueDate: startOfDay(now()) } : {}),
      });
    },

    async setRepeatAfterCompletion(entityId, on) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      // 关掉写成 null，见接口上那段注释：让"没设过"和"设过又关掉"同形。
      await update(entityId, { repeatAfterCompletion: on ? true : null });
    },

    async skipOccurrence(entityId) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      const repeat = repeatOf(task);
      if (repeat === undefined) throw new Error('这条任务没有重复规则，没有"这一次"可以跳过');

      // 「这一次」= 当前到期日；没有到期日就退到规则锚点（正常数据不会缺，
      // 但坏数据不该在这里抛一个让人看不懂的错）。
      const skipped = dueLocalDateOf(task) ?? repeat.dtstart;
      const exDates = withExDate(repeat.exDates, skipped);
      const next = nextOccurrence(repeat.rule, repeat.dtstart, skipped, { exDates });
      if (next === undefined) {
        // 规则用尽（`COUNT`/`UNTIL`）：没有"下一次"。此时**不写 op** ——
        // 写一条"把这个日期记进 exDates 但日期不动"的 op 只会留下一个静默的死角。
        throw new Error('这条重复已经走到最后一次，没有下一次可以跳过去');
      }

      await update(entityId, {
        exDates,
        dueDate: parseLocalDate(next).getTime(),
        // 与 `completeTask` 同一条：老数据没有 `dueDateLocal` 就**不新造**它，
        // 否则"一条任务从哪天开始带本地日期"会变成一次没有理由的数据变更。
        ...(task.dueDateLocal !== undefined ? { dueDateLocal: next } : {}),
      });
      return { skipped, next };
    },

    repeatOf(entityId) {
      return repeatOf(taskOf(entityId));
    },

    listTasks(): Task[] {
      // 🔴 未删除 **且** 未放弃 —— 放弃那一层在这里滤，不归调用方滤（ADR-0048 I5）。
      return listAlive(ctx.getState().tasks)
        .filter((task) => !isAbandoned(task))
        .sort(byPinnedFirst<Task>(byCreatedAtOrder));
    },

    listAbandonedTasks(): Task[] {
      // 与 `listTasks()` 共用同一个"未删除"判据与同一份顺序，只有放弃那一层反过来。
      return listAlive(ctx.getState().tasks)
        .filter(isAbandoned)
        .sort(byPinnedFirst<Task>(byCreatedAtOrder));
    },

    listPendingTasks(): Task[] {
      // 与 listTasks 同一份顺序、同一个"未删除 + 未放弃"判据 —— 只有"未完成"是新增的。
      return listAlive(ctx.getState().tasks)
        .filter((task) => !isAbandoned(task) && task.completedAt === undefined)
        .sort(byPinnedFirst<Task>(byCreatedAtOrder));
    },

    listTrashed(): Task[] {
      // 回收站 = 有墓碑、且没有被彻底删除。判据、顺序、"挑 + 排"这一遍
      // 都在领域层（`entities.ts` 的 `trashedIn`）—— 便签、清单、习惯
      // 共用同一个答案，不许这里再写一份。
      return trashedIn(Object.values(ctx.getState().tasks));
    },

    async setChecklist(entityId, items) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      // 覆盖式重写时，**同 id 的旧条目**上那个检查项级提醒（`reminderAt`）必须带过来。
      // 不带过来 = 用户/AI 只是改了下清单文本，却把设好的检查项提醒静默清空了
      // （`reminderAt` 不在这个入参形状里，天然读不到它）。清提醒只走
      // `setChecklistItemReminder(…, undefined)`，不靠"重写整组"来清。
      const prevById = new Map((task.checklist ?? []).map((it) => [it.id, it]));
      const normalized = items.map((it) => {
        const id = typeof it.id === 'string' && it.id !== '' ? it.id : makeId();
        const prev = prevById.get(id);
        return {
          id,
          text: it.text,
          done: it.done === true,
          ...(prev?.reminderAt !== undefined ? { reminderAt: prev.reminderAt } : {}),
        };
      });
      await update(entityId, { checklist: normalized });
    },

    async addChecklistItem(entityId, text) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      const id = makeId();
      await update(entityId, {
        checklist: appendChecklistItem(task.checklist ?? [], { id, text, done: false }),
      });
      return id;
    },

    async updateChecklistItemText(entityId, itemId, text) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      await update(entityId, { checklist: checklistSetText(task.checklist ?? [], itemId, text) });
    },

    async removeChecklistItem(entityId, itemId) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      await update(entityId, { checklist: checklistRemoveItem(task.checklist ?? [], itemId) });
    },

    async toggleChecklistItem(entityId, itemId, done) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      const next = checklistToggleItem(task.checklist ?? [], itemId, done);
      // 全勾 → 同一条 UPD 里原子地把父任务置完成（仅非重复 / 未放弃 / 未完成）。
      if (done && shouldAutoCompleteFromChecklist(task, next)) {
        await update(entityId, { checklist: next, completedAt: now() });
      } else {
        await update(entityId, { checklist: next });
      }
    },

    async reorderChecklistItem(entityId, itemId, toIndex) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      await update(entityId, { checklist: checklistReorderItem(task.checklist ?? [], itemId, toIndex) });
    },

    async setChecklistItemReminder(entityId, itemId, reminderAt) {
      const task = taskOf(entityId);
      if (task === undefined) throw new Error(`找不到任务「${entityId}」`);
      const items = task.checklist ?? [];
      if (!items.some((it) => it.id === itemId)) {
        // 写之前 throw：给一条不存在的检查项写提醒，用户会以为"设上了"。
        throw new Error(`任务「${entityId}」里没有检查项「${itemId}」`);
      }
      if (
        reminderAt !== undefined &&
        (!Number.isFinite(reminderAt) || !Number.isInteger(reminderAt) || reminderAt <= 0)
      ) {
        // 形状闸门（正整数 epoch ms）；"过去 / 太远"由宿主按 `reminderRejection` 判。
        throw new Error(`检查项提醒时刻必须是正整数 epoch ms，收到 ${String(reminderAt)}`);
      }
      await update(entityId, { checklist: checklistSetReminder(items, itemId, reminderAt) });
    },

    findTask: taskOf,
  };
}

/** 未软删除的任务（顺序未定义，调用方自己 sort）。 */
function listAlive(tasks: Record<string, Task>): Task[] {
  return Object.values(tasks).filter(isLive);
}

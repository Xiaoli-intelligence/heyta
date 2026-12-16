/**
 * 任务 store（Web 壳）
 * ======================
 *
 * 这里只做两件事：
 *   1. 把 op-log 引擎的物化状态同步进 zustand（`onEngineChange`）
 *   2. 把界面意图转交给 `@heyta/app-host` 的 `createTaskActions`
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 本文件被**改造过**，改的是一处真实的架构违规（AGENTS.md §3.5）：
 *
 * 它原先自己拼 `TASK` 的 op，7 处 `entityType: 'TASK'` 字面量就写在这里。
 * 而 `createTaskActions` **早就存在**、移动端一直在用 ——
 * 也就是说"重复"在文件头被记了一笔之后**还活了很久**，因为当时没有门禁钉住它
 * （现在有了：`pnpm check:layering` 的 `no-op-construction-in-apps`）。
 *
 * 收编时对齐了这些**已经漂移**的地方：
 *
 * | 行为 | 旧（自己拼） | 新（app-host 单一实现） |
 * |---|---|---|
 * | 新任务 id | `task-${Date.now()}-${counter}`（**每刷新页面计数器归零**）| `newTaskId()`（带 Hermes 回退）|
 * | 空标题 | 静默 return | 动作层**抛错**；"按键时空回车什么都不做"由界面判断 |
 * | 任务不存在时 `toggleComplete` | 静默 return | **抛错**（见下）|
 *
 * 关于最后一条：静默 return 会掩盖"界面上摆着一个已经被删掉的任务"这类真问题，
 * 让它在用户点下去之后**什么都不发生、也不报错**。方向判断（完成 → 取消完成）
 * 现在由动作层负责，这一层连读都不用读，也就没有理由再吞掉错误。
 * ─────────────────────────────────────────────────────────────────────────
 */

import { create } from 'zustand';

import {
  Priority,
  Quadrant,
  bucketByQuadrant,
  trashedIn,
  filterTasks,
  INBOX_FILTER,
  ALL_TASKS_FILTER,
  type QuadrantTaskPatch,
  type Task,
  type TaskFilter,
} from '@heyta/domain';
import { emptyState, type MaterializedState } from '@heyta/op-log';
import {
  createAiFeedbackActions,
  createLocalApiHost,
  createPreferenceCorrectionActions,
  captureInferredMemories,
  captureStatedMemory,
  createTaskActions,
  createTaskTemplateActions,
  createUserMemoryActions,
  type ActionContext,
  type TaskActions,
  type AiFeedbackInput,
  type AddUserMemoryInput,
  type LocalApiHostOptions,
  type NewTaskFields,
  type WidgetDrainTasks,
} from '@heyta/app-host';
import type { LocalApiHost } from '@heyta/local-api';

import {
  __resetOpLogForTests as resetEngine,
  currentState,
  dispatchIntent,
  dispatchChecked,
  initOpLog as initShared,
  onEngineChange,
  restoreHistoryFromSession,
} from '../../lib/oplog.js';

/**
 * 🔴 **类型与判据都来自 `@heyta/domain`，这里只做转发。**
 *
 * 它们原先就定义在这个文件里 —— 那是 M1 违规："哪些任务算今天的"
 * 是产品语义，而 `apps/web` 是壳。移动端拿不到，于是自己又写了一份分组
 * （见 `packages/domain/src/task-filter.ts` 文件头）。
 */
export type { TaskFilter } from '@heyta/domain';

interface TaskState {
  /** 物化状态快照。**由 op-log 引擎提供，不是自建的真相。** */
  entities: MaterializedState;
  filter: TaskFilter;
  /** 离开范围行去查看清单时，仍保留同一个返回入口。 */
  primaryScope: Extract<TaskFilter, { kind: 'all' }>;
  /** 当前时间，供象限归类。显式存下来避免渲染间漂移。 */
  now: number;
  ready: boolean;
  /**
   * 最近一次**用户任务动作**的失败（封闭词表的码，不是文案）。
   *
   * 🔴 原来这个字段只有声明、没有任何一处写它，也没有任何一处读它 ——
   * 于是 `void store.deleteTask(id)` 那批调用点把拒绝丢在地上，
   * 用户看到的是"点了一下、什么都没发生"（布局审计 §8.2 第 12 条）。
   *
   * 写成**码**而不是句子，理由有两条：文案的唯一事实源是 `packages/i18n`
   * （AGENTS §5），而 store 不是 React 组件、拿不到 `t()`；
   * 更要紧的是**不许把内部错误原文渲染给用户**（同 `card-export` 那次更正）。
   * 谁显示它：`features/tasks/TaskActionError.tsx`。
   */
  error?: TaskActionFailureCode;

  addTask: (title: string, over?: NewTaskFields) => Promise<void>;
  toggleComplete: (id: string) => Promise<void>;
  bulkSetCompleted: (ids: readonly string[], completed: boolean) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
  bulkDeleteTask: (ids: readonly string[]) => Promise<void>;
  bulkRestoreTask: (ids: readonly string[]) => Promise<void>;
  /**
   * 从回收站恢复。**走 op-log**（一条 `UPD { deletedAt: null }`），
   * 所以另一台设备回放后也会看到条目回来 —— 不是只改本地 UI 状态。
   */
  /** 还原（`false` = 它本来就在回收站外面，没写 op）。 */
  restoreTask: (id: string) => Promise<boolean>;
  /** 彻底删除（不可逆）。用户已二次确认。`false` = 它已经被彻底删过。 */
  purgeTask: (id: string) => Promise<boolean>;
  /**
   * 改标题（W7：`app-host` 的 `rename` 一直存在，Web 上却没有任何调用点 ——
   * 详情卡标题只读。trim / 空标题 throw / 存在性 throw 全在动作层）。
   */
  renameTask: (id: string, title: string) => Promise<void>;
  setPriority: (id: string, priority: Priority) => Promise<void>;
  /**
   * 指派 / 清除指派人（写 `Task.assigneeUserId`，ADR-0062 决策 7 / ADR-0088）。
   *
   * 🔴 **只转交**，走**既有**写路径 `taskActions.patchDetails(id, { assigneeUserId })`
   * —— 一个用户手势 = 一条 `UPD` op（§3.4）。本层不预读、不判断"这条清单共享没共享"：
   * 那个判断是界面上「这一格要不要画」的事（`shareId` 有没有），不是写语义。
   * `undefined` = 清除（`patchDetails` 把 `null` 写进载荷）；语义只对共享清单内的任务有意义。
   */
  setAssignee: (id: string, assigneeUserId: string | undefined) => Promise<void>;
  /**
   * 置顶 / 取消置顶（写 `Task.pinnedAt`，ADR-0083 §3.2）。
   *
   * 🔴 顺序**不在这里排**：这一层只把意图发出去。界面上的行序由领域的
   * `sortTasks`（`packages/domain/src/task-order.ts`）决定，共享 `TaskList` 每组调一次。
   * ⚠️ 2026-11-04 浏览器腿实测：那一档当时**不看** `pinnedAt`，于是 web 上点「置顶」
   * 写进了字段、行却一行都不动（移动端不坏，因为它读的是 `listTasks()` 那份已排好的序）。
   * 修在 `sortTasks` 里（那里是唯一那份），不在这里补排 —— 这里补就是第二套口径。
   */
  setPinned: (id: string, pinned: boolean) => Promise<void>;
  /**
   * 放弃 / 恢复（写 `Task.abandonedAt`，任务的第五个独立状态，ADR-0083 §3.1）。
   *
   * 🔴 这一格补的是**零入口**（R14 · A1）：`TaskActions.setAbandoned` 与移动端的
   * 调用点从 ADR-0083 起就在（`packages/app-host/src/actions.ts:870`），
   * 而 Web 侧连一个 store 方法都没有 —— 于是共享词汇表里的 `abandon` 在 Web 上
   * 无处落地。本层只转交，语义（幂等：状态没变就不写 op）在动作层。
   */
  setAbandoned: (id: string, abandoned: boolean) => Promise<void>;
  /**
   * R3「跳过这一次」：把当前这一次跳过去（到期日推进到下一次，规则不动）。
   *
   * 🔴 只转发。判据（有没有下一次、写哪几个字段）在 `TaskActions.skipOccurrence`；
   * 本层不许预读 `repeatRule` 再自己判断一次 —— 那会变成两套"这条能不能跳"的裁决。
   */
  skipOccurrence: (id: string) => Promise<void>;
  /**
   * R4①：手动排序写 `Task.order`。**一次拖动 = 一条 op** ——
   * 所以它只收**一条**（不是数组）：收数组就等于默许"一次拖拽写 N 条"，
   * 而那是 §3.4 明令要拦的形状（顺序是连续量，批量写会整片覆盖）。
   */
  setOrder: (id: string, order: number) => Promise<void>;
  bulkSetPriorities: (entries: readonly { id: string; priority: Priority }[]) => Promise<void>;
  setImportant: (id: string, important: boolean) => Promise<void>;
  /**
   * 一次拖放 = 一条 op。计划来自领域层的 `planQuadrantDrop`。
   * 不要拆成 `setImportant` + `setDueDate` 两次 —— 那会写出两条 op。
   */
  setQuadrantDrop: (id: string, plan: QuadrantTaskPatch) => Promise<void>;
  setDueDate: (id: string, dueDate: number | undefined, dueDateLocal?: string) => Promise<void>;
  /**
   * 排期（时间线 P2，ADR-0043）。时间线板的拖拽出口：泳道拖上轴 / 拖条移动 /
   * 拖边改时长都汇到这里 —— 一次调用 = 一条 op（动作层钉死，见 `TaskActions.setSchedule`）。
   */
  setSchedule: (id: string, schedule: { startDate?: number; startDateLocal?: string; durationMinutes?: number }) => Promise<void>;
  /**
   * 顺延：把**逾期**任务推到今天、保留时刻（滴答分组「顺延」同款）。
   *
   * 🔴 语义（推到哪、保不保留时刻）在 `app-host` 的 `postponeToToday`，
   * 界面只说"用户要顺延这一条"。幂等边界（已完成/无日期/不逾期不写 op）
   * 也由动作层钉死 —— 界面按钮会过时，动作层不会。
   */
  postponeToToday: (id: string) => Promise<void>;
  /** 写备注。AI 拆解出的清单就是经这里落到 `Task.note` 的。 */
  setNote: (id: string, note: string | undefined) => Promise<void>;
  changeDependency: TaskActions['changeDependency'];
  /** 整组覆盖任务结构化子项。 */
  setChecklist: (id: string, items: readonly { id?: string; text: string; done?: boolean }[]) => Promise<void>;
  addChecklistItem: (id: string, text: string) => Promise<void>;
  updateChecklistItemText: (id: string, itemId: string, text: string) => Promise<void>;
  removeChecklistItem: (id: string, itemId: string) => Promise<void>;
  toggleChecklistItem: (id: string, itemId: string, done: boolean) => Promise<void>;
  reorderChecklistItem: (id: string, itemId: string, toIndex: number) => Promise<void>;
  moveToProject: (id: string, projectId: string | undefined) => Promise<void>;
  bulkMoveToProject: (ids: readonly string[], projectId: string | undefined) => Promise<void>;
  /**
   * 改任务的父（子任务）。
   *
   * `undefined` = 提为顶级。
   * 🔴 **失败会 `throw`**（环 / 超深 / 超子数 / 找不到）—— 界面要用
   * `@heyta/ui` 的 `subtaskRejectionMessageKey` 把它翻成人话，**不许吞掉**。
   */
  setParent: (id: string, parentId: string | undefined) => Promise<void>;
  createSubtask: (parentId: string, title: string) => Promise<string>;
  /**
   * 覆盖式设置任务的标签集合（**一次调用 = 一条 op**）。
   *
   * ⚠️ 传的是**整组**，不是"加一个" —— 契约见
   * `packages/app-host/src/actions.ts` 的 `TaskActions.setTags`。
   * 算出"用户想要的那一组"是界面的事。
   */
  setTags: (id: string, tagIds: string[]) => Promise<void>;
  /**
   * 设置重复规则（RFC 5545 RRULE 串）；传 `undefined` 取消重复。
   *
   * 🔴 **规则串由调用方从 `Recurrence.*` / `repeatPresetRule()` 构造，不要手拼**
   * （契约见 `packages/app-host/src/actions.ts` 的 `TaskActions.setRepeat`）。
   * 锚点（`repeatDtstart`）由 app-host 钉一次，界面不许自己算。
   */
  setRepeat: (id: string, rule: string | undefined) => Promise<void>;
  /**
   * 开 / 关「完成后顺延」。**另一个意图、另一个 op**（§3.4），所以不与 `setRepeat` 合并；
   * 契约与"关掉写成 null"的理由在 `TaskActions.setRepeatAfterCompletion`。
   */
  setRepeatAfterCompletion: (id: string, on: boolean) => Promise<void>;
  /**
   * 记录用户对一次 AI 建议的处置（采用 / 改后采用 / 拒绝）。
   *
   * 🔴 走 op-log，因此**跨设备同步** —— 换台设备 AI 不必重新学一遍。
   * 只记计数与枚举，不记内容（见 `AiFeedback`）。
   */
  recordAiFeedback: (input: AiFeedbackInput) => Promise<void>;
  /**
   * 忘掉一条偏好（用户纠正）。写 op-log，因此跨设备同步。
   *
   * 🔴 必须持久化：不持久化的话每次打开设置都要再删一遍，
   * 而"删了又回来"会让整个记忆层失去可信度。
   */
  suppressPreference: (preferenceId: string) => Promise<void>;
  /** 撤销一次「忘掉」。 */
  restorePreference: (correctionId: string) => Promise<void>;
  /** 记住一句用户明说的话（写 op-log，跨设备）。 */
  addUserMemory: (input: AddUserMemoryInput) => Promise<string>;
  /** 从一句输入里捕获明说记忆；不是明说句式时返回 `null`。 */
  captureStatedMemory: (text: string) => Promise<string | null>;
  /**
   * 发送时的一次捕获：先按明说处理；不是明说且 `autoInfer` 才走规则推断。
   *
   * 推断落 pending；没有确认之前不进 prompt。
   */
  captureMemories: (text: string, autoInfer: boolean) => Promise<void>;
  /** 改一条陈述记忆的正文（重算主题与指纹）。 */
  updateUserMemory: (id: string, text: string) => Promise<void>;
  /** 忘记一条陈述记忆（清正文、留指纹）。 */
  forgetUserMemory: (id: string) => Promise<void>;
  /** 确认一条推断记忆（pending → active）。 */
  confirmUserMemory: (id: string) => Promise<void>;
  /** 将指定任务存为可复用模板。 */
  saveTaskAsTemplate: (taskId: string, name: string) => Promise<string>;
  /** 从模板创建一条新任务。 */
  createTaskFromTemplate: (templateId: string) => Promise<string>;
  /** 重命名任务模板。 */
  renameTemplate: (templateId: string, name: string) => Promise<void>;
  /** 软删除任务模板（进回收站）。 */
  removeTemplate: (templateId: string) => Promise<void>;
  setFilter: (filter: TaskFilter) => void;
  refreshNow: () => void;
}

/**
 * 初始化 op-log（**委托给共享单例**）。
 *
 * ⚠️ 不在这里自己 new OpLogEngine：四个 feature store 各建一个引擎的话，
 * 它们会各自持有**不同的向量时钟** —— A store 写的 op 对 B store 的引擎
 * 是"没见过的因果"，冲突判定随即失真，并发写入会被误判。
 */
export function initOpLog(dbName = 'heyta'): Promise<void> {
  const p = initShared(dbName);
  return p.then(() => {
    /**
     * R19：把会话里的撤销栈装回来 —— **⌘Z 必须活过刷新**。
     *
     * 放在这里而不是界面里，因为它是"引擎刚就绪"这件事的下一步，与 `entities`
     * 第一次读数同一时刻。`dbName` 一起传下去，换库后旧栈自动作废
     * （旧栈里的反向 op 指向另一个库的实体，装回去只会得到一串 `stale`，
     * 而用户会以为撤销坏了）。
     *
     * ⚠️ 必须在 `initShared()` 之后：`restoreHistoryFromSession` 要 `requireEngine()`。
     */
    restoreHistoryFromSession(dbName);
    useTaskStore.setState({ entities: currentState(), ready: true });
  });
}

/** 仅供测试。 */
export function __resetOpLogForTests(): void {
  resetEngine();
}

/**
 * 「用户发起的任务写入失败了」这一件事的**码**（封闭词表）。
 *
 * 只有一枚是刻意的：动作层抛出来的原因有很多种（引擎没初始化、实体不存在、
 * 存储写不进去），但对用户来说症状是同一个 —— **这一步没生效**。
 * 逐种原因各配一句界面文案会要求上游先把原因分类，而它现在分不出来；
 * 把 `error.message` 原样贴到界面上则是把内部信息当文案（`card-export` 那次改过同样的错）。
 */
export type TaskActionFailureCode = 'write-failed';

/**
 * 🔴 失败要落到一个界面读得到的地方（布局审计 §8.2 第 12 条）。
 *
 * 挂在这里而不是逐条包那 ~30 个动作，是因为**每一条真正落库的写都必须穿过这两个口**
 * （`dispatch` / `dispatchChecked`）：逐条包会漏、会把"哪些算用户意图"这个判断
 * 写散，而新动作从 `app-host` 长出来时不会自带包装。
 *
 * 🔴 **这条线覆盖不到的那一格，如实记下**：动作层在**发 op 之前**的校验抛出
 * （`actions.ts` 的 `setCompleted` / `rename` 那句 `找不到任务「…」`）不经过这里，
 * 所以不会亮这一行。那种情况的症状本身是"这一条已经不在了"——
 * 列表会在下一次物化时把它摘掉，界面给出的就是行消失了。
 * 要把它也覆盖进来，得把这层包装从 dispatch 口移到 store 的动作对象上
 * （`create()` 里那 30 个方法整体包一次），那是另一刀的半径。
 *
 * 记完照原样再抛 —— 上层（AI 提案、小组件 drain、导入）要的是**原始错误**，
 * 不是被界面吞掉后的静默。
 */
async function withActionFailure<T>(run: () => Promise<T>): Promise<T> {
  try {
    const value = await run();
    // 成功要清掉上一条：不清的话，一次失败之后每次正常操作都还挂着"没保存成功"。
    useTaskStore.setState({ error: undefined });
    return value;
  } catch (error) {
    useTaskStore.setState({ error: 'write-failed' });
    throw error;
  }
}

/**
 * 动作层的宿主上下文。
 *
 * 与专注 store 用的是同一个形状 —— 两个 store 各写一份 `{dispatch, getState}`
 * 是可以接受的，因为它只是**两个函数引用**，不含任何判断；
 * 一旦它开始包含判断（比如"离线时排队"），就该抽走。
 *
 * ⚠️ 现在这两个引用**各带一层失败记录**（`withActionFailure`），
 * 所以"只是两个函数引用"这句已经不完全准确了 —— 它含的是"失败往哪儿记"这一条判断。
 */
const actionContext: ActionContext = {
  dispatch: (intent) => withActionFailure(() => dispatchIntent(intent)),
  dispatchChecked: (build) => withActionFailure(() => dispatchChecked(build)),
  getState: currentState,
};

const taskActions = createTaskActions(actionContext);
export const createTaskWithId = taskActions.create;
const templateActions = createTaskTemplateActions(actionContext);

/**
 * 小组件 drain 需要的那两个动作。
 *
 * 🔴 **在这里导出、不在 `pwa/` 里重新 `createTaskActions`。**
 * 再建一份的话，`findTask` 读的会是**当时**的 `currentState()`，
 * 而 `setCompleted` 走的是**同一个** dispatch —— 看起来一样，
 * 但第二份 `taskActions` 会在未来"动作层开始持有状态"时静默分叉。
 * 类型也**故意收窄**成 `WidgetDrainTasks`（见 app-host 的注释）：
 * 以后 `TaskActions` 长大时，小组件这条路的权限不会被顺手放宽。
 */
export const widgetDrainTasks: WidgetDrainTasks = {
  findTask: (entityId) => taskActions.findTask(entityId),
  setCompleted: (entityId, completed) => taskActions.setCompleted(entityId, completed),
};

/**
 * 内置 AI 调工具用的**进程内**宿主。
 *
 * 🔴 复用 `createLocalApiHost()` —— 与 MCP 侧是**同一份**工具执行语义
 * （受保护条目投影、参数校验、`submit` → `dispatch`）。这里不重写任何一条：
 * 重写就会出现"同一个 `list_tasks` 在 AI 路径与 MCP 路径返回不同的东西"。
 *
 * ⚠️ `isReadable: () => true` 是**如实**的：heyta 目前没有"受保护条目"这个产品概念
 * （ADR-0011 §6.1 与 `ai-open-decisions.md` 决策 1：先不做）。
 * 将来接解密失败那条路径时，只需要改这一处。
 */
export function createAiToolHost(
  options: Pick<LocalApiHostOptions, 'memoryEnabled' | 'getDurationPreferenceHints'> = {},
): LocalApiHost {
  return createLocalApiHost(actionContext, taskActions, {
    isReadable: () => true,
    ...options,
  });
}
/**
 * 反馈动作。**与任务动作分开**：它写的不是用户内容，而是"用户怎么用 AI"。
 * 混在一起会让"任务写入"这个语义变得不清晰。
 */
const aiFeedbackActions = createAiFeedbackActions(actionContext);
const correctionActions = createPreferenceCorrectionActions(actionContext);
/** 陈述记忆的唯一写路径（见 `app-host/src/user-memory-actions.ts`）。 */
const userMemoryActions = createUserMemoryActions(actionContext);

/** 引擎状态变化 → 同步进 store。 */
onEngineChange(() => {
  useTaskStore.setState({ entities: currentState() });
});

// 旧版列表和看板都包含已归类任务，升级后保留原范围。新设备从未归类任务开始。
function initialTaskScope(): TaskState['primaryScope'] {
  try {
    const saved = localStorage.getItem('heyta.tasks.scope');
    if (saved === 'all' || (saved === null && (localStorage.getItem('heyta.tasks.board') !== null ||
      localStorage.getItem('heyta.lastView') === 'kanban'))) return ALL_TASKS_FILTER;
  } catch { /* 无持久化权限时仍可本地操作。 */ }
  return INBOX_FILTER;
}

const primaryScope = initialTaskScope();

export const useTaskStore = create<TaskState>((set) => ({
  entities: emptyState(),
  filter: primaryScope,
  primaryScope,
  now: Date.now(),
  ready: false,

  addTask: async (title, over) => {
    // ⚠️ 这条判断是**交互**决策（用户按了空回车），不是数据决策 ——
    // 所以它留在这里，而动作层对空标题抛错（见 `TaskActions.create` 的注释）。
    if (title.trim() === '') return;

    // ⚠️ 唯一写入口（D4）。没有 `set({ entities: ... })` 这种捷径 ——
    // 现在连"自己拼 op"这条捷径也没有了。
    await taskActions.create(title, over);
  },

  toggleComplete: async (id) => {
    // 方向（完成 ↔ 取消完成）由动作层决定，这一层不读状态、也不吞错。
    await taskActions.toggleCompleted(id);
  },

  bulkSetCompleted: async (ids, completed) => {
    await taskActions.bulkSetCompleted(ids, completed);
  },

  deleteTask: async (id) => {
    // 软删除（墓碑）。`DEL` op 由 reducer 转成 `deletedAt` ——
    // 物理删除会让同步端永远看不到这次删除。
    await taskActions.remove(id);
  },

  bulkDeleteTask: async (ids) => {
    await taskActions.bulkRemove(ids);
  },

  bulkRestoreTask: async (ids) => {
    await taskActions.bulkRestore(ids);
  },

  restoreTask: async (id) => {
    // 恢复同样是一次 op（`UPD { deletedAt: null }`）。这里**不碰 entities** ——
    // 绕开 op-log 直接改状态就同步不出去，也会在下次同步时被墓碑覆盖回来。
    return taskActions.restore(id);
  },

  purgeTask: async (id) => {
    // 写 `purgedAt` 标记（可加性字段，不 bump schema）。墓碑保留 ——
    // 清掉它会让离线端把这条旧数据又同步回来。
    return taskActions.purge(id);
  },

  renameTask: async (id, title) => {
    // 校验（trim / 空标题 throw / 找不到任务 throw）全在动作层，与本文件其余
    // 写入同一条纪律：这里不预读状态、也不吞错 —— "界面摆着已被删掉的任务"
    // 这类真问题要能一路冒出来（见文件头 toggleComplete 那条）。
    await taskActions.rename(id, title);
  },

  setPriority: async (id, priority) => {
    await taskActions.setPriority(id, priority);
  },

  setAssignee: async (id, assigneeUserId) => {
    // 复用既有的 `patchDetails` 写路径（ADR-0088 的唯一写入通道）。
    // `undefined` → `null`（清除指派），一条 UPD op。
    await taskActions.patchDetails(id, { assigneeUserId: assigneeUserId ?? null });
  },

  setPinned: async (id, pinned) => {
    await taskActions.setPinned(id, pinned);
  },

  setAbandoned: async (id, abandoned) => {
    // 幂等边界（"已经是这个状态"不写 op）在 `TaskActions.setAbandoned` 里，
    // 与置顶同一条分工：本层不预读状态、也不吞错。
    await taskActions.setAbandoned(id, abandoned);
  },

  skipOccurrence: async (id) => {
    // 抛错（不是重复任务 / 规则已走到尽头）由动作层给一句人话，本层原样冒出去。
    await taskActions.skipOccurrence(id);
  },

  setOrder: async (id, order) => {
    // 值域校验（不许落进"未排序"的合成键区间）在 `TaskActions.setOrder` 里。
    await taskActions.setOrder(id, order);
  },

  bulkSetPriorities: async (entries) => {
    await taskActions.bulkSetPriorities(entries);
  },

  setImportant: async (id, important) => {
    // 四象限的"重要"维度。四象限矩阵的拖拽会改这个 + dueDate。
    await taskActions.setImportant(id, important);
  },

  setQuadrantDrop: async (id, plan) => {
    // 一次拖放 = 一条 op。投放计划由领域层的 `planQuadrantDrop` 算出来
    // （4 象限 × 3 种截止时间状态的穷举测试在 packages/domain）。
    // 这里**只写一次**，不拆成 setImportant + setDueDate 两次 ——
    // 那会产生两条 op，且中间态"重要已改、期限还没改"是可见的。
    await taskActions.setQuadrantDrop(id, plan);
  },

  setDueDate: async (id, dueDate, dueDateLocal) => {
    // `undefined` → 动作层写成 `null`。null 表示"清除截止时间"，
    // 能穿过 JSON；undefined 会在 `JSON.stringify` 时被丢掉，
    // 于是"清除"在另一端静默失效。
    await taskActions.setDueDate(id, dueDate, dueDateLocal);
  },
  setSchedule: async (id, schedule) => {
    // 只转交：字段语义（点名才写 / 夹取 / 非法 throw）全部在动作层 —— 本层不复制。
    await taskActions.setSchedule(id, schedule);
  },
  postponeToToday: async (id) => {
    await taskActions.postponeToToday(id);
  },

  recordAiFeedback: async (input) => {
    await aiFeedbackActions.record(input);
  },
  suppressPreference: async (preferenceId) => {
    await correctionActions.suppress(preferenceId);
  },
  restorePreference: async (correctionId) => {
    await correctionActions.restore(correctionId);
  },
  addUserMemory: async (input) => userMemoryActions.add(input),
  captureStatedMemory: async (text) => captureStatedMemory(userMemoryActions, text),
  captureMemories: async (text, autoInfer) => {
    const stated = await captureStatedMemory(userMemoryActions, text);
    if (stated !== null || !autoInfer) return;
    await captureInferredMemories(userMemoryActions, text);
  },
  updateUserMemory: async (id, text) => {
    await userMemoryActions.update(id, { text });
  },
  forgetUserMemory: async (id) => {
    await userMemoryActions.forget(id);
  },
  confirmUserMemory: async (id) => {
    await userMemoryActions.confirm(id);
  },
  changeDependency: taskActions.changeDependency,
  setNote: async (id, note) => {
    await taskActions.setNote(id, note);
  },
  setChecklist: async (id, items) => {
    await taskActions.setChecklist(id, items);
  },
  addChecklistItem: async (id, text) => {
    await taskActions.addChecklistItem(id, text);
  },
  updateChecklistItemText: async (id, itemId, text) => {
    await taskActions.updateChecklistItemText(id, itemId, text);
  },
  removeChecklistItem: async (id, itemId) => {
    await taskActions.removeChecklistItem(id, itemId);
  },
  toggleChecklistItem: async (id, itemId, done) => {
    await taskActions.toggleChecklistItem(id, itemId, done);
  },
  reorderChecklistItem: async (id, itemId, toIndex) => {
    await taskActions.reorderChecklistItem(id, itemId, toIndex);
  },

  moveToProject: async (id, projectId) => {
    await taskActions.moveToProject(id, projectId);
  },

  bulkMoveToProject: async (ids, projectId) => {
    await taskActions.bulkMoveToProject(ids, projectId);
  },

  createSubtask: (parentId, title) => taskActions.createSubtask(parentId, title),
  setParent: async (id, parentId) => {
    // 🔴 **不 catch、不吞**：拒绝原因要一路冒到界面去说清楚。
    // 领域层把"为什么不行"做成了封闭集合（cycle / depth / …），
    // 在这里降级成静默空操作就等于把它扔了 —— 而症状是
    // "用户以为移好了，树没变"，本仓吃过这一类。
    await taskActions.setParent(id, parentId);
  },

  setTags: async (id, tagIds) => {
    await taskActions.setTags(id, tagIds);
  },

  setRepeat: async (id, rule) => {
    await taskActions.setRepeat(id, rule);
  },

  setRepeatAfterCompletion: async (id, on) => {
    await taskActions.setRepeatAfterCompletion(id, on);
  },

  saveTaskAsTemplate: async (taskId, name) => templateActions.saveTaskAsTemplate(taskId, name),
  createTaskFromTemplate: async (templateId) => templateActions.createTaskFromTemplate(templateId),
  renameTemplate: async (templateId, name) => {
    await templateActions.renameTemplate(templateId, name);
  },
  removeTemplate: async (templateId) => {
    await templateActions.removeTemplate(templateId);
  },

  setFilter: (filter) => set(filter.kind === 'all' ? { filter, primaryScope: filter } : { filter }),
  refreshNow: () => set({ now: Date.now() }),
}));

// ─────────────────────────────────────────────────────────────
// 选择器（纯读，不改状态）
// ─────────────────────────────────────────────────────────────

export function selectVisibleTasks(state: TaskState, currentUserId?: string): Task[] {
  /**
   * 🔴 **一行委派，不再自己 switch。**
   *
   * 这里原先是一段 `switch (filter.kind)`，与移动端 `TasksScreen` 的分组
   * 是**两份互不校验的实现**。判据现在只有一份（`@heyta/domain`），
   * 加一个筛选分支（例如 `tag`）时，四端同时拿到它。
   */
  const filtered = filterTasks(Object.values(state.entities.tasks), state.filter, {
    now: state.now,
    /**
     * 🔴 `tags` 必须传（B 包 R8）：标签筛选那一支靠它把"被合并掉的标签"解析成目标标签。
     * 不传 ⇒ **按 B 筛不到只挂着 A 的任务**，而界面上它们明明带着 B 的标签
     *（症状是"合并之后我的任务不见了"，且不报错）。
     */
    tags: state.entities.tags,
    currentUserId,
  });
  /**
   * 🔴 2026-10-01：这里**不再"先筛再搜"** —— 列表只按 `filter` 出，
   * 搜索搬到了跨实体的浮层（`SearchPanel`，宿主用 `searchTasks` 扫**全部**任务）。
   *
   * 为什么可以搬走：浮层是"我记得有个东西，去找它"，它不该受"当前正在看哪个视图"
   * 约束 —— 一个 Spotlight 不会只在你当前打开的文件夹里找。
   * 顶栏那个内联输入框是另一件事（当前列表收窄），产品负责人拍板删掉，
   * 一个应用只留**一个**搜索入口。
   */
  return filtered;
}

export function selectQuadrantCounts(state: TaskState): Record<Quadrant, number> {
  const buckets = bucketByQuadrant(Object.values(state.entities.tasks), {
    now: state.now,
  });
  return {
    [Quadrant.UrgentImportant]: buckets[Quadrant.UrgentImportant].length,
    [Quadrant.ImportantNotUrgent]: buckets[Quadrant.ImportantNotUrgent].length,
    [Quadrant.UrgentNotImportant]: buckets[Quadrant.UrgentNotImportant].length,
    [Quadrant.Neither]: buckets[Quadrant.Neither].length,
  };
}

/**
 * 回收站列表：**已软删除且未彻底删除**的任务，最近删除的在前（同刻按 id）。
 *
 * 🔴 判据、顺序、"挑 + 排"这一遍**不在这里写**：权威是 `@heyta/domain` 的 `trashedIn`（
 *   里面是 `inTrash` / `byDeletedOrder`），与 `@heyta/app-host` 的
 *   `TaskActions.listTrashed()` 同一个答案。
 * 这里原来抄了一遍两段的实现（谓词 + 比较器），那正是本文件 `:349` 那段
 * "判据只有一份"要防的形状：**同一个决定落在两处，漂移只是时间问题**。
 * selector 保留是因为它只能读**传入的 state**：去读引擎单例会破坏 zustand 的
 * 引用稳定性约定（见 `App.tsx` 里 `useShallow` 那段记录的真实崩溃）。
 */
export function selectTrashedTasks(state: TaskState): Task[] {
  return trashedIn(Object.values(state.entities.tasks));
}

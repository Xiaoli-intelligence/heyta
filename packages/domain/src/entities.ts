/**
 * heyta 领域模型
 * =================
 *
 * 这一层**不 import 任何框架**。理由不是教条，而是：
 * op-log 的 apply 逻辑完全建立在这些函数之上。这一层有任何框架耦合，
 * 换 UI 框架（P2 要上移动端）时都会被放大成重写。
 *
 * 设计原则：
 *   1. **不变量写在类型里，能静态检查的不要留到运行时。**
 *   2. **持久化字段一律可选**（见 AGENTS.md §3.3）：新增必填字段会破坏
 *      每一个已有安装 —— 磁盘上的旧数据没有该字段，会在 hydration 时炸。
 *   3. **视图不建实体**：四象限、今日视图都是 TASK 的派生结果。
 */

import type { EntityType, TaskAutomationSource } from '@heyta/shared-schema';

import type { CategorySlot } from './activity-categories.js';
import type { LocalDate } from './date.js';
import type { ProjectIcon, ProjectKind, ProjectViewMode } from './project-settings.js';
// ⚠️ **仅类型导入**：`filter-rule.ts` 反过来 import 本文件的 `Priority` / `isCompleted`
// 等运行期件，写成值导入会造出运行时环。`import type` 编译后被抹掉，环就不存在。
import type { FilterRule } from './filter-rule.js';

/** 所有实体共有的元数据。 */
export interface EntityBase {
  /** 全局唯一 ID（客户端生成，离线可用）。 */
  id: string;
  /**
   * 创建时间（epoch ms）。
   *
   * ⚠️ 用数字而不是 Date：Date 序列化/反序列化会引入时区与精度问题，
   * 而 op-log 需要对时间戳做确定性比较（LWW）。
   */
  createdAt: number;
  updatedAt: number;
  /** 软删除标记（墓碑）。删除必须可同步、可恢复。 */
  deletedAt?: number;
  /**
   * 「已彻底删除」标记（回收站里的不可逆动作）。
   *
   * 🔴 **这是可加性的可选字段，不是 schema bump**（AGENTS.md §3.3）。
   *
   * 语义：`deletedAt !== undefined` 是**回收站**（可恢复）；
   * 再加上 `purgedAt !== undefined` 就是**已彻底删除**（回收站不再显示它，
   * 恢复动作会拒绝它）。墓碑本身**必须留着** —— 清掉 `deletedAt` 会让
   * 离线端把这条旧数据当成"从未删除"，又同步回来。
   *
   * ⚠️ **它不等于把 op-log 里的历史抹掉。** op-log 是只追加的事实日志，
   * `purgedAt` 只是给用户一个"从回收站移除且不可恢复"的终点。
   * 真正的加密擦除需要协议级支持，不在本字段的语义范围内 ——
   * 不要把它当"数据已经不存在"来宣传。
   *
   * 老客户端不认识它：读到一条带 `purgedAt` 的 op 只会当普通字段合并，
   * 而 `deletedAt` 仍在，于是行为与升级前一致（不复活、不显示）——
   * 这正是它不需要 bump schema 的原因。
   */
  purgedAt?: number;
}

/**
 * 「这条现在算在回收站里吗」—— 四态语义里**唯一一处**判回收站归属的地方。
 *
 * 🔴 两个条件都要，缺一不可：
 *  · 只看 `deletedAt` ⇒ 已彻底删除的条目会一直留在回收站里，而"彻底删除"
 *    这个动作在界面上就没有产出（用户点了、它还在）；
 *  · 只看 `purgedAt` ⇒ 一条活着的实体被误标 `purgedAt`（不该发生，但类型上
 *    挡不住）会凭空从回收站"消失"，而它其实还在所有视图里。
 *
 * 为什么放在领域层而不是各动作层各写一遍：`purge` 已经从任务扩到便签
 * （W1），下一步是清单与习惯（W4）。**"什么算在回收站里"是一个产品语义**
 * （AGENTS §3.5），写成 N 份就是 N 个可能各答一半的地方。
 *
 * 🔴 返回的是**类型谓词**而不是 `boolean`：它同时把 `deletedAt` 收窄成
 * `number`。于是"回收站里的一行一定有删除时刻"这件事由编译器保证，
 * 下游不必再写 `deletedAt ?? updatedAt` 那种**永远走不到**的兜底 ——
 * 而那个兜底原来正是两端各自"小心一点"的来源。
 */
export function inTrash(entity: EntityBase): entity is EntityBase & { deletedAt: number } {
  return entity.deletedAt !== undefined && entity.purgedAt === undefined;
}

/**
 * 回收站顺序：**最近删除的在前**，同刻按 id 字典序。
 *
 * 泛型到 {@link EntityBase} ⇒ 任务、便签、清单、习惯共用同一个序，
 * 于是"两路数据源并进同一个回收站"时**合并结果也是确定的**。
 *
 * ⚠️ 决胜项与 `byCanonicalOrder` 同一个理由：`deletedAt` 来自毫秒时钟，
 * 同一台设备连续删两条经常落在同一毫秒里，此时顺序会退化成
 * `Object.values` 的枚举顺序 —— 那是**各端不同**的。
 */
export function byDeletedOrder(a: EntityBase, b: EntityBase): number {
  const ad = a.deletedAt ?? 0;
  const bd = b.deletedAt ?? 0;
  if (ad !== bd) return bd - ad;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 「这条算已归档吗」—— 唯一的读侧判据（P-7）。
 *
 * 🔴 判的是 `=== true` 而不是"有值"：`archived` 是可选布尔，历史上**从未写过
 * `false`**（早期只有"归档"没有"取消"）。写成 `!!entity.archived` 眼下等价，
 * 但那条线一旦有人补一个 `archived: undefined` 的清除操作就会分叉 ——
 * 而"清除归档"必须等于"未归档"，不是"未知"。
 *
 * 为什么在领域层：同一个判断此前有 `packages/ui/src/projects/model.ts` 与
 * 动作层两份字面量，而 W9 之后动作层也要判（`listProjects()` 藏归档、
 * `listArchivedProjects()` 只留归档）。两份字面量的表现是"一边改了另一边没改"，
 * 而界面上看不出任何区别。
 */
export function isArchived(entity: { archived?: boolean }): boolean {
  return entity.archived === true;
}

/**
 * 「这条被放弃了吗」—— 第五态的唯一判据（
 * [ADR-0083](../../../docs/adr/0083-task-abandonment-fifth-state-and-share-boundary.md) §3.1）。
 *
 * 🔴 与 {@link isLive} **正交**，不是它的子集：一条已放弃的任务仍然是"活着的"
 * —— 它没进回收站、能被恢复、要被统计看得见。把放弃写成 `deletedAt` 的别名
 * 会让它顺着"彻底删除"那条链走下去，而放弃的人并不想丢数据。
 *
 * 权威放在领域层，理由与 `isLive` / `isArchived` 同一条（上面那两段注释记着
 * "六处各写一遍"的实测代价）：动作层的分裂出口、领域层的过滤族、共享 UI 的板子
 * 都要问同一句话，写两份字面量就是一边改了另一边没改。
 */
export function isAbandoned(entity: { abandonedAt?: number }): boolean {
  return entity.abandonedAt !== undefined;
}

/**
 * 「这条被置顶了吗」—— 判据只有一个字段（[ADR-0083](../../../docs/adr/0083-task-abandonment-fifth-state-and-share-boundary.md) §3.2）。
 *
 * 🔴 宿主**不许**直接写 `task.pinnedAt === undefined` 来选菜单文案。
 * 同一条纪律在本仓已有两处成文先例：`isImportant()` 取代裸读 `task.important`
 * （老数据没这个字段，裸读会显示成"不重要"，而象限视图按优先级推导会把它放进 Q1 ——
 * 于是"详情页说不重要、象限里它在 Q1"），以及 `isLive()` 文件头记的"散在六处各写一遍"。
 * 置顶这一格现在是同一族：读裸字段的那一处和调谓词的那一处，会在下一次字段改名时分开失效。
 */
export function isPinned(entity: { pinnedAt?: number }): boolean {
  return entity.pinnedAt !== undefined;
}

/**
 * 「这条还活着吗」—— 未软删除的唯一判据。
 *
 * 🔴 它**不等于** `!inTrash(x)`：一条已彻底删除（`purgedAt`）的实体既不在回收站里
 *   （`inTrash` 为假）、也不算活着。把两者混用会让"彻底删除过的任务"被算进
 *   清单的任务数、被数进统计 —— 而那正是"界面还在说一条已经不存在的数据"。
 *
 * 权威在领域层，是因为这句判断曾经散在六处各写一遍（动作层的 `aliveOf` 两份 +
 * `listAlive`、领域层自己的 `aliveTasks` / `aliveNotes`，外加回收站那句"数活着的任务"）。
 * 六处可以各漏一半，而漏的那一半不会报错 —— 它只是少滤了几条。
 *
 * ⚠️ 入参刻意写成结构类型而不是 `EntityBase`：`aliveOf` 那类跨实体的辅助函数
 *   手上只有 `T extends { deletedAt?: number }`，收窄参数才会**逼着**它们改调用
 *   而不是再写一份字面量。
 */
export function isLive(entity: { deletedAt?: number }): boolean {
  return entity.deletedAt === undefined;
}

/**
 * 回收站的成员：**有墓碑、且没有被彻底删除**，按 {@link byDeletedOrder} 排。
 *
 * 它就是 `Object.values(...).filter(inTrash).sort(byDeletedOrder)` 这一行。
 * 判据与顺序都不在这里重写（权威是上面那两个），这里只把"挑 + 排"这一遍
 * 固定成一次 —— 任务 / 便签 / 清单 / 习惯四处都要用，写四遍就有四种可能各漏一半，
 * 而漏掉 `purgedAt` 那一半的表现是"彻底删除过的条目一直赖在回收站里"。
 */
export function trashedIn<T extends EntityBase>(entities: readonly T[]): T[] {
  return entities.filter(inTrash).sort(byDeletedOrder);
}

/**
 * 跨端一致的规范顺序：创建时间升序，同刻按 id 字典序。
 *
 * 🔴 **不要去掉那个 id 决胜**：`createdAt` 来自毫秒时钟，同一台设备连续建两条
 * 经常落在同一毫秒里，此时排序结果取决于 `Object.values` 的枚举顺序 ——
 * 那是**各端不同**的（IndexedDB 按索引键、SQLite 按主键，见 AGENTS §7 第 16 条）。
 * 表现是同一份数据在两台设备上顺序不同，而没有任何一处报错。
 *
 * 这条规则原先在 `TaskActions`、`ProjectActions`、`HabitActions` 里**各写了一遍**
 *（逐字相同）。收成一处还有一个具体的下游：W9 之后"可见清单 + 已归档清单"两路要
 * 并成一个列表喂给界面，而**合并之后再排序**必须有唯一的比较器 ——
 * 每个宿主自己写一遍就是"两端的侧栏顺序可以不同"。
 */
export function byCreatedAtOrder(
  a: { createdAt: number; id: string },
  b: { createdAt: number; id: string },
): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 把置顶的那几条排到最前，其余按 `then` 排。
 *
 * 🔴 它是**组内**顺序，不是全局顺序 —— 这一点不是靠这里写的规则达成的，
 * 而是靠调用方的形状：日期分组（`task-filter.ts` 的 `groupTasksByDate`）
 * 只按到期日分桶、**保持入参顺序**，所以出口在这里前置一次，
 * 落到界面上就是"每个日期组里置顶的排最前"，而一条任务**不会**
 * 因为被置顶就从"明天"跳进"今天"（[ADR-0083](../../../docs/adr/0083-task-abandonment-fifth-state-and-share-boundary.md) §3.2
 * 要的就是这条边界；把置顶做成跨组搬运，是把注意力语义和排程语义混成一个字段）。
 *
 * ⚠️ 只比"有没有 `pinnedAt`"，**不比时刻**：比时刻会变成"后置顶的压过先前置顶的"，
 * 而用户说"这几条都钉住"时他要的是同一档优先级，不是一个 LIFO 栈。
 */
export function byPinnedFirst<T extends { pinnedAt?: number }>(
  then: (a: T, b: T) => number,
): (a: T, b: T) => number {
  return (a, b) => {
    const aPinned = a.pinnedAt !== undefined;
    const bPinned = b.pinnedAt !== undefined;
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    return then(a, b);
  };
}

// ─────────────────────────────────────────────────────────────
// 任务
// ─────────────────────────────────────────────────────────────

/** 任务优先级。数值越大越优先，便于排序时直接比大小。 */
export enum Priority {
  None = 0,
  Low = 1,
  Medium = 2,
  High = 3,
}

/**
 * 艾森豪威尔象限。
 *
 * 🔴 **象限是派生视图，不是 TASK 的存储字段** —— 见
 * `docs/adr/0015-four-quadrant-as-derived-view.md`。这个枚举只是**分类结果**，
 * 落盘的是它的两个**轴**：
 *
 *   - **重要性** → `Task.important`（**存**。它是用户的主观判断，推不出来）
 *   - **紧迫性** → `Task.dueDate`（**推**。由截止时间与"紧迫窗口"算出）
 *
 * 判定是纯函数：`packages/domain/src/quadrant.ts` 的
 * `classifyQuadrant` / `bucketByQuadrant`。**不要给 `Task` 加 `quadrant` 字段** ——
 * 那会让同一件事有两份定义，而它们必然会漂移。
 *
 * ⚠️ 这条注释曾经写反（写着"象限是 TASK 的存储字段，不是派生视图"），
 * 与 ADR-0015 和当时的代码都矛盾。**它会诱导下一个人去加字段**，
 * 而加字段正是 ADR-0015 §2 明令禁止的事。改动前先读 ADR。
 */
export enum Quadrant {
  /** 重要且紧急 —— 立即做 */
  UrgentImportant = 1,
  /** 重要不紧急 —— 计划做 */
  ImportantNotUrgent = 2,
  /** 紧急不重要 —— 委托/快速处理 */
  UrgentNotImportant = 3,
  /** 不重要不紧急 —— 减少或删除 */
  Neither = 4,
}

/**
 * 任务的结构化子项（checklist item）。**独立于「子任务」**：子任务是带排期的 Task
 * （`Task.parentId`），这里只是任务详情里的勾选项。
 *
 * 🔴 纯可加性：`Task.checklist` 是可选字段，旧数据缺席 = 回退读 `note` 的 `- [ ]`
 * （见 `checklist.ts` 的 `readChecklist`）。**不 bump `CURRENT_SCHEMA_VERSION`**（§3.3）。
 */
export interface TaskChecklistItem {
  /** 稳定 id（客户端生成），供逐条勾选 / 删除 / 排序定位。 */
  id: string;
  /** 条目文本。 */
  text: string;
  /** 是否已勾选。 */
  done: boolean;
  /**
   * **检查项级提醒**的时刻（epoch ms）。可选；`undefined` = 这一条不单独提醒。
   *
   * 🔴 与**任务级提醒**（文件下方 `Reminder` 实体）是两回事，别混成一件：
   *   - 任务级提醒挂在整个任务上：`taskId` 是主键的一半、一条任务可挂多条、
   *     有 snooze / dismiss / fired 的完整生命周期与重复顺延（`reminders.ts`）。
   *   - 这里只是"某一条勾选项到点提醒我一下"的**一个时刻**，随该勾选项的存在而存在，
   *     没有独立生命周期。
   *
   * 🔴 为什么内联在本条上、而不是再开一个 `(taskId,itemId)` 实体：
   *   `Task.checklist` 本来就是内联在 `Task` 上的从属集合，任何一次勾选项编辑
   *   （勾选 / 改字 / 排序 / 删除）都已经是一次 TASK `UPD`；再单开一个实体，等于
   *   把同一个从属集合拆到两处存，还要维护一个**脆弱的 itemId 外键**
   *   —— 覆盖式 `set_task_checklist` 会重建条目、换掉 id，那条外键随即指向空气。
   *   （用独立实体承载"任务级提醒"的理由见 `Reminder` 上方那段；两者不在同一层。）
   *
   * 纯可加性：老数据缺席 = 无提醒，**不 bump `CURRENT_SCHEMA_VERSION`**（§3.3）。
   */
  reminderAt?: number;
}

export interface Task extends EntityBase {
  title: string;
  /** 备注（Markdown）。可选 —— 老数据可能没有。 */
  note?: string;
  /** 新选择的前置任务。title 是备注行的原始标题，taskId 决定实际指向。旧备注缺省按标题解析。 */
  dependencyRefs?: Array<{ title: string; taskId: string }>;
  /**
   * 结构化子项清单。可选；`undefined` = 老数据无结构化清单，读取侧回退 `note`。
   * 与「子任务」(`parentId`) 是两套东西。纯可加性、不 bump schema（§3.3）。
   */
  checklist?: TaskChecklistItem[];
  /** Absent on ordinary/older tasks; persisted with the atomic creation op. */
  automationSource?: TaskAutomationSource & { itemIndex: number };
  /** 所属清单。未归类时为 undefined（收集箱）。 */
  projectId?: string;
  /**
   * 所属**分组**（清单内的二级分块，ADR-0091）。缺席 = 未分组。
   *
   * 🔴 可选字段（AGENTS.md §3.3）：老数据没有它，hydration 不得炸。
   * 读侧一律走 `packages/domain/src/sections.ts` 的 `resolveTaskSectionId()` ——
   * 指向已删除 / 不存在 / 属于别的清单的分组时归「未分组」，不要各端自己写一遍
   * 那个判据（否则"删了分组之后任务去哪"会有第二份答案）。
   *
   * 把任务移出分组 = 写 `null`（`section-actions.ts` 的 `setTaskSection`）——
   * `null` 才能穿过 JSON 表达"清除"，`undefined` 会被 `JSON.stringify` 丢掉。
   */
  sectionId?: string;
  /**
   * 父任务 ID（**子任务**）。
   *
   * 🔴 **这是可选字段，不是 schema bump**（AGENTS.md §3.3、见 B1-3）。
   * 运行时默认值：**`undefined` = 顶级任务**。读的时候一律走
   * `packages/domain/src/subtasks.ts` 的 `parentIdOf()`，不要各端自己写
   * `task.parentId ?? undefined` —— 那样"顶级"这件事会有第二份定义。
   *
   * 语义边界（**本轮只定义到这里，其余是未决的产品决策**）：
   *
   *   - **父任务必须存在、且未软删除。** 指向不存在父的任务在
   *     `buildTaskTree` 里被当作**顶级**处理（`detached`）；父已删除的记进
   *     `promotedFromDeletedParent`。两种都**如实上报**，不静默丢、也不强行
   *     造一个空父节点。
   *   - **不许出现环**：把 A 的父设成 A 的后代必须被拒绝。判据是
   *     {@link validateParentChange} 的 `cycle`，这是本模块最关键的一条。
   *   - **深度 / 直接子数上限**单点定义在 `subtasks.ts` 的
   *     `MAX_SUBTASK_DEPTH` / `MAX_SUBTASK_CHILDREN`，超限**返回失败原因**。
   *   - ⚠️ **父任务完成时子任务怎样、删父任务时子任务怎样 —— 仓库现状没有
   *     任何逻辑，本轮也刻意不发明默认值。** 详见 `subtasks.ts` 文件头的
   *     「两件刻意不决定的事」。
   */
  parentId?: string;
  tagIds?: string[];
  /**
   * 被指派人（ADR-0062，落地计划 W3）——**只对共享清单内的任务有意义**；
   * 值 = 指派成员的账号 id（服务端 users.id 的客户端可见形态）。个人任务缺席。
   *
   * ⚠️ 它在加密 payload 里：服务端与未持有清单密钥的人都读不到
   * （「盲推 + 本地过滤」的通知路由依赖这一点）。缺席 = 未指派。
   */
  assigneeUserId?: string;
  priority?: Priority;
  /** 是否标记为重要（象限的第 1 个轴）。 */
  important?: boolean;
  /** 截止时间（epoch ms）。象限的第 2 个轴由它推导紧迫性。 */
  dueDate?: number;
  /**
   * Date-only due date, preserved as the rule's `YYYY-MM-DD` value.
   * `dueDate` remains as a compatibility/ordering projection; readers must
   * prefer this field when present so a device timezone cannot move the day.
   */
  dueDateLocal?: LocalDate;
  /** 完成时间。存在即表示已完成（不另设 completed 布尔，避免两者不一致）。 */
  completedAt?: number;
  /**
   * 已经由系统小组件消费过的完成意图 receipt。
   *
   * 这是一个可选的、可同步的幂等记录，不是完成状态的第二个来源。
   * 小组件的消费发生在独立进程里：如果任务 op 已落盘、队列确认删除前应用被杀，
   * 下一次启动会再次领取同一意图。普通任务可以靠 `completedAt` 避免重复，
   * 但重复任务完成后仍是未完成态，必须把 receipt 与顺延放在同一枚 TASK op 里。
   * 旧数据没有它时按空数组处理；不需要 schema bump。
   */
  widgetCompletionReceipts?: string[];
  /**
   * 排期起点（epoch ms）。可选；**运行时默认 `undefined` = 未排期起点**
   * （AGENTS.md §3.3：已落盘的数据没有这个字段，hydration 不得炸）。
   *
   * 🔴 [ADR-0043](../../../docs/adr/0043-timeline-p2-task-start-date-duration.md)：
   * 时间线 P2 的排期面字段 —— 与 `durationMinutes` 一起推导时间线板上的
   * `range`（条）。**不 bump `CURRENT_SCHEMA_VERSION`**（纯可加性）。
   *
   * ⚠️ 与 `dueDate` 的分工：`dueDate` 是"什么时候到期"（日历/提醒/象限的语义），
   * `startDate` 是"什么时候开始做"（时间线排期的语义）。两者独立、互不推导。
   */
  startDate?: number;
  /** Date-only schedule start, with the same timezone-independent semantics as dueDateLocal. */
  startDateLocal?: LocalDate;
  /**
   * 排期时长（**分钟**，正整数）。可选；`undefined` = 时长未知。
   *
   * 🔴 [ADR-0043](../../../docs/adr/0043-timeline-p2-task-start-date-duration.md)：
   * 与 AI 估时（备注里「预计耗时：N 分钟」）**同一个单位**，链路上不需要换算。
   * 字段存在时它是唯一事实源；缺失时读取侧回退 note 行（旧数据不搬家、不失效）。
   * 写入走 `setSchedule`（动作层夹到 [MIN, MAX] 并取整）。
   */
  durationMinutes?: number;
  /**
   * 置顶时刻（epoch ms）。可选；`undefined` = 未置顶。**纯可加性，不 bump schema。**
   *
   * 🔴 **这一个字段同时就是"排在最前"**，不许另设 `isPinned` / `sortOrder`
   * （[ADR-0083](../../../docs/adr/0083-task-abandonment-fifth-state-and-share-boundary.md) §3.2；
   * 同一条推理先例见下面 `CountdownEvent.pinnedAt` 与 `Note.isPinnedToToday`：
   * 两个字段必然在某一次编辑里漂移）。
   *
   * ⚠️ 置顶只作用于**同一分组内部**的顺序。把一条任务从"明天"提到"今天"最前是错的 ——
   * 那是排程语义，不是注意力语义。
   */
  pinnedAt?: number;
  /**
   * 放弃时刻（epoch ms）。可选；`undefined` = 未放弃。**纯可加性，不 bump schema。**
   *
   * 🔴 这是任务的**第五个独立状态** ——
   * [ADR-0083](../../../docs/adr/0083-task-abandonment-fifth-state-and-share-boundary.md) §3.1
   * 给 [ADR-0048](../../../docs/adr/0048-deletion-four-states-and-the-no-physical-erase-boundary.md)
   * 钉死的四态加的那一格。与另外四态的关系逐条是：
   *
   *   · **≠ 完成**：不写 `completedAt`、不计入完成率、不被"完成即推进"顺移到下一周期；
   *   · **≠ 删除**：不进回收站，与 `deletedAt` / `purgedAt` 无关，
   *     也不受"彻底删除"那条链影响（放弃的人并不想丢数据）；
   *   · 恢复 = 写 `null` 清除本字段，直接回到 alive，**不经过回收站**。
   *
   * 🔴 **隐藏由层负责，不由调用点负责**（ADR-0048 的 I5，也是它用 D1/D8/D9/D11
   * 四条实测缺陷换来的那条不变量）：默认的任务列表出口**不含**已放弃，
   * 另给一个只含已放弃的出口 —— 形状照 `Project.archived` 那对
   * `listProjects()` / `listArchivedProjects()`（`packages/app-host/src/project-actions.ts:148`）。
   * 判据：**把物化状态里原始的 `tasks` 表整个递给宿主，也不得出现已放弃的任务。**
   */
  abandonedAt?: number;
  /**
   * 重复规则（RFC 5545 RRULE 串）。不存在即不重复。
   *
   * 🔴 **规则为什么在 `Task` 上，而不是一个 `TASK_REPEAT_CFG` 实体。**
   * 上游 Super Productivity 的形状是"任务持有 `repeatCfgId`，规则放另一个实体"，
   * heyta 的 schema 里也一直留着 `TASK_REPEAT_CFG` 实体名。但**本引擎做不到**：
   * `sync-core` 的线类型里有 `MultiEntityPayload.entityChanges`（带 `entityType`，
   * 看着就是为跨实体准备的），而 `packages/op-log` 的 reducer **完全没有处理它** ——
   * 没有一处 `isMultiEntityPayload`。也就是说一条混合实体类型的 op 会在 reducer 里
   * 被当成普通字段合并，**静默不生效**（同 AGENTS.md #20 的形状）。
   * `OpIntent` 也只接受单一 `entityType`。
   *
   * 于是"设一次重复"若要走两实体，就得发**两个 op**，而第二个之前的状态是
   * "任务指着一条不存在的规则"。§3.4 的"一个用户意图 = 一个 op"正是为了拦这个。
   * 两个可选字段让整件事回到**一个 op、原子生效**，且不需要动 reducer。
   *
   * ⚠️ `TASK_REPEAT_CFG` 仍留在 `ENTITY_TYPES` 里（vendored 线协议词表，不能删），
   * 因此它继续登记在 `UNMODELED_ENTITY_TYPES` 并写明了原因 —— 不代表"还没做"。
   *
   * 🔴 **不要手拼这个字符串**，用 `Recurrence.daily/weekly/...`：
   * 拼错一个分号不会报错，只会静默变成另一条规则。
   */
  repeatRule?: string;
  /**
   * 规则的**锚点**（`YYYY-MM-DD` 本地日期），设规则那一刻的截止日。
   *
   * 不是装饰：`BYDAY` / `BYMONTHDAY` / `INTERVAL=2` 的选择基准都由它决定，
   * 而 `dueDate` 会随着每次完成往后推 —— 拿它当锚点会让"每两周的周三"
   * 在第二次完成之后整体漂移。所以锚点必须**钉一次、之后不动**。
   */
  repeatDtstart?: string;
  /**
   * 「完成后顺延」这一档开没开。**缺省（`undefined`）= 固定排期**，与历史数据同形。
   *
   * 两档的差别只在**推进的基准**，规则串与锚点都不动：
   *   · 固定排期（默认）：从**当前到期日**往后推。提前勾掉不会把节奏挪走
   *     —— "每周一"永远落在周一。这是 `actions.ts` 里那大段注释记录的既有语义。
   *   · 完成后顺延：从**完成那一天**往后推。错过两周再勾，下一次是"今天之后最近的那一次"，
   *     不会把已经被跳过的两个周期又还回来。滴答清单的"完成后顺延"就是这一档。
   *
   * 为什么是可选布尔而不是枚举：这是第二个字段（第一个是"有没有规则"），
   * 三态里"没设规则"已经由 `repeatRule === undefined` 表达；再加一档只会让
   * "有规则但模式没写过"的历史数据需要一个额外默认值去解释。
   * 🔴 必填字段会在 hydration 时炸而 TS 与构建都不会报（AGENTS.md §3.3）—— 所以它是可选的。
   */
  repeatAfterCompletion?: boolean;
  /**
   * 「跳过这一次」的日期集合（`YYYY-MM-DD` 本地日期 —— 与 `LocalDate` **同一个格式**，
   * 不是时间戳、也不是 ISO 带时分秒的串）。
   *
   * 🔴 **它是重复规则的排除集（RFC 5545 的 `EXDATE`），不是"又一个字段"。**
   * 语义只有一句：**集合里的日期，这条规则不再产生那一次出现**，其它次一个字都不动。
   * 求值侧的唯一落点是 `recurrence.ts` —— `occurrencesInRange` / `nextOccurrence` /
   * `firstOccurrences` / `nextAfterCompletion` / `occursOn` 全部收 `exDates` 选项。
   *
   * 🔴 **不物化实例、不 bump schema。**
   * 我们没有"每次出现一个任务实体"这一层（一条 `Task` = 一个重复任务，到期日就是
   * "当前那一次"）。所以"跳过这一次"只有两条路，而只有一条是对的：
   *   · ✅ 记进这个集合 + 把到期日推进到下一次（**一条 op**、可撤销）；
   *   · ❌ 为这一次额外物化一条任务 —— 凭空造实体、跨端要处理"哪一条才是真的"、
   *     规则一删这些孤儿实例无处安放。
   * 可选字段（`?`）：AGENTS.md §3.3 —— 必填字段会在 hydration 时炸，而 TS 与构建都不报。
   *
   * 运行时默认值 = **空集**（`undefined` 与 `[]` 同义：一次都没跳过）。
   * 读的时候别各端自己写 `task.exDates ?? []`：那样"没跳过"会有第二份定义。
   */
  exDates?: LocalDate[];
  /** 排序键（在清单内的位置）。 */
  order?: number;
}

// ─────────────────────────────────────────────────────────────
// 清单 / 标签
// ─────────────────────────────────────────────────────────────

export interface Project extends EntityBase {
  name: string;
  /**
   * 父清单 ID（支持文件夹嵌套）。
   *
   * ⚠️ 允许无父（顶层）。**不支持任意深度嵌套** ——
   * 只允许一层文件夹 + 其下清单，避免循环引用与深度查询。
   */
  parentId?: string;
  color?: string;
  /** 是否归档（隐藏但保留数据）。 */
  archived?: boolean;
  /**
   * 共享域 id（ADR-0062 W2 的 `shares.id`）。缺席 = 个人清单；
   * 在册 ⇒ 本清单内的任务/标签/便签/评论的 op 走 **share op-log**
   * （`packages/app-host` 的写入路由裁决，apps/* 不许自行判断）。
   * ⚠️ 关联本身对服务端可见（明文元数据「共享关系」已在隐私政策 1.9 登记），
   * 但清单**内容**仍在清单密钥之后。
   */
  shareId?: string;
  /**
   * 清单图标：**闭集词表里的 key**（`'briefcase'`），不是字形、也不是颜色。
   * 取值来自 `project-settings.ts#PROJECT_ICONS`，读时用 `parseProjectIcon` 校验。
   *
   * 🔴 一律可选（AGENTS §3.3）：磁盘上已有的清单没有这个字段，必填只会在
   * 回放/读取时炸，而构建是绿的。没设过 → 界面上按缺省绘制（不落库）。
   */
  icon?: ProjectIcon;
  /**
   * 该清单**默认**用哪种视图：`list` / `board` / `calendar` / `timeline`。
   * 只改变展示排布，不改变底层数据（同一批任务）。缺省 `list`。
   *
   * 🔴 可选 —— AGENTS §3.3。缺省值只有一个出口：`project-settings.ts#projectViewModeOf`。
   */
  viewMode?: ProjectViewMode;
  /**
   * 清单类型：这条清单**默认先看到什么**（`tasks` / `notes`），缺省 `tasks`。
   *
   * 🔴 它不合并 NOTE：独立便签仍是 `NOTE` 实体、靠 `Note.projectId` 归属。
   *    这里只表达"打开这条清单先展示任务还是便签"，不限制内容、不建第二份实体。
   * 可选 —— AGENTS §3.3；缺省出口 `project-settings.ts#projectKindOf`。
   */
  kind?: ProjectKind;
  /**
   * 是否在智能清单 / 汇总里显示。缺省 `true`（新清单默认就该进汇总）。
   * 可选 —— AGENTS §3.3；缺省出口 `project-settings.ts#projectShowInSmartListOf`。
   */
  showInSmartList?: boolean;
}

export interface Tag extends EntityBase {
  name: string;
  color?: string;
  /**
   * 父标签 id（**只有两层**：父标签 / 子标签）。
   *
   * 省略 = 顶层标签。`null` 载荷经 reducer 转成"删除该字段"（提为顶层）。
   * 🔴 不用 "/" 把路径写进名字（那是把命名当结构，会撞名）；这里用**关系字段**。
   * 🔴 只有两层：父必须是顶层标签；守卫在 `tag-hierarchy.ts` 的
   *    `validateTagParentChange`（与 `project-hierarchy.ts` 同形）。可选字段，
   *    不 bump `CURRENT_SCHEMA_VERSION`（AGENTS.md §3.3）。
   */
  parentId?: string;
  /**
   * 「这条标签被合并进了哪一条」—— 合并的**唯一落点**。
   *
   * 🔴 **合并 = 一条 op**：`{ deletedAt, mergedInto: <目标标签 id> }`。不重写任何任务的
   * `tagIds`，所以两台设备并发合并时冲突面只有**一行**（LWW 决胜），而不是 N 条任务各打一架。
   *
   * 代价与纪律（缺一不可）：
   *   · **原始数据不变**：被合并掉的 id **仍然留在** `task.tagIds` 里（有测试钉住这件事）。
   *   · 因此"有效标签"必须经 `tags.ts` 的 `resolveTagIds()` / `resolveTags()` 得到，
   *     **它是唯一入口**。任何地方自己写 `tagIds.includes(...)` 判断标签归属都会漏掉别名
   *     —— 漏掉的表现不是报错，是"合并之后我的任务不见了"。
   *   · 链 `A→B→C` 解析到 `C`；环 `A→B→A` 必须被检测（返回 `undefined` = 这条链坏了，
   *     而不是无限循环，也不是把 A 当成活的）。
   *   · 解析**只读**：不许在解析里写回数据（那会把一次读变成 N 条 op）。
   *   · 撤销 = 清掉这一个字段（一条 op 的逆）⇒ 所有任务重新显示 A。
   *
   * 可选字段（`?`）：AGENTS.md §3.3 —— 必填字段会在 hydration 时炸，而 TS 与构建都不报。
   */
  mergedInto?: string;
}

// ─────────────────────────────────────────────────────────────
// 便签
// ─────────────────────────────────────────────────────────────

/**
 * 独立便签（**不是**任务的备注字段）。
 *
 * 语义移植自上游 `features/note/note.model.ts`（MIT）：便签可挂在项目下、
 * 也可不挂（= 未归属），并可钉到「今天」。
 *
 * 与上游的三处**有意不同**：
 *
 * 1. 上游有 `created` / `modified`，本地由 `EntityBase` 的
 *    `createdAt` / `updatedAt` 统一提供，不另立一套时间字段
 *    （op-log 要对时间戳做确定性比较，只能有一处）。
 * 2. **没有 `backgroundColor`。** 上游允许存任意 hex 作为便签底色，
 *    但那会绕开设计系统（AGENTS.md §5：组件禁止裸值，取值只能来自 token）。
 *    要支持便签配色，正确的做法是先在 `tokens.css` 里加语义 token
 *    （并通过对比度测试），而不是让用户数据里出现自由 hex。
 *    在 token 就位之前，此字段**刻意缺席** —— 缺席比开一个后门好。
 * 3. 🔴 **`projectId` 是可选的、且"未归属"= 字段不存在，不是 `null`。**
 *    上游写 `projectId: null`，但本地 **reducer 把 `null` 定义为"显式清除
 *    这个字段"**（`packages/op-log/src/state.ts`：合并语义下传递
 *    "取消完成"这类意图只能靠 `null` 穿过 JSON，然后在 reducer 里翻成
 *    `delete`）。所以往 op 载荷里写 `projectId: null`，物化后读回来是
 *    **`undefined` 而不是 `null`** —— 声明成必填的 `string | null` 会是一个
 *    **类型谎言**：类型说有值，运行时没有。
 *    （实测来源：`packages/app-host/tests/note-actions.spec.ts` 的
 *    「未归属永远合法」那条，最初断言 `toBeNull()` 直接红了。）
 *
 *    于是这里与 `Task.projectId` 对齐：**可选，缺省 = 未归属**。
 *    需要显式 `null` 表达"未归属"的调用方走 `notes.ts` 的
 *    {@link noteProjectId} —— 它是唯一一处把 `undefined` 归一成 `null` 的地方。
 */
export interface Note extends EntityBase {
  /** 所属清单；**缺省 = 未归属**（不是 `null`，理由见上面第 3 条）。 */
  projectId?: string;
  /** 是否钉到「今天」。 */
  isPinnedToToday: boolean;
  /** 正文。 */
  content: string;
  /** 配图地址。 */
  imgUrl?: string;
  /** 是否锁定（禁止编辑）。 */
  isLock?: boolean;
}

// ─────────────────────────────────────────────────────────────
// 习惯
// ─────────────────────────────────────────────────────────────

/**
 * 习惯的重复周期。
 *
 * `spaced`（间隔复习，2026-10-24 由产品负责人拍板新增）是第四档，**不是**
 * "每隔几天"的变体：它的间隔不等距（第 1/2/4/7/15/30 天），`everyNDays` 表达不了。
 * 判定与词表在 `habit-review.ts`；三档旧的语义一字未动。
 */
export type HabitFrequency =
  | { type: 'daily' }
  | { type: 'weekly'; /** 1=周一 … 7=周日 */ daysOfWeek: number[] }
  | { type: 'interval'; everyNDays: number }
  | {
      type: 'spaced';
      /**
       * 从 `anchor` 算起的第几天要出现，**升序、去重、均 ≥ 1**。
       *
       * 🔴 存"第几天"而不是日期：日期会随起点漂移，而这份数组是**规则本身**
       *    （与 `daysOfWeek` / `everyNDays` 同构 —— 规则存规则，实例不落库）。
       */
      offsets: number[];
      /** 起算日（本地日期，通常是创建那天）。重锚点等于重排整张计划。 */
      anchor: LocalDate;
    };

export type HabitGoalType = 'atLeast' | 'atMost' | 'exactly';

/**
 * 习惯定义。
 *
 * ⚠️ 上游 Super Productivity 用 `SIMPLE_COUNTER`，**没有 goal/target/unit**，
 * 撑不起滴答清单级别的习惯模块。所以这是 heyta 自己新增的实体（见 shared-schema 注释）。
 */
export interface Habit extends EntityBase {
  name: string;
  /** 打卡目标的数值，如 8（杯水）。默认 1（纯打卡）。 */
  target?: number;
  /** 目标单位，如「杯」「页」「分钟」。 */
  unit?: string;
  goalType?: HabitGoalType;
  frequency?: HabitFrequency;
  color?: string;
  /**
   * 列表行首的图标，存的是**闭集词表里的 key**（`'drop'`），不是字形名。
   *
   * 🔴 一律可选（AGENTS §3.3）：磁盘上已经写下去的习惯没有这个字段，
   * 必填只会在回放/读取时炸，而构建是绿的。
   * 没设过时界面用 `deriveHabitIcon(id)` 派生一个 —— 所以这个字段**不是**
   * "有没有图标"的开关，只记录"用户自己挑过哪个"。
   */
  icon?: string;
  /**
   * 允许补打卡的天数上限。
   *
   * 为什么需要它：完全禁止补打卡对真实用户太苛刻，
   * 但无限补打卡会让"连续天数"失去意义。
   */
  backfillDays?: number;
  /**
   * 习惯的**定时点**（本地时间 `HH:mm`）。可选 —— 已落盘的旧习惯没有这个字段；
   * 没有时界面把这条习惯当作"全天"条目（对齐滴答：无时刻的习惯落在全天带）。
   * 有定时点时，日历把它当作带时刻的条目排在时间轴上。
   */
  time?: string;
  /** 课程类习惯：结束时刻（本地 `HH:mm`）。可选；无则视为单点。 */
  endTime?: string;
  /** 课程类习惯：教师。可选。 */
  teacher?: string;
  /** 课程类习惯：教室。可选。 */
  location?: string;
  /**
   * 课程类习惯：周次范围（第 start–end 周，含端点，1 起算）。可选。
   * 用于课表导入；判断"某天该不该上"仍以 `frequency` 为准，此字段只作展示/过滤。
   */
  weeks?: { start: number; end: number };
  /** 课程类习惯：单双周。可选；默认 'all'（每周）。 */
  parity?: 'all' | 'odd' | 'even';
}

/** 单日打卡记录。 */
export interface HabitLog extends EntityBase {
  habitId: string;
  /** 打卡日期，`YYYY-MM-DD`（**本地日期**，不是 UTC —— 用户的"今天"由本地时区决定）。 */
  date: string;
  /** 实际完成值。默认等于 Habit.target。 */
  value?: number;
  /**
   * 🔴 **预留位：界面不碰，也没有读取者**（工单 H6 拍板，见
   * [`docs/plans/habits-alignment.md`](../../../docs/plans/habits-alignment.md) §2 与 §5 的 P-3）。
   *
   * 为什么留着而不删：它已经在磁盘与服务端库里（删它就是 §3.3 那条"改已落盘数据"的代价），
   * 而留着一条**明说的**预留位不撒谎。为什么界面不做：打卡记录的语义是"达成判定"，
   * 叙述性文本在 heyta 已经有正式去处（`NOTE` 实体，两端都有界面、有搜索、有导出），
   * 再开一处自由文本只会多出一份没有入口、没有搜索、没有留存承诺的密文存量。
   *
   * ⚠️ 什么时候要重新判：真要在这条打卡上挂一句时，必须连带补三侧
   * （web 面单 / mobile 面单 / `local-api` 的 `habit-log` 工具）与留存说明，
   * **不许只让某一层偷偷写它** —— 那正是"字段看起来有功能"的那个读数。
   */
  note?: string;
}

// ─────────────────────────────────────────────────────────────
// 专注 / 番茄钟
// ─────────────────────────────────────────────────────────────

export type FocusSessionKind = 'work' | 'shortBreak' | 'longBreak';

export interface FocusSession extends EntityBase {
  kind: FocusSessionKind;
  /** 关联任务（可选 —— 允许无任务的纯计时）。 */
  taskId?: string;
  /** 计划时长（ms）。 */
  plannedMs: number;
  /** 实际时长（ms）。未完成时可能小于 plannedMs。 */
  actualMs?: number;
  /** 是否自然完成（区别于用户手动中止）。 */
  completed?: boolean;
  startedAt?: number;
  endedAt?: number;
}

// ─────────────────────────────────────────────────────────────
// AI 反馈
// ─────────────────────────────────────────────────────────────

/**
 * 用户对一次 AI 建议的最终处置。
 *
 * 三态而不是布尔，因为「**改完才用**」和「**直接用**」对偏好的含义完全不同：
 * 前者说明 AI 的默认输出有系统性偏差，后者说明没有。
 */
export type AiFeedbackOutcome = 'accepted' | 'modified' | 'rejected';

/**
 * 一次 AI 建议的处置记录。
 *
 * 🔴 **只记事实，不记内容。**
 * 不存 AI 提议的原文、也不存用户的最终文本 —— 那些已经在任务备注里了，
 * 再存一份就是第二份会漂移的副本（而且会让这条本机行为记录变成内容泄露面）。
 * 这里只有数字与枚举。
 *
 * ⚠️ 持久化字段一律可选（AGENTS.md §3.3）。
 */
export interface AiFeedback extends EntityBase {
  /**
   * 哪个功能产生的建议。
   *
   * 用 `string` 而不是 `AiFeature` 联合：domain **不依赖 `packages/ai`**。
   * 取值由调用方保证（目前是 `'breakdown'`）。
   */
  feature: string;
  outcome: AiFeedbackOutcome;
  /** AI 提议了几项。 */
  proposedCount: number;
  /** 用户最终采用了几项（`rejected` 时为 0）。 */
  appliedCount: number;
}

/**
 * 用户对一条偏好的纠正。
 *
 * 目前只有「抑制」（忘掉它）。留成联合类型而不是布尔，
 * 是为了将来能加"改成某个值"而不必再动一次实体形状。
 */
export type PreferenceCorrectionKind = 'suppress';

export interface PreferenceCorrection extends EntityBase {
  /** 哪条偏好。取值空间由推断层定义（见 `PreferenceId`）。 */
  preferenceId: string;
  kind: PreferenceCorrectionKind;
}

/**
 * 陈述记忆的种类。
 *
 * ⚠️ 与推断层（`preferences.ts` 的 7 条）**不是同一套东西**：
 * 这里的每一条都是「用户说过 / 确认过的一句话」，不是统计出来的倾向。
 * 只做 4 类；WeKnora 的 `interest`（主题计数）依赖跨会话计数与模型归一化，
 * 当前不做（见 `docs/plans/preference-memory.md` §9）。
 */
export type UserMemoryKind = 'profile' | 'preference' | 'fact' | 'task';

/** 这条记忆怎么来的。`extracted` 一律先落 `pending`，确认后才生效。 */
export type UserMemoryOrigin = 'stated' | 'extracted' | 'manual';

/**
 * 生命周期。
 *
 * - `active`：生效（可注入）
 * - `pending`：推断出来、等用户确认；**永不注入**
 * - `superseded`：同主题已有更新的条目（读取时派生，不单独写 op）
 * - `archived`：超容量/过期
 * - `forgotten`：用户删了；`text` 清空，只留 `textHash + topicKey` 抑制复活
 */
export type UserMemoryStatus = 'active' | 'pending' | 'superseded' | 'archived' | 'forgotten';

/**
 * 一条陈述记忆（`USER_MEMORY`）。
 *
 * 🔴 **为什么是实体**：一句话推不出来（与 `PREFERENCE_CORRECTION` 同一条推理）。
 * 推断结果仍不落盘；这里只存「明说 / 手工 / 确认过的推断」。
 *
 * ⚠️ 纯可加性，不 bump `CURRENT_SCHEMA_VERSION`（ADR-0014 §3.2）。
 * 读写规则全在纯函数 `user-memory.ts`；op 构造在 `app-host`，
 * **不要在任何 `apps/*` 里重新判断同主题去重或预算**。
 */
export interface UserMemory extends EntityBase {
  kind: UserMemoryKind;
  /**
   * 主题归一化键（小写、去标点空白）。
   *
   * 同 `kind + topicKey` 视为「同一个主题的不同说法」：读取时只取最新一条，
   * 旧条目标「已被更新」。**写入时不产生第二条 op**（一个意图一个 op）。
   */
  topicKey: string;
  /** 一句话，≤ 300 字符。`forgotten` 时清空。 */
  text: string;
  origin: UserMemoryOrigin;
  status: UserMemoryStatus;
  /** 1–5；预算裁剪与排序用。 */
  importance: number;
  /** 作用域。MVP 只写 `global`；留给「只对这个助手生效」。 */
  scope?: 'global' | 'assistant';
  /** 来源消息（可点回原话）。 */
  sourceTurnId?: string;
  /** 文本指纹（FNV-1a 32 位十六进制）；`forgotten` 后只留它与 topicKey。 */
  textHash?: string;
  /** `task` 的到期时间（epoch ms）；过期即归档。 */
  expiresAt?: number;
  /** 被它替代的旧条目（一跳追溯）。 */
  replacesId?: string;
}

// ─────────────────────────────────────────────────────────────
// 提醒
// ─────────────────────────────────────────────────────────────

/**
 * 任务提醒（**独立实体，不是 `Task.dueDate` 的派生视图**）。
 *
 * 🔴 **为什么必须是独立实体**（这是 B1-1 的关键决定，依据逐条列出）：
 *
 * 1. **没有 ADR 管这件事。** `docs/adr/` 里没有任何一份决定"提醒用独立实体还是
 *    派生"（`grep -rn "提醒\|REMINDER" docs/adr/` 只命中 ADR-0020 的订阅到期提醒，
 *    与任务提醒无关）。所以本条不是"ADR 已定、照做"，而是**新拍的产品决定**；
 *    拍它的依据是下一条。
 * 2. **计划里已经登记了结论。** `docs/plans/site-and-parity-alignment.md` §B1-1
 *    写的是「**物化 `REMINDER`** + 调度 + 本地通知」，并把"物化新实体要动
 *    `EntityModelMap` / `BUCKET_BY_ENTITY` / 编译期断言三处"列为关键难点 ——
 *    即一条已经记录的、要动实体层的工作。
 * 3. **`dueDate` 表达不了一条提醒。** `dueDate` 是**一个瞬间**，语义由
 *    [ADR-0015](../docs/adr/0015-four-quadrant-as-derived-view.md) §2 钉死为
 *    "紧迫性轴"（象限由它派生）。提醒是**通知规则**，实际用法是：
 *    「截止前 30 分钟提醒」、一条任务挂**多个**提醒、只看时间不看截止
 *    （绝对时刻提醒）。把这些塞进 `dueDate` 会让同一个字段同时表达
 *    "截止"与"何时通知"两件事，而它们必然在某次编辑里漂移。
 * 4. **一个用户意图 = 一个 op，而提醒的增删改是独立意图。**
 *    （AGENTS.md §3.4；`Task.repeatRule` 的注释用同一条推理否决了
 *    `TASK_REPEAT_CFG`，见 `UNMODELED_ENTITY_TYPES`。）
 *    若把提醒做成 `Task.reminders[]` 数组：加一条提醒 = 重写整条任务的载荷，
 *    于是"改标题"与"加提醒"在同一实体上 LWW 互斥（一端加的提醒会被另一端
 *    改标题的 op 覆盖掉），而**单条提醒的删除/顺延也做不到**。独立实体让
 *    每条提醒有自己的 id 与时钟，这正是 `HabitLog` 相对 `Habit` 的关系。
 *
 * 判据（什么时候算到期、重复怎么算）全在纯函数模块
 * `packages/domain/src/reminders.ts`；op 的构造在
 * `packages/app-host/src/reminder-actions.ts`。**不要在任何 `apps/*` 里重新判断。**
 *
 * ⚠️ 持久化字段的可选性：`taskId` / `triggerAt` 是**实体身份的一部分**
 * （没有它们这条提醒没有意义），所以是必填 —— 与 `HabitLog.habitId` / `date`
 * 同一条先例。其余状态字段一律可选 + 运行时默认值（AGENTS.md §3.3），
 * 这样老数据/另一端少写一个字段不会让 hydration 炸。
 */
export interface Reminder extends EntityBase {
  /**
   * 提醒归属的任务 id。
   *
   * 本轮的产品口径是**任务提醒**（B1-1 的验收就是"给任务建一条 10 分钟后的提醒"）。
   * 将来若要支持独立提醒（不挂任务），正确做法是把它改成可选并**同时**定义
   * "无任务提醒"的语义，而不是在调用方约定 `taskId: ''`。
   */
  taskId: string;
  /**
   * 触发时刻（epoch ms）—— **权威值**。到没到只看它（`snoozedUntil` 优先）。
   */
  triggerAt: number;
  /**
   * 相对任务 `dueDate` 的提前量（ms，正数 = 提前）。
   *
   * ⚠️ **它只用于重复任务的重算**，不是第二个权威值：读"何时触发"一律走
   * `reminderEffectiveAt()`。给了它，任务完成顺延时提醒跟着走
   * （`nextTriggerAfterRepeat()`）；不给 = 绝对时刻提醒，**不随重复移动**
   * —— 这是刻意的：「每天 9 点提醒我」里的 9 点是绝对时间，跟着 dueDate
   * 漂移反而是错的。
   */
  offsetMs?: number;
  /** 已投递的时刻。存在即表示本机已经发过这条通知（幂等依据）。 */
  firedAt?: number;
  /**
   * `firedAt` 所对应的有效触发时刻。旧数据没有这个 marker 时，保留旧的
   * "曾投递即结束" 语义；新数据在 snooze/改期后可凭 marker 识别新 occurrence。
   */
  firedForTriggerAt?: number;
  /** 「稍后提醒」到（epoch ms）。存在且未到时，触发时刻以它为准。 */
  snoozedUntil?: number;
  /** 用户主动关闭。存在即不再触发（清除写 `null`，见 `reminders.ts`）。 */
  dismissedAt?: number;
}

// ─────────────────────────────────────────────────────────────
// 倒数日 / 纪念日
// ─────────────────────────────────────────────────────────────

/**
 * 倒数日的**类型档位**。
 *
 * 🔴 这四档是**用户选的**，不是从日期推出来的（§2.6「App 不替用户决定含义」）：
 * 哪天出生、哪天是节日，只有用户知道。唯一能从日期说的是
 * "还没到 / 已过"这副面孔，所以它是 `kind` 缺席时的兜底，而不是反过来。
 */
export type CountdownEventKind = 'countdown' | 'anniversary' | 'birthday' | 'festival';

/**
 * 农历闰月那年怎么过（ADR-0044 D2 的产品决定）。
 *
 * · `first`（默认）= 逢闰过正：闰月那年过**非闰**的那个同名月
 * · `last` = 逢闰过闰
 * · `both` = 两个月各过一次（下一次发生日取两者中较早的那个）
 */
export type LunarLeapMonthPolicy = 'first' | 'last' | 'both';

/**
 * 倒数日 / 纪念日（**倒数纪念日**功能的载体，ADR-0044 D1 拍定新建实体）。
 *
 * 🔴 **为什么是独立实体而不是"没有截止日的 Task"**（依据逐条）：
 *
 * 1. **视图不建实体，但倒数日不是视图。** `docs/plans/countdown-anniversary.md` §0
 *    的立项理由就是它有自己的字段（历法、闰月口径、归档、置顶、样式），
 *    这些塞进 Task 会让"改标题"与"改历法"在同一实体上 LWW 互斥 ——
 *    与 `Reminder` 不用 `Task.dueDate` 承载是同一条推理。
 * 2. **它没有"完成"这个状态。** Task 的 reducer 语义（完成 → 顺延时 `completedAt`）
 *    套在一个"每年都要来一次"的东西上是错的。
 * 3. **日历需要第二个源**（W6）：一条没有截止日的倒数日能上日历，
 *    这正是它区别于 TASK 的可观测判据。
 *
 * ⚠️ 持久化字段的可选性（AGENTS §3.3）：`title` / `date` 是**实体身份的一部分**
 * （没有它们这张卡片什么都没有），与 `Note.content`、`HabitLog.habitId`、
 * `Reminder.taskId` 同一条先例，是必填；**其余一律可选 + 运行时默认值**。
 *
 * ⚠️ `date` 存的一律是**公历 LocalDate**（`YYYY-MM-DD`）。农历不是第二个字段：
 * `isLunar` 说的是"每年重复时按农历那一天推"，锚点本身仍用公历写，
 * 读的时候经 `solarToLunar` 换算。这样排序、日历、回收站都不必认识两套日期。
 */
export interface CountdownEvent extends EntityBase {
  /** 标题。空白标题在写入侧拒绝（见 `domain/src/events.ts` 的 `eventRejection`）。 */
  title: string;
  /** 锚点日期（公历 `YYYY-MM-DD`，**不是时间戳** —— 倒数日没有"几点"）。 */
  date: LocalDate;
  /** 类型档位；**缺席 = 用户没选过**，由日期方向兜底（见 `eventKindOf`）。 */
  kind?: CountdownEventKind;
  /** 每年重复时按农历锚点推（`true`）。默认 `false` = 公历。 */
  isLunar?: boolean;
  /** 闰月口径；默认 `'first'`（ADR-0044 D2）。只在 `isLunar` 为真时有意义。 */
  leapMonthPolicy?: LunarLeapMonthPolicy;
  /**
   * RRULE 字符串（与 `Task.repeatRule` 同一套词表，由 `Recurrence` 构造，
   * **不许界面手拼**）。缺席 = 不重复（一次性倒数日）。
   */
  recurrence?: string;
  /**
   * 置顶时刻。🔴 **它同时就是"排在最前"**，不再另设 `sortOrder`／`isPinned`
   * 第二个字段（§2.4：两个字段必然在一次编辑里漂移；先例是 `Note.isPinnedToToday`）。
   */
  pinnedAt?: number;
  /**
   * 归档时刻。**归档 ≠ 删除**（§2.5）：它不进回收站、不可被"还原"，
   * 只在归档视图里出现。🔴 实现成"打 `deletedAt` 再打回来"是错的 ——
   * 那会让归档项出现在回收站，且离线端会把它当"从未删除"同步回来。
   */
  archivedAt?: number;
  /** 图标名（Lucide）。🔴 只给图标不给含义（§2.6）。 */
  icon?: string;
  /**
   * 色槽**编号**（1–8），不是颜色值。与活动分类同一条纪律：
   * 存不变量而不是"长什么样"，调色板改版不该动磁盘上的旧数据。
   */
  color?: CategorySlot;
  /** 备注（卡片上的那行小字）。 */
  notes?: string;
}

// ─────────────────────────────────────────────────────────────
// 外部日历事件（只读镜像）
// ─────────────────────────────────────────────────────────────

/**
 * 外部日程的**状态**词表。
 *
 * ⚠️ `'cancelled'` 在阶段 A 填不出来：Hub 现在把飞书的 `cancelled` 直接丢、
 * 不入库（`src/normalize.ts`）。留着这一档是因为它是外部世界的真实取值，
 * 等 Hub 输出墓碑时不必再改实体。
 */
export type CalendarEventStatus = 'confirmed' | 'tentative' | 'cancelled';

/**
 * 可见性词表。
 *
 * ⚠️ 含一档 `'unknown'`：Hub 现在只输出 `default | public | private`
 * （完整枚举以 Hub 为准，**待确认**）。**缺席不许猜成 `'default'`** ——
 * 猜了就等于替用户回答"这条日程能不能给别人看"，而这是披露口径。
 */
export type CalendarEventVisibility = 'default' | 'public' | 'private' | 'unknown';

/** 忙闲词表。Hub 无值时给空串 ⇒ 映射不到这里，读侧按 `'unknown'`。 */
export type CalendarEventFreeBusy = 'free' | 'busy' | 'unknown';

/**
 * 参会人（**窄形状**，键名对齐 Hub 已公布的形状）。
 *
 * 🔴 它**不是**飞书原始对象：Hub 透传的是飞书 `snake_case` 原文，映射发生在
 * connector 里。这里只收自己认识的键 —— 飞书加字段时不该让本实体的载荷
 * 跟着变形（形状随上游漂，而 op 载荷会长期存在磁盘与快照里）。
 */
export interface CalendarAttendee {
  /** 外部参会人 id（飞书 `attendee_id`：用户/群/资源同一个键）。 */
  id?: string;
  /** 显示名（飞书 `display_name`）。 */
  name?: string;
  /** 参与状态（飞书 `rsvp_status`：`accept` / `decline` / `tentative` / `needs_action` …，**完整枚举待确认**）。 */
  rsvpStatus?: string;
  /** 可选参会（飞书 `is_optional`）。 */
  optional?: boolean;
  /** 组织者（飞书 `is_organizer`）。 */
  organizer?: boolean;
  /** 资源类参会人（会议室）。由飞书 `type` 决定，**取值待确认**。 */
  resource?: boolean;
}

/** 提醒。Hub 只给"提前多少分钟"。 */
export interface CalendarReminder {
  /** 提前分钟数。 */
  minutesBefore?: number;
}

/**
 * 一本外部日历里的一条日程（**只读镜像**；ADR 草稿
 * `docs/adr/0089-calendar-events-are-a-mirror-entity.md`）。
 *
 * 🔴 **为什么是独立实体而不是复用 `EVENT`**（倒数日）：时间语义不同
 * （`EVENT.date` 是 `LocalDate`，**没有"几点"**；这里有起止时刻 + 时区 + 全天标记）、
 * 字段不同（日历归属、外部 id、参会人、忙闲、重复例外）、生命周期不同
 * （两者都没有完成态，但这里也没有"倒数"）。塞进去会让"改标题"与"改时区"
 * 在同一实体上字段级 LWW 互斥 —— 与 `Reminder` 不用 `Task.dueDate` 承载、
 * `Comment` 不挂 `Task.comments[]` 是同一条推理（AGENTS §3.4）。
 *
 * 🔴 **自有字段全部可选**（AGENTS §3.3），比 `CountdownEvent` 更严一档，
 * 理由与 `AssistantTurn` 逐字同一条：这个实体类型上线后第一批落库的载荷形状
 * 取决于写它的那个构建版本。把 `start` / `sourceEventId` 做成必填，症状是
 * "某条老数据在 hydration 时炸掉整个日历"，而 **typecheck 与构建都会绿**
 * （TS 只保护新数据）。身份不靠必填字段，靠 `id` —— 由幂等键
 * `(accountId, calendarId, sourceEventId, originalTime)` 规范化后取 sha256 确定性派生。
 *
 * ⚠️ **一行 = Hub 返回的一条**（带 RRULE 的母事件，或一条已具体化的实例行）。
 * 🔴 **RRULE 不展开成实体行**：实例在渲染时算。否则一条 `FREQ=DAILY` 无 `UNTIL`
 * 的日程会往 op-log 里写进上千条实体（展开上限见 `recurrence.ts` 的
 * `DEFAULT_MAX_ITERATIONS`）。
 *
 * ⚠️ **写入方只有宿主侧的 connector**（阶段 A 用户对它只读）。
 */
export interface CalendarEvent extends EntityBase {
  /** 外部账户键。目前就是 Hub 的 `orgId`；账户若日后物化成实体，这一格含义不变。 */
  accountId?: string;
  /** 日程所属日历（Hub 的 `calendarId`；主日历固定为 `primary`）。幂等键的第二段。 */
  calendarId?: string;
  /** 外部日程 id（Hub 的 `eventId`，即飞书 `event_id`，实例行带后缀）。幂等键的第三段。 */
  sourceEventId?: string;
  /**
   * 日程的 iCalendar UID。
   *
   * ⚠️ **现阶段填不出来**：Hub 的 JSON 里没有它（`uid` 只存在于它的 ICS 输出，
   * 由 `orgId.eventId` 派生）。留着这一格等 Hub 补，阶段 A 允许缺席。
   */
  uid?: string;
  /** 标题（Hub `summary`）。 */
  summary?: string;
  /** 描述（Hub `description`）。🔴 纯文本，详情面板不渲染 HTML。 */
  description?: string;
  /** 地点（Hub `location`）。 */
  location?: string;
  /**
   * 起（epoch ms，UTC 时刻）。定时日程的**唯一时间真值**。
   *
   * ⚠️ 全天日程也填它（= 当天零点），但全天归属哪一天由 `startDate` 决定，
   * 不要反过来从这一格推日期（见 `startDate`）。
   */
  start?: number;
  /**
   * 止（epoch ms，UTC 时刻）。
   *
   * ⚠️ 全天日程沿用 ICS `DTEND` 的**排他**语义（最后一天的**次日**零点），
   * 所以"两天会议"是 `end - start === 2 天`，不是 `1 天`。
   */
  end?: number;
  /**
   * 全天日程的**日历日**（`YYYY-MM-DD`）。
   *
   * 🔴 它**不是** `start` 的冗余：全天日程属于**事件所在时区的哪一天**，
   * 而不是**看的人所在时区的哪一天**。只存 epoch ms 时，上海的全天日程
   * 在纽约会画到前一天。
   */
  startDate?: LocalDate;
  /**
   * 全天日程的结束日（**排他**，与 `end` 同语义 —— 最后一天的次日）。
   *
   * 名字里带 `Exclusive` 是刻意的：这类字段差一天是经典错，而它错了
   * 界面只会画多一格，不会有任何一层报错。
   */
  endDateExclusive?: LocalDate;
  /** 是否全天（Hub `allDay`）。缺席 = 非全天（判据写死成 `=== true`，不用真值判断）。 */
  allDay?: boolean;
  /** IANA 时区名（Hub 输出如 `Asia/Shanghai`）。🔴 不是 UTC 偏移量字符串。 */
  timezone?: string;
  /** 状态（Hub `status`）。缺席 = 未知，**不猜成 `'confirmed'`**。 */
  status?: CalendarEventStatus;
  /** 可见性（Hub `visibility`）。缺席 = 未知，**不猜成 `'default'`**。 */
  visibility?: CalendarEventVisibility;
  /** 忙闲（Hub `freeBusyStatus`）。缺席 = 未知，**不猜成 `'busy'`**。 */
  freeBusy?: CalendarEventFreeBusy;
  /**
   * RRULE 字符串，**不带 `RRULE:` 前缀**（与 `Task.repeatRule` 同形，
   * 由 `Recurrence` 构造，**不许界面手拼**）。缺席 = 一次性日程。
   *
   * ⚠️ 非空 ⇒ 这一条是**母事件**（Hub 不受窗口限制地总是返回它）；
   * 空 ⇒ 一条独立日程或一条已具体化的实例行。
   */
  recurrence?: string;
  /** 母事件 id（例外实例指回母日程时才有）。 */
  recurringEventId?: string;
  /**
   * 例外实例的**原始**开始时间（Hub `originalTime`）。
   *
   * ⚠️ **单位待确认**：Hub 的文档写"Unix 秒"，而它的解析正则同时接受 10 位与
   * 13 位（毫秒）。消费方必须**按位数判单位**，不能假定一种；它要与展开出来的
   * 实例起点同一单位才能匹配例外（设计稿 §1.3 S1）。
   */
  originalTime?: number;
  /** 参会人（窄形状见 `CalendarAttendee`）。缺席 = 未知，读侧按空数组降级。 */
  attendees?: CalendarAttendee[];
  /** 提醒（只读，只有"提前多少分钟"）。缺席 = 未知，读侧按空数组降级。 */
  reminders?: CalendarReminder[];
  /**
   * **源侧**的更新时间。
   *
   * 🔴 与 `EntityBase.updatedAt` 不是一回事：后者是"这条 op 什么时候被写入"
   * （reducer 从 op 时间戳派生，两设备并发时跟着到达顺序走），前者是
   * "外部那一条什么时候改的"。同名会造出两个语义的同一字段 —— 本仓对
   * "两份定义"的判据是"必然漂"。
   *
   * ⚠️ Hub 目前不输出事件级更新时间，所以现阶段只能由 connector 用写入时刻
   * 代替 —— **待确认**（设计稿 §1.2 U10）。
   */
  sourceUpdatedAt?: number;
  /**
   * 本地标签（多对多，复用既有的 `TAG` 实体 + `Task.tagIds` 的成例）。
   *
   * 🔴 标签是**用户语义**、要跨设备，所以它在 op-log 里；而它是 heyta 侧的，
   * **不回写飞书**。解析走唯一入口 `resolveTagIds()`（`Tag.mergedInto`）。
   * ⚠️ 这一格是设计稿 §2.2 补的（需求清单里没有）：不要就删掉，标签层退回
   * "只在视图侧按组织/日历过滤"。
   */
  tagIds?: string[];
}

// ─────────────────────────────────────────────────────────────
// 助手会话的一条消息
// ─────────────────────────────────────────────────────────────

/**
 * 一条会话消息的角色。**四档与界面 transcript 逐字同名**
 * （`apps/web/src/features/ai/assistant-transcript.ts` 的 `ChatItem`）。
 *
 * ⚠️ 这里**不 import** 那个类型：domain 不依赖任何壳（文件头的包边界声明），
 * 而这条同名是持久化取值，必须能独立于界面演进。对账由
 * `packages/app-host/tests/assistant-session-actions.spec.ts` 的"词表同源"那条判据钉住
 * —— 壳侧加一档而这里没有，测试会红。
 */
export type AssistantTurnRole = 'user' | 'assistant' | 'proposal' | 'error';

/**
 * 这条消息**由哪一类目的地产出**。
 *
 * 🔴 取值就是 `packages/ai` 的 `DestinationDisclosure['kind']` 那三档 + `'unknown'`，
 * **没有第四档"局域网"** —— 这不是漏了，是沿用既有裁决：`supply.ts` 的
 * `isLoopbackEndpoint()` **只认字面回环**，局域网主机名按 Joplin 先例判成远端
 * （`.local` 证明不了"这是你这台机器"）。所以局域网端点的答案落在
 * `'third-party-endpoint'`。另开一档等于造第二套目的地词表，而词表会漂（§7 #4）。
 *
 * ⚠️ domain **不 import `@heyta/ai`**（与 `AiFeedback.feature` 用 `string` 而不用
 * `AiFeature` 同一个理由：持久化取值要独立演进）。两边的一致性由
 * `assistantTurnDestinationRejection()` 的封闭词表 + app-host 那条对账测试钉住。
 */
export type AssistantTurnDestinationKind =
  | 'local'
  | 'third-party-endpoint'
  | 'heyta-cloud'
  | 'unknown';

/**
 * 一条**改动提案**的处置。
 *
 * 🔴 只有 `'confirmed'` 才是"落过库"。`'pending'` 是**未确认**，而它在另一台设备上
 * 一律按 `expired` 展示 —— 判据见 `assistantTurnIsConfirmableHere()`。
 * 没有 `'expired'` 这一档是刻意的：过期**不是数据**，是"本机能不能确认"的派生结论，
 * 写进磁盘就等于让一台设备的判断变成全局事实（ADR-0022"状态留在派生侧"同一条）。
 */
export type AssistantTurnDisposition = 'pending' | 'confirmed' | 'rejected';

/**
 * 助手会话的一条消息（ADR-0045 D-4 (ii)，产品负责人 2026-10-05 拍"做"）。
 *
 * 🔴 **一条消息 = 一个实体**（不是"一段会话一个实体"）。理由与它**不**做成
 * `GLOBAL_CONFIG` 里一个会话对象的依据是同一条：数组在 LWW 下是覆盖语义，
 * 两台设备并发追加会互相吞消息，而且**没有任何一层会报错**
 * （`entity-types.ts` 里那条注释就是这个决定的落点）。
 *
 * 🔴 **全部字段可选**（AGENTS §3.3），这里比 `CountdownEvent` 更严一档，理由要说清：
 * `CountdownEvent.title` 必填，是因为**那个实体存在就有标题**（标题是它的身份）；
 * 而一条会话消息的**任何**一格都可能是某个旧宿主没写的 —— 这个实体类型以前根本不存在，
 * 上线后第一批落库的载荷形状取决于写它的那个构建版本。把 `role` 做成必填，
 * 症状是"某条老消息在 hydration 时炸掉整个助手面板"，而 **typecheck 与构建都会绿**
 * （TS 只保护新数据）。所以每一格都给运行时默认值，读侧永远不许 `!`。
 *
 * ⚠️ **不落库的东西**（这条边界比落库的字段更容易漂，所以写在模型旁边而不是别处）：
 * 工具调用的**中间步骤**、失败的 `cause` 枚举、提案的结构化 `intent` 载荷。
 * 前两个是"这台设备上这一次运行"的细节，同步过去既读不懂也用不上；
 * 🔴 第三个是**故意不同步**的：那个载荷要改的是本机的某个实体，
 * 而对端按规则根本不能确认它（见 `assistantTurnIsConfirmableHere`），
 * 于是它在对端是一段永远不可执行的载荷 —— 落库只会让人以为"另一台设备也能点确认"。
 * 本机那份仍在本机的 `localStorage` 里（D-4 (i)）。
 */
export interface AssistantTurn extends EntityBase {
  /**
   * 同一段会话的分组键（由**产生它的那台设备**生成，不是服务端 id）。
   *
   * ⚠️ 缺席 = 老数据没写。读侧按"未分组"处理（`assistantTurnsOfSession` 会把它排除），
   * **不是**按"空会话"处理 —— 后者会让一个真有一段话的设备看起来什么都没说过。
   */
  sessionId?: string;
  /** 角色；缺席按 `'assistant'` 展示（详见 `assistantTurnRoleOf` 的取舍理由）。 */
  role?: AssistantTurnRole;
  /** 那条消息的文本。🔴 它就是同步的内容 —— 端到端加密在上传那一步，服务端只见密文。 */
  text?: string;
  /**
   * 这条消息在**会话内**的时刻（本机墙上时钟，epoch ms）。
   *
   * ⚠️ 它与 `createdAt` 不是一回事：`createdAt` 由 reducer 从 **op 时间戳**派生，
   * 是"这条 op 什么时候被写入"，两设备并发时它跟着到达顺序走。`at` 是用户在
   * 自己界面上看到的那个时刻，也是**展示顺序的键**（排序三段见 `assistant-turn.ts`，
   * 第三段是 id 兜底 —— 少了它，同一毫秒的两条在两端会换位置，先例见 §2.4）。
   */
  at?: number;
  /** 这一条是哪一类目的地答的；缺席按 `'unknown'`（**不许**猜成 `'local'`）。 */
  destinationKind?: AssistantTurnDestinationKind;
  /** 提案那一档：是哪个工具产出的（如 `create_task`）。缺席 = 老数据没写。 */
  toolName?: string;
  /** 提案的处置；缺席按 `'pending'`（= 未确认 ⇒ 在对端按过期展示）。 */
  disposition?: AssistantTurnDisposition;
  /**
   * 🔴 **写这条消息的那台设备的 clientId** —— 提案可确认性的唯一判据。
   *
   * 为什么不直接读归约器的 `_lastClientId`（它确实记着同一件事）：那个键是
   * **reducer 的内部元数据**（下划线前缀、随投影走、不承诺形状），把一条安全语义
   * 挂在它上面，将来某次归约器重构就会无声摘掉"跨设备不许确认"这条规则。
   * 显式写一格，代价是载荷里多一个字符串，换来的是这条判据有一个**读得到的落点**
   * 和一条能打红的测试。
   *
   * ⚠️ 它是**自报**：同账号下的设备自己写自己的 id，不是不可伪造的证明。
   * 这里要拦的不是攻击者，而是"另一台设备误以为自己可以确认"这个真实会发生的误用；
   * 威胁模型写清楚，不要把它读成访问控制。
   */
  originClientId?: string;
}

/**
 * 共享清单里的任务评论（ADR-0062，W3）。
 *
 * 🔴 **一条评论 = 一个实体**（与 `AssistantTurn` 同一条推理）：LWW 在数组上
 * 是覆盖语义，"一个任务带 comments 数组"会让并发追加互相吞掉；一条一实体时
 * 写入只追加新 id，"只增不减"是结构给的。
 *
 * 🔴 只存在于共享清单（`Project.shareId` 在册）——个人清单没有评论。
 * 不可变字段只有 id/createdAt/authorUserId；正文编辑走 `body` 的 LWW
 * （最后写入胜出，与任务标题同语义）。删除 = 软删（`deletedAt`，四态语义
 * 见 ADR-0048）。
 */
export interface Comment extends EntityBase {
  /** 被评论的任务 id（同 share 内的任务）。 */
  taskId: string;
  /** 作者的账号 id（**自报**，与 `AssistantTurn.originClientId` 同一威胁模型：
   *  拦的是"另一台设备误认"，不是攻击者——真正的身份证明在 op 的 Ed25519 签名）。 */
  authorUserId: string;
  /** 评论正文（Markdown）。编辑 = 同 id 的新 Update op，LWW 覆盖。 */
  body: string;
}

/**
 * 任务附件（工单 #9）。
 *
 * 🔴 **这个实体里没有任何字节。** 它只是"有这么一个文件"的元数据；
 * 原始字节走独立的 HTTP 通道，以**本实体的 `id`** 为键。理由在
 * [`attachment-http-contract.ts`](../../shared-schema/src/attachment-http-contract.ts)：
 * op 载荷会进每一次全量快照与增量同步，把 3MB 的图塞进 op 等于每台新设备
 * 首同步都重传这张图，并把 `payloadBytes` 统计与单条 op 上限全撑变形。
 *
 * **为什么是独立实体而不是 `Task.attachments[]`**：与 `Reminder` 相对 `dueDate`、
 * `Comment` 相对 `Task` 同一条推理（AGENTS.md §3.4「一个用户意图 = 一个 op」）——
 * 数组字段让"加一个文件"与"改标题"在同一实体上 LWW 互斥，
 * 而且单条附件的重命名/删除都表达不出来。
 *
 * ⚠️ 持久化字段的可选性（AGENTS.md §3.3）：`taskId` / `fileName` 是**实体身份的
 * 一部分**（没有它们这条附件不知道挂哪、点开显示什么），必填 —— 与
 * `Reminder.taskId` / `Comment.body` 同一先例；`mimeType` / `sizeBytes` 可选，
 * 老数据或缺这两列时界面降级为"未知类型 / 不显示大小"，而不是炸 hydration。
 */
export interface Attachment extends EntityBase {
  /** 附件归属的任务 id。 */
  taskId: string;
  /**
   * 展示用的文件名（含扩展名）。
   *
   * ⚠️ 它**不是**服务端的存储路径 —— 字节一律以 `id` 为键取，
   * 所以改名是一条不涉及数据的 Update op，用户输入里有什么字符都不影响读取。
   */
  fileName: string;
  /** MIME 类型，用于选图标与"能不能预览"。缺 = 未知类型。 */
  mimeType?: string;
  /**
   * 字节数（**上传前**客户端已知，所以由客户端报）。
   *
   * ⚠️ 服务端不拿它做配额判定，只用于显示：真正的额度以服务端自己收到的
   * `Content-Length` 为准，否则客户端虚报一个 `1` 就能绕过配额。
   */
  sizeBytes?: number;
}

/**
 * 自定义保存筛选（智能清单；ADR-0092）。
 *
 * 🔴 **它是用户数据实体，不是视图。** 「用户起的名字 + 用户填的规则」二者都推不出来 ——
 * 与 `PREFERENCE_CORRECTION`（"用户认为某条推断是错的"推不出来）、`Comment`
 * （正文是用户写的）同一条推理。"视图不建实体"针对的是由字段派生的今天/四象限，
 * 不是"用户保存的查询"。
 *
 * 🔴 **只存规则，不存任务、不物化结果。** 命中的任务在**读时**由
 * `filter-rule.ts` 的 `compileFilterRule` / `applyFilterRule` 算出来；结果永远是活查询。
 * 它**没有 `projectId`**（账户级的跨清单查询），**永不进 share op-log**
 * （个人数据，无 `shareId`）。
 *
 * ⚠️ 自有字段 `color` / `order` 可选（可加性，不 bump `CURRENT_SCHEMA_VERSION`，
 * AGENTS §3.3）；`name` / `rule` 是身份的一部分（没有规则就不是筛选），必填 ——
 * 与 `Reminder.taskId` / `Comment.body` 同一先例。
 */
export interface Filter extends EntityBase {
  /** 用户起的名字（"我的工作"）。 */
  name: string;
  /** 结构化规则（判别联合 JSON，不是 DSL 字符串）。 */
  rule: FilterRule;
  /** 可选：色槽（1–8，同 `Project.color`，存槽位不存 hex）。 */
  color?: CategorySlot;
  /** 可选：侧栏排序键（越小越靠前；缺省排在有序项之后）。 */
  order?: number;
}

/**
 * 清单内的**分组**（二级分块；ADR-0091）。
 *
 * 一层归属到 `Project`（`projectId` 是实体身份的一部分，必填）；**不嵌套**
 * （分组不能再套分组 —— 与「文件夹只一层」「标签只一层」同一条产品纪律）。
 *
 * `Task.sectionId` 指向它；一个分组可以**没有任务**（空分组可存在，
 * 标题 + 计数 0 与滴答一致），因此它必须是独立实体而不是任务上的字符串
 * （字符串方案里"组内 0 条任务"意味着这个分组根本不存在）。
 *
 * 删除走 `deletedAt` 软删（ADR-0048 四态）：**不级联删任务**，其下任务保留
 * 原 `sectionId`；读侧把悬空 / 已删除的 `sectionId` 一律归「未分组」。
 * 还原 = 清 `deletedAt`，任务自动回到原组。
 */
export interface Section extends EntityBase {
  /** 归属清单，实体身份的一部分（同 `Reminder.taskId`），必填。 */
  projectId: string;
  /** 分组标题，必填（没有标题就不是一个分组）。 */
  name: string;
  /**
   * 分组在清单内的排序键。可选 + 运行时默认（按 `createdAt` 兜底，见
   * `sections.ts` 的 `bySectionOrder`）—— AGENTS.md §3.3。
   */
  order?: number;
}

/**
 * 用户保存的**任务模板**（「保存任务为模板 / 从模板建任务」，ADR-0093）。
 *
 * 🔴 **它是用户数据实体，不是视图、也不是 `GLOBAL_CONFIG` 里的一条配置**：
 * 模板由「用户起的名字 + 用户填的内容」组成，二者都推不出来 —— 与 `Filter`
 * （用户命名 + 用户填规则）、`PREFERENCE_CORRECTION`、`Comment` 同一条推理。
 * `GLOBAL_CONFIG` 不物化（`op-log/src/state.ts` 的 `UNMODELED_ENTITY_TYPES`），
 * 存进去既读不回来也不进导出/还原；数组又是 LWW 覆盖语义 ⇒ 必须走实体。
 *
 * 🔴 **模板只存"建任务时要预填的那几格"，不存一个 `Task` 快照。**
 * 尤其**不存** `projectId` / `dueDate` / `completedAt` / `parentId` / `repeatRule`
 * 等"某条具体任务此刻的状态"：那些是创建任务那一步由用户（或模板来源）决定的东西，
 * 存进模板会让"从模板建任务"凭空继承一个截止日/清单，且这些字段的运行时语义
 * （时区、重复锚点）在模板里没有对应上下文。
 *
 * ⚠️ 内容字段**全部可选 + 运行时默认**（AGENTS §3.3）：这个实体类型以前不存在，
 * 上线后第一批落库的载荷形状取决于写它的那个构建版本；把 `title` 之类做成必填，
 * 症状是"某条老模板在 hydration 时炸掉整个模板面板"，而 typecheck 与构建都会绿。
 * `name`（模板名）是身份的一部分（没有名字就不是一个能挑的模板），必填 ——
 * 与 `Filter.name` / `Section.name` 同一先例。
 */
export interface TaskTemplate extends EntityBase {
  /** 模板名（"周报""出差打包"）—— 用户挑模板时看到的那个名字。必填。 */
  name: string;
  /** 从模板建任务时要预填的标题；缺席 = 用 `name` 兜底（见 `template-task-fields.ts`）。 */
  title?: string;
  /** 备注（Markdown）。 */
  note?: string;
  /** 优先级（`Priority.None` 也算"显式设为无"，缺席 = 不预填）。 */
  priority?: Priority;
  /** 是否标记为重要。 */
  important?: boolean;
  /** 预填标签（按 id；建任务时按当前仍存活的标签过滤一遍，见 `template-task-fields.ts`）。 */
  tagIds?: string[];
  /**
   * 预填的清单条目（**只存文本 + 是否勾选**，不存条目 id）。
   *
   * 🔴 不存 `TaskChecklistItem.id`：那个 id 是"某条任务里某一条勾选项"的定位键，
   * 从模板建一条新任务时会重新生成；把旧 id 带过来只会得到一组指向不存在的键。
   */
  checklist?: { text: string; done: boolean }[];
  /** 预填的排期时长（分钟，正整数）。 */
  durationMinutes?: number;
  /** 模板列表的排序键；可选 + 运行时默认（`aliveTemplates` 用 `createdAt` 兜底）。 */
  order?: number;
}

/**
 * 实体类型 → 领域模型 的映射。
 * 用于 op-log 的 apply 阶段做类型收窄。
 */
export interface EntityModelMap {
  COMMENT: Comment;
  TASK: Task;
  PROJECT: Project;
  TAG: Tag;
  NOTE: Note;
  HABIT: Habit;
  HABIT_LOG: HabitLog;
  FOCUS_SESSION: FocusSession;
  AI_FEEDBACK: AiFeedback;
  PREFERENCE_CORRECTION: PreferenceCorrection;
  USER_MEMORY: UserMemory;
  REMINDER: Reminder;
  EVENT: CountdownEvent;
  CALENDAR_EVENT: CalendarEvent;
  ASSISTANT_TURN: AssistantTurn;
  ATTACHMENT: Attachment;
  FILTER: Filter;
  SECTION: Section;
  TASK_TEMPLATE: TaskTemplate;
}

export type ModeledEntityType = keyof EntityModelMap;

/**
 * 有领域模型的实体类型的**运行时**清单。
 *
 * 🔴 `EntityModelMap` 的键与这份清单必须完全一致，且这是唯一一处运行时可读的定义。
 *
 * 这里曾经把同样 6 个名字**手写了第三遍**（`hasModel` 里一串 `type === 'TASK' || ...`）。
 * 于是「哪些实体被建模」这件事在仓库里有**三份**互不校验的定义：
 * `EntityModelMap`、`hasModel`、以及 `@heyta/op-log` 的 `BUCKET_BY_ENTITY`。
 * 两套并行定义必然漂移 —— 这正是 AGENTS.md #4/#7 的形状。
 *
 * 下面的编译期断言保证：往 `EntityModelMap` 加了键却忘了加进这里，`typecheck` 就红。
 */
export const MODELED_ENTITY_TYPES = [
  'TASK',
  'PROJECT',
  'TAG',
  'NOTE',
  'HABIT',
  'HABIT_LOG',
  'FOCUS_SESSION',
  'AI_FEEDBACK',
  'PREFERENCE_CORRECTION',
  'USER_MEMORY',
  'REMINDER',
  'EVENT',
  'CALENDAR_EVENT',
  'ASSISTANT_TURN',
  'COMMENT',
  'ATTACHMENT',
  'FILTER',
  'SECTION',
  'TASK_TEMPLATE',
] as const satisfies readonly ModeledEntityType[];

/** 编译期兜底：清单漏掉 `EntityModelMap` 的任何一个键都会让这里类型错误。 */
type AllModeledAreListed =
  Exclude<ModeledEntityType, (typeof MODELED_ENTITY_TYPES)[number]> extends never ? true : never;
const allModeledAreListed: AllModeledAreListed = true;
void allModeledAreListed;

/** 运行时守卫：该实体类型是否有领域模型（系统实体没有）。 */
export function hasModel(type: EntityType): type is ModeledEntityType {
  return (MODELED_ENTITY_TYPES as readonly string[]).includes(type);
}

/**
 * 任务筛选语义 —— **"哪些任务该出现在当前视图里"只有一个定义**
 * ============================================================================
 *
 * 🔴 **这个文件补的是一处 M1 违规。**
 *
 * 「哪些任务算今天的」「哪些算已完成」「某个清单/标签下的任务有哪些」——
 * 这些全是**产品语义**，而它们此前住在 `apps/web/src/features/tasks/store.ts`
 * 的 `selectVisibleTasks` 里（一个壳）。移动端拿不到它，于是
 * `apps/mobile/src/screens/TasksScreen.tsx` **自己又写了一份分组逻辑**
 * （overdue / dueToday / inbox / completed）。两份实现，零交叉校验。
 *
 * 这正是 `AGENTS.md` §3.5 那道判据要拦的东西：
 * **"这段代码里有没有任何一行在决定业务上该怎么做？"**
 * 有 —— "截止日期早于今天算逾期"就是一条业务判断，它不该由壳来决定。
 *
 * ## 为什么筛选与分节放在同一个文件
 *
 * 它们看着是两件事（web 是"筛一个列表"，移动端是"分成几段"），
 * 但底下是**同一批判据**：什么算今天、什么算逾期、什么算未分类。
 * 分成两个文件迟早会让"今天"在两处各自定义一次 —— 而那种漂移的表现是
 * "同一个任务在网页的今天里、在手机的逾期里"，且不报错。
 *
 * ## 两件刻意不做的事
 *
 * 1. **不碰存储、不建索引。** 这里是纯函数，输入是已经摊平的任务数组。
 *    "怎么把它们读出来"是各端的平台差异（浏览器是 IndexedDB/OPFS，
 *    移动端是 SQLite），不属于产品语义。
 * 2. **不排序。** 顺序是**跨端一致的规范顺序**，由 `packages/app-host` 定
 *    （见 `actions.ts` 里 listTasks 那段）。筛选层再排一次就会出现
 *    "两端筛选结果一样、顺序不一样"。
 */

import {
  addDays,
  dueLocalDateOf,
  type LocalDate,
  startLocalDateOf,
  toLocalDate,
} from './date.js';
import { Quadrant, isAbandoned, isLive, type Tag, type Task } from './entities.js';
import { bucketByQuadrant, classifyQuadrant } from './quadrant.js';
import { resolveTagId, resolveTagIds, taskHasTag } from './tags.js';
import { expandTagIdsWithDescendants } from './tag-hierarchy.js';

/**
 * 一条任务筛选。
 *
 * 🔴 **它是判别联合，不是 `{ kind, value }` 那种宽形状。** 用判别联合之后，
 * 加一个分支（例如这次的 `tag`）会让所有 `switch` 在编译期被检查到 ——
 * 而宽形状会让"忘了处理新分支"表现为**运行时静默返回空列表**。
 */
export type SimpleTaskFilter =
  | { kind: 'all'; unassignedOnly?: boolean }
  | { kind: 'today' }
  /**
   * 「明天」（R10，2026-11-07）。
   *
   * 🔴 它**不是** `today` 的别名，也不是 `next7Days` 的子集：三者互不吃掉。
   * 缺这一档时「每天早上过一遍明天」这条主路径只能翻今天列表往下扫
   * （界面地图 §2 把「明天」判成 P0 缺口，理由正是**功能在、路径不在**）。
   */
  | { kind: 'tomorrow' }
  | { kind: 'next7Days' }
  | { kind: 'assignedToMe' }
  | { kind: 'completed' }
  | { kind: 'abandoned' }
  | { kind: 'quadrant'; quadrant: Quadrant }
  | { kind: 'project'; projectId: string }
  | { kind: 'tag'; tagId: string };

/** 「组合筛选」里日期这一维的取值（闭区间性质与各简单分支同源，见 `filterTasks`）。 */
export type FilterDateRange = 'today' | 'tomorrow' | 'next7Days' | 'overdue' | 'undated';

/**
 * 组合筛选里的**一维条件**（滴答式「过滤器 / 高级筛选」，2026-11-24）。
 *
 * 🔴 **它是"正交的维度谓词"，不是 `SimpleTaskFilter` 的别名。**
 * `SimpleTaskFilter` 的每个分支都**自带完成态口径**（`project` / `tag` / 日期分支
 * 都隐含 `!isCompleted`，只有 `completed` 含已完成）。若组合时直接拿这些分支去
 * 求交，「已完成 + 清单=工作」会恒为空（一边要已完成、一边要未完成）——
 * 那正是"多条件组合"最容易看起来能用、实际筛不出东西的地方。
 *
 * 所以条件只回答**一个维度**，完成态由 `status` 这一维显式表达：
 *   · `{ kind: 'status', status: 'open' | 'completed' }` —— 未完成 / 已完成；
 *   · `{ kind: 'date', range }` —— 只看截止日（`today`/`tomorrow`/`next7Days`/`overdue`/`undated`）；
 *   · `{ kind: 'project', projectId }` / `{ kind: 'tag', tagId }` —— 只看归属；
 *   · `{ kind: 'quadrant', quadrant }` —— 只看四象限（紧急度由截止时间推导，见 `quadrant.ts`）。
 *
 * 于是「今天 + 清单=工作 + 未完成」「已完成 + 清单=工作」都能成立，两个条件
 * 不再互相吃掉。
 */
export type FilterCondition =
  | { readonly kind: 'status'; readonly status: 'open' | 'completed' }
  | { readonly kind: 'date'; readonly range: FilterDateRange }
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'tag'; readonly tagId: string }
  | { readonly kind: 'quadrant'; readonly quadrant: Quadrant };

/** 多条件之间的连接词：`and` = 全部满足，`or` = 任一满足。 */
export type CompoundOperator = 'and' | 'or';

/**
 * 一条任务筛选。
 *
 * 🔴 **它是判别联合，不是 `{ kind, value }` 那种宽形状。** 用判别联合之后，
 * 加一个分支（`tag`、以及这次的 `compound`）会让所有 `switch` 在编译期被检查到 ——
 * 而宽形状会让"忘了处理新分支"表现为**运行时静默返回空列表**。
 */
export type TaskFilter =
  | SimpleTaskFilter
  | {
      readonly kind: 'compound';
      readonly op: CompoundOperator;
      /** 至少一条；空列表的语义是"什么都不匹配"（见 `filterTasks`），不是"全部"。 */
      readonly conditions: readonly FilterCondition[];
    };

/**
 * 「最近 7 天」这条智能清单的天数（含今天，闭区间）。
 *
 * 🔴 **这个 7 住在领域层，不下沉成 `{ kind: 'withinDays', days: 7 }` 让壳去传。**
 * 理由是"清单看几天内的东西"是产品对用户说的一句话，不是某个界面的排版参数：
 * 侧栏那行写「最近 7 天」，而它背后的窗口必须是同一个数。写成参数就会出现
 * "侧栏标签写 7 天、壳里传 6"这种**界面上看不出来**的对不上。
 * 真要加"未来 14 天"是加一个产品概念，不是让调用方随手填一个数字。
 */
export const NEXT_SEVEN_DAYS = 7;

/** 筛选需要的环境。`now` 显式传入，不在函数里读时钟 —— 见本文件头。 */
export interface FilterContext {
  readonly now: number;
  /**
   * 标签登记表（`entities.tags`）。**给了它，标签筛选才会解析合并别名。**
   *
   * 🔴 为什么是可选而不是必填：这是**加参数**而不是改语义，而不给它的老调用方
   * （`apps/desktop` 的渲染进程、`apps/mobile` 的标签屏）今天仍然按 id 精确匹配 ——
   * 那是它们**今天的行为**，不是新的错。给了它就走 `resolveTagIds`（`tags.ts`），
   * 于是"按 B 筛"能筛到"只挂着被合并掉的 A"的任务。
   * 缺口与清单见 `docs/plans/package-b-2026-11.md`：**web 已给，其余两端未给**。
   */
  readonly tags?: Readonly<Record<string, Tag>>;
  /** 当前登录账号 ID；传入时 `assignedToMe` 精确匹配本人，未传时匹配任意已指派任务。 */
  readonly currentUserId?: string;
}

/** 未删除的任务（**含已放弃**）。显示侧要的是下面那个 `visibleTasks`，不是这一个。 */
export function aliveTasks(tasks: readonly Task[]): Task[] {
  return tasks.filter(isLive);
}

/**
 * 可显示的任务：未删除 **且** 未放弃。
 *
 * 🔴 **每一个显示路径都先过这一道**，所以它是单独一步而不是分支里的重复 ——
 * 这条纪律是 [ADR-0048](../../../docs/adr/0048-deletion-four-states-and-the-no-physical-erase-boundary.md)
 * 的 I5（「隐藏由层负责，不由调用点负责」）。放弃态落在这一步上的理由是同一个：
 * 让宿主各自 `filter(t => !t.abandonedAt)`，就会出现"列表不显示、日历还显示"
 * 那种**两端不同答案且都不报错**的形状（0048 §1 那四条实测缺陷的共同根因）。
 *
 * ⚠️ 它**不是** `aliveTasks` 的替代品：回收站、"已放弃"出口、统计与恢复都要问
 * "活着的（含放弃）"那一问，那一问的答案是 `aliveTasks`。
 */
export function visibleTasks(tasks: readonly Task[]): Task[] {
  return tasks.filter((task) => isLive(task) && !isAbandoned(task));
}

/** 是否已完成。「已完成」只有一个判据：`completedAt` 有值。 */
export function isCompleted(task: Task): boolean {
  return task.completedAt !== undefined;
}

/**
 * 任务的截止日（本地日期），没有截止时间时返回 `undefined`。
 *
 * ⚠️ 用 `toLocalDate`（按**设备本地时区**）而不是 UTC —— 用户的"今天"
 * 由他所在时区决定。跨端一致的前提是两端都调这一个函数。
 */
export function dueLocalDate(task: Pick<Task, 'dueDate' | 'dueDateLocal'>): LocalDate | undefined {
  return dueLocalDateOf(task);
}

/** Date-only schedule start, with the epoch projection as an old-data fallback. */
export function startLocalDate(task: { startDate?: number; startDateLocal?: LocalDate }): LocalDate | undefined {
  return startLocalDateOf(task);
}

/**
 * 按筛选取任务。
 *
 * ⚠️ **`completed` 与其它分支的语义差别是刻意的**：只有 `completed` 会返回
 * 已完成的任务，其余（含 `all`）都**只返回未完成的**。这与滴答清单一致：
 * 收集箱/今天/清单/标签看到的都是待办，已完成有它自己的位置。
 * 这条如果写反，症状是"任务勾完之后从清单里消失、用户以为丢了"。
 */
/**
 * 一维条件对**单条任务**的判定。纯函数、只读一个维度，完成态只由 `status` 表达
 * （所以 `date` / `project` / `tag` / `quadrant` 这几维的判定**不看**完成态）。
 */
function matchesCondition(
  task: Task,
  condition: FilterCondition,
  context: FilterContext,
): boolean {
  switch (condition.kind) {
    case 'status':
      return condition.status === 'completed' ? isCompleted(task) : !isCompleted(task);
    case 'date': {
      const due = dueLocalDate(task);
      const today = toLocalDate(context.now);
      switch (condition.range) {
        case 'today':
          return due === today;
        case 'tomorrow':
          return due === addDays(today, 1);
        case 'next7Days':
          return due !== undefined && due >= today && due <= addDays(today, NEXT_SEVEN_DAYS - 1);
        case 'overdue':
          return due !== undefined && due < today;
        case 'undated':
          return due === undefined;
      }
    }
    case 'project':
      return task.projectId === condition.projectId;
    case 'tag':
      return context.tags === undefined
        ? (task.tagIds?.includes(condition.tagId) ?? false)
        : taskHasTag(task, condition.tagId, context.tags);
    case 'quadrant':
      return classifyQuadrant(task, { now: context.now }) === condition.quadrant;
  }
}

// 复用现有智能清单槽位。未显式限制归属的 all 保持跨清单语义（搜索、时间线等）。
export const INBOX_FILTER = { kind: 'all', unassignedOnly: true } as const;
export const ALL_TASKS_FILTER = { kind: 'all' } as const;

export function isInboxFilter(filter: TaskFilter): boolean {
  return filter.kind === 'all' && filter.unassignedOnly === true;
}

export function isInboxTask(task: Pick<Task, 'projectId'>): boolean {
  return task.projectId === undefined;
}

export function filterTasks(
  tasks: readonly Task[],
  filter: TaskFilter,
  context: FilterContext,
): Task[] {
  const visible = visibleTasks(tasks);

  switch (filter.kind) {
    case 'all':
      return visible.filter((t) => !isCompleted(t) && (!filter.unassignedOnly || isInboxTask(t)));
    case 'completed':
      return visible.filter(isCompleted);
    case 'abandoned':
      return aliveTasks(tasks).filter(isAbandoned);
    case 'assignedToMe':
      return visible.filter((t) => {
        if (isCompleted(t)) return false;
        const assignee = t.assigneeUserId?.trim();
        if (assignee === undefined || assignee === '') return false;
        return context.currentUserId === undefined ? true : assignee === context.currentUserId;
      });
    case 'today': {
      const today = toLocalDate(context.now);
      return visible.filter(
        (t) => !isCompleted(t) && dueLocalDate(t) === today,
      );
    }
    case 'tomorrow': {
      /*
        🔴 **按本地日历日算，不用 `now + DAY_MS`。** 与 `next7Days` 同一条纪律：
        毫秒加法在夏令时那一天会跨到错误的日子（23/25 小时），而症状是
        "某个任务在「明天」里消失了"，一年只出现两次。
        `LocalDate` 是 `YYYY-MM-DD`，`addDays` 走的是日历运算，不是毫秒。
      */
      const tomorrow = addDays(toLocalDate(context.now), 1);
      return visible.filter((t) => !isCompleted(t) && dueLocalDate(t) === tomorrow);
    }
    case 'next7Days': {
      /**
       * 🔴 窗口按**本地日历日**算，不按毫秒滑窗。
       *
       * `now + 7 * DAY_MS` 这种写法在跨夏令时的周末会把窗口变成 6 天或 8 天
       * （那两天一天是 23/25 小时），症状是"某个任务在 7 天清单里消失了"，
       * 而且**一年只出现两个周末** —— 是最难归因的那类错。
       * `LocalDate` 是 `YYYY-MM-DD`，字典序即日期序，所以闭区间
       * `[今天, 今天+6]` 直接用字符串比（与 `groupTasksByDate` 里
       * "Map 键排序即日期序"同一条性质）。
       *
       * ⚠️ **不含逾期**：到得比今天早的那几条属于「逾期」，滴答的"未来 7 天"
       * 也不把它们混进来 —— 一个清单同时显示逾期和未来时，"最近 7 天"这个名字
       * 就在撒谎。⚠️ **不含无截止时间**的：它没有日期，不在任何日期窗口里。
       */
      const first = toLocalDate(context.now);
      const last = addDays(first, NEXT_SEVEN_DAYS - 1);
      return visible.filter((t) => {
        if (isCompleted(t)) return false;
        const due = dueLocalDate(t);
        return due !== undefined && due >= first && due <= last;
      });
    }
    case 'quadrant':
      return bucketByQuadrant(visible, { now: context.now })[filter.quadrant];
    case 'project':
      return visible.filter((t) => !isCompleted(t) && t.projectId === filter.projectId);
    case 'tag':
      /**
       * 🔴 **这一格是合并别名最致命的一处**（`docs/plans/package-b-2026-11.md` R8）。
       *
       * 合并只写一行标签（`Tag.mergedInto`），**不重写任务的 `tagIds`**。所以
       * "按 B 筛"必须走 `resolveTagIds` —— 否则只挂着被合并掉的 A 的任务
       * **一条都筛不出来**，而界面上它们明明带着 B 的标签。
       * 症状是"合并之后我的任务不见了"，而且不会报错。
       *
       * `context.tags` 缺席时退化成按 id 精确匹配：那是桌面/移动端**今天**的行为，
       * 已在计划文档里登记为缺口（不是这次的静默降级）。
       */
      if (context.tags === undefined) {
        return visible.filter(
          (t) => !isCompleted(t) && (t.tagIds?.includes(filter.tagId) ?? false),
        );
      }
      {
        const tags = context.tags;
        // 先做合并别名解析，再按父子展开（roll-up，ADR-0090）：
        // 按**父**标签筛要把它所有**子**标签的任务一并带出；按子筛只带自己。
        const rootId = resolveTagId(filter.tagId, tags) ?? filter.tagId;
        const accepted = new Set(expandTagIdsWithDescendants([rootId], Object.values(tags)));
        return visible.filter(
          (t) => !isCompleted(t) && resolveTagIds(t.tagIds, tags).some((id) => accepted.has(id)),
        );
      }
    case 'compound': {
      /**
       * 组合筛选：对**同一条可见任务**逐条求各维度谓词，再按 `and` / `or` 合并。
       *
       * - 空条件列表 ⇒ `[]`（"一个条件都没选"不是"全部"，否则清空条件反而显示所有任务）。
       * - 只看 `visible`（已滤墓碑/已放弃）；完成态由 `status` 这一维决定，
       *   没有 `status` 条件时已完成与未完成都算匹配 —— 这是"正交"的直接后果。
       */
      const { conditions } = filter;
      if (conditions.length === 0) return [];
      return visible.filter((t) =>
        filter.op === 'and'
          ? conditions.every((condition) => matchesCondition(t, condition, context))
          : conditions.some((condition) => matchesCondition(t, condition, context)),
      );
    }
  }
}

/**
 * 任务在移动端列表里的分节。
 *
 * 🔴 **为什么它也算产品语义**：四个分组名（逾期 / 今天 / 收集箱 / 已完成）
 * 与它们的**归属规则**是产品对用户说的话，不是某个屏幕的排版选择。
 * 移动端原先在屏幕组件里写了一遍 —— 于是网页想加同样的分组时，
 * 只能再写一遍，而"未来到期的任务归哪一组"这种细节必然对不上。
 *
 * `overdue` / `dueToday` / `inbox` 三组都**不含已完成**；已完成单独一组。
 * 分组内**不排序**（顺序由调用方按规范顺序决定，见文件头）。
 */
export interface TaskSections {
  readonly overdue: Task[];
  readonly dueToday: Task[];
  readonly inbox: Task[];
  readonly completed: Task[];
}

export function sectionTasks(
  tasks: readonly Task[],
  context: FilterContext,
): TaskSections {
  const today = toLocalDate(context.now);
  const sections: TaskSections = { overdue: [], dueToday: [], inbox: [], completed: [] };

  for (const task of visibleTasks(tasks)) {
    if (isCompleted(task)) {
      sections.completed.push(task);
      continue;
    }
    const dueDate = dueLocalDate(task);
    if (dueDate === undefined) {
      sections.inbox.push(task);
      continue;
    }
    if (dueDate < today) {
      sections.overdue.push(task);
    } else if (dueDate === today) {
      sections.dueToday.push(task);
    } else {
      // 未来到期的任务归入收集箱 —— 完整的"未来"分组留给日历。
      sections.inbox.push(task);
    }
  }

  return sections;
}

/** 待办总数：三组待办之和。**分节与计数共用同一个定义**，不许各自算一遍。 */
export function pendingCount(sections: TaskSections): number {
  return sections.overdue.length + sections.dueToday.length + sections.inbox.length;
}

/**
 * 任务按截止日期的**逐日分组**（web 任务页的分组头，滴答同款）。
 *
 * ## 为什么在领域层（而不在 web）
 *
 * "逾期是一组、未来每一天各是一组、没截止时间的垫底" —— 这是产品对
 * "任务怎么归类"说的话，与上面的 `sectionTasks` 同一层（见那个函数的注释）：
 * 写在壳里，下一端就要抄第二遍，而"逾期"的日界必然对不上。
 *
 * ## 与 `sectionTasks` 的分工
 *
 * `sectionTasks` 是**移动端主任务页**的四分节（逾期/今天/收集箱/已完成）——
 * 它把"未来"整体归进收集箱。本函数是 web 任务页的**逐日**分组：
 * 未来每一天都是自己的组（组头写「9月30日, 周三」），因为 web 的列表
 * 通常跨着好几周，"未来"一整坨放一组就失去了日期结构。
 * 两者的**日界定义完全相同**（都用 `startOfDay` 比本地日历日），只是粒度不同。
 *
 * ## 契约
 *
 * - 组序固定：**逾期 → 日期升序 → 无截止时间**。组内**保持输入顺序**
 *  （顺序规范在 `app-host` 的 `listTasks`，见文件头"不排序"）。
 * - 已完成的任务**不参与分组**（直接跳过）：调用方要展示已完成时走
 *   `filterTasks({kind:'completed'})` 平铺渲染（滴答的"已完成"也是平铺）。
 *   这个前提由调用方保证 —— 与 `sectionTasks` 把已完成单列一组不同，
 *   这里没有"已完成"组可兜底，混进来会被静默丢掉，所以写成跳过并在测试里钉住。
 * - `now` 显式传入（`FilterContext`），不在函数里读时钟。
 *
 * 🔴 **判别联合，不是 `{ kind, date? }` 那种宽形状**（与上面 `TaskFilter`
 * 同一条理由）：宽形状让消费方拿到的 `date` 永远是 `LocalDate | undefined`，
 * 每个"逾期组没有日期"的使用点都要再防一次 `undefined` —— 而那种防
 * 写着写着就变成 `!` 强断言，拼错 kind 也不报错。
 */
export type TaskDateGroup =
  | { readonly kind: 'overdue'; readonly date: undefined; readonly tasks: Task[] }
  | { readonly kind: 'date'; readonly date: LocalDate; readonly tasks: Task[] }
  | { readonly kind: 'undated'; readonly date: undefined; readonly tasks: Task[] };

export function groupTasksByDate(
  tasks: readonly Task[],
  context: FilterContext,
): TaskDateGroup[] {
  const today = toLocalDate(context.now);
  const overdue: Task[] = [];
  const undated: Task[] = [];
  const byDate = new Map<LocalDate, Task[]>();

  for (const task of visibleTasks(tasks)) {
    if (isCompleted(task)) continue;
    const dueDate = dueLocalDate(task);
    if (dueDate === undefined) {
      undated.push(task);
      continue;
    }
    // 🔴 逾期判据在**入桶前**用时刻比（与 `sectionTasks` 同一条：`startOfDay`
    //    后早于今天零点 = 逾期）。先按日期分桶再挑逾期，就要把 LocalDate 键
    //    与毫秒比较混在两处做 —— 那种写法出现过"逾期组排在今天之后"的形状。
    if (dueDate < today) {
      overdue.push(task);
      continue;
    }
    const due = dueDate;
    const bucket = byDate.get(due);
    if (bucket === undefined) {
      byDate.set(due, [task]);
    } else {
      bucket.push(task);
    }
  }

  const groups: TaskDateGroup[] = [];
  if (overdue.length > 0) {
    groups.push({ kind: 'overdue', date: undefined, tasks: overdue });
  }
  // `Map` 迭代是插入序；日期组必须**日期升序** —— 手输"先建后到期"的任务时
  // 插入序会把 10 月的组排在 9 月前面。`LocalDate` 是 `YYYY-MM-DD`，
  // 字典序即日期序。
  for (const date of [...byDate.keys()].sort()) {
    const bucket = byDate.get(date);
    if (bucket !== undefined) {
      groups.push({ kind: 'date', date, tasks: bucket });
    }
  }
  if (undated.length > 0) {
    groups.push({ kind: 'undated', date: undefined, tasks: undated });
  }
  return groups;
}

/**
 * 日历侧栏的**多选范围** —— "哪些任务出现在这一页上"。
 *
 * ## 为什么在领域层
 *
 * 它回答的是与 `filterTasks` 同一个问题（哪些任务属于当前视图），只是形状不同：
 * 侧栏那一列是**复选框**（可同时勾几条清单 / 几个标签），而 `TaskFilter` 是
 * 单选判别联合。判断本身（"这条任务算不算在范围内"）是产品语义，写在壳里
 * 下一端就要抄第二遍（AGENTS §3.5）。
 *
 * ## 三条不显然的裁决
 *
 * 1. **空选择 = 全部**（界面上那一行「所有」就是这个意思）。
 *    反过来做（空 = 什么都不显示）会让"刚进日历页"是一片空白。
 * 2. 🔴 **不判完成态** —— 与 `filterTasks` 的每个分支都不同。
 *    日历要显示某一天**已完成**的任务，而"在日历上勾掉它"是这一页最常用的动作；
 *    这里若顺手 `!isCompleted`，症状是**任务一勾完就从格子里消失**。
 * 3. 清单与标签之间是**并集**（勾了清单 A 又勾了标签 x，看到的是两者的和）。
 *    交集在"我筛的是范围"这个心智下几乎不可能被想要，而且会让"勾第二个"
 *    经常把结果清成 0 条 —— 看起来像 bug。
 *
 * 父清单**只匹配自己的任务**（与 `filterTasks({kind:'project'})` 和侧栏计数同一条
 * 等值判据；领域层本来也只支持一层嵌套，"含子清单的任务"是另一件事，没做）。
 */
export interface TaskScope {
  readonly projectIds: readonly string[];
  readonly tagIds: readonly string[];
}

/** 空范围 = 全部。宿主用它做初始值，也用它判断「所有」那一行该不该打勾。 */
export const FULL_SCOPE: TaskScope = { projectIds: [], tagIds: [] };

export function isScopeEmpty(scope: TaskScope): boolean {
  return scope.projectIds.length === 0 && scope.tagIds.length === 0;
}

/**
 * 落在范围内的任务（**含已完成**，见上面第 2 条）。
 *
 * 仍然先过 `visibleTasks` 那一道：墓碑不该在任何视图里出现，已放弃的也不该。
 *
 * 🔴 `tags` 传入时标签那一支走 `resolveTagIds`（合并别名），否则按 id 精确匹配。
 * 理由与 `filterTasks` 的 `case 'tag'` 完全一样 —— 日历的"按标签限定范围"
 * 漏了别名，表现就是"合并之后日历里少了任务"。
 */
export function scopeTasks(
  tasks: readonly Task[],
  scope: TaskScope,
  tags?: Readonly<Record<string, Tag>>,
): Task[] {
  const visible = visibleTasks(tasks);
  if (isScopeEmpty(scope)) return visible;
  const projects = new Set(scope.projectIds);
  const wanted = new Set<string>();
  if (tags === undefined) {
    for (const id of scope.tagIds) wanted.add(id);
  } else {
    // 父子汇总（ADR-0090）：范围里写父标签时，把其子标签下的任务也带进来。
    for (const id of scope.tagIds) {
      const rootId = resolveTagId(id, tags) ?? id;
      for (const expanded of expandTagIdsWithDescendants([rootId], Object.values(tags))) {
        wanted.add(expanded);
      }
    }
  }
  return visible.filter(
    (task) =>
      (task.projectId !== undefined && projects.has(task.projectId)) ||
      (tags === undefined
        ? (task.tagIds ?? []).some((id) => wanted.has(id))
        : resolveTagIds(task.tagIds, tags).some((id) => wanted.has(id))),
  );
}

/** 仅单日清单指定默认日期。多日范围不替用户选日，显式输入由捕获计划优先处理。 */
export function captureDateForFilter(filter: TaskFilter, now: number): LocalDate | undefined {
  if (filter.kind === 'today') return toLocalDate(now);
  if (filter.kind === 'tomorrow') return addDays(toLocalDate(now), 1);
  return undefined;
}

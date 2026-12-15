/**
 * 任务筛选与分节语义
 * ====================
 *
 * 🔴 这个文件钉的是**一处 M1 违规的修复**：这些判据原先写在
 * `apps/web/src/features/tasks/store.ts`（一个壳）里，移动端因此又写了一遍
 * 分组逻辑。现在它们住在 `packages/domain`，四端共用一份。
 *
 * 最值得钉住的两条：
 *
 *   1. **`completed` 与其它分支的语义差别**：只有它会返回已完成的任务，
 *      其余（含 `all`）都只返回未完成的。写反的症状是"任务勾完之后
 *      从清单里消失、用户以为丢了"。
 *   2. **"今天"用本地时区**，不是 UTC。跨端一致的前提是两端都调同一个函数 ——
 *      这条如果各写一遍，表现是"同一个任务在网页的今天里、在手机的逾期里"。
 */

import { describe, expect, it } from 'vitest';

import { Priority, Quadrant, type Task } from '../src/entities.js';
import type { LocalDate } from '../src/date.js';
import { parseLocalDate } from '../src/date.js';
import {
  ALL_TASKS_FILTER,
  INBOX_FILTER,
  captureDateForFilter,
  filterTasks,
  FULL_SCOPE,
  groupTasksByDate,
  isCompleted,
  isScopeEmpty,
  pendingCount,
  scopeTasks,
  sectionTasks,
  type TaskFilter,
} from '../src/task-filter.js';
import { toLocalDate } from '../src/date.js';

/** 本地时间构造，避免测试自身引入时区漂移。 */
const LOCAL_NOON = new Date(2026, 8, 28, 12, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

function task(over: Partial<Task> & { id: string }): Task {
  return { title: over.id, createdAt: 0, updatedAt: 0, ...over } as Task;
}

const ctx = { now: LOCAL_NOON };

describe('filterTasks', () => {
  it('🔴 `all` 只给未完成的 —— 勾完就从清单里消失是最坏的那种"丢数据感"', () => {
    const tasks = [
      task({ id: 'a' }),
      task({ id: 'b', completedAt: LOCAL_NOON }),
    ];
    expect(filterTasks(tasks, { kind: 'all' }, ctx).map((t) => t.id)).toEqual(['a']);
  });

  it('🔴 `completed` 只给已完成的（它是唯一会返回已完成的分支）', () => {
    const tasks = [
      task({ id: 'a' }),
      task({ id: 'b', completedAt: LOCAL_NOON }),
    ];
    expect(filterTasks(tasks, { kind: 'completed' }, ctx).map((t) => t.id)).toEqual(['b']);
  });

  it('软删除的任务在任何筛选里都不出现', () => {
    const tasks = [task({ id: 'a', deletedAt: LOCAL_NOON })];
    for (const f of [
      { kind: 'all' },
      { kind: 'completed' },
      { kind: 'today' },
      { kind: 'project', projectId: 'p1' },
      { kind: 'tag', tagId: 't1' },
    ] as TaskFilter[]) {
      expect(filterTasks(tasks, f, ctx), `筛选 ${f.kind}`).toEqual([]);
    }
  });

  it('🔴 `today` 用**本地**日界：今天中午与今天清晨算同一天', () => {
    const dawn = new Date(2026, 8, 28, 0, 30, 0).getTime();
    const tasks = [task({ id: 'a', dueDate: dawn })];
    expect(filterTasks(tasks, { kind: 'today' }, ctx).map((t) => t.id)).toEqual(['a']);
  });

  it('🔴 昨天与明天都**不**算今天（差一天是这条最容易错的地方）', () => {
    const tasks = [
      task({ id: 'yesterday', dueDate: LOCAL_NOON - DAY }),
      task({ id: 'tomorrow', dueDate: LOCAL_NOON + DAY }),
    ];
    expect(filterTasks(tasks, { kind: 'today' }, ctx)).toEqual([]);
  });

  it('`today` 不含已完成的（今天做完的不该继续占着今天）', () => {
    const tasks = [task({ id: 'a', dueDate: LOCAL_NOON, completedAt: LOCAL_NOON })];
    expect(filterTasks(tasks, { kind: 'today' }, ctx)).toEqual([]);
  });

  it('`project` 与 `tag` 都只看未完成的，且按 id 精确匹配', () => {
    const tasks = [
      task({ id: 'a', projectId: 'p1', tagIds: ['t1'] }),
      task({ id: 'b', projectId: 'p2', tagIds: ['t1'] }),
      task({ id: 'c', projectId: 'p1', tagIds: ['t2'] }),
      task({ id: 'done', projectId: 'p1', tagIds: ['t1'], completedAt: LOCAL_NOON }),
    ];
    expect(filterTasks(tasks, { kind: 'project', projectId: 'p1' }, ctx).map((t) => t.id)).toEqual(['a', 'c']);
    expect(filterTasks(tasks, { kind: 'tag', tagId: 't1' }, ctx).map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('没有 tagIds 的任务不会因为 `tag` 筛选崩溃（老数据没有这个字段）', () => {
    const tasks = [task({ id: 'a' })];
    expect(filterTasks(tasks, { kind: 'tag', tagId: 't1' }, ctx)).toEqual([]);
  });

  it('`quadrant` 走的是派生的四象限（ADR-0015）', () => {
    const tasks = [
      task({ id: 'q1', important: true, dueDate: LOCAL_NOON, priority: Priority.High }),
      task({ id: 'q4' }),
    ];
    const q1 = filterTasks(tasks, { kind: 'quadrant', quadrant: Quadrant.UrgentImportant }, ctx);
    expect(q1.map((t) => t.id)).toContain('q1');
    expect(q1.map((t) => t.id)).not.toContain('q4');
  });

  /**
   * 「最近 7 天」这条智能清单。
   *
   * 🔴 这里最值钱的不是"7 条里选 6 条"，是**边界按日历日而不是按经过的毫秒**。
   * 下面那条边界用例是双向钉的：`now = 28 日 23:00` 时，
   * 「10-05 00:01」距离 now 只有 6 天零 1 小时 —— **按 `now + 7×24h` 滑窗会把它
   * 错收进来**（它已经是第 8 天）；而「10-04 23:00」是第 7 天，必须在。
   * 写成 `now + 7 * DAY_MS` 的实现在跨夏令时的周末还会把窗口变成 6 天或 8 天，
   * 症状一年只出现两个周末 —— 那是最难归因的一类错。
   */
  describe('`next7Days`（最近 7 天）', () => {
    /**
     * 本地日期 → 当天某时刻的 epoch ms。
     *
     * ⚠️ 走领域自己的 `parseLocalDate`（本地零点）再加小时数，**不在测试里
     * 重新拼一遍 `new Date(y, m-1, d)`** —— 测试侧另写一份日期换算是这个仓库
     * 反复踩过的漂移源（判据与被测代码各自理解"本地"）。
     */
    const at = (date: LocalDate, hour = 12): number =>
      parseLocalDate(date).getTime() + hour * 60 * 60 * 1000;

    it('今天到第 7 天都在；第 8 天不在', () => {
      // now = 2026-09-28（周一）⇒ 窗口 09-28 … 10-04。
      const tasks = [
        task({ id: 'd1', dueDate: at('2026-09-28') }),
        task({ id: 'd7', dueDate: at('2026-10-04') }),
        task({ id: 'd8', dueDate: at('2026-10-05') }),
      ];
      expect(filterTasks(tasks, { kind: 'next7Days' }, ctx).map((t) => t.id)).toEqual(['d1', 'd7']);
    });

    it('🔴 边界是**日**：第 7 天深夜仍在、第 8 天凌晨不在', () => {
      // now = 28 日 23:00。「10-05 00:01」距离 now 只有 6 天零 1 小时，
      // 按 `now + 7×DAY_MS` 滑窗会把它错收进来 —— 它已经是第 8 天。
      const lateNow = { now: at('2026-09-28', 23) };
      const early = at('2026-10-05', 0);
      const tasks = [
        task({ id: 'last-day-late', dueDate: at('2026-10-04', 23) }),
        task({ id: 'next-day-early', dueDate: early }),
      ];
      expect(early - lateNow.now).toBeLessThan(7 * DAY);
      expect(filterTasks(tasks, { kind: 'next7Days' }, lateNow).map((t) => t.id)).toEqual([
        'last-day-late',
      ]);
    });

    it('🔴 跨月/跨年正确滚动（窗口不是"本月内"）', () => {
      const newYear = { now: at('2026-12-30') };
      const tasks = [
        task({ id: 'dec-30', dueDate: at('2026-12-30') }),
        task({ id: 'jan-05', dueDate: at('2027-01-05') }),
        task({ id: 'jan-06', dueDate: at('2027-01-06') }),
      ];
      expect(filterTasks(tasks, { kind: 'next7Days' }, newYear).map((t) => t.id)).toEqual([
        'dec-30',
        'jan-05',
      ]);
    });

    it('逾期不在这一列（它们属于「逾期」，混进来这个名字就撒谎）', () => {
      const tasks = [task({ id: 'over', dueDate: at('2026-09-27') })];
      expect(filterTasks(tasks, { kind: 'next7Days' }, ctx)).toEqual([]);
    });

    it('无截止时间的任务不在（它没有日期，不属于任何日期窗口）', () => {
      const tasks = [task({ id: 'undated' })];
      expect(filterTasks(tasks, { kind: 'next7Days' }, ctx)).toEqual([]);
    });

    it('已完成不在 —— 与其余未完成分支同一条规矩', () => {
      const tasks = [task({ id: 'a', dueDate: LOCAL_NOON, completedAt: LOCAL_NOON })];
      expect(filterTasks(tasks, { kind: 'next7Days' }, ctx)).toEqual([]);
    });

    it('墓碑不在（每一道筛选都先过 aliveTasks）', () => {
      const tasks = [task({ id: 'a', dueDate: LOCAL_NOON, deletedAt: LOCAL_NOON })];
      expect(filterTasks(tasks, { kind: 'next7Days' }, ctx)).toEqual([]);
    });
  });
});

describe('sectionTasks', () => {
  it('四组的归属规则：逾期 / 今天 / 收集箱 / 已完成', () => {
    const s = sectionTasks(
      [
        task({ id: 'over', dueDate: LOCAL_NOON - DAY }),
        task({ id: 'today', dueDate: LOCAL_NOON }),
        task({ id: 'future', dueDate: LOCAL_NOON + 3 * DAY }),
        task({ id: 'none' }),
        task({ id: 'done', completedAt: LOCAL_NOON }),
      ],
      ctx,
    );
    expect(s.overdue.map((t) => t.id)).toEqual(['over']);
    expect(s.dueToday.map((t) => t.id)).toEqual(['today']);
    // 未来到期的归收集箱（完整的"未来"分组留给日历）
    expect(s.inbox.map((t) => t.id).sort()).toEqual(['future', 'none']);
    expect(s.completed.map((t) => t.id)).toEqual(['done']);
  });

  it('🔴 已完成的**不**进前三组 —— 否则"已完成"会同时出现在两处', () => {
    const s = sectionTasks([task({ id: 'done', dueDate: LOCAL_NOON, completedAt: LOCAL_NOON })], ctx);
    expect(s.dueToday).toEqual([]);
    expect(s.completed.map((t) => t.id)).toEqual(['done']);
  });

  it('软删除的不进任何一组', () => {
    const s = sectionTasks([task({ id: 'x', deletedAt: LOCAL_NOON })], ctx);
    expect([...s.overdue, ...s.dueToday, ...s.inbox, ...s.completed]).toEqual([]);
  });

  it('🔴 待办数 = 三组之和（分节与计数共用同一个定义）', () => {
    const s = sectionTasks(
      [
        task({ id: 'over', dueDate: LOCAL_NOON - DAY }),
        task({ id: 'today', dueDate: LOCAL_NOON }),
        task({ id: 'none' }),
        task({ id: 'done', completedAt: LOCAL_NOON }),
      ],
      ctx,
    );
    expect(pendingCount(s)).toBe(3);
  });

  it('不排序：顺序与传入顺序一致（规范顺序由 app-host 定，这里不插手）', () => {
    const s = sectionTasks(
      [task({ id: 'b' }), task({ id: 'a' })],
      ctx,
    );
    expect(s.inbox.map((t) => t.id)).toEqual(['b', 'a']);
  });
});

describe('isCompleted', () => {
  it('只有一个判据：completedAt 有值', () => {
    expect(isCompleted(task({ id: 'a' }))).toBe(false);
    expect(isCompleted(task({ id: 'a', completedAt: LOCAL_NOON }))).toBe(true);
    // 0 也是有效的完成时间戳，不能被当作"没有"
    expect(isCompleted(task({ id: 'a', completedAt: 0 }))).toBe(true);
  });
});

describe('groupTasksByDate', () => {
  it('🔴 组序固定：逾期 → 日期升序 → 无截止时间', () => {
    // 🔴 刻意**乱序**传入（后建的日期更近、无日期的夹在中间）：
    //    组序是本函数的输出契约，不能跟着输入的运气走。
    const groups = groupTasksByDate(
      [
        task({ id: 'far', dueDate: LOCAL_NOON + 3 * DAY }),
        task({ id: 'none' }),
        task({ id: 'tomorrow', dueDate: LOCAL_NOON + DAY }),
        task({ id: 'over2', dueDate: LOCAL_NOON - 2 * DAY }),
        task({ id: 'today', dueDate: LOCAL_NOON }),
        task({ id: 'over1', dueDate: LOCAL_NOON - DAY }),
      ],
      ctx,
    );
    expect(groups.map((g) => g.kind)).toEqual(['overdue', 'date', 'date', 'date', 'undated']);
    expect(groups[0]?.tasks.map((t) => t.id)).toEqual(['over2', 'over1']);
    expect(groups[1]?.date).toBe(toLocalDate(LOCAL_NOON));
    expect(groups[2]?.date).toBe(toLocalDate(LOCAL_NOON + DAY));
    expect(groups[3]?.date).toBe(toLocalDate(LOCAL_NOON + 3 * DAY));
    expect(groups[4]?.tasks.map((t) => t.id)).toEqual(['none']);
  });

  it('🔴 逾期的日界与 `sectionTasks` 完全一致：今天 00:30 不算逾期', () => {
    const dawn = new Date(2026, 8, 28, 0, 30, 0).getTime();
    const groups = groupTasksByDate([task({ id: 'a', dueDate: dawn })], ctx);
    // 只有一组，且不是 overdue —— "今天清晨"归今天，不是逾期。
    expect(groups).toHaveLength(1);
    expect(groups[0]?.kind).toBe('date');
  });

  it('组内保持传入顺序（顺序规范在 app-host，这里不插手）', () => {
    const groups = groupTasksByDate(
      [task({ id: 'b', dueDate: LOCAL_NOON }), task({ id: 'a', dueDate: LOCAL_NOON })],
      ctx,
    );
    expect(groups[0]?.tasks.map((t) => t.id)).toEqual(['b', 'a']);
  });

  it('已完成的跳过（调用方要展示已完成走 `completed` 筛选平铺）', () => {
    const groups = groupTasksByDate(
      [task({ id: 'done', dueDate: LOCAL_NOON, completedAt: LOCAL_NOON }), task({ id: 'a' })],
      ctx,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.kind).toBe('undated');
  });

  it('软删除的不进任何组', () => {
    expect(groupTasksByDate([task({ id: 'x', deletedAt: LOCAL_NOON })], ctx)).toEqual([]);
  });

  it('全部无逾期、无未来时只剩无截止组；空输入给空数组', () => {
    expect(groupTasksByDate([task({ id: 'a' })], ctx).map((g) => g.kind)).toEqual(['undated']);
    expect(groupTasksByDate([], ctx)).toEqual([]);
  });
});

/**
 * 日历侧栏的多选范围（`scopeTasks`）。
 *
 * 三条判据各自对应一个**反转了不会报错**的裁决，所以逐条钉：
 * 空 = 全部（不是空集）、含已完成（与 `filterTasks` 每条分支都相反）、
 * 清单与标签取并集（取交集会让"勾第二个"经常把结果清成 0 条）。
 */
describe('scopeTasks（日历侧栏多选）', () => {
  const tasks = [
    task({ id: 'p1', projectId: 'pa' }),
    task({ id: 'p1-done', projectId: 'pa', completedAt: LOCAL_NOON }),
    task({ id: 'p2', projectId: 'pb' }),
    task({ id: 'child', projectId: 'pa-child' }),
    task({ id: 'tagged', tagIds: ['ta'] }),
    task({ id: 'both', projectId: 'pb', tagIds: ['tb'] }),
    task({ id: 'inbox' }),
    task({ id: 'dead', projectId: 'pa', deletedAt: LOCAL_NOON }),
  ];
  const ids = (projectIds: string[], tagIds: string[]) =>
    scopeTasks(tasks, { projectIds, tagIds }).map((t) => t.id);

  it('空选择 = 全部（「所有」那一行的语义），墓碑仍然不进', () => {
    expect(isScopeEmpty(FULL_SCOPE)).toBe(true);
    expect(ids([], [])).toEqual(['p1', 'p1-done', 'p2', 'child', 'tagged', 'both', 'inbox']);
    expect(ids([], [])).not.toContain('dead');
  });

  it('🔴 已完成**不**被丢掉 —— 一勾完就从日历格子里消失是不可接受的', () => {
    expect(ids(['pa'], [])).toEqual(['p1', 'p1-done']);
  });

  it('清单与标签是**并集**，不是交集', () => {
    expect(ids(['pb'], ['ta'])).toEqual(['p2', 'tagged', 'both']);
  });

  it('父清单只匹配自己的任务（子清单要单独勾）；非空选择 `isScopeEmpty` 为 false', () => {
    expect(ids(['pa'], [])).not.toContain('child');
    expect(isScopeEmpty({ projectIds: ['pa'], tagIds: [] })).toBe(false);
    expect(isScopeEmpty({ projectIds: [], tagIds: ['ta'] })).toBe(false);
  });
});

describe('R10「明天」：它是独立的一档，不与今天/最近 7 天互相吃掉', () => {
  /*
    🔴 这一组钉的是**三档互不吃掉**。缺任何一条，"明天"就可能悄悄变成
    「今天」的别名（用户点明天看到今天的任务），或者被「最近 7 天」重复计入
    （同一个任务在两个清单里各出现一次）。
    日期用本地日历日构造（`LocalDate` 是 `YYYY-MM-DD`），不碰毫秒。
  */
  const now = new Date(2026, 10, 7, 10, 0, 0).getTime(); // 2026-11-07 10:00 本地
  const at = (date: string, hour = 9): number => {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y!, m! - 1, d!, hour, 0, 0).getTime();
  };
  const tasks = [
    task({ id: 'yesterday', dueDate: at('2026-11-06') }),
    task({ id: 'today', dueDate: at('2026-11-07') }),
    task({ id: 'tomorrow', dueDate: at('2026-11-08') }),
    task({ id: 'dayAfter', dueDate: at('2026-11-09') }),
    task({ id: 'noDue' }),
  ];
  const ids = (filter: TaskFilter): string[] =>
    filterTasks(tasks, filter, { now }).map((t) => t.id).sort();

  it('「明天」只含明天那一天（昨天、今天、后天、无截止都不在）', () => {
    expect(ids({ kind: 'tomorrow' })).toEqual(['tomorrow']);
  });

  it('「今天」不含明天（两档不许互相吃掉）', () => {
    expect(ids({ kind: 'today' })).toEqual(['today']);
  });

  it('「最近 7 天」含明天，但那不是同一档：它同时含后几天', () => {
    expect(ids({ kind: 'next7Days' })).toEqual(['dayAfter', 'today', 'tomorrow']);
  });

  it('跨夏令时的那一天也按日历日算（毫秒加法会在这里错一天）', () => {
    // 2026-03-08 是美东夏令时切换日；本地时区不同则跳过这条的强断言，只要求"明天 = 次日日历日"
    const dstNow = new Date(2026, 2, 7, 10, 0, 0).getTime();
    const dstTasks = [task({ id: 'd8', dueDate: at('2026-03-08') })];
    expect(filterTasks(dstTasks, { kind: 'tomorrow' }, { now: dstNow }).map((t) => t.id)).toEqual(['d8']);
  });
});

/**
 * 组合筛选（滴答式「过滤器 / 高级筛选」）。
 *
 * 🔴 最该钉住的一条：条件必须是**正交维度**，不能把两个自带完成态口径的
 * 简单视图硬求交 —— 否则「已完成 + 清单=工作」恒为空，而界面上看起来一切正常。
 */
describe('compound 组合筛选', () => {
  const tasks = [
    task({ id: 'work-today-open', projectId: 'p1', dueDate: LOCAL_NOON }),
    task({ id: 'work-today-done', projectId: 'p1', dueDate: LOCAL_NOON, completedAt: LOCAL_NOON }),
    task({ id: 'home-today-open', projectId: 'p2', dueDate: LOCAL_NOON }),
    task({ id: 'work-tomorrow-open', projectId: 'p1', dueDate: LOCAL_NOON + DAY }),
    task({ id: 'work-undated-open', projectId: 'p1' }),
  ];
  const ids = (filter: TaskFilter): string[] =>
    filterTasks(tasks, filter, ctx).map((t) => t.id).sort();

  it('and：状态=未完成 且 清单=p1（两个维度正交，各自只看自己那一维）', () => {
    expect(
      ids({
        kind: 'compound',
        op: 'and',
        conditions: [
          { kind: 'status', status: 'open' },
          { kind: 'project', projectId: 'p1' },
        ],
      }),
    ).toEqual(['work-today-open', 'work-tomorrow-open', 'work-undated-open']);
  });

  it('🔴 and：已完成 + 清单=p1 能筛出那条已完成的（硬求交会把这里筛成空）', () => {
    expect(
      ids({
        kind: 'compound',
        op: 'and',
        conditions: [
          { kind: 'status', status: 'completed' },
          { kind: 'project', projectId: 'p1' },
        ],
      }),
    ).toEqual(['work-today-done']);
  });

  it('or：清单=p1 或 日期=今天 ⇒ 并集', () => {
    expect(
      ids({
        kind: 'compound',
        op: 'or',
        conditions: [
          { kind: 'project', projectId: 'p1' },
          { kind: 'date', range: 'today' },
        ],
      }),
    ).toEqual(['home-today-open', 'work-today-done', 'work-today-open', 'work-tomorrow-open', 'work-undated-open']);
  });

  it('日期这一维只看截止日（完成态由 status 条件决定，不由日期条件偷偷决定）', () => {
    // 没有 status 条件 ⇒ 已完成那条也算"今天到期"。
    expect(
      ids({ kind: 'compound', op: 'and', conditions: [{ kind: 'date', range: 'today' }] }),
    ).toEqual(['home-today-open', 'work-today-done', 'work-today-open']);
  });

  it('空条件 ⇒ 什么都不匹配（不是"全部"，否则清空条件反而显示所有任务）', () => {
    expect(filterTasks(tasks, { kind: 'compound', op: 'and', conditions: [] }, ctx)).toEqual([]);
  });

  it('标签这一维按 tagIds 命中', () => {
    const tagged = [task({ id: 'tagged', tagIds: ['t1'] }), task({ id: 'other' })];
    expect(
      filterTasks(tagged, { kind: 'compound', op: 'and', conditions: [{ kind: 'tag', tagId: 't1' }] }, ctx).map(
        (t) => t.id,
      ),
    ).toEqual(['tagged']);
  });
});

describe('智能清单新增分支：assignedToMe / abandoned', () => {
  it('assignedToMe：只返回未完成、未放弃且已指派的任务，支持按 currentUserId 精确过滤', () => {
    const list = [
      task({ id: 'mine', assigneeUserId: 'u-1' }),
      task({ id: 'theirs', assigneeUserId: 'u-2' }),
      task({ id: 'done-mine', assigneeUserId: 'u-1', completedAt: LOCAL_NOON }),
      task({ id: 'dropped-mine', assigneeUserId: 'u-1', abandonedAt: LOCAL_NOON }),
      task({ id: 'unassigned' }),
    ];
    expect(filterTasks(list, { kind: 'assignedToMe' }, ctx).map((t) => t.id)).toEqual(['mine', 'theirs']);
    expect(
      filterTasks(list, { kind: 'assignedToMe' }, { ...ctx, currentUserId: 'u-1' }).map((t) => t.id),
    ).toEqual(['mine']);
  });

  it('abandoned：专门承接已放弃但未软删的任务（第五态出口）', () => {
    const list = [
      task({ id: 'open' }),
      task({ id: 'dropped', abandonedAt: LOCAL_NOON }),
      task({ id: 'dropped-and-trashed', abandonedAt: LOCAL_NOON, deletedAt: LOCAL_NOON }),
    ];
    expect(filterTasks(list, { kind: 'abandoned' }, ctx).map((t) => t.id)).toEqual(['dropped']);
  });
});

it('单日清单按本地日历跨年，时间范围不猜测具体日期', () => {
  const now = new Date(2026, 11, 31, 23, 50).getTime();
  expect(captureDateForFilter({ kind: 'today' }, now)).toBe('2026-12-31');
  expect(captureDateForFilter({ kind: 'tomorrow' }, now)).toBe('2027-01-01');
  expect(captureDateForFilter({ kind: 'next7Days' }, now)).toBeUndefined();
  expect(captureDateForFilter({ kind: 'all' }, now)).toBeUndefined();
});

it('收集箱只含未归类待办，移动归属不会改变全部任务或重复计数', () => {
  const tasks = [
    task({ id: 'free' }), task({ id: 'assigned', projectId: 'p' }),
    task({ id: 'done', completedAt: LOCAL_NOON }), task({ id: 'trash', deletedAt: LOCAL_NOON }),
    task({ id: 'abandoned', abandonedAt: LOCAL_NOON }),
  ];
  const ids = (filter: TaskFilter) => filterTasks(tasks, filter, ctx).map(t => t.id);
  expect(ids(INBOX_FILTER)).toEqual(['free']);
  expect(ids(ALL_TASKS_FILTER)).toEqual(['free', 'assigned']);
  tasks[0] = task({ id: 'free', projectId: 'p' });
  expect(ids(INBOX_FILTER)).toEqual([]);
  expect(ids({ kind: 'all' })).toEqual(['free', 'assigned']);
});

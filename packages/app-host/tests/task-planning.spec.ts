import { describe, expect, it } from 'vitest';
import { emptyState } from '@heyta/op-log';
import { Priority, type CalendarEvent, type Task } from '@heyta/domain';
import { canApplySlot, createTaskPlanner, noteWithoutDependency, scheduleMatches, snapshotSchedule } from '../src/task-planning.js';
import { renderDurationLine } from '../src/duration-note.js';

const at = (hour: number, minutes = 0, day = 16) => new Date(2026, 11, day, hour, minutes).getTime();
const now = at(8);
const base = (id: string) => ({ id, createdAt: 1, updatedAt: 1 });
const task = (id: string, extra: Partial<Task> = {}): Task => ({ ...base(id), title: id, ...extra });
function setup(...tasks: Task[]) {
  const state = emptyState();
  for (const item of tasks) state.tasks[item.id] = item;
  function event(id: string, extra: Partial<CalendarEvent>) {
    state.calendarEvents[id] = { ...base(id), ...extra };
  }
  return { state, event, plan: (time = now) => createTaskPlanner(state, time, 'me') };
}

describe('空档与截止', () => {
  it('合并跨日、相交的忙碌时段，首尾相接可以安排，会议不重复占位', () => {
    const a = task('整理', { note: renderDurationLine(45), dueDate: at(11, 15) });
    const { plan, event } = setup(a, task('已经排好', { startDate: at(10), durationMinutes: 30 }));
    event('跨夜', { start: at(20, 0, 15), end: at(9, 15) });
    event('会议', { start: at(9), end: at(10) });
    event('重叠', { start: at(9, 30), end: at(10, 20) });
    for (const [id, extra] of Object.entries({
      free: { freeBusy: 'free' }, cancelled: { status: 'cancelled' }, series: { recurrence: 'FREQ=DAILY' },
      trash: { deletedAt: 1 }, purged: { purgedAt: 1 },
    } as const)) event(id, { start: at(9), end: at(18), ...extra });
    expect(plan().inspect(a).slots).toEqual([{ start: at(10, 30), end: at(11, 15), minutes: 45 }]);
    expect(plan().inspect(a, 60).slots).toEqual([]);
  });

  it('全天使用日期和排他结束日，截止日期可用一整天', () => {
    const a = task('设计', { dueDateLocal: '2026-12-17' });
    const { plan, event } = setup(a);
    event('整天', { allDay: true, startDate: '2026-12-16', endDateExclusive: '2026-12-17' });
    expect(plan().inspect(a).slots[0]?.start).toBe(at(9, 0, 17));
    expect(plan().inspect(a).slots).toHaveLength(1);
  });

  it('只写截止时间不算占用，不用已过的时间或只够一半的间隙', () => {
    const a = task('候选', { durationMinutes: 30 });
    const { plan, event } = setup(a, task('截止点', { dueDate: at(10) }));
    event('短空档', { start: at(9, 28), end: at(9, 46) });
    expect(plan(at(9, 2)).inspect(a).slots[0]?.start).toBe(at(9, 50));
    expect(plan(at(17, 31)).inspect(a).slots[0]?.start).toBe(at(9, 0, 17));
  });

  it('临时插会、别人改期、旧建议过时都拒绝写入', () => {
    const a = task('报告');
    const { state, plan, event } = setup(a);
    const proposal = plan().inspect(a).slots[0]!;
    const accept = (time: number) => canApplySlot(state, time, a.id, snapshotSchedule(a), proposal);
    expect(accept(now)).toBe(true);
    expect(accept(at(9, 1))).toBe(false);
    state.tasks[a.id] = { ...a, startDate: at(14) };
    expect(accept(now)).toBe(false);
    expect(scheduleMatches(state.tasks[a.id]!, snapshotSchedule(a))).toBe(false);
    state.tasks[a.id] = a;
    event('插会', { start: at(9, 15), end: at(10) });
    expect(accept(now)).toBe(false);
    expect(a.startDate).toBeUndefined();
  });

  it('过期任务不自动顺延，日期起点也不被提前', () => {
    const a = task('逾期', { dueDate: at(7) });
    const b = task('明天起', { startDateLocal: '2026-12-17' });
    const { plan } = setup(a, b);
    expect(plan().inspect(a)).toMatchObject({ expired: true, slots: [] });
    expect(plan().inspect(b).slots[0]?.start).toBe(at(9, 0, 17));
    expect(a.dueDate).toBe(at(7));
  });

  it('已排期冲突只排除自己，私密会议不展示内容', () => {
    const a = task('校对报告', { startDate: at(9), durationMinutes: 60 });
    const { plan, event } = setup(a);
    event('私人', { summary: '校对报告', visibility: 'private', start: at(9, 30), end: at(10, 30) });
    expect(plan().next().conflict?.task.id).toBe(a.id);
    expect(plan().inspect(a).conflicts[0]?.title).toBe('');
    expect(plan().context(a).events).toHaveLength(0);
    expect(plan().inspect(a).slots[0]?.start).toBe(at(10, 30));
    expect(plan().inspect(a).slots[0]?.minutes).toBe(60);
  });
});

describe('下一步和上下文', () => {
  it('优先选择眼下空档放得下的高优先任务，给出第一项未完成步骤', () => {
    const a = task('定稿', { durationMinutes: 20, priority: Priority.High, note: '- [x] 访谈\n- [ ] 画图' });
    const { plan, event } = setup(task('整合', { durationMinutes: 45, priority: Priority.High }), a,
      task('低优先', { durationMinutes: 25, priority: Priority.Low }));
    event('站会', { start: at(9, 30), end: at(11) });
    expect(plan().next()).toMatchObject({ pick: { task: a }, stepText: '画图' });
  });

  it('排除其他人、已完成、已删除、已放弃和已归档的任务，优先临近截止', () => {
    const a = task('当天', { dueDate: at(11) });
    const { state, plan } = setup(a, task('重要', { priority: Priority.High }), task('别人的', { assigneeUserId: 'other', dueDate: at(10) }),
      task('已完成', { completedAt: now, dueDate: at(10) }), task('已删除', { deletedAt: now, dueDate: at(10) }),
      task('已放弃', { abandonedAt: now, dueDate: at(10) }), task('旧项目', { projectId: 'p', dueDate: at(10) }));
    state.projects.p = { ...base('p'), name: '旧项目', archived: true };
    expect(plan().next().pick?.task.id).toBe(a.id);
  });

  it('已开始的安排优先，不把当前任务再推荐一遍', () => {
    const a = task('当前', { startDate: at(9), durationMinutes: 60 });
    const { plan } = setup(a, task('未安排'));
    expect(plan(at(9, 30)).next()).toMatchObject({ active: true, pick: { task: a }, todaySchedule: [] });
  });

  it('同名或找不到的依赖不能猜，完成前置任务后恢复建议', () => {
    const a = task('发布', { note: '依赖：审核', priority: Priority.High });
    const b = task('审核');
    const { plan, state } = setup(a, b);
    expect(plan().next().pick?.task.id).toBe(b.id);
    expect(plan().inspect(a).slots).toHaveLength(0);
    state.tasks[b.id] = { ...b, completedAt: now };
    expect(plan().next().pick?.task.id).toBe(a.id);
    state.tasks.copy = task('copy', { title: '审核' });
    expect(plan().inspect(a).blocked[0]?.task).toBeUndefined();
    state.tasks.copy = task('copy', { title: '审核', deletedAt: now });
    state.tasks[b.id] = { ...b, deletedAt: now };
    expect(plan().inspect(a).slots).toHaveLength(0);
  });

  it('会议、便签、历史任务和文件可追溯，忽略已删、锁定或其他清单的资料', () => {
    const a = task('产品评审');
    const old = task('产品评审初稿', { note: '上一版记录', completedAt: now });
    const { state, plan, event } = setup(a, old, task('产品评审废稿', { deletedAt: now }));
    state.notes.n = { ...base('n'), content: '产品评审议题', isPinnedToToday: false };
    state.notes.x = { ...state.notes.n, id: 'x', isLock: true };
    state.notes.y = { ...state.notes.n, id: 'y', projectId: 'p' };
    state.attachments.f = { ...base('f'), fileName: '初稿.pdf', taskId: old.id };
    state.attachments.g = { ...state.attachments.f, id: 'g', deletedAt: now };
    event('会', { visibility: 'public', summary: '产品评审会议', start: at(11), end: at(12) });
    const related = plan().context(a);
    expect(related.linked.map(l => l.preview)).toEqual(['上一版记录']);
    expect(related.notes.map(n => n.id)).toEqual(['n']);
    expect(related.files.map(f => f.fileName)).toEqual(['初稿.pdf']);
    expect(related.events.map(e => e.title)).toEqual(['产品评审会议']);
  });
});

it('只给可用前置任务，排除自身、下游循环、重名和重复依赖，保留备注原文', () => {
  const a = task('提交', { note: '现有备注\n依赖：核准' });
  const { plan } = setup(a, task('核准'), task('终审', { note: '依赖：提交' }), task('上线', { note: '依赖：终审' }),
    task('校对'), task('校对2', { title: '校对' }), task('沟通'));
  expect(plan().prerequisiteOptions(a).map(t => t.title)).toEqual(['沟通']);
  expect(plan().noteWithDependency(a, '沟通', false)).toBe('现有备注\n依赖：核准\n依赖：沟通');
  expect(plan().noteWithDependency(a, '上线', false)).toBeUndefined();
});

it('解除依赖仅移除选中行，保留混合语言的其他依赖和正文', () => {
  const a = task('交付', { note: '正文提及依赖：审核\r\n依赖：审核\r\n- [ ] 依赖：审核\nDepends on: 归档\n 前置任务: 审核 ' });
  expect(noteWithoutDependency(a, '审核')).toBe('正文提及依赖：审核\r\n- [ ] 依赖：审核\nDepends on: 归档');
  expect(noteWithoutDependency(a, '已改名')).toBeNull();
  expect(noteWithoutDependency(task('交付', { note: 'depends on: 审核' }), '审核')).toBeUndefined();
  const original = task('交付', { note: '保留原文  \r\n下一行' });
  const { plan } = setup(original, task('复核'));
  const applied = { ...original, note: plan().noteWithDependency(original, '复核', false)! };
  expect(noteWithoutDependency(applied, '复核')).toBe(original.note);
});

it('已选前置任务按 id 跟随改名，其他同名任务不能替它完成或绕过循环检查', () => {
  const a = task('发布', { note: '依赖：审核', dependencyRefs: [{ title: '审核', taskId: 'b' }] });
  const b = task('b', { title: '新版审核' });
  const c = task('c', { title: '审核', completedAt: now });
  const { plan, state } = setup(a, b, c);
  expect(plan().inspect(a).blocked[0]?.task?.id).toBe(b.id);
  expect(plan().context(a).deps[0]?.title).toBe('新版审核');
  expect(plan().prerequisiteOptions(b)).not.toContain(a);
  expect(plan().prerequisiteOptions(a)).not.toContain(b);
  state.tasks.b = { ...b, completedAt: now };
  expect(plan().inspect(a).slots.length).toBeGreaterThan(0);
  for (const patch of [{ projectId: 'p' }, { deletedAt: now }, { abandonedAt: now }]) {
    state.tasks.b = { ...b, ...patch };
    expect(plan().inspect(a).blocked[0]?.task).toBeUndefined();
    expect(plan().inspect(a).slots).toEqual([]);
  }
});

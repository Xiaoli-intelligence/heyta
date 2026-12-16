import {
  DEFAULT_FOCUS_CONFIG, initialFocusState, pause, Priority, selectKind, start, type Task,
} from '@heyta/domain';
import { emptyState, OpLogEngine, replayOperations } from '@heyta/op-log';
import { DbOpLogStore, INDEXEDDB_SCHEMA, SqliteAdapter } from '@heyta/storage';
import { NodeSqliteDriver } from '@heyta/storage/sqlite/node';
import { OpType, type Operation } from '@heyta/sync-core';
import { describe, expect, it } from 'vitest';
import { createTaskActions } from '../src/actions.js';
import { taskCopyDraft, taskFocusCandidates, taskFocusDecision } from '../src/task-context-commands.js';

const base = { createdAt: 1, updatedAt: 1 };
const copyTitle = (title: string) => title + '（副本）';

function source(extra: Partial<Task> = {}) {
  const state = emptyState();
  state.tasks.a = { ...base, id: 'a', title: '校对', ...extra };
  return state;
}

describe('从任务发起专注', () => {
  const config = { ...DEFAULT_FOCUS_CONFIG, workMs: 35 * 60_000 };
  const state = source();
  it('未启动的休息切回工作段，保留模式、专注次数和自定义时长', () => {
    const ready = selectKind({ ...initialFocusState(), completedWorkCount: 3 }, 'shortBreak');
    const decision = taskFocusDecision(state, 'a', ready, config);
    expect(decision).toMatchObject({ kind: 'work', mode: 'countdown', completedWorkCount: 3, plannedMs: config.workMs });
    expect(typeof decision === 'string' ? undefined : start(decision, 100, config, 'a')).toMatchObject({
      kind: 'work', taskId: 'a', phase: 'running', endsAt: 100 + config.workMs,
    });
  });

  it('运行中或暂停时只允许回看同一个工作段，休息段和无关联专注都不能被抢占', () => {
    for (const taskId of ['a', 'b', undefined]) {
      const running = start(initialFocusState(), 100, config, taskId);
      for (const current of [running, pause(running, 900)]) {
        expect(taskFocusDecision(state, 'a', current, config)).toBe(taskId === 'a' ? 'current' : 'busy');
        expect(taskFocusDecision(state, 'a', { ...current, kind: 'longBreak' }, config)).toBe('busy');
      }
    }
  });

  it('专注候选与行菜单共享任务可用性，排除已完成、已放弃、回收站和归档清单', () => {
    const data = source();
    data.projects.archive = { ...base, id: 'archive', name: '旧清单', archived: true };
    data.tasks.b = { ...base, id: 'b', title: '放弃', abandonedAt: 2 };
    data.tasks.c = { ...base, id: 'c', title: '完成', completedAt: 2 };
    data.tasks.d = { ...base, id: 'd', title: '回收', deletedAt: 2 };
    data.tasks.e = { ...base, id: 'e', title: '归档', projectId: 'archive' };
    expect(taskFocusCandidates(data).map(task => task.id)).toEqual(['a']);
    for (const id of ['b', 'c', 'd', 'e']) {
      expect(() => taskFocusDecision(data, id, initialFocusState(), config)).toThrow();
    }
  });

  it('拒绝过期菜单中的已完成、放弃或已删除任务', () => {
    for (const changes of [{ completedAt: 2 }, { abandonedAt: 2 }, { deletedAt: 2 }]) {
      expect(() => taskFocusDecision(source(changes), 'a', initialFocusState(), config)).toThrow();
    }
  });
});

describe('复制任务', () => {
  it('留在原清单，保留有效标签、显式不重要和检查项，去掉提醒与其他私有状态', () => {
    const state = source({
      projectId: 'p', important: false, priority: Priority.High, tagIds: ['old', 'new', 'gone'],
      note: '查对数据', durationMinutes: 35, parentId: 'parent', pinnedAt: 4, assigneeUserId: 'person',
      completedAt: 5, abandonedAt: 6, dueDate: 20, startDate: 10, repeatRule: 'FREQ=DAILY',
      checklist: [{ id: 'i', text: '核对', done: true, reminderAt: 9 }],
    });
    state.projects.p = { ...base, id: 'p', name: '工作' };
    state.tags.old = { ...base, id: 'old', name: '旧', mergedInto: 'new' };
    state.tags.new = { ...base, id: 'new', name: '新' };
    state.tags.gone = { ...base, id: 'gone', name: '失效', deletedAt: 2 };
    const draft = taskCopyDraft(state, 'a', copyTitle);
    expect(draft).toEqual({
      title: '校对（副本）', fields: {
        projectId: 'p', important: false, priority: Priority.High, tagIds: ['new'], durationMinutes: 35,
        note: '查对数据', checklist: [{ id: expect.any(String), text: '核对', done: true }],
      },
    });
    expect(draft.fields.checklist?.[0]?.id).not.toBe('i');
    expect(state.tasks.a?.checklist?.[0]?.reminderAt).toBe(9);
  });

  it('按同清单归一化标题避让，保留明确为空的检查项以免恢复旧 Markdown 记录', () => {
    const state = source({ checklist: [], note: '- [ ] 曾经删除' });
    state.tasks.b = { ...base, id: 'b', title: '校对(副本)' };
    state.tasks.c = { ...base, id: 'c', title: '校对（副本） 2', projectId: 'another' };
    expect(taskCopyDraft(state, 'a', copyTitle)).toEqual({
      title: '校对（副本） 2', fields: { checklist: [], note: '- [ ] 曾经删除' },
    });
  });

  it('来源失效或原清单归档时禁止复制，避免误投收集箱', () => {
    const state = source({ projectId: 'p' });
    expect(() => taskCopyDraft(state, 'missing', copyTitle)).toThrow('task_unavailable');
    expect(() => taskCopyDraft(source({ deletedAt: 9 }), 'a', copyTitle)).toThrow('task_unavailable');
    expect(() => taskCopyDraft(state, 'a', copyTitle)).toThrow('project_unavailable');
    state.projects.p = { ...base, id: 'p', name: '归档', archived: true };
    expect(() => taskCopyDraft(state, 'a', copyTitle)).toThrow('project_unavailable');
  });

  it('一次 CREATE 经 SQLite 落盘，重放同一条操作后副本仍独立且没有重复提醒', async () => {
    const adapter = new SqliteAdapter({ schema: INDEXEDDB_SCHEMA, driverFactory: () => new NodeSqliteDriver(':memory:') });
    await adapter.init();
    try {
      const engine = new OpLogEngine({ store: new DbOpLogStore<Operation<string>>(adapter), clientId: 'test-copy' });
      const actions = createTaskActions(engine);
      const id = await actions.create('校对', { note: '初稿', startDate: 100, dueDate: 200 });
      await actions.addChecklistItem(id, '页码');
      const draft = taskCopyDraft(engine.getState(), id, copyTitle);
      const next = await actions.create(draft.title, draft.fields);
      const ops = await engine.getOpsForEntity('TASK', next);
      expect(ops).toHaveLength(1);
      expect(ops[0]?.opType).toBe(OpType.Create);
      const replayed = replayOperations(emptyState(), [...ops, ...ops]);
      expect(replayed.tasks[next]).toEqual(engine.getState().tasks[next]);
      expect(replayed.tasks[next]).toMatchObject({ title: '校对（副本）', note: '初稿', checklist: [{ text: '页码' }] });
      expect(replayed.tasks[next]?.startDate).toBeUndefined();
      expect(replayed.tasks[next]?.dueDate).toBeUndefined();
      expect(replayed.reminders).toEqual({});
      expect(engine.getState().tasks[id]?.title).toBe('校对');
    } finally {
      adapter.close();
    }
  });
});

it('前置任务与正文原子写入，复制和回放保留绑定，解除和手工删除清空引用', async () => {
  const adapter = new SqliteAdapter({ schema: INDEXEDDB_SCHEMA, driverFactory: () => new NodeSqliteDriver(':memory:') });
  await adapter.init();
  try {
    const store = new DbOpLogStore<Operation<string>>(adapter);
    const engine = new OpLogEngine({ store, clientId: 'test-dependency' });
    const actions = createTaskActions(engine);
    const id = await actions.create('发布', { note: '原文' });
    const pre = await actions.create('核对');
    const current = () => engine.getState().tasks[id]!;
    const initial = current();
    await actions.changeDependency(initial, { add: pre, english: false });
    const refs = [{ title: '核对', taskId: pre }];
    const added = await engine.getOpsForEntity('TASK', id);
    expect(added).toHaveLength(2);
    expect(added[1]?.payload).toEqual({ note: '原文\n依赖：核对', dependencyRefs: refs });
    await expect(actions.changeDependency(initial, { add: pre, english: false })).rejects.toThrow();
    await actions.rename(pre, '新的核对');
    await actions.setNote(id, '编辑正文\n依赖：核对');
    const draft = taskCopyDraft(engine.getState(), id, copyTitle);
    const copy = await actions.create(draft.title, draft.fields);
    expect(engine.getState().tasks[copy]?.dependencyRefs).toEqual(refs);
    await actions.changeDependency(current(), { remove: '核对' });
    const ops = await engine.getOpsForEntity('TASK', id);
    expect(ops.at(-1)?.payload).toEqual({ note: '编辑正文', dependencyRefs: null });
    await actions.setNote(copy, '移除引用');
    const replayed = replayOperations(emptyState(), JSON.parse(JSON.stringify((await store.getAllOps()).map(r => r.op))));
    expect(replayed.tasks[id]?.note).toBe('编辑正文');
    expect(replayed.tasks[id]?.dependencyRefs).toBeUndefined();
    expect(replayed.tasks[copy]?.dependencyRefs).toBeUndefined();
  } finally { adapter.close(); }
});

import { describe, expect, it } from 'vitest';
import { type Task, Priority } from '@heyta/domain';
import { taskContext, taskLayerKey } from '../src/task-list/task-context.js';

describe('任务菜单', () => {
  it('周日的明天和下周一合并，保留当前值', () => {
    const task = { dueDateLocal: '2026-12-21', priority: Priority.Medium } as Task;
    const ctx = taskContext(task, new Date(2026, 11, 20, 11).getTime());
    expect(ctx.dates.map(p => p.date)).toEqual(['2026-12-20', '2026-12-21']);
    expect(ctx.due).toBe('2026-12-21');
    expect(ctx.priority).toBe(Priority.Medium);
    expect(taskContext({ ...task, completedAt: 5 }, 10).active).toBe(false);
  });
  it('编辑中的方向键保留给输入框，Esc 只返回一层', () => {
    expect(taskLayerKey('ArrowLeft', true, true)).toBe('pass');
    expect(taskLayerKey('ArrowLeft', true, false)).toBe('back');
    expect(taskLayerKey('Escape', true, true)).toBe('back');
    expect(taskLayerKey('ArrowRight', false, false)).toBe('expand');
  });
});

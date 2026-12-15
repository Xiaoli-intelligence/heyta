import { it, expect } from 'vitest';
import { boardDestination, boardMove, priorityBoardColumns, projectBoardColumns } from '../src/task-list/project-board.js';

const projects = ['A', 'B'].map((id) => ({ id, name: id, createdAt: 0, updatedAt: 0 }));
const tasks = ['inbox', 'A', 'B'].map((id) => ({
  id,
  title: id,
  createdAt: 0,
  updatedAt: 0,
  ...(id === 'inbox' ? {} : { projectId: id }),
}));
const columns = projectBoardColumns(tasks, projects, '收集箱');
it('保留空列、收集箱和清单内原始顺序', () => {
  const groups = projectBoardColumns(tasks.slice(0, 1), projects, '收集箱');
  expect(groups.map((c) => [c.id, c.tasks.map((task) => task.id)])).toEqual([
    ['inbox', ['inbox']],
    ['A', []],
    ['B', []],
  ]);
});
it.each([
  ['inbox', 'inbox', false],
  ['inbox', 'A', true],
  ['inbox', 'B', true],
  ['A', 'inbox', true],
  ['A', 'A', false],
  ['A', 'B', true],
  ['B', 'inbox', true],
  ['B', 'A', true],
  ['B', 'B', false],
] as const)('移动 %s 到 %s', (source, target, write) => {
  const result = boardMove(columns, source, source, target);
  expect(result).toEqual(
    write ? { taskId: source, projectId: target === 'inbox' ? undefined : target } : undefined,
  );
});
it('取消、越界、失效清单及拖动期间发生的归属变化不写入', () => {
  expect(boardMove(columns, 'A', 'A', null)).toBeUndefined();
  expect(boardMove(columns, 'A', 'A', 'missing')).toBeUndefined();
  expect(boardMove(columns, 'A', 'B', 'inbox')).toBeUndefined();
  expect(boardMove(columns, 'gone', 'B', 'A')).toBeUndefined();
});

it('按优先级保留四档，缺省和显式无优先级归在一起，不改变清单', () => {
  const lanes = priorityBoardColumns([
    ...tasks, { ...tasks[1]!, id: 'zero', priority: 0 }, { ...tasks[2]!, id: 'high', priority: 3 },
  ], String);
  expect(lanes.map((c) => [c.priority, c.tasks.map((task) => task.id)])).toEqual([
    [0, ['inbox', 'A', 'B', 'zero']], [3, ['high']], [2, []], [1, []],
  ]);
  expect(boardDestination(lanes[1]!)).toStrictEqual({ priority: 3 });
  expect(boardMove(lanes, 'high', 'priority-3', 'priority-0')).toStrictEqual({ taskId: 'high', priority: 0 });
  expect(boardMove(lanes, 'A', 'priority-0', 'priority-2')).toStrictEqual({ taskId: 'A', priority: 2 });
  expect(boardMove(lanes, 'A', 'priority-3', 'priority-0')).toBeUndefined();
  expect(boardMove(lanes, 'A', 'priority-0', 'inbox')).toBeUndefined();
});

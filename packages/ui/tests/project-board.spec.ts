import { it, expect } from 'vitest';
import { boardMove, projectBoardColumns } from '../src/task-list/project-board.js';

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

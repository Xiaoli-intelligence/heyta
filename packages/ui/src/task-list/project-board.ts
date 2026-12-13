import type { Project, Task } from '@heyta/domain';
import type { TaskBoardColumn } from './TaskBoard.js';

export const BOARD_INBOX = 'inbox';

export function projectBoardColumns(
  tasks: readonly Task[],
  projects: readonly Project[],
  inboxTitle: string,
): TaskBoardColumn[] {
  const columns = [
    { id: BOARD_INBOX, title: inboxTitle },
    ...projects.map(({ id, name }) => ({ id, title: name })),
  ];
  const groups = new Map(columns.map(({ id }) => [id, [] as Task[]]));
  for (const task of tasks) groups.get(task.projectId ?? BOARD_INBOX)?.push(task);
  return columns.map((column) => ({ ...column, tasks: groups.get(column.id) ?? [] }));
}

/** 放下时再核对来源与目标，拖动期间被移走的任务不能覆盖新归属。 */
export function boardMove(
  columns: readonly TaskBoardColumn[],
  taskId: string,
  source: string,
  target: string | null,
) {
  if (target === null || source === target || !columns.some((column) => column.id === target)) return;
  if (!columns.find((column) => column.id === source)?.tasks.some((task) => task.id === taskId)) return;
  return { taskId, projectId: target === BOARD_INBOX ? undefined : target };
}

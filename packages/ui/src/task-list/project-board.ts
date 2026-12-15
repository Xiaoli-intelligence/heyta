import { Priority, isInboxTask, type Project, type Task } from '@heyta/domain';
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
  for (const task of tasks) groups.get(isInboxTask(task) ? BOARD_INBOX : task.projectId!)?.push(task);
  return columns.map((column) => ({ ...column, tasks: groups.get(column.id) ?? [] }));
}

export function priorityBoardColumns(
  tasks: readonly Task[],
  label: (priority: Priority) => string,
): TaskBoardColumn[] {
  const levels = [Priority.None, Priority.High, Priority.Medium, Priority.Low];
  return levels.map((priority) => ({
    id: 'priority-' + priority,
    priority,
    title: label(priority),
    tasks: tasks.filter((task) => (task.priority ?? Priority.None) === priority),
  }));
}

/** Both quick capture and moves use the same field, including clearing a priority. */
export function boardDestination(column: TaskBoardColumn) {
  return column.priority === undefined
    ? { projectId: column.id === BOARD_INBOX ? undefined : column.id }
    : { priority: column.priority };
}

/** 放下时再核对来源与目标，拖动期间被移走的任务不能覆盖新归属。 */
export function boardMove(
  columns: readonly TaskBoardColumn[],
  taskId: string,
  source: string,
  target: string | null,
) {
  const destination = columns.find((column) => column.id === target);
  if (!destination || source === target) return;
  if (!columns.find((column) => column.id === source)?.tasks.some((task) => task.id === taskId)) return;
  return { taskId, ...boardDestination(destination) };
}

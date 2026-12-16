import { dueDateToEpoch, localTimeOf, type LocalDate, type Priority, type Task } from '@heyta/domain';
import { useTaskStore } from './store.js';

/** 详情与快捷面板共用写入端。调用者处理成功后的关闭与失败提示。 */
export function taskFieldActions(taskId: string) {
  const store = useTaskStore.getState;
  return {
    setDue: (dueDate: number | undefined, dueDateLocal?: string) =>
      store().setDueDate(taskId, dueDate, dueDateLocal),
    pickPriority: (priority: Priority) => store().setPriority(taskId, priority),
    setTagIds: (tagIds: string[]) => store().setTags(taskId, tagIds),
    move: (projectId: string | undefined) => store().moveToProject(taskId, projectId),
  };
}

/** 换日保留已设时刻。全天日期保持本地日历日，清除日期同时清除时刻。 */
export function dueOnDay(
  task: Pick<Task, 'dueDate' | 'dueDateLocal'>,
  date: LocalDate | undefined,
): [number | undefined, string | undefined] {
  if (date === undefined) return [undefined, undefined];
  const time = task.dueDateLocal === undefined && task.dueDate !== undefined
    ? localTimeOf(task.dueDate) : undefined;
  return [dueDateToEpoch(date, time), time === undefined ? date : undefined];
}

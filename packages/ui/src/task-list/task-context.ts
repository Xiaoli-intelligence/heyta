import { Priority, dueLocalDateOf, isCompleted, isAbandoned, isLive, quickDuePickDates, toLocalDate, type Task } from '@heyta/domain';

/** 同一对象的快捷操作。字段面板复用详情的写入能力，不注册新的导航目的地。 */
export type TaskPanel = 'due' | 'move' | 'tags' | 'relations';
export type TaskRelation = 'child' | 'parent' | 'dependency';
export const taskPanels = ['relations', 'move', 'tags'] as const;
export const priorityChoices = [
  [Priority.High, 'high'], [Priority.Medium, 'medium'], [Priority.Low, 'low'], [Priority.None, 'none'],
] as const;

export function taskContext(task: Task, now: number) {
  const due = dueLocalDateOf(task);
  const active = isLive(task) && task.purgedAt === undefined && !isCompleted(task) && !isAbandoned(task);
  const picks = quickDuePickDates(toLocalDate(now)).filter(p => p.key !== 'weekend');
  return {
    active, due, priority: task.priority ?? Priority.None,
    dates: picks.filter((p, i) => picks.findIndex(item => item.date === p.date) === i),
  };
}

/** 字段编辑保留文字键、方向键。只有菜单项或显式的返回动作才切换层级。 */
export function taskLayerKey(key: string, nested: boolean, editing: boolean) {
  if (nested && (key === 'Escape' || (key === 'ArrowLeft' && !editing))) return 'back';
  if (!nested && key === 'ArrowRight') return 'expand';
  return 'pass';
}

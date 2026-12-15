import {
  formatCompactDate, formatCompactLocalDate, isInboxFilter, isInboxTask,
  localTimeOf, toLocalDate, type Task, type TaskFilter,
} from '@heyta/domain';
import { deriveTaskTimePosition } from './timeline-plan.js';

/** 只省略真正被上级标题表达的属性。聚合、逾期、分节等视图不能猜测分组日期。 */
export interface TaskRowContext {
  readonly filter?: TaskFilter;
  readonly day?: string;
  readonly column?: 'priority' | 'project';
}

export function rowShowsProject(task: Pick<Task, 'projectId'>, context: TaskRowContext): boolean {
  const { filter, column } = context;
  if (column === 'project') return false;
  if (!filter) return true;
  if (filter.kind === 'project') return task.projectId !== filter.projectId;
  return !isInboxFilter(filter) || !isInboxTask(task);
}

/** 与时间线共用起止推导。仅日期的截止是包含当天的，不展示时间线的排他结束日。 */
export function rowScheduleText(task: Pick<Task, 'startDate' | 'startDateLocal' | 'durationMinutes' | 'dueDate' | 'dueDateLocal'>,
  now: number, day?: string): string | null {
  const position = deriveTaskTimePosition(task);
  if (position.kind === 'unscheduled') return null;
  const endpoint = (ms: number, omitDay: boolean, timedEnd = false) => {
    const time = localTimeOf(ms) ?? (timedEnd ? '00:00' : undefined);
    return [omitDay ? undefined : formatCompactDate(ms, now), time].filter(Boolean).join(' ');
  };
  const duration = Number.isFinite(task.durationMinutes) && (task.durationMinutes ?? 0) > 0;
  // 独立截止与计划结束不同，优先让行上的日期和逾期标识指向同一件事。
  if (position.kind === 'point' || duration) {
    if (task.dueDateLocal && (position.kind === 'point' || task.dueDateLocal !== toLocalDate(position.endMs))) {
      return task.dueDateLocal === day ? null : formatCompactLocalDate(task.dueDateLocal, now);
    }
    if (!task.dueDateLocal && task.dueDate && Number.isFinite(task.dueDate) && task.dueDate > 0 &&
      (position.kind === 'point' || task.dueDate !== position.endMs)) {
      return endpoint(task.dueDate, toLocalDate(task.dueDate) === day) || null;
    }
    if (position.kind === 'point') return endpoint(position.atMs, toLocalDate(position.atMs) === day) || null;
  }
  const { startMs, endMs } = position;
  const inclusive = duration ? undefined : task.dueDateLocal;
  const startDay = toLocalDate(startMs);
  const sameDay = startDay === (inclusive ?? toLocalDate(endMs));
  const start = endpoint(startMs, sameDay && day === startDay);
  const end = inclusive ? formatCompactLocalDate(inclusive, now)
    : endpoint(endMs, sameDay, duration);
  return [start, end].filter(Boolean).join('–') || null;
}

/** 只提取首条可读内容，永远作为纯文本展示。详情保留完整 Markdown。 */
export function taskNotePreview(note: string): string {
  for (const raw of note.split(/\r?\n/)) {
    const source = raw.trim();
    if (source.startsWith('```')) continue;
    const line = source.slice(0, 1024).replace(/^(?:#{1,6}|>|[-*+]\s*(?:\[[ xX]\])?|\d+[.)])\s+/, '')
      .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|~~|`)(.+?)\1/g, '$2').trim();
    if (!line) continue;
    const chars = Array.from(line);
    return chars.length > 80 ? chars.slice(0, 80).join('') + '…' : line;
  }
  return '';
}

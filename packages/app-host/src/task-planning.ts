import {
  addDays, dueLocalDateOf, isAllDayDueMs, isCompleted, isLive, MAX_DURATION_MINUTES,
  MIN_DURATION_MINUTES, parseLocalDate, readChecklist, toLocalDate, visibleTasks,
  type CalendarEvent, type Task,
} from '@heyta/domain';
import type { MaterializedState } from '@heyta/op-log';
import { deriveTaskTimePosition } from './timeline-plan.js';
import { readDurationFromNote } from './duration-note.js';
import { taskNotePreview } from './task-row-context.js';

type PlanningState = Pick<MaterializedState, 'tasks' | 'calendarEvents' | 'projects' | 'notes' | 'attachments'>;
export interface PlanInterval { start: number; end: number }
interface Occupied extends PlanInterval { taskId?: string; eventId?: string; free?: boolean; title: string }
export interface TaskSlot extends PlanInterval { minutes: number }
export interface ScheduleSnapshot {
  startDate?: number;
  startDateLocal?: string;
  durationMinutes?: number;
}

const minute = 60_000;
const step = 5 * minute;
const normalized = (value: string) => value.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
const overlaps = (a: PlanInterval, b: PlanInterval) => a.start < b.end && b.start < a.end;
const live = (item: { deletedAt?: number; purgedAt?: number }) => isLive(item) && item.purgedAt === undefined;

function hour(day: string, h: number): number {
  const date = parseLocalDate(day);
  date.setHours(h, 0, 0, 0);
  return date.getTime();
}

function duration(task: Task): number {
  const value = task.durationMinutes ?? readDurationFromNote(task.note) ?? 30;
  return Math.min(MAX_DURATION_MINUTES, Math.max(MIN_DURATION_MINUTES, Math.round(value)));
}

function deadline(task: Task): number {
  const day = dueLocalDateOf(task);
  if (!day) return Infinity;
  if (task.dueDateLocal || !task.dueDate || isAllDayDueMs(task.dueDate)) return hour(addDays(day, 1), 0);
  return task.dueDate;
}

// 截止点不占据之前整段时间。只有实际排定的工作才占用时段。
function booked(task: Task): TaskSlot | undefined {
  if (!task.startDate || task.startDateLocal || !Number.isFinite(task.startDate)) return undefined;
  const position = deriveTaskTimePosition(task);
  const end = position.kind === 'range' ? position.endMs : task.startDate + duration(task) * minute;
  return { start: task.startDate, end, minutes: (end - task.startDate) / minute };
}

function eventSpan(event: CalendarEvent): Occupied | undefined {
  if (!live(event) || event.status === 'cancelled' || event.recurrence) return undefined;
  const allDay = event.allDay && event.startDate;
  const start = allDay ? hour(allDay, 0) : event.start;
  const end = allDay ? hour(event.endDateExclusive ?? addDays(allDay, 1), 0) : event.end;
  if (start === undefined || end === undefined || !(end > start)) return undefined;
  // 外部连接的会议默认仅用于避忙，避免在任务详情泄露第三方标题。
  const personal = event.accountId === 'screenshot' && event.calendarId === 'screenshot';
  const showTitle = event.visibility === 'public' || (personal && event.visibility !== 'private');
  return { start, end, eventId: event.id, free: event.freeBusy === 'free', title: showTitle ? event.summary ?? '' : '' };
}

// 同一清单内的独立备注行，避免把检查项内部的依赖误解成整个任务的依赖。
function prerequisiteLine(line: string): string | undefined {
  return /^(?:依赖|前置任务|depends on)\s*[：:]\s*(.+)$/i.exec(line.trim())?.[1]?.trim();
}

function prerequisites(task: Task): string[] {
  const entries = task.note?.split(/\r?\n/).map(prerequisiteLine).filter((value): value is string => !!value) ?? [];
  return [...new Set(entries)];
}

/** 手工编辑备注后只保留仍在正文中的绑定。重排、换行和无关正文不会改变目标。 */
export function retainedDependencies(task: Task, note: string | undefined) {
  if (!Array.isArray(task.dependencyRefs)) return [];
  const titles = new Set(prerequisites({ ...task, note }).map(normalized));
  return task.dependencyRefs.filter(ref => typeof ref?.title === 'string' &&
    typeof ref.taskId === 'string' && titles.has(normalized(ref.title)));
}

/** 只移除明确选择的独立依赖行。保留其他正文和原有换行；未匹配返回 null，避免覆盖并发改动。 */
export function noteWithoutDependency(task: Task, title: string): string | undefined | null {
  if (!task.note || !title) return null;
  const kept: string[] = [];
  let removed = false;
  for (const line of task.note.split(/(?<=\n)/)) {
    if (prerequisiteLine(line) === title) {
      removed = true;
      if (!line.endsWith('\n') && kept.length) {
        kept[kept.length - 1] = kept[kept.length - 1]!.replace(/\r?\n$/, '');
      }
    } else kept.push(line);
  }
  if (!removed) return null;
  return kept.join('') || undefined;
}

export function snapshotSchedule(task: Task): ScheduleSnapshot {
  return { startDate: task.startDate, startDateLocal: task.startDateLocal, durationMinutes: task.durationMinutes };
}

export function scheduleMatches(task: Task, saved: ScheduleSnapshot): boolean {
  return task.startDate === saved.startDate && task.startDateLocal === saved.startDateLocal &&
    task.durationMinutes === saved.durationMinutes;
}

/** 本地只读投影。确认和撤销都重新读取最新实体，不把推测持久化。 */
export function createTaskPlanner(state: PlanningState, now: number, accountId?: string) {
  const today = toLocalDate(now);
  const days = Array.from({ length: 7 }, (_, offset) => {
    const day = addDays(today, offset);
    return { start: hour(day, 9), end: hour(day, 18) };
  });
  const tomorrow = hour(addDays(today, 1), 0);
  const availableProject = (id?: string) => {
    if (!id) return true;
    const project = state.projects[id];
    return !!project && live(project) && !project.archived;
  };
  const tasks = visibleTasks(Object.values(state.tasks)).filter(t => live(t) && availableProject(t.projectId));
  const pending = tasks.filter(t => !isCompleted(t));
  const owned = (t: Task) => !t.assigneeUserId || t.assigneeUserId === accountId;
  const personal = pending.filter(owned);
  const names = new Map<string, Task[]>();
  const key = (task: Task, title: string) => JSON.stringify([task.projectId, normalized(title)]);
  for (const task of tasks) {
    const k = key(task, task.title);
    const list = names.get(k) ?? [];
    list.push(task);
    names.set(k, list);
  }
  const byId = new Map(tasks.map(item => [item.id, item]));
  function dependencies(task: Task) {
    const bound = new Map(retainedDependencies(task, task.note).map(ref => [normalized(ref.title), ref.taskId]));
    return prerequisites(task).map(lineTitle => {
      const id = bound.get(normalized(lineTitle));
      const matches = names.get(key(task, lineTitle)) ?? [];
      // 已绑定的任务移走、删除或放弃时保持未解决，绝不按旧标题换绑。
      const target = id !== undefined ? byId.get(id) : matches.length === 1 ? matches[0] : undefined;
      const match = target && target.id !== task.id && target.projectId === task.projectId ? target : undefined;
      return { lineTitle, title: match?.title ?? lineTitle, task: match, done: !!match && isCompleted(match) };
    });
  }

  function prerequisiteOptions(task: Task) {
    // 反向按 id 遍历，前置改名后仍能排除自身和下游，也覆盖随后重新打开的已完成任务。
    const downstream = new Map<string, string[]>();
    for (const item of tasks) {
      if (item.projectId !== task.projectId) continue;
      for (const dep of dependencies(item)) {
        if (!dep.task) continue;
        const dependents = downstream.get(dep.task.id) ?? [];
        dependents.push(item.id);
        downstream.set(dep.task.id, dependents);
      }
    }
    const forbidden = new Set([task.id]);
    for (const id of forbidden) {
      for (const child of downstream.get(id) ?? []) forbidden.add(child);
    }
    for (const dep of dependencies(task)) if (dep.task) forbidden.add(dep.task.id);
    const used = new Set([task.title, ...prerequisites(task)].map(normalized));
    return pending.filter(item => item.projectId === task.projectId && !forbidden.has(item.id) &&
      !used.has(normalized(item.title)) && names.get(key(item, item.title))?.length === 1 && !/[\r\n]/.test(item.title));
  }

  function noteWithDependency(task: Task, id: string, english: boolean) {
    const candidate = prerequisiteOptions(task).find(t => t.id === id);
    if (!candidate) return undefined;
    const line = (english ? 'Depends on: ' : '依赖：') + candidate.title;
    return task.note ? task.note + (task.note.endsWith('\n') ? '' : '\n') + line : line;
  }

  const meetings = Object.values(state.calendarEvents).map(eventSpan).filter((v): v is Occupied => !!v);
  const busy = meetings.filter(span => !span.free);
  const scheduled: { task: Task; slot: TaskSlot }[] = [];
  for (const task of personal) {
    const slot = booked(task);
    if (!slot) continue;
    scheduled.push({ task, slot });
    busy.push({ ...slot, title: task.title, taskId: task.id });
  }
  busy.sort((a, b) => a.start - b.start);
  scheduled.sort((a, b) => a.slot.start - b.slot.start);
  const upcoming = busy.filter(span => span.end > now && span.start < days[days.length - 1]!.end);
  function gaps(exclude?: string): PlanInterval[] {
    const free: PlanInterval[] = [];
    for (const day of days) {
      let cursor = Math.max(day.start, Math.ceil(now / step) * step);
      for (const span of upcoming) {
        if (span.start >= day.end || cursor >= day.end) break;
        if (span.end <= cursor || (exclude && exclude === span.taskId)) continue;
        if (span.start > cursor) free.push({ start: cursor, end: span.start });
        cursor = Math.ceil(span.end / step) * step;
      }
      if (cursor < day.end) free.push({ start: cursor, end: day.end });
    }
    return free;
  }
  const free = gaps();
  function openings(task: Task, minutes: number, intervals: PlanInterval[], limit: number) {
    const slots: TaskSlot[] = [];
    const latest = deadline(task);
    const earliest = task.startDateLocal ? hour(task.startDateLocal, 0) : 0;
    for (const gap of intervals) {
      if (gap.start >= latest) break;
      if (gap.start < earliest) continue;
      const end = gap.start + minutes * minute;
      if (end <= Math.min(gap.end, latest)) slots.push({ start: gap.start, end, minutes });
      if (slots.length === limit) break;
    }
    return slots;
  }

  function inspect(task: Task, requested?: number) {
    const minutes = requested ?? duration(task);
    const current = booked(task);
    const conflicts = current ? busy.filter(other => other.taskId !== task.id && overlaps(current, other)) : [];
    const blocked = dependencies(task).filter(d => !d.done);
    const eligible = personal.some(t => t.id === task.id);
    const due = deadline(task);
    const slots = !eligible || blocked.length || !Number.isInteger(minutes) || minutes < MIN_DURATION_MINUTES ||
      minutes > MAX_DURATION_MINUTES ? [] : openings(task, minutes, current ? gaps(task.id) : free, 3)
        .filter(s => s.start !== current?.start || s.minutes !== current.minutes);
    return { minutes, choices: [...new Set([15, 30, 45, 60, 90, duration(task)])].sort((a, b) => a - b),
      current, blocked, conflicts, eligible, slots, hasDeadline: Number.isFinite(due), late: current !== undefined && current.end > due, expired: due <= now };
  }

  function context(task: Task) {
    const title = normalized(task.title);
    const mentions = (text: string) => {
      const value = normalized(text);
      return !!title && (value === title || (title.length >= 4 && value.includes(title)));
    };
    const sameProject = (t: Task) => t.projectId === task.projectId;
    const linked = tasks.filter(t => t.id !== task.id && sameProject(t) && (
      t.parentId === task.id || task.parentId === t.id || mentions(t.title) ||
      (task.projectId && isCompleted(t) && task.tagIds?.some(tag => t.tagIds?.includes(tag)))
    )).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4);
    const relatedNotes = Object.values(state.notes).filter(note => live(note) && !note.isLock &&
      note.projectId === task.projectId && mentions(note.content)).sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 3).map(note => ({ id: note.id, text: taskNotePreview(note.content) }));
    const anchor = booked(task)?.start ?? (task.dueDateLocal ? hour(task.dueDateLocal, 12) : task.dueDate) ?? now;
    const events = meetings.filter(e => e.title && mentions(e.title))
      .sort((a, b) => Math.abs(a.start - anchor) - Math.abs(b.start - anchor)).slice(0, 2);
    const deps = dependencies(task);
    const related = new Map<string, Task>();
    for (const item of deps) if (item.task) related.set(item.task.id, item.task);
    for (const item of linked) related.set(item.id, item);
    const files = Object.values(state.attachments).filter(file => live(file) && related.has(file.taskId)).slice(0, 4);
    return { events, notes: relatedNotes, deps, linked: linked.filter(t => !deps.some(d => d.task?.id === t.id))
      .map(t => ({ task: t, preview: taskNotePreview(t.note ?? '') })), files };
  }

  function next() {
    const todaySchedule = scheduled.filter(({ slot }) => slot.start < tomorrow && slot.end > now);
    const conflict = scheduled.find(({ task, slot }) => slot.end > now && slot.start < days[days.length - 1]!.end &&
      (slot.end > deadline(task) || upcoming.some(b => b.taskId !== task.id && overlaps(slot, b))));
    const active = todaySchedule.find(({ task, slot }) => slot.start <= now && slot.end <= deadline(task) &&
      !dependencies(task).some(d => !d.done) && !upcoming.some(b => b.taskId !== task.id && overlaps(slot, b)));
    const options: { task: Task; slot: TaskSlot }[] = [];
    for (const task of personal) {
      if (task.startDate || task.startDateLocal || dependencies(task).some(d => !d.done)) continue;
      const slot = openings(task, duration(task), free, 1)[0];
      if (slot) options.push({ task, slot });
    }
    options.sort((a, b) => a.slot.start - b.slot.start || deadline(a.task) - deadline(b.task) ||
      Number(!!b.task.important) - Number(!!a.task.important) || (b.task.priority ?? 0) - (a.task.priority ?? 0) ||
      a.task.createdAt - b.task.createdAt || a.task.id.localeCompare(b.task.id));
    const pick = active ?? options[0];
    const stepText = pick && readChecklist(pick.task).find(i => !i.done)?.text;
    const reason = pick && dueLocalDateOf(pick.task) === today ? 'due' :
      pick && (pick.task.important || pick.task.priority === 3) ? 'priority' : 'gap';
    return { pick: pick && { ...pick, reason }, stepText, active: !!active, conflict,
      todaySchedule: todaySchedule.filter(s => dueLocalDateOf(s.task) !== today && s !== active && s !== conflict) };
  }
  return { inspect, context, next, prerequisiteOptions, noteWithDependency };
}

/** 前台信息可能因同步或时间流逝而失效。用户只授权了屏幕上这一段。 */
export function canApplySlot(state: PlanningState, now: number, id: string, previous: ScheduleSnapshot,
  slot: TaskSlot, accountId?: string): boolean {
  const task = state.tasks[id];
  if (!task || !scheduleMatches(task, previous)) return false;
  return createTaskPlanner(state, now, accountId).inspect(task, slot.minutes).slots
    .some(s => s.start === slot.start && s.end === slot.end);
}

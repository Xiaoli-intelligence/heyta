import { sortTasks, type Task, type TaskSortKey, calendarEventId, stableTickTickId, dueDateToEpoch, toLocalDate, addDays, type CalendarEvent, type LocalDate } from '@heyta/domain';
import type { MaterializedState, OpIntent, OpLogEngine } from '@heyta/op-log';
import { OpType } from '@heyta/sync-core';
import { reminderId } from './reminder-actions.js';
import { planScreenshot, type TimedRow } from './screenshot-harness.js';
import { readSchedule, type ScreenGroup, type ScreenRaster, type ScreenWord } from './screenshot-layout.js';

export { screenshotIntent } from './screenshot-layout.js';
export type { ScreenWord, ScreenRaster } from './screenshot-layout.js';

export interface ScreenSource {
  words: ScreenWord[];
  pixels: ScreenRaster;
  fingerprint: string;
}

function localInstant(day: number, minutes: number): number {
  const d = new Date(day);
  d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  if (d.getHours() * 60 + d.getMinutes() !== minutes) throw new Error('Invalid local time');
  return d.getTime();
}

const source = 'screenshot';

/** Only personal calendar snapshots belong in the task agenda. Connector calendars
 * have separate visibility controls. Never expose events through a project filter. */
export function importedAgenda(events: Record<string, CalendarEvent>, now: number) {
  const today = toLocalDate(now), tomorrow = addDays(today, 1), end = addDays(today, 7);
  const days = new Map<LocalDate, CalendarEvent[]>();
  let next7Days = 0;
  for (const event of Object.values(events)) {
    if (event.calendarId !== source || event.accountId !== source || event.deletedAt !== undefined ||
      event.purgedAt !== undefined || event.start === undefined || event.end === undefined) continue;
    const day = toLocalDate(event.start);
    if (day < today || day >= end) continue;
    const entries = days.get(day) ?? [];
    entries.push(event);
    days.set(day, entries);
    next7Days++;
  }
  for (const entries of days.values()) entries.sort((a, b) => a.start! - b.start!);
  return { days, today, tomorrow, next7Days };
}

// In a chronological view each event follows the last task at or before
// its start. Preserve manual and other explicit task sort orders as-is.
export function placeAgenda(tasks: readonly Task[], events: readonly CalendarEvent[], sort: TaskSortKey) {
  const before: CalendarEvent[] = [];
  const after = new Map<string, CalendarEvent[]>();
  if (!events.length || sort !== 'display') return { before: events, after };
  const sorted = sortTasks(tasks, sort);
  let cursor = 0;
  for (const event of events) {
    while (cursor < sorted.length) {
      const task = sorted[cursor]!;
      if (task.pinnedAt === undefined && (task.dueDateLocal !== undefined ||
        task.dueDate === undefined || task.dueDate > event.start!)) break;
      ++cursor;
    }
    const previous = sorted[cursor - 1];
    if (!previous) before.push(event);
    else {
      const entries = after.get(previous.id) ?? [];
      entries.push(event);
      after.set(previous.id, entries);
    }
  }
  return { before, after };
}

const normalized = (name: string) => name.normalize('NFC').trim().toLowerCase();
const path = (name: string, parent?: string) => JSON.stringify([parent ?? '', normalized(name)]);

/** Called under the engine queue, so a second send observes the first commit. */
export function buildScreenshotCreates(state: MaterializedState, group: ScreenGroup,
  timing: TimedRow[], fingerprint: string): OpIntent[] {
  if (timing.length !== group.rows.length || !fingerprint) throw new Error('Missing source rows');
  const intents: OpIntent[] = [];
  const create = (entityType: OpIntent['entityType'], entityId: string, payload: Record<string, unknown>) => {
    intents.push({ entityType, entityId, opType: OpType.Create, payload });
  };
  const projects = new Map<string, string>();
  const tags = new Map<string, string>();
  for (const p of Object.values(state.projects)) {
    if (p.deletedAt === undefined && !p.archived && !p.shareId && p.name) projects.set(path(p.name, p.parentId), p.id);
  }
  for (const t of Object.values(state.tags)) {
    if (t.deletedAt === undefined && !t.parentId && t.name) tags.set(normalized(t.name), t.id);
  }
  // Idempotent across reloads and dates. Never resurrect individual deletions.
  // After a full undo use a fresh generation, leaving the old tombstones intact.
  const rowKeys = (generation: number) => timing.map(({ index, kind }) => {
    const sourceId = stableTickTickId(source, 'task', JSON.stringify([fingerprint, generation, index]));
    return { sourceId, id: kind === 'task' ? sourceId : calendarEventId(source, source, sourceId) };
  });
  let generation = 0;
  let keys = rowKeys(generation);
  if (!keys.length) return [];
  while (keys.every(({ id }) => state.tasks[id] || state.calendarEvents[id])) {
    if (keys.some(({ id }) => (state.tasks[id] ?? state.calendarEvents[id])!.deletedAt === undefined)) return [];
    keys = rowKeys(++generation);
  }
  for (const list of group.lists) {
    const parent = list.folder ? projects.get(path(list.folder)) : undefined;
    if (list.folder && !parent) throw new Error('Unknown list parent');
    const key = path(list.name, parent);
    if (projects.has(key)) continue;
    let id = stableTickTickId(source, 'project', key);
    while (state.projects[id]) id = stableTickTickId(source, 'project', id);
    create('PROJECT', id, { name: list.name, ...(parent ? { parentId: parent } : {}),
      ...(list.color ? { color: list.color } : {}) });
    projects.set(key, id);
  }
  for (const tag of group.tags) {
    const key = normalized(tag.name);
    if (tags.has(key)) continue;
    let id = stableTickTickId(source, 'tag', key);
    while (state.tags[id]) id = stableTickTickId(source, 'tag', id);
    create('TAG', id, { name: tag.name, ...(tag.color ? { color: tag.color } : {}) });
    tags.set(key, id);
  }
  for (const { index, kind, start, end } of timing) {
    const row = group.rows[index]!;
    const { id, sourceId } = keys[index]!;
    if (state.tasks[id] || state.calendarEvents[id]) continue;
    const tagIds = row.tags.map(name => {
      const tagId = tags.get(normalized(name));
      if (!tagId) throw new Error('Missing tag');
      return tagId;
    });
    const day = row.date ? dueDateToEpoch(row.date) : undefined;
    if (day === undefined && start !== undefined) throw new Error('Clock has no date');
    if (kind === 'event') {
      if (day === undefined || end === undefined || start === undefined) throw new Error('Incomplete event');
      create('CALENDAR_EVENT', id, {
        accountId: source, calendarId: source, sourceEventId: sourceId,
        summary: row.title, start: localInstant(day, start), end: localInstant(day, end), allDay: false,
        ...(row.note ? { description: row.note } : {}), tagIds,
      });
      continue;
    }
    const parent = row.list?.folder ? projects.get(path(row.list.folder)) : undefined;
    const projectId = row.list ? projects.get(path(row.list.name, parent)) : undefined;
    if (row.list && !projectId) throw new Error('Missing list');
    const dueDate = day === undefined ? undefined : localInstant(day, end ?? start ?? 0);
    create('TASK', id, {
      title: row.title, priority: row.priority, order: index, tagIds,
      ...(dueDate !== undefined ? { dueDate } : {}),
      ...(start === undefined && row.date ? { dueDateLocal: row.date } : {}),
      ...(day !== undefined && start !== undefined && end !== undefined ? { startDate: localInstant(day, start) } : {}),
      ...(projectId ? { projectId } : {}), ...(row.note ? { note: row.note } : {}),
    });
    if (row.alarm && start !== undefined && dueDate !== undefined) {
      create('REMINDER', reminderId(id, dueDate), { taskId: id, triggerAt: dueDate, offsetMs: 0 });
    }
  }
  return intents;
}

export async function importScreenshot(
  input: ScreenSource, engine: OpLogEngine, model: Parameters<typeof planScreenshot>[1],
  isCurrent: () => boolean, day: number,
) {
  const group = readSchedule(input.words, input.pixels, day);
  if (group === undefined || group === 'incomplete') return group;
  const plan = await planScreenshot(group, model, isCurrent);
  if (!plan || !isCurrent()) return 'incomplete' as const;
  const { ops } = await engine.dispatchNewEntities(state =>
    isCurrent() ? buildScreenshotCreates(state, group, plan, input.fingerprint) : []);
  return {
    tasks: ops.filter(op => op.entityType === 'TASK').length,
    meetings: ops.filter(op => op.entityType === 'CALENDAR_EVENT').length,
    reminders: ops.filter(op => op.entityType === 'REMINDER').length,
    truncated: group.truncated,
    opIds: ops.map(op => op.id),
  };
}

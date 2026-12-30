import { Priority, type Task } from '@heyta/domain';
import { recordActions } from './product-kit/recordActions.js';

type TaskRecord = Pick<Task, 'id'|'title'|'priority'|'projectId'|'dueDate'|'updatedAt'|'deletedAt'>;
export const taskFields = ['projectId', 'dueDate', 'priority'] as const;
export const priorityChoices: readonly Priority[] = [Priority.High, Priority.Medium, Priority.Low, Priority.None];

const records = recordActions<TaskRecord>('task', [
  { key: 'title', type: 'text', required: true, read: row => row.title },
  { key: 'projectId', type: 'select', read: row => row.projectId },
  { key: 'dueDate', type: 'number', read: row => row.dueDate },
  { key: 'priority', type: 'number', read: row => row.priority ?? Priority.None,
    accept: value => typeof value === 'number' && priorityChoices.includes(value) },
], row => JSON.stringify([row.updatedAt, row.priority ?? Priority.None]));

export const visibleTaskFields = records.fields;
export function priorityRule(priority: Priority, from?: Priority) {
  return { v: 1, object: 'task', set: {priority}, when: from === undefined ? [] :
    [{ fieldKey: 'priority', operator: 'is', value: String(from) }] };
}

export function prepareTaskRule(tasks: TaskRecord[], rule: unknown) {
  function active(rows: TaskRecord[]) {
    if (rows.some(row => row.deletedAt !== undefined)) throw Error('STALE_RECORD_PLAN');
    return rows;
  }
  const plan = records.prepare(active(tasks), rule);
  return {
    changes: plan.changes,
    apply: (current: TaskRecord[], write: (entries: {id: string; priority: Priority}[]) => Promise<void>) =>
      plan.apply(active(current), changes => write(changes.map(({id, patch}) =>
        ({ id, priority: patch['priority'] as Priority })))),
  };
}

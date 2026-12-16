import { taskCopyDraft } from '@heyta/app-host';
import { useFocusStore } from '../focus/store.js';
import { createTaskWithId, useTaskStore } from './store.js';

export async function startTaskFocus(taskId: string): Promise<'started' | 'current' | 'busy'> {
  return useFocusStore.getState().startForTask(taskId);
}

export async function duplicateTask(taskId: string, copyTitle: (title: string) => string): Promise<string> {
  const { title, fields } = taskCopyDraft(useTaskStore.getState().entities, taskId, copyTitle);
  return createTaskWithId(title, fields);
}

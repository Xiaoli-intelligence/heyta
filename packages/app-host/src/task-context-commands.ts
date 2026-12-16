import {
  isAbandoned, isArchived, isCompleted, isLive, resolveTagIds, selectKind, templatePayloadFromTask,
  type FocusConfig, type FocusState, type Task, type TaskChecklistItem,
} from '@heyta/domain';
import type { MaterializedState } from '@heyta/op-log';
import type { NewTaskFields } from './actions.js';
import { newTaskId } from './ids.js';
import { retainedDependencies } from './task-planning.js';

type CommandState = Pick<MaterializedState, 'tasks' | 'projects' | 'tags'>;

function projectAvailable(state: CommandState, task: Task) {
  if (task.projectId === undefined) return true;
  const project = state.projects[task.projectId];
  return project && isLive(project) && project.purgedAt === undefined && !isArchived(project);
}

function commandTarget(state: CommandState, taskId: string): Task {
  const task = state.tasks[taskId];
  if (!task || !isLive(task) || task.purgedAt !== undefined) throw new Error('task_unavailable');
  if (!projectAvailable(state, task)) throw new Error('project_unavailable');
  return task;
}

function pending(task: Task) {
  return !isCompleted(task) && !isAbandoned(task);
}

export function taskFocusCandidates(state: CommandState): Task[] {
  return Object.values(state.tasks).filter(task =>
    isLive(task) && task.purgedAt === undefined && projectAvailable(state, task) && pending(task));
}

/** 从任务启动的是工作段。休息计时也受保护，暂停不代表用户同意换任务。 */
export function taskFocusDecision(
  state: CommandState, taskId: string, focus: FocusState, config: FocusConfig,
): 'current' | 'busy' | FocusState {
  const task = commandTarget(state, taskId);
  if (!pending(task)) throw new Error('task_inactive');
  if (focus.phase !== 'idle') {
    return focus.kind === 'work' && focus.taskId === taskId ? 'current' : 'busy';
  }
  return focus.kind === 'work' ? focus : selectKind(focus, 'work', config);
}

const titleKey = (title: string) => title.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');

/**
 * 复用模板的内容白名单，副本留在原清单，不携带指派、父级、提醒、重复规则或绝对日期。
 * 同清单的前置关系按标题识别，副本不能让原本唯一的标题变得歧义。
 * 一次交给 TaskActions.create，检查项重建 id，保留正文和勾选状态，去掉提醒。
 */
export function taskCopyDraft(
  state: CommandState, taskId: string, copyTitle: (title: string) => string,
): { title: string; fields: NewTaskFields & { checklist?: TaskChecklistItem[] } } {
  const task = commandTarget(state, taskId);
  const base = copyTitle(task.title).trim();
  if (!base) throw new Error('empty_copy_title');
  const titles = new Set(Object.values(state.tasks)
    .filter(other => isLive(other) && other.projectId === task.projectId)
    .map(other => titleKey(other.title)));
  let title = base;
  for (let i = 2; titles.has(titleKey(title)); i++) title = base + ' ' + i;

  const { name: _name, title: _title, checklist, tagIds, ...content } = templatePayloadFromTask(task, title);
  const tags = resolveTagIds(tagIds, state.tags);
  const refs = retainedDependencies(task, content.note);
  return {
    title,
    fields: {
      ...content,
      ...(refs.length ? { dependencyRefs: refs } : {}),
      ...(task.projectId !== undefined ? { projectId: task.projectId } : {}),
      ...(task.important !== undefined ? { important: task.important } : {}),
      ...(tags.length ? { tagIds: tags } : {}),
      ...(task.checklist !== undefined ? {
        checklist: (checklist ?? []).map(item => ({ id: newTaskId(), ...item })),
      } : {}),
    },
  };
}

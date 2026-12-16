/**
 * 从物化状态生成日历订阅 ICS（服务端 / 测试共用）
 * ============================================
 *
 * 服务端把用户的 op-log 回放成 `state`（`state['TASK']` 是 id→Task 的桶），这里只用
 * `@heyta/domain` 的 `tasksToIcs`（与客户端导出**同一份**实现），保证两条路输出一致。
 */

import { tasksToIcs, type Task } from '@heyta/domain';

/** 从物化状态里取出任务数组，补齐桶键上的身份并过滤不可见任务。 */
export function tasksFromState(state: Readonly<Record<string, unknown>>): Task[] {
  const bucket = state['TASK'];
  if (bucket === null || typeof bucket !== 'object' || Array.isArray(bucket)) return [];
  const tasks: Task[] = [];
  for (const [id, entry] of Object.entries(bucket)) {
    if (!entry || typeof entry !== 'object' || /[\r\n]/.test(id)) continue;
    const task = entry as Task;
    if (typeof task.title !== 'string' || task.deletedAt != null || task.purgedAt != null) continue;
    tasks.push({ ...task, id });
  }
  return tasks;
}

/** 由物化状态生成 `.ics` 文本。 */
export function buildCalendarIcsFromState(
  state: Readonly<Record<string, unknown>>,
  options: { readonly now?: number; readonly domain?: string } = {},
): string {
  return tasksToIcs(tasksFromState(state), options);
}

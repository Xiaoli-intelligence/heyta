import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dueDateToEpoch } from '@heyta/domain';
import { I18nProvider } from '@heyta/i18n';
import { HeytaUiProvider } from '@heyta/ui';
import { useProjectStore } from '../src/features/projects/store.js';
import { TaskFieldPanel } from '../src/features/tasks/TaskFieldPanel.js';
import { dueOnDay } from '../src/features/tasks/task-field-actions.js';
import { __resetOpLogForTests, initOpLog, useTaskStore } from '../src/features/tasks/store.js';

let root: Root;
let host: HTMLDivElement;
let id: string;
const current = () => useTaskStore.getState().entities.tasks[id]!;

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  localStorage.clear();
  __resetOpLogForTests();
  await initOpLog('task-field-' + Math.random().toString(36).slice(2));
  await useTaskStore.getState().addTask('准备演示');
  id = Object.keys(useTaskStore.getState().entities.tasks)[0]!;
  expect(current().title).toBe('准备演示');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(field: 'due' | 'tags' | 'move') {
  const done = vi.fn();
  function View() {
    const task = useTaskStore(state => state.entities.tasks[id]!);
    return <TaskFieldPanel field={field} task={task} onDone={done} />;
  }
  act(() => root.render(
    <I18nProvider locale="zh-CN"><HeytaUiProvider><View /></HeytaUiProvider></I18nProvider>,
  ));
  return done;
}

function control(testId: string) {
  return host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!;
}

function search(name: string) {
  const input = host.querySelector<HTMLInputElement>('[data-testid="task-tag-search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('任务快捷字段', () => {
  it('日历选日先预览，确认时才写入。快选与自定义换日均保留时刻', async () => {
    const start = dueDateToEpoch('2026-12-10', '14:15');
    await useTaskStore.getState().setDueDate(id, start);
    const done = mount('due');
    const next = dueOnDay(current(), '2026-12-18');
    expect(next).toEqual([dueDateToEpoch('2026-12-18', '14:15'), undefined]);
    expect(dueOnDay({ dueDateLocal: '2026-12-10' }, '2026-12-18'))
      .toEqual([dueDateToEpoch('2026-12-18'), '2026-12-18']);
    expect(dueOnDay(current(), undefined)).toEqual([undefined, undefined]);
    act(() => host.querySelector<HTMLElement>('[role="button"][aria-label="12月18日"]')!.click());
    expect(current().dueDate).toBe(start);
    await act(async () => {
      control('task-field-confirm-due').click();
      await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    });
    expect(current().dueDate).toBe(next[0]);
    expect(current().dueDateLocal).toBeUndefined();
  });

  it('搜索后创建标签，聚焦选项；连续选择两项不丢首项、不关闭面板', async () => {
    const first = await useProjectStore.getState().addTag('资料');
    const done = mount('tags');
    search('演示');
    expect(host.querySelector('input[type="checkbox"]')).toBeNull();
    await act(async () => {
      control('task-tag-create').click();
      await vi.waitFor(() => expect(useProjectStore.getState().tags).toHaveLength(2));
    });
    const second = useProjectStore.getState().tags.find(tag => tag.name === '演示')!.id;
    expect(document.activeElement).toBe(host.querySelector('input[type="checkbox"]'));
    expect(current().tagIds).toBeUndefined();
    expect(control('task-tag-create')).toBeNull();
    search('');
    const boxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => {
      boxes[0]!.click();
      boxes[1]!.click();
      await vi.waitFor(() => expect(current().tagIds).toHaveLength(2));
    });
    expect(new Set(current().tagIds)).toEqual(new Set([first, second]));
    expect([...boxes].every(box => box.checked)).toBe(true);
    expect(done).not.toHaveBeenCalled();
  });

  it('快速勾选先显示意图，第一项写入失败只回退第一项', async () => {
    const first = await useProjectStore.getState().addTag('资料');
    const second = await useProjectStore.getState().addTag('演示');
    const done = mount('tags');
    let rejectFirst!: (reason: Error) => void;
    const deferred = new Promise<void>((_, reject) => { rejectFirst = reject; });
    const write = vi.spyOn(useTaskStore.getState(), 'setTags').mockReturnValueOnce(deferred);
    const boxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => {
      boxes[0]!.click();
      boxes[1]!.click();
    });
    expect([...boxes].map(box => box.checked)).toEqual([true, true]);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(id, [first]);
    await act(async () => {
      rejectFirst(new Error('write failed'));
      await vi.waitFor(() => expect(current().tagIds).toEqual([second]));
    });
    expect([...boxes].map(box => box.checked)).toEqual([false, true]);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(done).not.toHaveBeenCalled();
  });

  it('移动失败保留面板与原归属，可重试并移回收集箱', async () => {
    const project = await useProjectStore.getState().addProject('清单甲');
    const done = mount('move');
    vi.spyOn(useTaskStore.getState(), 'moveToProject').mockRejectedValueOnce(new Error('write failed'));
    await act(async () => { control('task-move-' + project).click(); });
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(done).not.toHaveBeenCalled();
    expect(current().projectId).toBeUndefined();
    await act(async () => {
      control('task-move-' + project).click();
      await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    });
    expect(current().projectId).toBe(project);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(async () => {
      control('task-move-inbox').click();
      await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    });
    expect(current().projectId).toBeUndefined();
  });
});

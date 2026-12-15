import { I18nProvider } from '@heyta/i18n';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AppUpdateNotice } from '../src/features/app-update/AppUpdateNotice.js';
import { useAppUpdateStore } from '../src/features/app-update/store.js';

vi.mock('../src/features/app-update/detect.js', () => ({
  dismissAppUpdate: () => useAppUpdateStore.getState().dismiss(),
  applyAppUpdate: vi.fn(),
}));

let root: Root;
let host: HTMLDivElement;
const dialog = () => document.querySelector('[role="dialog"][aria-modal="true"]');
const escape = () => act(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});
function show(prompt: 'optional' | 'force') {
  act(() => {
    useAppUpdateStore.getState().setPrompt({ prompt, latestVersion: '1.1.0' });
    root.render(<I18nProvider locale="zh-CN"><AppUpdateNotice /></I18nProvider>);
  });
}
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useAppUpdateStore.setState(useAppUpdateStore.getInitialState());
});

it('普通更新用独立弹窗，Esc 返回原来的按钮', () => {
  const trigger = host.appendChild(document.createElement('button'));
  trigger.focus();
  show('optional');
  expect(dialog()?.textContent).toContain('1.1.0');
  expect(dialog()?.querySelectorAll('button')).toHaveLength(2);
  expect(host.contains(dialog())).toBe(false);
  escape();
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('正在编辑或有其他弹窗时等待，点稍后后不再占用页面', async () => {
  const input = host.appendChild(document.createElement('textarea'));
  input.focus();
  show('optional');
  expect(dialog()).toBeNull();
  const previous = host.appendChild(document.createElement('div'));
  previous.setAttribute('aria-modal', 'true');
  await act(async () => input.blur());
  expect(dialog()).toBeNull();
  await act(async () => previous.remove());
  const later = dialog()?.querySelector('button');
  expect(later?.textContent).toBe('稍后');
  act(() => later!.click());
  expect(dialog()).toBeNull();
});

it('强制更新没有稍后按钮，Esc 不能绕过', () => {
  show('force');
  escape();
  expect(dialog()?.querySelectorAll('button')).toHaveLength(1);
  expect(dialog()?.textContent).toContain('立即刷新');
});

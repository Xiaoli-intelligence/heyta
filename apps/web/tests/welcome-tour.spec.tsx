/**
 * #69 · Web 首启导览：只出现一次 + 关闭即记住
 * ==========================================
 *
 * 两层：
 *   1. `first-run.ts` 纯函数：默认没看过、写后看过、认不出（隐私模式）当没看过；
 *   2. `WelcomeTour` 组件：没看时渲染导览，走到最后一页点「开始」后写本机键并收起；
 *      看过之后再挂载 ⇒ 什么都不渲染。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { I18nProvider } from '@heyta/i18n';

import { hasSeenWelcome, markWelcomeSeen, WELCOME_SEEN_STORAGE_KEY } from '../src/features/onboarding/first-run.js';
import { WelcomeTour } from '../src/features/onboarding/WelcomeTour.js';

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function mount(replay = false): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <I18nProvider locale="zh-CN">
        <WelcomeTour replay={replay} />
      </I18nProvider>,
    );
  });
  return container;
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  document.body.innerHTML = '';
  root = undefined;
  container = undefined;
});

describe('#69 首启导览 · first-run', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('默认没看过；写下之后看过', () => {
    expect(hasSeenWelcome()).toBe(false);
    markWelcomeSeen();
    expect(localStorage.getItem(WELCOME_SEEN_STORAGE_KEY)).toBe('1');
    expect(hasSeenWelcome()).toBe(true);
  });

  it('存储不可用时回落"没看过"（宁可多放一次也不白屏）', () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error('denied');
    };
    try {
      expect(hasSeenWelcome()).toBe(false);
    } finally {
      Storage.prototype.getItem = original;
    }
  });
});

describe('#69 首启导览 · 组件', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('没看过 ⇒ 渲染导览；走到最后一页点「开始」⇒ 记住并收起', () => {
    const el = mount();
    expect(document.body.querySelector('[data-testid="welcome-tour"]')).not.toBeNull();

    for (let i = 0; i < 3; i += 1) {
      const next = el.querySelector('[data-testid="welcome-next"]') as HTMLElement | null;
      expect(next, `next button at slide ${i}`).not.toBeNull();
      act(() => {
        next!.click();
      });
    }
    const start = el.querySelector('[data-testid="welcome-start"]') as HTMLElement | null;
    expect(start).not.toBeNull();
    act(() => {
      start!.click();
    });

    expect(localStorage.getItem(WELCOME_SEEN_STORAGE_KEY)).toBe('1');
    expect(document.body.querySelector('[data-testid="welcome-tour"]')).toBeNull();
  });

  it('中断保留步骤标识，手动重播从头开始，跳过清除进度', () => {
    const el = mount();
    act(() => { el.querySelector<HTMLElement>('[data-testid="welcome-next"]')!.click(); });
    expect(localStorage.getItem('heyta.welcome.step')).toContain('more');
    act(() => root?.unmount());
    container?.remove();
    expect(mount().textContent).toContain('2 / 4');
    act(() => root?.unmount());
    container?.remove();
    const replay = mount(true);
    expect(replay.textContent).toContain('1 / 4');
    act(() => { replay.querySelector<HTMLElement>('[data-testid="welcome-skip"]')!.click(); });
    expect(localStorage.getItem('heyta.welcome.step')).toBeNull();
    expect(hasSeenWelcome()).toBe(true);
  });

  it('仅处理当前引导内未消费的方向键，末步须主动完成', () => {
    const el = mount();
    const card = el.querySelector<HTMLElement>('[data-testid="welcome-tour"]')!;
    const press = (key: string, options: KeyboardEventInit = {}, target: HTMLElement = card) => {
      act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })); });
    };
    press('ArrowRight', {}, document.body);
    press('ArrowRight', { repeat: true });
    press('ArrowRight', { isComposing: true });
    press('ArrowRight', { altKey: true });
    expect(card.textContent).toContain('1 / 4');
    press('ArrowRight');
    expect(card.textContent).toContain('2 / 4');
    const back = el.querySelector<HTMLElement>('[data-testid="welcome-back"]')!;
    back.focus();
    press('ArrowLeft', {}, back);
    expect(card.contains(document.activeElement)).toBe(true);
    expect(card.textContent).toContain('1 / 4');
    for (let i = 0; i < 4; i++) press('ArrowRight');
    expect(card.textContent).toContain('4 / 4');
    expect(hasSeenWelcome()).toBe(false);
  });

  it('看过之后再挂载 ⇒ 什么都不渲染', () => {
    markWelcomeSeen();
    mount();
    expect(document.body.querySelector('[data-testid="welcome-tour"]')).toBeNull();
  });

  it('隐藏同名副本不抢占，目标晚挂载后聚光灯落到真正可见的元素', async () => {
    const box = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
    const hidden = document.createElement('div');
    hidden.setAttribute('data-testid', 'capture-input');
    hidden.style.display = 'none';
    hidden.getBoundingClientRect = () => box(0, 0, 100, 20);
    document.body.append(hidden);

    const el = mount();
    const slide = el.querySelector<HTMLElement>('[data-testid="welcome-slide"]')!;
    const card = slide.parentElement!;
    card.getBoundingClientRect = () => box(300, 300, 320, 200);
    Object.defineProperties(card, {
      offsetHeight: { value: 200, configurable: true },
      clientHeight: { value: 200, configurable: true },
      scrollHeight: { value: 200, configurable: true },
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(el.querySelector('[data-testid="welcome-target"]')).toBeNull();

    const visible = document.createElement('div');
    visible.setAttribute('data-testid', 'capture-input');
    visible.getBoundingClientRect = () => box(40, 50, 200, 30);
    document.body.append(visible);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 120)); });
    const frame = el.querySelector<HTMLElement>('[data-testid="welcome-target"]');
    expect(frame).not.toBeNull();
    expect(frame!.style.left).toBe('40px');
    expect(frame!.style.top).toBe('50px');
    expect(frame!.style.width).toBe('200px');
  });
});

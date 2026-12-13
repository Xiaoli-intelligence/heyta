// @ai-generated-case
/**
 * 一级设置节「功能模块」与「智能清单」的组件及外壳联动判据
 * ==========================================================
 *
 * 覆盖：
 *   1. 「功能模块」（`settings-group-feature-modules`）：9 张可视化骨架图模块卡、零冗余说明句、
 *      子设置直达（日历 → 关联与集成；番茄钟 → 自动启用模块并切到专注视图）。
 *   2. 「智能清单」（`settings-group-smart-lists`）：3 张分组卡（`primary` / `sections` / `archive`）
 *      × 10 项三态下拉菜单（`showIfNotEmpty` / `show` / `hidden`）与左侧任务侧栏实时联动。
 *   3. 负例与边界：`showIfNotEmpty` 在计数为 0 时保持隐藏；`localStorage` 存入损坏 JSON 时
 *      退回默认三组配置且不抛错。
 */

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { emptyState } from '@heyta/op-log';

import { markWelcomeSeen } from '../src/features/onboarding/first-run.js';
import { privacyConsentActions } from '../src/features/privacy/consent-gate.js';
import { usePrivacyStore } from '../src/features/privacy/store.js';
import { SHELL_MODULES } from '../src/features/shell/modules.js';
import { loadSmartListConfig } from '../src/features/shell/smart-list-pref.js';
import { useTaskStore } from '../src/features/tasks/store.js';
import { LocaleHost } from '../src/lib/locale-host.js';
import { __resetOpLogForTests, initOpLog } from '../src/lib/oplog.js';
import { openSettingsViaAvatar } from './open-settings-via-avatar.js';

(globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
(globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;

const { App } = await import('../src/App.js');

async function mountApp(search = '/app'): Promise<{
  readonly el: HTMLDivElement;
  readonly cleanup: () => void;
}> {
  window.history.replaceState({}, '', search);
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root: Root = createRoot(el);
  await act(async () => {
    root.render(
      <LocaleHost>
        <App />
      </LocaleHost>,
    );
  });
  return {
    el,
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      el.remove();
    },
  };
}

async function selectSection(el: HTMLElement, sectionId: string): Promise<HTMLElement> {
  const navBtn = el.querySelector<HTMLButtonElement>(`button[aria-controls="${sectionId}"]`);
  expect(navBtn, `设置左栏缺少 ${sectionId}`).not.toBeNull();
  await act(async () => {
    navBtn!.click();
  });
  const section = el.querySelector<HTMLElement>(`#${sectionId}`);
  expect(section, `设置内容面缺少 #${sectionId}`).not.toBeNull();
  expect(section!.hasAttribute('hidden'), `#${sectionId} 切换后不应 hidden`).toBe(false);
  return section!;
}

beforeEach(async () => {
  localStorage.clear();
  privacyConsentActions.localOnly();
  markWelcomeSeen();
  usePrivacyStore.setState({ open: false, reason: 'first-launch', notPersisted: false });
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  __resetOpLogForTests();
  useTaskStore.setState({ entities: emptyState(), filter: { kind: 'all' } });
  await initOpLog(`modules-smart-${Math.random().toString(36).slice(2)}`);
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
});

describe('设置 → 功能模块（双列可视化示意图卡）', () => {
  it('渲染全部 9 张模块示意图卡且零说明段落，子设置直达关联与集成及模块主视图', async () => {
    const { el, cleanup } = await mountApp();
    try {
      await openSettingsViaAvatar(el);
      const section = await selectSection(el, 'settings-group-feature-modules');

      const cards = section.querySelectorAll('.ht-settings__module-card');
      expect(cards).toHaveLength(SHELL_MODULES.length);
      expect(section.querySelectorAll('svg.ht-settings__module-svg')).toHaveLength(
        SHELL_MODULES.length,
      );
      expect(section.querySelectorAll('p')).toHaveLength(0);

      // 日历子设置 → 切到「关联与集成」节
      const calendarAction = section.querySelector<HTMLButtonElement>(
        '[data-testid="feature-modules-action-calendar"]',
      );
      expect(calendarAction).not.toBeNull();
      await act(async () => {
        calendarAction!.click();
      });
      const integrations = el.querySelector<HTMLElement>('#settings-group-integrations');
      expect(integrations?.hasAttribute('hidden')).toBe(false);

      // 切回功能模块，点默认关闭的「番茄钟」子设置 → 自动启用模块并进入专注视图
      const backSection = await selectSection(el, 'settings-group-feature-modules');
      const focusSwitch = backSection.querySelector<HTMLInputElement>(
        '[data-testid="feature-modules-focus"]',
      );
      expect(focusSwitch?.checked).toBe(false);

      const focusAction = backSection.querySelector<HTMLButtonElement>(
        '[data-testid="feature-modules-action-focus"]',
      );
      expect(focusAction?.textContent).toBe('启用并打开番茄钟');
      await act(async () => {
        focusAction!.click();
      });

      expect(el.querySelector('[data-testid="settings-sheet"]')).toBeNull();
      expect(JSON.parse(localStorage.getItem('heyta.shell.modules') ?? '{}')).toMatchObject({
        focus: true,
      });
    } finally {
      cleanup();
    }
  });
});

describe('设置 → 智能清单（三组三态下拉与侧栏实时联动）', () => {
  it('三张分组卡覆盖全部 10 项，切换三态下拉实时驱动左侧任务导航显隐并持久化', async () => {
    const { el, cleanup } = await mountApp();
    try {
      // 默认态：tomorrow 为 hidden，assignedToMe 为 showIfNotEmpty（0 条任务 ⇒ 不显示），completed 为 show
      expect(el.querySelector('[data-testid="nav-scope-today"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="nav-scope-tomorrow"]')).toBeNull();
      expect(el.querySelector('[data-testid="nav-scope-assignedToMe"]')).toBeNull();
      expect(el.querySelector('[data-testid="nav-scope-completed"]')).not.toBeNull();

      await openSettingsViaAvatar(el);
      const section = await selectSection(el, 'settings-group-smart-lists');

      expect(section.querySelector('[data-testid="smart-list-group-primary"]')).not.toBeNull();
      expect(section.querySelector('[data-testid="smart-list-group-sections"]')).not.toBeNull();
      expect(section.querySelector('[data-testid="smart-list-group-archive"]')).not.toBeNull();
      expect(section.querySelectorAll('[data-testid^="smart-list-row-"]')).toHaveLength(10);
      expect(section.querySelectorAll('p')).toHaveLength(0);

      // 1. 把「明天」从「隐藏」改为「显示」，并把「已完成」改为「隐藏」
      const tomorrowTrigger = section.querySelector<HTMLButtonElement>(
        '[data-testid="smart-list-visibility-tomorrow"]',
      );
      expect(tomorrowTrigger).not.toBeNull();
      await act(async () => {
        tomorrowTrigger!.click();
      });
      const showTomorrowOption = document.querySelector<HTMLButtonElement>(
        '[data-testid="smart-list-option-tomorrow-show"]',
      );
      expect(showTomorrowOption).not.toBeNull();
      await act(async () => {
        showTomorrowOption!.click();
      });

      const completedTrigger = section.querySelector<HTMLButtonElement>(
        '[data-testid="smart-list-visibility-completed"]',
      );
      await act(async () => {
        completedTrigger!.click();
      });
      const hideCompletedOption = document.querySelector<HTMLButtonElement>(
        '[data-testid="smart-list-option-completed-hidden"]',
      );
      expect(hideCompletedOption).not.toBeNull();
      await act(async () => {
        hideCompletedOption!.click();
      });

      // 关闭设置浮层回到任务视图 ⇒ 左侧栏立即显示「明天」并隐藏「已完成」
      const closeBtn = el.querySelector<HTMLButtonElement>('[data-testid="settings-sheet-close"]');
      expect(closeBtn).not.toBeNull();
      await act(async () => {
        closeBtn!.click();
      });
      expect(el.querySelector('[data-testid="nav-scope-tomorrow"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="nav-scope-completed"]')).toBeNull();

      // 2. 边界判据：再次打开设置，空库下把「明天」改为「有内容时显示」⇒ 0 条到期任务时关闭设置后侧栏必须收起
      await openSettingsViaAvatar(el);
      const reopenedSection = await selectSection(el, 'settings-group-smart-lists');
      const reopenedTomorrowTrigger = reopenedSection.querySelector<HTMLButtonElement>(
        '[data-testid="smart-list-visibility-tomorrow"]',
      );
      await act(async () => {
        reopenedTomorrowTrigger!.click();
      });
      const nonEmptyTomorrowOption = document.querySelector<HTMLButtonElement>(
        '[data-testid="smart-list-option-tomorrow-showIfNotEmpty"]',
      );
      expect(nonEmptyTomorrowOption).not.toBeNull();
      await act(async () => {
        nonEmptyTomorrowOption!.click();
      });
      const closeAgainBtn = el.querySelector<HTMLButtonElement>(
        '[data-testid="settings-sheet-close"]',
      );
      await act(async () => {
        closeAgainBtn!.click();
      });
      expect(el.querySelector('[data-testid="nav-scope-tomorrow"]')).toBeNull();

      const saved = loadSmartListConfig().entries;
      expect(saved.find((item) => item.key === 'tomorrow')?.visibility).toBe('showIfNotEmpty');
      expect(saved.find((item) => item.key === 'completed')?.visibility).toBe('hidden');
    } finally {
      cleanup();
    }
  });

  it('负例：localStorage 中智能清单偏好为损坏 JSON 或非法结构时安全回退默认三组，不抛错不白屏', async () => {
    localStorage.setItem('heyta.shell.smartList', '{broken-json');
    const { el, cleanup } = await mountApp('/app?settings=settings-group-smart-lists');
    try {
      const section = el.querySelector<HTMLElement>('#settings-group-smart-lists');
      expect(section?.hasAttribute('hidden')).toBe(false);
      expect(section?.querySelectorAll('[data-testid^="smart-list-row-"]')).toHaveLength(10);
      const closeBtn = el.querySelector<HTMLButtonElement>('[data-testid="settings-sheet-close"]');
      await act(async () => {
        closeBtn!.click();
      });
      expect(el.querySelector('[data-testid="nav-scope-today"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="nav-scope-next7Days"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="nav-scope-all"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="nav-scope-tomorrow"]')).toBeNull();
    } finally {
      cleanup();
    }
  });
});

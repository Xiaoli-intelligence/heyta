/**
 * 智能清单显示配置的语义钉子（#18）
 * ================================
 *
 * 覆盖：
 *   1. `normalizeSmartListConfig` 全集归并、三态 `visibility` 与旧版布尔 `visible` 双向兼容；
 *   2. `isSmartListEntryShown` / `visibleSmartListKeys` 在空与非空计数下的 `'showIfNotEmpty'` 裁决；
 *   3. `groupSmartListEntries` 三张卡片分组与 `setSmartListVisibility` / `moveSmartList` 不可变编辑。
 */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SMART_LIST_CONFIG,
  SMART_LIST_KEYS,
  SMART_LIST_META,
  getSmartListVisibility,
  groupSmartListEntries,
  isSmartListEntryShown,
  moveSmartList,
  normalizeSmartListConfig,
  setSmartListVisibility,
  setSmartListVisible,
  visibleSmartListKeys,
} from '../src/smart-list.js';

describe('normalizeSmartListConfig：全集、有顺序、无重复、兼容旧版布尔值', () => {
  it('空 / 坏值都回落默认（10 项全集、按声明顺序与默认三态）', () => {
    expect(normalizeSmartListConfig(undefined)).toEqual(DEFAULT_SMART_LIST_CONFIG);
    expect(normalizeSmartListConfig(null)).toEqual(DEFAULT_SMART_LIST_CONFIG);
    expect(normalizeSmartListConfig('nonsense')).toEqual(DEFAULT_SMART_LIST_CONFIG);
    expect(normalizeSmartListConfig(42)).toEqual(DEFAULT_SMART_LIST_CONFIG);
    expect(DEFAULT_SMART_LIST_CONFIG.entries.map((e) => e.key)).toEqual([...SMART_LIST_KEYS]);
  });

  it('认不出的 key 丢掉、重复只留第一次、同时兼容 visibility 与旧版 visible', () => {
    const config = normalizeSmartListConfig({
      entries: [
        { key: 'completed', visible: false },
        { key: 'bogus', visible: true },
        { key: 'completed', visible: true },
        { key: 'tomorrow', visibility: 'showIfNotEmpty' },
        { key: 'today', visible: 'yes' },
      ],
    });
    expect(config.entries.slice(0, 3).map((e) => e.key)).toEqual(['completed', 'tomorrow', 'today']);
    expect(config.entries).toHaveLength(SMART_LIST_KEYS.length);
    expect(getSmartListVisibility(config, 'completed')).toBe('hidden');
    expect(config.entries.find((e) => e.key === 'completed')?.visible).toBe(false);
    expect(getSmartListVisibility(config, 'tomorrow')).toBe('showIfNotEmpty');
    expect(config.entries.find((e) => e.key === 'tomorrow')?.visible).toBe(true);
    // 'yes' 既非合法三态也非布尔 ⇒ 回落该项默认档位
    expect(getSmartListVisibility(config, 'today')).toBe(SMART_LIST_META.today.defaultVisibility);
  });

  it('旧版 3 项 localStorage 升级时自动补齐新增项及其默认三态', () => {
    const config = normalizeSmartListConfig({
      entries: [
        { key: 'today', visible: true },
        { key: 'next7Days', visible: true },
        { key: 'completed', visible: false },
      ],
    });
    expect(config.entries.map((e) => e.key)).toEqual([
      'today',
      'next7Days',
      'completed',
      'tomorrow',
      'assignedToMe',
      'all',
      'tags',
      'filters',
      'abandoned',
      'trash',
    ]);
    expect(getSmartListVisibility(config, 'completed')).toBe('hidden');
    expect(getSmartListVisibility(config, 'tomorrow')).toBe('hidden');
    expect(getSmartListVisibility(config, 'assignedToMe')).toBe('showIfNotEmpty');
    expect(getSmartListVisibility(config, 'abandoned')).toBe('showIfNotEmpty');
  });

  it('接受裸数组形状', () => {
    const config = normalizeSmartListConfig([{ key: 'next7Days', visibility: 'hidden' }]);
    expect(config.entries[0]?.key).toBe('next7Days');
    expect(config.entries[0]?.visibility).toBe('hidden');
    expect(config.entries).toHaveLength(SMART_LIST_KEYS.length);
  });
});

describe('三态显隐裁决与分组', () => {
  it('isSmartListEntryShown 严格区分 show / showIfNotEmpty / hidden', () => {
    expect(isSmartListEntryShown({ visibility: 'show' }, 0)).toBe(true);
    expect(isSmartListEntryShown({ visibility: 'show' }, 3)).toBe(true);
    expect(isSmartListEntryShown({ visibility: 'showIfNotEmpty' }, 0)).toBe(false);
    expect(isSmartListEntryShown({ visibility: 'showIfNotEmpty' }, 1)).toBe(true);
    expect(isSmartListEntryShown({ visibility: 'hidden' }, 0)).toBe(false);
    expect(isSmartListEntryShown({ visibility: 'hidden' }, 9)).toBe(false);
  });

  it('visibleSmartListKeys 带 counts 时按真实条数过滤 showIfNotEmpty', () => {
    // 默认配置下：today/next7Days/all/tags/filters/completed/trash 为 show；
    // tomorrow 为 hidden；assignedToMe/abandoned 为 showIfNotEmpty。
    expect(
      visibleSmartListKeys(DEFAULT_SMART_LIST_CONFIG, {
        today: 0,
        tomorrow: 5,
        next7Days: 0,
        assignedToMe: 0,
        all: 0,
        tags: 0,
        filters: 0,
        completed: 0,
        abandoned: 0,
        trash: 0,
      }),
    ).toEqual(['today', 'next7Days', 'all', 'tags', 'filters', 'completed', 'trash']);

    expect(
      visibleSmartListKeys(DEFAULT_SMART_LIST_CONFIG, {
        all: 3,
        assignedToMe: 1,
        abandoned: 2,
      }),
    ).toEqual([
      'today',
      'next7Days',
      'assignedToMe',
      'all',
      'tags',
      'filters',
      'completed',
      'abandoned',
      'trash',
    ]);
  });

  it('setSmartListVisibility 与 setSmartListVisible 不改入参', () => {
    const base = DEFAULT_SMART_LIST_CONFIG;
    const withTomorrow = setSmartListVisibility(base, 'tomorrow', 'showIfNotEmpty');
    expect(getSmartListVisibility(base, 'tomorrow')).toBe('hidden');
    expect(getSmartListVisibility(withTomorrow, 'tomorrow')).toBe('showIfNotEmpty');

    const hiddenToday = setSmartListVisible(withTomorrow, 'today', false);
    expect(getSmartListVisibility(hiddenToday, 'today')).toBe('hidden');
  });

  it('groupSmartListEntries 按三张卡片划分且总条目数不丢不重', () => {
    const groups = groupSmartListEntries(DEFAULT_SMART_LIST_CONFIG);
    expect(groups.primary.map((e) => e.key)).toEqual([
      'today',
      'tomorrow',
      'next7Days',
      'assignedToMe',
      'all',
    ]);
    expect(groups.sections.map((e) => e.key)).toEqual(['tags', 'filters']);
    expect(groups.archive.map((e) => e.key)).toEqual(['completed', 'abandoned', 'trash']);
  });
});

describe('moveSmartList：上移 / 下移 / 两端不越界', () => {
  it('上移把第二项换到第一项', () => {
    const moved = moveSmartList(DEFAULT_SMART_LIST_CONFIG, 'tomorrow', 'up');
    expect(moved.entries.slice(0, 2).map((e) => e.key)).toEqual(['tomorrow', 'today']);
  });

  it('下移把第一项换到第二项', () => {
    const moved = moveSmartList(DEFAULT_SMART_LIST_CONFIG, 'today', 'down');
    expect(moved.entries.slice(0, 2).map((e) => e.key)).toEqual(['tomorrow', 'today']);
  });

  it('🔴 第一条上移 / 最后一条下移都不动（不绕排）', () => {
    expect(moveSmartList(DEFAULT_SMART_LIST_CONFIG, 'today', 'up')).toBe(DEFAULT_SMART_LIST_CONFIG);
    expect(moveSmartList(DEFAULT_SMART_LIST_CONFIG, 'trash', 'down')).toBe(DEFAULT_SMART_LIST_CONFIG);
  });
});

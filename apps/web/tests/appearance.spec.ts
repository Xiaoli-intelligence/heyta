import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE, saveAppearance } from '@heyta/design-system';
import { resolveHeytaUiTheme } from '@heyta/ui';
import { APPEARANCE_KEY, applyAppearance, loadAppearance, persistAppearance } from '../src/lib/appearance.js';

beforeEach(() => {
  localStorage.clear();
  applyAppearance(DEFAULT_APPEARANCE, 'light');
});

it('首帧只应用，旧的显式小字号、色系和强调色继续有效', () => {
  expect(loadAppearance().current).toEqual(DEFAULT_APPEARANCE);
  expect(localStorage.length).toBe(0);
  localStorage.setItem('heyta.fontScale', 'compact');
  localStorage.setItem('heyta.themePreset', 'warm');
  localStorage.setItem('heyta.accent', 'amber');
  expect(loadAppearance().current).toMatchObject({ scale: 'compact', preset: 'warm', accent: 'amber' });
  expect(localStorage.getItem(APPEARANCE_KEY)).toBeNull();
});

it('刷新恢复并保持 CSS 与共享组件一致，重置不残留覆盖也不清空方案', () => {
  const style = { density: 'comfortable', preset: 'mint', scale: 'large', accent: '#ffdd00', family: 'serif',
    leading: 'relaxed', corners: 'square' } as const;
  const next = saveAppearance({ current: style, saved: [] }, 'A')!;
  expect(persistAppearance(next)).toBe(true);
  expect(loadAppearance()).toEqual(next);
  const root = document.documentElement;
  for (const scheme of ['light', 'dark'] as const) {
    applyAppearance(style, scheme);
    const ui = resolveHeytaUiTheme({ scheme, appearance: style, systemFont: 'Songti SC' });
    expect(ui.preset).toBe('mint');
    expect(ui.rowDensity).toBe('comfortable');
    expect(ui.text.headline.fontSize).toBe(20);
    expect(root.style.getPropertyValue('--ht-nav-app-bar-title-size')).toBe('1.25rem');
    expect(ui.text['row-title'].fontFamily).toBe('Songti SC');
    expect(ui.text['row-title'].fontSize).toBe(20);
    expect(ui.text['row-title'].lineHeight).toBe(37);
    expect(ui.tokens['radius.md']).toBe(0);
    expect(root.style.getPropertyValue('--ht-color-primary')).toBe(ui.tokens['color.primary']);
    expect(root.style.getPropertyValue('--ht-font-sans')).toContain('serif');
    expect(root.style.getPropertyValue('--ht-line-height-normal')).toBe('1.75');
    expect(root.dataset['themePreset']).toBe('mint');
  }
  applyAppearance(DEFAULT_APPEARANCE, 'light');
  for (const key of ['color-primary', 'font-sans', 'radius-md', 'line-height-normal']) {
    expect(root.style.getPropertyValue('--ht-' + key)).toBe('');
  }
  expect(root.dataset['themePreset']).toBeUndefined();
  expect(loadAppearance().saved).toEqual(next.saved);
});

it('设备存储不可用时返回失败并允许继续预览', () => {
  const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('quota'); });
  try {
    expect(persistAppearance(loadAppearance())).toBe(false);
    applyAppearance({ ...DEFAULT_APPEARANCE, family: 'mono' }, 'light');
    expect(document.documentElement.style.getPropertyValue('--ht-font-sans')).toContain('mono');
  } finally {
    blocked.mockRestore();
  }
});

it('本机字体名按单个字体处理，逗号、引号和变量不会变成额外的 CSS', () => {
  const font = (localFont: string) => {
    applyAppearance({ ...DEFAULT_APPEARANCE, family: 'local', localFont }, 'light');
    return document.documentElement.style.getPropertyValue('--ht-font-sans');
  };
  expect(font('Songti SC')).toMatch(/^"Songti SC", .*sans-serif$/);
  expect(font('Fake", var(--x), "B')).toMatch(/^"Fake\\", var\(--x\), \\"B", /);
  expect(font('  ')).toBe('');
});

it('小字号保留辅助文字下限，大字号也覆盖导航，反复切换不叠乘', () => {
  const style = { ...DEFAULT_APPEARANCE, scale: 'compact' as const };
  for (const scale of ['compact', 'large', 'compact'] as const) applyAppearance({ ...style, scale }, 'dark');
  const ui = resolveHeytaUiTheme({ appearance: style, scheme: 'dark' });
  expect(ui.text['row-title'].fontSize).toBeCloseTo(14.08);
  expect(ui.text['body-sm'].fontSize).toBe(13);
  expect(ui.text['row-meta'].fontSize).toBe(12);
  expect(ui.text['tab-label'].fontSize).toBe(11);
  expect(document.documentElement.style.getPropertyValue('--ht-font-size-base')).toBe('0.88rem');
});

it('区块和提示标题默认使用中等字重，自定义外观保留层级', () => {
  for (const scheme of ['dark', 'light'] as const) {
    const theme = resolveHeytaUiTheme({ scheme, appearance: DEFAULT_APPEARANCE });
    expect(theme.text['section-title'].fontWeight).toBe('500');
    expect(theme.text.headline.fontWeight).toBe('500');
  }
});

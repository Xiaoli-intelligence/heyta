/**
 * #56 · 强调色（accent）：设备本地、只覆盖 primary 一族、主按钮文字逐档过 AA
 * =====================================================================
 *
 * 三件必须能红的事：
 *   1. `default` = **清空覆盖**（基准蓝白不被写死成另一套 inline 变量）；
 *   2. 每个强调色的 `--ht-color-on-primary` 与基色**实测对比度 ≥ 4.5:1**
 *      （亮暗两版各算一次 —— 琥珀/翠绿/天蓝偏亮，白字压不住）；
 *   3. 认不出的存储值回落 `default`（脏值不让界面变成一套没定义的颜色）。
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { ACCENTS, DEFAULT_APPEARANCE, accentSeed } from '@heyta/design-system';
import { loadAccent, saveAccent, ACCENT_STORAGE_KEY, type Accent } from '../src/lib/accent.js';
import { applyAppearance } from '../src/lib/appearance.js';

function applied(accent: Accent, theme: 'light' | 'dark') {
  applyAppearance({ ...DEFAULT_APPEARANCE, accent }, theme);
  return (key: string) => document.documentElement.style.getPropertyValue('--ht-color-' + key);
}

function rgbOf(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (m === null) throw new Error(`bad hex ${hex}`);
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

describe('#56 强调色', () => {
  beforeEach(() => {
    localStorage.clear();
    for (const name of [
      '--ht-color-primary',
      '--ht-color-primary-hover',
      '--ht-color-primary-active',
      '--ht-color-primary-subtle',
      '--ht-color-primary-subtle-hover',
      '--ht-color-on-primary',
    ]) {
      document.documentElement.style.removeProperty(name);
    }
  });

  it('清单含 default 且无重复', () => {
    expect(ACCENTS).toContain('default');
    expect(new Set(ACCENTS).size).toBe(ACCENTS.length);
  });

  it('default = 不覆盖任何变量', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(applied('default', theme)('primary')).toBe('');
    }
  });

  it('以实际写入的颜色验证按下、悬停和静止时的按钮文字对比度', () => {
    for (const accent of [...ACCENTS, '#fffaaa', '#101010'] as const) {
      if (accent === 'default') continue;
      for (const theme of ['light', 'dark'] as const) {
        const get = applied(accent, theme);
        for (const state of ['primary', 'primary-hover', 'primary-active']) {
          expect(contrast(get(state), get('on-primary'))).toBeGreaterThanOrEqual(4.5);
        }
        expect(get('primary-subtle')).not.toBe(get('primary-subtle-hover'));
        const direction = theme === 'dark' ? 1 : -1;
        expect(direction * (luminance(get('primary-hover')) - luminance(get('primary')))).toBeGreaterThan(0);
      }
    }
  });

  it('浅色主题按对比度加深琥珀色，暗色保留合格的色值，恢复默认时清空覆盖', () => {
    expect(luminance(applied('amber', 'light')('primary'))).toBeLessThan(luminance(accentSeed('amber', 'light')));
    expect(applied('amber', 'dark')('primary')).toBe(accentSeed('amber', 'dark'));
    const reset = applied('default', 'light');
    expect(reset('primary')).toBe('');
    expect(reset('on-primary')).toBe('');
  });

  it('存储：往返 + 脏值回落 default', () => {
    expect(loadAccent()).toBe('default');
    saveAccent('sky');
    expect(localStorage.getItem(ACCENT_STORAGE_KEY)).toBe('sky');
    expect(loadAccent()).toBe('sky');
    localStorage.setItem(ACCENT_STORAGE_KEY, 'neon-nonsense');
    expect(loadAccent()).toBe('default');
  });
});

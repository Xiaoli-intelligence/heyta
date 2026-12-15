import { describe, expect, it } from 'vitest';
import {
  ACCENTS, appearanceOverrides, appearanceTokens, DEFAULT_APPEARANCE,
  readAppearanceLibrary, removeAppearance, saveAppearance, SURFACES, type Appearance,
} from '../src/appearance.js';
import { contrast, parseColor } from '../src/css-tokens.js';

describe('本机主题快照', () => {
  it('同名、空名和失效选择不能覆盖已有方案，修改当前样式不会动快照', () => {
    const first = saveAppearance(readAppearanceLibrary(), '  夜读 ')!;
    const draft = { ...first, current: { ...first.current, preset: 'iris' as const } };
    expect(first.saved[0]?.name).toBe('夜读');
    expect(saveAppearance(draft, ' ')).toBeNull();
    expect(saveAppearance(draft, '夜读')).toBeNull();
    expect(saveAppearance(draft, '新主题', '已失效')).toBeNull();
    const copied = saveAppearance(draft, '白昼')!;
    expect(copied.saved.map(s => s.style.preset)).toEqual(['default', 'iris']);
    expect(saveAppearance(copied, '夜读', '白昼')).toBeNull();
    const updated = saveAppearance(copied, '鸢尾', '白昼')!;
    expect(readAppearanceLibrary(JSON.stringify(updated))).toEqual(updated);
    const removed = removeAppearance(updated, '鸢尾');
    expect(removed.selected).toBeUndefined();
    expect(removed.current.preset).toBe('iris');
    expect(removed.saved.map(s => s.name)).toEqual(['夜读']);
  });

  it('逐字段过滤坏值，不允许任意字体样式或 CSS，保留仍可用的主题', () => {
    expect(readAppearanceLibrary('{').current).toEqual(DEFAULT_APPEARANCE);
    const library = readAppearanceLibrary(JSON.stringify({
      selected: 'missing',
      current: { accent: 'url(external)', family: 'inherit', preset: 'mint', scale: -1 },
      saved: [null, {}, { name: '   ' }, { name: 'A', style: { corners: 'round' } }, { name: 'A', style: {} }],
    }));
    expect(library.selected).toBeUndefined();
    expect(library.current).toEqual({ ...DEFAULT_APPEARANCE, preset: 'mint' });
    expect(library.saved).toEqual([{ name: 'A', style: { ...DEFAULT_APPEARANCE, corners: 'round' } }]);
  });
});

describe('自选强调色与各表面', () => {
  const colors: Appearance['accent'][] = [...ACCENTS, '#000000', '#ffffff', '#ffff00', '#0000ff', '#888888', '#b250b5'];
  for (const theme of ['light', 'dark'] as const) {
    it.each(SURFACES)(theme + '/%s 链接、按钮及其交互态均可读', preset => {
      for (const accent of colors) {
        const style = { ...DEFAULT_APPEARANCE, preset, accent };
        const t = { ...appearanceTokens(style, theme), ...appearanceOverrides(style, theme) };
        for (const color of ['color.primary', 'color.primary-hover', 'color.primary-active'] as const) {
          for (const bg of ['color.on-primary', 'color.background', 'color.surface', 'color.surface-raised',
            'color.surface-sunken', 'color.surface-subtle'] as const) {
            expect(contrast(parseColor(t[color]), parseColor(t[bg])), [accent, color, bg].join('/'))
              .toBeGreaterThanOrEqual(4.5);
          }
        }
        expect(t['color.danger']).toBe(appearanceTokens(DEFAULT_APPEARANCE, theme)['color.danger']);
        expect(t['color.success']).toBe(appearanceTokens(DEFAULT_APPEARANCE, theme)['color.success']);
      }
    });
  }
});

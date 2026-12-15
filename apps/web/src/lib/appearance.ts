import {
  appearanceOverrides, cssVarName, tokensForTheme, DEFAULT_APPEARANCE, readAppearanceLibrary,
  type Appearance, type AppearanceLibrary, type ThemeName, type TokenName,
} from '@heyta/design-system';
import { loadAccent, saveAccent } from './accent.js';
import { loadFontScale, saveFontScale } from './font-scale.js';
import { applyTheme, applyThemePreset, rememberThemePreset, resolveInitialThemePreset } from './theme.js';

export const APPEARANCE_KEY = 'heyta.appearance';

export function loadAppearance(): AppearanceLibrary {
  const fallback = {
    ...DEFAULT_APPEARANCE, preset: resolveInitialThemePreset(), scale: loadFontScale(), accent: loadAccent(),
  };
  try {
    return readAppearanceLibrary(localStorage.getItem(APPEARANCE_KEY), fallback);
  } catch {
    return { current: fallback, saved: [] };
  }
}

export function persistAppearance({ current, saved, selected }: AppearanceLibrary): boolean {
  const { preset, scale, accent, ...extras } = current;
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ current: extras, saved, selected }));
    rememberThemePreset(preset);
    saveFontScale(scale);
    saveAccent(accent);
    return resolveInitialThemePreset() === preset && loadFontScale() === scale && loadAccent() === accent;
  } catch {
    return false;
  }
}

const families = {
  default: '',
  system: 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: 'ui-serif, Georgia, "Songti SC", "Noto Serif CJK SC", SimSun, serif',
  mono: 'var(--ht-font-mono)',
};

/** 字体名只作为一个带引号的 family，禁止拼接 CSS 列表或 var()。 */
function fontStack(style: Appearance): string {
  if (style.family !== 'local') return families[style.family];
  const name = style.localFont?.trim();
  if (!name || /[\u0000-\u001f\u007f]/u.test(name)) return '';
  const escaped = name.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  return `"${escaped}", ${tokensForTheme('light')['font.sans']}`;
}

let applied: string[] = [];

/** 首屏和交互走同一入口。只清理上次外观覆盖，保留分栏宽度等其他内联变量。 */
export function applyAppearance(style: Appearance, theme: ThemeName): void {
  applyTheme(theme);
  applyThemePreset(style.preset);
  const root = document.documentElement.style;
  for (const name of applied) root.removeProperty(name);
  applied = [];
  root.setProperty('--ht-font-sans', fontStack(style));
  for (const [token, value] of Object.entries(appearanceOverrides(style, theme))) {
    const name = cssVarName(token as TokenName);
    const css = typeof value === 'number' && !token.startsWith('line-height.') ? `${Number(value) / 16}rem` : String(value);
    root.setProperty(name, css);
    applied.push(name);
  }
}

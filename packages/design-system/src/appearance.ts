/** 外观只描述本机呈现。方案保存样式快照，明暗始终独立跟随设备偏好。 */
import { TOKEN_GROUPS } from './tokens.js';
import { contrast, parseColor } from './css-tokens.js';
import { PRESET_NAMES, tokensForTheme, type HeytaNativeTokens, type ThemeName } from './native.js';

export const SURFACES = ['default', ...PRESET_NAMES] as const;
export const FONT_SCALES = ['compact', 'standard', 'comfortable', 'large'] as const;
export const FONT_SCALE_RATIO = { compact: 0.88, standard: 1, comfortable: 1.12, large: 1.25 };
export const FAMILIES = ['default', 'system', 'serif', 'mono'] as const;
export const WEB_FAMILIES = [...FAMILIES, 'local'] as const;
export const CORNERS = ['square', 'standard', 'round'] as const;
export const ROW_DENSITIES = ['dense', 'comfortable'] as const;
export const LEADING = ['standard', 'relaxed'] as const;
export const ACCENTS = ['default', 'emerald', 'sky', 'amber'] as const;

export interface Appearance {
  readonly preset: typeof SURFACES[number];
  readonly scale: typeof FONT_SCALES[number];
  readonly family: typeof WEB_FAMILIES[number];
  readonly localFont?: string;
  readonly leading: typeof LEADING[number];
  readonly density: typeof ROW_DENSITIES[number];
  readonly corners: typeof CORNERS[number];
  readonly accent: typeof ACCENTS[number] | `#${string}`;
}

export const DEFAULT_APPEARANCE: Appearance = {
  preset: 'default', scale: 'standard', family: 'default', leading: 'standard',
  density: 'dense', corners: 'standard', accent: 'default',
};

export interface SavedAppearance {
  readonly name: string;
  readonly style: Appearance;
}

export interface AppearanceLibrary {
  readonly current: Appearance;
  readonly selected?: string;
  readonly saved: readonly SavedAppearance[];
}

export function isAccentHex(raw: unknown): raw is `#${string}` {
  return typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw);
}

function normalize(value: unknown): Appearance {
  const raw = (value ?? {}) as Partial<Appearance>;
  const choose = <T extends string>(values: readonly T[], input: unknown, fallback: T): T =>
    values.find((v) => v === input) ?? fallback;
  return {
    preset: choose(SURFACES, raw.preset, 'default'),
    scale: choose(FONT_SCALES, raw.scale, 'standard'),
    family: choose(WEB_FAMILIES, raw.family, 'default'),
    ...(raw.family === 'local' && typeof raw.localFont === 'string'
      ? { localFont: raw.localFont.trim() } : {}),
    leading: choose(LEADING, raw.leading, 'standard'),
    density: choose(ROW_DENSITIES, raw.density, 'dense'),
    corners: choose(CORNERS, raw.corners, 'standard'),
    accent: isAccentHex(raw.accent) ? raw.accent : choose(ACCENTS, raw.accent, 'default'),
  };
}

export function readAppearanceLibrary(json?: string | null, fallback = DEFAULT_APPEARANCE): AppearanceLibrary {
  const saved: SavedAppearance[] = [];
  let data: Partial<AppearanceLibrary> | null = null;
  try {
    data = JSON.parse(json ?? 'null') as Partial<AppearanceLibrary> | null;
  } catch {
    return { current: fallback, saved };
  }
  if (Array.isArray(data?.saved)) {
    for (const entry of data.saved) {
      const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
      if (!name || !entry.style || typeof entry.style !== 'object' || saved.some(s => s.name === name)) continue;
      saved.push({ name, style: normalize(entry.style) });
    }
  }
  const selected = saved.find(entry => entry.name === data?.selected)?.name;
  return { current: normalize({ ...fallback, ...data?.current }), saved, selected };
}

/** 同名不覆盖。指定 original 时只更新选中的快照，允许同时改名。 */
export function saveAppearance(
  library: AppearanceLibrary, draft: string, original?: string,
): AppearanceLibrary | null {
  const name = draft.trim();
  if (!name || library.saved.some(item => item.name === name && name !== original)) return null;
  const entry = { name, style: library.current };
  if (original === undefined) return { ...library, selected: name, saved: [...library.saved, entry] };
  if (!library.saved.some(item => item.name === original)) return null;
  return { ...library, selected: name, saved: library.saved.map(item => item.name === original ? entry : item) };
}

export function removeAppearance(library: AppearanceLibrary, name: string): AppearanceLibrary {
  const selected = library.selected === name ? undefined : library.selected;
  return { ...library, selected, saved: library.saved.filter(item => item.name !== name) };
}

export function appearanceTokens(style: Appearance, theme: ThemeName): HeytaNativeTokens {
  return tokensForTheme(theme, style.preset === 'default' ? undefined : style.preset);
}

export function accentSeed(accent: Appearance['accent'], theme: ThemeName): string {
  if (isAccentHex(accent)) return accent;
  const colors = tokensForTheme(theme);
  return colors[({
    default: 'color.primary', emerald: 'color.success', sky: 'color.info', amber: 'color.warning',
  } as const)[accent]];
}

function mix(from: string, to: string, amount: number): string {
  const end = parseColor(to);
  return '#' + parseColor(from).map((c, i) =>
    Math.round(c + (end[i]! - c) * amount).toString(16).padStart(2, '0'),
  ).join('');
}

/** 主色也用作链接。按明暗调整亮度，保证按钮、链接和交互态都能读。 */
function primaryOverrides(style: Appearance, theme: ThemeName, tokens: HeytaNativeTokens) {
  const seed = accentSeed(style.accent, theme);
  const ink = tokens['color.on-primary'];
  // 混向纯黑或纯白，避免极亮、极暗的自选色在按下时反向变灰。
  const toward = theme === 'dark' ? '#ffffff' : '#000000';
  const surfaces = [ink, tokens['color.background'], tokens['color.surface'],
    tokens['color.surface-raised'], tokens['color.surface-sunken'], tokens['color.surface-subtle']].map(parseColor);
  const meetsContrast = (value: string) => {
    const rgb = parseColor(value);
    return surfaces.every(bg => contrast(rgb, bg) >= 4.5);
  };
  if (style.accent === 'default' && meetsContrast(seed)) return {};
  let primary = seed;
  for (let step = 1; step <= 100 && !meetsContrast(primary); step++) {
    primary = mix(seed, toward, step / 100);
  }
  // 黑白端点无法再向外加深或提亮，给交互态预留两个可见的色阶。
  if (contrast(parseColor(primary), parseColor(toward)) < 1.12) {
    primary = mix(primary, ink, 0.16);
  }
  return {
    'color.primary': primary,
    'color.primary-hover': mix(primary, toward, 0.12),
    'color.primary-active': mix(primary, toward, 0.24),
    'color.primary-subtle': mix(tokens['color.surface'], primary, 0.10),
    'color.primary-subtle-hover': mix(tokens['color.surface'], primary, 0.18),
    'color.on-primary': ink,
    'color.calendar-day-off': primary,
  };
}

/** 语义字号包含导航标题和底栏文字。紧凑模式不继续缩小辅助字。 */
export function fontSizeOverrides(tokens: HeytaNativeTokens, ratio: number): Partial<HeytaNativeTokens> {
  if (ratio === 1) return {};
  const keys = [
    ...TOKEN_GROUPS['font-size'].map(size => `font-size.${size}` as const),
    'nav.app-bar-title-size', 'nav.tab-label-size',
  ] as const;
  return Object.fromEntries(keys.map(key => {
    const size = tokens[key];
    return [key, Math.max(size * ratio, Math.min(size, tokens['font-size.sm']))];
  }));
}

/** CSS 和原生组件共用同一组稀疏覆盖。圆形头像、胶囊、触控尺寸保持不变。 */
export function appearanceOverrides(style: Appearance, theme: ThemeName): Partial<HeytaNativeTokens> {
  const t = appearanceTokens(style, theme);
  const square = style.corners === 'square';
  const radius = style.corners === 'standard' ? {} : {
    'radius.sm': square ? t['radius.none'] : t['radius.md'],
    'radius.control': square ? t['radius.none'] : t['radius.lg'],
    'radius.md': square ? t['radius.none'] : t['radius.xl'],
    'radius.lg': square ? t['radius.sm'] : t['radius.dialog'],
    'radius.button': square ? t['radius.none'] : t['radius.dialog'],
    'radius.dialog': square ? t['radius.sm'] : t['radius.dialog'],
  };
  const leading = style.leading === 'standard' ? {} : {
    'line-height.normal': t['line-height.normal'] + 0.25,
    'line-height.relaxed': t['line-height.relaxed'] + 0.25,
  };
  return {
    ...primaryOverrides(style, theme, t), ...radius, ...leading,
    ...fontSizeOverrides(t, FONT_SCALE_RATIO[style.scale]),
  };
}

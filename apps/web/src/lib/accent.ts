/** 与旧版本共用设备键。主色与交互态统一由 design-system 解析。 */
import { ACCENTS, isAccentHex, type Appearance } from '@heyta/design-system';

export const ACCENT_STORAGE_KEY = 'heyta.accent';
export type Accent = Appearance['accent'];

/** 读强调色；认不出（脏值 / 旧版本 / 已删掉的档）一律回落 `default`。 */
export function loadAccent(): Accent {
  try {
    const raw = localStorage.getItem(ACCENT_STORAGE_KEY);
    if (isAccentHex(raw)) return raw;
    if (raw !== null && (ACCENTS as readonly string[]).includes(raw)) {
      return raw as Accent;
    }
  } catch {
    // 隐私模式：读不到就当没设过。
  }
  return 'default';
}

/** 记下用户选的强调色。写不上不致命（隐私模式）。 */
export function saveAccent(accent: Accent): void {
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    // 存不上不影响本次生效。
  }
}

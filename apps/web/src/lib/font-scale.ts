/** 兼容已有本机字号键。字号计算统一由设计系统负责。 */
import { FONT_SCALES, type Appearance } from '@heyta/design-system';

const STORAGE_KEY = 'heyta.fontScale';
export type FontScale = Appearance['scale'];

export function loadFontScale(): FontScale {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null && (FONT_SCALES as readonly string[]).includes(raw)) {
      return raw as FontScale;
    }
  } catch {
    /* 隐私模式 / 存储不可用时退回默认 */
  }
  return 'standard';
}

export function saveFontScale(scale: FontScale): void {
  try {
    localStorage.setItem(STORAGE_KEY, scale);
  } catch {
    /* ignore */
  }
}

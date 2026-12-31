/**
 * 落定 / Settle 品牌字标。
 *
 * 字标文字来自 i18n 的 `common.brand`，中文页显示「落定」、英文页显示「Settle」。
 * 用 HTML 文本而不是手绘 SVG 路径：品牌换名时字标与全站文案同源，
 * 不需要再维护一套只属于落地页的字形几何。
 */
import { useI18n } from '@heyta/i18n/provider';

export function BrandMark() {
  const { t } = useI18n();
  return (
    <span className="lp-brand__wordmark" aria-hidden="true">
      {t('common.brand')}
    </span>
  );
}

/**
 * 落定 / Settle 品牌字标。
 *
 * 字标文字来自 i18n 的 `common.brand`，中文页显示「落定」、英文页显示「Settle」。
 * 用 HTML 文本而不是手绘 SVG 路径：品牌换名时字标与全站文案同源，
 * 不需要再维护一套只属于落地页的字形几何。
 */
import {
  BRAND_MARK_CANVAS,
  BRAND_MARK_RADIUS,
  BRAND_MARK_SAFE,
  brandMarkElements,
  cssVar,
  tokensForTheme,
} from '@heyta/design-system';
import { useI18n } from '@heyta/i18n/provider';

const ink = tokensForTheme('light')['color.on-primary'];
const elements = brandMarkElements(BRAND_MARK_SAFE);

export function BrandMark() {
  const { t } = useI18n();
  return (
    <>
      <svg
        className="lp-brand__icon"
        viewBox={`0 0 ${BRAND_MARK_CANVAS} ${BRAND_MARK_CANVAS}`}
        aria-hidden="true"
      >
        <rect width={BRAND_MARK_CANVAS} height={BRAND_MARK_CANVAS} rx={BRAND_MARK_RADIUS} fill={cssVar('color.brand-plate')} />
        {elements.map(({ tag: Shape, attrs, accent }, index) => (
          <Shape key={index} {...attrs} fill={accent ? cssVar('color.brand-highlight') : ink} />
        ))}
      </svg>
      <span className="lp-brand__wordmark" aria-hidden="true">{t('common.brand')}</span>
    </>
  );
}

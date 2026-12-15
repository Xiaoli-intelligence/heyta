/**
 * @heyta/design-system
 *
 * heyta 的设计变量唯一事实源（蓝白色系）。
 *
 * 消费方式：
 *
 * ```ts
 * // 1. 引入 token 变量与基线样式（只在应用入口做一次）
 * import '@heyta/design-system/tokens.css';
 * import '@heyta/design-system/reset.css';
 *
 * // 2. 组件里**永远不要**写裸值
 * import { cssVar } from '@heyta/design-system';
 * const style = { color: cssVar('color.foreground') };   // ✅ 类型安全
 * const bad = { color: '#0f172a' };                      // ❌ 检查器会拦
 * ```
 *
 * 为什么要有这个包，而不是让 app 直接写 CSS 变量：
 *   CSS 变量在 TS 里无类型，写错名字不会报错，只会在浏览器里静默失效。
 *   把 token 名做成数据后，拼错会在**编译期**失败。
 */

export {
  TOKEN_GROUPS,
  AA_PAIRS,
  GRAPHIC_PAIRS,
  CATEGORY_SLOT_TOKENS,
  CATEGORY_SLOT_TOKEN_BY_SLOT,
  HEAT_TOKENS,
  UNSET_CATEGORY_TOKEN,
  cssVar,
  cssVarName,
  allTokenNames,
} from './tokens.js';

export type { TokenGroup, TokenName } from './tokens.js';

// ── React Native ──────────────────────────────────────────────
// RN 没有 var()/层叠，因此不能复用 cssVar()：它需要的是**展开后的字面值**
// 加一套显式的主题解析。数据来自同一份 tokens.css，与 Web/Swift/ArkTS 同源。
export {
  THEME_NAMES,
  PRESET_NAMES,
  lightTokens,
  darkTokens,
  presetTokens,
  reducedMotionTokens,
  reducedTransparencyLightTokens,
  reducedTransparencyDarkTokens,
  resolveThemeName,
  tokensForTheme,
  resolveNativeTokens,
} from './native.js';
export type { HeytaNativeTokens, PresetName, ThemeName, ColorSchemeLike } from './native.js';

// CSS → RN 的值归一化。
// tokens.css 是唯一事实源，但**有一部分值只在 CSS 里合法**（字体栈 /
// box-shadow / cubic-bezier），原样塞给 RN 会"不报错但画错"。这里是转换层，
// 纯函数、不依赖 RN，所以能单测、也能同时服务 iOS/Android/鸿蒙。
export {
  resolveFontFamily,
  parseCssColor,
  parseCssShadow,
  parseCubicBezier,
  assertDurationMs,
  resolveLineHeight,
  resolveTracking,
} from './native-values.js';
export type { RnShadow, CubicBezier } from './native-values.js';

// 语义文字样式（Apple semantic typography）。
// 把"字号 + 字重 + 行高 + 字距"作为一个整体命名，组件只说"这是 row-title"，
// 不说四个数字 —— 否则同一段文字在不同界面必然漂移，且没有任何一处会报错。
// 它只**组合**已有 token，不引入新取值，因此不构成第二个事实源。
export { TEXT_STYLES, resolveTextStyle, resolveAllTextStyles } from './typography.js';
export {
  TYPE_ROLE,
  TYPE_ROLE_NAMES,
  TYPE_ROLE_CONTENT,
  TYPE_ROLE_CONTENT_NAMES,
} from './type-roles.js';
export type { TypeRole, ContentTypeRole } from './type-roles.js';
export { SPACING_ROLE, SPACING_ROLE_ORDER } from './spacing-roles.js';
export type { SpacingRole } from './spacing-roles.js';

// 页面留白（`screen.gutter`）的**唯一解析入口**。
// Web 侧靠 tokens.css 的 media query 就地覆盖同名变量；原生侧靠这里的阶梯表。
// 两端共用 SCREEN_GUTTER_STEPS —— 外壳不许再写 `? 0`，也不许在消费点自己比宽度。
export {
  SCREEN_GUTTER_STEPS,
  resolveScreenGutter,
  withResolvedScreenGutter,
  type ScreenGutterStep,
} from './screen-gutter.js';

// 图标尺寸的数值形态（lucide 的 size prop 需要 SVG 属性数字，CSS 变量帮不上）。
// 视图住在 L0 内部（宿主直接拿表建视图被 check:theme 的 R3 禁止）。
export { ICON_SIZE, type IconSizeName } from './icon-size.js';
// JPEG 铺底色：canvas 2D 不解析 `var()`，所以它只能是字面量；取值住 L0，视图层只引用。
export { JPEG_MATTE_COLOR } from './format-matte.js';
export { ASSISTANT_MARK_PATH, ASSISTANT_MARK_VIEWBOX } from './assistant-mark.js';

// 品牌 mark 的**几何真源**（一份「h」，各端图标都从它栅格化）。
// 动机是实测出的两种失效：手抄一份路径数据（落地页 favicon 与 PWA 图标曾是两枚
// 不同的 mark），或用脚手架默认图（Android 的 ic_launcher 曾是 React Native 模板）。
// 🔴 这里只有几何、没有颜色 —— 颜色由调用方从 token 传进来，不构成第二份配色表。
export {
  BRAND_MARK_CANVAS,
  BRAND_MARK_RADIUS,
  BRAND_MARK_SAFE,
  BRAND_MARK_PWA_SAFE,
  BRAND_MARK_ANDROID_SAFE,
  brandMarkRects,
  brandMarkSvg,
  brandMarkCircleSvg,
  brandMarkGlyphSvg,
  brandMarkElements,
  brandMarkGlyphMarkup,
} from './brand-mark.js';
export type { BrandMarkOptions, BrandMarkTransform } from './brand-mark.js';
export type { TextStyleName, TextStyleSpec, RnTextStyle } from './typography.js';

/**
 * tokens.css 的**读取层**。
 *
 * 为什么把它导出来：`scripts/gen-app-icons.mjs` 与 `scripts/gen-boot-splash.mjs`
 * 要把 token 的字面 CSS 值搬到"运行时读不到 tokens.css"的地方（内联在 HTML 里的
 * 首屏样式、Android 主题项）。那些搬运**不许自带一份解析器** —— 自写正则读
 * tokens.css 就是第二个事实源，而它坏的方式是"静默搬错值"，不是报错。
 * 用这里这份，等于和生成 Swift/ArkTS 产物走的是同一个解析器。
 */
export { extractVars, extractReducedMotion, resolveAllVars } from './css-tokens.js';

// 任务行的**形状契约**（一行用哪些 token / 哪条语义文字样式）。
// 🔴 它只**登记**已有取值，不引入新取值 —— 但它让"共享的 RN 行"与
// "落地页的 DOM 复刻件"能从**同一份**形状派生，而不是各抄一组字号与间距。
// 动机与那次实测漂移（勾选框 20 vs 22px、标题 sm vs base）见该文件头。
export { TASK_ROW_SHAPE, TASK_ROW_TEXT } from './task-row-shape.js';
export { CHOICE_ROW_SHAPE, CHOICE_ROW_TEXT } from './choice-row-shape.js';

/**
 * Apple 弹簧参数（`motion.spring-*`）→ 二阶系统物理三件套。
 *
 * 🔴 与 token **同源**：`tokens.css` §3c 定义的是「阻尼比 ζ + 响应」，
 * 而 Web 的 Motion 与 RN 的 `Animated.spring` 都只认 `stiffness/damping/mass`，
 * 中间这一层换算就该住在这里 —— 否则每个消费方都要抄一份式子（第二个权威）。
 *
 * 它**曾经**有两份逐字相同的实现（`apps/landing/src/lib/motion.ts` 的
 * `toSpringOptions` 与 `packages/ui/src/overlay/spring-physics.ts` 的
 * `toSpringConfig`），两边靠各自的测试钉同一条恒等式，但设计系统改公式时
 * **不会有任何一处报错**。现已收敛到这里，两份都改为 import。
 *
 * ⚠️ 这里只有**数学映射**，没有语义档位：`packages/ui` 的 `SpringPreset`
 * （move / sheet / rotation）是 RN 侧的消费约定，不在此处。
 */
export { toSpringPhysics, type SpringPhysics } from './spring-physics.js';

export * from './appearance.js';

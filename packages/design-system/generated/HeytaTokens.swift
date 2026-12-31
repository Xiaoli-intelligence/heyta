// HeytaTokens.swift
// ────────────────────────────────────────────────────────────
// HeytaTokens — heyta 设计系统原生常量
//
// ⚠️ 本文件由生成器产出，请勿手动编辑。
//    唯一事实源：packages/design-system/src/tokens.css
//    重新生成：pnpm --filter @heyta/design-system run generate
//
// 从 tokens.css 解析并**展开**所有 CSS 变量引用：产物里没有悬空引用，
// 全部是可直接使用的具体值。手改本文件会在下次生成时被覆盖，
// 而且会绕过 tokens.css 的对比度测试（AGENTS.md §5）。
//
// 主题：Light 是完整集合；Dark 只含 tokens.css 里 [data-theme='dark']
//       显式覆盖的 token，其余请在运行时回退到 Light。
//
// 减少动效：tokens.css 的 @media (prefers-reduced-motion: reduce) 单独导出为
//       ReducedMotion（时长压到 1ms）。CSS 媒体查询在原生不存在 ——
//       **两端都必须在运行时读取系统辅助功能设置**并在开启时用
//       ReducedMotion 覆盖 Light 的 duration 常量，而不是忽略 Media Query。
//       iOS/SwiftUI: @Environment(\.accessibilityReduceMotion)
//       HarmonyOS:   accessibility.isReduceMotionEnabled（或等价设置项）
//
// 以下 token 没有忠实的原生等价物，已原样导出为字符串：
//   - font.sans: CSS 字体栈不是原生端的字体选择方式；原样导出仅作参考，请配置等价系统字体（iOS: SF Pro / PingFang SC，HarmonyOS: HarmonyOS Sans）。
//   - font.mono: CSS 字体栈不是原生端的字体选择方式；原样导出仅作参考，请配置等价系统字体（iOS: SF Pro / PingFang SC，HarmonyOS: HarmonyOS Sans）。
//   - font.admin: CSS 字体栈不是原生端的字体选择方式；原样导出仅作参考，请配置等价系统字体（iOS: SF Pro / PingFang SC，HarmonyOS: HarmonyOS Sans）。
//   - font.admin-mono: CSS 字体栈不是原生端的字体选择方式；原样导出仅作参考，请配置等价系统字体（iOS: SF Pro / PingFang SC，HarmonyOS: HarmonyOS Sans）。
//   - font.wordmark: CSS 字体栈不是原生端的字体选择方式；原样导出仅作参考，请配置等价系统字体（iOS: SF Pro / PingFang SC，HarmonyOS: HarmonyOS Sans）。
//   - shadow.none: box-shadow 是 CSS 复合语法，与 SwiftUI / ArkUI 的阴影模型不同；已原样导出，需各端自行构造（偏移 / 模糊 / 颜色）。
//   - shadow.sm: box-shadow 是 CSS 复合语法，与 SwiftUI / ArkUI 的阴影模型不同；已原样导出，需各端自行构造（偏移 / 模糊 / 颜色）。
//   - shadow.md: box-shadow 是 CSS 复合语法，与 SwiftUI / ArkUI 的阴影模型不同；已原样导出，需各端自行构造（偏移 / 模糊 / 颜色）。
//   - shadow.lg: box-shadow 是 CSS 复合语法，与 SwiftUI / ArkUI 的阴影模型不同；已原样导出，需各端自行构造（偏移 / 模糊 / 颜色）。
//   - shadow.xl: box-shadow 是 CSS 复合语法，与 SwiftUI / ArkUI 的阴影模型不同；已原样导出，需各端自行构造（偏移 / 模糊 / 颜色）。
//   - shadow.focus: box-shadow 是 CSS 复合语法，与 SwiftUI / ArkUI 的阴影模型不同；已原样导出，需各端自行构造（偏移 / 模糊 / 颜色）。
//   - shadow.card: box-shadow 是 CSS 复合语法，与 SwiftUI / ArkUI 的阴影模型不同；已原样导出，需各端自行构造（偏移 / 模糊 / 颜色）。
//   - ease.standard: cubic-bezier 是 CSS 时序函数，SwiftUI / ArkUI 没有同名类型；已导出控制点，需各端自行映射为动画曲线。
//   - ease.enter: cubic-bezier 是 CSS 时序函数，SwiftUI / ArkUI 没有同名类型；已导出控制点，需各端自行映射为动画曲线。
//   - ease.exit: cubic-bezier 是 CSS 时序函数，SwiftUI / ArkUI 没有同名类型；已导出控制点，需各端自行映射为动画曲线。
//   - ease.spring: cubic-bezier 是 CSS 时序函数，SwiftUI / ArkUI 没有同名类型；已导出控制点，需各端自行映射为动画曲线。
//   - layout.prose-max: 相对单位依赖当前字号，无法换算为原生数值常量；已原样导出为字符串。
//   - tracking.display: 🔴 导出的是**比例**（em），不是点数。RN 的 letterSpacing、SwiftUI 的 .tracking()、ArkTS 的 letterSpacing 都要的是点值，必须按 `比例 × 字号` 换算（见 native-values.ts 的 resolveTracking）。直接把比例当点用会让字距小到等于没有，且两端都不报错。
//   - tracking.title: 🔴 导出的是**比例**（em），不是点数。RN 的 letterSpacing、SwiftUI 的 .tracking()、ArkTS 的 letterSpacing 都要的是点值，必须按 `比例 × 字号` 换算（见 native-values.ts 的 resolveTracking）。直接把比例当点用会让字距小到等于没有，且两端都不报错。
//   - tracking.body: 🔴 导出的是**比例**（em），不是点数。RN 的 letterSpacing、SwiftUI 的 .tracking()、ArkTS 的 letterSpacing 都要的是点值，必须按 `比例 × 字号` 换算（见 native-values.ts 的 resolveTracking）。直接把比例当点用会让字距小到等于没有，且两端都不报错。
//   - tracking.caption: 🔴 导出的是**比例**（em），不是点数。RN 的 letterSpacing、SwiftUI 的 .tracking()、ArkTS 的 letterSpacing 都要的是点值，必须按 `比例 × 字号` 换算（见 native-values.ts 的 resolveTracking）。直接把比例当点用会让字距小到等于没有，且两端都不报错。
// ────────────────────────────────────────────────────────────

enum HeytaTokens {
  // SECTION: Light
  enum Light {
    static let colorBrandPlate: String = "#2459ee"
    static let colorBrandHighlight: String = "#ffdc58"
    static let colorPrimary: String = "#2563eb"
    static let colorPrimaryHover: String = "#1d4ed8"
    static let colorPrimaryActive: String = "#1e40af"
    static let colorPrimarySubtle: String = "#eff6ff"
    static let colorPrimarySubtleHover: String = "#dbeafe"
    static let colorOnPrimary: String = "#ffffff"
    static let colorBackground: String = "#f1f5f9"
    static let colorSurface: String = "#ffffff"
    static let colorSurfaceSubtle: String = "#f8fafc"
    static let colorSurfaceRaised: String = "#ffffff"
    static let colorSurfaceSunken: String = "#f1f5f9"
    static let colorGroupedBackground: String = "#f2f2f7"
    static let colorForeground: String = "#0f172a"
    static let colorForegroundMuted: String = "#475569"
    static let colorForegroundSubtle: String = "#57677d"
    static let colorForegroundInverse: String = "#ffffff"
    static let colorBorder: String = "#e2e8f0"
    static let colorBorderStrong: String = "#cbd5e1"
    static let colorBorderSubtle: String = "#f1f5f9"
    static let colorRing: String = "#2563eb"
    static let colorHover: String = "#f1f5f9"
    static let colorActive: String = "#e2e8f0"
    static let colorDisabledBg: String = "#f1f5f9"
    static let colorDisabledFg: String = "#94a3b8"
    static let colorSuccess: String = "#059669"
    static let colorSuccessStrong: String = "#047857"
    static let colorSuccessSubtle: String = "#ecfdf5"
    static let colorWarning: String = "#d97706"
    static let colorWarningStrong: String = "#b45309"
    static let colorWarningSubtle: String = "#fffbeb"
    static let colorDanger: String = "#dc2626"
    static let colorDangerStrong: String = "#b91c1c"
    static let colorDangerSubtle: String = "#fef2f2"
    static let colorOnDanger: String = "#ffffff"
    static let colorInfo: String = "#0284c7"
    static let colorInfoStrong: String = "#0369a1"
    static let colorInfoSubtle: String = "#f0f9ff"
    static let colorAdminRailSurface: String = "#16191f"
    static let colorAdminRailForeground: String = "#f8fafc"
    static let colorAdminRailMuted: String = "#a8b2c1"
    static let colorAdminRailSubtle: String = "#8893a4"
    static let colorAdminRailHover: String = "#22262f"
    static let colorAdminRailActive: String = "#333a46"
    static let colorAdminRailBorder: String = "#3a424f"
    static let colorFileDoc: String = "#2563eb"
    static let colorFileSheet: String = "#059669"
    static let colorFileSlide: String = "#d97706"
    static let colorFilePdf: String = "#dc2626"
    static let colorFileMedia: String = "#a21caf"
    static let colorFileCode: String = "#0e7490"
    static let colorFileGeneric: String = "#475569"
    static let colorCalendarDayOff: String = "#2563eb"
    static let colorCalendarDayWork: String = "#475569"
    static let colorWeekend: String = "#dc2626"
    static let colorCalendarWeekendSurface: String = "#f1f5f9"
    static let colorCalendarWeekendBorder: String = "#cbd5e1"
    static let colorQuadrant1: String = "#dc2626"
    static let colorQuadrant1Subtle: String = "#fef2f2"
    static let colorQuadrant2: String = "#2563eb"
    static let colorQuadrant2Subtle: String = "#eff6ff"
    static let colorQuadrant3: String = "#b45309"
    static let colorQuadrant3Subtle: String = "#fffbeb"
    static let colorQuadrant4: String = "#64748b"
    static let colorQuadrant4Subtle: String = "#f1f5f9"
    static let colorPriorityHigh: String = "#dc2626"
    static let colorPriorityMedium: String = "#b45309"
    static let colorPriorityLow: String = "#0284c7"
    static let colorPriorityNone: String = "#64748b"
    static let colorHeat0: String = "#e2e8f0"
    static let colorHeat1: String = "#bfdbfe"
    static let colorHeat2: String = "#93c5fd"
    static let colorHeat3: String = "#3b82f6"
    static let colorHeat4: String = "#1d4ed8"
    static let colorCategory1: String = "#991b1b"
    static let colorCategory2: String = "#ea580c"
    static let colorCategory3: String = "#16a34a"
    static let colorCategory4: String = "#0d9488"
    static let colorCategory5: String = "#0e7490"
    static let colorCategory6: String = "#1d4ed8"
    static let colorCategory7: String = "#a21caf"
    static let colorCategory8: String = "#be185d"
    static let colorMilestoneCheckin: String = "#2563eb"
    static let colorMilestoneFocus: String = "#a21caf"
    static let colorMilestoneTasks: String = "#059669"
    static let colorMilestoneDays: String = "#d97706"
    static let colorFocusWork: String = "#2563eb"
    static let colorFocusBreak: String = "#059669"
    static let colorOverlay: String = "#0f172a80"
    static let space0: Double = 0  // px
    static let space1: Double = 4  // px
    static let space2: Double = 8  // px
    static let space3: Double = 12  // px
    static let space4: Double = 16  // px
    static let space5: Double = 20  // px
    static let space6: Double = 24  // px
    static let space8: Double = 32  // px
    static let space10: Double = 40  // px
    static let space12: Double = 48  // px
    static let space16: Double = 64  // px
    static let fontSize2xs: Double = 11  // px
    static let fontSizeXs: Double = 12  // px
    static let fontSizeMd: Double = 13  // px
    static let fontSizeSm: Double = 14  // px
    static let fontSizeBase: Double = 16  // px
    static let fontSizeLg: Double = 18  // px
    static let fontSizeXl: Double = 20  // px
    static let fontSize2xl: Double = 24  // px
    static let fontSize3xl: Double = 30  // px
    static let fontSize4xl: Double = 36  // px
    static let fontSize5xl: Double = 72  // px
    static let fontWeightRegular: Double = 400
    static let fontWeightMedium: Double = 500
    static let fontWeightSemibold: Double = 600
    static let fontWeightBold: Double = 700
    static let lineHeightTight: Double = 1.25
    static let lineHeightNormal: Double = 1.5
    static let lineHeightRelaxed: Double = 1.6
    static let fontSans: String = "'HarmonyOS_Sans_SC', 'PingFang SC', 'Microsoft YaHei', system-ui, -apple-system, BlinkMacSystemFont, 'Helvetica Neue', 'Segoe UI', sans-serif"
    static let fontMono: String = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    static let fontAdmin: String = "'DM Sans Variable', 'DM Sans', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, -apple-system, sans-serif"
    static let fontAdminMono: String = "'DM Mono', ui-monospace, 'SF Mono', 'JetBrains Mono', monospace"
    static let fontWordmark: String = "'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif"
    static let radiusNone: Double = 0  // px
    static let radiusSm: Double = 2  // px
    static let radiusControl: Double = 4  // px
    static let radiusMd: Double = 4  // px
    static let radiusLg: Double = 6  // px
    static let radiusXl: Double = 8  // px
    static let radiusButton: Double = 4  // px
    static let radiusDialog: Double = 8  // px
    static let radiusFull: Double = 9999  // px
    static let shadowNone: String = "none"
    static let shadowSm: String = "0 1px 1px rgb(15 23 42 / 0.02)"
    static let shadowMd: String = "0 1px 2px rgb(15 23 42 / 0.03)"
    static let shadowLg: String = "0 2px 8px rgb(15 23 42 / 0.05)"
    static let shadowXl: String = "0 6px 18px rgb(15 23 42 / 0.06)"
    static let shadowFocus: String = "0 0 0 3px rgb(37 99 235 / 0.25)"
    static let shadowCard: String = "none"
    static let durationInstant: Double = 80  // ms
    static let durationFast: Double = 150  // ms
    static let durationNormal: Double = 200  // ms
    static let durationSlow: Double = 300  // ms
    static let durationExit: Double = 140  // ms
    static let durationPress: Double = 100  // ms
    static let durationSplashEnter: Double = 420  // ms
    static let durationSplashStagger: Double = 90  // ms
    static let durationSplashHold: Double = 200  // ms
    static let durationSplashExit: Double = 260  // ms
    static let easeStandard: String = "cubic-bezier(0.2, 0, 0.2, 1)"
    static let easeEnter: String = "cubic-bezier(0, 0, 0.2, 1)"
    static let easeExit: String = "cubic-bezier(0.4, 0, 1, 1)"
    static let easeSpring: String = "cubic-bezier(0.34, 1.56, 0.64, 1)"
    static let zBase: Double = 0
    static let zSticky: Double = 100
    static let zDropdown: Double = 200
    static let zOverlay: Double = 300
    static let zModal: Double = 400
    static let zPopover: Double = 500
    static let zModalCommitment: Double = 550
    static let zToast: Double = 600
    static let zTooltip: Double = 700
    static let zSplash: Double = 900
    static let iconXs: Double = 14  // px
    static let iconSm: Double = 16  // px
    static let iconMd: Double = 20  // px
    static let iconLg: Double = 24  // px
    static let iconXl: Double = 32  // px
    static let touchTargetMin: Double = 44  // px
    static let focusRingWidth: Double = 2  // px
    static let focusRingOffset: Double = 1  // px
    static let layoutRailWidth: Double = 64  // px
    static let layoutSidebarWidth: Double = 240  // px
    static let layoutSidebarMinWidth: Double = 192  // px
    static let layoutSidebarMaxWidth: Double = 416  // px
    static let layoutHeaderHeight: Double = 56  // px
    static let layoutContentMax: Double = 1200  // px
    static let layoutReportMax: Double = 960  // px
    static let layoutDetailWidth: Double = 352  // px
    static let layoutDetailMinWidth: Double = 288  // px
    static let layoutDetailMaxWidth: Double = 480  // px
    static let layoutPopoverWidth: Double = 400  // px
    static let layoutPopoverExpandedWidth: Double = 512  // px
    static let layoutPopoverMinHeight: Double = 280  // px
    static let layoutPopoverMaxHeight: Double = 512  // px
    static let layoutProseMax: String = "65ch"
    static let layoutProseMaxWide: Double = 768  // px
    static let layoutQuadrantMinHeight: Double = 192  // px
    static let layoutPanelMaxHeight: Double = 384  // px
    static let layoutSplashMark: Double = 96  // px
    static let layoutTwoColumnMin: Double = 768  // px
    static let layoutInputMin: Double = 224  // px
    static let layoutModalMax: Double = 640  // px
    static let layoutFormLabelWidth: Double = 96  // px
    static let borderWidthHairline: Double = 0.5  // px
    static let borderWidthThin: Double = 1  // px
    static let borderWidthThick: Double = 2  // px
    static let navTabBarHeight: Double = 64  // px
    static let navTabIconSize: Double = 24  // px
    static let navTabLabelSize: Double = 11  // px
    static let navTabItemMinWidth: Double = 64  // px
    static let navTabIndicatorInset: Double = 4  // px
    static let navTabIndicatorWidth: Double = 20  // px
    static let navTabIndicatorHeight: Double = 3  // px
    static let navAppBarHeight: Double = 56  // px
    static let navAppBarTitleSize: Double = 16  // px
    static let navSafeTopMin: Double = 20  // px
    static let navSafeBottomMin: Double = 8  // px
    static let screenGutter: Double = 16  // px
    static let screenGutterMd: Double = 24  // px
    static let screenGutterLg: Double = 32  // px
    static let screenSectionGap: Double = 24  // px
    static let screenBottomInset: Double = 88  // px
    static let sizeCheckbox: Double = 18  // px
    static let sizeRowMinHeight: Double = 60  // px
    static let sizeSwipeAction: Double = 72  // px
    static let sizeAvatarSm: Double = 24  // px
    static let sizeAvatarMd: Double = 32  // px
    static let sizeAvatarLg: Double = 40  // px
    static let sizeFab: Double = 56  // px
    static let sizeChipHeight: Double = 28  // px
    static let sizeChipPaddingX: Double = 10  // px
    static let sizeCapturePanelMaxWidth: Double = 768  // px
    static let sizeDividerInset: Double = 52  // px
    static let sizeBadgeMinWidth: Double = 18  // px
    static let sizeBadgeHeight: Double = 18  // px
    static let sizeBadgeDot: Double = 8  // px
    static let sizeBadgeRing: Double = 2  // px
    static let sizeFieldHeight: Double = 44  // px
    static let sizeFieldPaddingX: Double = 12  // px
    static let sizeProgressHeight: Double = 6  // px
    static let sizeGrabberWidth: Double = 36  // px
    static let sizeGrabberHeight: Double = 5  // px
    static let sizeFocusRing: Double = 256  // px
    static let sizeFocusRingStroke: Double = 10  // px
    static let sizeAdminRail: Double = 256  // px
    static let sizeAdminRailCollapsed: Double = 64  // px
    static let sizeAdminContentMax: Double = 1400  // px
    static let sizeAdminSheet: Double = 544  // px
    static let trackingDisplay: Double = -0.022  // em-ratio
    static let trackingTitle: Double = -0.019  // em-ratio
    static let trackingBody: Double = -0.011  // em-ratio
    static let trackingCaption: Double = 0.006  // em-ratio
    static let motionSpringDampingDefault: Double = 1
    static let motionSpringDampingMomentum: Double = 0.8
    static let motionSpringResponseMove: Double = 0.4
    static let motionSpringResponseSheet: Double = 0.3
    static let motionSpringResponseRotation: Double = 0.4
    static let motionPressScale: Double = 0.95
    static let motionDecelerationRate: Double = 0.998
    static let motionRubberBandConstant: Double = 0.55
    static let gestureHysteresis: Double = 10  // px
    static let gestureHitSlop: Double = 10  // px
    static let statePressedOpacity: Double = 0.08
    static let stateHoverOpacity: Double = 0.04
    static let stateDisabledOpacity: Double = 0.38
    static let blurChrome: Double = 20  // px
    static let blurSheet: Double = 30  // px
    static let materialChromeTint: String = "#ffffff9e"
    static let materialChromeTintStrong: String = "#ffffffd9"
    static let materialPanelTint: String = "#ffffffc7"
    static let materialEdgeHighlight: String = "#ffffff80"
    static let materialSheetTint: String = "#ffffffeb"
    static let materialScrim: String = "#0f172a52"
    static let materialScrimStrong: String = "#0f172a80"
  }

  // SECTION: Dark
  enum Dark {
    static let colorBrandPlate: String = "#2459ee"
    static let colorBrandHighlight: String = "#ffdc58"
    static let colorPrimary: String = "#60a5fa"
    static let colorPrimaryHover: String = "#93c5fd"
    static let colorPrimaryActive: String = "#bfdbfe"
    static let colorPrimarySubtle: String = "#2563eb29"
    static let colorPrimarySubtleHover: String = "#2563eb3d"
    static let colorOnPrimary: String = "#020617"
    static let colorBackground: String = "#020617"
    static let colorSurface: String = "#0d1526"
    static let colorSurfaceSubtle: String = "#101a2e"
    static let colorSurfaceRaised: String = "#131e33"
    static let colorSurfaceSunken: String = "#080e1a"
    static let colorGroupedBackground: String = "#000000"
    static let colorForeground: String = "#e2e8f0"
    static let colorForegroundMuted: String = "#cbd5e1"
    static let colorForegroundSubtle: String = "#94a3b8"
    static let colorForegroundInverse: String = "#020617"
    static let colorBorder: String = "#1e2b45"
    static let colorBorderStrong: String = "#2b3b5c"
    static let colorBorderSubtle: String = "#16203a"
    static let colorRing: String = "#60a5fa"
    static let colorHover: String = "#94a3b81f"
    static let colorActive: String = "#94a3b833"
    static let colorDisabledBg: String = "#16203a"
    static let colorDisabledFg: String = "#475569"
    static let colorSuccess: String = "#34d399"
    static let colorSuccessStrong: String = "#6ee7b7"
    static let colorSuccessSubtle: String = "#05966929"
    static let colorWarning: String = "#fbbf24"
    static let colorWarningStrong: String = "#fcd34d"
    static let colorWarningSubtle: String = "#d9770629"
    static let colorDanger: String = "#f87171"
    static let colorDangerStrong: String = "#fca5a5"
    static let colorDangerSubtle: String = "#dc262629"
    static let colorOnDanger: String = "#020617"
    static let colorInfo: String = "#38bdf8"
    static let colorInfoStrong: String = "#7dd3fc"
    static let colorInfoSubtle: String = "#0284c729"
    static let colorAdminRailSurface: String = "#13161c"
    static let colorAdminRailForeground: String = "#f8fafc"
    static let colorAdminRailMuted: String = "#a8b2c1"
    static let colorAdminRailSubtle: String = "#8893a4"
    static let colorAdminRailHover: String = "#1f232c"
    static let colorAdminRailActive: String = "#313743"
    static let colorAdminRailBorder: String = "#272c35"
    static let colorFileDoc: String = "#60a5fa"
    static let colorFileSheet: String = "#34d399"
    static let colorFileSlide: String = "#fbbf24"
    static let colorFilePdf: String = "#f87171"
    static let colorFileMedia: String = "#e879f9"
    static let colorFileCode: String = "#22d3ee"
    static let colorFileGeneric: String = "#cbd5e1"
    static let colorCalendarDayOff: String = "#60a5fa"
    static let colorCalendarDayWork: String = "#cbd5e1"
    static let colorWeekend: String = "#f87171"
    static let colorCalendarWeekendSurface: String = "#080e1a"
    static let colorCalendarWeekendBorder: String = "#1e2b45"
    static let colorQuadrant1: String = "#f87171"
    static let colorQuadrant1Subtle: String = "#dc262629"
    static let colorQuadrant2: String = "#60a5fa"
    static let colorQuadrant2Subtle: String = "#2563eb29"
    static let colorQuadrant3: String = "#fbbf24"
    static let colorQuadrant3Subtle: String = "#d9770629"
    static let colorQuadrant4: String = "#94a3b8"
    static let colorQuadrant4Subtle: String = "#94a3b824"
    static let colorPriorityHigh: String = "#f87171"
    static let colorPriorityMedium: String = "#fbbf24"
    static let colorPriorityLow: String = "#38bdf8"
    static let colorPriorityNone: String = "#94a3b8"
    static let colorHeat0: String = "#16203a"
    static let colorHeat1: String = "#1e3a8a"
    static let colorHeat2: String = "#1d4ed8"
    static let colorHeat3: String = "#3b82f6"
    static let colorHeat4: String = "#93c5fd"
    static let colorCategory1: String = "#f87171"
    static let colorCategory2: String = "#fb923c"
    static let colorCategory3: String = "#34d399"
    static let colorCategory4: String = "#99f6e4"
    static let colorCategory5: String = "#22d3ee"
    static let colorCategory6: String = "#6366f1"
    static let colorCategory7: String = "#e879f9"
    static let colorCategory8: String = "#f472b6"
    static let colorMilestoneCheckin: String = "#60a5fa"
    static let colorMilestoneFocus: String = "#e879f9"
    static let colorMilestoneTasks: String = "#34d399"
    static let colorMilestoneDays: String = "#fbbf24"
    static let colorFocusWork: String = "#60a5fa"
    static let colorFocusBreak: String = "#34d399"
    static let colorOverlay: String = "#020617b3"
    static let shadowSm: String = "0 1px 1px rgb(0 0 0 / 0.18)"
    static let shadowMd: String = "0 1px 2px rgb(0 0 0 / 0.22)"
    static let shadowLg: String = "0 2px 8px rgb(0 0 0 / 0.30)"
    static let shadowXl: String = "0 6px 18px rgb(0 0 0 / 0.36)"
    static let shadowFocus: String = "0 0 0 3px rgb(96 165 250 / 0.35)"
    static let shadowCard: String = "none"
    static let materialChromeTint: String = "#0d1526b8"
    static let materialChromeTintStrong: String = "#0d1526e6"
    static let materialPanelTint: String = "#0d1526db"
    static let materialEdgeHighlight: String = "#ffffff1f"
    static let materialSheetTint: String = "#0d1526f0"
    static let materialScrim: String = "#02061780"
    static let materialScrimStrong: String = "#020617ad"
  }

  // SECTION: ReducedMotion
  enum ReducedMotion {
    static let durationInstant: Double = 1  // ms
    static let durationFast: Double = 1  // ms
    static let durationNormal: Double = 1  // ms
    static let durationSlow: Double = 1  // ms
    static let durationExit: Double = 1  // ms
    static let durationPress: Double = 1  // ms
    static let durationSplashEnter: Double = 1  // ms
    static let durationSplashStagger: Double = 1  // ms
    static let durationSplashHold: Double = 1  // ms
    static let durationSplashExit: Double = 1  // ms
  }
}

#if canImport(SwiftUI)
import Foundation
import SwiftUI

extension HeytaTokens {
  /// 设计系统 hex token → SwiftUI Color。6 位 = #rrggbb（不透明），
  /// 8 位 = #rrggbbaa（alpha 在尾部，与 tokens.css 生成物一致）。
  static func color(_ hex: String) -> Color {
    var value: UInt64 = 0
    Scanner(string: String(hex.dropFirst())).scanHexInt64(&value)
    let r: Double, g: Double, b: Double, a: Double
    if hex.count == 9 {
      r = Double((value >> 24) & 0xff) / 255
      g = Double((value >> 16) & 0xff) / 255
      b = Double((value >> 8) & 0xff) / 255
      a = Double(value & 0xff) / 255
    } else {
      r = Double((value >> 16) & 0xff) / 255
      g = Double((value >> 8) & 0xff) / 255
      b = Double(value & 0xff) / 255
      a = 1
    }
    return Color(red: r, green: g, blue: b, opacity: a)
  }
}
#endif

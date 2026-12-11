/**
 * 设计系统 —— 类型化 token 层
 * ============================
 *
 * 解决什么问题：CSS 变量在 TypeScript 里是**无类型**的。写错一个变量名
 * （`--ht-color-primry`）不会有任何编译错误，只会在浏览器里静默失效 ——
 * 元素变成透明或继承色，而且极难定位。
 *
 * 做法：把 token 名做成**数据**（registry），再从中派生类型。
 * 这样：
 *   1. 拼错 token 名 → 编译期报错
 *   2. 组件里可以用 `cssVar('color.primary')` 拿到 `var(--ht-color-primary)`
 *   3. token 清单可被测试遍历（见 tests/tokens.spec.ts 的对比度校验）
 *
 * ⚠️ **registry 与 tokens.css 必须同步。** 这是唯一的漂移风险点，
 * 因此 tests/tokens.spec.ts 会解析真实的 tokens.css 并断言
 * 「registry 里的每个 token 都真实存在」，反向也检查。
 */

/** token 分组：与 tokens.css 的结构一致。 */
export const TOKEN_GROUPS = {
  /** 语义颜色（组件主要消费这一组） */
  color: [
    'primary',
    'primary-hover',
    'primary-active',
    'primary-subtle',
    'primary-subtle-hover',
    'on-primary',
    'background',
    'surface',
    'surface-subtle',
    'surface-raised',
    'surface-sunken',
    'grouped-background',
    'foreground',
    'foreground-muted',
    'foreground-subtle',
    'foreground-inverse',
    'border',
    'border-strong',
    'border-subtle',
    'ring',
    'hover',
    'active',
    'disabled-bg',
    'disabled-fg',
    'success',
    'success-strong',
    'success-subtle',
    'warning',
    'warning-strong',
    'warning-subtle',
    'danger',
    'danger-strong',
    'danger-subtle',
    /**
     * 实底危险按钮上面的字。与 `on-primary` 同族：
     * 它**不是** `foreground-inverse` 的别名，取值由 `AA_PAIRS` 那条配对钉住
     *（暗色的 danger 是浅红，白字压上去只有 2.77:1）。
     */
    'on-danger',
    'info',
    'info-strong',
    'info-subtle',
    /**
     * 管理后台左侧的深色导航结构面（charcoal 族）。
     *
     * 🔴 语义是「管理后台的那块固定深色导航」，**不是**“某个深色表面”：
     * 亮/暗两套主题下它都是同一块炭灰，不随预设的表面色系变化。
     * 七枚必须成对出现在 `:root` 与 `[data-theme='dark']` 里；文字三档
     * 两主题同值，按 tokens.spec.ts 的 `SAME_IN_BOTH` 约定登记。
     */
    'admin-rail-surface',
    'admin-rail-foreground',
    'admin-rail-muted',
    'admin-rail-subtle',
    'admin-rail-hover',
    'admin-rail-active',
    'admin-rail-border',
    /* 文件类型着色（附件 chip 的文件图标）：与 tokens.css 的 --ht-color-file-* 一一对应。 */
    'file-doc',
    'file-sheet',
    'file-slide',
    'file-pdf',
    'file-media',
    'file-code',
    'file-generic',
    'calendar-day-off',
    'calendar-day-work',
    /* 日历周末（六/日）强调色、浅色底与虚线边，语义独立于 danger。 */
    'weekend',
    'calendar-weekend-surface',
    'calendar-weekend-border',
    'quadrant-1',
    'quadrant-1-subtle',
    'quadrant-2',
    'quadrant-2-subtle',
    'quadrant-3',
    'quadrant-3-subtle',
    'quadrant-4',
    'quadrant-4-subtle',
    'priority-high',
    'priority-medium',
    'priority-low',
    'priority-none',
    'heat-0',
    'heat-1',
    'heat-2',
    'heat-3',
    'heat-4',
    /**
     * 活动分类的 8 个色槽位（用户自己赋义，见
     * `docs/plans/activity-categories-and-colors.md`）。
     *
     * 🔴 **只能当图形色用**：它们保证的是与 surface 的 3:1（WCAG 1.4.11），
     * **不保证**正文的 4.5:1。要当文字色就得先单独过 AA —— 现在没有这个需求，
     * 界面上的分类名一律用 `foreground`。
     */
    'category-1',
    'category-2',
    'category-3',
    'category-4',
    'category-5',
    'category-6',
    'category-7',
    'category-8',
    'milestone-checkin',
    'milestone-focus',
    'milestone-tasks',
    'milestone-days',
    'focus-work',
    'focus-break',
    /** 弹窗遮罩。半透明，故与前景配对不参与对比度检查。 */
    'overlay',
  ],
  space: ['0', '1', '2', '3', '4', '5', '6', '8', '10', '12', '16'],
  // `md`(13px) 是 DSH 对齐新增的一档：分组标题 / 次级标签。
  // 顺序按**数值**排（2xs 11 → md 13 → sm 14），不是字母序。
  'font-size': ['2xs', 'xs', 'md', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl'],
  'font-weight': ['regular', 'medium', 'semibold', 'bold'],
  'line-height': ['tight', 'normal', 'relaxed'],
  /** 组名用 `font` 而非 `font-family`，以匹配 `--ht-font-sans` 的实际写法。 */
  font: ['sans', 'mono', 'admin', 'admin-mono'],
  // `button`(18) / `dialog`(24) 是 DSH 对齐新增：DSH 的 Button 与 Modal 就是这个量。
  // 刻意**不复用** md/xl —— md 同时管输入框，而 DSH 的 Input 是 8。
  radius: ['none', 'sm', 'control', 'md', 'lg', 'xl', 'button', 'dialog', 'full'],
  shadow: ['none', 'sm', 'md', 'lg', 'xl', 'focus', 'card'],
  duration: [
    'instant',
    'fast',
    'normal',
    'slow',
    'exit',
    'press',
    /* 首屏（启动）动画四档。上限受 Android 官方"整段 ≤ 1000ms"约束、
       下限受"短于 ~300ms 读不出正在打开"约束 —— 取值理由见 tokens.css。 */
    'splash-enter',
    'splash-stagger',
    'splash-hold',
    'splash-exit',
  ],
  ease: ['standard', 'enter', 'exit', 'spring'],
  z: ['base', 'sticky', 'dropdown', 'overlay', 'modal', 'popover', 'modal-commitment', 'toast', 'tooltip', 'splash'],
  icon: ['xs', 'sm', 'md', 'lg', 'xl'],
  /** 触控目标下限（44px 硬性可访问性要求）。 */
  'touch-target': ['min'],
  /**
   * 焦点环：宽度，以及**离盒子多远**（正数 = 画在盒子外面）。
   *
   * 🔴 `offset` 存在的理由是：控件住在 `overflow` 非 `visible` 的容器里时，
   * 向外的环会被容器裁掉（`outline` 一样被裁），于是"计算值有环"而图上只剩一条线。
   * 那种容器把这一枚改成负数让环落在盒子内侧，而不是各自重画一枚环 ——
   * 全局唯一实现见 `apps/web/src/styles/app/borderless-controls.css`，
   * 判据是浏览器几何（`e2e/tests/focus-visible-matrix.spec.ts`）。
   */
  'focus-ring': ['width', 'offset'],
  /** 布局尺寸。组件布局应消费它们，而不是写死宽度。 */
  layout: [
    /* 视图导航（rail）。2026-09-29 加：外壳从"顶栏平铺视图 tab"改成
       "rail 放视图 + sidebar 放当前视图的范围"（`dida-view-unification.md` §4.4）。 */
    'rail-width',
    'sidebar-width',
    /* 侧栏可拖宽的上下限。2026-09-30 加：侧栏宽度改成可拖拽（产品负责人
       「侧边栏那个应该是可以自由的去拖拽的…然后自适应」）。下限保证清单名
       不被压成一字一行，上限保证主区不吃空。 */
    'sidebar-min-width',
    'sidebar-max-width',
    'header-height',
    /* 中间那一列的上限。⚠️ 2026-10-03（W2）它的**语义**从"整个内容区上限"改成
       "中间列上限"，值没动 —— 第四列出现后"内容区"已经不指原来那个东西了。 */
    'content-max',
    'report-max',
    /* 详情列（第四列）。2026-10-03 加（详情面工单 W2）：它是 `.ht-app` 的直接子项，
       所以宽度必须是 token —— 挂在 `.ht-content` 里面就永远贴不到窗口右边缘，
       读起来不是三栏而是"中间一坨里再分两栏"（理由与判据见 detail-pane-alignment.md）。 */
    'detail-width',
    'detail-min-width',
    'detail-max-width',
    'popover-width',
    'popover-expanded-width',
    'popover-min-height',
    'popover-max-height',
    'prose-max',
    'prose-max-wide',
    'quadrant-min-height',
    'panel-max-height',
    /* 首屏动画里品牌 mark 的边长（构图尺寸，不是功能图标尺寸）。
       取值理由与"为什么属于 layout 而非 icon"见 tokens.css。 */
    'splash-mark',
    /* 响应式断点与输入约束。2026-09-29 加：排版此前只管"值从哪来"，
       不管"窗口变化后排版塌不塌"——这两个值是布局判据的锚点。 */
    'two-column-min',
    'input-min',
    /* 居中浮层（搜索）的卡片最大宽度。2026-09-30 加：搜索从"整页"改回
       滴答 §11.5 的"居中浮层"——宽度是它的 IA 判据之一（留出透出下层的空隙）。 */
    'modal-max',
    /* 表单里"标签列"的宽度。2026-10-24 加（对齐滴答的添加习惯对话框）。
       🔴 为什么它必须是 token 而不是某个对话框里的一个 rem：
       **标签列宽是表单的行解剖本身** —— 它一变，同一个产品里两个表单的
       "文字从哪开始、控件从哪开始"就不再是同一条竖线，而那件事
       用户一眼看得出来、构建与所有既有判据都看不出来。
       6rem = 96px：容得下最长的两字标签（频次/目标/达成/补打卡）+ 与控件之间的气。 */
    'form-label-width',
  ],
  // `hairline`(0.5px) 是 DSH 对齐新增的一档：卡片边。1px 在 2 倍屏上明显更重。
  'border-width': ['hairline', 'thin', 'thick'],

  /**
   * 导航与外壳。4 个 tab 页共享同一套尺寸 —— 外壳是产品结构，
   * 不是某个屏幕的局部实现。
   */
  nav: [
    'tab-bar-height',
    'tab-icon-size',
    'tab-label-size',
    'tab-item-min-width',
    'tab-indicator-inset',
    'tab-indicator-width',
    'tab-indicator-height',
    'app-bar-height',
    'app-bar-title-size',
    'safe-top-min',
    'safe-bottom-min',
  ],
  /**
   * 屏幕级布局留白。
   *
   * `gutter` / `gutter-md` / `gutter-lg` 是**同一条留白的三档取值**（16 / 24 / 32），
   * 不是三个不同的东西：Web 用 `var(--ht-screen-gutter)`（CSS 媒体查询就地覆盖），
   * 原生用 `resolveScreenGutter(width)` 按宽度取。**禁止**在消费点直接写
   * `tokens['screen.gutter']` 而不看宽度 —— 那会在任何宽度上都得到 16。
   */
  screen: ['gutter', 'gutter-md', 'gutter-lg', 'section-gap', 'bottom-inset'],
  /** 组件尺寸（"这个控件多大"），不是间距。 */
  size: [
    'checkbox',
    'row-min-height',
    'swipe-action',
    'avatar-sm',
    'avatar-md',
    'avatar-lg',
    'fab',
    'chip-height',
    'chip-padding-x',
    /**
     * 捕获日期面板的最大宽（四端一份实现，裸数字没有约束力）。
     *
     * 🔴 2026-11-05 实测：标题里没有日期词时，时刻列表的 max-content 宽过视口，
     * 面板与视口两侧齐边 ⇒ 它不再是贴着胶囊的那块面板。
     */
    'capture-panel-max-width',
    'divider-inset',
    'badge-min-width',
    'badge-height',
    'badge-dot',
    'badge-ring',
    'field-height',
    'field-padding-x',
    'progress-height',
    /**
     * 底部面板把手（grabber）那条小横杠的宽与高。
     *
     * 🔴 与进度条同一个理由进 token：把手由共享层 `BottomSheet` **四端一份**
     * 实现，而共享层里的裸数字没有任何约束力 —— 一端改了粗细，另外三端
     * 不会有任何提示（AGENTS §5）。
     */
    'grabber-width',
    'grabber-height',
    /**
     * 番茄钟进度环的直径与描边宽度。
     *
     * 🔴 为什么进 token 而不是让组件写两个数字：M3 第二刀把专注环收进了
     * `packages/ui`（四端同一份实现），而共享层里的裸数字没有任何约束力 ——
     * 一个端改了圆的大小，另外三个端不会有任何提示。
     */
    'focus-ring',
    'focus-ring-stroke',
    /**
     * 管理后台四条结构尺寸（导航宽 / 收起态宽 / 内容列上限 / 右侧抽屉宽）。
     * 它们描述的是后台这块结构面自己的解剖，不是客户端外壳的分栏 ——
     * 判据与取值理由见 tokens.css；`tokens.spec.ts` 会校验它们的尺度关系。
     */
    'admin-rail',
    'admin-rail-collapsed',
    'admin-content-max',
    'admin-sheet',
  ],
  /**
   * 字距。Apple 规则：字距随字号变，一个固定值必然在某处是错的。
   * 单位 em，因此**不是长度**，不参与 rem→px 换算。
   */
  tracking: ['display', 'title', 'body', 'caption'],
  /**
   * 动效物理。🔴 故意不是时长：Apple 用「阻尼比 + 响应」描述弹簧，
   * 因为弹簧没有固定时长，且必须可被打断。
   */
  motion: [
    'spring-damping-default',
    'spring-damping-momentum',
    'spring-response-move',
    'spring-response-sheet',
    'spring-response-rotation',
    'press-scale',
    'deceleration-rate',
    'rubber-band-constant',
  ],
  /** 手势阈值与容错命中区。 */
  gesture: ['hysteresis', 'hit-slop'],
  /**
   * 状态层不透明度。用叠加层表达 pressed/hover，
   * 避免为每个组件各写一套变暗色（会随组件数量爆炸）。
   */
  state: ['pressed-opacity', 'hover-opacity', 'disabled-opacity'],
  /** 模糊半径。与 material 分开：一组只能有一种原生类型。 */
  blur: ['chrome', 'sheet'],
  /** 材质色（半透明层）。 */
  material: [
    'chrome-tint',
    'chrome-tint-strong',
    'panel-tint',
    'edge-highlight',
    'sheet-tint',
    'scrim',
    'scrim-strong',
  ],
} as const;

export type TokenGroup = keyof typeof TOKEN_GROUPS;

/** 所有合法 token 名的联合类型，形如 `color.primary`。 */
export type TokenName = {
  [G in TokenGroup]: `${G}.${(typeof TOKEN_GROUPS)[G][number]}`;
}[TokenGroup];

const ALL_TOKENS: ReadonlySet<string> = new Set(
  (Object.entries(TOKEN_GROUPS) as [TokenGroup, readonly string[]][]).flatMap(
    ([group, names]) => names.map((n) => `${group}.${n}`),
  ),
);

/**
 * 把 token 名转成 CSS `var(...)` 表达式。
 *
 * 拼错会在**编译期**失败，而不是在浏览器里静默失效。
 *
 * @example
 *   cssVar('color.primary')      // 'var(--ht-color-primary)'
 *   cssVar('space.4')            // 'var(--ht-space-4)'
 */
export function cssVar(name: TokenName): string {
  if (!ALL_TOKENS.has(name)) {
    // 运行时兜底：类型被 `as` 绕过时仍能报错
    throw new Error(
      `未知设计 token：${name}。请先在 tokens.css 与 TOKEN_GROUPS 中登记。`,
    );
  }
  return `var(${cssVarName(name)})`;
}

/**
 * token 名 → CSS 变量名。
 *
 * ⚠️ 分组分隔符不同：registry 用 `.`（`color.primary`）方便类型收窄，
 * CSS 变量用 `-`（`--ht-color-primary`）。这个转换点**必须只有一处**，
 * 否则两处写法迟早不一致。
 *
 * 我第一版写成 `--ht-${name}`，产出 `--ht-color.primary` —— 点号没转换成连字符。
 * 静态看完全合理，是契约测试把它抓出来的（45 个测试里 39 个报
 * "tokens.css 缺少 --ht-color.foreground"）。这正是「测试要能失败」的价值。
 */
export function cssVarName(name: TokenName): string {
  return `--ht-${name.replace(/\./g, '-')}`;
}

/** 全部 token 名，供测试遍历。 */
export function allTokenNames(): TokenName[] {
  const out: string[] = [];
  for (const [group, names] of Object.entries(TOKEN_GROUPS) as [
    TokenGroup,
    readonly string[],
  ][]) {
    for (const n of names) out.push(`${group}.${n}`);
  }
  return out as TokenName[];
}

/**
 * 分类色槽位的 token 名（`color.category-1` … `color.category-8`）。
 *
 * 🔴 **手写 8 个字面量 + `satisfies`，而不是从 registry 里 `filter` 派生**。
 * 派生看起来更"不会漂移"，但它拿到的是 `string[]`，于是拼错一个名字
 * （`category-9`、`category-one`）**编译期什么都不查** —— 要等运行时
 * `cssVar()` 抛错、或者根本没人引用而不报错。
 * 这里手写，`satisfies readonly TokenName[]` 会把拼错变成编译错误。
 *
 * ⚠️ 手写的代价是"加了 9 号槽位却忘了登记对比度"，那由
 * `tests/category-colors.spec.ts` 的**集合相等**断言兜住：
 * registry 里所有 `category-*` 必须与这 8 个逐项相同。
 */
export const CATEGORY_SLOT_TOKENS = [
  'color.category-1',
  'color.category-2',
  'color.category-3',
  'color.category-4',
  'color.category-5',
  'color.category-6',
  'color.category-7',
  'color.category-8',
] as const satisfies readonly TokenName[];

/**
 * 槽位号 → 分类色 token。
 *
 * 🔴 **取值逐项来自 `CATEGORY_SLOT_TOKENS`，不手写第二份。**
 * 色板重排（换掉某个槽位的颜色）时这里自动跟随 —— 而"手抄一份"不会让任何测试失败：
 * Web 从常量派生、移动端抄了 8 个字面量，改常量后前者跟着变、**后者静默保持旧色**。
 *
 * 为什么用数字字面量做键而不是 `Record<CategorySlot, …>`：
 * design-system **不依赖 `@heyta/domain`**（它是更底层的包，加依赖会颠倒分层）。
 * 槽位号的穷尽性由各端自己的一条 `satisfies Record<CategorySlot, …>` 钉住 ——
 * 那是**各端与领域层的契约**，放在各端才是它该在的地方。
 *
 * 为什么 `CATEGORY_SLOT_TOKENS[n]` 索引不会丢掉类型：那个常量是
 * `as const satisfies readonly TokenName[]`，元素类型是**字面量**而不是 `string`，
 * 所以这里取到的仍是字面量 key —— RN 侧 `tokens[key]` 因此能窄化成 `string`
 * （颜色）而不是 `string | number`。派生与"字面量类型"在这里**不冲突**。
 */
export const CATEGORY_SLOT_TOKEN_BY_SLOT = {
  1: CATEGORY_SLOT_TOKENS[0],
  2: CATEGORY_SLOT_TOKENS[1],
  3: CATEGORY_SLOT_TOKENS[2],
  4: CATEGORY_SLOT_TOKENS[3],
  5: CATEGORY_SLOT_TOKENS[4],
  6: CATEGORY_SLOT_TOKENS[5],
  7: CATEGORY_SLOT_TOKENS[6],
  8: CATEGORY_SLOT_TOKENS[7],
} as const;

/**
 * 强度色阶 0–4 → heat token。**全仓库唯一一份。**
 *
 * 它编码的是"多少"（这周记录了几次），分类色编码的是"是谁" —— 两者不可混用。
 * 0 档是"没有记录"，用中性的 `heat-0` 而不是"没有颜色"：
 * 空白格与浅色格在界面上必须是两种不同的东西。
 *
 * 与 `CATEGORY_SLOT_TOKENS` 同一个理由手写：从 registry 派生会拿到 `string[]`，
 * 拼错 `heat-5` 在编译期什么都不查。
 */
export const HEAT_TOKENS = [
  'color.heat-0',
  'color.heat-1',
  'color.heat-2',
  'color.heat-3',
  'color.heat-4',
] as const satisfies readonly TokenName[];

/**
 * "没设过色"那一行用哪个 token。
 *
 * 🔴 **不是**某个分类色，也不是"1 号的浅色" —— 那会让"没设过色"看起来像是
 * 用户选过的某个类别。用中性的 `foreground-muted`：它在两种主题下都读得出来，
 * 且**不属于调色板**。
 */
export const UNSET_CATEGORY_TOKEN = 'color.foreground-muted' as const satisfies TokenName;

/**
 * WCAG 对比度需要用到的前景/背景配对。
 *
 * 这不是装饰性列表 —— tests/tokens.spec.ts 会**逐个计算真实对比度**，
 * 低于 4.5:1 就测试失败。新增配色若不可访问，会在 CI 而非用户那里被发现。
 *
 * 只列**必须满足 AA 正文标准**的配对；装饰性/大字号配对另列。
 */
export const AA_PAIRS: ReadonlyArray<{
  fg: TokenName;
  bg: TokenName;
  min: number;
  why: string;
}> = [
  { fg: 'color.foreground', bg: 'color.surface', min: 4.5, why: '正文' },
  { fg: 'color.foreground', bg: 'color.background', min: 4.5, why: '正文（页面底）' },
  /* 🔴 `surface-raised` 是**浮层**那一族表面（菜单 / popover / 桌面回跳浮条），
     此前一条配对都没登记过 —— 于是"暗色下把浮层底色调深一点"这种事，
     整套对比度测试一个字都不会报。缺它不是遗漏，是它从没被点名过。 */
  { fg: 'color.foreground', bg: 'color.surface-raised', min: 4.5, why: '正文（浮层）' },
  { fg: 'color.foreground-muted', bg: 'color.surface', min: 4.5, why: '次要文字' },
  { fg: 'color.foreground-muted', bg: 'color.background', min: 4.5, why: '次要文字（页面底）' },
  { fg: 'color.foreground-muted', bg: 'color.surface-raised', min: 4.5, why: '次要文字（浮层）' },
  /*
    🔴 `color.foreground-subtle` 此前**一条都没登记** —— 于是整套对比度测试
    对它的值一个字都不报，而它承载的是**真文字**：日历列头「一二三四五六日」、
    周次「36周」、日程行的时间刻度。
    2026-09-30 实测它是白底 2.56:1 / 暗底 3.83:1，而门禁全绿。
    这组配对就是那次的产出：**没被点名的 token 等于没被检查**。
    ⚠️ 边界（2026-11-16 已闭合）：`color.surface-sunken` 此前**没登记**，
    因为 subtle 在那一层只有 4.34:1 —— 于是"subtle 压在凹陷面上"是"没过、也没人管"。
    现在三级文字提到 slate-550（凹面上 5.26 / mist 4.68 / warm 4.68），
    这一对已经登记在下面的 `AA_PAIRS` 里。**不要再靠"记住换 muted"来解决** ——
    token 自己在每一块合法地面上都达标。
  */
  { fg: 'color.foreground-subtle', bg: 'color.surface', min: 4.5, why: '三级文字' },
  { fg: 'color.foreground-subtle', bg: 'color.background', min: 4.5, why: '三级文字（页面底）' },
  { fg: 'color.foreground-subtle', bg: 'color.surface-raised', min: 4.5, why: '三级文字（浮层）' },
  /* 🔴 凹陷面（`surface-sunken`）这一条是 2026-11-16 补的，补法不是"加规则"：
     此前 `foreground-subtle` 在 slate-100 上是 4.34，够不到 4.5，于是只能靠
     "这块面上记得换 muted"这种没人执行得动的规矩（见下面那张禁令表的来历）。
     现在把三级文字提到 slate-550，**每一块合法地面都达标** —— 才把这一对登记进来。
     判据在亮/暗/各预设三处都会算（`TEXT_ON_SURFACE` 那份表也有同一条）。 */
  { fg: 'color.foreground-subtle', bg: 'color.surface-sunken', min: 4.5, why: '三级文字（凹陷面）' },
  { fg: 'color.on-primary', bg: 'color.primary', min: 4.5, why: '主按钮文字' },
  { fg: 'color.on-primary', bg: 'color.primary-hover', min: 4.5, why: '主按钮 hover' },
  /*
     🔴 **`danger` 当背景这一整条路此前一条配对都没登记过**，而移动端的实底危险按钮
     一直在这么画（`apps/mobile/src/ui/kit.tsx` 的 `palette.danger`：
     `bg: color.danger` + `fg: color.foreground-inverse`）。于是"危险按钮上的字够不够黑/
     够不够白"这件事，整套对比度测试**一个字都没算** —— 正是本文件那句
     "没被点名的 token 等于没被检查"的又一个实例。
     登记之后实测：亮色 白字 on `red-600` **4.83:1**、暗色 `slate-950` on `#f87171`
     **7.29:1**（两个值都由 `tokens.spec.ts` 现算，不是这里抄的数）。
     ⚠️ 暗色为什么必须换前景而不是沿用白：暗色的 `danger` 是**提亮后的浅红**，
     白字压上去只剩 2.77:1。`color.on-danger` 存在的理由就是这一格。
  */
  { fg: 'color.on-danger', bg: 'color.danger', min: 4.5, why: '实底危险按钮文字' },
  { fg: 'color.on-danger', bg: 'color.danger-strong', min: 4.5, why: '实底危险按钮 hover/按下' },
  { fg: 'color.primary', bg: 'color.surface', min: 4.5, why: '蓝色文字/链接' },
  { fg: 'color.primary', bg: 'color.background', min: 4.5, why: '蓝色文字（页面底）' },
  { fg: 'color.primary', bg: 'color.surface-raised', min: 4.5, why: '链接（浮层）' },
  // 状态色作为**文字**使用时必须达标
  { fg: 'color.danger', bg: 'color.surface', min: 4.5, why: '错误文字（基础档）' },
  { fg: 'color.danger-strong', bg: 'color.surface', min: 4.5, why: '错误文字' },
  { fg: 'color.success-strong', bg: 'color.surface', min: 4.5, why: '成功文字' },
  { fg: 'color.warning-strong', bg: 'color.surface', min: 4.5, why: '警告文字' },
  { fg: 'color.info-strong', bg: 'color.surface', min: 4.5, why: '信息文字' },
  { fg: 'color.calendar-day-off', bg: 'color.surface', min: 4.5, why: '休息日标记' },
  { fg: 'color.calendar-day-work', bg: 'color.surface', min: 4.5, why: '调休工作日标记' },
  // 四象限色要作为标签文字用
  { fg: 'color.quadrant-1', bg: 'color.surface', min: 4.5, why: 'Q1 标签' },
  { fg: 'color.quadrant-2', bg: 'color.surface', min: 4.5, why: 'Q2 标签' },
  { fg: 'color.quadrant-3', bg: 'color.surface', min: 4.5, why: 'Q3 标签' },
  { fg: 'color.quadrant-4', bg: 'color.surface', min: 4.5, why: 'Q4 标签' },
  /*
     管理后台深色侧栏的文字三档。

     🔴 门槛**比 AA 的 4.5 更严**（12 / 7 / 5.5），这是产品对后台的档位，不是
     忘了改回 4.5：侧栏上的细字是 13px 的表单数字与 11px 的分组标题，
     刚好擦过 4.5 在深炭灰上会读成"灰得发虚"。三条取值由 `tokens.spec.ts`
     在亮/暗两套表上各算一遍（暗色侧文字同值、底面更深，实测只会更高）。
     · foreground 主文字 ≥12：侧栏条目名
     · muted 次级 ≥7：计数 / 副标题
     · subtle 分组标题 ≥5.5：11px 的分组小标题
  */
  { fg: 'color.admin-rail-foreground', bg: 'color.admin-rail-surface', min: 12, why: '后台侧栏主文字' },
  { fg: 'color.admin-rail-muted', bg: 'color.admin-rail-surface', min: 7, why: '后台侧栏次级文字' },
  { fg: 'color.admin-rail-subtle', bg: 'color.admin-rail-surface', min: 5.5, why: '后台侧栏分组标题' },
];

/**
 * 非文字配对的对比度门槛（WCAG 1.4.11：UI 组件与图形 3:1）。
 */
export const GRAPHIC_PAIRS: ReadonlyArray<{
  fg: TokenName;
  bg: TokenName;
  min: number;
  why: string;
}> = [
  { fg: 'color.border', bg: 'color.surface', min: 1.2, why: '分隔线（可见即可，非 3:1）' },
  /*
    热力图的 0 档（"这一天没打卡"）。它不是文本，也不是"必需的 UI 组件"边界，
    所以不受 WCAG 1.4.11 的 3:1 约束；但**空网格必须能读成一个网格** ——
    否则整块图只剩几条蓝色竖线，而"缺了哪些天"才是它要说的事。
    实测 slate-100 只有 1.10:1（读不成网格），slate-200 是 1.23:1。
  */
  { fg: 'color.heat-0', bg: 'color.surface', min: 1.2, why: '热力图空格子（网格要能读成网格）' },
  { fg: 'color.ring', bg: 'color.background', min: 3, why: '焦点环' },
  /*
    管理后台侧栏的三个**结构档**：悬停底、当前项底、分组分隔线。

     它们不相对于文字，而是相对于侧栏底面 —— 判据只有「与底面差得出来」：
     鼠标停在哪（hover）、当前在哪一节（active）、分组从哪断（border），
     是三件不同的事，所以各自与 surface ≥1.15:1，而不是互相比。
     ⚠️ 1.15 不是 WCAG 的 3:1（它们不承载信息，是背景/分隔），沿用本文件
     对 `color.border` 那条「可见即可」的口径；实测亮色 1.16/1.54/1.74、
     暗色 1.15/1.52/1.29，由 tokens.spec.ts 两套表各算一遍。
  */
  { fg: 'color.admin-rail-hover', bg: 'color.admin-rail-surface', min: 1.15, why: '后台侧栏悬停底' },
  { fg: 'color.admin-rail-active', bg: 'color.admin-rail-surface', min: 1.15, why: '后台侧栏当前项底' },
  { fg: 'color.admin-rail-border', bg: 'color.admin-rail-surface', min: 1.15, why: '后台侧栏分组分隔线' },
  // 分类色槽位只当**图形**用（色块 / 堆叠条的段），故走 3:1 这条线。
  // ⚠️ 它们**不**保证 4.5:1，所以不许拿去写正文（见 TOKEN_GROUPS 里的注释）。
  ...CATEGORY_SLOT_TOKENS.map((token) => ({
    fg: token,
    bg: 'color.surface' as const,
    min: 3,
    why: '分类色块（图形）',
  })),
];

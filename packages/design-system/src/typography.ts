/**
 * 语义文字样式层（Apple semantic typography）
 * ===========================================
 *
 * 解决什么问题：`font-size.base` 只说"多大"，不说"哪段文字该用多大"。
 * 于是每个界面各自拼 `{fontSize, fontWeight, lineHeight}`，拼法必然漂移 ——
 * 同一个"任务标题"在列表页是 16/400/24，在详情页变成 16/500/22，
 * 而没有任何一处会报错。
 *
 * 做法：像 Apple 的 semantic text styles 那样，把**字号 + 字重 + 行高 + 字距**
 * （外加一个**默认前景色**）作为一个不可分割的整体命名。
 * 组件只说"这是 row-title"，不说四个数字，也不说"这条要不要自己写颜色"。
 *
 * 🔴 四条设计约束：
 *
 *   1. **不引入新取值。** 这里只**组合** tokens.css 里已有的 token。
 *      所以它不构成第二个事实源 —— 改 tokens.css 的值，这里跟着变。
 *
 *   2. **字距必须跟着字号。** Apple 的规则是字距**随字号变**：大字号收紧、
 *      小字号放宽。固定一个字距必然在某处是错的。因此每个样式都显式指定
 *      tracking，不允许有"没写字距所以是 0"的样式。
 *
 *   3. **数字必须等宽。** 计时器与统计数字不加 `tabular-nums` 时，
 *      每跳一秒整个版面都会横向抖动。这不是审美问题，是缺陷。
 *
 *   4. **默认颜色也属于语义样式。** 这一条是 2026-09-30 暗色审计补的：
 *      RN 与 react-native-web 的 `Text` **默认色是纯黑**，而不是"继承容器色"
 *      （RNW 的 `css-text-*` 基类里就写着 `color: rgb(0,0,0)`）。
 *      于是"这条文字没写颜色"在亮色下什么都看不出来，在暗色下是
 *      **1.04:1 的隐形文字** —— 日历的月份标题与分组头就是实测抓到的两处。
 *      把默认色收进这一层，是为了让"忘了写颜色"不再是**每个新组件都要
 *      记得处理一次**的事情（同一个理由见 `apps/web/src/lib/theme.ts` 的
 *      "不做逐组件换色"）。需要别的颜色照旧在消费点覆盖 ——
 *      数组里后面的样式优先。
 *
 * ⚠️ 行高与字距在原生端要**乘字号**（见 native-values.ts）：
 *      CSS 的 `line-height: 1.5` 是无单位倍数，RN 的 `lineHeight` 是点值。
 *      直接传倍数会让行高塌成 1.5pt —— 不报错，只是文字挤成一团。
 */

import type { HeytaNativeTokens } from './native.js';
import { resolveLineHeight, resolveTracking } from './native-values.js';
import type { TokenName } from './tokens.js';

/** 一个语义文字样式的组成：四个 token 名 + 可选的等宽数字要求。 */
export interface TextStyleSpec {
  /** 字号 token。 */
  readonly size: TokenName;
  /** 字重 token。 */
  readonly weight: TokenName;
  /** 行高 token（**倍数**，消费时乘字号）。 */
  readonly leading: TokenName;
  /** 字距 token（**em 比例**，消费时乘字号）。 */
  readonly tracking: TokenName;
  /** `true` 表示数字必须等宽。计时/统计类样式必须设。 */
  readonly tabularNums?: true;
}

/**
 * heyta 的全部语义文字样式。
 *
 * 刻意**不多**：每多一个样式，就多一个"该用哪个"的模糊地带。
 * 只有在排版意图确实不同（而不只是字号不同）时才新增一个。
 */
export const TEXT_STYLES = {
  /** 屏幕大标题。一屏只应有一个 —— 两个大标题等于没有大标题。 */
  'screen-title': {
    size: 'font-size.2xl',
    weight: 'font-weight.semibold',
    leading: 'line-height.tight',
    tracking: 'tracking.display',
  },
  /** 区块标题（如"今天""已完成""收集箱"）。用于分组，不用于页面主标题。 */
  'section-title': {
    size: 'font-size.base',
    weight: 'font-weight.medium',
    leading: 'line-height.tight',
    tracking: 'tracking.title',
  },
  /**
   * 组标题 / 眉标（侧栏的「清单」「标签」「四象限」这类分组头）。
   *
   * 🔴 **这一档是 2026-10-02 被产品负责人的一句"为什么标题比下面的说明还小"逼出来的。**
   * 在那之前，侧栏分组头**在档位表里根本不存在**：它住在 `sidebar.css` 的一条
   * `.ht-nav__section` 里，手写 `2xs + semibold + letter-spacing: 0.06em`，
   * 而这条组合是**登记在 `check:design` 豁免表里的债**（理由原文就是
   * "侧栏分组头：档位表无 2xs 档"）。同一个豁免表条目本身就是证据 ——
   * 一个界面里出现频率最高的层级角色，从来没有被命名过。
   *
   * 后果是实测出来的那个倒挂：标题 11px，而它**管辖**的空态说明接的是
   * `row-title`（16px）—— 说明比标题大 1.45 倍。
   *
   * 🔴 **为什么"小字 + 大写 + 宽字距"这套眉标写法在 heyta 不成立**：
   * 拉丁文侧栏（macOS 源列表 / Notion / Linear）敢把分组头做到 11px，
   * 靠的是 `text-transform: uppercase` 与宽字距这**两条与字号无关**的线索 ——
   * 而 **中文没有大小写**，`uppercase` 对「清单」是一个空操作，宽字距对汉字
   * 只是把两个字推开。线索一消失，就**只剩字号**在表达层级，
   * 于是"标题比正文小"从一种风格变成了一次层级丢失。
   * 我们默认语言是中文（`common.*` 词条以中文为准），所以档位必须
   * **在没有大小写线索时也站得住**：`sm` 与正文同级，靠**字重**赢，
   * 而不是靠"我是大写的"。
   *
   * ⚠️ 与 `badge`（11 + semibold）不重复：那枚是角标数字，必须等宽。
   *    与 `panel-title`（12 + semibold）也不重复：那是面板内小标题，
   *    比正文**小**是它想要的效果。
   */
  'group-label': {
    size: 'font-size.md',
    weight: 'font-weight.semibold',
    leading: 'line-height.tight',
    tracking: 'tracking.caption',
  },
  /**
   * 强调正文。**导航栏标题与按钮标签共用这一个**。
   *
   * 我最初写成了两个样式（`nav-title` 与 `button`），测试立刻报
   * "两者解析结果完全相同"。它们确实相同 —— 因为按 Apple HIG，
   * 内联导航标题与按钮标签都是 `headline`（medium + 紧行高）。
   *
   * 于是合并成一个**角色中立**的名字，而不是保留两个同值样式：
   * 两个同值样式不是分类，是没人删的冗余，而且下次调字重必然只改一处。
   * 命名用排版强调程度（headline）而非用途（nav-title），正是为了让它
   * 天然可以被多个角色复用。
   */
  headline: {
    size: 'nav.app-bar-title-size',
    weight: 'font-weight.medium',
    leading: 'line-height.tight',
    tracking: 'tracking.body',
  },
  /**
   * 通用选项行主文字。任务清单通过 TASK_ROW_TEXT 单独指定。
   *
   * 🔴 **2026-11-02 字重 400 → 500。** 理由不是"看着更好看"，是**层级塌了**：
   * 全仓 132 处字号声明里 116 处（88%）落在 11/12/14 三档，而标题是 16、元信息
   * 原本是 14 —— 16:14 = **1.14**，在阅读距离上不构成层级，两行读起来是同一层。
   * 单靠字号拉不开，就只能用**字重**拉：这是最高频样式唯一能同时压住元信息、
   * 又不改变行高的杠杆（`row-meta` 同步降到 12，见下）。
   *
   * 多行任务标题沿用 relaxed。按用户字号和行距解析，禁止把绝对行高固定在组件上。
   */
  'row-title': {
    size: 'font-size.base',
    weight: 'font-weight.medium',
    leading: 'line-height.relaxed',
    tracking: 'tracking.body',
  },
  /**
   * 详情面板里那一行的标题（同一个 `<TaskRow>`，`density="detail"` 那一档）。
   *
   * 🔴 为什么是 `font-size.xl`（20）而不是 `lg`（18）：本文件上面刚用比值判过
   * "16:14 = 1.14 在阅读距离上不构成层级"。18:16 = **1.125**，比它抱怨的那个还小 ——
   * 加一档却读不出差别，等于把"大字档"变成一个没人能验证的形容词。
   * 20:16 = 1.25（与列表行分得开），20:12（`row-meta`）= 1.67（与元信息更分得开）。
   *
   * ⚠️ 字重**沿用** `row-title` 的 medium，不靠加粗补层级：
   * 这一档要的是"同一条信息在详情里更大"，不是"更强的强调"；
   * 换字重会让详情标题与 `headline`（semibold）那两个角色又混起来。
   * 行高也沿用 `normal` —— 收紧到 `tight` 在 20px 上会让换行标题的汉字粘在一起（同 `row-title` 那条理由）。
   */
  'detail-title': {
    size: 'font-size.xl',
    weight: 'font-weight.medium',
    leading: 'line-height.normal',
    tracking: 'tracking.body',
  },
  /**
   * 任务行的次要信息：日期、清单名、标签、重复规则。
   *
   * 🔴 **2026-11-02 字号 14 → 12。** 它和标题的比值是这一档存在的全部意义：
   * 16:14 = 1.14（读不出层级），16:12 = **1.33**（一眼分层）。
   * 元信息是第三层角色 —— 扫读时**应该被跳过**；14px 让它在视觉上够得着正文，
   * 于是每一行都在争注意力。12px 也是 `caption` 的档（密集列表的通行取值），
   * 两者的差别留在**字重**上（这里 400，`caption` 是 500），
   * 所以它们仍是两个角色，不是同值冗余。
   */
  'row-meta': {
    size: 'font-size.xs',
    weight: 'font-weight.regular',
    leading: 'line-height.normal',
    tracking: 'tracking.body',
  },
  /** 计数、徽标、辅助说明。 */
  caption: {
    size: 'font-size.xs',
    weight: 'font-weight.medium',
    leading: 'line-height.normal',
    tracking: 'tracking.caption',
  },
  /**
   * 次级可点文字与字段标签（14px / 500）。
   *
   * 🔴 2026-11-17：登录/注册页此前把 `caption`(12, caption1 档) 用在**字段标签**和
   * **可点动作**（忘记密码 / 创建一个 / 返回 / 其他登录方式 / 先离线使用）上，
   * 在白底大留白的登录页上读到「明显偏小」。12px 是注记档，不是动作档。
   * 这一档给 14px/medium，承接「字段标签 + 次级动作 + 次级说明」，
   * 把 12px 收回到真正的辅助注记。
   *
   * 与 `numeric-body` 不重复：那枚是**等宽数字**（tabular-nums），这枚是普通文字。
   */
  'body-sm': {
    size: 'font-size.sm',
    weight: 'font-weight.medium',
    leading: 'line-height.normal',
    tracking: 'tracking.body',
  },
  /**
   * 标签栏文字。小字号下限（11px），因此字距放宽。
   * 字重直接引用 `font-weight.medium` —— 刻意不为标签栏单设一个字重 token，
   * 那会制造第二个权威（改一处漏一处且不报错）。
   */
  'tab-label': {
    size: 'nav.tab-label-size',
    weight: 'font-weight.medium',
    leading: 'line-height.tight',
    tracking: 'tracking.caption',
  },
  /**
   * 面板小标题（AI 面板的 `ht-ai__head` 那一行）。
   *
   * 🔴 它是从 web 的 `.ht-ai__head` 提取共享组件时**补出来的**：
   * 那条规则是"面板基础字号（xs）+ `font-weight: 600`"，
   * 而语义样式里最接近的 `row-title` 是 `font-size.base`（16px）——
   * 直接用会让面板标题明显变大。与其在共享组件里写裸的 `fontWeight`，
   * 不如把"小标题"这个**角色**命名出来：角色是稳定的，值可以调。
   */
  'panel-title': {
    size: 'font-size.xs',
    weight: 'font-weight.semibold',
    leading: 'line-height.tight',
    tracking: 'tracking.body',
  },
  /**
   * 角标数字（标签栏图标右上角的计数）。
   *
   * 与 `caption` **不合并**，尽管只差 1px：`caption` 是正文里的辅助说明，
   * 阅读距离 30–50cm；角标是 18px 圆里的一两个字符，要在图标笔画旁边被一眼读到。
   * 后者需要更重（semibold）才在那么小的尺寸下立得住 —— 这是排版意图的差别，
   * 不是字号的差别。合并会让其中一处必然是错的。
   *
   * 等宽是必须的：否则计数从 9 变 10 时，角标宽度会变，图标跟着抖动。
   */
  badge: {
    size: 'nav.tab-label-size',
    weight: 'font-weight.semibold',
    leading: 'line-height.tight',
    tracking: 'tracking.caption',
    tabularNums: true,
  },
  /** 番茄钟倒计时等**大**数字。必须等宽。 */
  'numeric-display': {
    size: 'font-size.4xl',
    weight: 'font-weight.bold',
    leading: 'line-height.tight',
    tracking: 'tracking.display',
    tabularNums: true,
  },
  /**
   * 专注计时的大数字 —— 比 `numeric-display` 大一档（5xl=72px）。
   * 只在沉浸式专注页用：它是这一屏唯一的主角，字号要压过其它一切。
   */
  'focus-display': {
    size: 'font-size.5xl',
    weight: 'font-weight.bold',
    leading: 'line-height.tight',
    tracking: 'tracking.display',
    tabularNums: true,
  },
  /** 概览指标。比正文突出，但不与计时器的大数字争夺层级。 */
  'numeric-summary': {
    size: 'font-size.2xl',
    weight: 'font-weight.semibold',
    leading: 'line-height.tight',
    tracking: 'tracking.title',
    tabularNums: true,
  },
  /** 行内数字（时长、次数、日期跨度）。必须等宽。 */
  'numeric-body': {
    size: 'font-size.sm',
    weight: 'font-weight.medium',
    leading: 'line-height.normal',
    tracking: 'tracking.body',
    tabularNums: true,
  },
} as const satisfies Record<string, TextStyleSpec>;

export type TextStyleName = keyof typeof TEXT_STYLES;

/** 解析后的样式：可直接展开进 React Native 的 `Text` style。 */
export interface RnTextStyle {
  /**
   * 字体族。**只有宿主打包了自定义字体时才填**（`native.fontSans`），省略 = 系统字体。
   * 2026-11-27 加：共享组件的 `<Text>` 直接吃这几档样式，字体必须并进样式才覆盖得到。
   */
  readonly fontFamily?: string;
  readonly fontSize: number;
  /**
   * RN 的 `fontWeight` 是字符串联合（`'400' | '500' | …`），
   * 而 design token 里存的是数字。这里显式转换 —— 传数字在部分 RN 版本上
   * 会被忽略并静默回退到 regular。
   */
  readonly fontWeight: '400' | '500' | '600' | '700';
  readonly lineHeight: number;
  readonly letterSpacing: number;
  /**
   * 等宽数字。`tabular-nums` 是唯一需要的字形特性。
   *
   * ⚠️ 用**可变元组**而不是 `readonly ['tabular-nums']`：RN 的 `TextStyle.fontVariant`
   * 类型是 `FontVariant[]`（可变数组），readonly 元组**不能**赋给它 ——
   * 于是 `style={text['numeric-display']}` 会在每个消费点报类型错。
   * 一开始我写成 readonly，`tsc` 在四个文件里同时报出来。
   */
  readonly fontVariant?: ['tabular-nums'];
  /**
   * 默认前景色。**这是这一层唯一随主题变的字段**（排版四件套不随主题变，
   * 见文件头约束 4 与 `tests/typography.spec.ts` 那条拆开的断言）。
   *
   * 🔴 它不是"锦上添花"，是**缺省即隐形**的修补：RN / RNW 的 `Text` 不写颜色时
   * 用的是自己的纯黑基类，**不会**继承宿主的 `body { color }`（实测：
   * `packages/design-system/src/reset.css` 给 body 设了 `--ht-color-foreground`，
   * 而日历月份标题在暗色下仍然计算成 `rgb(0, 0, 0)` = 1.15:1）。
   *
   * ⚠️ 需要别的颜色在消费点覆盖即可 —— style 数组里后面的胜出。
   */
  readonly color: string;
}

/**
 * 把语义样式解析成 RN 可直接消费的**具体数值**。
 *
 * 做四件事，每件都对应一个"不报错的失败"：
 *   1. 行高倍数 → 绝对点值（否则行高塌成 1.5pt）
 *   2. 字距 em 比例 → 点值（否则字距小到等于没有）
 *   3. 字重数字 → 字符串（否则可能被静默忽略）
 *   4. 补默认前景色（否则暗色下是**黑字黑底**，见约束 4）
 */
export function resolveTextStyle(
  name: TextStyleName,
  tokens: HeytaNativeTokens,
): RnTextStyle {
  const spec: TextStyleSpec = TEXT_STYLES[name];
  const fontSize = tokens[spec.size];
  const weightNum = tokens[spec.weight];

  if (typeof fontSize !== 'number') {
    throw new TypeError(`${name}: 字号 token ${spec.size} 不是数值（实际 ${typeof fontSize}）`);
  }
  if (typeof weightNum !== 'number') {
    throw new TypeError(`${name}: 字重 token ${spec.weight} 不是数值（实际 ${typeof weightNum}）`);
  }

  const fontWeight = String(weightNum) as RnTextStyle['fontWeight'];
  if (!/^[1-9]00$/.test(fontWeight)) {
    throw new RangeError(`${name}: 字重 ${fontWeight} 不是合法的 100–900 档位`);
  }

  return {
    fontSize,
    fontWeight,
    lineHeight: resolveLineHeight(tokens[spec.leading] as number, fontSize),
    letterSpacing: resolveTracking(tokens[spec.tracking] as number, fontSize),
    color: tokens['color.foreground'],
    ...(spec.tabularNums === true ? { fontVariant: ['tabular-nums'] as ['tabular-nums'] } : {}),
  };
}

/** 一次性解析全部样式。组件通常在模块级调用一次并缓存。 */
export function resolveAllTextStyles(
  tokens: HeytaNativeTokens,
): Record<TextStyleName, RnTextStyle> {
  const out = {} as Record<TextStyleName, RnTextStyle>;
  for (const name of Object.keys(TEXT_STYLES) as TextStyleName[]) {
    out[name] = resolveTextStyle(name, tokens);
  }
  return out;
}

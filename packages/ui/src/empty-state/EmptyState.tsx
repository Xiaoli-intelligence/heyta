/**
 * 空态（共享 · 唯一权威定义）
 * ==============================
 *
 * M3 的收编主角：**"没有内容时画什么"只有这一个实现。**
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 为什么需要它（不是"少写点代码"）
 * ─────────────────────────────────────────────────────────────────────────
 *
 * 判据出处 `docs/research/dida-view-unification.md`：
 *   · §1.6「空态：居中一句「没有任务」—— **一个组件一句话**」
 *   · §3 判据 3「空态只有**一个**实现 + 一套词条」
 *   · §5 不变量「**空态只有一个**」
 *
 * 实测的形状**不是**"一个实现"：web 壳里有一份 `function EmptyState`
 * （`apps/web/src/App.tsx`，渲染 `ht-empty` 三件套），mobile kit 里有一份
 * `export function EmptyState`（`apps/mobile/src/ui/kit.tsx`），而共享层
 * `packages/ui` 只有 `TaskList.emptyMessage?: string` —— 一句话，装不下
 * icon + title + hint。两端各写一份的代价不是"多写几行"：它们对
 * "hint 缺失时该不该渲染一行""detail 该不该报错"这类问题**各自回答**，
 * 而两份答案之间的差异**不会让任何测试变红**（与 `FocusPanel.tsx` 文件头
 * 记的是同一类事故）。
 *
 * 这个文件就是那个缺失的权威实现。`scripts/check-empty-state.mjs` 的
 * 断言 C 把**它**登记为唯一权威定义处。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 文案由宿主注入，本文件**不 import `@heyta/i18n`**
 * ─────────────────────────────────────────────────────────────────────────
 *
 * 和 `TaskList.tsx` / `FocusPanel.tsx` 同一个理由：i18n 包曾自己带一份 React，
 * 让 Android 产物出现两个 React 实例，报错位置离根因很远 —— 仓库里因此有
 * `check:mobile-bundle` 盯着。共享层是四端共用的，它一旦拖进 React，
 * 四个端会**同时**中招。所以四个槽位收的全是**已经翻译好的字符串**，
 * 模板留在有 i18n 的那一侧。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 只用 RN 原语；颜色 / 字号 / 间距全部走 token
 * ─────────────────────────────────────────────────────────────────────────
 *
 * `View` / `Text` 在 `react-native-web` 上都有等价实现，`<div>` 在 iOS 上
 * 不存在。图标走 `../icon/Icon.tsx`（数据来自框架无关的 `lucide`，渲染用
 * `react-native-svg`），所以四个端画的是同一个字形。
 *
 * **没有任何裸值** —— `check:design` 会拦。间距取 `space.*`、图标边长取
 * `icon.xl`、颜色取语义色、排版取 `useHeytaText()` 的语义样式
 * （行高在 CSS 里是倍数、在 RN 里是点值，自己拼一定会有人漏掉那次乘法）。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * ⚠️ 收编时两端各自要丢掉的东西（外观**故意**以本文件为准）
 * ─────────────────────────────────────────────────────────────────────────
 *
 *   | 项 | web 壳 | mobile kit | 本文件 | 理由 |
 *   |---|---|---|---|---|
 *   | 图标边长 | `40`（裸值） | `icon.xl`(32) | `icon.xl` | 40 不是 token；32 是 |
 *   | 图标颜色 | `color.border-strong` | `color.foreground-subtle` | `foreground-subtle` | 前者是**边框**色被当成了前景色 |
 *   | 标题排版 | `font-size.base` + medium | `section-title` | `section-title` | 语义样式，不拼字号 |
 *   | 提示排版 | `font-size.sm`（继承 subtle） | `row-meta` + subtle | `row-meta` | 同上 |
 *   | 描边权重 | lucide 默认 2 | `1.5` | `1.5` | 大号字形配细描边，笔画才不糊 |
 *
 * 这张表是**给收编者看的**：两端收编成薄转发时，这几处差异会真的改变
 * 屏幕上的像素 —— 它们是"统一"的代价，不是 bug。
 */

import React, { useMemo } from 'react';
import { StyleSheet, Text, View, type ViewProps } from 'react-native';
import { HeytaIcon } from '../icon/Icon.js';
import { useHeytaText, useHeytaTokens, useHeytaUiLocale } from '../theme.js';
import { toEmptyStateViewModel, type EmptyStateSlots } from './model.js';
import { StateIllustration } from './StateIllustration.js';

export type {
  EmptyStateDetailTone,
  EmptyStateSize,
  EmptyStateSlots,
} from './model.js';

export interface EmptyStateProps extends EmptyStateSlots {
  /**
   * 测试 / 真机验收用的定位钩子。
   *
   * ⚠️ 两端的既有站点把 `data-testid` 直接写在空态根节点上
   * （`timeline-view-empty` / `gantt-empty` / `passkeys-empty`…），
   * 而 `scripts/check-empty-state.mjs` 的断言 B 用 `*empty*` 的 testid
   * 识别手写站点。收编这些站点时**必须**把这个 testID 传进来，
   * 否则 e2e 的定位钩子和门禁的登记项会**同时**静默消失。
   */
  readonly testID?: string | undefined;
}

export function EmptyState(props: EmptyStateProps): React.JSX.Element {
  const { testID } = props;
  const tokens = useHeytaTokens();
  const text = useHeytaText();

  // 🔴 **整个 props 对象交给模型**，不是逐个挑字段。
  //    原来这里写的是 `toEmptyStateViewModel({ icon, title, hint, detail, detailTone })`
  //    —— 新加 `size` 档时忘了往里加一个，于是**模型完全正确、组件永远画页面档**：
  //    442 条用例全绿（它们测的是模型），而真机截图上那行"还没有通行密钥"被撑成
  //    居中的一大块。"props → 模型"这条缝只有实际渲染能判，所以这里从设计上
  //    把它消掉：加新槽位时不可能再漏传。
  const inheritedLocale = useHeytaUiLocale();
  const view = toEmptyStateViewModel({ ...props, locale: props.locale ?? inheritedLocale });

  const styles = useMemo(
    () =>
      StyleSheet.create({
        root: {
          alignItems: 'center',
          justifyContent: 'center',
          gap: tokens['space.3'],
          paddingVertical: tokens['space.12'],
          paddingHorizontal: tokens['space.6'],
        },
        // RN 的 Text **不继承**父级对齐，所以每一行都要自己写。
        centered: { textAlign: 'center' },
        title: { color: tokens['color.foreground-muted'] },
        hint: { color: tokens['color.foreground-subtle'] },
        detailSubtle: { color: tokens['color.foreground-subtle'] },
        // 动作槽：宿主给的那一枚控件住在**这一块区域里**，所以跟着根节点居中。
        action: { alignItems: 'center', gap: tokens['space.2'] }, 
        detailDanger: { color: tokens['color.danger'] },
        // 🔴 `section` 档：**不居中、不占页面高度**。它画的是"卡片里的一行占位"，
        //    所以根节点除了行间距什么都没有 —— 沿用页面档的 `paddingVertical: space.16`
        //    会把设置页撑出一大块空白，那是视觉回归，不是统一。
        rootSection: { gap: tokens['space.2'] },
        // 🔴 `line` 档：**一行辅助文字**。它住在分组标签下面（侧栏"今天"、
        //    卡片的小节标题下面），所以它既不能有页面档的大内边距，也不能有
        //    `section` 档那行 `row-title` + `foreground` 的标题权重 ——
        //    占位行比重还高的话，它就在跟自己的分组标签争重心（层级倒置）。
        rootLine: { gap: tokens['space.1'] },
        // 🔴 `card` 档：**居中但紧凑**。它是 `page` 的紧凑版，所以
        //    **只继承"居中"这一条，一级上下留白都不继承** ——
        //    `page` 的 `paddingVertical: space.16`（64px）×2 在 24rem 的下拉面板、
        //    月历格、日档那条"带"里会把"没有内容"画成一整块空白。
        //    外框的内边距归**所在卡片**（这一档的契约就是"留白由容器给"），
        //    这里只保留 `space.2` 的行距。
        //    ⚠️ 与 `section`/`line` 同一条：不画图标、不画插画 ——
        //    那条判断在 `model.ts` 的 `GRAPHICS_SIZES` 里，不在这里写 `if`。
        rootCard: {
          alignItems: 'center',
          justifyContent: 'center',
          gap: tokens['space.2'],
        },
        // 区块档的标题必须和下一步提示拉开层级：标题是事实，提示是行动。
        // 使用语义 `row-title`（base + semibold）并配 foreground，避免空态退化成
        // 两行同权重的灰色说明文字；页面档仍使用 section-title + muted。
        titleSection: { color: tokens['color.foreground'] },
        // 一行档反过来：整行都是辅助信息，所以颜色与 `hint` 同档。
        titleLine: { color: tokens['color.foreground-subtle'] },
      }),
    [tokens],
  );

  const size = view.size;
  // 🔴 四档各自的根节点，**任何一档都不许"落到兜底分支"**：
  //    `styles.root` 带 `space.16` 的页面级留白，非 `page` 档掉进去
  //    都会把紧凑的容器撑成一块空白（`card` 就是这么被错用的）。
  //    所以这里写成显式的四支、不写 `: styles.root` 这种兜底 ——
  //    新增第五档时 TS 不会报错（联合类型变宽不是错），但
  //    `packages/ui/tests/empty-state-model.spec.ts` 的源码形状判据会拦住它。
  const rootStyle =
    size === 'page'
      ? styles.root
      : size === 'card'
        ? styles.rootCard
        : size === 'section'
          ? styles.rootSection
          : styles.rootLine;

  // 🔴 页面级空态在 DOM 上打一个稳定标记，供 Web 宿主 CSS 把"只装一张空态"
  //    的那个直接子块竖直居中（`apps/web/src/styles/app/controls.css` 的
  //    `.ht-content > :has([data-ht-empty-state])`）。`dataSet` 是 react-native-web
  //    专有 prop（在它的 forwardedProps 白名单里，产出 `data-*`），react-native 的
  //    `ViewProps` 里没有 ⇒ 必须 cast（做法与 `CategoryReport.tsx` 的 `dataCellTitle`
  //    相同）。原生端当成未知 prop 忽略，不改行为、不崩。
  const webMarker: ViewProps =
    size === 'page' ? ({ dataSet: { htEmptyState: 'page' } } as unknown as ViewProps) : {};

  return (
    <View style={rootStyle} accessibilityRole={view.a11yRole} testID={testID} {...webMarker}>
      {/* 装饰性图标：**不给 label** —— 读屏不该把"这里有个图标"念一遍，
          它旁边的标题已经说清了一切（与两端既有的 aria-hidden 同义）。
          `section` / `line` 档拿不到图标：那条判断在 `model.ts` 里，不在这里。 */}
      {view.icon === undefined ? null : (
        <HeytaIcon
          data={view.icon}
          size={tokens['icon.xl']}
          color={tokens['color.foreground-subtle']}
          strokeWidth={1.5}
        />
      )}

      {view.illustration === undefined ? null : (
        <StateIllustration
          variant={view.illustration}
          locale={view.locale}
          motion={view.illustrationMotion}
          size="page"
          testID={testID === undefined ? undefined : `${testID}-illustration`}
        />
      )}

      {/* 🔴 档位样式写在**调用点**，不先收进 `const titleStyle`：
          `scripts/check-text-color.mjs` 是**结构判据**,它只认开标签里直接出现的
          `text['…']` / `styles.x`，跟着局部变量走不到 —— 收进变量会让这一行
          在门禁里永远算"没有前景色"（而它其实有）。别为了好看把它提上去。 */}
      <Text
        style={
          size === 'line'
            ? [text['row-meta'], styles.titleLine]
            : size === 'section'
              ? [text['row-title'], styles.titleSection]
              : size === 'card'
                ? // `card` 是 `page` 的紧凑版：标题降一档（`section-title` → `row-title`），
                  // 颜色仍用 `page` 那枚 muted —— 不另立一套层级主张。
                  [text['row-title'], styles.centered, styles.title]
                : [text['section-title'], styles.centered, styles.title]
        }
      >
        {view.title}
      </Text>

      {/* `hint` 可以整个省略 —— §1.6 的实测形状就是"居中一句"。 */}
      {view.hint === undefined ? null : (
        <Text
          style={
            size === 'page' || size === 'card'
              ? [text['row-meta'], styles.centered, styles.hint]
              : [text['row-meta'], styles.hint]
          }
        >
          {view.hint}
        </Text>
      )}

      {/*
        * 🔴 动作槽**没有默认值**：`view.action` 是 `undefined` 时这一格一格都不画 ——
        * "纯无内容态不制造假动作"就是靠这个省略方向成立的（对照臂见
        * `apps/web/tests/empty-state-action.spec.tsx`：不传 ⇒ 空态里零枚可点控件）。
        * 节点本身由宿主给（Web 一枚 `<button>`、原生一枚 `Pressable`），
        * 共享层不知道它的形状，所以也不会替它挑样式。
        */}
      {view.action === undefined ? null : <View style={styles.action}>{view.action}</View>}

      {view.detail === undefined ? null : (
        <Text
          accessibilityRole={view.detailRole}
          // 只有错误详情值得被选中复制（用户要拿去反馈）；说明性文字不给，
          // 免得长按选中一片空白。
          selectable={view.detailTone === 'danger'}
          style={[
            text.caption,
            // `card` 与 `page` 都是居中的（它们是同一条轴线上的两档），
            // `section` / `line` 左对齐。
            size === 'page' || size === 'card' ? styles.centered : undefined,
            view.detailTone === 'danger' ? styles.detailDanger : styles.detailSubtle,
          ]}
        >
          {view.detail}
        </Text>
      )}
    </View>
  );
}

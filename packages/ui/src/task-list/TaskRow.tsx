/**
 * `TaskRow` —— **一行的唯一实现**，带一个有界的 `density` 维度
 * =============================================================
 *
 * 出处：`docs/research/dida-view-unification.md` §4.2（本文最重要的一条）：
 *
 * > **判据**：四象限卡里的行 = `<TaskRow density="compact" />`，
 * > 日历格里的行 = `<TaskRow density="minimal" />`。**不是三份 JSX。**
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 这个文件是从 `TaskList.tsx` 的 `renderItem` 里**抽出来的**，不是重写的
 *
 * 2026-09-28 实测：`TaskList` 把行的 JSX **内联在 `renderItem` 里**，
 * 于是"四象限复用共享 `TaskList`"只做到了"不再有第二份行"，
 * **没做到"同一行、多档密度"** —— 而后者才是"让「一行」只有一个实现、
 * 其余全部推导出来"里**"推导"**那一半（缺口的完整记录见
 * `docs/plans/multi-platform-adaptation.md` 的「M3 §4.2 的 `density` 契约」一节）。
 *
 * 抽取的**唯一判据**是"默认档逐字节不动"：默认档（`comfortable`）的样式对象
 * 与 JSX 与原 `renderItem` 里的那段**字面相同**，所以 `TaskList` 的行为
 * 与抽取前一致（现有 web / ui 测试**一行未改**即为此的判据）。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 分工（与 `TaskBadges.tsx` / `TaskList.tsx` 同一套边界）
 *
 * | 共享组件负责 | 宿主负责 |
 * |---|---|
 * | 行骨架（勾选框 + 标题 + 插槽位置、44 触控区补偿、无障碍 role/state） | 插槽**内容**（截止文案、优先级色、删除按钮…） |
 * | `density` 的三档差异（见 `density.ts` 的 `DENSITY_SPEC`） | **在哪一档用哪个容器**（列表=默认 / 象限=compact / 日历=minimal） |
 *
 * 🔴 **密度差异只在 `DENSITY_SPEC` 里定义**，本文件里**没有**
 * `if (density === …)` 这种散落分支 —— 这也是
 * `tests/task-row-density.spec.ts` 用源码级断言钉住的一条。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 只用 RN 原语，不 import 任何 DOM 标签、不 import `@heyta/i18n`
 *
 * 与 `TaskList.tsx` 的文件头同一条理由：`<div>` 在 iOS 上不存在，
 * 而 i18n 包一旦拖进第二份 React，四个端会同时中招。文案一律由宿主经
 * `labels` / `renderMeta` / `renderTrailing` 注入。
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View, type DimensionValue } from 'react-native';
import { TASK_ROW_SHAPE, TASK_ROW_TEXT } from '@heyta/design-system';
import { CheckCircle2 } from 'lucide';
import { HeytaIcon } from '../icon/Icon.js';
import { useHeytaText, useHeytaUiTheme } from '../theme.js';
import { checkboxSpring, planCheckboxMotion } from '../control/checkbox-motion.js';
import { springTokensOf } from '../overlay/spring-physics.js';
import type { CategoryColorToken } from '../categories/model.js';
import { resolveTaskRowDensity, type TaskRowDensity } from './density.js';
import type { TaskRow as TaskRowModel } from './model.js';
import { priorityColorToken } from './priority-color.js';
import { SwipeReveal } from './SwipeReveal.js';
import { deleteNeedsConfirm, type TaskRowSwipeSpec } from './row-actions.js';

/**
 * 行级无障碍文案。**每一项都是一整句**，不要用前缀拼标题。
 *
 * ⚠️ 这个名字是 `TaskListLabels` 的**新家**：`TaskList.tsx` 从本文件
 * 把它转发出去（`export type { TaskRowLabels as TaskListLabels }`），
 * 于是 `@heyta/ui` 的公开名与 `index.ts` 的导出行都不用动。
 * 之所以搬到这里：`TaskList` import `TaskRow`（值），若 `TaskRow` 再
 * import `TaskList`（类型），就成了**互相 import** —— 抽出来的第一版就是这样，
 * 类型在 ESM 循环里是能过、但方向已经反了。
 */
export interface TaskRowLabels {
  /** 未完成时勾选框的念法，如「完成：买牛奶」。 */
  readonly toggleOn?: (row: TaskRowModel) => string;
  /** 已完成时勾选框的念法，如「取消完成：买牛奶」。 */
  readonly toggleOff?: (row: TaskRowModel) => string;
  /** 选择态下勾选框的文案。 */
  readonly selectOn?: (row: TaskRowModel) => string;
  readonly selectOff?: (row: TaskRowModel) => string;
  /** 整行可点时它的念法，如「打开：买牛奶」。 */
  readonly open?: (row: TaskRowModel) => string;
}

/**
 * 行模型类型，**与组件同名**。
 *
 * 🔴 这不是巧合，是被 TypeScript 逼出来的：`@heyta/ui` 的桶文件
 * （`index.ts`）**不能**把"模型类型 `TaskRow`"与"组件值 `TaskRow`"
 * 从两个模块各转出一次 —— 实测 `tsc` 报 `TS2300: Duplicate identifier 'TaskRow'`。
 * 函数声明与接口声明**可以合并**，所以这里让同一个名字同时承担两种含义：
 *   - 值空间：`TaskRow` 是这个函数组件（`import { TaskRow } from '@heyta/ui'`）；
 *   - 类型空间：`TaskRow` 是 `model.ts` 的行模型（`type TaskRow` 用法一字不改）。
 * 结构上它与 `TaskRowModel` 完全一致，现有消费者（`apps/web` 的
 * `type TaskRow as SharedTaskRow` 等）拿到的东西没有任何变化。
 */
export interface TaskRow extends TaskRowModel {}

export interface TaskRowProps {
  /** 渲染用的行模型（`model.ts` 的 `toTaskRow` 产出）。 */
  readonly row: TaskRowModel;
  /**
   * 紧凑度。默认 `'comfortable'`（= 抽取之前列表里的那一档）。
   * 差异只在 `density.ts` 的 `DENSITY_SPEC` 里定义。
   */
  readonly density?: TaskRowDensity;
  /** 勾选/取消勾选。**不要在组件内部改数据** —— 变更必须走宿主的 action 层。 */
  readonly onToggleTask: (taskId: string) => void;
  /**
   * 点整行的行为。**给了就打开详情；不给时整行不可点。**
   *
   * 🔴 刻意**不**把"没给 `onOpenTask`"降级成"点行 = 切换完成"：
   * 那个默认值会让"忘了传"表现成**点一下就误完成一条任务**。
   */
  readonly onOpenTask?: (taskId: string) => void;
  /**
   * 长按行的入口。🔴 本组件**不认识**"长按算哪件事"：
   * 移动端现在把它用作**上下文菜单**（`docs/plans/row-actions-redesign.md` §3.4），
   * 进入批量选择态之后宿主又把同一个回调改派成勾选/取消勾选 ——
   * 手势归派是宿主那一层的一行三元，写在组件里就变成第二份裁决。
   * Web 不传则保持原行为（行不可长按）。
   */
  readonly onLongPressTask?: (taskId: string) => void;
  /**
   * **左滑露出的动作**（移动端第二入口，§3.4/§9.3）。
   *
   * 不传 = 这一行**完全不响应横向手势**（Web、日历格、四象限都不传）。
   * 🔴 滑动只负责"露出来"，执行永远来自那枚按钮自己的点击 —— 没有"滑到底即删"。
   * 与 `density` 的关系走 `DENSITY_SPEC` 的 `showTrailing`（行尾那一档不渲染的
   * 密度同样不露动作），所以这里**没有** `if (density === …)` 分支。
   */
  readonly swipeActions?: (row: TaskRowModel) => TaskRowSwipeSpec | null;
  readonly labels?: TaskRowLabels;
  /** 标题槽覆盖（例如桌面端选中后再次点击标题进入原位重命名）；返回 `undefined` 则走默认标题。 */
  readonly renderTitle?: (row: TaskRowModel) => React.ReactNode | undefined;
  /** 行首行右侧的元信息（归属 / 截止 / 优先级…）。`minimal` 档不渲染它。 */
  readonly renderMeta?: (row: TaskRowModel) => React.ReactNode;
  /** 行首行尾部的附加标记与拖拽手柄。`minimal` 档不渲染它。 */
  readonly renderTrailing?: (row: TaskRowModel) => React.ReactNode;
  /** 标题正下方的离散副行（备注单行摘要 / 彩色标签胶囊行）。无内容返回 `null` 时不占高度。 */
  readonly renderSubline?: (row: TaskRowModel) => React.ReactNode;
  /** 正在处理中的这一行 —— 用于置灰、避免连点发出两条变更。 */
  readonly busy?: boolean;
  /**
   * 键盘选中（"高亮光标"）在这一行上。默认 `false`，不传时逐字节等价。
   *
   * 🔴 它表达的是**"回车会打开哪一条"**，不是"这条被勾选了"，所以两件事
   * 必须用不同的视觉通道：勾选框已经被"完成 / 未完成"占了，高亮只能另找。
   *
   * 底色用 `color.primary-subtle` 而**不是**实心主色：宿主经 `renderMeta`
   * 注入的截止徽章 / 优先级徽章是宿主自己上色的（红、蓝都有），
   * 换成深蓝底会让那些徽章**读不出来**。浅底 + 原字色对所有宿主安全。
   */
  readonly active?: boolean;
  /** 批量选择态中的行。它是视图态，不进入 op-log。 */
  readonly selected?: boolean;
  /** 选择态把行首勾选框切换为批量选择控件。 */
  readonly selectionMode?: boolean;
  /**
   * 行首那枚「清单图标」该用什么颜色（**产品拍板：只有清单图标着色**，2026-11-08）。
   *
   * 🔴 **缺席 = 关**，而"关"是**不渲染那个节点**，不是 `opacity: 0`、也不是透明色。
   * 判据（`packages/ui/tests/task-row-icon-color.spec.ts`）：不传 ⇒ 树里没有那枚节点。
   *
   * 为什么是宿主给**颜色**而不是给清单/标签：
   * 共享层不查实体表（与 `EmptyState` 同一条边界：不拖 store、不拖 i18n）。
   * 宿主按「按清单 / 按标签 / 关」三态解析好，这里只负责画或不画。
   */
  readonly iconColorToken?: CategoryColorToken | undefined;
  /** 行身底色（透传给 SwipeReveal）：白卡列表传 color.surface，避免灰行压在白卡上。 */
  readonly rowSurfaceColor?: string;
}

export function TaskRow({
  row,
  density: explicitDensity,
  onToggleTask,
  onOpenTask,
  onLongPressTask,
  swipeActions,
  labels,
  renderTitle,
  renderMeta,
  renderTrailing,
  renderSubline,
  busy = false,
  active = false,
  selected = false,
  selectionMode = false,
  iconColorToken,
  rowSurfaceColor,
}: TaskRowProps): React.JSX.Element {
  // `reducedMotion` 与 tokens 来自同一个 context —— 这里换成 `useHeytaUiTheme`
  // 而不是多调一次 `useHeytaTokens`，避免两个 hook 各读一次 Provider。
  const { tokens, reducedMotion, rowDensity } = useHeytaUiTheme();
  const density = explicitDensity ?? rowDensity;
  const text = useHeytaText();

  /**
   * 🔴 **档位解析只有这一处。** `density` 只是个选择器，规格来自
   * `DENSITY_SPEC`；下面的 JSX 与样式**只读 `spec`，不读 `density`**。
   */
  const spec = resolveTaskRowDensity(density);

  /**
   * 勾选状态。三处 JSX（`aria-checked` / 方框底色 / 勾）必须读**同一个**值 ——
   * 此前那个 `selectionMode ? selected : row.done` 在文件里抄了三遍，
   * 任何一处漏改都会表现成"看着勾上了，读屏说没勾"。
   */
  const checked = selectionMode ? selected : row.done;

  /**
   * 勾选动效：**判定在纯函数里**（`control/checkbox-motion.ts`，有 node 测试），
   * 这里只负责把判定摆到 `Animated` 上。
   *
   * 🔴 弹簧走 `springFor('move')`，不在这里写 `stiffness: 246` 一类数字 ——
   * 那会让设计系统调参时这一处静默留在旧手感上。
   */
  const springs = useMemo(() => springTokensOf(tokens), [tokens]);
  const spring = useMemo(() => checkboxSpring(springs), [springs]);

  const boxScale = useRef(new Animated.Value(1)).current;
  const tickScale = useRef(new Animated.Value(1)).current;
  const tickOpacity = useRef(new Animated.Value(checked ? 1 : 0)).current;
  const previousChecked = useRef(checked);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
  }, []);

  useEffect(() => {
    const plan = planCheckboxMotion(previousChecked.current, checked, mounted.current, reducedMotion);
    previousChecked.current = checked;

    // "不播"不等于"什么都不做"：值仍要同步到终态，否则从减动效切回普通模式、
    // 或从已完成行复用到未完成行时，会停在上一行的动画中间值上。
    if (plan.kind === 'none') {
      boxScale.setValue(1);
      tickScale.setValue(1);
      tickOpacity.setValue(checked ? 1 : 0);
      return;
    }

    if (plan.kind === 'check') {
      boxScale.setValue(plan.fromScale);
      tickScale.setValue(plan.fromScale);
      tickOpacity.setValue(plan.tickFrom);
      Animated.parallel([
        Animated.spring(boxScale, { toValue: plan.toScale, ...spring, useNativeDriver: true }),
        Animated.spring(tickScale, { toValue: 1, ...spring, useNativeDriver: true }),
        Animated.timing(tickOpacity, {
          toValue: plan.tickTo,
          duration: tokens['duration.fast'],
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    // 撤销：不缩放，只让勾淡出（"勾完有仪式，撤销没有"）。
    Animated.timing(tickOpacity, {
      toValue: plan.tickTo,
      duration: tokens['duration.fast'],
      useNativeDriver: true,
    }).start();
  }, [checked, reducedMotion, spring, tokens, boxScale, tickScale, tickOpacity]);

  // 桌面单行收紧，原生端保留完整触控区域。字号放大时由内容撑开。
  const hitHeight = Platform.OS === 'web' && spec.minHeight === TASK_ROW_SHAPE.touchTarget
    ? tokens['space.10'] : tokens[TASK_ROW_SHAPE.touchTarget];
  const minHeight = spec.minHeight === null ? undefined
    : spec.minHeight === TASK_ROW_SHAPE.touchTarget ? hitHeight : tokens[spec.minHeight] as DimensionValue;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          flexDirection: 'row',
          alignItems: 'flex-start',
          minHeight,
        },
        rule: {
          position: 'absolute',
          bottom: 0,
          left: tokens[TASK_ROW_SHAPE.touchTarget],
          right: 0,
          height: tokens['border-width.hairline'],
          backgroundColor: tokens['color.border-subtle'],
        },
        mainCol: {
          flex: 1,
          minWidth: 0,
        },
        topLine: {
          flexDirection: 'row',
          alignItems: 'center',
          minHeight,
          gap: tokens[spec.gap],
        },
        iconSlot: {
          width: tokens[TASK_ROW_SHAPE.checkboxSize],
          height: minHeight ?? hitHeight,
          alignItems: 'center',
          justifyContent: 'center',
        },
        checkboxHit: {
          width: tokens[TASK_ROW_SHAPE.touchTarget],
          height: minHeight ?? hitHeight,
          paddingRight: tokens['space.2'],
          alignItems: 'flex-end',
          justifyContent: 'center',
        },
        box: {
          width: tokens[TASK_ROW_SHAPE.checkboxSize],
          height: tokens[TASK_ROW_SHAPE.checkboxSize],
          borderRadius: tokens[TASK_ROW_SHAPE.checkboxRadius],
          borderWidth: tokens[TASK_ROW_SHAPE.checkboxBorderWidth],
          // 🔴 描边色**不在这里**：它按行的优先级逐行取（见 `priorityBorderColor`）。
          // 留在本对象里就等于"所有行一个颜色"，而 W5 要表达的正是
          // **优先级不靠一枚额外徽章、靠这枚人人都看见的圈**。
          alignItems: 'center',
          justifyContent: 'center',
        },
        boxDone: {
          backgroundColor: tokens['color.primary'],
          // 完成态的描边仍是主色：`boxDone` 排在逐行色之后（见 JSX），
          // "**做完了没有**"是这一行最要紧的判断，不能被优先级的颜色盖过去。
          borderColor: tokens['color.primary'],
        },
        // 勾的形状用文字画，避免为它引入一个图标依赖
        //（图标库正是各端不一样的那一类依赖）。
        tick: { color: tokens['color.on-primary'] },
        body: {
          flex: 1,
          // 曾在这里加过 `minWidth: 0`，理由是"弹性盒 §4.5 的自动最小尺寸 = 内容宽，
          // 长标题不肯换行会把行撑宽"。**这条假设被实测证伪了**：删掉这一行后
          // body 仍计算为 `min-width: 0px`（RNW 的 `flex: 1` 已经把 min-width 归零），
          // `scrollWidth == clientWidth`，长标题与不可断行的长 URL 都照常换行。
          // 留着它 = 一条永远通过的判据 + 一段说错原因的注释，比不写更糟。
          /**
           * 🔴 但"**归零**"和"**没有下限**"是两件事：`flex: 1` 在 RNW 上算出
           * `flex-basis: 0%`，于是 body 只拿"行尾控件要完之后剩下的"。桌面载荷实测
           * （视口 900）：行尾常驻控件要 496px，body 剩 **0px ⇒ 标题整条消失**，
           * 用户看得见"这里有一条任务"，看不见它是什么。
           * 这条**百分比下限**防的就是那个 0：窄窗口下行尾换行让位，
           * 宽窗口（≥1120）它不生效；移动端行尾只有一个删除键（≈44/390），
           * body 恒在 70% 以上，所以下限在手机上惰性。
           * 三档 A/B 与截图见 `docs/plans/ui-review-fill-zh-timeline.md` 的 G9 条目。
           */
          minWidth: '30%',
          paddingVertical: tokens[spec.bodyPaddingBlock] as DimensionValue,
          gap: tokens[spec.gap],
        } as const,
        titleDone: {
          color: tokens['color.foreground-subtle'],
          // 已完成加删除线。**不能只靠颜色变淡** —— 那会漏掉色觉障碍用户，
          // 而"这条到底做完了没有"是列表里最要紧的一个判断。
          // `textDecorationLine` 是 RN 的样式枚举，不是设计尺度，无需 token。
          textDecorationLine: 'line-through',
        } as const,
        metaRow: {
          flexShrink: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: tokens[TASK_ROW_SHAPE.metaGap],
        },
        /**
         * 键盘选中的高亮（见 `TaskRowProps.active`）。
         * 只加底色与圆角，**不动任何几何** —— 光标上下移动时行宽、
         * 勾选框位置、文字基线都不能跳。
         */
        rowActive: {
          backgroundColor: tokens['color.primary-subtle'],
          borderRadius: tokens['radius.md'],
        },
        rowSelected: {
          backgroundColor: tokens['color.primary-subtle'],
          borderRadius: tokens['radius.md'],
        },
      }),
    [hitHeight, minHeight, spec, tokens],
  );

  const toggleLabel = selectionMode
    ? selected
      ? (labels?.selectOn?.(row) ?? row.title)
      : (labels?.selectOff?.(row) ?? row.title)
    : row.done
      ? (labels?.toggleOff?.(row) ?? row.title)
      : (labels?.toggleOn?.(row) ?? row.title);
  const openLabel = labels?.open?.(row);

  /**
   * 🔴 勾选框的描边色 = **这一行优先级的语义色**（W5，详情面对齐工单 A2）。
   *
   * 为什么占的是描边而不是新加一个控件：这枚圈**每一行都有、视线必经**，
   * 用它承载"哪条要紧"是可以**扫**的，不用把每行的文字读一遍。
   *
   * 读屏仍能读出优先级，编辑时旗帜与档位名称同时出现。
   *
   * 取值仍只有一个来源：档位 → token 名的判断在 `priority-color.ts`，
   * token → 色值的判断在设计系统。这里只做一次查表。
   *
   * ⚠️ `row.source.priority` 是可选字段（`entities.ts` 的 `priority?: Priority`），
   * "`undefined` 与 `None` 同值"那条收敛也在那一份里 —— 不在这里再写一遍。
   */
  const priorityBorderColor = tokens[priorityColorToken(row.source.priority)];

  /**
   * 🔴 锚点叫 `task-title-*`，**不能**叫 `task-row-title`：`[data-testid^="task-row-"]`
   * 在别处被当成**行数**来数（`e2e/tests/desktop-window.spec.ts`、
   * `scripts/verify-universal-slice.browser.mjs`），多一个同前缀的元素会把每一行数两遍。
   *
   * 标题必须单独可寻址：行体（`task-row-*`）的 `textContent` 里现在**一定**有元信息
   *（归属常驻），按行体取"这条叫什么"会把「收集箱」之类的徽章一起吞进去。
   */
  const customTitle = renderTitle?.(row);
  const title =
    customTitle !== undefined ? (
      customTitle
    ) : (
      <Text
        style={[text[spec.title], row.done ? styles.titleDone : null]}
        testID={`task-title-${row.id}`}
        numberOfLines={1}
      >
        {row.title}
      </Text>
    );

  const subline =
    renderSubline === undefined || !spec.showTrailing ? null : renderSubline(row);

  const rowNode = (
    /**
     * 🔴 外层行也要有一个稳定的 handle。
     *
     * 行体（`task-row-*`）只包含标题与元信息；**尾部动作**
     *（`renderTrailing`）是它的**兄弟节点**，不在行体里。于是按行体定位
     * "这一行"时，那些控件一个都找不到 —— 实测代价：
     * `e2e/tests/task-organize.spec.ts` 的
     * `rowFor(...).getByTestId('task-organize-summary')` 会全部落空。
     *
     * 这不是样式或行为，而是**"一行"这个容器缺少可寻址的名字**。
     */
    <View
      style={active || selected ? [styles.row, active ? styles.rowActive : styles.rowSelected] : styles.row}
      // 🔴 选中还要**说出来**，不能只画出来（工单 W1c）：底色对色觉障碍用户与
      // 高对比模式不成立，而 web 的习惯面（`HabitsList.tsx` 的 `aria-current`）早就有这一路。
      // 三张面用同一个属性同一个取值，"各处同一套"才是可核对的而不是口号。
      // 载体实测（2026-10-04 一次性探针，阳性对照是 `aria-checked`）：RNW 会把平铺的
      // `aria-current="true"` 写进 DOM，`undefined` 时属性整个不出现 —— 所以不需要 `?? null`。
      aria-current={active ? 'true' : undefined}
      aria-selected={selected ? true : undefined}
      testID={`task-item-${row.id}`}
    >
      {spec.showMeta && !active && !selected && <View pointerEvents="none" style={styles.rule} />}
      <Pressable
        accessibilityRole="checkbox"
        // 无障碍状态必须显式给：读屏用户靠它知道"这条是待办还是已完成"，
        // 而勾选框的**颜色**对他们完全不可见。
        // 🔴 用**平铺** `aria-*`，不要用对象形态 `accessibilityState` / `accessibilityValue`：
        // RNW 0.21 会把对象形态**整个丢掉**（实测 `aria-checked` / `aria-valuenow` 都不出现），
        // 而 RN 0.71+ 两端都认平铺形态。判据见 `pnpm check:rn-aria`。
        aria-checked={checked}
        aria-busy={busy}
        accessibilityLabel={toggleLabel}
        disabled={busy}
        onPress={() => onToggleTask(row.id)}
        style={styles.checkboxHit}
        testID={selectionMode ? `bulk-select-${row.id}` : `task-toggle-${row.id}`}
      >
        {/*
          🔴 勾**常驻挂载**、用 opacity 控制可见，而不是条件渲染。
          条件渲染的问题不是性能，是**取消时看不到淡出** —— 元素在动画开始前
          就已经从树里没了，`uncheck` 那一支的 timing 永远跑在一个不存在的节点上。
          方框加 `aria-hidden`：状态由外面那个 `Pressable` 的 `aria-checked`
          表达，读屏不需要再念一遍"✓"。
        */}
        <Animated.View
          style={[
            styles.box,
            { borderColor: priorityBorderColor },
            checked ? styles.boxDone : null,
            { transform: [{ scale: boxScale }] },
          ]}
          testID={`task-box-${row.id}`}
          aria-hidden={true}
        >
          <Animated.Text
            style={[
              text[TASK_ROW_TEXT.check],
              styles.tick,
              { opacity: tickOpacity, transform: [{ scale: tickScale }] },
            ]}
          >
            ✓
          </Animated.Text>
        </Animated.View>
      </Pressable>

      {/*
        🔴 行首的「清单图标」——**产品拍板：着色只发生在这里**（不做行左侧色条、不做整行淡底）。
        `iconColorToken` 缺席时**整枚节点不渲染**（不是 opacity:0、不是透明色）：
        「关」这一档的判据就是"树里没有它"，因为把元素画成透明仍然会被读屏念到、
        并且仍然占住布局。
      */}
      {iconColorToken === undefined ? null : (
        <View style={styles.iconSlot} testID={`task-row-icon-${row.id}`} aria-hidden>
          <HeytaIcon
            data={CheckCircle2}
            size={tokens['icon.xs']}
            color={tokens[iconColorToken]}
            strokeWidth={2}
          />
        </View>
      )}

      <View style={styles.mainCol}>
        <View style={styles.topLine}>
          {customTitle !== undefined || onOpenTask === undefined ? (
            <View style={styles.body} testID={`task-row-${row.id}`}>
              {title}
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              {...(openLabel === undefined ? {} : { accessibilityLabel: openLabel })}
              onPress={() => onOpenTask(row.id)}
              {...(onLongPressTask === undefined ? {} : { onLongPress: () => onLongPressTask(row.id) })}
              style={styles.body}
              testID={`task-row-${row.id}`}
            >
              {title}
            </Pressable>
          )}

          {renderMeta === undefined || !spec.showMeta ? null : (
            <View style={styles.metaRow}>{renderMeta(row)}</View>
          )}

          {renderTrailing === undefined || !spec.showTrailing ? null : renderTrailing(row)}
        </View>
        {subline}
      </View>
    </View>
  );

  /**
   * 🔴 行的**那一份**实现到 `rowNode` 就结束了 —— 下面这一层只加手势与几何，
   * 不重画勾选框/标题/截止（`check-row-single-source` 断言 A 钉的就是这件事）。
   *
   * 两道闸：宿主没给 `swipeActions`（Web、日历、四象限）与这一档密度不渲染行尾
   *（`DENSITY_SPEC`）。任一条成立就**逐字节交回原来那一行**，不套任何壳。
   */
  const swipe = swipeActions === undefined || !spec.showTrailing ? null : swipeActions(row);
  if (swipe === null || swipe.actions.length === 0) return rowNode;

  return (
    <SwipeReveal
      subjectId={row.id}
      actions={swipe.actions}
      // 档位判定不在这里写：`deleteNeedsConfirm` 问的是 `@heyta/domain` 的
      // `resolveDangerTier()`，与长按菜单问的是同一枚（§3.3「危险项不手填档位」）。
      confirmDanger={deleteNeedsConfirm(swipe.childCount)}
      consequence={swipe.consequence}
      closeLabel={swipe.closeLabel}
      disabled={busy || swipe.busy === true}
      onAction={swipe.onAction}
      {...(rowSurfaceColor === undefined ? {} : { surfaceColor: rowSurfaceColor })}
      testID={`task-swipe-${row.id}`}
    >
      {rowNode}
    </SwipeReveal>
  );
}

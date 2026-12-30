/**
 * 任务屏（5 个 tab 的第一个，也是默认落点）
 * ==========================================
 *
 * 产品决策：**默认落在"今天"**，而不是一个扁平列表。
 * 理由：这个产品的核心问题是"今天该干什么"。扁平列表把"今天"这个最重要的
 * 筛选交给用户每次自己找，等于没有默认。
 *
 * 分组顺序按**紧急程度**，不按创建时间：
 *   1. 已过期  —— 最需要被看见的（用 danger 色）
 *   2. 今天
 *   3. 收集箱  —— 没有日期的，还没安排
 *   4. 已完成  —— 收在最后，默认不展开
 *
 * 🔴 这个文件里**没有一行业务逻辑**（AGENTS.md §3.5）：
 * 新建任务写哪些字段、切换完成发什么 op、删除是软删还是硬删 ——
 * 全部来自 `@heyta/app-host` 的 `createTaskActions`。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  classifyQuadrant,
  planQuadrantDrop,
  planQuadrantDropUndo,
  Quadrant,
  type QuadrantTaskPatch,
} from '@heyta/domain';
import type { Project, Tag, Task, TaskSortKey } from '@heyta/domain';
// `formatDayTitleText` 在壳里把领域层给的 `LocalDate` 说成当前语言：
// **"某一天的标题"的日期语义（`isoWeekday`、`parseLocalDate`）仍只有领域层一份**，
// 壳里只负责措辞（见 `apps/mobile/src/lib/date.ts` 文件头）。
import {
  // 🔴 分组归属规则与 Web 共用同一份（见下面 `groups` 的说明）。
  sectionTasks,
  // 标签筛选的判据也共用 —— Web 侧栏点标签走的就是它。
  filterTasks,
  // 搜索判据同样共用 —— Web 的搜索框走的就是它。
  searchTasks,
  // 待办口径也只有一份 —— "哪几组算待办"是产品说法，不是某一屏的选择。
  pendingCount,

  dueDateToEpoch,
  // 「它下面还有 N 条子任务」那句后果的取数口径（§3.3）：**建树只有一份**，
  // 删除父任务后被提到顶层的子任务就是这一枚数出来的（`promotedFromDeletedParent`）。
  buildTaskTree,
  // 放弃是第五态（`ADR-0083` §3.1）：判断"这条是不是已放弃"归领域层，不归界面。
  isAbandoned,
  isPinned,
} from '@heyta/domain';
import { useI18n } from '@heyta/i18n';
// 🔴 共享捕获件：与 web 用的是**同一份**（识别日期/优先级 + 芯片 + 预览）。
// 在这一刀之前移动端只有一个纯标题输入框 —— 同一句话在两端建出不同的任务。
import {
  CaptureComposer,
  BottomSheet,
  formFactorOf,
  priorityColorToken,
  receiptTimingOf,
  type CaptureProjectOption,
  type CaptureSubmitPlan,
} from '@heyta/ui';
import { useCaptureLabels, useCaptureProjectLabels } from '../lib/capture-labels';
import { quickDatePicks } from '../lib/quick-dates';
import { pruneSelectionAgainst, selection, useSelected } from '../lib/selection';
import {
  createAttachmentActions,
  createAttachmentBlobPort,
  createNoteActions,
  createProjectActions,
  createTaskActions,
  type AttachmentActions,
  type NoteActions,
  type ProjectActions,
  type TaskActions,
} from '@heyta/app-host';
import { privacyConsent, subscribePrivacyConsent } from '../privacy/consent-gate';
import { captureBinding, createAssistantHistoryAccountResolver, createManagedTransport } from '@heyta/app-host';
import { withManagedEndpoint } from '@heyta/ai';
import { aiSecrets, getAiSettings, saveAiSettings, useAiSettings } from '../ai/settings-store';
import { readSyncConfig } from '../sync/config';
import { useToday } from '../lib/use-today';
// 🔴 日期措辞已上移到共享层（见 `lib/date.ts` 文件头）：日历要在四端共用。
import { captureDuePanelTitle } from '@heyta/ui';
import { describeRecurrenceText } from '../lib/recurrence-display';
import { quadrantBoardLabels } from '../lib/quadrant-display';
import { useText, useTheme, useTokens } from '../theme';
import {
  Button,
  EmptyState,
  Fab,
  IconButton,
  Chip,
  Screen,

  Text,
} from '../ui/kit';
import { Icon, type IconName } from '../ui/icons';
import { TopBarMenu } from '../ui/top-bar-menu';
/**
 * 🔴 任务行的**机制**现在来自共享层（M1-4）。
 *
 * 以前这个文件里有一个 150 行的本地 `TaskRow`：勾选框、标题、截止/优先级/重复
 * 三个徽章、删除按钮、无障碍名，全部自己写。web 端另有一套。
 *
 * 现在分成两半：
 *   - **机制**（排序、行骨架、44 触控区补偿、checkbox 的 role/state/busy、
 *     空组跳过、分节展平）→ `@heyta/ui`，四个端同一份。
 *   - **内容**（文案、优先级色槽、图标名）→ 仍在本文件，因为这些**本来就不同**：
 *     共享包不能 import `@heyta/i18n`（它会带进第二份 React，APK 启动即崩）。
 *
 * 图标本身通过 `TaskBadges` 共享 —— 字形数据来自框架无关的 `lucide`，
 * 由共享层用自己的 `react-native-svg` 渲染，所以四个端的字形不可能再漂移。
 */
import {
  TaskBadges,
  TaskList,
  listNameFor,
  // 行的上下文菜单（移动端主入口 = 长按，`row-actions-redesign.md` §3.4）。
  // 🔴 档位判定与危险项分组都住在共享层（`resolveDangerTier` 那一枚），
  // 本屏只交事实（子任务数）与文案，不自己判"要不要弹一句"。
  RowActionMenu,
  type RowAction,
  type RowActionId,
  type TaskRow as SharedTaskRow,
  type TaskRowSwipeSpec,
  type TaskSection,
} from '@heyta/ui';

/**
 * 分节头要显示什么 —— **本端自己的**透传数据。
 *
 * 🔴 必须显式声明这个类型并标注到数组上。不标的话 TS 会把数组里每一项的
 * `meta` 各推一个具体类型，得到 `{tone:'danger'} | {tone:undefined} | …` 的联合，
 * 而 `TaskSection<TMeta>` 要求**同一个 T**，于是整组赋值失败。
 * 报错落在 `sections={...}` 那一行，看不出是"少了个类型标注"。
 */
type SectionMeta = {
  readonly icon: IconName;
  readonly title: string;
  readonly tone?: 'muted' | 'danger' | 'primary';
};
import { useTaskHost } from '../db/use-task-host';
import { useMobileSync } from '../sync/store';
import { useMobileNavigation } from '../nav/navigation';

import { dueTone, toDueDisplay, type DueDisplayMode } from '../lib/due-display';
// 🔴 排序档位：比较规则**不在这里**（在 `@heyta/domain` 的 `sortTasks`），
// 本屏只从这一层拿当前档位与选项名称，设备偏好仍由这一层负责读写。
import {
  TASK_SORT_OPTIONS,
  readTaskSort,
  taskSortName,
  writeTaskSort,
} from '../lib/task-sort';
import { priorityBadgeLabel } from '../lib/priority';
import { TaskDetailSheet } from './TaskDetailSheet';
import { SearchScreen } from './SearchScreen';
import { NoteEditScreen } from './NoteEditScreen';
// 🔴 「四象限」那一档的实现（P10 收敛后**唯一**的实现）——
// 它是共享 `QuadrantBoard` 的移动宿主，不再是第 6 个 tab 的整屏。
import { ProjectBoard } from './ProjectBoard';
import { QuadrantScreen } from './QuadrantScreen';
// 🔴 时间线那一档（`timeline` 整刀第 3 步）：**复用 web 那一份共享实现**
// （`@heyta/ui` 的 `TimelineView`），本文件只负责挂上去。
import { TimelineScreen } from './TimelineScreen';

// ─────────────────────────────────────────────────────────────
// 新建任务面板
// ─────────────────────────────────────────────────────────────

const staticStyles = StyleSheet.create({
  flexEnd: { flex: 1, justifyContent: 'flex-end' },
});

const resolveCaptureAccount = createAssistantHistoryAccountResolver();
const captureTransport = createManagedTransport({
  getServerUrl: () => readSyncConfig()?.serverUrl,
  getToken: async () => readSyncConfig()?.token,
});

function Composer({
  visible,
  onClose,
  onSubmit,
  projects,
}: {
  visible: boolean;
  onClose: () => void;
  /** 🔴 收的是**共享层解析出来的计划**（title + 可选 dueDate / priority / projectId），
   *  不是一句裸标题 —— 这正是"移动端也有捕获能力"的落点。 */
  onSubmit: (plan: CaptureSubmitPlan) => Promise<void>;
  /** 可落进的清单（含自己那份共享）。空数组也照样画收集箱那一枚。 */
  projects: readonly CaptureProjectOption[];
}): React.JSX.Element {
  const tokens = useTokens();
  const { t } = useI18n();
  const labels = useCaptureLabels();
  const ai = useAiSettings();
  useMobileSync();
  const config = readSyncConfig();
  const networkAllowed = React.useSyncExternalStore(subscribePrivacyConsent, () => privacyConsent.networkAllowed());
  const account = networkAllowed ? resolveCaptureAccount(config) : null;
  const serverUrl = config?.serverUrl;
  const captureProps = useMemo(() => captureBinding({
    account, routing: withManagedEndpoint(ai.routing, serverUrl), consents: ai.consents, capture: ai.capture,
  }, { secretStore: aiSecrets, managedTransport: captureTransport },
  () => privacyConsent.networkAllowed() && resolveCaptureAccount(readSyncConfig()) === account && getAiSettings() === ai,
  capture => { saveAiSettings({ ...getAiSettings(), capture }); }),
  [account, serverUrl, ai]);
  const projectLabels = useCaptureProjectLabels();
  /**
   * 底部面板的标题要说**正在给哪句话**选截止日期（这一层是模态，起来之后收集框那一行
   * 既被壳盖住也不在可及性树里，标题是唯一还能说话的地方 —— §9.6 当初就因为它撤过壳）。
   *
   * 🔴 这里只许有**措辞**：什么时候说静态那句、什么时候说带草稿那句，是判断，
   *    住在共享层 `captureDuePanelTitle`（AGENTS §3.5：壳里不许有决定业务语义的一行）。
   */
  const dueSheetTitle = (subject: string): string =>
    captureDuePanelTitle(
      {
        staticTitle: labels.panel.title,
        withDraft: (draft) => t('mobile.capture.panel.titleWithDraft', { draft }),
      },
      subject,
    );
  /** 冻结的"今天"（与列表其余部分同一个时钟），快捷四档由它推。 */
  const todayLocal = useToday();
  /**
   * 这一趟新建要落进哪一份清单；`null` = 收集箱。
   *
   * 🔴 它**住在面板里**而不是宿主：关闭即该回到默认落点（`presented` 那个 effect
   * 一起重置），而宿主"当前选中的那一行"不是这里的语义 —— 手机上没有侧栏选中态。
   */
  const [projectId, setProjectId] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) setProjectId(null);
  }, [visible]);
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [presented, setPresented] = useState(false);
  useEffect(() => {
    if (!visible) setPresented(false);
  }, [visible]);

  const submit = useCallback(
    async (plan: CaptureSubmitPlan) => {
      if (busy) return;
      setBusy(true);
      try {
        await onSubmit(plan);
        onClose();
      } finally {
        setBusy(false);
      }
    },
    [busy, onSubmit, onClose],
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      onShow={() => setPresented(true)}
      // 说明：遮罩用 material.scrim。它是**纯色半透明**，不需要模糊 ——
      // 这正是它能用在 RN 上、而 chrome-tint 不能的原因。
      statusBarTranslucent
    >
      {/*
        🔴 遮罩**必须离开 flex 流**（绝对定位铺满），不能写 `flex: 1`。

        这条是被实测逼出来的，不是审美：`flex: 1` 的遮罩和贴底面板在抢同一份高度，
        于是面板的百分比上限算在**被遮罩挤过之后**的父容器上 —— 上限就不是上限了。
        1080×2400 / 密度 420 / 字号 3.0 / Composer 输 200 字 实测：
        遮罩 `[0,0][1080,1582]`、面板 `[0,1582][1080,2318]`（高 736），
        而面板内容需要 776 ⇒ `maxHeight: '90%'` 把 736 当成了 818 的 90%
        （818 = 2400 − 1582，正是"遮罩吃掉之后剩下的"），内容被折叠线切掉 40px，
        「取消」报出来只有 76px 高（下限是 `touch-target.min` = 44dp = 115px）。

        遮罩改成绝对定位后，面板的父容器就是整个视口，`90%` 才真的等于"视口的九成"。
        与 `SearchScreen` 用的是同一个形状（绝对定位遮罩 + `pointerEvents="box-none"` 容器）。
      */}
      <Pressable
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: tokens['material.scrim'],
        }}
        onPress={onClose}
        accessibilityLabel={t('mobile.tasks.composer.close')}
      />
      <KeyboardAvoidingView
        style={staticStyles.flexEnd}
        // Android edge-to-edge Modal can retain full window bounds despite
        // adjustResize, leaving the composer underneath the IME. Explicitly
        // resize its content so accessibility coordinates remain tappable.
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View
          style={{
            backgroundColor: tokens['color.surface'],
            borderTopLeftRadius: tokens['radius.xl'],
            borderTopRightRadius: tokens['radius.xl'],
            paddingTop: tokens['space.4'],
            paddingHorizontal: tokens['screen.gutter'],
            // 安全区：**底部内边距必须减掉 home indicator 那一块**（iOS 上非 0）。
            // 写死常量就是"让系统设置替我们说话"（§7 第 83 条同族）。
            paddingBottom: insets.bottom + tokens['space.8'],
            gap: tokens['space.3'],
            // 🔴 R5：**上限来自视口比例，不来自内容高度**。
            // 但这一行**单独不成立** —— 它要求上面那块遮罩不在 flex 流里（见遮罩的注释）：
            // 遮罩还在抢高度时，这个百分比算在"抢完剩下的"上面，实测把面板压在
            // 比内容矮 40px 的位置，裁切只是从屏幕底边挪到了面板折叠线。
            // 两者合起来才是完整的修法，与 `TaskDetailSheet` 的形状一致。
            maxHeight: '90%',
          }}
        >
          <Text variant="section-title">{t('mobile.tasks.new')}</Text>
          {/*
            🔴 内层滚动而不是外层裁切：`maxHeight` 一到，多出来的高度必须由
            **一个能缩的孩子**吸收，否则它只是把裁切从屏幕底边挪到面板底边。
          */}
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: tokens['space.3'] }}
          >
            {/*
              🔴 **共享 `CaptureComposer`**（与 web 同一份源码）。
              在这一刀之前，这里是一个纯标题输入框：web 上打「明天交周报」会
              识别出截止日期，而移动端会建出一条**标题里带"明天"**的任务 ——
              同一句话在两端建出不同的东西，且两边都不报错。

              · `autoFocus`：面板弹出即该打字（web 是内联在列表顶部，**不能**
                自动抢焦点，所以那是宿主的参数而不是共享层的默认值）；
              · 提交后的清空由共享组件自己做（`apply` / `submit` 里都清了草稿）。
            */}
            {/* Mount the auto-focused input only after the native dialog is
                shown. Otherwise its keyboard can appear before the parent
                KeyboardAvoidingView has subscribed or measured its frame. */}
            {presented ? <CaptureComposer
              {...captureProps}
              labels={labels}
              onSubmit={submit}
              autoFocus
              /*
               * 🔴 只有移动端开第二行（补充说明）。
               * 这里是一屏只干一件事的弹层，标题 + 描述两行正好；
               * web 的捕获条内联在列表顶部，多一行会把整个列表往下推。
               * 形状不同是载体的差别 —— 见 `CaptureComposerProps.descriptionInput`。
               */
              descriptionInput
              testID="mobile-capture"
              quickPicks={quickDatePicks(todayLocal.today, t)}
              /*
               * 🔴 日期面板在移动端走**底部面板**，出口段放进 `footer`。
               * 上一轮量到三处退化，成因各不相同（§9.6）：出口掉在折叠线以下、
               * 读不到胶囊、输入行被盖住。这一版按成因分别处理：
               *  · `footer` 是 `ScrollView` 之外的兄弟节点 ⇒ 「时刻 / 其它时间」那行永远可见，
               *    不再靠滚；状态由共享层持有（`CaptureComposer` 里那三枚），所以点 footer
               *    面板体一定跟着切子视图；
               *  · `detents={['medium']}` ⇒ 面板升起到半屏，输入行与胶囊仍露在上面，
               *    用户看得见自己正在改哪一句；
               *  · `overlay="popover"` 是**语义档位**：表里那一档 `scrim/escape/systemBack = dismiss`
               *    且 `explicitCloseButton = false` —— 点外面或返回键收起、没有 ×，与滴答一致；
               *    用 `'bottom-sheet'` 会多画一枚 × 并把 Esc 判成 deny。
               * ⚠️ 打开这一层时背景会从可及性树里掉出去（RN 模态的正确行为），
               *    所以设备腿改成两阶段读：开层时在 sheet 自己的树里判断，收起后再回读胶囊。
               */
              duePanelOutlet="footer"
              renderDuePanel={(slot) => (
                <BottomSheet
                  visible={slot.open}
                  overlay="popover"
                  detents={['medium']}
                  title={dueSheetTitle(slot.subject)}
                  labels={{ close: t('mobile.capture.panel.sheetClose') }}
                  footer={slot.footerContent}
                  onDismiss={slot.onClose}
                  testID="mobile-capture-due-sheet"
                >
                  {slot.content}
                </BottomSheet>
              )}
              projectPicker={{
                options: projects,
                destinationId: projectId,
                onSelect: setProjectId,
                labels: projectLabels,
              }}
            /> : null}
            {/* 取消留在这里：共享组件只管"添加"，关闭面板是 modal 的事。

                ⚠️ 这里原来写着 `style={{ flex: 1 }}`，我一度以为它就是「取消」被压到
                76px 高的原因（RN 的 `flex: 1` = `grow:1 + shrink:1 + basis:0`，管的是**纵向**，
                而这条按钮要的契约是"占满宽度"—— 类 A 的形状）。
                **实测否掉了这条因果**：拿掉它之后矩形一字不变（仍是 `42,2096,1038,2172`），
                真因是父容器把高度上限算给了被遮罩挤过的空间（见上面遮罩的注释）。
                仍然不留着它 —— 宽度由父容器的交叉轴 `stretch` 给（实测已是满宽），
                一个不改变任何东西的属性只会让下一个人以为宽度靠它。 */}
            <Button
              label={t('mobile.common.cancel')}
              tone="ghost"
              onPress={onClose}
            />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * 任务首屏的按需选项。
 *
 * 首屏只保留当前视图、明确的多选入口；日期呈现、排序与
 * 手势说明都放进这里，避免控制区把真正的任务列表推到屏幕下方。选项仍然
 * 使用原来的 state 与设备偏好写入口，所以这里只改变信息密度，不改变能力或
 * 持久化语义。
 */

// ─────────────────────────────────────────────────────────────
// 屏幕
// ─────────────────────────────────────────────────────────────

export function TasksScreen({
  onPendingCountChange,
}: {
  /**
   * 待办数变化时回调，供外壳把它接到「任务」标签的角标上。
   *
   * 为什么是回调而不是让外壳自己算：**待办口径只有一个定义处**，
   * 就在下面的 `groups` 里。外壳再算一遍就是第二个权威 ——
   * 迟早出现"角标写 3、屏幕里 4 条"这种自相矛盾。
   */
  onPendingCountChange?: (pending: number) => void;
} = {}): React.JSX.Element {
  const tokens = useTokens();
  const insets = useSafeAreaInsets();
  // iPad 分栏：外层可用宽度现量（onLayout，非 Dimensions —— Stage Manager 可拖宽）。`0` 时按 compact 处理。
  const [rootWidth, setRootWidth] = useState(0);
  // iPad 分栏右栏宽度（dp）。列表侧 FAB 的右移量也用它。
  const DETAIL_PANE_WIDTH = 384;
  // 静态内联样式收进 StyleSheet（L4 门禁：内联样式只减不增），按 tokens 计算。
  const styles = useMemo(
    () =>
      StyleSheet.create({
        rowGap2: { flexDirection: 'row', alignItems: 'center', gap: tokens['space.2'] },
        flex1: { flex: 1 },
        stackTop1: { paddingTop: tokens['space.2'], gap: tokens['space.1'] },
        listWrap: { paddingTop: tokens['space.2'], flex: 1 },
        pane: { width: DETAIL_PANE_WIDTH, backgroundColor: tokens['color.surface'] },
        placeholder: {
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          padding: tokens['space.6'],
        },
        rootRow: { flex: 1, flexDirection: 'row' },
        rootCol: { flex: 1, flexDirection: 'column' },
      }),
    [tokens],
  );
  // 搜索框要 `fontSans` 与 `row-meta` 两样（都走归一化访问器）。
  const text = useText();
  const { native } = useTheme();
  // `locale` 也要：重复规则的句子必须按当前语言说（`describeRecurrenceText`），
  // 否则英文界面上会漏出「每周一、三」。
  const { t, locale } = useI18n();
  const navigation = useMobileNavigation();
  // 🔴 走钩子取宿主：本机数据被销毁后（主动注销 / 别的设备注销）宿主会换代，
  // 这个钩子自动重取。此前是 `useState` + `useEffect(..., [])` 的一次性快照，
  // 换代之后本屏永久拿着已作废的 adapter（崩溃审计 §H.4 第 2 层）。
  const { host, error } = useTaskHost();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  /**
   * 打开详情的任务 id —— 读**全壳那一份**选中态（`lib/selection.ts` →
   * `@heyta/app-host` 的 `selection.ts`），不再是本屏的 `useState`。
   *
   * 用 id 而不是 Task 对象：列表刷新后对象会换新引用，
   * 存对象会让面板在每次同步后拿到过期快照。
   *
   * 🔴 收成一份之后才成立的行为：**选中跨视图保持**（列表 / 搜索 / 日历 /
   * 四象限 / 时间线 / 回收站是同一批任务，"当前选中哪一条"不该各屏各记一遍）。
   * 而实体被删时选中会**自己回落**（回落规则在共享层，见 `pruneSelectionAgainst`）。
   */
  const detailTaskId = useSelected('task');
  /**
   * 全局搜索浮层。
   *
   * 🔴 它是**跨实体**的（任务 + 便签），与上面那个内联筛选框不是一件事 ——
   * 那个只在"已经切过一刀的当前列表"里找，而且完全不碰便签。
   * 两个入口各管一件事，所以两个状态也各留一份。
   */
  const [searchOpen, setSearchOpen] = useState(false);
  /**
   * 从**搜索结果**里点开的那条便签 = **选中的那一条**（W1）。
   *
   * ~~与 `NotesSection` 里那个同名状态是分开的两份……合成一份要跨屏传回调~~
   * **（2026-10-03 已推翻，留原文是为了让后来者认出这个形状）**：选中态是
   * `lib/selection` 的模块级单例，两个入口各写一次 `select('note', id)`，**没有回调要传**。
   * 而分开两份的代价当场现形：web 那条搜索路径没有共同的地方可写，于是 id 被丢掉。
   * `NoteEditScreen` 是全屏 `Modal`，一次只有一个 tab 挂在树上 ⇒ 不会叠两层。
   */
  const editingNoteId = useSelected('note');

  /**
   * 任务详情与便签编辑都是当前 tab 的二级目的地。
   *
   * 它们仍然使用原生 Modal 承载输入，但路由事实由同一条 tab 栈记录：
   * 切换 tab 时 Modal 隐藏，回到任务 tab 时恢复；系统返回先收起当前层，
   * 不会直接把用户送回根页面。
   */
  const pushTaskRoute = useCallback((): void => {
    if (navigation.stack.at(-1)?.key !== 'task-detail') navigation.push('task-detail');
  }, [navigation]);
  const closeTask = useCallback((): void => {
    selection.select('task', null);
    if (navigation.stack.at(-1)?.key === 'task-detail') navigation.pop();
  }, [navigation]);
  const openNote = useCallback((id: string): void => {
    if (navigation.stack.at(-1)?.key !== 'note-editor') navigation.push('note-editor');
    selection.select('note', id);
  }, [navigation]);
  const closeNote = useCallback((): void => {
    selection.select('note', null);
    if (navigation.stack.at(-1)?.key === 'note-editor') navigation.pop();
  }, [navigation]);
  /** 截止时间的呈现方式。与 Web 端 `DueBadge` 的开关一致，默认 `date`。 */
  const [dueMode, setDueMode] = useState<DueDisplayMode>('date');
  /**
   * 列表的排序档位。初值从**设备本地偏好**读（`lib/task-sort.ts` → `prefs/device-prefs`），
   * 所以切走再切回、乃至杀掉应用重开，都还是刚才那一档。
   *
   * 🔴 它**不进 op-log**：op-log 存的是用户意图（"这条任务归到明天"），
   * 而"这列表我怎么看着顺"是这台设备的阅读偏好。写进去会让另一台设备
   * 被同步改掉它自己的选择 —— Web 端同一处置（`features/tasks/sort-pref.ts`）。
   */
  const [taskSort, setTaskSort] = useState<TaskSortKey>(readTaskSort);
  /** 首屏只展示当前视图与多选入口，其余呈现选项按需打开。 */
  /** 移动端批量选择态：长按一条任务进入，之后点行只切换选择，不打开详情。 */
  const [bulkSelecting, setBulkSelecting] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<ReadonlySet<string>>(new Set());
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkUndoIds, setBulkUndoIds] = useState<readonly string[] | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [quadrantMoveTaskId, setQuadrantMoveTaskId] = useState<string | null>(null);
  const [quadrantMoveUndo, setQuadrantMoveUndo] = useState<{
    readonly taskId: string;
    readonly plan: QuadrantTaskPatch;
    readonly target: Quadrant;
    readonly changedDue: boolean;
  } | null>(null);
  const [quadrantMoveError, setQuadrantMoveError] = useState<string | null>(null);
  /**
   * A ref closes the same-frame gap before `setBusyId` re-renders the sheet.
   * Without it, two rapid confirmations (or undo taps) can each enqueue an op
   * before the disabled state reaches the button.
   */
  const [quadrantDragging, setQuadrantDragging] = useState(false);
  const quadrantMoveBusyRef = useRef(false);
  const quadrantLabels = useMemo(() => quadrantBoardLabels(t), [t]);
  const chooseTaskSort = useCallback((next: TaskSortKey) => {
    // `writeTaskSort` 的返回值这里**刻意不消费**：写不进去的唯一后果是
    // "下次冷启动回到默认档"，而那一天的列表照常可用 —— 为它弹一句
    // "保存失败"换来的是用户去猜"我的任务是不是也没保存"。
    // 这条降级在 `lib/task-sort.ts` 里写明，不是这里临时决定。
    writeTaskSort(next);
    setTaskSort(next);
  }, []);
  /**
   * 「任务」页的两种视图：按今天的**列表**，与按艾森豪威尔矩阵的**四象限**。
   *
   * 🔴 **两种视图读的是同一份数据、同一批任务**，只是分组方式不同 ——
   * 所以它是同一页上的视图切换，**不是第 5 个 tab**
   * （理由见 `docs/adr/0015-four-quadrant-as-derived-view.md` §4：
   *  给象限一个 tab 会暗示"这里有一批新数据"，而其实一条都没有）。
   *
   * 🔴 **象限那一档只有一个实现**：`./QuadrantScreen`（它是共享 `QuadrantBoard` 的
   * 移动宿主）。这里以前手写过一份"按象限分组的四段列表"，P10 收敛时已删除 ——
   * 同一件事有两份呈现 = 两份会各自漂移，而且不会有测试变红。
   */
  const [view, setView] = useState<'list' | 'quadrant' | 'timeline' | 'kanban'>('list');
  /**
   * 提醒事项「智能列表」：今天（默认，现有行为）/ 计划（有截止的全部）/ 全部 / 旗标（重要）。
   * 只影响列表视图的取数范围，不改数据、不改分组规则（分组仍走 `sectionTasks`）。
   */
  const [scope, setScope] = useState<'today' | 'scheduled' | 'all' | 'flagged'>('today');
  /**
   * 标签筛选。`undefined` = 不筛。
   *
   * 🔴 **判据来自 `@heyta/domain` 的 `filterTasks`，与 Web 侧栏点标签是同一份**
   * —— 两端都是"只看带这个标签的未完成任务"。在此之前移动端**根本没有标签筛选入口**，
   * 而 Web 有：同一件能力两端不一致，正是 M1/M2 要避免的。
   */
  const [tagFilter, setTagFilter] = useState<string | undefined>(undefined);
  /**
   * 搜索串。与标签筛选**叠加**（先按标签收窄、再按文字收窄）。
   *
   * 🔴 判据（匹配哪些字段 / 大小写 / 多词是 AND）全在
   * `packages/domain/src/search.ts`，与 Web 的搜索框是**同一份**。
   * ⚠️ 文案复用 `web.shell.search.*` —— 与 `web.export.*` 同一个取舍：
   * 同一件能力两端读同一批 key，就不可能出现「网页能搜备注、手机不能」这种分歧。
   */
  const [query, setQuery] = useState('');
  /**
   * 顶栏 `⋯` 那枚菜单。
   *
   * 🔴 它收的是**边界清楚的一件事**：作用于「这一屏」的设置（视图、多选、过滤），
   * 而不是某一项任务的动作（那些归长按菜单 `RowActionMenu`）。
   * 两套菜单并存不是重复：触发点不同（顶栏 vs 行）、作用域不同。
   */
  const [moreOpen, setMoreOpen] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  /**
   * 🔴 顶栏收起在**列表档**由这里驱动：列表的滚动宿主是 `FlatList` 自己
   *（`Screen` 在 list 档拿到的是 `scroll={false}`），所以必须由列表回吐 offset，
   * 再由 `Screen` 的 `barCollapsed` 受控 —— 见 `TaskList.onScrollOffset` 的注释。
   */
  const [barCollapsed, setBarCollapsed] = useState(false);
  const lastScrollY = useRef(0);
  const onListScroll = useCallback((y: number) => {
    const dy = y - lastScrollY.current;
    lastScrollY.current = y;
    if (y <= 0) setBarCollapsed(false);
    else if (dy > 0.5) setBarCollapsed(true);
    else if (dy < -0.5) setBarCollapsed(false);
  }, []);
  /**
   * 列表内过滤框的展开态。
   *
   * 过滤框此前**常驻**在内容区顶部（44dp + 上下 8dp），而它是偶发动作。
   * 现在从 `⋯` 里"在当前列表搜索"打开，收起态不占位。
   * ⚠️ 已有查询时**强制展开**：否则收起之后用户看不见筛选还在生效，
   * 得到"怎么少了几条"的困惑（与标签筛选行必须常驻同一条理由）。
   */
  const [searchBarOpen, setSearchBarOpen] = useState(false);
  // 🔴 "现在"由 `useToday` 提供：**回到前台**与**跨过本地零点**时会刷新。
  //
  // 原来是 `useMemo(() => Date.now(), [])` —— 它把"跨零点"这件真事一起冻住了：
  // 应用挂后台一夜、或就一直开着到第二天，界面上的"今天"还是昨天，
  // 于是昨晚到期的任务仍然显示"今天到期"。详见 `lib/use-today.ts` 的文件头。
  // `today` 给时间线用（它要画"今天"这条参考线，并与块的日期比较）——
  // 🔴 与 `now` **同源**：分开取一次 `Date.now()` 会在跨零点的瞬间让
  // "今天是哪天"和"现在几点"指向不同的日子（`useToday` 的文件头记着这条）。
  const { now, today } = useToday();
  // 同步完成 → `dataRevision` 变 → 下面的 effect 重读物化状态。
  const { dataRevision } = useMobileSync();

  // 取宿主那一段原来在这里（`useEffect(..., [])` + `openTaskHost()`），已上移成
  // `useTaskHost()` —— 宿主换代时它会自己重跑，本屏不再持一次性快照。

  const actions = useMemo<TaskActions | null>(() => (host ? createTaskActions(host) : null), [host]);
  /**
   * 清单动作集。与 `actions` 同一条纪律：从宿主派生，不在界面里新造。
   *
   * 详情页的「清单」选择器要靠它**新建**清单（建完立刻选中、不用先回「我的」页）。
   */
  const projectActions = useMemo<ProjectActions | null>(
    () => (host ? createProjectActions(host) : null),
    [host],
  );
  /**
   * 便签动作集。**这一屏自己就挂着便签编辑层**（`editingNoteId` 决定 `NoteEditScreen`
   * 开不开），所以它和 `NotesSection` / `SearchScreen` 一样是"手里有便签实体全集"的屏 ——
   * 回落要在这里也跑一次，理由见下面 `refresh` 里那条注释。
   */
  const noteActions = useMemo<NoteActions | null>(() => (host ? createNoteActions(host) : null), [host]);
  /**
   * 附件动作集（工单 #9）。
   *
   * 🔴 服务端地址与令牌都**按调用时刻**读，不是建 port 时抓一次快照：
   * `baseUrl` 用 getter、`token` 用函数，都是为了这一点。写成快照的表现是
   * "在设置页换了服务端，附件仍然往旧服务器传"和"重新登录后令牌已轮换，
   * 但上传一路 401" —— 两种都不会有人报错，只会让用户以为附件功能坏了。
   *
   * ⚠️ `readSyncConfig()` 在没有服务端/没登录时给空串，此时那三个方法**一个请求
   * 都不发**、直接回 `rejected`；界面据此说的是"没配上服务端"，不是"上传失败"。
   */
  const attachmentActions = useMemo<AttachmentActions | null>(
    () =>
      host === null
        ? null
        : createAttachmentActions(host, {
            blobs: createAttachmentBlobPort(
              {
                get baseUrl(): string {
                  return readSyncConfig()?.serverUrl ?? '';
                },
              },
              () => readSyncConfig()?.token,
            ),
          }),
    [host],
  );
  /**
   * 可选的清单。**与「我的」页读的是同一份物化状态**，所以两处永远一致。
   *
   * 🔴 这里**不含「收集箱」**：「收集箱」不是一条清单，而是
   * `Task.projectId === undefined`。把假的选项混进真列表，
   * 早晚有人给它加上"删除"或"改名"。
   */
  const [projects, setProjects] = useState<Project[]>([]);
  /**
   * 全部未删除的标签。与清单同一份物化状态、同一条刷新时机 ——
   * 详情页的「标签」多选靠它渲染可选项。
   */
  const [tags, setTags] = useState<Tag[]>([]);
  /**
   * **全部**标签（含墓碑）的 `id → 实体` 表，**只给解析用**（标签合并的读侧别名）。
   *
   * 🔴 它与上面那个 `tags` 数组是**两个不同的东西**，不是重复：
   *
   * | | `tags`（数组） | 这里（记录） |
   * |---|---|---|
   * | 来源 | `projectActions.listTags()` = `aliveOf(tags)` | `engine.getState().tags` = 物化状态**原样** |
   * | 含被合并掉的标签 | ❌（合并把它写成墓碑） | ✅ |
   * | 用途 | 标签选择器里**能勾的选项** | `filterTasks` 的 `context.tags` |
   *
   * 🔴 合并只写标签那一行（`{deletedAt, mergedInto}`），**不重写任务的 `tagIds`**
   * （见 `packages/domain/src/tags.ts` 文件头）。所以"按 B 筛"必须能把 `A` 解析成 `B`
   * —— 而 `A` 在 `listTags()` 里**已经不在了**。拿那份存活数组当解析表，
   * `followTagAlias` 会找不到 `tags[A]` ⇒ 任务的有效标签**直接变成空**，
   * 只挂着 `A` 的任务从任何标签视图里消失，**且不报错**。
   *
   * 症状对照（现量在 `apps/mobile/tests/task-tag-alias-filter.spec.ts`）：
   * 用 `listTags()` 当解析表 ⇒ 合并后按 B 筛到 **0** 条；
   * 用这张原表 ⇒ 筛到"只挂 A 的 N 条 + 原本挂 B 的"。
   */
  const [tagEntities, setTagEntities] = useState<Record<string, Tag>>({});

  const refresh = useCallback(() => {
    if (!actions) return;
    // ⚠️ `listTasks()` 是**同步**的（读的是已物化的内存状态），不是 Promise。
    // 我一度写成 `.then(...)` —— 运行时那里直接抛 "then is not a function"，
    // 而界面只是停在"正在打开本地数据"，看起来像数据库慢。
    const aliveTasks = actions.listTasks();
    setTasks(aliveTasks);
    /**
     * 选中态的**回落**：详情面正开着的那条任务如果被删掉（本机删、或另一台
     * 设备删了同步过来），选中就没了 ⇒ 浮层自己关上。
     *
     * 🔴 传的是 `listTasks()` 的**全集**（未删除的所有任务），不是筛完/分组后的
     * 那一截。写成后者的话，用户切一下视图，正在详情面里看的那条就被判成
     * "不存在"、面板凭空关掉 —— 而这条规则本身在共享层（`app-host/selection.ts`），
     * 这里只负责把事实源递进去。
     *
     * 🔴 `note` 这一项是 2026-10-04 补的（工单 §8.43）：**这一屏自己就挂着便签编辑层**
     * （`editingNoteId` 决定 `NoteEditScreen` 开不开），而回落只跑"这一屏递进去的那几类"。
     * ⚠️ 补它的理由**不是**"当时面板不会自己关"—— 那句话已被 §8.43 第 7 节否证：
     *   这一屏**无条件挂载**着 `SearchScreen`（`:1156`），它那个喂 `note` 全集的 effect
     *   在浮层关着的时候也在跑，所以当时那一格有人兜着，界面上看不见缺陷。
     *   这一行真正移除的是一条隐式依赖：**自己界面的回落曾经寄在别人的挂载策略上**。
     *   把浮层改成条件挂载（`{searchOpen ? <SearchScreen …/> : null}`，一次很自然的重构）
     *   就会让它当天变成真缺陷，而判据、门禁、类型检查三层实测全绿（§8.43 第 7 节的 A/B/C 读数）。
     */
    const aliveNotes = noteActions === null ? undefined : noteActions.listNotes();
    pruneSelectionAgainst({
      task: aliveTasks.map((task) => task.id),
      ...(aliveNotes === undefined ? {} : { note: aliveNotes.map((note) => note.id) }),
    });
    if (projectActions) {
      setProjects(projectActions.listProjects());
      setTags(projectActions.listTags());
    }
    /*
      🔴 解析表从这里取，**不是**从上面那份 `listTags()` 取 —— 理由见 `tagEntities`
      的声明处：合并过的标签只在物化状态里，在存活投影里已经被滤掉了。
      ⚠️ 拷一份（`{ ...state.tags }`）而不是存引用：物化状态是**原地变**的，
      存引用会让"表变了但引用没变"这件事看起来像没变（下次替换刷新路径时尤其危险）。
    */
    if (host !== null) setTagEntities({ ...host.engine.getState().tags });
  }, [actions, projectActions, noteActions, host]);

  // 同步或删除后，选择集合只保留当前仍存在的任务，避免工具栏显示幽灵数量。
  useEffect(() => {
    setSelectedTaskIds((current) => {
      const alive = new Set(tasks.map((task) => task.id));
      const next = new Set([...current].filter((id) => alive.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [tasks]);

  // 🔴 时长来自共享那张表（全局 UX 线 P3）。这里原来是两处各写一枚 `5000`：
  //    数字本身是"没人核对过的窗口"，而它比 Web 那一档短、又比读一句
  //    "撤销删除 3 个任务"再找到按钮所需的时长短。
  //    查不到策略就**不自消**（不是兜一个默认时长 —— 那条路等于在表外新建一份裁决）：
  //    回执留在屏幕上比被悄悄缩短更坏不到哪去，因为撤销本身是幂等的。
  // ⚠️ 一格的**边界**（登记，不装作已做完）：移动端没有 hover，`pauseOnHover` 在这一端
  //    没有对应通道；"按下时暂停"要做就得连 RN 的 press 事件一起设计，归 P4 的
  //    共享控件语义层（那一期才谈 toggle/press 的状态形状）。两端的**结果**一致指的是
  //    "用户拿到的是同一份窗口承诺"，不是"两端的暂停通道数相同"。
  const undoWindowMs = receiptTimingOf('undo')?.durationMs;
  useEffect(() => {
    if (bulkUndoIds === null || undoWindowMs === undefined) return;
    const timer = setTimeout(() => setBulkUndoIds(null), undoWindowMs);
    return () => clearTimeout(timer);
  }, [bulkUndoIds, undoWindowMs]);

  // 四象限移动的撤销入口与批量删除使用同一条短时窗口，避免把旧动作
  // 留在屏幕上，让用户误以为它仍然可以回滚。
  useEffect(() => {
    if (quadrantMoveUndo === null || undoWindowMs === undefined) return;
    const timer = setTimeout(() => setQuadrantMoveUndo(null), undoWindowMs);
    return () => clearTimeout(timer);
  }, [quadrantMoveUndo, undoWindowMs]);

  const clearBulkSelection = useCallback(() => {
    setBulkSelecting(false);
    setSelectedTaskIds(new Set());
    setBulkMoveOpen(false);
    setBulkError(null);
  }, []);

  /**
   * 切视图的**唯一**入口（菜单里的三项都走它）。
   *
   * 🔴 时间线没有选中语义：带着隐藏的多选目标和一个销毁性工具栏切进去，
   * 用户会看到"我没选任何东西，但工具栏说选了 3 条"。所以切走之前清掉。
   * 这条判断此前写在菜单项的 `onSelectView` 里，现在跟着能力一起搬到这里 ——
   * 换入口不换判断（否则第一个从菜单切视图的人就会踩到）。
   */
  const applyView = useCallback(
    (next: 'list' | 'quadrant' | 'timeline' | 'kanban') => {
      if (next === 'timeline' || next === 'kanban') clearBulkSelection();
      setView(next);
    },
    [clearBulkSelection, setView],
  );


  /**
   * Android 返回键按用户当前正在处理的层级消费：短时浮层、多选态、详情，
   * 最后才交给根导航。TaskScreen 在 Shell 里常驻挂载，所以必须同时按当前
   * tab 过滤；否则隐藏的任务页会抢走其它 tab 的返回键。
   */
  useEffect(() => {
    if (navigation.tab !== 'tasks') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (bulkMoveOpen) {
        setBulkMoveOpen(false);
        return true;
      }
      if (searchOpen) {
        setSearchOpen(false);
        return true;
      }
      if (quadrantMoveUndo !== null || quadrantMoveError !== null) {
        setQuadrantMoveUndo(null);
        setQuadrantMoveError(null);
        return true;
      }
      if (editingNoteId !== null) {
        closeNote();
        return true;
      }
      if (detailTaskId !== null) {
        closeTask();
        return true;
      }
      if (bulkSelecting) {
        clearBulkSelection();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [
    bulkMoveOpen,
    bulkSelecting,
    clearBulkSelection,
    closeNote,
    closeTask,
    detailTaskId,
    editingNoteId,
    navigation.tab,
    quadrantMoveError,
    quadrantMoveUndo,
    searchOpen,
  ]);

  const enterBulkSelection = useCallback((id: string) => {
    setBulkSelecting(true);
    setSelectedTaskIds(new Set([id]));
    setBulkError(null);
  }, []);

  const toggleBulkSelection = useCallback((id: string) => {
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const runBulk = useCallback(
    async (operation: (ids: readonly string[]) => Promise<void>, deleted = false): Promise<void> => {
      if (actions === null || selectedTaskIds.size === 0) return;
      const ids = [...selectedTaskIds];
      setBulkError(null);
      try {
        await operation(ids);
        if (deleted) setBulkUndoIds(ids);
        refresh();
        clearBulkSelection();
      } catch (error) {
        setBulkError(error instanceof Error ? error.message : String(error));
      }
    },
    [actions, clearBulkSelection, refresh, selectedTaskIds],
  );

  /**
   * 🔴 2026-11-15：taskId **显式传入**，不再只读 `quadrantMoveTaskId`。
   *
   * 拖拽落点时，`setQuadrantMoveTaskId` 还没提交（同一帧），读状态会拿到上一行 ——
   * 拖 A 结果移动了 B 是那种"能跑、但结果是错的"的失效。
   */
  const performQuadrantMove = useCallback(
    async (taskId: string, target: Quadrant): Promise<void> => {
      if (quadrantMoveBusyRef.current) return;
      const task = tasks.find((item) => item.id === taskId);
      if (task === undefined || actions === null) return;

      quadrantMoveBusyRef.current = true;
      const plan = planQuadrantDrop(task, target, { now });
      const undoPlan = planQuadrantDropUndo(task, plan);
      setQuadrantMoveError(null);
      setBusyId(task.id);
      try {
        await actions.setQuadrantDrop(task.id, plan);
        setQuadrantMoveUndo({
          taskId: task.id,
          plan: undoPlan,
          target,
          changedDue: plan.dueDateChange !== undefined,
        });
        refresh();
      } catch {
        // Keep transport/storage details out of product UI. The technical
        // error remains available to diagnostics at the action boundary;
        // this surface only needs the stable, localized recovery copy.
        setQuadrantMoveError(t('web.quadrant.drop.error'));
      } finally {
        quadrantMoveBusyRef.current = false;
        setBusyId(null);
      }
    },
    [actions, now, quadrantMoveBusyRef, refresh, t, tasks],
  );

  /** 弹层里选了一格 —— 它读的是"当前被选中的那条"。 */
  const moveQuadrantTaskChosen = useCallback(
    async (target: Quadrant): Promise<void> => {
      if (quadrantMoveTaskId === null) return;
      const id = quadrantMoveTaskId;
      setQuadrantMoveTaskId(null);
      await performQuadrantMove(id, target);
    },
    [performQuadrantMove, quadrantMoveTaskId],
  );

  const undoQuadrantMove = useCallback(async (): Promise<void> => {
    if (quadrantMoveBusyRef.current) return;
    const undo = quadrantMoveUndo;
    if (undo === null || actions === null) return;
    quadrantMoveBusyRef.current = true;
    setQuadrantMoveUndo(null);
    setBusyId(undo.taskId);
    try {
      await actions.setQuadrantDrop(undo.taskId, undo.plan);
      refresh();
    } catch {
      setQuadrantMoveError(t('web.quadrant.drop.error'));
    } finally {
      quadrantMoveBusyRef.current = false;
      setBusyId(null);
    }
  }, [actions, quadrantMoveBusyRef, quadrantMoveUndo, refresh, t]);

  /**
   * 离开这一屏时收起"详情"这一层。
   *
   * 🔴 这一条**不是**共享层的规则，是移动端的形态决定的：这里的详情是一个
   * `Modal` 浮层（外壳按标签切换时本屏仍常驻，但 Modal 会按当前 tab 隐藏），
   * 路由栈与选择态仍需在宿主卸载时收口。
   * web 恰好相反 —— 详情是常驻列，跨视图保持选中就是它要的东西。
   *
   * ⚠️ 所以"移动端要不要也做成常驻栏"仍然是一条待拍的产品决定
   * （调研 `detail-pane-alignment-and-spaced-review.md` C2 第 6 条），
   * 本行只是**保持现状**，不是替它做决定。
   */
  useEffect(
    () => () => {
      selection.select('task', null);
      // 本屏还挂着搜索那条入口的便签编辑屏（`NoteEditScreen`），同一条理由一起收。
      selection.select('note', null);
    },
    [],
  );

  useEffect(() => {
    if (!host) return;
    // 🔴 必须等 `recover()` 走完再读 —— openTaskHost 已经保证了这一点，
    // 这里拿到 host 就意味着日志已重放完毕（AGENTS.md §7 第 9 条）。
    refresh();
    // 🔴 `dataRevision` 是**同步完成**的信号（见 `sync/store.ts` 的字段说明）。
    //
    // 少了它，这个 effect 的依赖 `[host, refresh]` 在整个应用生命周期里都不会变 ——
    // 屏幕一直挂着，于是**同步完成后它不会重读**。实测到的现象：
    // 冷启动落在本屏（空的）→ 去「我的」同步 → 切回本屏 → 仍显示"还没有任务"，
    // 而数据库里那条远端任务**已经应用了**（重启 App 就能看见）。
    // 用户据此会认为"多端同步没成功"，而真相是数据到了、界面没去看。
  }, [host, refresh, dataRevision]);

  const groups = useMemo(() => {
    /**
     * 🔴 **归属规则来自 `@heyta/domain`，这里只负责展示顺序。**
     *
     * 这一段以前是自己写的一遍 —— 而 `apps/web` 的 `selectVisibleTasks`
     * 是另一遍（`kind: 'today'` / `'completed'` 等）。**两份互不校验的实现**，
     * 这正是 M1 要拦的东西："什么算逾期、什么算今天"是产品判断，
     * 不该由某个屏幕决定。
     *
     * 现在判据只有一份（`packages/domain/src/task-filter.ts`），
     * 加一个筛选/分组时四端同时拿到它。
     */
    // 🔴 **先按标签筛，再分节** —— 顺序不能反：分节会把已完成分到单独一组，
    // 而 `{kind:'tag'}` 的语义是"只看未完成"（与 Web 侧栏一致），
    // 反过来的话标签视图里会冒出一个"已完成"分组，两端就不一样了。
    //
    // 🔴 **`tags` 必须传**（标签合并的读侧别名，`packages/domain/src/tags.ts`）：
    //    合并只写标签那一行，**不重写任务的 `tagIds`**。不传 ⇒ 这一支退回
    //    "按 id 精确匹配" ⇒ 只挂着被合并掉的 A 的任务在按 B 筛时**一条都筛不到**
    //    （症状："合并之后我的任务不见了"，不报错）。判据：
    //    `apps/mobile/tests/task-tag-alias-filter.spec.ts`（同一份数据，
    //    传 = N + 原有 / 不传 = 只有原有）。
    // ⚠️ 传的是 `tagEntities`（物化状态原表，含墓碑），**不是** `tags`（存活投影）
    //    —— 后者没有别名那一行，传了等于没传。两表的差别写在 `tagEntities` 声明处。
    const scoped =
      tagFilter === undefined
        ? tasks
        : filterTasks(tasks, { kind: 'tag', tagId: tagFilter }, { now, tags: tagEntities });
    // 🔴 **先筛标签、再搜、最后分节** —— 顺序与 Web 一致。
    //    搜索是在当前筛选之上**收窄**，不替代它；反过来在任何一种筛选下
    //    都会得到不同结果，而用户只会读成"搜索有时候不准"。
    // 🔴 智能列表范围（在标签筛选之上再收一层）：今天=原样；计划=有截止；全部=全部；旗标=重要。
    const scopeFiltered =
      scope === 'all'
        ? scoped
        : scope === 'flagged'
          ? scoped.filter((task) => task.important === true)
          : scope === 'scheduled'
            ? scoped.filter((task) => task.dueDate !== undefined)
            : scoped;
    const searched = searchTasks(scopeFiltered, query);
    const sections = sectionTasks(searched, { now });
    const { overdue, dueToday, inbox, completed } = sections;
    // 🔴 **这里不再排顺序**（原来每一组都写了一次 `.reverse()`）。
    //
    // `listTasks()` 给的是 `createdAt` **升序**，那是**跨端一致的规范顺序**
    // （见 `packages/app-host/src/actions.ts`："顺序必须在所有端一致 ——
    // 否则同一份数据在两台设备上显示不同顺序"）。**规范顺序不动。**
    //
    // 但"组内怎么展示"**也是**判断，而屏幕里那句 `reverse()` 是它的第三份实现：
    // 第一份在 web，第二份是 app-host 桌面壳的 `(createdAt, id)` —— 那次事故记在
    // `packages/ui/src/task-list/model.ts` 文件头（同一账号在不同端看到不同顺序）。
    // 现在比较规则只有领域层一份，本屏把**档名**交给共享 `TaskList`（`sort` prop），
    // 默认档 `addedAt` 与原来的 `reverse()` 逐条等价 —— 等价性由
    // `apps/mobile/tests/task-sort.spec.ts` 钉住，不是这里的一句声明。
    //
    // ⚠️ 保留在这一层的仍然只有"哪几组、组的次序"：分组**归属**规则来自领域
    // （`sectionTasks`），而"已过期 / 今天 / 收集箱 / 已完成"这个**顺序**是本屏的
    // 语义，共享层刻意不重排它。
    return { overdue, dueToday, inbox, completed };
  }, [tasks, now, tagFilter, query, tagEntities, scope]);

  /**
   * 待办数。**这是全应用唯一的待办口径** —— 屏幕上的摘要文字与标签栏角标
   * 都从这一个值来，不允许各自再算一遍。
   *
   * 🔴 口径本身来自 `@heyta/domain` 的 `pendingCount`：它原先在这里是
   * `overdue.length + dueToday.length + inbox.length` —— 而"哪几组算待办"
   * 是一个产品说法，不是这一屏的排版选择。写在这里等于四端各有一份。
   */
  const pending = pendingCount(groups);

  // 🔴 四象限的分桶 / 排序 / 展示顺序**都不在本文件**：它们在领域层
  // （`bucketByQuadrant`）与共享层（`@heyta/ui` 的 `quadrant/model.ts`），
  // 由 `./QuadrantScreen` 里的共享 `QuadrantBoard` 直接消费。
  // 本文件曾经手写过一份"四段分节"的同义实现，P10 收敛时已删除。

  // 🔴 由 id 反查任务，而不是存一份对象：列表刷新后 `Task` 是新引用，
  // 存下来的那份会变成过期快照（改了日期却显示旧值）。
  const detailTask = useMemo(
    () => tasks.find((x) => x.id === detailTaskId),
    [tasks, detailTaskId],
  );

  useEffect(() => {
    onPendingCountChange?.(pending);
  }, [pending, onPendingCountChange]);

  const nothing = tasks.length === 0;
  const quadrantMoveTask =
    quadrantMoveTaskId === null ? undefined : tasks.find((task) => task.id === quadrantMoveTaskId);
  const quadrantMoveCurrent =
    quadrantMoveTask === undefined ? undefined : classifyQuadrant(quadrantMoveTask, { now });

  /**
   * 分节数据交给共享 `TaskList`（M1-4）。
   *
   * 🔴 以前这里是 30 行手写的「扁平头 + 任务」拼装（`pushGroup` + 一个本地
   * `Row` 联合类型）。那段逻辑本身没错，但它是**机制**：空组跳过、key 稳定、
   * 分节展平 —— 这些四个端一模一样，却各写了一遍。
   * 现在只剩"哪几组、什么标题、什么图标"这个**属于本端的选择**。
   *
   * ⚠️ `meta` 里的 `icon` 是各端自己的图标名（`lucide-react-native` 那一套），
   * 共享层不解释它 —— 它只把整个 `meta` 原样交回给 `renderSectionHeader`。
   */
  const listSections: readonly TaskSection<SectionMeta>[] = [
    { key: 'overdue', tasks: groups.overdue, meta: { icon: 'group.overdue', title: t('mobile.tasks.group.overdue'), tone: 'danger' } },
    { key: 'today', tasks: groups.dueToday, meta: { icon: 'group.today', title: t('mobile.common.today'), tone: 'primary' } },
    { key: 'inbox', tasks: groups.inbox, meta: { icon: 'group.inbox', title: t('mobile.tasks.group.inbox') } },
    { key: 'done', tasks: groups.completed, meta: { icon: 'group.completed', title: t('mobile.tasks.group.completed') } },
  ];

  /**
   * 每条变更期间把该行置灰 —— 防止连点发出两条 op。
   *
   * 以前这个状态在每个 `TaskRow` 内部各存一份（`useState(false)`）。
   * 提到屏幕这一层是因为行组件现在归共享层所有；提到"一条"而不是"一个集合"
   * 也够用 —— 用户一次只可能点一行。
   */
  const [busyId, setBusyId] = useState<string | null>(null);
  const runFor = useCallback(
    (id: string, p: Promise<unknown>): void => {
      setBusyId(id);
      void p.then(refresh).finally(() => {
        setBusyId(null);
      });
    },
    [refresh],
  );

  const handleTaskOpen = useCallback(
    (id: string) => {
      if (bulkSelecting) {
        toggleBulkSelection(id);
        return;
      }
      pushTaskRoute();
      selection.select('task', id);
    },
    [bulkSelecting, pushTaskRoute, toggleBulkSelection],
  );

  const handleTaskToggle = useCallback(
    (id: string) => {
      if (bulkSelecting) {
        toggleBulkSelection(id);
        return;
      }
      if (actions !== null) runFor(id, actions.toggleCompleted(id));
    },
    [actions, bulkSelecting, runFor, toggleBulkSelection],
  );

  /**
   * 行的上下文菜单（§3.4：移动端的主入口 = **长按**行）。
   *
   * 🔴 它开在哪一条上是**视图态**（与 `busyId` / `bulkSelecting` 同一类）：
   * 不进 op-log、不进 store，由本屏的本地 state 持有。
   */
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);

  const openRowMenu = useCallback((id: string): void => {
    setRowMenuId(id);
  }, []);

  const closeRowMenu = useCallback((): void => {
    setRowMenuId(null);
  }, []);

  /**
   * 直接子任务数 —— 危险档**唯一**的输入（§3.3「不手填，问 `resolveDangerTier()`」）。
   *
   * 取数口径走共享的 `buildTaskTree`，不在界面里 `filter(t => t.parentId === id)` 数一遍：
   * 后者会漏掉"父已删除 ⇒ 被提到顶层"那一类（`promotedFromDeletedParent`），
   * 于是那句后果句就会在一个真实的场景里说错话。
   */
  const childCountByTaskId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [id, node] of buildTaskTree(tasks).nodeById) counts.set(id, node.children.length);
    return counts;
  }, [tasks]);

  /**
   * 子任务进度（done/total）—— 提醒事项行内那枚「2/5」。
   * 口径同样走共享 `buildTaskTree`（不在界面里自己数 `parentId`，见上方注释）。
   */
  const subtaskProgressByTaskId = useMemo(() => {
    const progress = new Map<string, { done: number; total: number }>();
    for (const [id, node] of buildTaskTree(tasks).nodeById) {
      if (node.children.length === 0) continue;
      let done = 0;
      for (const child of node.children) {
        if (child.task.completedAt !== undefined) done += 1;
      }
      progress.set(id, { done, total: node.children.length });
    }
    return progress;
  }, [tasks]);

  // 菜单开着的那一条消失了（本机删掉、或另一台设备删了同步过来）⇒ 这一层自己收走。
  // 不写这一条的话，用户会看见一个挂在**已经不存在的任务**上的菜单。
  // 切到别的 tab 同样收走：这一层是任务屏的行级浮层，留着它会在回来时凭空出现。
  useEffect(() => {
    if (rowMenuId === null) return;
    if (navigation.tab !== 'tasks') {
      setRowMenuId(null);
      return;
    }
    if (tasks.some((task) => task.id === rowMenuId)) return;
    setRowMenuId(null);
  }, [navigation.tab, rowMenuId, tasks]);

  /**
   * 菜单/左滑那一项被按下 = 一个用户意图 = 动作层的一次调用。
   *
   * 🔴 本屏只回答"点的是哪一项"，**不**回答"该不该弹确认"（那归共享层的档位判定）。
   * ⚠️ 与上面几个回调同样的判空理由：声明在提前 return **之前**，TS 收窄不到 `actions`。
   */
  const handleRowAction = useCallback(
    (actionId: RowActionId, id: string): void => {
      if (actions === null) return;
      switch (actionId) {
        case 'open':
          // 与"点行"同一个目的地（§3.4 的可发现入口）。
          pushTaskRoute();
          selection.select('task', id);
          return;
        case 'pin':
          runFor(id, actions.setPinned(id, true));
          return;
        case 'unpin':
          runFor(id, actions.setPinned(id, false));
          return;
        case 'abandon':
          runFor(id, actions.setAbandoned(id, true));
          return;
        case 'unabandon':
          runFor(id, actions.setAbandoned(id, false));
          return;
        case 'select':
          // 长按原来是"进入多选"的手势（`mobile.tasks.gestureHint` 钉过它）。
          // 手势改派给菜单之后，这条既有效率路径搬进菜单成为一项 —— **没有丢**。
          enterBulkSelection(id);
          return;
        case 'dueToday': {
          /*
           * 「今天」= 设到期日到今天（**不改时间**：这一条只排日期，不替用户定几点）。
           * `dueDateToEpoch(today)` 与捕获面板用的是同一个换算，
           * `today` 来自 `useToday()`（跨本地零点会刷新），所以不会把"昨天"写进去。
           */
          runFor(id, actions.setDueDate(id, dueDateToEpoch(today), today));
          return;
        }
        case 'delete':
          runFor(id, actions.remove(id));
          // 单条删除也给撤销回执（R2 的语义；窗口时长读共享表 `receiptTimingOf('undo')`，
          // 见上面那条 effect —— 不在这里自定一个毫秒数）。
          setBulkUndoIds([id]);
          return;
      }
    },
    [actions, enterBulkSelection, pushTaskRoute, runFor, today],
  );

  /**
   * 菜单里的项：**状态换面**由本屏决定（已置顶就给「取消置顶」），
   * 顺序、分组、危险项在哪一组由共享层决定（`groupRowActions`）。
   */
  const rowMenuActions = useCallback(
    (task: Task): readonly RowAction[] => [
      { id: 'open', label: t('web.rowMenu.open'), icon: <Icon name="task.open" size="sm" /> },
      isPinned(task)
        ? { id: 'unpin', label: t('web.rowMenu.unpin'), icon: <Icon name="task.unpin" size="sm" /> }
        : { id: 'pin', label: t('web.rowMenu.pin'), icon: <Icon name="task.pin" size="sm" /> },
      // ⚠️ 今天的 `tasks` 来自 `listTasks()`（不含已放弃，`ADR-0083` §3.1），
      // 所以这一支在当前列表里只会走 `abandon`。留着三元是为了"已放弃那一档"接上时
      // 不必再改形状；那个入口本身还没落，登记为边界，不在本单。
      isAbandoned(task)
        ? { id: 'unabandon', label: t('web.rowMenu.unabandon'), icon: <Icon name="task.unabandon" size="sm" /> }
        : { id: 'abandon', label: t('web.rowMenu.abandon'), icon: <Icon name="task.abandon" size="sm" /> },
      { id: 'select', label: t('web.rowMenu.select'), icon: <Icon name="task.select" size="sm" /> },
      {
        id: 'delete',
        label: t('web.rowMenu.delete'),
        confirmingLabel: t('web.rowMenu.confirmDelete'),
        icon: <Icon name="task.delete" size="sm" color={tokens['color.danger']} />,
      },
    ],
    [t, tokens],
  );

  /**
   * 行内插槽。**这些是"内容"，本来就该各端各写**，所以留在本文件。
   *
   * ⚠️ 这里不能用 hook（`useTokens` 之类）—— `renderMeta` 是在共享组件的
   * 渲染过程中被调用的，那不是组件边界。所以颜色一律从屏幕这一层已经拿到的
   * `tokens` 里取。同理 `notify` 不能在这里调。
   */
  const renderTaskMeta = useCallback(
    (row: SharedTaskRow): React.ReactNode => {
      // ⚠️ 这个回调声明在下面那两个守卫**之前**（hook 必须在守卫之前，见守卫处的注释），
      //    所以 TS 在这里收窄不到 `actions`。实际运行时到不了：`actions === null` 时
      //    组件会在守卫处提前 return，这个回调根本不会被调用。用一句显式判空换回类型安全。
      const task = row.source;
      const due = toDueDisplay(task, dueMode, now, t);
      const badge = priorityBadgeLabel(task.priority, t);
      // ⚠️ 可空调用：这个回调声明在下面那两个守卫**之前**（hook 必须在守卫之前），
      //    所以 TS 收窄不到 `actions`。运行到不了 null —— 那时组件已在守卫处 return。
      //    写成 `?.` 而不是 `!`：拿不到 actions 时语义上就是"这条没有重复规则"，
      //    而 `!` 会把一个真实的类型洞埋进代码里。
      const repeat = actions?.repeatOf(task.id);
      return (
        <TaskBadges
          // 🔴 归属走 `listNameFor`（共享判断，与 web 同一份）：**不许**在这里
          // 自己 `projects.find(...)`，那会让"什么算有归属"变成两处。
          // 第三个参数是"收集箱"这个词 —— 宿主只交名词，要不要显示由共享层决定
          // （`@heyta/ui` 的依赖里没有 `@heyta/i18n`，见该包 package.json）。
          /*
           * 🔴 2026-11-15：**无归属的任务不画清单名**。
           *
           * `listNameFor(projects, undefined, '收集箱')` 在"没有归属"时返回的就是
           * 「收集箱」这个词（`packages/ui/src/projects/model.ts:331`）。
           * 于是收集箱分组里每条任务都显示「📁 收集箱」—— 而分组标题**已经是**
           * 「收集箱」，读者看到的是「收集箱 / 收集箱」。
           *
           * 无归属任务只会出现在收集箱分组里（那是唯一收它的地方），
           * 所以这里按 `projectId === undefined` 判断就够，不需要额外的分组上下文。
           */
          list={
            task.projectId === undefined
              ? null
              : listNameFor(projects, task.projectId, t('mobile.detail.project.inbox'))
          }
          due={due === null ? null : { text: due.text, overdue: due.overdue, today: due.urgency === 'today' }}
          overdueLabel={due?.overdue && dueMode === 'date' ? t('mobile.tasks.group.overdue') : undefined}
          priority={
            badge === null
              ? null
              : { text: badge, color: tokens[priorityColorToken(task.priority)] }
          }
          flag={task.important === true}
          subtasks={subtaskProgressByTaskId.get(task.id) ?? null}
          repeat={repeat === undefined ? null : describeRecurrenceText(repeat.rule, t, locale)}
        />
      );
    },
    [actions, dueMode, locale, now, projects, subtaskProgressByTaskId, t, tokens],
  );

  /**
   * 行尾那几枚动作 —— 🔴 **只在左滑时露出**，不再常驻。
   *
   * §3.2 的结论是"一级行上零个新增 affordance、行尾不再有任何按钮"，
   * 原先这里是一枚常驻删除 IconButton（与长按菜单、左滑形成三个删除入口），
   * 现在它归位成"露出动作、点击执行"的那一枚（§3.4 移动第二入口）。
   *
   * ⚠️ **名字的前缀不许改**：`apps/web/tests/row-meta-shared.spec.tsx` 的 E7
   * 用 `indexOf('const renderTaskTrailing')` 当 `renderTaskMeta` 区间的右边界；
   * 改名会把那条判据变成"找不到区间"而红（它判的是依赖数组里有 `projects`）。
   */
  const renderTaskTrailingActions = useCallback(
    (row: SharedTaskRow): TaskRowSwipeSpec => {
      const childCount = childCountByTaskId.get(row.id) ?? 0;
      return {
        // 滑动条只露「删除」一枚：§3.4 写的是"滑动是列表删除的第一惯例"，
        // 把菜单那五项再排一遍就变成第二个行尾编辑器（§3.1 要打的那个形状）。
        actions: [
          /*
           * 🔴 2026-11-15：左滑**第一枚改成「今天」**，删除退到第二枚。
           *
           * 滴答实测：左滑滑出的是「日期」并弹出快捷排期（今天 / 明天 / 下周一 /
           * 选择日期 / 跳过此周期 / 清除日期）。我们原来左滑第一枚就是红色「删除」——
           * 把**破坏性动作**放在误触率最高的位置上，而"排到今天"才是列表里最高频的动作。
           */
          {
            id: 'dueToday',
            label: t('web.rowMenu.dueToday'),
            // ⚠️ 这一枚底色是**浅色**（非危险项），图标要用主色；白色只在红底删除块上成立。
            icon: <Icon name="task.due" size="sm" color={tokens['color.primary']} />,
          },
          {
            id: 'delete',
            label: t('web.rowMenu.delete'),
            confirmingLabel: t('web.rowMenu.confirmDelete'),
            icon: <Icon name="task.delete" size="sm" color={tokens['color.on-danger']} />,
          },
        ],
        childCount,
        consequence: t('web.rowMenu.childConsequence', { count: childCount }),
        closeLabel: t('mobile.tasks.swipe.close'),
        busy: busyId === row.id,
        onAction: (actionId) => handleRowAction(actionId, row.id),
      };
    },
    [busyId, childCountByTaskId, handleRowAction, t, tokens],
  );

  /**
   * 四象限里的显式移动入口：一行意图一次调用，沿用领域层投放计划。
   *
   * 🔴 原来这一格还挂着 `{renderTaskTrailing(row)}` 那枚**常驻删除**按钮。
   * §3.2 的结论是行尾不常驻删除，四象限不是例外（同一条判断在两端只有一份）：
   * 删除归长按菜单（象限里的行同样接了 `onLongPressTask`），
   * 三个删除入口并排就是 §3.1 要打的那个形状。
   */
  const renderQuadrantTrailing = useCallback(
    (row: SharedTaskRow): React.ReactNode => (
      <IconButton
        icon="action.more"
        label={t('web.quadrant.moveTask', { title: row.title })}
        color={tokens['color.foreground-subtle']}
        onPress={() => {
          setQuadrantMoveError(null);
          setQuadrantMoveTaskId(row.id);
        }}
      />
    ),
    [t, tokens],
  );

  /**
   * 行级无障碍文案。
   *
   * 🔴 两条**完整的**词条（`complete：{title}` / `uncomplete：{title}`），
   * 不是"前缀 + 标题"拼出来的句子 —— 拼接的结果没法整体翻译，
   * 不同语言的语序也对不上（"完成：买牛奶" vs "Complete: Buy milk"）。
   * 模板因此必须留在**有 i18n 的这一侧**；共享层只收成品字符串
   * （它不能 import `@heyta/i18n`，那会带进第二份 React）。
   *
   * 重复状态也要进无障碍名：读屏用户看不到那个小图标，而"这条任务会不会
   * 每周回来"直接影响他决定要不要现在做。
   */
  const taskRowLabels = useMemo(
    () => ({
      toggleOn: (row: SharedTaskRow) => t('mobile.tasks.a11y.complete', { title: row.title }),
      toggleOff: (row: SharedTaskRow) => t('mobile.tasks.a11y.uncomplete', { title: row.title }),
      selectOn: (row: SharedTaskRow) => t('web.shell.tasks.unselect', { title: row.title }),
      selectOff: (row: SharedTaskRow) => t('web.shell.tasks.select', { title: row.title }),
      open: (row: SharedTaskRow) => {
        // ⚠️ 同上：这个 `useMemo` 的 body 立刻执行，但它**声明在守卫之前**。
        //    闭包只在列表真的渲染时被调用，那时 `actions` 一定非空。
        // ⚠️ 同上，可空调用；拿不到 actions 就当这条没有重复规则。
        const repeat = actions?.repeatOf(row.id);
        return repeat === undefined
          ? t('mobile.tasks.a11y.open', { title: row.title })
          : t('mobile.tasks.a11y.openRepeat', {
              title: row.title,
              repeat: describeRecurrenceText(repeat.rule, t, locale),
            });
      },
    }),
    [actions, locale, t],
  );

  /**
   * 🔴 **两个提前 return 必须在**所有 hook **之后。**
   *
   * 这里踩过一个真 bug（在 Android 模拟器上才暴露）：这两个守卫原本在
   * 组件中部，而 `busyId` / `runFor` / `renderTaskMeta` / `renderTaskTrailingActions` /
   * `taskRowLabels` **五个 hook 在它们之后**。于是：
   *
   *   第 1 次渲染：`host === null`（还在加载）→ 提前 return，只用掉 24 个 hook；
   *   第 2 次渲染：host 就绪 → 继续往下 → 撞上第 25 个 hook
   *   ⇒ `Rendered more hooks than during the previous render.`，整屏白。
   *
   * ⚠️ 这一条**在单测里永远看不见**：jsdom 测试直接给全了 host/actions，
   * 从来没有"先 null 后就绪"的那两次渲染。只有真跑一次应用才会暴露。
   * 所以它也顺带说明：**"hook 都写在最前面"不是风格偏好，是硬约束。**
   *
   * 代价是下面那三个用到 `actions` 的回调**自己收窄不到**（它们在守卫之前声明），
   * 各自带一句显式判空 —— 见它们的注释。
   */
  if (error !== null) {
    return (
      <Screen title={t('mobile.tasks.title')}>
        <EmptyState
          icon="group.overdue"
          title={t('mobile.tasks.loadError.title')}
          hint={t('mobile.tasks.loadError.hint')}
          // 🔴 原始错误原样附上（并允许长按复制）：它多半是英文的系统信息，
          // 但**不能翻译** —— 翻译之后就没法拿去搜索、也没法对照日志。
          // 分工是：说明走 `hint` 词条，技术原文走 `detail` 变量。
          detail={t('mobile.tasks.loadError.detail', { detail: error })}
        />
      </Screen>
    );
  }

  if (host === null || actions === null) {
    return (
      <Screen title={t('mobile.tasks.title')}>
        <EmptyState
          icon="action.sync"
          title={t('mobile.tasks.loading.title')}
          hint={t('mobile.tasks.loading.hint')}
        />
      </Screen>
    );
  }

  /**
   * 菜单为哪一条打开 —— 上面那条 effect 已经保证"任务消失了这一层就自己收走"，
   * 这里只是把 id 换成实体（菜单要读标题，也要决定给「置顶」还是「取消置顶」）。
   */
  const rowMenuTask = rowMenuId === null ? undefined : tasks.find((task) => task.id === rowMenuId);

  const bulkControls = (
    <>
      {bulkSelecting ? (
          <View
            testID="mobile-bulk-toolbar"
            style={{
              gap: tokens['space.2'],
              padding: tokens['space.2'],
              borderRadius: tokens['radius.md'],
              backgroundColor: tokens['color.primary-subtle'],
            }}
          >
            <View style={styles.rowGap2}>
              <Text variant="row-meta" style={styles.flex1}>
                {t('web.shell.bulk.selected', { count: selectedTaskIds.size })}
              </Text>
              <Button label={t('web.shell.bulk.cancel')} tone="ghost" onPress={clearBulkSelection} />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: tokens['space.2'] }}>
              <Button
                label={t('web.shell.bulk.complete')}
                icon="task.done"
                disabled={selectedTaskIds.size === 0}
                onPress={() => {
                  void runBulk((ids) => actions?.bulkSetCompleted(ids, true) ?? Promise.resolve());
                }}
              />
              <Button
                label={t('web.shell.bulk.move')}
                icon="task.project"
                disabled={selectedTaskIds.size === 0}
                onPress={() => setBulkMoveOpen(true)}
              />
              <Button
                label={t('web.shell.bulk.delete')}
                icon="task.delete"
                tone="danger"
                disabled={selectedTaskIds.size === 0}
                onPress={() => {
                  void runBulk((ids) => actions?.bulkRemove(ids) ?? Promise.resolve(), true);
                }}
              />
            </ScrollView>
            {bulkError === null ? null : (
              <Text variant="row-meta" tone="danger">
                {t('web.shell.bulk.error', { message: bulkError })}
              </Text>
            )}
          </View>
        ) : null}

        {bulkUndoIds === null ? null : (
          <Button
            testID="mobile-bulk-undo"
            label={t('web.shell.bulk.undo')}
            tone="ghost"
            icon="task.reopen"
            onPress={() => {
              const ids = bulkUndoIds;
              setBulkUndoIds(null);
              if (actions !== null) void actions.bulkRestore(ids).then(refresh);
            }}
          />
        )}

    </>
  );

  const taskControls = (
    <>
        {/*
          日期 + 计数。两块都属于**内容区**（会随内容滚动），不属于顶栏。

          🔴 日期用 `section-title`，**不是** `screen-title`（2026-11 收敛）。
          它此前是 `screen-title`（3xl / 30px / bold），于是这一屏出现过**两个**
          页级标题：顶栏的「任务」（`AppBar`，`headline`）+ 内容区这个日期 ——
          而"一屏两个大标题等于没有大标题"（`typography.ts` 里 `screen-title`
          那条注释的原话）。

          日期在这屏上是**当前视图的副标题**（"我在看哪一天"），不是页面主标题；
          页面主标题在顶栏。web 那两处早就是同一条判据，注释可以互相对读：
          `apps/web/src/features/motivation/GrowthView.tsx`
          与 `apps/web/src/features/categories/CategoryBreakdown.tsx`
          ——"页面大标题在顶栏（视图 tab），所以内容区标题用 section-title"。
        */}
        {/* 2026-11-19 选项A「只留列表」：日期大标题与分组标题/计数全部删除，页首只剩智能列表图标行。 */}
        {/*
          列表内过滤框：**按需展开**，不常驻。

          引用上的判据：它过滤的是"当前这一屏里已经有的东西"，
          属于偶发动作；常驻会让用户在还没有任务时就先看见一排控制手段。
          已有查询时强制展开（见 `searchBarOpen` 的注释）。
        */}
        {searchBarOpen || query !== '' ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: tokens['space.2'],
              paddingTop: tokens['space.2'],
            }}
          >
            <TextInput
              autoFocus
              value={query}
              onChangeText={setQuery}
              placeholder={t('web.shell.search.placeholder')}
              accessibilityLabel={t('web.shell.search.aria')}
              placeholderTextColor={tokens['color.foreground-subtle']}
              returnKeyType="search"
              style={[
                text['row-meta'],
                {
                  flex: 1,
                  minHeight: tokens['touch-target.min'],
                  paddingHorizontal: tokens['space.3'],
                  borderRadius: tokens['radius.md'],
                  backgroundColor: tokens['color.surface-sunken'],
                  color: tokens['color.foreground'],
                  fontFamily: native.fontSans,
                },
              ]}
            />
            <Chip
              label={t('web.shell.search.clear')}
              onPress={() => {
                setQuery('');
                setSearchBarOpen(false);
              }}
            />
          </View>
        ) : null}

        {/*
          🔴 这一格以前是**三样东西平铺**：整宽搜索框 + 「视图选项」胶囊 +
          「选择任务」胶囊，合计 256px ≈ 85dp（真机读数）。它们现在都在顶栏 `⋯` 里。

          留下的判据是「这一屏在说什么」：日期 + 任务清单。控制手段不该排在内容之前 ——
          滴答同一屏的对应位置是空的（顶栏 ← 标题 ⋯，下面直接是列表）。

          ⚠️ 标签筛选行**没有**跟着收进去：它是"当前列表被切了一刀"的**状态**，
          收进菜单会让筛选生效时主屏看不出被筛过（那比多一行更糟）。
        */}

      {/*
          标签筛选行。

          🔴 **它必须在空态时也可见** —— 否则"筛选之后一条都没有"会让这一行
          跟着消失，用户**没有办法清掉筛选**，只能杀掉应用。所以它渲染在
          `view === 'quadrant' ? … : nothing ? … : …` **之前**，而不是列表分支里。

          ⚠️ 只在**列表视图**出现：四象限视图是"按重要性/紧迫性分组"，
          在它上面叠一层标签筛选会得到四种"筛过之后还剩几条"，而那一档的
          全部价值就是四个格子同时在场（见下面 `QuadrantScreen` 的说明）。
        */}
        {view === 'list' && tags.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: tokens['space.2'], paddingVertical: tokens['space.2'] }}
          >
            <Chip
              label={t('mobile.tasks.tagFilter.all')}
              selected={tagFilter === undefined}
              onPress={() => {
                setTagFilter(undefined);
              }}
            />
            {tags.map((tag) => (
              <Chip
                key={tag.id}
                label={tag.name}
                selected={tagFilter === tag.id}
                onPress={() => {
                  // 再点一次同一个标签 = 取消筛选（开关语义），否则用户要先点
                  // "全部"才知道能清掉 —— 那是一次没有反馈的摸索。
                  setTagFilter((current) => (current === tag.id ? undefined : tag.id));
                }}
              />
            ))}
          </ScrollView>
        ) : null}

        {/* 2026-11-19：智能列表图标移到**顶栏**（titleLeading），不再在内容区另起一排。 */}
    </>
  );

  /**
   * 🔴 iPad 横屏（expanded）分栏：列表在左、详情常驻右栏（不再盖住列表）。
   * 宽度由外层 `onLayout` 现量，`formFactorOf` 推档 —— 不读 `Dimensions`（Stage Manager 会改宽度）。
   */
  const twoPane = view === 'list' && formFactorOf(rootWidth) === 'expanded';

  /**
   * 详情面板公共属性。两种呈现（底部 sheet / 右栏 pinned）共用一份，避免两处漂移。
   * `actions === null` 时整块不渲染（与原来 overlay 的门禁一致）。
   */
  const renderDetailSheet = (presentation: 'sheet' | 'pinned') =>
    actions === null ? null : (
      <TaskDetailSheet
        task={detailTask}
        visible={detailTaskId !== null}
        presentation={presentation}
        onClose={() => {
          selection.select('task', null);
          if (navigation.stack.at(-1)?.key === 'task-detail') navigation.pop();
        }}
        actions={actions}
        projects={projects}
        tags={tags}
        tagEntities={tagEntities}
        projectActions={projectActions}
        tasks={tasks}
        onChanged={refresh}
        now={now}
        onOpenSubtask={(taskId) => {
          selection.select('task', taskId);
        }}
        activitySource={host?.engine ?? null}
        attachmentActions={attachmentActions}
      />
    );

  return (
    <View
      style={twoPane ? styles.rootRow : styles.rootCol}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        setRootWidth((prev) => (Math.abs(w - prev) > 1 ? w : prev));
      }}
    >
      <View style={styles.flex1}>
      <Screen
        title={view === 'kanban' ? t('web.shell.nav.kanban') : t('mobile.tasks.title')}
        // 顶栏只放**当前筛选**的一枚图标；点它展开四档，避免四个同权重图标挤在标题左侧。
        titleLeading={
          view === 'list' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('mobile.tasks.scope.label')}
              hitSlop={tokens['space.2']}
              testID="scope-current"
              onPress={() => { setScopeOpen(true); }}
            >
              <Icon
                name={scope === 'scheduled' ? 'calendar.week' : scope === 'all' ? 'group.inbox' : scope === 'flagged' ? 'task.flag' : 'group.today'}
                size="md"
                color={tokens['color.primary']}
              />
            </Pressable>
          ) : undefined
        }
        // 列表视图把 FlatList 作为唯一纵向滚动宿主；标题、筛选与视图控制
        // 也在它的 ListHeaderComponent 内，避免 ScrollView + FlatList 竞争手势。
        // 四象限/时间线仍使用屏幕级滚动。
        scroll={view !== 'list' && view !== 'kanban'}
        scrollEnabled={view !== 'quadrant' || !quadrantDragging}
        // 四象限 / 时间线是看板：内容铺满宽度、顶栏只留高频动作（见 `Screen` 的 chrome 注释）。
        chrome={view === 'list' ? 'page' : 'board'}
        // 列表档：由 FlatList 回吐的滚动驱动（见 `onListScroll`）。
        barCollapsed={view === 'list' ? barCollapsed : undefined}
        fixedControls={bulkSelecting || bulkUndoIds !== null ? bulkControls : undefined}
        actions={[
          /*
           * 🔴 2026-11-16：搜索只在**列表档**出现。看板档的顶栏与滴答对齐 ——
           * 标题 + ⋯，两枚。搜索仍是全局唯一入口（列表里的那一枚），不是被删掉。
           */
          ...(view === 'list'
            ? [
                {
                  icon: 'action.search' as const,
                  label: t('mobile.search.open'),
                  onPress: () => { setSearchOpen(true); },
                },
              ]
            : []),
          /*
           * 🔴 2026-11-15：把手动「同步」从这里撤下来，收进「⋯」菜单。
           *
           * 产品负责人这一轮问的是「顶部那几个东西里，低频按钮有没有必要一直
           * 留在那个地方」。同步是**偶发动作**（自动同步一直在跑），它占着顶栏
           * 一个 44dp 的位置，与"搜索"同权 —— 而搜索是每屏都可能用的。
           * 撤下来之后顶栏只剩「搜索 + 更多」两枚，与滴答同屏的密度一致。
           */
          /*
           * 🔴 第三枚是「其它」菜单，**不是**第四种功能入口。
           *
           * 这一格此前是三样东西平铺在内容区顶部：整宽搜索框、「视图选项」胶囊、
           * 「选择任务」胶囊 —— 合计 256px ≈ 85dp，全都在"控制手段"上，
           * 而用户打开这一屏是来看任务的。滴答同屏的对应位置是**空的**
           *（顶栏只有 ← 标题 ⋯，下面直接是列表）。
           *
           * 收进这里的判据不是"少放几个按钮"，是**入口分层**：
           * 作用在「这一屏」上的设置归顶栏，作用在「某一项」上的动作归那一项。
           */
          { icon: 'action.more', label: t('mobile.tasks.more.open'), onPress: () => setMoreOpen(true) },
        ]}
      >
        {/*
          🔴 2026-11-16：看板档**不再显示「11月16日 星期一 / 11 项待办，1 项已完成」**。
          滴答的四象限顶栏只有标题 + ⋯，下面直接是四格（真机对照）。
          那行字是"列表的页头"，不是"看板的页头" —— 它对四象限没有任何信息量，
          只把矩阵整体往下推了约 100dp（用户：「这些东西，我总觉得……」）。
        */}


        {view === 'quadrant' ? (
          /*
           * 🔴 象限那一档 = **共享 `QuadrantBoard` 的 2×2 矩阵**（`./QuadrantScreen`）。
           *
           * 这里原来是本文件手写的一份"按象限分组的四段列表"（共享 `TaskList` +
           * `keepEmptySections`），删于 P10 —— 同一件事有两份呈现，就会各自漂移，
           * 而且不会有任何测试变红。现在象限**只有这一个实现**。
           *
           * ⚠️ 行的元信息 / 行尾动作 / 行级无障碍文案全部**复用列表视图的那三份**
           * （`renderTaskMeta` / `renderTaskTrailingActions` / `taskRowLabels`），
           * 所以两档里的同一行读屏拿到的是同一句话。
           */
          <QuadrantScreen
            onDraggingChange={setQuadrantDragging}
            tasks={tasks}
            now={now}
            busyTaskId={busyId}
            activeTaskId={detailTaskId}
            labels={taskRowLabels}
            renderMeta={renderTaskMeta}
            renderTrailing={bulkSelecting ? undefined : renderQuadrantTrailing}
            onToggleTask={(id) => {
              runFor(id, actions.toggleCompleted(id));
            }}
            onOpenTask={(id) => {
              if (bulkSelecting) {
                toggleBulkSelection(id);
                return;
              }
              pushTaskRoute();
              selection.select('task', id);
            }}
            /*
             * 🔴 2026-11-15：四象限里**长按 = 移动到别的象限**（一步），不再是行菜单。
             *
             * 理由与手势分工：这一档里用户对一行的最高频意图就是"它该放哪一格"；
             * 原来要「长按 → 菜单 → 移动到… → 选一格」三步，而 `⋯` 那枚
             *（`renderQuadrantTrailing`）另外也是"移动"。长按直接进象限选择，
             * 与滴答"拖到别的格子"是同一个意图，只是用点选代替拖动。
             *
             * ⚠️ 代价：四象限里没有行菜单了（删除/置顶等入口仍在列表视图）。
             * 批量态下长按仍然是勾选/取消勾选，那条效率路径没有丢。
             */
            onLongPressTask={
              bulkSelecting ? toggleBulkSelection : (id) => { setQuadrantMoveTaskId(id); }
            }
            /*
             * 真拖拽：按住行尾握把拖到某一格。与「长按 → 弹层选一格」共用
             * `performQuadrantMove`（撤销回执、错误文案、忙态都在那一处），
             * 所以这是同一条写入路径的两种输入方式。
             */
            onDropTask={
              bulkSelecting ? undefined : (id, target) => { void performQuadrantMove(id, target); }
            }
            onOpenMoveMenu={
              bulkSelecting ? undefined : (id) => { setQuadrantMoveTaskId(id); }
            }
            selectedTaskIds={bulkSelecting ? selectedTaskIds : undefined}
            selectionMode={bulkSelecting}
          />
        ) : view === 'kanban' ? (
          <ProjectBoard
            tasks={tasks}
            projects={projects}
            taskLabels={taskRowLabels}
            onOpenTask={handleTaskOpen}
            onToggleTask={handleTaskToggle}
            activeTaskId={detailTaskId}
            onMove={async (id, projectId) => {
              await actions.moveToProject(id, projectId);
              refresh();
            }}
            onCreateList={async name => {
              if (!projectActions) return;
              await projectActions.createProject(name);
              refresh();
            }}
          />
        ) : view === 'timeline' ? (
          /*
           * 🔴 时间线那一档 = **共享 `TimelineBoard`**（`./TimelineScreen`）。
           *
           * `today` 取 `useToday()` 的同一个 `today`：窗口的周锚点与今天线都从它来。
           * 分别取两次 `Date.now()` 会在跨零点的瞬间让"今天在哪"指向两天，
           * 而那种 bug 只在午夜那一秒出现。
           */
          <TimelineScreen
            tasks={tasks}
            today={today}
            now={now}
            activeTaskId={detailTaskId}
            // 触屏端的排期入口：点行 → 详情表单（横向拖拽与滚动冲突，不搬鼠标手势）。
            onOpenTask={(id) => {
              pushTaskRoute();
              selection.select('task', id);
            }}
          />
        ) : (
          <View style={styles.listWrap}>
            <TaskList
              listHeaderComponent={taskControls}
              /*
                🔴 空态**永远给组件**（2026-11-19）：以前只在"全局零任务"时给，
                于是"某个筛选/智能列表筛空了"会得到**一片空白**（图标、文案都没有）。
                现在任何空结果都由同一个 EmptyState 承担：图标 + 一句话 + 一个动作。
                去掉 hint：中文那句"从一件小事开始。"是没有任何信息的装饰语。
              */
              emptyComponent={
                <EmptyState
                  illustration={scope === 'today' ? 'today' : scope === 'scheduled' ? 'week' : scope === 'flagged' ? 'tags' : 'tasks'}
                  icon="group.inbox"
                  title={
                    scope === 'today'
                      ? t('mobile.tasks.empty.title')
                      : t('mobile.tasks.empty.filteredTitle')
                  }
                  hint=""
                  action={
                    <Button
                      label={t('mobile.tasks.empty.action')}
                      tone="primary"
                      icon="task.add"
                      fullWidth={false}
                      onPress={() => {
                        setComposerOpen(true);
                      }}
                    />
                  }
                />
              }
              sections={listSections}
              // 🔴 组内顺序由这一档决定（共享层把它交给领域的 `sortTasks`）。
              // 这一行就是"删掉屏幕里那句 `reverse()`"之后唯一的顺序来源 ——
              // 漏传不会报错，只会退回"宿主给的顺序"（即 createdAt 升序），
              // 于是新建的任务又掉到屏幕外。那条回归由 mobile 的测试钉着。
              sort={taskSort}
              // 任务行从共享主题读取用户选择的列表密度。
              // 白卡列表（2026-11-19 起按**提醒事项**改版：**每组一张卡、组头在卡外**；见 `TaskList` 的 `listCard`/`useSectionCards`）。
              listCard
              // Reminders 风格：列表底部常驻「＋ 新提醒事项」内联新建行（点开宿主的新建面板）。
              onInlineAdd={() => {
                setComposerOpen(true);
              }}
              inlineAddLabel={t('mobile.tasks.inlineAdd')}
              // 列表是 FlatList 自己滚 —— 顶栏收起靠这一条回吐，见 `onListScroll`。
              onScrollOffset={onListScroll}
              onToggleTask={handleTaskToggle}
              onOpenTask={handleTaskOpen}
              // 🔴 手势改派（§3.4）：非批量态 = 长按开**上下文菜单**；
            //    进了批量态之后长按恢复成勾选/取消勾选（那条效率路径本身
            //    搬进了菜单里的「多选」一项，见 `handleRowAction` 的 `select`）。
            onLongPressTask={bulkSelecting ? toggleBulkSelection : openRowMenu}
              selectedTaskIds={bulkSelecting ? selectedTaskIds : undefined}
              selectionMode={bulkSelecting}
              activeTaskId={detailTaskId}
              busyTaskId={busyId}
              labels={taskRowLabels}
              renderMeta={renderTaskMeta}
              // 🔴 行尾不常驻动作（§3.2）：那一枚删除改成"左滑才露出"（§3.4 第二入口）。
              swipeActions={bulkSelecting ? undefined : renderTaskTrailingActions}
              /*
               * 🔴 这里原来外面还套了一层 `paddingTop: space.3`(12dp)。
               * `SectionHeader` 自己已经给 `SPACING_ROLE['group-gap']`(24dp) ——
               * 12 + 24 = 36，而「我的」页那十种间距就是这么做出来的：
               * 三处各自有理由的 padding 相加，结果没有任何一档是刻意定的。
               * 去掉外层，让组间距只有一个来源。
               */
              // 选项A「只留列表」：不画分组标题/计数（收集箱、已完成等），只用卡片区隔。
              renderSectionHeader={() => null}
            />
          </View>
        )}
      </Screen>
      </View>

      {twoPane ? (
        <View style={styles.pane}>
          {detailTask !== null && detailTaskId !== null ? (
            renderDetailSheet('pinned')
          ) : (
            <View style={styles.placeholder}>
              <Text variant="row-meta" tone="subtle">{t('mobile.tasks.detail.placeholder')}</Text>
            </View>
          )}
        </View>
      ) : null}

      {!twoPane && navigation.tab === 'tasks' ? renderDetailSheet('sheet') : null}

      {/**
       * 行的**上下文菜单**（§3.4 的移动端主入口 = 长按行）。
       *
       * 与详情面板同样的 tab 闸门：常驻挂载的隐藏 tab 不该把自己的 `Modal` 浮出来。
       * 🔴 档位（要不要弹那一句后果）由共享层问 `resolveDangerTier`，本屏只交
       * 事实（`childCountByTaskId`）与词条；`handleRowAction` 只负责执行。
       */}
      {rowMenuTask === undefined ? null : (
        <RowActionMenu
          visible={navigation.tab === 'tasks'}
          taskId={rowMenuTask.id}
          label={t('web.rowMenu.label', { title: rowMenuTask.title })}
          actions={rowMenuActions(rowMenuTask)}
          childCount={childCountByTaskId.get(rowMenuTask.id) ?? 0}
          consequence={t('web.rowMenu.childConsequence', {
            count: childCountByTaskId.get(rowMenuTask.id) ?? 0,
          })}
          cancelLabel={t('web.rowMenu.cancel')}
          onSelect={handleRowAction}
          onDismiss={closeRowMenu}
          bottomInset={insets.bottom}
          testID="mobile-row-menu"
        />
      )}

      {/**
       * 全局搜索。任务**就地**递给浮层（同一条数据源，不另读一次库），
       * 点结果里的任务 = 关掉浮层 + 打开详情，与点列表行是同一个目的地。
       */}
      <SearchScreen
        visible={searchOpen}
        onDismiss={() => {
          setSearchOpen(false);
        }}
        tasks={tasks}
        taskRowLabels={taskRowLabels}
        busyTaskId={busyId}
        onToggleTask={(id) => {
          runFor(id, actions.toggleCompleted(id));
        }}
        onOpenTask={(id) => {
          setSearchOpen(false);
          pushTaskRoute();
          selection.select('task', id);
        }}
        onOpenNote={(id) => {
          // 🔴 先关浮层再开编辑屏：两个 `Modal` 同时在场在 Android 上没实测过，
          //    而"关掉搜索再看这条便签"本来就是用户想要的次序。
          setSearchOpen(false);
          openNote(id);
        }}
      />

      {navigation.tab !== 'tasks' || editingNoteId === null ? null : (
        <NoteEditScreen
          noteId={editingNoteId}
          onBack={() => {
            closeNote();
          }}
        />
      )}

      {/*
        🔴 同一动作不给两个入口。
        · 空态：自带「添加第一个任务」主按钮 ⇒ 不画 FAB（2026-11-16）。
        · **列表视图**：按提醒事项，新建入口是列表底部的「＋ 新提醒事项」内联行
          （2026-11-19）⇒ 列表视图不再画 FAB，避免与内联行重复。
        · 四象限 / 时间线视图没有内联行 ⇒ 仍保留 FAB 作为该视图的新建入口。
      */}
      {bulkSelecting || (nothing && view !== 'kanban') || view === 'list'
        ? null
        : quadrantMoveUndo === null && quadrantMoveError === null ? (
        <Fab
          icon="task.add"
          label={t('mobile.tasks.new')}
          testID="mobile-task-add"
          rightOffset={twoPane ? DETAIL_PANE_WIDTH : 0}
          onPress={() => setComposerOpen(true)}
        />
      ) : (
        <View accessibilityLiveRegion="polite" style={{
          position: 'absolute', left: tokens['screen.gutter'], right: tokens['screen.gutter'],
          bottom: tokens['nav.tab-bar-height'] + insets.bottom + tokens['space.4'],
          padding: tokens['space.3'], borderRadius: tokens['radius.md'],
          backgroundColor: tokens['color.surface-raised'],
        }}>
        {quadrantMoveUndo === null ? null : (
          <View style={styles.rowGap2}>
            <Text variant="caption" tone="muted" grow>
              {t(
                !quadrantMoveUndo.changedDue
                  ? 'web.quadrant.drop.success'
                  : 'web.quadrant.drop.changedDue',
                { quadrant: quadrantLabels.title(quadrantMoveUndo.target) },
              )}
            </Text>
            <Button label={t('web.quadrant.drop.undo')} tone="ghost" onPress={() => void undoQuadrantMove()} />
          </View>
        )}
        {quadrantMoveError === null ? null : (
          <Text variant="caption" tone="danger">
            {t('web.quadrant.drop.error')}
          </Text>
        )}
        <Button label={t('mobile.tasks.feedback.dismiss')} tone="ghost" onPress={() => {
          setQuadrantMoveUndo(null);
          setQuadrantMoveError(null);
        }} />
        </View>
      )}
      {/*
        顶栏 `⋯`：**这一屏的全部入口，一层看全**。

        🔴 这里不做"点开再弹一个面板"：那会得到两层菜单、两种形态，
        而且排序 / 日期显示藏在第二层——用户点开只看见 3 项，会以为菜单就这么多
        （产品负责人 2026-11-14：「根本就不对，也不全」）。
        多值项在右边给「当前值 ›」，点进去是**同一个浮层**换成第二层。

        分组（学滴答）：`视图 / 日期显示 / 排序` 一组是"怎么看这个列表"，
        `筛选 / 批量选择` 一组是"动这个列表"。组间一条线。
      */}
      <TopBarMenu
        visible={scopeOpen}
        label={t('mobile.tasks.scope.label')}
        onClose={() => setScopeOpen(false)}
        items={([
          { key: 'today', icon: 'group.today', label: t('mobile.common.today') },
          { key: 'scheduled', icon: 'calendar.week', label: t('mobile.tasks.scope.scheduled') },
          { key: 'all', icon: 'group.inbox', label: t('mobile.tasks.scope.all') },
          { key: 'flagged', icon: 'task.flag', label: t('mobile.tasks.scope.flagged') },
        ] as const).map((item) => ({
          id: item.key,
          label: item.label,
          icon: item.icon,
          onPress: () => {
            setScope(item.key);
            setScopeOpen(false);
          },
        }))}
      />
      <TopBarMenu
        visible={moreOpen}
        label={t('mobile.tasks.more.label')}
        footer={t('mobile.tasks.gestureHint')}
        onClose={() => setMoreOpen(false)}
        items={[
          {
            id: 'view',
            label: t('mobile.tasks.more.view'),
            value:
              view === 'list'
                ? t('mobile.tasks.view.list')
                : view === 'quadrant'
                  ? t('mobile.tasks.view.quadrant')
                  : view === 'kanban' ? t('web.shell.nav.kanban') : t('mobile.tasks.view.timeline'),
            children: [
              { key: 'list', label: t('mobile.tasks.view.list'), selected: view === 'list', onSelect: () => applyView('list') },
              { key: 'quadrant', label: t('mobile.tasks.view.quadrant'), selected: view === 'quadrant', onSelect: () => applyView('quadrant') },
              { key: 'kanban', label: t('web.shell.nav.kanban'), selected: view === 'kanban', onSelect: () => applyView('kanban') },
              { key: 'timeline', label: t('mobile.tasks.view.timeline'), selected: view === 'timeline', onSelect: () => applyView('timeline') },
            ],
          },
          {
            id: 'due',
            label: t('mobile.tasks.viewOptions.dueMode'),
            value: dueMode === 'date' ? t('mobile.tasks.mode.date') : t('mobile.tasks.mode.countdown'),
            children: [
              { key: 'date', label: t('mobile.tasks.mode.date'), selected: dueMode === 'date', onSelect: () => setDueMode('date') },
              { key: 'countdown', label: t('mobile.tasks.mode.countdown'), selected: dueMode === 'countdown', onSelect: () => setDueMode('countdown') },
            ],
          },
          {
            id: 'sort',
            label: t('mobile.tasks.more.sort'),
            value: taskSortName(t, taskSort),
            groupEnd: true,
            children: TASK_SORT_OPTIONS.map((option) => ({
              key: option,
              label: taskSortName(t, option),
              selected: option === taskSort,
              onSelect: () => chooseTaskSort(option),
            })),
          },
          {
            id: 'filter',
            label: t('mobile.tasks.more.filter'),
            onPress: () => setSearchBarOpen(true),
          },
          /*
           * 手动同步从顶栏撤下来之后落在这里。它不是导航，也不是某一项任务的
           * 动作，而是"这一屏现在去拉一次" —— 与筛选同层。
           */
          {
            id: 'sync',
            label: t('mobile.common.sync'),
            onPress: () => {
              setMoreOpen(false);
              refresh();
            },
          },
          ...(bulkSelecting || view === 'kanban' || view === 'timeline'
            ? []
            : [
                {
                  id: 'select',
                  label: t('web.shell.bulk.select'),
                  onPress: () => {
                    setBulkSelecting(true);
                    setSelectedTaskIds(new Set());
                    setBulkError(null);
                  },
                },
              ]),
        ]}
      />

      <Modal
        visible={quadrantMoveTask !== undefined}
        transparent
        animationType="slide"
        onRequestClose={() => setQuadrantMoveTaskId(null)}
      >
        <Pressable
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: tokens['material.scrim'],
          }}
          onPress={() => setQuadrantMoveTaskId(null)}
          accessibilityLabel={t('mobile.tasks.composer.close')}
        />
        <View
          style={{
            marginTop: 'auto',
            padding: tokens['space.4'],
            paddingBottom: insets.bottom + tokens['space.4'],
            gap: tokens['space.2'],
            backgroundColor: tokens['color.surface'],
            borderTopLeftRadius: tokens['radius.lg'],
            borderTopRightRadius: tokens['radius.lg'],
          }}
        >
          <Text variant="section-title">
            {quadrantMoveTask === undefined
              ? t('web.quadrant.move')
              : t('web.quadrant.moveTask', { title: quadrantMoveTask.title })}
          </Text>
          {(
            [
              Quadrant.UrgentImportant,
              Quadrant.ImportantNotUrgent,
              Quadrant.UrgentNotImportant,
              Quadrant.Neither,
            ] as const
          ).map((target) => (
            <Button
              key={target}
              label={quadrantLabels.title(target)}
              icon="action.more"
              disabled={quadrantMoveCurrent === target || busyId === quadrantMoveTask?.id}
              onPress={() => void moveQuadrantTaskChosen(target)}
            />
          ))}
          <Button
            label={t('web.shell.bulk.cancel')}
            tone="ghost"
            onPress={() => setQuadrantMoveTaskId(null)}
          />
        </View>
      </Modal>
      <Modal
        visible={bulkMoveOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setBulkMoveOpen(false)}
      >
        <Pressable
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: tokens['material.scrim'],
          }}
          onPress={() => setBulkMoveOpen(false)}
          accessibilityLabel={t('mobile.tasks.composer.close')}
        />
        <View
          style={{
            marginTop: 'auto',
            padding: tokens['space.4'],
            gap: tokens['space.2'],
            backgroundColor: tokens['color.surface'],
            borderTopLeftRadius: tokens['radius.lg'],
            borderTopRightRadius: tokens['radius.lg'],
          }}
        >
          <Text variant="section-title">{t('web.shell.bulk.move')}</Text>
          <Button
            label={t('web.shell.bulk.moveInbox')}
            icon="task.project"
            onPress={() => {
              setBulkMoveOpen(false);
              void runBulk((ids) => actions?.bulkMoveToProject(ids, undefined) ?? Promise.resolve());
            }}
          />
          {projects.map((project) => (
            <Button
              key={project.id}
              label={project.name}
              icon="task.project"
              onPress={() => {
                setBulkMoveOpen(false);
                void runBulk((ids) => actions?.bulkMoveToProject(ids, project.id) ?? Promise.resolve());
              }}
            />
          ))}
          <Button label={t('web.shell.bulk.cancel')} tone="ghost" onPress={() => setBulkMoveOpen(false)} />
        </View>
      </Modal>
      <Composer
        visible={composerOpen}
        onClose={() => setComposerOpen(false)}
        projects={projects.map((project) => ({ id: project.id, name: project.name }))}
        onSubmit={async (plan) => {
          // 🔴 只把**解析出来的字段**交给动作层 —— "写哪些键"是
          // `NewTaskFields` 的事（AGENTS.md §3.5），这里不做第二次换算：
          // `plan.dueDate` 已经是共享层算好的 epoch ms。
          await actions.create(plan.title, {
            ...(plan.dueDate === undefined ? {} : { dueDate: plan.dueDate }),
            // 「时间段」（S7）：起点 + 时长，与 `dueDate` 并列，走同一条 Create op。
            ...(plan.startDate === undefined ? {} : { startDate: plan.startDate }),
            ...(plan.durationMinutes === undefined ? {} : { durationMinutes: plan.durationMinutes }),
            // 重复预设（S6）：由 app-host 的 create() 派生 repeatRule+repeatDtstart。
            ...(plan.repeatPreset === undefined ? {} : { repeatPreset: plan.repeatPreset }),
            // 标签（③）：创建时 payload 带上，走同一条 Create op。
            ...(plan.tagIds === undefined ? {} : { tagIds: [...plan.tagIds] }),
            ...(plan.priority === undefined ? {} : { priority: plan.priority }),
            // 用户选了哪一份就交给哪一份；没选就**不交这个键**（= 收集箱）。
            ...(plan.projectId === undefined ? {} : { projectId: plan.projectId }),
            // 第二行的内容进 `note`（= `Task.note`，任务详情里那个「编辑备注」）。
            // 🔴 字段名是 `note` 单数，写错成 `notes` 会静默失效（`NewTaskFields` 头部记过）。
            ...(plan.description === undefined ? {} : { note: plan.description }),
          });
          refresh();
        }}
      />
    </View>
  );
}

/**
 * `@heyta/ui` —— 四端共用的 UI 组件
 * ==================================
 *
 * 这一层的存在理由只有一条（ADR-0003 §2.1）：**业务与界面逻辑不能在 `apps/<应用>` 里
 * 各写一份。** 每多一个宿主就多一份拷贝，而拷贝之间的漂移不会报错，
 * 只会让"Web 上是对的、Android 上是错的"变成常态。
 *
 * 边界：
 *   - 进得来的：RN 原语写成的展示组件、以及它们依赖的纯逻辑（各目录下的 `model.ts`）。
 *   - 进不来的：任何 `apps/<应用>` 的东西、任何 i18n（会拖进第二份 React）、
 *     任何 DOM 标签、任何裸样式值（`check:design` 会拦）。
 */

export {
  TaskList,
  type FlatTaskListProps,
  type SectionedTaskListProps,
  type TaskListLabels,
  type TaskListProps,
} from './task-list/TaskList.js';
export {
  TaskGroupHead,
  type TaskGroupCollapse,
  type TaskGroupHeadProps,
} from './task-list/TaskGroupHead.js';
export { TaskBadges, type TaskBadgesProps } from './task-list/TaskBadges.js';
/**
 * 看板容器（B274 的收口：看板重建在共享 `TaskRow` 上）。
 *
 * 🔴 它住在共享层而不是 `apps/web` 的一个新 css 族里：列的形状是**看板这个视图的机制**，
 * 不是某个壳的皮肤；写进 web 的 `.ht-kanban*` 会让 `check:row-single-source` 的
 * 前缀族 33 → 34（那是判据口径，不许为一个新视图抬）。`TaskGroupHead` 当年从
 * web CSS 升进共享层用的是同一条理由。
 *
 * ⚠️ 它调 `useHeytaTokens` / `useHeytaText` ⇒ 宿主必须挂在 `HeytaUiProvider` 之内。
 * 它**尚未**登记进 `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`
 * （那一行落在另一条线正在改的同一张表上），缺口由
 * `apps/web/tests/kanban-row-parity.spec.tsx` 的行为判据兜着 —— 见组件文件头。
 */
export {
  TaskBoard,
  TaskBoardColumnDropLayer,
  type TaskBoardColumn,
  type TaskBoardLabels,
  type TaskBoardProps,
} from './task-list/TaskBoard.js';
export {
  flattenSections,
  sortTasksForDisplay,
  toTaskRow,
  toTaskRows,
  type SectionRow,
  /**
   * ⚠️ `type TaskRow` 的**转出点搬到了文件末尾**（`./task-list/TaskRow.js`）。
   *
   * 🔴 这不是风格调整，是 TypeScript 逼出来的：`TaskRow` 现在既是
   * **行模型类型**（本模块）又是**行组件值**（`TaskRow.tsx`）。桶文件若把
   * 同一个名字从两个模块各转出一次，`tsc` 直接报
   * `TS2300: Duplicate identifier 'TaskRow'`（实测）。函数声明与接口声明
   * 可以合并，所以现在由 `TaskRow.tsx` 用一个**同名 interface + 同名 function**
   * 同时承担两种含义，`index.ts` 只在末尾转出那一个符号。
   * 消费者写法（`type TaskRow` / `type TaskRow as SharedTaskRow`）一字未变。
   */
  type TaskSection,
  type ToTaskRowOptions,
} from './task-list/model.js';
export { HeytaIcon, type HeytaIconData, type HeytaIconProps } from './icon/Icon.js';
export {
  TrashBoard,
  type TrashBoardLabels,
  type TrashBoardProps,
} from './trash/TrashBoard.js';
/**
 * 回收站的**行模型**不在本包转出（`TRASH_KINDS` / `TrashItem` / `toTrashItems` /
 * `liveTaskCountOfProject`）—— 所有者是 `@heyta/domain#trash-rows`。
 * 理由：`apps/node-host` 的 CLI 与验收脚本要用同一份"回收站里有什么"，
 * 而它们不能依赖本包（RN 会被拖进 node 进程）。放在 ui 里就会出现第三个宿主
 * 自己抄一遍，而它抄的那一份只包含任务。
 */
export {
  SearchPanel,
  type SearchPanelLabels,
  type SearchPanelProps,
} from './search/SearchPanel.js';
/**
 * 玻璃材质表面（ADR-0042）：档位（chrome/panel/sheet）× 端能力协商的
 * **唯一合法居所** —— 业务组件不得散写 `Platform.OS` 材质分叉。
 * web 的另一半（blur + saturate + rim）在宿主 CSS 的 `.ht-material`。
 */
export {
  materialSurface,
  type MaterialSurfaceStyle,
  type MaterialTier,
  type MaterialTokens,
} from './material/material-surface.js';
/**
 * 搜索面板的**判据层**（宿主算键盘光标要用同一套，不许在 `apps/*` 重写一遍）：
 * 跳转项怎么过滤、结果怎么摊平成有序数组、光标怎么走。
 */
export {
  buildResultEntries,
  CURSOR_IN_INPUT,
  filterQuickActions,
  MAX_QUICK_ACTIONS,
  moveCursor,
  type QuickAction,
  type QuickActionGroup,
  type SearchResultEntry,
  type SearchResultKind,
  type SearchGroups,
} from './search/model.js';
export { CalendarBoard, type CalendarBoardProps } from './calendar/CalendarBoard.js';
export { CalendarDayBoard, type CalendarDayBoardProps } from './calendar/CalendarDayBoard.js';
export { CalendarYearBoard, type CalendarYearBoardProps } from './calendar/CalendarYearBoard.js';
export { CalendarToolbar, type CalendarToolbarProps } from './calendar/CalendarToolbar.js';
export {
  CalendarViewTabs,
  type CalendarViewTabsLabels,
  type CalendarViewTabsProps,
} from './calendar/CalendarViewTabs.js';
export {
  calendarDayTone,
  calendarDayMarkerView,
  calendarCellBars,
  calendarTaskSpan,
  groupTasksByCalendarDate,
  calendarDayBuckets,
  calendarHourMark,
  calendarCursorFor,
  calendarSelectedForCursor,
  calendarYearColumns,
  calendarMonthDrill,
  multiDayGrid,
  multiWeekGrid,
  stepCalendarCursor,
  groupTasksByDueDate,
  MAX_CALENDAR_BARS,
  MAX_WEEK_CALENDAR_BARS,
  HOURS_IN_DAY,
  CALENDAR_VIEW_LABEL_KEYS,
  CALENDAR_VIEW_LABEL_KEYS_MOBILE,
  CALENDAR_VIEW_ORDER,
  type CalendarBoardLabels,
  type CalendarCellBar,
  type CalendarTaskSpan,
  type CalendarViewKind,
  type CalendarViewLabelKey,
  type CalendarViewLabelKeyMobile,
  type CalendarDayBuckets,
  type CalendarDayTone,
  type CalendarDayMarker,
  type CalendarToolbarLabels,
} from './calendar/model.js';
export {
  formatDayTitleText,
  formatWeekRangeText,
  weekdayMessageKey,
  monthMessageKey,
  formatMonthShortText,
  formatYearTitleText,
  formatMonthTitleText,
  WEEKDAY_MESSAGE_KEYS,
  type CalendarDateKey,
  type CalendarTranslate,
} from './calendar/date-text.js';
export {
  WEEK_STRIP_ANCHOR,
  WEEK_STRIP_HALF_SPAN_WEEKS,
  WEEK_STRIP_FIRST_INDEX,
  WEEK_STRIP_LAST_INDEX,
  WEEK_STRIP_COUNT,
  weekIndexFor,
  weekStartForIndex,
  clampWeekStripIndex,
  weekStripListPosition,
  weekIndexAtOffset,
} from './calendar/week-strip-model.js';
/**
 * 空态：**唯一权威定义**。
 *
 * `scripts/check-empty-state.mjs` 的断言 C 把 `empty-state/EmptyState.tsx`
 * 登记为全仓唯一的权威定义处，并钉住"它必须从这里导出" —— 一个导出不出去
 * 的权威定义等于不存在。两端现有的两个 `EmptyState` 是**待收编的债**，
 * 收编后应变成对本项的薄转发。
 */
export {
  EmptyState,
  type EmptyStateDetailTone,
  type EmptyStateProps,
  type EmptyStateSlots,
} from './empty-state/EmptyState.js';
export { PaperScene } from './empty-state/PaperScene.js';
export {
  StateIllustration,
  type StateIllustrationLocale,
  type StateIllustrationMotion,
  type StateIllustrationProps,
  type StateIllustrationVariant,
} from './empty-state/StateIllustration.js';
export {
  nonBlank,
  toEmptyStateViewModel,
  type EmptyStateViewModel,
} from './empty-state/model.js';
export {
  FocusPanel,
  type FocusPanelLabels,
  type FocusPanelProps,
} from './focus/FocusPanel.js';
export { FocusRing, type FocusRingProps } from './focus/FocusRing.js';
export {
  FOCUS_KIND_ORDER,
  focusDisplayText,
  focusRoundLengthMs,
  focusLogFailureMessageKey,
  focusPrimaryAction,
  focusTone,
  toFocusViewModel,
  type FocusLogFailureMessageKey,
  type FocusPrimaryAction,
  type FocusTone,
  type FocusViewModel,
} from './focus/model.js';

export {
  CategoryReportView,
  type CategoryReportLabels,
  type CategoryReportViewProps,
} from './categories/CategoryReport.js';
export {
  categoryBarSegments,
  categoryHeatToken,
  categorySlotToken,
  hasUnsetCategorySlot,
  isEmptyCategoryReport,
  type CategoryBarSegment,
  type CategoryColorToken,
  type CategoryHeatLevel,
} from './categories/model.js';

export {
  HeytaUiProvider,
  resolveHeytaUiTheme,
  PRESET_NAMES,
  useHeytaText,
  useHeytaTokens,
  useHeytaUiTheme,
  useHeytaUiLocale,
  type HeytaUiNativeAccessors,
  type HeytaUiProviderProps,
  type HeytaUiTheme,
} from './theme.js';

/**
 * 同步 / 冲突（M3 第四刀）。
 *
 * 与上面几块同一个形状：**共享视图 + 判断收在 `model.ts`**。
 * ✅ **已登记进 `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`**
 * （2026-10-05 核实）。宿主把它们放在 `<HeytaUiProvider>` 之外
 * **会红**，而且报错会指名文件与行号。
 *
 * ⚠️ **这一段曾经写着"尚未登记"，而那句后来变成了假话。** 它当时是实测为真的
 * （补登记尚未做），但补上之后**没有人回来改注释** —— 于是文件里留下了一条
 * 与事实相反的指令（"请补登记：X"）。本仓反复吃这个形状：**注释不是判据，
 * 且状态一变它就变成错误信息**。所以下面这些"已登记"的句子同样有保质期 ——
 * 唯一值得信的是 `PROVIDER_DEPENDENT` 本身。
 */
export {
  ConflictResolutionView,
  type ConflictResolutionLabels,
  type ConflictResolutionViewProps,
  type ConflictSideRenderInfo,
} from './sync/ConflictResolutionView.js';
export { SharePanel, type SharePanelLabels, type SharePanelProps, type SharePanelCallbacks } from './sync/SharePanel.js';
export {
  ShareConsentModal,
  type ShareConsentModalLabels,
  type ShareConsentModalProps,
} from './sync/ShareConsentModal.js';
export {
  shouldShowConsent,
  applyShareConsent,
  SHARE_CONSENT_SCOPE_KEYS,
  type ShareConsentStore,
  type ShareConsentDecision,
  type ShareConsentResult,
} from './sync/share-consent-model.js';
export { SHARE_MEMBER_ROLES, type ShareRole } from './sync/share-model.js';
export {
  NotificationPrefsPanel,
  type NotificationPrefsLabels,
  type NotificationPrefsPanelProps,
} from './sync/NotificationPrefsPanel.js';
export {
  DEFAULT_NOTIFICATION_PREFS,
  selectNotifiedActivities,
  selectShareActivitiesToNotify,
  hasShareConsent,
  shareActivityNotificationBody,
  type ShareActivityBodyCopy,
  type ShareActivityKind,
  type ShareNotificationPrefs,
} from './sync/notification-model.js';
export { buildShareJoinLink, parseShareJoinLink } from './sync/share-link.js';
export { CommentThread, type CommentThreadLabels, type CommentThreadProps } from './sync/CommentThread.js';
export { SyncStatusBar, type SyncStatusBarLabels, type SyncStatusBarProps } from './sync/SyncStatusBar.js';
export {
  NO_CONFLICT_FRESHNESS,
  conflictBlockedReason,
  conflictCanChoose,
  conflictChoiceForSide,
  conflictLookupCode,
  conflictSummaryStyle,
  preferredConflictSide,
  syncFailureMessageKey,
  syncFailureAction,
  type SyncFailureAction,
  syncStatusAffordances,
  syncStatusBusy,
  syncStatusColorToken,
  syncStatusGlyph,
  syncStatusSeverity,
  type ConflictBlockedReason,
  type ConflictChoice,
  type ConflictFreshness,
  type ConflictLike,
  type ConflictPayloadSummaryLike,
  type ConflictSideKind,
  type ConflictSideLike,
  type ConflictSummaryStyle,
  type SyncColorToken,
  type SyncFailureMessageKey,
  type SyncGlyph,
  type SyncSeverity,
  type SyncStatusAffordances,
  type SyncStatusKind,
  type SyncStatusLike,
} from './sync/model.js';

/**
 * ── M3 第四刀（sync）收尾：实体名 / 冲突原因 → 共享词条 key ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面那份 sync 导出清单没有被改动。
 *
 * 这一段与上面同属"判断收在 model.ts"：两端从同一张表取词条 key，
 * 不再各自维护一份 `ENTITY_LABEL_KEYS` / `REASON_KEYS`。
 */
export {
  CONFLICT_REASON_FALLBACK_KEY,
  CONFLICT_REASON_KEYS,
  ENTITY_LABEL_KEYS,
  conflictReasonKey,
  conflictReasonLabelOf,
  entityLabelKey,
  entityLabelOf,
  type ConflictReasonKey,
  type ConflictReasonText,
  type EntityLabelKey,
  type EntityLabelText,
} from './sync/model.js';

/**
 * ── M3 `ai` 第一刀：出境披露的**唯一实现** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面的导出清单没有被改动。
 *
 * `AiDisclosure` 透过 `useHeytaTokens` / `useHeytaText` 取 token，
 * 所以宿主必须把它挂在 `<HeytaUiProvider>` 之内。
 *
 * ✅ **已登记进 `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`**
 * （2026-10-05 核实）。宿主把它们放在 `<HeytaUiProvider>` 之外
 * **会红**，而且报错会指名文件与行号。
 *
 * ⚠️ **这一段曾经写着"尚未登记"，而那句后来变成了假话。** 它当时是实测为真的
 * （补登记尚未做），但补上之后**没有人回来改注释** —— 于是文件里留下了一条
 * 与事实相反的指令（"请补登记：X"）。本仓反复吃这个形状：**注释不是判据，
 * 且状态一变它就变成错误信息**。所以下面这些"已登记"的句子同样有保质期 ——
 * 唯一值得信的是 `PROVIDER_DEPENDENT` 本身。
 */
export {
  AiPanelHead,
  type AiPanelHeadProps,
} from './ai/AiPanelHead.js';
export {
  AiPanel,
  type AiPanelProps,
  type AiPanelRole,
} from './ai/AiPanel.js';
export {
  AiDisclosure,
  AI_DISCLOSURE_FIELD_GROUPS,
  type AiDisclosureInput as AiDisclosureRouteInput,
  type AiDisclosureLabels,
  type AiDisclosureProps,
  type AiDisclosureTarget,
} from './ai/AiDisclosure.js';
export {
  AI_DISCLOSURE_DIMENSIONS,
  aiDisclosureTestIds,
  disclosureParityGaps,
  requiredDisclosureDimensions,
  toAiDisclosureViewModel,
  type AiDisclosureDimension,
  type AiDisclosureInput,
  type AiDisclosureTestIds,
  type AiDisclosureViewModel,
} from './ai/model.js';

/**
 * ── M3 第五刀（settings）：**"设置里的一行长什么样"只有这一个实现** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面所有导出清单都没有被改动。
 *
 * `SettingsSection` / `SettingsRow` 都透过 `useHeytaTokens` / `useHeytaText`
 * 取 token，所以用了它们的宿主必须挂在 `<HeytaUiProvider>` 之内。
 *
 * ✅ **已登记进 `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`**
 * （2026-10-05 核实）。
 * ⚠️ 但"放在 Provider 之外**会红**"这句**有边界**：那把尺按**文件**近似（它自己
 * 写着"不覆盖①"）。2026-11-04 在 `SessionsPanel.tsx` 现量：拆掉包 `<SettingsSection>`
 * 的那层 Provider 后 `node scripts/check-ui-provider.mjs` 仍 rc=0（同文件另有一处
 * Provider 子树盖住了它），红的是 `tests/account-security.spec.tsx`（8 条）。
 * ⇒ 宿主**自带那一层不能省**，这一处守住它的是测试，不是这把尺。
 *
 * ⚠️ **这一段曾经写着"尚未登记"，而那句后来变成了假话。** 它当时是实测为真的
 * （补登记尚未做），但补上之后**没有人回来改注释** —— 于是文件里留下了一条
 * 与事实相反的指令（"请补登记：X"）。本仓反复吃这个形状：**注释不是判据，
 * 且状态一变它就变成错误信息**。所以下面这些"已登记"的句子同样有保质期 ——
 * 唯一值得信的是 `PROVIDER_DEPENDENT` 本身。
 */
export {
  SettingsInfoTip,
  SettingsRow,
  SettingsSection,
  type SettingsRowProps,
  type SettingsSectionProps,
} from './settings/Settings.js';
export {
  isSettingActionable,
  resolvePendingUploadPresentation,
  resolveSettingAvailability,
  settingsRowKey,
  shouldRenderSettingsRow,
  type PendingUploadPresentation,
  type SettingAvailability,
  type SettingsActionRow,
  type SettingsTrailingRow,
  type SettingsHeadingRow,
  type SettingsNoteRow,
  type SettingsRowModel,
  type SettingsRowTone,
  type SettingsToggleRow,
  type SettingsValueRow,
} from './settings/model.js';

/**
 * ── M3 第六刀（quadrant）：**"四象限卡里的行 = 列表里的行"** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面所有导出清单都没有被改动。
 *
 * `QuadrantBoard` 透过 `useHeytaTokens` / `useHeytaText` 取 token，
 * 所以用了它的宿主必须挂在 `<HeytaUiProvider>` 之内。
 * 它的每一格**直接渲染共享的 `TaskList`** —— 于是卡里的行与列表里的行
 * 是同一条代码路径（判据见 `apps/web/tests/quadrant-row-parity.spec.tsx`）。
 *
 * ✅ **已登记进 `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`**
 * （2026-10-05 核实）。宿主把它们放在 `<HeytaUiProvider>` 之外
 * **会红**，而且报错会指名文件与行号。
 *
 * ⚠️ **这一段曾经写着"尚未登记"，而那句后来变成了假话。** 它当时是实测为真的
 * （补登记尚未做），但补上之后**没有人回来改注释** —— 于是文件里留下了一条
 * 与事实相反的指令（"请补登记：X"）。本仓反复吃这个形状：**注释不是判据，
 * 且状态一变它就变成错误信息**。所以下面这些"已登记"的句子同样有保质期 ——
 * 唯一值得信的是 `PROVIDER_DEPENDENT` 本身。
 * （web 宿主 `features/quadrant/QuadrantBoard.tsx` 自带一层 Provider，
 * 因为它挂在 `App.tsx` 里 `tasks` 那棵树的**兄弟节点**上 —— 见那里的文件头。）
 */
export {
  QuadrantBoard,
  type QuadrantBoardLabels,
  type QuadrantBoardProps,
} from './quadrant/QuadrantBoard.js';
export {
  QUADRANT_ORDER,
  quadrantSlot,
  quadrantSlotToken,
  toQuadrantCards,
  type QuadrantBucket,
  type QuadrantCardModel,
  type QuadrantColorToken,
} from './quadrant/model.js';

/*
 * ── 产品层级：形态档（form factor）─────────────────────────────
 *
 * 一套判断，四个端共用：各端只报**可用宽度**，档位与列数由规则推导。
 * 由头与实测见 `./layout/form-factor.js` 的文件头注释。
 */
export {
  canPairColumns,
  COLUMN_BASE_WIDTH,
  formFactorOf,
  maxColumnsOf,
  TWO_COLUMN_MIN_WIDTH,
  type FormFactor,
} from './layout/form-factor.js';

/**
 * ── 产品层级：内容的可读宽度 + 按钮宽度策略（一套规则，三端共用）──
 * 由头（含 Apple HIG 出处）见 `./layout/content-measure.js`。
 */
export {
  buttonStretchesByDefault,
  contentMeasureMaxFor,
  CONTENT_MEASURE_MAX,
  type ScreenChrome,
} from './layout/content-measure.js';

/**
 * ── 产品组件：顶部栏（槽位 leading / title / tabs / actions / overflow）──
 * 摆放契约只此一份；安全区与底色留在宿主外壳（见 `apps/mobile` 的 AppBar）。
 */
export { TopBar, type TopBarProps } from './layout/TopBar.js';

/**
 * ── M3 §4.2 补缺：**`TaskRow` 的 `density` 档位**（本轮新增） ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面所有导出清单都没有被改动 —— 只有一处例外，且已在原处注明：
 * `./task-list/model.js` 的 `type TaskRow` 转出点搬到了本块，
 * 因为同名"类型 + 组件值"不能在桶文件里分两行转出（`TS2300`，实测）。
 *
 * 契约出处：`docs/research/dida-view-unification.md` §4.2 ——
 * 列表 = 宽松 / 象限卡 = `compact` / 日历格 = `minimal`，**不是三份 JSX**。
 *
 * 一句话总结这次的形状：**`TaskRow` 是行骨架的唯一实现，
 * `DENSITY_SPEC` 是"三档差在哪"的唯一登记处** ——
 * 所以"多档密度"不会漂成"多份 if 分支"（`tests/task-row-density.spec.ts`
 * 用源码级断言钉住组件里没有 `density ===` 这种散落判断）。
 *
 * `TaskRow` 透过 `useHeytaTokens` / `useHeytaText` 取 token，所以用了它的
 * 宿主必须挂在 `<HeytaUiProvider>` 之内。
 *
 * ✅ **已登记进 `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`**
 * （2026-10-05 核实）。宿主把它们放在 `<HeytaUiProvider>` 之外
 * **会红**，而且报错会指名文件与行号。
 *
 * ⚠️ **这一段曾经写着"尚未登记"，而那句后来变成了假话。** 它当时是实测为真的
 * （补登记尚未做），但补上之后**没有人回来改注释** —— 于是文件里留下了一条
 * 与事实相反的指令（"请补登记：X"）。本仓反复吃这个形状：**注释不是判据，
 * 且状态一变它就变成错误信息**。所以下面这些"已登记"的句子同样有保质期 ——
 * 唯一值得信的是 `PROVIDER_DEPENDENT` 本身。
 */
export {
  TaskRow,
  type TaskRowLabels,
  type TaskRowProps,
} from './task-list/TaskRow.js';
export {
  DEFAULT_TASK_ROW_DENSITY,
  DENSITY_SPEC,
  TASK_ROW_DENSITIES,
  resolveTaskRowDensity,
  type TaskRowDensity,
  type TaskRowDensitySpec,
} from './task-list/density.js';


/**
 * ── M3 第七刀（habits）：**"一个习惯一张卡 + 近 90 天热力图"只有这一个实现** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面所有导出清单都没有被改动。
 *
 * `HabitBoard` 透过 `useHeytaTokens` / `useHeytaText` 取 token，所以用了它的
 * 宿主必须挂在 `<HeytaUiProvider>` 之内。
 *
 * ✅ **`HabitBoard` 已登记进 `scripts/check-ui-provider.mjs` 的
 * `PROVIDER_DEPENDENT`**（由父 agent 在本刀收尾时补上 —— 该脚本不在本刀白名单）。
 * 这是同一个缺口第五次出现（sync → AI → settings → quadrant → habits），
 * 每次都靠父 agent 事后复核才补上。门禁已实测会红：
 * 在 `/tmp` 副本里拆掉 `features/habits/HabitsView.tsx` 的 Provider →
 * `🔴 apps/web/src/features/habits/HabitsView.tsx:221 —— 组件 <HabitBoard>`。
 *
 * 还有一条**刻意**的接口形状要记在这：连续与韧性的**配对**不由本组件算，
 * 而是宿主经 `growth: HabitGrowthFn` 注入 `@heyta/app-host#habitGrowth` ——
 * 那里是"两个数字必须用同一份日志、同一个 today"的唯一实现，
 * 而 `packages/ui` 不能 import `@heyta/app-host`（那是宿主接线层）。
 */
export {
  HabitBoard,
  type HabitBoardLabels,
  type HabitBoardProps,
  type HabitHeatmapLabels,
} from './habits/HabitBoard.js';
export {
  HABIT_HEATMAP_DAYS,
  HEATMAP_MONTH_KEYS,
  HEATMAP_WEEK_START,
  frozenDays,
  habitHeatLevel,
  habitHeatmap,
  heatmapLevelToken,
  heatmapTotal,
  monthOfDate,
  shouldOfferFreshStart,
  shouldOfferRepair,
  toHabitProgressRows,
  toHeatmapWeeks,
  type HabitGrowthFn,
  type HabitHeatLevel,
  type HabitHeatToken,
  type HeatmapMonthKey,
  type HabitProgressRow,
  type HeatmapDay,
  type HeatmapWeek,
  type HeatmapWeekStart,
} from './habits/model.js';

/**
 * ── M3 第八刀（capture）：**"输入一句话 → 看见读懂了什么 → 逐条确认"只有这一个实现** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面所有导出清单都没有被改动。
 *
 * `CaptureComposer` 透过 `useHeytaTokens` / `useHeytaText` 取 token，所以用了
 * 它的宿主必须挂在 `<HeytaUiProvider>` 之内。它已经登记进
 * `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`（本刀同时做的 ——
 * 那个缺口此前连续出现过五次，第六次不该再由父 agent 事后补）。
 *
 * 判断全在 `./capture/model.ts`（node 单测跑穿）：芯片三态、忽略清单的增删、
 * 标题空不空、本地日期 → epoch。组件里因此没有分支。
 *
 * 🔴 **解析本身一条都没重写** —— 它仍然是 `@heyta/domain#parseCapture`。
 * 这里新增的只有"展示 / 交互 / 换算"。
 *
 * ⚠️ 这里**没有** AI：捕获框只做确定性解析，AI 的"一句话解析"在右侧助手
 * （`AssistantPanel`）。原来为此留的 `renderAssistant` 插槽已删除，
 * 理由写在 `capture/CaptureComposer.tsx` 与 `capture/model.ts` 文件头。
 */
export {
  CaptureComposer,
  CaptureProjectPickerRow,
  type CaptureComposerLabels,
  type CaptureComposerProps,
} from './capture/CaptureComposer.js';
export {
  captureCanSubmit,
  captureChipAction,
  captureChipKey,
  captureChipRemainingDays,
  capturePriorityLabelKey,
  captureDuePanelTitle,
  captureSelectedProject,
  parseCaptureDraft,
  shouldResetCaptureIgnore,
  toAiCaptureSubmitPlan,
  toCaptureChips,
  toCaptureSubmitPlan,
  toggleCaptureIgnore,
  withCaptureProject,
  type CaptureAiFields,
  type CaptureChip,
  type CaptureChipAction,
  type CaptureProjectOption,
  type CaptureProjectPicker,
  type CapturePriorityLabelKey,
  type CaptureSubmitPlan,
} from './capture/model.js';

/**
 * ── M3 第九刀（projects）：**"一个清单/标签行长什么样"只有这一个实现** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面所有导出清单都没有被改动。
 *
 * `OrganizerList` 透过 `useHeytaTokens` / `useHeytaText` 取 token，所以用了
 * 它的宿主必须挂在 `<HeytaUiProvider>` 之内。它已经登记进
 * `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`（**本刀同时做的** ——
 * 那个缺口此前连续出现过六次：sync → AI → settings → quadrant → habits → capture，
 * 第七次不该再由父 agent 事后补）。
 *
 * 判断全在 `./projects/model.ts`（node 单测跑穿）：未归档过滤、顶层 / 一层子级、
 * 未完成未删除任务的计数口径、稳定 key。组件里因此没有分支。
 *
 * 🔴 **行骨架一条都没重写**：迁移前两端各有一份（web 是 `<button class=
 * "ht-nav__item">` + `countIn`，mobile 是 kit `Text` 平表），现在只有这一份。
 * 移动端因此第一次真的按层级渲染清单（此前是平表）。
 *
 * ⚠️ 计数位只在 `> 0` 时渲染 —— 与 `App.tsx` 的 `NavButton` 同一条规则；
 * web 侧栏空清单上原本常驻的 `0` 随之消失（可见的行为变化，已在汇报里登记）。
 */
export {
  OrganizerList,
  type OrganizerListLabels,
  type OrganizerListProps,
  type OrganizerRowContext,
} from './projects/OrganizerList.js';
/**
 * 清单「移入文件夹」的行内选择器（经 `OrganizerList` 已有的 `renderItemExtra`
 * 插槽接入 ⇒ 共享行骨架一行没改）。
 *
 * 🔴 候选集**由宿主按领域层 `validateProjectParentChange` 筛过再传进来** ——
 * 组件自己不算"能不能移"，否则两端各有一套裁决标准（AGENTS §3.5）。
 */
export {
  FolderPicker,
  folderRejectionMessageKey,
  type FolderPickerLabels,
  type FolderPickerProps,
  type FolderRejectionMessageKey,
} from './projects/FolderPicker.js';
export {
  aliveProjects,
  archivedProjects,
  childProjects,
  childTags,
  openTagCounts,
  openTaskCount,
  openTaskCounts,
  organizerRowKey,
  toOrganizerNodes,
  toOrganizerTree,
  toTagItems,
  toTagTree,
  topLevelProjects,
  topLevelTags,
  type OrganizerItem,
  type OrganizerNode,
} from './projects/model.js';

/**
 * ── M3 第十刀（reminders / notes）：**"一条提醒、一张便签长什么样"各只有一个实现** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面所有导出清单都没有被改动。
 *
 * 为什么这两个功能必须进共享层，而不是各端各画一份：
 *
 *   · **提醒的"什么时候算到期"是一个定义**（`@heyta/domain#reminderPhase` /
 *     `#reminderEffectiveAt`）。两端各写一次 `snoozedUntil ?? triggerAt`，
 *     就会有一端漏掉 snooze，症状是"用户按了稍后提醒，到点又弹一次"，
 *     而且只在跨端时出现。`ReminderList` + `./reminders/model.ts` 把
 *     "状态 / 有效时刻 / 能不能 snooze / dismiss"收成一处。
 *   · **便签的顺序是一个定义**（`#sortNotesForDisplay`：钉选 → `updatedAt`
 *     降序 → id 字典序）。两端各 `sort()` 一次的结果是同一条便签在两端
 *     位置不同，用户会以为"同步把顺序搞乱了"。
 *
 * 为什么**文案要注入**：`packages/ui` 不能 import `@heyta/i18n` ——
 * 那个包自己带过一份 React，四端会同时中招（`check:mobile-bundle` 盯着）。
 * 所以 `ReminderListLabels` / `NotesBoardLabels` 的每一项（含依赖行内容的
 * 无障碍名 `a11yRemove(when)`）都由宿主注入；提醒的时间格式
 * （`formatWhen`）同理，因为"相对还是绝对、多久算今天"是本地化口径。
 *
 * 两者都透过 `useHeytaTokens` / `useHeytaText` 取 token，所以用了它们的宿主
 * 必须挂在 `<HeytaUiProvider>` 之内。
 *
 * ✅ **已登记进 `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`**
 * （2026-10-05 核实）。宿主把它们放在 `<HeytaUiProvider>` 之外
 * **会红**，而且报错会指名文件与行号。
 *
 * ⚠️ **这一段曾经写着"尚未登记"，而那句后来变成了假话。** 它当时是实测为真的
 * （补登记尚未做），但补上之后**没有人回来改注释** —— 于是文件里留下了一条
 * 与事实相反的指令（"请补登记：X"）。本仓反复吃这个形状：**注释不是判据，
 * 且状态一变它就变成错误信息**。所以下面这些"已登记"的句子同样有保质期 ——
 * 唯一值得信的是 `PROVIDER_DEPENDENT` 本身。
 */
export {
  ReminderList,
  type ReminderListLabels,
  type ReminderListProps,
} from './reminders/ReminderList.js';
export {
  canDismissReminder,
  canSnoozeReminder,
  offsetPresets,
  reminderPhaseToken,
  toReminderRows,
  type ReminderBadgeToken,
  type ReminderRow,
} from './reminders/model.js';

export {
  NotesBoard,
  type NotesBoardLabels,
  type NotesBoardProps,
} from './notes/NotesBoard.js';
export {
  toNoteRows,
  type NoteRow,
} from './notes/model.js';

/**
 * ── M3 第十一刀（motivation）：**"成长这一屏长什么样"只有这一个实现** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面所有导出清单都没有被改动。
 *
 * 这一刀是**两端收敛**，不是"迁完移动端白拿"：迁移前 web 有
 * `apps/web/src/features/motivation/`（1,032 行 / 7 文件），mobile 有
 * `apps/mobile/src/screens/GrowthScreen.tsx`（578 行）—— 两份各自实现，
 * 而且**各有对方没有的能力**（web 有年度热力图 + 分享，mobile 有 L2 连续性）。
 * 共享层是那个并集，逐条差异写在 `motivation/GrowthBoard.tsx` 的文件头。
 *
 * 🔴 **一个业务数字都不在这里重算。** 今天该做几件 / 连续怎么数 / 里程碑阈值 /
 * 身份判据 / 周窗口全在 `@heyta/domain`；摊平 + 滤墓碑 + 注入 `now` 全在
 * `@heyta/app-host#motivation`（那里写着"怎么算今日只能有一份实现"）。
 * `packages/ui` 不能 import `@heyta/app-host`（宿主接线层），所以投影结果
 * **由宿主注入**，连续性走 `growth: HabitGrowthFn` —— 与 `HabitBoard` 同一个手法。
 *
 * ✅ **已登记进 `scripts/check-ui-provider.mjs` 的 `PROVIDER_DEPENDENT`**
 * （2026-10-05 核实）。宿主把它们放在 `<HeytaUiProvider>` 之外
 * **会红**，而且报错会指名文件与行号。
 *
 * ⚠️ **这一段曾经写着"尚未登记"，而那句后来变成了假话。** 它当时是实测为真的
 * （补登记尚未做），但补上之后**没有人回来改注释** —— 于是文件里留下了一条
 * 与事实相反的指令（"请补登记：X"）。本仓反复吃这个形状：**注释不是判据，
 * 且状态一变它就变成错误信息**。所以下面这些"已登记"的句子同样有保质期 ——
 * 唯一值得信的是 `PROVIDER_DEPENDENT` 本身。
 * 它们全部透过 `useHeytaTokens` / `useHeytaText` 取 token，所以用了它们的宿主
 * 必须挂在 `<HeytaUiProvider>` 之内。补登记之前门禁不覆盖它们：宿主拆掉
 * Provider **也不会红**，而运行时会抛
 * 「useHeytaUiTheme 必须在 <HeytaUiProvider> 内使用。」
 * 这是同一个缺口第**八**次出现（sync → AI → settings → quadrant → habits →
 * capture → projects → reminders/notes），父 agent 每次都要事后复核才补上。
 */
export {
  ActivityHeatmap,
  type ActivityHeatmapLabels,
  type ActivityHeatmapProps,
} from './motivation/ActivityHeatmap.js';
export {
  GrowthBoard,
  type GrowthBoardLabels,
  type GrowthBoardProps,
  type MotivationSectionId,
} from './motivation/GrowthBoard.js';
export {
  HabitStreakList,
  type HabitStreakLabels,
  type HabitStreakListProps,
} from './motivation/HabitStreakList.js';
export {
  IdentityTagList,
  type IdentityTagListLabels,
  type IdentityTagListProps,
} from './motivation/IdentityTagList.js';
export {
  MilestoneMap,
  type MilestoneMapLabels,
  type MilestoneMapProps,
} from './motivation/MilestoneMap.js';
export {
  MotivationProgressBar,
  type MotivationProgressBarProps,
  type MotivationProgressToken,
  type MotivationProgressTone,
} from './motivation/ProgressBar.js';
export {
  ShareSummarySection,
  type ShareSummaryLabels,
  type ShareSummarySectionProps,
} from './motivation/ShareSummarySection.js';
export {
  TodayProgressCard,
  type TodayProgressLabels,
  type TodayProgressCardProps,
} from './motivation/TodayProgressCard.js';
export {
  WeeklyReviewCard,
  type WeeklyReviewLabels,
  type WeeklyReviewCardProps,
} from './motivation/WeeklyReviewCard.js';
export {
  NEAR_MISS_LIMIT,
  SHARE_RESET_MS,
  WEEK_STAT_IDS,
  activityLevel,
  growthHint,
  activityHeatmapTotal,
  isUnplannedOnly,
  milestoneGroups,
  nearMissTags,
  progressPercent,
  progressRatio,
  ratioText,
  reachedTagIds,
  shouldShowTodayBreakdown,
  shouldShowTodayFocus,
  toActivityHeatmapDays,
  toHabitStreakRows,
  weekHeadlineCount,
  weekStatRows,
  type ActivityDayCount,
  type ActivityHeatLevel,
  type ActivityHeatmapDay,
  type GrowthHint,
  type HabitStreakRow,
  type HeadlineKind,
  type MilestoneGroup,
  type MilestoneTier,
  type ShareState,
  type TagNearMiss,
  type WeekStatId,
  type WeekStatRow,
} from './motivation/model.js';

export { TimelineBoard, type TimelineBoardProps } from './timeline/TimelineBoard.js';
export {
  ChecklistPlanPreview,
  type ChecklistPlanLabels,
  type ChecklistPlanPreviewProps,
} from './timeline/ChecklistPlanPreview.js';
export { GanttChart, type GanttChartProps } from './timeline/GanttChart.js';
export {
  BOARD_HEADER_PERCENT,
  TRACK_FRACTION,
  axisTicksForWindow,
  msAtRegionX,
  moveStartMs,
  resizeMinutes,
  boardWindow,
  dueText,
  isAllDayMs,
  isOverdue,
  markerMs,
  percentAt,
  sortRowsForBoard,
  tickText,
  todayPercent,
  type BoardTick,
  type BoardWindow,
  type TimelineScheduleChange,
  type TickGranularity,
  type TimelineBoardLabels,
} from './timeline/board-model.js';
export {
  MAX_AXIS_MARKS,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  MULTI_DAY_THRESHOLD_MINUTES,
  axisTicks,
  chartSpan,
  dayBands,
  formatClock,
  formatDuration,
  formatRange,
  formatRelativeRange,
  indexByTitle,
  normalizeClock,
  safeLocalDate,
  todayWindow,
  type GanttLabels,
} from './timeline/model.js';

/**
 * ── W8：认证的**失败原因 → 词条 key** 收在这里一份 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 收编理由与形状见 `auth/model.ts` 的文件头：这条路此前在
 * `apps/web/src/features/auth/AuthPanel.tsx` 与
 * `apps/mobile/src/auth/failure-key.ts` **各写了一份**，
 * 与仓库此前对"同步失败"做过的收编是**同一个模式**
 * （那份用 `common.sync.error.*`，这份用 `common.auth.error.*`）。
 */
export {
  AUTH_TERMS_REQUIRED_KEY,
  STEPS_WITHOUT_TOKEN,
  authFailureMessageKey,
  hasTokenAfter,
  type AuthFailureMessageKey,
  type AuthJourneyStep,
} from './auth/model.js';

/**
 * ── ⑩-2：子任务的**界面语义**（拒绝原因 → 词条 key）收在这里一份 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 形状与 `auth/model.ts` 的 `authFailureMessageKey` 一致：
 * 领域层给封闭集合，这里翻成 key，**句子本身在词条表里**。
 */
export {
  rejectionReasonOf,
  subtaskRejectionMessageKey,
  type SubtaskRejectionMessageKey,
} from './subtasks/model.js';

/**
 * ── 习惯目标的**口径 → 摘要词条 key** 收在这里一份 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * web 与 mobile 各有一个目标编辑器，而哪种口径说哪句话是同一个判断。
 */
export { habitGoalSummaryKey, type HabitGoalSummaryKey } from './habits/model.js';

/**
 * ── 习惯**清单行**（列表 + 窗格形态里"扫一眼"的那一列）──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 移动端此前没有这一列 —— N 张详情卡直接堆叠，看不到"哪几条今天还没打"。
 *
 * `HABIT_LIST_WEEK_DAYS` 单独导出，不并进 `HABIT_HEATMAP_DAYS`：清单要"扫一眼"
 * （7 天），详情窗格要"看趋势"（90 天）。合成一个常量 = 逼一面放弃自己的读法。
 */
export { HABIT_LIST_WEEK_DAYS } from './habits/model.js';
export {
  HabitProgressList,
  type HabitProgressListLabels,
  type HabitProgressListProps,
} from './habits/HabitProgressList.js';
export {
  HabitArtwork,
  type HabitArtworkProps,
} from './habits/HabitArtwork.js';
export {
  HabitMetricIcon,
  type HabitMetricKind,
} from './habits/HabitMetricIcon.js';

/**
 * ── W6：认证表单的**共享纯逻辑**（口令这条路）──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 为什么要单独一块而不是并进上面那个 `auth/model.js` 的导出：上面那块是 W8 收编
 * 「失败原因 → key」时开的，形状只有 `authFailureMessageKey` 一个函数；这一块的
 * 判据（策略码、两步、autofill 取值、显隐默认档、两个秘密的命名）都是**邮箱+口令**
 * 这条路带来的，四端要一起用同一份，写在各端 shell 里就是 §3.5 那份漂移的复发。
 */
export {
  AUTH_EMAIL_AUTOCOMPLETE,
  E2EE_PASSPHRASE_LABEL_KEY,
  SIGN_IN_PASSWORD_LABEL_KEY,
  authFormStageAfterContinue,
  defaultPasswordRevealed,
  firstAuthErrorField,
  passwordAutocomplete,
  passwordPolicyMessageKey,
  policyMentionsMax,
  type AuthFormMode,
  type AuthFormField,
  type AuthFormStage,
  type AuthPolicyMessageKey,
} from './auth/model.js';

/**
 * ── W6：认证**表单组件**（§10 欠的组件那一半）──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 上面那块是纯逻辑，这一块是**唯一一份表单**。它存在的理由就是
 * `docs/plans/user-journey-and-auth.md` §10.1 记的那两个数字：web 的
 * `AuthPanel.tsx` 484 行 + mobile 的 `AuthScreen.tsx` 403 行，同一件事两遍。
 * 各端从此只做**宿主壳**（把 store 的状态翻成 `status`/`busy`、把 `t()` 的结果
 * 交进 `labels`、决定条款链接落在哪），**不许**再各写一份字段、显隐开关、
 * autofill 取值与错误落点。
 */
export {
  AuthForm,
  type AuthFormLabels,
  type AuthFormProps,
  type AuthFormStatus,
} from './auth/AuthForm.js';
export {
  PasswordStrength,
  passwordCodePointLength,
  passwordStrengthLevel,
  type PasswordStrengthLabels,
  type PasswordStrengthLevel,
  type PasswordStrengthProps,
} from './auth/PasswordStrength.js';
export {
  LegalDocumentSheet,
  type LegalDocumentBlock,
  type LegalDocumentLike,
  type LegalDocumentLocale,
  type LegalDocumentSection,
  type LegalDocumentSheetLabels,
  type LegalDocumentSheetProps,
} from './auth/LegalDocumentSheet.js';

/**
 * ── W7：失败句子**连同要填的数字**一起交出 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 为什么不在上面那块 W6 的导出里加一行：那一块正被别的会话改（同一份
 * `auth/model.ts` 的口令路径），而这里的形状是**这次修 bug 的产物** ——
 * `authFailureMessageKey` 只交 key，带 `{min}`/`{max}`/`{seconds}` 的三条词条
 * 于是有"宿主拿到 key、忘了填数"的空间，web 的两处面板真实漏过。
 * `authFailureMessage` 把两半绑成一次返回，宿主没法只拿一半。
 */
export {
  authFailureMessage,
  type AuthMessageVars,
} from './auth/model.js';

/**
 * ── #10 第 ② 步：任务行上的**清单归属**徽章 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 * 上面那块 projects 导出正被别的会话动（`OrganizerList` 那一族），
 * 在这里追加一行比插进那块更安全。
 *
 * 为什么 `TaskBadges` 已经有 `list` 槽、还要转出这个函数：
 * `TaskBadges` 只认"给了就画"（渲染层不做业务判断），而**"什么算有归属"**
 * （收集箱 / 悬空 id / 空名字都给 `null`）必须只有一份。两端各自
 * `projects.find(...)` 就是两份判断 —— 那正是本次要消除的东西。
 */
export { listNameFor } from './projects/model.js';

/**
 * ── 批一（多端入口覆盖）：四端共用的月历日期选择器 ──
 *
 * 从 mobile 的 `ui/DatePicker.tsx` 上提（web 补 due 事后编辑，两端同一只）。
 * 文案走 `DatePickerLabels` 宿主注入；日期数学走 `@heyta/domain`。
 */
export {
  DatePicker,
  type DatePickerLabels,
  type DatePickerQuickPick,
  type DatePickerTime,
} from './date-picker/DatePicker.js';

/**
 * ── R14（时刻输入侧）：芯片"时刻该念什么"的那一处判定 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 为什么单独转出一个函数，而不是让两端各自 `chip.field === 'dueTime'`：
 * 宿主注入的 `valueLabel` 原本只有"日期 / 优先级"两条分支，时刻芯片掉进
 * 优先级那条会念成**「不设置」**。判定写在共享层，两端只剩"取它给的串"，
 * 新增字段时就不会有一端整块分支漏掉（AGENTS §3.5）。
 */
export { captureChipTimeLabel } from './capture/model.js';

/**
 * ── 多端第二批（便签编辑链）：**"改一张便签的正文"只有这一个实现** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * "点开便签、什么都没改、点一下保存"在过去会推进 `updatedAt`，而 `updatedAt`
 * 是列表排序的第二段 —— 那条 no-op 的闸门在 `@heyta/app-host#updateNoteContent`
 * （写不写 op 是产品语义），这里只有视图和它的交互挡板。
 */
export {
  NoteEditor,
  type NoteEditorLabels,
  type NoteEditorProps,
} from './notes/NoteEditor.js';
export { isNoteDraftBlank } from './notes/model.js';

/**
 * ── 批次二 W0：锚点弹层的定位算术 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 只转出算术，不转出测量：`packages/ui` 进不来 DOM，而"量触发器与面板的 rect"
 * 与"捕获阶段的 scroll 重算"本来就必须住在每个宿主里（见 `overlay/model.ts` 文件头）。
 */
export {
  placeAnchoredPanel,
  type AnchoredPanelOptions,
  type AnchoredPanelPosition,
  type AnchoredPanelViewport,
  type PanelPlacement,
  type PanelSize,
  type TriggerRect,
} from './overlay/model.js';

/**
 * ── 批次二 W5：倒数日/纪念日板 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 转出的是**卡片怎么画、怎么筛、怎么分行**（`countdown/model.ts`）与那张板子本身；
 * 天数、闰月、顺序、归档判定一律留在 `@heyta/domain`，op 的构造留在
 * `@heyta/app-host` —— 这一层转出的是展示，不是判断。
 */
export {
  EventBoard,
  type EventBoardLabels,
  type EventBoardProps,
  type EventEditPatch,
} from './countdown/EventBoard.js';
export {
  COUNTDOWN_FILTERS,
  cardTextsFor,
  countdownFace,
  filterEventCards,
  toEventCards,
  toEventRows,
  type CountdownFace,
  type CountdownFilter,
  type CountdownView,
  type EventCard,
  type EventCardTextLabels,
  type EventCardTexts,
} from './countdown/model.js';

/**
 * ── 回收站与归档 W4b：删除确认的那份**影响面**取数 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 与 `openTagCounts` 不是同一件事：那个是行右侧常驻的"还有几件没做完"，
 * 这个是确认框里那句"删了会动到几条任务"（**含已完成**）。口径差别与理由
 * 写在 `./projects/model.ts#liveTaskCountsByTag`。两端各数一遍的话，
 * "删标签到底会不会动到已完成的任务"这个问题就会出现两个答案。
 */
export { liveTaskCountsByTag } from './projects/model.js';
/**
 * 成品图（W7）的**版面**。各端只许 import 这一份再画一遍 ——
 * 在 `apps/web` 与 `apps/mobile` 各写一套版面 = 两张会漂移的图，
 * 而漂移的表现（"屏幕上一行、导出少一行 / 字号不同"）只有人眼看得出。
 * 倍率是**必填参数**：见 `countdown/card-export-layout.ts` 文件头那张表。
 */
export {
  buildCardExportLayout,
  cardExportFileName,
  cardExportFileStem,
  estimateAdvance,
  wrapCardText,
  type CardExportDrawOp,
  type CardExportLayout,
  type CardExportRequest,
  type CardExportTheme,
  type TextMeasurer,
} from './countdown/card-export-layout.js';



/**
 * ── 详情面对齐 W5：**优先级 → 语义色 token 名，全仓唯一的一份** ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 这一刀搬的是「颜色」那一半，不是「文案」那一半：`packages/ui` 依赖不了
 * `@heyta/i18n`（`MessageKey`），但已经依赖 `@heyta/domain`（`Priority`）。
 * 之前那份"依赖不了 i18n ⇒ 整个文件都不能共享"的理由只挡住了标签，
 * 却把颜色也一起留在了两个宿主里各写一遍 —— 逐字相同的两份，
 * 而"复选框描边即优先级"正因为没人是它的唯一所有者而没落地。
 * 理由与两边的分工表在 `task-list/priority-color.ts` 的文件头。
 */
export {
  priorityColorToken,
  type PriorityColorToken,
} from './task-list/priority-color.js';

/**
 * ── 追加：注销账号（批次 E3）的"结局 → 词条 key"收在这里一份 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 形状与 `authFailureMessageKey` 完全一致：封闭集合在 `@heyta/app-host`
 * （`ClosureDisposition` / `HostedAuthFailureReason`），句子在 `packages/i18n`，
 * 而**中间那张路由表只能有一份** —— Web 的设置页与移动壳的「我的」今晚各自要显示
 * 同一句"账号还在、本机没动"。各写一份的结局是漂，而漂掉的那一侧通常话说得更满。
 */
export {
  accountClosureMessageKey,
  type AccountClosureMessageKey,
} from './auth/model.js';


/**
 * ── 批次二 W6：日历的**第二个日期数据源**（倒数日 / 纪念日）──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 转出的是"哪些格子有日子、那一行怎么写"；哪些天真的发生属于 `@heyta/domain`，
 * 而 op 的构造属于 `@heyta/app-host`。宿主只许 `import` 这一份 ——
 * web 与 mobile 各摊一遍的漂移形状是"面板说还有 12 天、日历那格画在明天"。
 */
export {
  calendarEventBarTitle,
  groupEventsByOccurrence,
  type CalendarDayEvent,
  type CalendarEventBarLabels,
} from './calendar/model.js';

/**
 * ── 工单 H3：习惯图形与图标词条的共享接线 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * `HabitArtwork`（原创位图）是移动端与共享清单的唯一绘制入口；`HABIT_ICON_LABEL_KEYS`
 * 仍是唯一的 key → 词条表。原先的 `HABIT_GLYPHS` 已收进实现内部，不再作为公共 API
 * 暴露，避免宿主绕过统一图形组件。
 */
export {
  HABIT_ICON_LABEL_KEYS,
  type HabitIconLabelKey,
} from './habits/HabitProgressList.js';

/**
 * ── 工单 H5：频次的「哪种说法」与「1–7 念作什么」 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 与 `habitGoalSummaryKey` 同一类收编：web 与移动端各有一个频次编辑器，
 * 而"哪一种频次说哪句话""`3` 念作『三』"是同一个判断。各写一份的症状是
 * "同一个 `weekly`，web 说『每周 三』、移动端说『周三』"，两边都不报错。
 *
 * ⚠️ 只给 **key**，句子本身在词条表里（本包不 import `@heyta/i18n`）。
 */
export {
  HABIT_WEEKDAY_MESSAGE_KEYS,
  habitFrequencySummaryKey,
  type HabitFrequencySummaryKey,
  type HabitWeekdayMessageKey,
} from './habits/model.js';

/**
 * ── 工单 H4：习惯月历 + 可点补打卡 ──
 *
 * 🔴 **本块是追加的**（`index.ts` 是多写者共享文件，只许在末尾追加）。
 *
 * 判定的唯一所有者在 `@heyta/domain#habitDayState`（`backfillDays` 那位迟到三年的读取者），
 * 本块导出的是**视图与映射**：格子怎么排、哪一格按下去是打卡还是撤销。
 *
 * ⚠️ 文案全部由宿主注入（`labels` 是函数表）—— 本包不 import `@heyta/i18n`，
 *    理由与 `calendar/model.ts` 文件头那条"第二份 React"同一条。
 */
export {
  HabitMonthBoard,
  type HabitMonthLabels,
  type HabitMonthBoardProps,
} from './habits/HabitMonthBoard.js';
export {
  habitMonthCellAction,
  habitMonthCells,
  habitMonthWindowDays,
  isHabitMonthCellInteractive,
  isHabitMonthForwardCapped,
  type HabitMonthCell,
} from './habits/month-model.js';
/* 工单 H7：年那一档 + 持有游标的容器。
   🔴 宿主挂的是 `HabitTrendBoard`（不是两块板各挂一次）—— 两档共用一枚游标，
   各挂一次就是各持一枚，"年在 2026、月在 2025"那种状态会不需要错误就出现。 */
export {
  HabitYearBoard,
  type HabitYearLabels,
  type HabitYearBoardProps,
} from './habits/HabitYearBoard.js';
export {
  HabitTrendBoard,
  type HabitTrendLabels,
  type HabitTrendBoardProps,
  type HabitTrendView,
} from './habits/HabitTrendBoard.js';

export { AssistantMark } from './ai/AssistantMark.js';

/* 算法备案·法定显式标识：AI 输出面的「AI 生成合成内容」提示。
   🔴 它透过 useHeytaTokens / useHeytaText 取 token ⇒ 宿主必须挂在
   <HeytaUiProvider> 之内，已登记进 scripts/check-ui-provider.mjs 的 PROVIDER_DEPENDENT。 */
export { AiGeneratedLabel, type AiGeneratedLabelProps } from './ai/AiGeneratedLabel.js';
export {
  aiGeneratedLabelStyle,
  type AiGeneratedLabelStyle,
} from './ai/generated-label-style.js';

/* 流式揭示：把「已到达的完整文本」按节奏逐字显示。
   🔴 引擎（`reveal.ts`）是**纯逻辑 + 注入时钟**，不依赖 React、不依赖 RN 或 DOM，
   所以它能在 node 里用假时钟测穿（见 `tests/ai-reveal.spec.ts`）。
   本包是单份代码跑 web + RN，动效必须两边都能用 —— 这是它不被写成
   CSS 动画或 `Animated` 直接调用的原因（判据见
   `docs/research/ai-chat-motion-source-study.md` §4.2）。
   ⚠️ `useStreamReveal` 只做"该显示什么"，**不回写数据层** ——
   `live.text` 仍是到达即完整的那个值，测试与历史都以它为准。 */
export {
  advanceReveal,
  createReveal,
  REVEAL_DEFAULTS,
  type Reveal,
  type RevealClock,
  type RevealOptions,
  type RevealStep,
} from './ai/reveal.js';
export { useStreamReveal, type UseStreamRevealOptions } from './ai/use-stream-reveal.js';

/* 流式光标：回答还在生成时闪的那一根竖条。
   🔴 它承载"还在生成"这条信息，所以 reducedMotion 下**留着但不闪**
   （降级降的是动作，不是信息）—— 藏掉它会让"它还在想"与"它卡住了"
   在画面上重新变得无法区分。 */
export { StreamCaret, STREAM_CARET_STATIC_OPACITY, type StreamCaretProps } from './ai/StreamCaret.js';

/* 流式跟随：**什么时候该自动滚到底、什么时候不该**。
   🔴 判定与执行分开：本模块只判"该不该跟"，怎么滚由调用方做 ——
   DOM 是 scrollTop/scrollHeight/clientHeight，RN 是 onScroll 的三个字段，
   而 `packages/ui` 是单份代码跑两端，判定逻辑必须与滚动容器无关。
   背景见 `docs/research/ai-chat-motion-source-study.md` §2.3（assistant-ui 为
   同一件事写了 544 行状态机；我们只取跨平台的那部分判断）。 */
export {
  applyScrollIntent,
  distanceFromBottom,
  FOLLOW_THRESHOLD_PX,
  isNearBottom,
  shouldFollowOnContentChange,
  type FollowDecision,
  type ScrollGeometry,
} from './ai/follow-scroll.js';

/* 清单删除确认的第二句后果的取数：删一条**文件夹**时，它底下的子清单会整支
   从侧栏消失（`toOrganizerTree` 的已知取舍，见 `./projects/model.ts` 那里的注释）。
   🔴 确认框的**第一句**（里面还有几条活任务）不在本包转出 —— 那是
   `@heyta/domain#liveTaskCountsByProject`，与回收站"彻底删除"那句
   （`liveTaskCountOfProject`）同一个口径、同一处规则；本包原先有一份逐字
   相同的副本，已删（两份画法 = 两套裁决标准，漂移表现为两端数字对不上）。
   这一枚留在本包是因为它数的是 `Project` 的**父子关系**，那一层归共享 UI 层。 */
export { directChildCountsByProject } from './projects/model.js';

/* 浮层原语与关闭策略（适配层 §4 T2）。
   为什么必须在共享层：本仓 17 处 `aria-modal` 各页自绘，滚动锁 / 焦点陷阱 /
   焦点归还各抄一份，而**关闭策略（点背景算不算关）全仓 0 处显式约定**。
   判据的正文住在全局 Skill `overlay-feedback-patterns`，
   `dismissal.ts` 那张表是它在代码里的唯一实现，`DangerTier` 的阈值在 `@heyta/domain`。 */
export {
  CLOSED_OVERLAYS,
  closePolicyOf,
  dismissActionFor,
  explicitCloseOutcomeOf,
  hasExplicitClose,
  type ClosedOverlay,
  type ClosePolicy,
  type DismissAction,
  type DismissOutcome,
} from './overlay/dismissal.js';
export {
  OverlayModal,
  type OverlayDismissVia,
  type OverlayModalClass,
  type OverlayModalLabels,
  type OverlayModalProps,
} from './overlay/OverlayModal.js';
export {
  DangerDialog,
  type DangerConfirmTier,
  type DangerDialogLabels,
  type DangerDialogProps,
} from './overlay/DangerDialog.js';

/* 底部面板（适配层 §4 T7）。
   它与 `OverlayModal` **分开**而不是合成一个"带 placement 参数的模态"：
   两者的几何（居中 vs 贴底升起）与关闭语言（Esc vs 下拉）都不同，
   塞进同一个组件只会再造一个"名字叫 Sheet 其实是居中弹窗" —— 那正是
   移动端 4 个 `*Sheet.tsx` 现在的形状。
   `sheet-detents.ts` 是纯模型（不碰主题），与 `dismissal.ts` 同形状。 */
export {
  DEFAULT_SHEET_DETENT,
  DETENT_FRACTION,
  SHEET_DETENTS,
  detentForHeight,
  detentHeight,
  dismissThresholdPx,
  largestDetent,
  nextDetent,
  normalizeDetents,
  resolveDetentSeed,
  resolveInitialDetent,
  shouldDismissOnRelease,
  smallestDetent,
  type NonEmptyDetents,
  type SheetDetent,
} from './overlay/sheet-detents.js';
/* 哪一块面板区域能发起拖拽 —— 判据只住在这张表里，宿主与组件都不许另写一份
   （`sheet-drag.ts` 文件头记着 `body` 与 `closeButton` 为什么**故意**不在表里）。 */
export {
  SHEET_DRAG_REGIONS,
  isSheetDragRegion,
  type SheetDragRegion,
} from './overlay/sheet-drag.js';
/* Apple 的「阻尼比 + 响应」→ RN `Animated.spring` 的物理三件套。
   `tokens.css` §3c 用前者定义弹簧，而 RN 只认后者，换算必须有一处**唯一**的家
   （`spring-physics.ts` 文件头记着它为什么不能写在组件里，以及与
   `apps/landing` 那一份是同一条恒等式而不是巧合）。 */
export {
  springFor,
  springTokensOf,
  toSpringConfig,
  type SpringConfig,
  type SpringPreset,
  type SpringTokens,
} from './overlay/spring-physics.js';
/* 勾选动效的判定表（`planCheckboxMotion`）。**逻辑在纯函数里**，组件只负责
   把结果摆到 `Animated` 上 —— 判据见 `tests/checkbox-motion.spec.ts`。 */
export {
  CHECK_FROM_SCALE,
  CHECKBOX_SPRING_PRESET,
  checkboxSpring,
  planCheckboxMotion,
  type CheckboxMotion,
} from './control/checkbox-motion.js';
export {
  BottomSheet,
  type BottomSheetClass,
  type BottomSheetDismissVia,
  type BottomSheetLabels,
  type BottomSheetProps,
} from './overlay/BottomSheet.js';
/* 行上下文菜单（移动端长按那一层）。**动作的分组与危险档只住在 `row-actions.ts`**，
   宿主只决定"这一行现在有哪些项"，不决定哪一项算危险 —— 与 §3.5 同一条分工。 */
export { RowActionMenu, type RowActionMenuProps } from './overlay/RowActionMenu.js';
export {
  type RowAction,
  type RowActionId,
  type TaskRowSwipeSpec,
  /* 🔴 行动作菜单的**唯一词汇表**（2026-11-06 R14 · C2）：各端遍历它来渲染，
     不再各自维护一份 id 列表。判据 `docs/plans/r14-entry-table.mjs` 的第 7 条。 */
  ROW_ACTION_IDS,
  deleteNeedsConfirm,
  deleteTierForTask,
  groupRowActions,
  isDangerousRowAction,
} from './task-list/row-actions.js';
/* 左滑露出动作（不做全滑直删，见 row-actions-redesign §9.3）。 */
export { SwipeReveal, type SwipeRevealProps } from './task-list/SwipeReveal.js';
/* 任务动态的「事件 → 词条」映射（唯一一份；理由见该文件头）。 */
export {
  taskActivityCoverageMessageKey,
  taskActivityDeviceMessageKey,
  taskActivityFieldMessageKeys,
  taskActivityKindMessageKey,
} from './task-list/activity-model.js';

/* ── 表单行（2026-10-24）────────────────────────────────────────────
   `anatomy.ts` 是**判断**，两端各有自己的渲染器并且都消费它：
     · web   → `apps/web/src/lib/form/FormField.tsx`（HTML + `form.css`）
     · mobile → `apps/mobile/src/ui/kit.tsx#TextField`（RN 原语）
   🔴 这里**不再**放第三个 RN 渲染器：第一版我写了一个 `form/Field.tsx`，
      结果它零消费者，而移动端本来就有 `kit.TextField` ——
      那正是"同一件事的第三份实现"。渲染器归各端的 kit，判断才归共享层。
   🔴 本文件只许**末尾追加**。 */
export {
  FIELD_LAYOUTS,
  fieldDescribedById,
  resolveFieldChrome,
  type FieldChrome,
  type FieldChromeInput,
  type FieldLayout,
} from './form/anatomy.js';

/* ── 自消回执的时长与暂停（2026-10-28，全局 UX 线 P3）──────────────────
   `dismissal.ts` 那份模型覆盖第 3–5 级浮层，它自己的文件头写了"Toast / Snackbar
   不在里面，规则在时长那一条上"—— 这一枚就是那条"时长"在本仓唯一一份实现。
   判据是**表**，不是各页的 `setTimeout`：立项现量是四处自写的 5000ms 撤销窗口，
   其中两处没有 hover/focus 暂停、一处把撤销失败写进了会飘走的 `role="status"`。
   渲染归各端（Web `apps/web/src/lib/feedback/UndoReceipt.tsx`、
   Mobile `apps/mobile/src/screens/TasksScreen.tsx` 那一行），**时长与暂停归这里**。
   🔴 本文件只许**末尾追加**。 */
export {
  AUTO_DISMISS_RECEIPTS,
  UNDO_RECEIPT_MIN_MS,
  receiptTimingOf,
  type ReceiptKind,
  type ReceiptTiming,
} from './feedback/receipt-timing.js';

/* ── 控件的色调与状态（2026-10-28，全局 UX 线 P4）────────────────────────
   与上面两块的分工要分清，否则这三块会互相顶替：
     · `feedback/receipt-timing.ts` —— 一条消息**活多久、能不能暂停**；
     · `control/states.ts`（这一块）—— 一枚控件**长什么样、把状态发成什么属性**；
     · `overlay/dismissal.ts` —— 一层浮层**能不能被点背景关掉**。
   这一块补的洞是现量：同一个 `danger` 在 Web 是透明底红字、在 Mobile 是实底白字；
   Web 根本没有 `secondary` 那一档（于是 18 枚裸 `.ht-btn` 没有底、设置页在
   `sheets.css` 里局部造了一个凹陷底）；disabled 两端是 0.5 与 0.38 两个数；
   "按下"在 `kit.tsx` 一个文件里有三种机制。逐条读数与理由在那个文件的头部。
   🔴 这里只有**判断**（token 名 + 属性名），没有渲染：渲染归各端，
      与上面 `form/anatomy.ts` 那块的分工同一个形状（§3.5）。
   🔴 本文件只许**末尾追加**。 */
export {
  ARIA_CURRENT_VALUES,
  CONTROL_STATE_TOKENS,
  CONTROL_TONES,
  DEFAULT_CONTROL_EMPHASIS,
  DEFAULT_CONTROL_TONE,
  SELECTION_ATTRIBUTES,
  controlAria,
  controlAccessibilityState,
  controlPaletteOf,
  hasCommitOverride,
  type ControlAccessibilityState,
  type ControlColorToken,
  type ControlEmphasis,
  type ControlPalette,
  type ControlStateAxes,
  type ControlTone,
  type SelectionContext as ControlSelectionContext,
} from './control/states.js';

/**
 * 菜单（`role="menu"`）的键盘判断（全局 UX 线 P5）。
 * 🔴 与上面 `control/states.ts` 同一分工：这里只有**判断**（一枚键该发生什么），
 *    不碰 DOM、不管焦点；渲染与各端的 `.focus()` 归宿主。
 */
export {
  MENU_FOCUS_INDEX_ON_OPEN,
  MENU_NO_ACTIVE_INDEX,
  menuActionOf,
  type MenuAction,
  type MenuKeyInput,
} from './control/menu.js';

/**
 * 命令面板的数据层（覆盖图谱 #6）与快捷键模型（#7）。
 * 🔴 与 `control/menu.ts` 同一分工：这两份只有**数据与纯判断**，
 *    不碰 DOM、不读 i18n、不含业务动作；`run` 由宿主在绑定层注入。
 */
export {
  COMMAND_CURSOR_NONE,
  createCommandRegistry,
  filterCommands,
  moveCommandCursor,
  type Command,
  type CommandRegistry,
} from './control/command-registry.js';

export {
  comboMatches,
  findShortcutConflicts,
  formatKeyCombo,
  keyComboFromEvent,
  matchShortcut,
  parseKeyCombo,
  type KeyCombo,
  type KeyEventLike,
  type ShortcutBinding,
  type ShortcutConflict,
  type ShortcutPlatform,
} from './control/shortcut-model.js';

/**
 * 收集框对齐滴答清单（2026-11-04 单）新增的出口。
 * 🔴 本块是**追加**的（`index.ts` 是多写者共享文件，只许在末尾加）。
 *
 * 覆盖态与胶囊那几条判断必须转出：宿主要拿它装配措辞（`capsule`），
 * 而判据（`check:capture-shape`）要能指到**同一处**定义 —— 宿主自己再判一次
 * 就会得到"胶囊说 8 号、建出来是明天"那种两端分叉。
 */
export {
  captureCapsuleKind,
  captureDue,
  captureFragmentSignature,
  captureRowChips,
  captureOverrideValid,
  clearCaptureDue,
  makeCaptureOverride,
  type CaptureCapsuleKind,
  type CaptureDue,
  type CaptureDueSource,
  type CaptureOverride,
} from './capture/model.js';
export {
  CaptureDuePanel,
  type CaptureDuePanelLabels,
  type CaptureDuePanelProps,
} from './capture/CaptureDuePanel.js';
export { type CapturePanelSlot } from './capture/CaptureComposer.js';

/**
 * 时刻步进与草稿提交（2026-11-04 收集框对齐批）。
 * 🔴 单独转出是因为这两条规则**必须能被 node 单测跑穿**：
 * `DatePicker.tsx` 与 `CaptureDuePanel.tsx` 都 import RN 原语，node 解析不了，
 * 规则写在它们里面就等于没有判据的规则。
 */
export { timeDraftToValue, timeStepSlots } from './date-picker/steps.js';
export { captureCapsuleShowsWord } from './capture/model.js';

/**
 * 附件（工单 #9 的 web 移植，2026-11-05）。
 * 🔴 本块是**追加**的（`index.ts` 是多写者共享文件，只许在末尾加）。
 *
 * 为什么这三样要出共享层：附件在此之前只有**移动端**有界面
 * （`apps/mobile/src/screens/TaskDetailSheet.tsx` 的附件区），web 侧引用数为 0。
 * 领域判断（过滤 / 顺序 / 档位 / 拒绝原因）与写路径（`app-host` 的
 * `createAttachmentActions`）早就在一处，缺的正好是中间那一层 ——
 * 于是"同一份附件在两个端上被画成两个样子"没有任何东西拦得住
 * （`1024 KB` / `1.0 MB` 是同一批字节的两种写法，而没人会为此报错）。
 *
 * `attachmentSizeLabelOf` 单独转出是因为"缺体积时整行不画"这一格**必须能被
 * node 单测跑穿**：`AttachmentList.tsx` 与 `EmptyState.tsx` 都 import RN 原语，
 * node 解析不了（与 `date-picker/steps.js` 那两条同一条理由）。
 */
export {
  AttachmentList,
  type AttachmentListLabels,
  type AttachmentListProps,
} from './attachments/AttachmentList.js';
export {
  attachmentFailureReasonOf,
  attachmentSizeLabelOf,
  formatAttachmentSize,
  type AttachmentFailureReason,
  type AttachmentItem,
  type AttachmentSizeLabels,
} from './attachments/model.js';
export { ErrorState, type ErrorStateLabels, type ErrorStateProps } from './feedback/ErrorState.js';
export { Skeleton, type SkeletonProps } from './feedback/Skeleton.js';
export {
  adjacentPageForRelease,
  projectGestureOffset,
  rubberBandOffset,
} from './motion/gesture.js';
export { DAY_SLOT_MINUTES } from './calendar/CalendarDayBoard.js';

// 手写 SVG 图表原语（覆盖图谱 #48 / #50）：无第三方图表库，颜色/线宽全走 token。
export {
  BarChart,
  LineChart,
  type BarChartProps,
  type LineChartProps,
  type ChartDatum,
} from './stats/charts.js';
export { BOARD_INBOX, boardDestination, boardMove, priorityBoardColumns, projectBoardColumns } from './task-list/project-board.js';

export { useAppearanceLibrary } from './use-appearance-library.js';
export * from './task-list/task-context.js';

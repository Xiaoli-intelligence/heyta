import './styles/app/recordLayout.css';
import { importedAgenda, placeAgenda } from '@heyta/app-host';
import { ICON_SIZE } from '@heyta/design-system';
/**
 * 应用外壳。
 *
 * UI 约定（见 design-system/heyta/MASTER.md）：
 *   - 图标一律 Lucide，**禁止 emoji**（跨平台渲染不一致且不受 token 控制）
 *   - 每个图标按钮必须有 `aria-label`，否则屏幕阅读器读到的是"按钮"
 *   - 数字加 `.tabular-nums`，避免计数变化时宽度跳动
 *   - 所有取值走 `var(--ht-*)`，**不出现裸 hex / px**
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowLeft,
  LayoutGrid,
  ListChecks,
  ListFilter,
  MoreHorizontal,
  CalendarClock,
  PanelLeft,
  Monitor,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Sun,
  Users,
  X,
  CircleHelp,
  Tag,
  CreditCard,
  Bell,
  Palette,
  Plug,
  RefreshCw,
  Sparkles,
  UserRound,
  type LucideIcon,
} from 'lucide-react';

import { projectViewModeOf, buildTaskTree, searchNotes, searchTasks } from '@heyta/domain';
import { useI18n, type MessageKey } from '@heyta/i18n';

import {
  applyFeedbackCorrections,
  applyPreferenceCorrections,
  Priority,
  aliveTemplates,
  computeFocusGaps,
  emptyFeedbackPreferenceSet,
  emptyPreferenceSet,
  groupTasksByDate,
  ALL_TASKS_FILTER,
  INBOX_FILTER,
  isInboxFilter,
  groupTasksBySection,
  indexTags,
  inferFeedbackPreferences,
  inferPreferences,
  presentPreferenceIds,
  renderPreferenceHints,
  resolveTags,
  Quadrant,
  isAbandoned,
  isLive,
  isPinned,
  suppressedPreferenceIds,
  toLocalDate,
  filterTasks,
  taskSearchDestination,
  captureDateForFilter,
  sortTasks,
  TASK_SORT_KEYS,
  type MemoryOp,
  type TaskDateGroup,
  type TaskSortKey,
  setSmartListVisibility,
  toTrashItems,
  visibleSmartListKeys,
  type SmartListConfig,
  type SmartListKey,
  type SmartListVisibility,
  type NotificationDefaults,
} from '@heyta/domain';

import { normalizeRouteOrder, withManagedEndpoint } from '@heyta/ai';

/**
 * 🔴 任务行的**机制**现在来自共享层（M3 第一刀）。
 *
 * 以前这一段是 130 行手写 JSX + 一整套 `.ht-task*` CSS：勾选框的
 * role/state/busy、行骨架、44 触控区补偿、排序 —— 全部各端各写一遍。
 * 现在 `TaskList` 拿走机制，web 只留"这一行上放哪些**本端控件**"
 * （备注、清单/标签、AI 面板、删除）。
 *
 * ⚠️ `TaskList` 会 import `react-native`（web 上由 Vite 别名到
 * `react-native-web`），所以它必须挂在 `<HeytaUiProvider>` 之内 ——
 * 缺了会在运行时抛错，而类型与单测都不会红（`check:ui-provider` 拦这个）。
 */
import {
  HeytaUiProvider,
  resolveHeytaUiTheme,
  TaskGroupHead,
  TaskList,
  type TaskRow as SharedTaskRow,
} from '@heyta/ui';
import { cssVar } from '@heyta/design-system';

import {
  selectVisibleTasks,
  useTaskStore,
  type TaskFilter,
} from './features/tasks/store.js';
import { wantsSignInOnLoad } from './lib/auth-deep-link.js';
import { UndoReceipt } from './lib/feedback/UndoReceipt.js';
import { restoreOrRefuse } from './lib/feedback/undo-receipt.js';
import { WebModalShell } from './lib/dialog/WebModalShell.js';
import {
  canonicalSettingsSection,
  settingsSectionOnLoad,
  settingsStandaloneOnLoad,
} from './lib/settings-deep-link.js';
import { type DueDisplayMode } from './lib/due-display.js';
import { SavedViews } from './features/tasks/RecordSurface.js';
import { TaskBoard } from './features/tasks/TaskBoard.js';
import { TaskPriorityRule } from './features/tasks/TaskPriorityRule.js';
import { taskFields, visibleTaskFields } from '@heyta/app-host';
import { TaskRowMeta } from './features/tasks/row-meta.js';
import { loadDueDisplay, saveDueDisplay } from './features/tasks/due-display-pref.js';
import { loadTaskSort, saveTaskSort } from './features/tasks/sort-pref.js';
import {
  loadDetailPane,
  saveDetailPane,
  type DetailPanePref,
} from './features/shell/detail-pane-pref.js';
import { TagChips } from './features/tasks/TaskOrganizer.js';
import { taskGroupKey, taskGroupTitle } from './features/tasks/date-groups.js';
import { RepeatChip } from './features/tasks/TaskRepeat.js';
import { NoteBadge } from './features/tasks/NoteEditor.js';
import { SubtaskBadge } from './features/tasks/SubtaskPicker.js';
// 行操作 UX 重设计（2026-11）：行尾不再挂「⋯ 更多」那一排编辑器，
// 行操作的主入口是**右键上下文菜单**（`TaskRowMenu`），可发现入口是**点行 → 详情**。
import { TaskRowMenu } from './features/tasks/TaskRowMenu.js';
/*
  R4① 手动排序的拖放外壳（Web 独有：dnd-kit 要真实 DOM 节点）。
  🔴 一次拖动 = 一条 op 的判据**不在它里面**，在领域的 `planManualReorder`；
  它只负责"指针落在第几行"这件 UI 事实。
*/
import { TagsManager } from './features/tags/TagsManager.js';
import {
  ManualSortWrapper,
  ReorderHandle,
  makeManualSortRowWrapper,
} from './features/tasks/ManualSortDnd.js';
import {
  TASK_DRAG_MIME,
  executeWorkspaceTaskDrop,
  resolveWorkspaceDropTarget,
} from './features/tasks/task-workspace-drop.js';
import { FilterPanel } from './features/tasks/FilterPanel.js';
import { loadSavedFilters, savedFilterNameOf } from './features/tasks/saved-filters.js';
import { CaptureComposer } from './features/capture/CaptureComposer.js';
import { useProjectStore } from './features/projects/store.js';
import { ConflictDialog } from './features/sync/ConflictDialog.js';
import { PrivacyConsentSheet } from './features/privacy/PrivacyConsentSheet.js';
import { LegalReconfirmSheet } from './features/legal-recheck/LegalReconfirmSheet.js';
import { WelcomeTour, type TourView } from './features/onboarding/WelcomeTour.js';
import { requireNetworkConsent, usePrivacyStore } from './features/privacy/store.js';
import { armFirstLaunchConsent } from './features/privacy/first-launch.js';
import { CalendarSidebar } from './features/calendar/CalendarSidebar.js';
import { useNarrowLayout } from './features/shell/useNarrowLayout.js';
import { ScopeDrawer } from './features/shell/ScopeDrawer.js';
import { WebTopBar } from './features/shell/WebTopBar.js';
import { useCalendarViewStore } from './features/calendar/store.js';
import { CalendarHeaderToolbar } from './features/calendar/CalendarHeaderToolbar.js';
import { CalendarView } from './features/calendar/CalendarView.js';
import { CalendarSubscriptionsAutoSync } from './features/calendar/useCalendarSubscriptionsAutoSync.js';
import { useNoteStore } from './features/notes/store.js';
import { ReminderNotifyPanel } from './features/reminders/ReminderNotifyPanel.js';
import { NotificationDefaultsPanel } from './features/reminders/NotificationDefaultsPanel.js';
import {
  loadNotificationDefaults,
  saveNotificationDefaults,
} from './features/reminders/notification-defaults-pref.js';
import { useReminderNotifications } from './features/reminders/use-reminder-notifications.js';
import { useShareActivitySignal } from './features/share/use-share-activity-signal.js';
import { useShareOpenPull } from './features/share/use-share-open-pull.js';
import { useShareRosterSignal } from './features/share/use-share-roster-signal.js';
import { RailNavigation } from './features/shell/RailNavigation.js';
/**
 * 搜索面板的**机制**来自共享层，宿主只提供内容与键盘。
 *
 * 🔴 `moveCursor` / `buildResultEntries` / `filterQuickActions` 在这里调用，
 * 但**判断不在这里写**（AGENTS §3.5）：光标怎么走、跳转项怎么筛，四端必须一样。
 * 宿主之所以必须监听按键，是因为 RN 的 `TextInput` 没有 `onKeyDown`、
 * 而 react-native-web 的又在 keydown 里 `stopPropagation()`（§7 第 80 条）——
 * 平台差异是"谁来听键"，不是"怎么听"。
 */
import {
  buildResultEntries,
  CURSOR_IN_INPUT,
  filterQuickActions,
  moveCursor,
  SearchPanel,
  type QuickAction,
  type SearchResultEntry,
} from '@heyta/ui';
import { FeatureModulesPanel } from './features/shell/FeatureModulesPanel.js';
import { SmartListSettingsPanel } from './features/shell/SmartListSettingsPanel.js';
import { loadSmartListConfig, saveSmartListConfig } from './features/shell/smart-list-pref.js';
import {
  SHELL_MODULES,
  loadEnabledModules,
  saveEnabledModules,
  toggleModule,
  type ShellModuleKey,
} from './features/shell/modules.js';
import { DetailColumnResizer } from './features/shell/ColumnResizer.js';
import { SidebarFrame } from './features/shell/SidebarFrame.js';
import { hasSyncSession } from './features/sync/session-visible.js';
import { useSyncStore } from './features/sync/store.js';
import { SubscriptionNotice } from './features/subscription/SubscriptionNotice.js';
import { TaskActionError } from './features/tasks/TaskActionError.js';
import { ShareSignatureNotice } from './features/share/ShareSignatureNotice.js';
import { RenewPanel } from './features/subscription/RenewPanel.js';
import { SubscriptionPanel } from './features/subscription/SubscriptionPanel.js';
import { ProjectsPanel } from './features/projects/ProjectsPanel.js';
import { moveBlockedForTask } from './features/share/share-move-guards.js';
import { ShareFeature } from './features/share/ShareFeature.js';
import { ShareNotificationSettings } from './features/share/ShareNotificationSettings.js';
import { loadProjectTaskSort, saveProjectTaskSort } from './features/projects/project-sort-pref.js';
import { QuadrantBoard } from './features/quadrant/QuadrantBoard.js';
import { KanbanView, TaskLayoutChoices, useBoardGroup } from './features/kanban/KanbanView.js';
import { HabitDetailCard } from './features/habits/HabitDetailCard.js';
import { useHabitStore } from './features/habits/store.js';
import { HabitsView } from './features/habits/HabitsView.js';
import { GrowthView } from './features/motivation/GrowthView.js';
import { CountdownView } from './features/countdown/CountdownView.js';
import { NotesView } from './features/notes/NotesView.js';
import { NoteDraftProvider, NoteEditorCard } from './features/notes/NoteEditorCard.js';
import { createTaskPlanner, snapshotSchedule, scheduleMatches } from '@heyta/app-host';
import { DaySuggestions, PlanPreviewContext, type PlanPreview } from './features/tasks/TaskPlanning.js';
import { useTouchMenu } from './lib/menu/useAnchoredLayer.js';
import { useFocusStore } from './features/focus/store.js';
import { taskFieldActions } from './features/tasks/task-field-actions.js';
import { duplicateTask, startTaskFocus } from './features/tasks/task-context-commands.js';
import { TaskDetailCard, type TaskRelationRequest } from './features/tasks/TaskDetailCard.js';
import { useDetailPlacement } from './features/shell/detail-pane-visible.js';
import { AnchoredMenu, MenuItem, MenuSection, MenuSeparator } from './lib/menu/AnchoredMenu.js';
import { ReminderBadge } from './features/reminders/ReminderPanel.js';
import { TimelinePanel } from './features/timeline/TimelinePanel.js';
import { AssistantPanel } from './features/ai/AssistantPanel.js';
import { AiSettingsNavigationContext } from './features/ai/ai-settings-navigation.js';
import { captureService, askCaptureAssistant } from '@heyta/app-host';
import { webManagedTransport } from './features/ai/managed-transport.js';
import { currentAccount, PanelEphemeralProvider } from './features/ai/panel-ephemeral.js';
import type { SettingsTarget } from './features/ai/route-explanation.js';
import { AiSettings } from './features/settings/AiSettings.js';
import { HelpPanel } from './features/settings/HelpPanel.js';
import { MemoryPanel } from './features/settings/MemoryPanel.js';
// 通行密钥自助管理（列 / 删）—— 服务端早就有端点，此前界面没有任何入口。
import { PasskeyPanel } from './features/settings/PasskeyPanel.js';
// 登录设备（列 / 逐个撤销）—— 同一类缺口的另一半：撤销一台此前只有一档（全部作废）。
import { SessionsPanel } from './features/settings/SessionsPanel.js';
// 退出登录之后"服务端那一枚还没撤掉"那句实话的出口（与上面同一个 store）。
import { SignOutNotice } from './features/settings/SignOutNotice.js';
import { useSignOutStore } from './features/settings/signOutStore.js';
import { CloseAccountPanel } from './features/settings/CloseAccountPanel.js';
import { CloudBackupPanel } from './features/settings/CloudBackupPanel.js';
import { CalendarSubscriptionsCard } from './features/settings/CalendarSubscriptionsCard.js';
import { DataSettingsPanel } from './features/settings/DataSettingsPanel.js';
import { FeishuCalendarSettingsCard } from './features/settings/FeishuCalendarSettingsCard.js';
import { InboundAutomationSettings } from './features/settings/InboundAutomationSettings.js';
import { SettingsInfoTip } from './features/settings/SettingsInfoTip.js';
// 个人信息（R10）：昵称与头像的增删改查。入口在头像菜单的「编辑个人信息」，
// 面板本体开在设置浮层第一段 —— 它需要令牌，而令牌就住在同步设置里。
import { ProfilePanel } from './features/settings/ProfilePanel.js';
import { ProfileOverview } from './features/settings/ProfileOverview.js';
// 隐私同意的**撤回**入口（PIPL 第 15 条：撤回要比同意更容易做到）。
// 同意面板只在首启弹一次，之后用户要改只能从这里改 —— 没有它，一次点击就成了永久决定。
import { PrivacyPanel } from './features/settings/PrivacyPanel.js';
// 改登录密码 —— `/api/password/change` 与 `useAuthStore.changePassword` 都在，
// 缺的就是这张表（在此之前那条动作**全仓库零调用点**）。见 PasswordPanel 文件头。
import { PasswordPanel } from './features/settings/PasswordPanel.js';
// 两步验证（TOTP）—— 账号安全里第二种"登录方式"，算法在 lib/totp.ts。见 TotpPanel 文件头。
import { TotpPanel } from './features/settings/TotpPanel.js';
// 从滴答清单导入（B2-1）—— 逻辑层早就做完了，这是它的界面入口。
import { WidgetJourneyPanel } from './features/settings/WidgetJourneyPanel.js';
import { WidgetPushPanel } from './features/settings/WidgetPushPanel.js';
import {
  createSessionSecretStore,
  loadAiSettings,
  saveAiSettings,
  toHealthSnapshot,
} from './features/settings/aiStore.js';
import { configureWebInboundDeps, startWebInboundWorker } from './features/settings/inbound-lifecycle.js';
import { FocusDetailPane } from './features/focus/FocusDetailPane.js';
import { FocusTimer } from './features/focus/FocusTimer.js';
import { TrashView } from './features/trash/TrashView.js';
import { LanguageSwitcher } from './features/shell/LanguageSwitcher.js';
import { onEngineChange, readRecentOps, redoLast, undoLast } from './lib/oplog.js';
import { historyNoticeFor } from './lib/feedback/history-notice.js';
import { isEditableTarget } from './lib/editable-target.js';
import { useSelectionKeyboardCursor } from './lib/keyboard-cursor.js';
import { pruneSelectionFromEntities, selection, useSelected } from './lib/selection.js';
import {
  loadRowColorMode,
  saveRowColorMode,
  type RowColorMode,
} from './features/tasks/row-color-pref.js';
import { rowIconColorToken } from './features/tasks/row-color.js';
import { rememberThemeMode, resolveInitialThemeMode, resolvedThemeOf, type ThemeMode } from './lib/theme.js';
import { applyAppearance, loadAppearance, persistAppearance } from './lib/appearance.js';
import { AppearanceSettings } from './AppearanceSettings.js';
import { APP_ICONS, applyAppIcon, loadAppIcon, saveAppIcon, type AppIcon } from './lib/app-icon.js';
import { isAppLockEnabled } from './lib/app-lock.js';

import './styles/app.css';

import {
  ABANDONED_NAV_ENTRY,
  COMPLETED_NAV_ENTRY,
  OPTIONAL_PRIMARY_NAV,
  QUADRANT_NAV,
  PRIMARY_NAV,
  SORT_LABEL,
  SIDEBAR_TOOL_TABS,
  VIEW_TABS,
  type ViewKey,
} from './features/shell/view-tabs.js';
import { NavButton } from './features/shell/NavButton.js';
import { Button, Select } from './components/hta/index.js';
import { EmptyState, isActive } from './features/shell/EmptyState.js';
import { SETTINGS_ANCHORS, type SettingsAnchor } from './features/shell/settings-anchors.js';
import { CommandPalette, type ResolvedShortcut } from './features/shell/CommandPalette.js';
import {
  COMMAND_PALETTE_COMBOS,
  SHORTCUT_CATALOG,
  SHORTCUT_OVERVIEW_COMBOS,
  SHORTCUT_SCOPE_LABEL_KEYS,
} from './features/shell/shortcut-catalog.js';
import { matchShortcut, keyComboFromEvent, type Command, type ShortcutBinding } from '@heyta/ui';
import { SyncSettingsPanel } from './features/sync/SyncSettingsPanel.js';
import { AppLockPanel } from './features/settings/AppLockPanel.js';
import { LockScreen } from './features/app-lock/LockScreen.js';
import { AdminConsolePage } from './features/admin/AdminConsolePage.js';
import { AnnouncementBanner } from './features/announcements/AnnouncementBanner.js';
import { AppUpdateNotice } from './features/app-update/AppUpdateNotice.js';
import { isAdminConsoleLocation } from './features/admin/route.js';

/**
 * 设置左侧那一列：**每一项都带图标**（2026-10-25 产品负责人：
 * 「独立弹窗之后，可以给设置的每个菜单都加一个 Icon」）。
 *
 * 为什么图标不是装饰：这一列在独立窗口里是**唯一的导航**，而一列纯文字
 * 在 12–14px 字号下要逐条读才能定位；macOS 系统设置、微信、QQ 的设置窗
 * 都有图标，它们的作用是让"我想改外观"变成一次形状识别，而不是一次阅读。
 * ⚠️ 图标**不替代文字**：`aria-hidden` 只加在 svg 上，可访问名仍是 label。
 *
 * ## 🔴 七组，与移动端**同一套顺序、同一套词条**（2026-10 三端同构）
 *
 * 改前是八组，四条命名轴混用（按对象 / 按能力 / 按合规 / 按商业），外加一个
 * 无意义的桶：「任务与显示」里同时装着**主题 · 语言 · 日期显示方式**（"长什么样"）、
 * **七个功能模块开关**（"开哪些能力"）、**提醒**（"什么时候吵你"）和**桌面小组件**。
 * 用户每次进设置都要先猜"这个词是按什么分的"。
 *
 * 改后每组回答一句用户会说出口的话，与移动端 `SettingsSectionKey` 逐项对齐：
 *   账号（我是谁、谁能登录）/ 订阅 / 数据与同步（东西在哪、怎么带走）/
 *   提醒与通知（什么时候找我）/ 外观与语言（长什么样、怎么念）/
 *   功能与 AI（开哪些能力、AI 能拿数据做什么）/ 关于与帮助。
 *
 * 🔴 **`id` 一个都没改**（产品裁决，见
 * `docs/plans/settings-information-architecture.md` §5.1/§7）。分组从 8 变 7、
 * 显示名全部换掉，但 `settings-group-*` 这串字被落地页购买链接、桌面三壳的
 * 默认载荷与合法节清单、QA 装置、以及别人发出去的旧链接引用着。
 * ⇒ 内部 id 与显示名从此不一致（`settings-group-profile` 显示成「账号」），
 * 旧 id 由 `lib/settings-deep-link.ts` 的 `LEGACY_SETTINGS_SECTIONS` 折到新组。
 *
 * ⚠️ **词条借用 `mobile.settings.section.*`**：七组的**组名**是这次同构的产物，
 * 它属于"同一句话三端只写一份"那一类（本仓先例：`priority-display.ts` 的
 * `mobile.priority.*`，判据 `row-meta-shared.spec.tsx` 钉着两端同键）。
 * `packages/i18n` 是共享事实源、不归本端改，所以这里直接引用移动端那七条 ——
 * 抄七条 `web.*` 新词条出来才是第二份文案。
 */
const SETTINGS_NAV_ITEMS = [
  { id: 'settings-group-profile', labelKey: 'mobile.settings.section.account', icon: UserRound },
  { id: 'settings-group-subscription', labelKey: 'mobile.settings.section.subscription', icon: CreditCard },
  { id: 'settings-group-appearance', labelKey: 'mobile.settings.section.personalization', icon: Palette, startsGroup: true },
  { id: 'settings-group-notifications', labelKey: 'mobile.settings.section.notifications', icon: Bell },
  { id: 'settings-group-feature-modules', labelKey: 'mobile.settings.section.featureModules', icon: LayoutGrid },
  { id: 'settings-group-smart-lists', labelKey: 'mobile.settings.section.smartLists', icon: ListFilter },
  { id: 'settings-group-data', labelKey: 'mobile.settings.section.data', icon: RefreshCw, startsGroup: true },
  { id: 'settings-group-ai', labelKey: 'mobile.settings.section.aiOnly', icon: Sparkles },
  { id: 'settings-group-integrations', labelKey: 'mobile.settings.section.integrations', icon: Plug },
  { id: 'settings-group-help', labelKey: 'mobile.settings.section.about', icon: CircleHelp, startsGroup: true },
] as const satisfies readonly { id: string; labelKey: MessageKey; icon: LucideIcon; startsGroup?: boolean }[];

type SettingsSectionId = (typeof SETTINGS_NAV_ITEMS)[number]['id'];

/**
 * 某个字符串是不是设置节的 id。
 *
 * 🔴 深链（`?settings=<id>`）进来的值**来自 URL**，不能直接断言成
 * `SettingsSectionId` —— 一个手打的地址或一条旧链接会带着认不出的 id 进来，
 * 而 `setSettingsSection('随便什么' as SettingsSectionId)` 骗得过编译器、骗不过界面：
 * 结果是**每一节都 hidden**（`activeSettingsSection` 不等于任何一节），
 * 用户看到一张空白设置页。所以这里显式收窄，认不出就落在默认节。
 */
function isSettingsSectionId(value: string): value is SettingsSectionId {
  return SETTINGS_NAV_ITEMS.some((item) => item.id === value);
}

/**
 * 深链 id ⇒ **现行分组 id**，认不出就 `null`（= 不打开设置）。
 *
 * 🔴 两步而不是一步：先按 `LEGACY_SETTINGS_SECTIONS` 把旧 id 折到新组
 * （`settings-group-sync` ⇒ `settings-group-data` 之类），再走上面那个收窄。
 * 顺序反过来的话，折叠表里那些"合法但已不在左栏"的 id 会**先被判成认不出**，
 * 于是旧链接退回"点了没反应" —— 那正是这次迁移要保住的兼容性
 * （判据：`apps/web/tests/settings-deep-link.spec.tsx` 里旧 id 那一条）。
 *
 * 折叠表在 `lib/settings-deep-link.ts`（深链的唯一事实源），这里只做收窄 ——
 * 第二张表会长出第二套口径，而两套口径漂移的症状是"某一条链接静默失效"。
 */
function resolveSettingsSection(value: string): SettingsSectionId | null {
  const canonical = canonicalSettingsSection(value);
  return isSettingsSectionId(canonical) ? canonical : null;
}

/*
 * 🔴 2026-10-31：内容面**不再渲染节标题**。
 *
 * 左栏已经用 `aria-current="page"` 和主色底指出"你在哪一节"；内容面再写一遍
 * 同一个词（「个人资料」紧挨着「个人资料」）就是同一份信息架构画了两次，
 * 而两行同名字并排读起来像两个层级不同的东西（产品负责人实拍）。
 *
 * 节的可访问名改挂 `<section aria-label>`（文案仍来自 `SETTINGS_NAV_ITEMS`
 * 的同一个键，没有第二份文案）。原来挂在标题上的那句"这一页管什么"随标题一起
 * 下线：它只是对导航词的扩写，而解释本就不该常驻（禁令见
 * `docs/agents/design-system.md`）。
 */

function SettingsSectionNav({ active, onSelect }: {
  active: SettingsSectionId;
  onSelect: (id: SettingsSectionId) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const navRef = useRef<HTMLElement>(null);
  /**
   * 🔴 **一份规则，四条路共用**。窄屏这根导航是横向可滚的条，七项总宽远超可视窗口，
   * 所以"当前项要被带进视野"属于**当前项**，不属于**谁把它变成当前项**。
   *
   * 原先那行 `scrollIntoView` 挂在按钮自己的 `onClick` 上，于是从 rail「帮助」/
   * rail「个人信息」/ `openAiSettings` 这些锚点进来时**根本不经过它**：内容面已经换成
   * 那一节，导航却还停在最左边，`aria-current="page"` 那条选中态整个画在窗口外
   * （实测 375：当前项落在文档 x `631..737`，窗口只到 `x=315`）。
   *
   * 判据在 `apps/web/tests/settings-nav-reveal.spec.tsx`（先红后绿，记的是"滚的是谁"）。
   */
  useEffect(() => {
    navRef.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [active]);
  return (
    <nav ref={navRef} className="ht-settings__nav" aria-label={t('web.shell.views.settings')}>
      {SETTINGS_NAV_ITEMS.map((item) => (
        <button key={item.id} type="button" className="ht-settings__nav-link"
          data-group-start={'startsGroup' in item || undefined}
          aria-current={active === item.id ? 'page' : undefined}
          aria-controls={item.id} onClick={() => onSelect(item.id)}>
          {/* svg 对读屏隐藏：可访问名是 label 文字，图标只帮眼睛定位。 */}
          <item.icon size={ICON_SIZE.sm} aria-hidden="true" />
          <span>{t(item.labelKey)}</span>
        </button>
      ))}
    </nav>
  );
}

/**
 * 退场收尾的有界兜底，相对**计算样式里那条退场动画的时长**的余量（毫秒）。
 *
 * 时长本身不许出现在这里 —— 它只住在 `tokens.css`（`duration.exit`），
 * 下面读的是 `getComputedStyle(...).animationDuration`。这个常量只回答另一个
 * 问题："动画声明了却没跑完"最坏再多等一拍才允许放弃等待。同形状的先例与
 * 它治的症状在 `apps/web/src/boot-splash.ts` 的文件头。
 */
const SHEET_EXIT_SLACK_MS = 120;

/** 应用图标色样独立于界面主色。 */
const ACCENT_SWATCH: Record<AppIcon, string> = {
  default: 'var(--ht-blue-600)',
  emerald: 'var(--ht-emerald-600)',
  sky: 'var(--ht-sky-600)',
  amber: 'var(--ht-amber-600)',
};

export function App(): React.JSX.Element {
  const { t, locale } = useI18n();
  /**
   * 明暗是**三态**（亮 / 暗 / 跟随系统），预设是表面色系（R13b）。
   * 两者都是设备属性（ADR-0085）：写本机、零 op。
   */
  const [themeMode, setThemeMode] = useState<ThemeMode>(resolveInitialThemeMode);
  const [library, setLibrary] = useState(loadAppearance);
  const [appearanceError, setAppearanceError] = useState(false);
  const appearance = library.current;
  /**
   * 应用图标（设备属性，ADR-0085：写本机、零 op）。Web 的等价物是动态换 favicon
   * （见 `lib/app-icon.ts` 文件头：装进系统的图标 Web 改不了，只有标签页图标能换）。
   */
  const [appIcon, setAppIconState] = useState<AppIcon>(loadAppIcon);
  const setAppIcon = useCallback((value: AppIcon) => {
    setAppIconState(value);
    saveAppIcon(value);
  }, []);
  /**
   * 本地应用锁（#61，设备属性、零 op）。`appLockEnabled` 决定要不要在启动时挂锁屏；
   * `locked` 是本次会话的开关 —— 冷启动时若已开启则初始为 locked。
   */
  const [appLockEnabled, setAppLockEnabled] = useState<boolean>(isAppLockEnabled);
  const [locked, setLocked] = useState<boolean>(() => isAppLockEnabled());
  const handleAppLockEnabledChange = useCallback((value: boolean) => {
    setAppLockEnabled(value);
    if (!value) setLocked(false);
  }, []);
  const lockNow = useCallback(() => {
    setLocked(true);
  }, []);
  /**
   * 行着色三态（**只有清单图标着色**，产品拍板 2026-11-08）。
   * 设备属性（ADR-0085）：写本机、**零 op** —— 改它不产生任何一条 op。
   */
  const [rowColorMode, setRowColorMode] = useState<RowColorMode>(loadRowColorMode);
  const store = useTaskStore();
  const projects = useProjectStore();
  /**
   * 🔴 `useShallow` 不是优化，**是必需的**。
   *
   * zustand v5 底层是 `useSyncExternalStore`，它要求 selector 的结果
   * **引用稳定**：同一个 state 连续调两次必须返回同一个值。
   * 而 `selectVisibleTasks` 返回 `alive.filter(...)`（新数组）、
   * `selectQuadrantCounts` 返回新对象 —— 每次都是新引用。
   *
   * 后果不是"多渲染几次"，而是 **React 判定快照一直在变、无限重渲染**，
   * 直接抛 `Maximum update depth exceeded`：**整个 `<App />` 挂不起来。**
   *
   * 这个 bug 藏了很久，因为**从来没有任何测试挂载过整个 App** ——
   * 直到真实用户旅程测试第一次去挂它。典型的"每一段都绿、接起来断"。
   */
  const syncAccountId = useSyncStore(useShallow((s) => s.accountId));
  const visible = useTaskStore(useShallow((s) => selectVisibleTasks(s, syncAccountId)));
  /**
   * 详情面的**选中态**（W1）。它住 `@heyta/app-host`，web 只有这一行胶水。
   *
   * 🔴 为什么不是 `useState`：选中要能跨视图（列表 / 日历 / 四象限 / 时间线 /
   * 搜索 / 回收站是同一批任务），而各视图各存一份的结果就是"从搜索点进一条、
   * 切回日历，选中丢了；而在习惯页它又是另一套回落规则"。
   * 此前它确实散成三份：web 任务侧**根本没有**（行体不可点）、
   * web 习惯侧一个 `useState`、移动端任务侧另一个 `useState`。
   *
   * ⚠️ 返回的是**原始值**，所以不需要 `useShallow` —— 上面那段"引用稳定"
   * 的教训对它同样成立，只是它天然满足。
   */
  const selectedTaskId = useSelected('task');
  /**
   * 窄档 / 栏被收起时那只「任务详情」对话框开着没有。
   *
   * 🔴 状态住在这里（而不是 `openTask` 旁边）：`openTask` 要读 `taskPaneWillShow`
   * 才能决定"选中就够"还是"还得开对话框"，而那一枚布尔在下面才定义得出来
   * （它依赖 `detailColumnShown` 与 `contentView`）。声明顺序跟着依赖走。
   */
  const [detailDialogOpen, setDetailDialogOpen] = useState(false);
  const [allBoard, setAllBoard] = useState(() => {
    try {
      return localStorage.getItem('heyta.lastView') === 'kanban' || localStorage.getItem('heyta.tasks.board') === '1';
    } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('heyta.tasks.board', allBoard ? '1' : '0'); } catch { /* session only */ }
  }, [allBoard]);
  const [view, setView] = useState<ViewKey>(() => {
    try {
      const saved = localStorage.getItem('heyta.lastView');
      const restorable: readonly ViewKey[] = [
        'tasks',
        'calendar',
        'quadrant',
        'habits',
        'focus',
        'timeline',
        'growth',
        'notes',
        'countdown',
      ];
      return saved !== null && restorable.includes(saved as ViewKey) ? (saved as ViewKey) : 'tasks';
    } catch {
      return 'tasks';
    }
  });
  useEffect(() => {
    const restorable: readonly ViewKey[] = [
      'tasks',
      'calendar',
      'quadrant',
      'habits',
      'focus',
      'timeline',
      'growth',
      'notes',
      'countdown',
    ];
    if (!restorable.includes(view)) return;
    try {
      localStorage.setItem('heyta.lastView', view);
    } catch {
      // 隐私模式下忽略存储失败。
    }
  }, [view]);
  /**
   * 已启用的功能模块（**设备本地**，见 `features/shell/modules.ts`）。
   *
   * 🔴 它是"左侧按钮尽可能少"的机制：默认只显示开启的模块，
   * 其余的**不在 rail 上存在**，要用的去设置 → 功能模块里打开。
   */
  const [enabledModules, setEnabledModules] = useState<ReadonlySet<ShellModuleKey>>(
    loadEnabledModules,
  );

  /**
   * 智能清单的显示 / 排序（**设备本地**，见 `features/shell/smart-list-pref.ts`）。
   * 判断在 `@heyta/domain` 的 `smart-list.ts`；这里只持有状态与落盘。
   */
  const [smartListConfig, setSmartListConfig] = useState<SmartListConfig>(loadSmartListConfig);
  const [savedFiltersCount, setSavedFiltersCount] = useState<number>(
    () => loadSavedFilters().length,
  );
  /** 通知的行为默认值（设备本地，见 `features/reminders/notification-defaults-pref.ts`）。 */
  const [notificationDefaults, setNotificationDefaults] = useState<NotificationDefaults>(
    loadNotificationDefaults,
  );

  /**
   * 账号邮箱（头像的首字母）。
   *
   * 用 `useShallow` 只订阅这一个字段：整店订阅会让**每一次同步状态变化**
   * 都重渲染整个 `<App />`（那棵树很大，而同步状态变得很频繁）。
   */
  const syncEmail = useSyncStore(useShallow((s) => s.email));
  /**
   * 未登录判据：**有没有令牌**（与旧顶栏登录按钮同一判据 —— 令牌才是
   * "能不能同步"的决定字段，界面状态会撒谎）。它决定账号区要不要渲染
   * 注册/登录的紧凑入口。
   */
  const syncNeedsSignIn = useSyncStore((s) => !hasSyncSession(s.baseUrl, s.token));
  /** 账号组统一门槛：四个账号能力共享一个登录入口，避免未登录时重复渲染四张卡。 */
  const accountNeedsSignIn = syncNeedsSignIn;
  /**
   * 同步服务器地址 —— **托管 AI 的端点从它派生**（不落盘，见 `withManagedEndpoint`）。
   * 与上面三条同一条纪律：`useShallow` 只订这一个字段。
   */
  const syncBaseUrl = useSyncStore(useShallow((s) => s.baseUrl));

  /**
   * 范围列的**计数**（滴答同款：今天 13 / 收集箱 17）。
   * 🔴 计数判据 = 领域的 `filterTasks`（与列表渲染同一条代码路径）——
   * 这里**不重写一个"大概数"**，否则计数和点进去看到的条数会对不上。
   */
  const agenda = useMemo(() => importedAgenda(store.entities.calendarEvents, store.now),
    [store.entities.calendarEvents, store.now]);
  const schedule = useMemo(() => {
    const kind = store.filter.kind;
    if (kind === 'next7Days') return agenda.days;
    const day = kind === 'today' ? agenda.today : kind === 'tomorrow' ? agenda.tomorrow : undefined;
    return new Map([...agenda.days].filter(([date]) => date === day));
  }, [agenda, store.filter.kind]);
  const showAllTasks = !isInboxFilter(store.primaryScope);
  useEffect(() => {
    try { localStorage.setItem('heyta.tasks.scope', showAllTasks ? 'all' : 'inbox'); } catch { /* 仅本次会话 */ }
  }, [showAllTasks]);

  const navCounts = useMemo(() => {
    const tasks = Object.values(store.entities.tasks);
    const count = (filter: TaskFilter): number =>
      // `tags` 与列表那一侧传的是同一份（`filterTasks` 的标签支靠它解析合并别名）；
      // 只给列表不给计数，侧栏就会出现"标签写 3、点进去 5"的读数。
      filterTasks(tasks, filter, {
        now: store.now,
        tags: store.entities.tags,
        currentUserId: syncAccountId,
      }).length;
    return {
      all: count(ALL_TASKS_FILTER),
      inbox: count(INBOX_FILTER),
      today: count({ kind: 'today' }) + (agenda.days.get(agenda.today)?.length ?? 0),
      tomorrow: count({ kind: 'tomorrow' }) + (agenda.days.get(agenda.tomorrow)?.length ?? 0),
      next7Days: count({ kind: 'next7Days' }) + agenda.next7Days,
      assignedToMe: count({ kind: 'assignedToMe' }),
      completed: count({ kind: 'completed' }),
      abandoned: count({ kind: 'abandoned' }),
    };
  }, [store.entities.tasks, store.entities.tags, store.now, syncAccountId, agenda]);

  const smartListCounts = useMemo<Partial<Readonly<Record<SmartListKey, number>>>>(() => {
    const liveTagsCount = Object.values(store.entities.tags).filter(
      (tag) => tag.deletedAt === undefined && tag.mergedInto === undefined,
    ).length;
    const trashCount = toTrashItems({
      tasks: Object.values(store.entities.tasks),
      notes: Object.values(store.entities.notes),
      projects: Object.values(store.entities.projects),
      habits: Object.values(store.entities.habits),
    }).length;
    return {
      today: navCounts.today,
      tomorrow: navCounts.tomorrow,
      next7Days: navCounts.next7Days,
      assignedToMe: navCounts.assignedToMe,
      all: showAllTasks ? navCounts.all : navCounts.inbox,
      tags: liveTagsCount,
      filters: savedFiltersCount,
      completed: navCounts.completed,
      abandoned: navCounts.abandoned,
      trash: trashCount,
    };
  }, [
    navCounts,
    showAllTasks,
    savedFiltersCount,
    store.entities.habits,
    store.entities.notes,
    store.entities.projects,
    store.entities.tags,
    store.entities.tasks,
  ]);

  const visibleSmartSet = useMemo(
    () => new Set(visibleSmartListKeys(smartListConfig, smartListCounts)),
    [smartListConfig, smartListCounts],
  );

  /**
   * 智能清单渲染顺序 = 用户配置的顺序，且只留可见项（#18，支持三态显隐）。
   * 词表 / 归并在 `@heyta/domain` 的 `smart-list.ts`；这里只做 key → NavEntry 的映射。
   */
  const visiblePrimaryNav = useMemo(() => {
    const byKey = new Map<string, (typeof PRIMARY_NAV)[number]>();
    for (const entry of PRIMARY_NAV) byKey.set(entry.filter.kind, entry);
    for (const entry of OPTIONAL_PRIMARY_NAV) byKey.set(entry.filter.kind, entry);
    const ordered: (typeof PRIMARY_NAV)[number][] = [];
    for (const key of visibleSmartListKeys(smartListConfig, smartListCounts)) {
      const entry = byKey.get(key);
      if (entry !== undefined) ordered.push(key === 'all' && showAllTasks
        ? { ...entry, filter: ALL_TASKS_FILTER, labelKey: 'web.shell.nav.allTasks' } : entry);
    }
    return ordered;
  }, [smartListConfig, smartListCounts, showAllTasks]);

  /**
   * 任务列表的**日期分组头**（滴答同款：`已过期 / 今天, 周一 / 9月30日, 周三 / 无截止时间`）。
   *
   * 🔴 归属规则在领域的 `groupTasksByDate`（与 `sectionTasks` 同层的产品语义），
   * 措辞在 `features/tasks/date-groups.ts` —— 本组件只消费。
   *
   * 「已完成」与「已放弃」筛选**不分组**（滴答的已完成/已放弃也是平铺）：完成/放弃时间不是截止时间，
   * 且 `groupTasksByDate` 会先走 `visibleTasks` 滤除已放弃项。
   */
  const dateGroups: readonly TaskDateGroup[] | undefined = useMemo(() => {
    if (store.filter.kind === 'completed' || store.filter.kind === 'abandoned') return undefined;
    const groups = [...groupTasksByDate(visible, { now: store.now })];
    for (const date of schedule.keys()) {
      if (!groups.some(group => group.date === date)) groups.push({ kind: 'date', date, tasks: [] });
    }
    if (schedule.size) groups.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
    return groups;
  }, [visible, store.now, store.filter.kind, schedule]);

  /**
   * 清单内分组（C，ADR-0091）：看某清单且该清单有分组时，按 `SECTION` 分节（取代日期分组）。
   * 归属 / 排序 / 悬空归未分组全在 `@heyta/domain` 的 `groupTasksBySection`，这里只消费。
   */
  const sectionsRaw = useTaskStore((s) => s.entities.sections);
  const sectionGroups = useMemo(() => {
    if (store.filter.kind !== 'project') return undefined;
    const pid = store.filter.projectId;
    const secs = Object.values(sectionsRaw);
    if (!secs.some((sec) => sec.projectId === pid && sec.deletedAt === undefined)) return undefined;
    return groupTasksBySection(visible, secs, pid);
  }, [visible, sectionsRaw, store.filter]);

  /**
   * 分组头上的「顺延」：把逾期组里的每一条推到今天。
   *
   * 🔴 语义（推到哪、保留时刻、幂等边界）在 `app-host` 的 `postponeToToday`，
   * 这里只**逐条转交**。逐条 = 每条任务一条 op —— 它们是**互相独立的意图**
   *（每条任务自己的日期历史），不是"一次拖放写两个字段"那种单实体复合意图
   *（§3.4 反对的是后者）。
   *
   * 串行 `await`（不 `Promise.all`）：op-log 引擎的向量时钟按派发序递增，
   * 并发派发会让 op 顺序不确定 —— 顺序在此处没有业务含义，但**确定的顺序**
   * 让两台设备回放后的结果可对账。
   */
  const [postponingOverdue, setPostponingOverdue] = useState(false);
  const postponeOverdueGroup = useCallback(
    async (group: TaskDateGroup) => {
      setPostponingOverdue(true);
      try {
        for (const task of group.tasks) {
          await useTaskStore.getState().postponeToToday(task.id);
        }
      } finally {
        setPostponingOverdue(false);
      }
    },
    [],
  );

  /**
   * 任务批量选择是一个短暂的视图态：不进 op-log、不跨设备同步。
   * 真正的批量写入由 app-host 生成一条 BATCH op，列表这里只负责选择与反馈。
   */
  const [boardOpen,setBoardOpen]=useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [hiddenFields, setHiddenFields] = useState<string[]>(() => {
    try {
      const value = JSON.parse(localStorage.getItem('heyta.task.hidden') ?? '[]');
      return Array.isArray(value) ? value.filter((key) => typeof key === 'string') : [];
    } catch { return []; }
  });
  function setTaskFields(next: string[]) {
    setHiddenFields(next);
    try { localStorage.setItem('heyta.task.hidden', JSON.stringify(next)); } catch { /* session only */ }
  }
  const shownFields = useMemo(() => visibleTaskFields(hiddenFields), [hiddenFields]);
  const [bulkSelecting, setBulkSelecting] = useState(false);
  /**
   * 页头那枚 `⋯`（2026-11-02）。
   *
   * 🔴 它存在的理由是**减法**：在这之前页头平铺着 9 个可交互控件
   * （分享 / 选择任务 / 完成 / 重复警告 / 撤销 / 排序标签 / 排序下拉 / 助手 / 详情开关），
   * 而且排序那个还是 `12px 文字 + 44px 原生 select` 的混合体、空列表时整个消失。
   * 一个功能一个控件的界面，每加一个功能就必然更乱 —— 收进这一枚之后，
   * 页头右侧只剩「图标按钮 + ⋯」，加功能不再改变页头形状。
   */
  const [taskMenuOpen, setTaskMenuOpen] = useState(false);
  /**
   * R8 标签管理浮层（B 包）。**视图层的一枚入口**，而作用域是全局
   * （它改的是标签表，与"当前选中哪一条"无关）—— 入口表的 `manageTags` 那一行。
   * 它不做成新的 `ViewKey`：那会连带三处登记（选中立场 / 键盘光标 / rail 期望表），
   * 而这一面的粒度是"一次操作"，不是"一屏"。
   */
  const [tagsManagerOpen, setTagsManagerOpen] = useState(false);
  const taskMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const selectedRows = bulkSelecting ? visible.filter(task => selectedTaskIds.has(task.id)) : [];
  const selectedHasRepeat = useMemo(
    () => [...selectedTaskIds].some((id) => store.entities.tasks[id]?.repeatRule !== undefined),
    [selectedTaskIds, store.entities.tasks],
  );
  const [bulkError, setBulkError] = useState<string | undefined>(undefined);
  /**
   * ⌘Z / ⇧⌘Z 没做成时那一句（R19）。
   *
   * 只放 **key**，不放翻译好的字符串：语言一换它要跟着换，而
   * `historyNoticeFor()` 已经决定了"这一档该说哪句/什么都不说"。
   * 成功与空栈都不会进这里（见 `lib/feedback/history-notice.ts` 的三条产品决定）。
   */
  const [historyNotice, setHistoryNotice] = useState<MessageKey | undefined>(undefined);
  /**
   * 删除之后那一条**可撤销回执**（全局 UX 线 P3）。
   *
   * 🔴 时长、能不能暂停、失败留不留 —— 都不在这一格，归 `@heyta/ui` 的
   * `receiptTimingOf()` 与 `UndoReceipt`。这里原来有一枚
   * `useEffect(() => window.setTimeout(…, 5000))` 配一个裸 `<button>`：
   * 5 秒、没有暂停、没有 `aria-live`，而且 `void action.run()` 把**撤销失败整个咽掉**。
   * 那枚 effect 已经删掉了 —— **不许再写回来**，写回来就是表外的第二份裁决。
   *
   * 一屏只留一格：新的动作覆盖旧的。这不丢承诺 —— 上一条删除的对象还在回收站里，
   * 从回收站照样能恢复；两条回执叠在页头那一行才是把布局挤给第二次错误。
   */
  const [undoAction, setUndoAction] = useState<
    { readonly label: string; readonly run: () => Promise<void> } | undefined
  >(undefined);
  /**
   * 共享清单对话框（ADR-0062 W4）：当前停在的清单 + 它的 share id（可空 = 还没共享，
   * 对话框会先走 PIPL 同意模态再创建）。关掉即卸载 —— 密钥状态不常驻内存。
   */
  const [shareDialog, setShareDialog] = useState<{ projectId: string; shareId?: string } | undefined>(undefined);

  useEffect(() => {
    const alive = new Set(
      Object.values(store.entities.tasks)
        .filter((task) => task.deletedAt === undefined)
        .map((task) => task.id),
    );
    setSelectedTaskIds((previous) => {
      const next = new Set([...previous].filter((id) => alive.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [store.entities.tasks]);

  const toggleBulkSelection = useCallback((taskId: string) => {
    setSelectedTaskIds((previous) => {
      const next = new Set(previous);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }, []);

  const clearBulkSelection = useCallback(() => {
    setSelectedTaskIds(new Set());
    setBulkSelecting(false);
    setBulkError(undefined);
  }, []);

  // 选择态是一个短暂的编辑模式。Esc 必须是全局可预测的退出路径，
  // 即使焦点当前在批量工具栏的 select 或按钮上也能收起它。
  useEffect(() => {
    if (!bulkSelecting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      // 弹出的选择器先处理返回，下一次 Esc 才退出批量模式。
      if (document.querySelector('[data-testid="bulk-move"][aria-expanded="true"]')) return;
      event.preventDefault();
      clearBulkSelection();
    };
    // Capture before react-native-web controls can consume the event. This keeps
    // Escape predictable even when focus sits inside the bulk toolbar.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [bulkSelecting, clearBulkSelection]);

  /**
   * ⌘Z / ⇧⌘Z：撤销与重做（R19）。
   *
   * ## 为什么这件事值得做
   *
   * 撤销 = 反向 op，是 op-log 架构**免费送**的能力（引擎早就有 `undo()`），
   * 而 web 壳此前只把它做成"删除后 5 秒回执"。用户按 ⌘Z 没有任何反应 ——
   * 一个到手的能力只送了一半。
   *
   * ## 三条约束（每一条都是"不做就会坏"的那种）
   *
   * 1. **挂捕获阶段**（§7 第 80 条）：RNW 输入框在 keydown 上无条件
   *    `stopPropagation()`，挂冒泡阶段的话这条快捷键**从来按不通**，而单测全绿。
   * 2. **在可编辑目标里让路**：输入框里的 ⌘Z 是**文本撤销**，抢过来会把用户
   *    刚打的字整段撤掉（而浏览器原生撤销栈也一起乱了）。判据是
   *    `isEditableTarget()`，不是"焦点在不在 App 里"。
   * 3. **成功不弹、空栈不弹**（见 `history-notice.ts`）：这一条决定的是
   *    用户会不会觉得"按了一下弹个东西"很烦。
   *
   * ⚠️ `preventDefault()` 只在**真的要处理时**调：空栈时也不吞掉事件，
   *    否则输入框之外的浏览器默认行为（比如某些平台的"重开标签页撤销"）会被莫名拦掉。
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // ⌘Z（macOS）/ Ctrl+Z（Windows·Linux）。⇧ 变体是重做，也收 ⌘Y。
      const modifier = event.metaKey || event.ctrlKey;
      if (!modifier || event.altKey) return;
      const key = event.key.toLowerCase();
      const isUndo = key === 'z' && !event.shiftKey;
      const isRedo = (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey);
      if (!isUndo && !isRedo) return;
      if (isEditableTarget(event.target)) return;

      event.preventDefault();
      const run = isRedo ? redoLast : undoLast;
      void run()
        .then((outcome) => {
          setHistoryNotice(historyNoticeFor(outcome));
        })
        .catch(() => {
          /**
           * 引擎没就绪 / 存储写不进去 —— **保持沉默**。
           *
           * 现有词表没有一句对得上这个症状：`skip*` 那六句说的是"这一类本来就不能撤"，
           * 而这里是"能撤、但这次没写进去"。借一句贴上去是**说错话**，比不说更糟
           * （同 `TaskActionFailureCode` 的取舍：上游分不出原因时，界面不要假装分出来了）。
           *
           * 真要给它配文案，得先在引擎侧把这几种失败分开 —— 那是另一件事。
           */
        });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  /** 那一条失败说明自己消失（4s），不需要用户手动关。 */
  useEffect(() => {
    if (historyNotice === undefined) return;
    const timer = window.setTimeout(() => { setHistoryNotice(undefined); }, 4000);
    return () => { window.clearTimeout(timer); };
  }, [historyNotice]);

  const runBulkAction = useCallback(
    async (kind: 'complete' | 'delete' | 'move', projectId?: string) => {
      const ids = [...selectedTaskIds];
      if (ids.length === 0) return;
      setBulkError(undefined);
      try {
        if (kind === 'complete') {
          await useTaskStore.getState().bulkSetCompleted(ids, true);
        } else if (kind === 'delete') {
          await useTaskStore.getState().bulkDeleteTask(ids);
          setUndoAction({
            // 🔴 正文自带条数（P3 判据 a）：`web.shell.bulk.undo` 那句"撤销本次批量操作"
            //    不告诉用户撤销的是哪一次、几条，而批量回执的全部意义就是那个数。
            label: t('web.feedback.undo.tasks', { count: ids.length }),
            run: () => useTaskStore.getState().bulkRestoreTask(ids),
          });
        } else {
          await useTaskStore.getState().bulkMoveToProject(ids, projectId);
        }
        clearBulkSelection();
      } catch (error) {
        setBulkError(error instanceof Error ? error.message : String(error));
      }
    },
    [clearBulkSelection, selectedTaskIds, t],
  );

  /**
   * 批量「换清单」的目的地可用性（ADR-0067 补二的**界面那一半**，判据在 app-host）。
   *
   * 🔴 只要选中的里面有一条撞门，这个目的地就整批灰掉：批量动作没有"半批成功"这种
   * 形状（点了之后一半成功一半抛错，等于悄悄丢一半），所以判据是 any 而不是 all。
   */
  const bulkMoveBlocked = (destination: string | undefined): boolean =>
    [...selectedTaskIds].some((taskId) => moveBlockedForTask(taskId, destination));
  const bulkMoveNowhere =
    bulkMoveBlocked(undefined) && projects.projects.every((project) => bulkMoveBlocked(project.id));

  /**
   * 设置浮层要**落在哪一节**（`help` / `profile` / `sync`），`undefined` = 不定位。
   *
   * 🔴 2026-10-06（H9 第 3 刀）把 `scrollToHelp`、`scrollToProfile` 两枚 boolean
   * 和新加的 `sync` 收成**一份**：那是同一条规则的三份拷贝（"切到设置之后滚到
   * 某一节，必须等 `view` 真的变了才滚"），第三份一旦写出来，前两份就会开始漂移。
   * 消费点见下面的 effect。
   */
  const [settingsAnchor, setSettingsAnchor] = useState<SettingsAnchor | undefined>(undefined);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('settings-group-appearance');
  /**
   * 🔴 落在哪一组由**锚点表**说了算（`SETTINGS_ANCHORS[...].section`），
   * 不再用 `` `settings-group-${settingsAnchor}` `` 拼。拼的写法依赖"锚点名 == 分组名后缀"
   * 这条隐含约定，而七组同构之后它已经不成立：「同步」的锚点落进「数据与同步」
   * （`settings-group-data`）。拼出来的 `settings-group-sync` 会是一个**合法但不在左栏里**
   * 的 id ⇒ 每一节都 `hidden` ⇒ 用户看到一张空白设置页，而 TS 一个字都不会说。
   * 类型上 `SettingsAnchorSection` 是 `SettingsSectionId` 的子集，所以表里写错就编译红。
   */
  const activeSettingsSection: SettingsSectionId = settingsAnchor
    ? SETTINGS_ANCHORS[settingsAnchor].section : settingsSection;
  /** 设置 surface 的内容模式；个人中心与设置共用同一层，不再各造一套浮层。 */
  const [secondaryAccountSurface, setSecondaryAccountSurface] = useState<'settings' | 'profile'>('settings');
  /** 从个人中心进入设置时，保留一条回到个人中心的路径。 */
  const [settingsReturnSurface, setSettingsReturnSurface] = useState<'profile' | undefined>(undefined);

  /**
   * 组头折叠：**哪些组现在被收起**。
   *
   * 🔴 刻意**只在内存里**，不落盘、不进 op-log。组键就是日期
   * （`date-2026-10-01`），把"今天收起了"写进磁盘等于攒一堆**永远不会再命中**
   * 的键；而折叠是一屏的阅读偏好，不是一个用户意图（§3.4：op-log 装意图）。
   * 与「顺延」同理，它也**不跨设备**——两台设备各看各的。
   */
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggleGroupCollapsed = useCallback((key: string) => {
    setCollapsedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  /**
   * 任务列表的**排序口径**（设备本地，见 `features/tasks/sort-pref.ts`）。
   *
   * 🔴 这里只存**选哪一档**，不存"怎么排"：判据全在领域的 `sortTasks`，
   * `TaskList` 把它透传给共享层。壳自己写一条比较函数就是第二套裁决标准
   * —— mobile 与 web 会排出两个不同的顺序（AGENTS §3.5）。
   */
  const [taskSort, setTaskSort] = useState<TaskSortKey>(loadTaskSort);
  const [projectSortRevision, setProjectSortRevision] = useState(0);
  const projectSortId = store.filter.kind === 'project' ? store.filter.projectId : undefined;
  const effectiveTaskSort = useMemo(
    () => (projectSortId === undefined ? taskSort : loadProjectTaskSort(projectSortId) ?? taskSort),
    [projectSortId, projectSortRevision, taskSort],
  );
  /**
   * R4①：**当前是不是「手动拖拽」档**。
   *
   * ⚠️ 它只决定"要不要建拖放范围"，**不写任何数据** —— 切到这一档时 op-log 条数
   * 不变（判据见 `docs/plans/package-b-2026-11.md`：`display → manual → display` 来回切 = 0 条）。
   * 没排过序的任务靠领域层的合成键（`MANUAL_ORDER_FALLBACK_BASE + createdAt`）排序，
   * 所以**不需要"切档时归位"那一轮 N 条写入**。
   */
  const manualSortActive = effectiveTaskSort === 'manual';
  const activeWorkspaceDropElRef = useRef<HTMLElement | null>(null);
  const clearWorkspaceDropOver = useCallback(() => {
    if (activeWorkspaceDropElRef.current !== null) {
      activeWorkspaceDropElRef.current.removeAttribute('data-workspace-drop-over');
      activeWorkspaceDropElRef.current = null;
    }
  }, []);
  const handleAppDragOver = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      const types = Array.from(event.dataTransfer.types ?? []);
      if (!types.includes(TASK_DRAG_MIME) && !types.includes('text/plain')) return;
      const drop = resolveWorkspaceDropTarget(
        event.target,
        toLocalDate(useTaskStore.getState().now),
        useCalendarViewStore.getState().cursor,
      );
      if (drop === undefined) {
        clearWorkspaceDropOver();
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (activeWorkspaceDropElRef.current !== drop.element) {
        clearWorkspaceDropOver();
        drop.element.setAttribute('data-workspace-drop-over', 'true');
        activeWorkspaceDropElRef.current = drop.element;
      }
    },
    [clearWorkspaceDropOver],
  );
  const handleAppDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      clearWorkspaceDropOver();
      const rawTaskId =
        event.dataTransfer.getData(TASK_DRAG_MIME) ||
        event.dataTransfer.getData('text/plain');
      const taskId = rawTaskId.trim();
      if (taskId === '' || useTaskStore.getState().entities.tasks[taskId] === undefined) return;
      const drop = resolveWorkspaceDropTarget(
        event.target,
        toLocalDate(useTaskStore.getState().now),
        useCalendarViewStore.getState().cursor,
      );
      if (drop === undefined) return;
      event.preventDefault();
      void executeWorkspaceTaskDrop(taskId, drop);
    },
    [clearWorkspaceDropOver],
  );
  /** 行外面那一层（手动档走 dnd-kit；其余档位提供跨工作区原生拖拽包装）。 */
  const manualRowWrapper = useMemo(
    () =>
      manualSortActive
        ? makeManualSortRowWrapper()
        : (row: SharedTaskRow, node: React.ReactNode) => (
            <div
              className="ht-row__universal-drag"
              draggable
              data-testid={`task-draggable-${row.id}`}
              data-drag-task-id={row.id}
              onDragStart={(event) => {
                event.dataTransfer.setData(TASK_DRAG_MIME, row.id);
                event.dataTransfer.setData('text/plain', row.id);
                event.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={clearWorkspaceDropOver}
            >
              {node}
            </div>
          ),
    [clearWorkspaceDropOver, manualSortActive],
  );
  const changeTaskSort = useCallback((next: TaskSortKey) => {
    const currentFilter = useTaskStore.getState().filter;
    if (currentFilter.kind === 'project') {
      saveProjectTaskSort(currentFilter.projectId, next);
      setProjectSortRevision((value) => value + 1);
    } else {
      setTaskSort(next);
      saveTaskSort(next);
    }
  }, []);

  /**
   * 全局搜索浮层的查询词。
   *
   * 🔴 2026-10-01：入口**只剩 rail 上那个放大镜**（产品负责人：「搜索这个地方
   * 应该有左边那个侧边栏按钮就够了，不需要有另外的按钮了」）。顶栏那个输入框
   * 已删除 —— 它不是"多一个入口"，是**同屏两个都能打搜索词的框**，用户得先回答
   * "我该在哪个里打字"，而两个框的结果还不是一回事。
   *
   * ⚠️ mobile 任务页那个输入框**不是搜索**，是当前列表的筛选（词不进这个浮层），
   * 它复用 `web.shell.search.*` 那三条词条 —— 那些词条因此不是死词条，别删。
   */
  const [searchQuery, setSearchQuery] = useState('');

  /**
   * 命令面板 / 快捷键一览（覆盖图谱 #6 / #7）。
   *
   * 两者共用一个非模态浮层，`mode` 决定画动作清单还是快捷键一览。
   * 🔴 `⌘K` **仍然是搜索**（现有判据锁死，且它是键盘用户找搜索的第一反应）；
   *    命令面板另给 `⌘⇧P` 并列 —— 不覆盖既有行为，只是多一个入口。
   */
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<'commands' | 'shortcuts'>('commands');

  /**
   * G-11：**首启必须问过用户**。
   *
   * 🔴 判据是"这台设备从没作过决定"，不是"今天第一次打开"：
   *   · 点过「同意」的人不该再被打扰；
   *   · 点过「只用本机」的人**也是作过决定**（那是一条完整的产品选择，不是"没决定"），
   *     所以同样不再弹 —— 他要改可以去设置页撤回；
   *   · 撤回之后状态被清回"没问过"，下一次冷启动会重新问 —— 这是 `revoke()` 的
   *     预期后果，不是 bug（PIPL 第 15 条要求撤回后还能重新给一次选择的机会）。
   *
   * ⚠️ 空依赖：每次挂载问一次。`StrictMode` 下 effect 跑两遍，但 `openSheet`
   *    只是把同一个 `open: true` 写进去，幂等，不会叠两层浮层。
   */
  useEffect(() => {
    // 判定与动作都在共享入口里：`/admin` 走独立启动路径（ADR-0078），
    // 它不经过 `App()`，但同样要问这一层。
    armFirstLaunchConsent();
  }, []);

  /**
   * 落地页的「登录」带 `?signin` 进来时，**直接把认证面板打开**。
   *
   * 只在挂载时看一次：用户手动关掉面板之后地址还在，但"每次重渲染都抢回来"不是
   * 我们要的行为（刷新才重新打开，是可预期的）。消化点为什么在壳而不在 `AuthPanel`，
   * 理由写在 `lib/auth-deep-link.ts` 文件头。
   *
   * 🔴 但**不在首启隐私浮层还等着回答的时候叠上去**。两个模态同屏的样子是
   * "登录表单被一张卡片盖住一半"，读起来就是界面坏了（2026-10-03 线上截图实测到的
   * 正是这个，而它是我这次改动**新引入**的：以前那一层上面只有隐私面板）。
   * 判据用 `shouldAskOnFirstLaunch()` 而不是 store 里的 `open` —— 那一层是**上面那个
   * effect 在同一次提交的 effect 阶段**打开的，读状态的 hook 拿到的是渲染期的 `false`，
   * 于是"看着没开"而实际会开。深链的意图记住一次，等那一层落下再兑现。
   */
  useEffect(() => {
    if (!wantsSignInOnLoad()) return;
    /*
      🔴 2026-11-16（ADR-0086）：判定从"首启该不该问"改成"面板**此刻**开没开"。

      冷启动不再打开隐私面板，所以原来那条 `shouldAskOnFirstLaunch()` 分支会
      **永远为真**、然后订阅一个再也不会发生的"落下"事件 —— 深链的登录面板就永远不开。

      现在读的是 `getState()` 的当前值（不是渲染期快照，那正是原注释担心的时序问题）：
      面板真开着（例如用户刚在设置里点了隐私）才等它落下，否则立刻兑现意图。
    */
    // 🔴 ADR-0086 + 合规：登录深链落地 = 登录动作开始，先要求隐私决定（同意联网）再兑现登录面板。
    //   未决时 requireNetworkConsent 会打开 privacy-consent 面板并返回 false，等它落下再 openSignIn。
    if (!requireNetworkConsent()) {
      const unsubscribe = usePrivacyStore.subscribe((state) => {
        if (state.open) return;
        unsubscribe();
        useSyncStore.getState().openSignIn();
      });
      return () => {
        unsubscribe();
      };
    }
    useSyncStore.getState().openSignIn();
  }, []);

  const [aiSettings, setAiSettings] = useState(loadAiSettings);
  /**
   * 🔴 **交给各 AI 面板的是"生效的那一份" routing，不是落盘那一份。**
   *
   * `mode === 'managed'` 时它会在**构造这一刻**把当前同步服务器合成成托管端点
   * （`withManagedEndpoint` 的文件头说了端点为什么不落盘：用户会换服务器）。
   * 五个面板全从这一个变量拿，所以托管端点只可能有一处被注入 ——
   * 漏掉一处不会报错，只会让那个面板在托管档上不走代理。
   *
   * ⚠️ 非托管档时它是**同一个引用**（`withManagedEndpoint` 原样返回），
   * 自备档逐字不受影响。
   */
  const aiRouting = useMemo(
    () => withManagedEndpoint(normalizeRouteOrder(aiSettings.routing), syncBaseUrl),
    [aiSettings.routing, syncBaseUrl],
  );
  /**
   * AI 面板的「去设置」请求：切到设置页并**落在哪一块**。
   *
   * `undefined` = 用户自己点进来的，不做任何定位。侧栏/视图 tab 的点击
   * 会把它清掉 —— 否则"上次从估时面板跳到授权区块"这件事会粘住，
   * 下次从别处进设置页时页面自己滚一下，看起来像故障。
   */
  /**
   * 🔴 **设置是浮层，不是一路由** —— 所以必须记住"从哪个视图打开的"。
   *
   * 对照证据：滴答清单的设置是**从右侧滑出的浮层面板**，左 rail 与列表明明还在
   *（`docs/research/dida-capture/INTERFACE-NOTES.md` §11.5）。而我们此前把它做成
   * `ViewKey` 之一 —— **打开它会把内容区整个换掉**，下层就没了。
   *
   * 规律（同一节）：**次级表面里做的事都需要"回头看下面"**
   *（搜索时看列表、通知时看列表、设置时也看得到自己在哪个视图）；
   * **主视图之间切换不需要这种回头**，所以它们才留在应用内。
   */
  const [settingsBaseView, setSettingsBaseView] = useState<ViewKey>('tasks');
  useEffect(() => {
    // 只在**离开次级表面**时更新 —— 否则一进设置/搜索就把"从哪来"覆盖成它自己，
    // 关掉浮层时会"回到"浮层本身（关不掉）。
    if (view !== 'settings' && view !== 'search') setSettingsBaseView(view);
  }, [view]);

  /**
   * 关掉次级浮层（设置 / 搜索）—— **唯一**的出口实现。
   *
   * 🔴 三种关法（Esc / ✕ / 点 scrim）都必须走它。各写一份的直接后果是
   * "关回去的目标"与"焦点还给谁"会漂移成三份不同的行为 —— 而这种漂移
   * 用户看得见（从日历开的搜索，一次关回日历、一次关回任务）。
   *
   * 🔴 焦点必须**还回去**：键盘用户关掉浮层后不该被丢在 `<body>` 上
   *（下一次 Tab 会从页首重新开始，看起来像"页面跳了一下"）。
   * 触发器通常已经卸载（头像菜单点完就收起）⇒ 退回身份入口本身。
   */
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const settingsContentRef = useRef<HTMLDivElement>(null);
  // 切换分组先回到正文起点，随后由锚点定位到指定控件。
  useLayoutEffect(() => {
    if (settingsContentRef.current) settingsContentRef.current.scrollTop = 0;
  }, [activeSettingsSection]);
  const sheetReturnFocus = useRef<HTMLElement | null>(null);
  const [sheetExiting, setSheetExiting] = useState(false);
  const closeSecondarySurface = useCallback(() => {
    setSheetExiting(true);
  }, []);
  const finishSheetExit = useCallback(() => {
    setSheetExiting(false);
    setView(settingsBaseView);
    const back = sheetReturnFocus.current;
    sheetReturnFocus.current = null;
    // 🔴 `preventScroll`：还焦点 ≠ 还滚动位置。触发器（顶栏 composer / rail 按钮）住在
    // 列表**上方**，裸 `focus()` 会让浏览器把它滚进视野 —— 实测症状：从搜索里 ↵ 点开
    // 第 31 条（那一行确实被滚进来了），再按一次 ⌘K 关掉浮层，列表跳回顶部，
    // 刚导航到的位置被抹掉。两条出口都是"焦点回去、视图别动"，所以一起加。
    if (back?.isConnected === true) {
      back.focus({ preventScroll: true });
      return;
    }
    document
      .querySelector<HTMLElement>('[data-testid="account-menu-avatar"]')
      ?.focus({ preventScroll: true });
  }, [settingsBaseView]);

  /**
   * 🔴 退场的**收尾由状态机保证，不押在"动画会结束"上**。
   *
   * `closeSecondarySurface()` 是 Esc / ✕ / 点 scrim / ⌘K 共用的唯一出口，而它只把
   * 界面推进退场态；原来把它等回来的信号是设置那个节点的 `animationend`。
   * 押在那上面，有三类真实场景浮层**永远关不掉且不报错**：
   *   ① 系统关掉动画：`sheets.css` 在 `prefers-reduced-motion` 下给 `.ht-sheet`
   *      写 `animation: none`，那条规则与 `.ht-sheet--exiting` 同特异度且**排在它后面**
   *      ⇒ 后者被覆盖，事件一次都不来；
   *   ② 窗口不在前台：动画被创建却停在 `currentTime === 0` —— 2026-10-05 在
   *      WKWebView 上为启动遮罩实测到同一症状，出处与理由见 `boot-splash.ts`；
   *   ③ **搜索浮层压根不是那个节点**：它画的是 `.ht-search-overlay`，`sheetRef.current`
   *      在这条路上是 null ⇒ 从 rail 打开搜索后，Esc、⌘K、点 scrim 三种关法都收不了尾。
   *
   * 所以按**读得到的东西**分档，而不是按引擎猜：读不到一条正在跑的退场动画
   * （或页面不在前台）就直接收尾 —— 宁可没有淡出，也不能把界面盖住；读得到就等它，
   * 但等一条由计算样式推导出来的**有界**时间，`onAnimationEnd` 先到就照常由它收。
   */
  useEffect(() => {
    if (!sheetExiting) return;
    const node = sheetRef.current;
    const style = node === null ? null : getComputedStyle(node);
    const seconds = Number.parseFloat(style?.animationDuration ?? '');
    const waitsForAnimation =
      style !== null &&
      style.animationName !== '' &&
      style.animationName !== 'none' &&
      Number.isFinite(seconds) &&
      document.visibilityState === 'visible';
    if (!waitsForAnimation) {
      finishSheetExit();
      return;
    }
    const timer = window.setTimeout(finishSheetExit, seconds * 1000 + SHEET_EXIT_SLACK_MS);
    return () => window.clearTimeout(timer);
  }, [sheetExiting, finishSheetExit]);

  /**
   * 打开次级浮层（设置 / 搜索）时：**记住触发器**；设置那边再把焦点送进浮层。
   *（对话框的键盘起点 —— 否则焦点留在被点掉的菜单项上，Tab 从页首开始。）
   *
   * 🔴 搜索**也**要记触发器：`closeSecondarySurface()` 是三种关法（Esc / 点 scrim /
   * ⌘K）唯一的出口，而它"把焦点还给谁"读的就是这里。以前这个 effect 只认
   * `settings`，于是从 rail 打开搜索、按 Esc 关掉之后焦点落到**头像**上 ——
   * 键盘用户下一次 Tab 要从头像重新开始数，而他刚点的是侧栏那个放大镜。
   * ⚠️ 搜索这边**不**调 `sheetRef`：那个 ref 属于设置 sheet，面板的输入框自带
   * `autoFocus`（点「搜索」就是要打字）。
   */
  useEffect(() => {
    if (view !== 'settings' && view !== 'search') return;
    // ⚠️ 别把 `<body>` 记成触发器：它永远 `isConnected`，于是"焦点还给触发器"
    //    会退化成"焦点什么都没发生"（且下一次 Tab 从页首开始）。
    // 🔴 也别把**浮层自己**记成触发器：搜索面板的输入框是 `autoFocus`，
    //    effect 跑在它之后 ⇒ 读到的就是它。它随浮层一起卸载，"还回去"等于还到
    //    一个已经不存在的节点上（实测焦点最后落在 `BODY`）。`goToView` 已经抢在
    //    `setView` 之前记了真正的触发器，这里只补"没经过 goToView 的那条路"
    //    （头像菜单里的「设置」直接 `setView`）。
    const active = document.activeElement;
    const insideSurface =
      active instanceof Element && active.closest('.ht-search-overlay, .ht-sheet') !== null;
    if (!insideSurface) {
      sheetReturnFocus.current =
        active instanceof HTMLElement && active !== document.body ? active : null;
    }
    if (view === 'settings') sheetRef.current?.focus();
  }, [secondaryAccountSurface, view]);
  /**
   * 换一档 ⇒ 浮层回到顶部。**这条规则以前只挂在导航按钮的 `onSelect` 上**，
   * 而换档一共有四条路（点导航 / rail「帮助」/ rail「个人信息」/ 助手面板那颗
   * 「去授权」经 `openAiSettings`）—— 与上一条刚修的是**同一个族**。
   *
   * 🔴 可达性不是推测：助手浮层 `.ht-app__assistant-backdrop` 是
   * `--ht-z-overlay`(300)、面板本体 `--ht-z-modal`(400)，而设置浮层 `.ht-sheet`
   * 只有 `--ht-z-dropdown`(200) ⇒ **设置开着时，助手那颗按钮点得到**。于是"在设置里
   * 滚到长列表中间 → 从助手面板跳到 AI 档"会停在原地，新那一节的标题在屏幕上方外。
   *
   * ⚠️ **声明位置是承重的**：必须排在下面那条落位 effect **之前**。effect 按声明顺序跑，
   * 落位那条要的是 `scrollIntoView({block:'start'})` 到指定那一节；反过来写的话
   * "回顶部"会把刚定位好的位置抹掉（同一文件里 `sheetRef.current?.focus()` 那条
   * 抢焦点的事故就是这个形状，注释在上一条）。
   */
  useEffect(() => {
    document.querySelector('.ht-sheet')?.scrollTo({ top: 0 });
  }, [activeSettingsSection]);
  /**
   * 设置浮层落位：**等 `view` 真的变成 `settings` 之后**再滚、再聚焦，然后清掉请求。
   *
   * ⚠️ 必须在 `view` 真的变了之后再滚 —— 设置页那棵树还没渲染时
   * `getElementById` 拿到的是 `null`，而 `?.` 会把这件事**静默吞掉**，
   * 症状是"点了帮助，页面停在设置顶部"（原来 `scrollToHelp` 与 `scrollToProfile`
   * 两份拷贝都写过这条，2026-10-06 合成一份之后这条纪律只剩一处）。
   *
   * 🔴 焦点也要一起给（凡那一节有第一个该填的框）：只滚不聚焦，键盘用户滚完了
   * 还得自己 Tab 十几下才回到输入框，而读屏用户根本不知道自己到了哪儿。
   *
   * 🔴 **它必须声明在上一条之后** —— effect 按声明顺序跑，"把焦点给浮层容器"
   * 必须先跑、这一条后跑。反过来写的话容器会把焦点**抢回去**，聚焦就只剩注释了。
   * 2026-10-06 之前 `scrollToProfile` 正是声明在前的那一头：昵称框从来没拿到过
   * 焦点，而没有任何一条判据读过 `document.activeElement`，所以没人发现。
   * 现在这一条由 `settings-anchor-focus` 那组判据钉住（判据在
   * `apps/web/tests/settings-anchor-focus.spec.tsx`）。
   */
  useEffect(() => {
    if (settingsAnchor === undefined || view !== 'settings') return;
    const anchor = SETTINGS_ANCHORS[settingsAnchor];
    setSettingsSection(anchor.section);
    document.getElementById(anchor.id)?.scrollIntoView({ block: 'start' });
    if (anchor.focus !== undefined) {
      (document.querySelector<HTMLElement>(anchor.focus) ?? undefined)?.focus();
    }
    setSettingsAnchor(undefined);
  }, [secondaryAccountSurface, settingsAnchor, view]);
  /**
   * 内容区按它渲染：开着次级表面（设置/搜索）时仍是**下层那个视图**
   * （浮层之下"下层可见"，§11.5）。
   */
  const [tourView, setTourView] = useState<TourView>();
  const [replayTour, setReplayTour] = useState(false);
  const contentView = tourView ?? (view === 'settings' || view === 'search' ? settingsBaseView : view);
  /**
   * 🔴 键盘光标绑的是**这一行的值**，不是 `view`：设置与搜索都是浮层/面板，
   * 底下那一栏还挂着（`settingsBaseView` 存在的理由）。绑 `view` 的话，
   * 打开设置面板会把光标从「任务」切走 —— 而用户看到的还是那一栏列表。
   */
  useSelectionKeyboardCursor(contentView);

  /**
   * 第二列（侧栏）在哪些视图出现。
   *
   * 🔴 原来的纪律是"**只有** `tasks` 有范围，其余视图不显示侧栏"。2026-09-30
   * 产品负责人给的日历参考图把它改了：日历**也是有范围的** —— 左边那一列就是
   * "这个月看得见哪些清单/标签"。所以判据回到它本来的说法：
   * **当前视图自己有没有范围**，而不是"只有任务视图"。
   *
   * ⚠️ 两个范围**不是同一种东西**，所以没有合成一份状态：
   * `tasks` 的范围是**单选**筛选（`store.filter`，点一下换一个视图内容），
   * `calendar` 的范围是**多选**勾选（`features/calendar/store` 的 `scope`，
   * 勾哪几个决定格子里有没有点）。把多选塞进 `TaskFilter` 会改动四个端共用的
   * 筛选契约，换来的只是"少一个文件"。
   */
  const calendarSidebarOpen = useCalendarViewStore((state) => state.calendarSidebarOpen);
  const [scopeDrawerOpen, setScopeDrawerOpen] = useState(false);
  const narrowLayout = useNarrowLayout();
  // 三元只写这一次：出口文案因此能写成 `cond ? t('a') : t('b')`，
  // 而 `check:ui-language` 认的正是"键紧跟在 `t(` 后面"那一形。
  const calendarSidebarToggleOn = narrowLayout ? scopeDrawerOpen : calendarSidebarOpen;
  const withSidebar = contentView === 'tasks' || (contentView === 'calendar' && !narrowLayout && calendarSidebarOpen);

  const [settingsFocus, setSettingsFocus] = useState<SettingsTarget | undefined>(undefined);
  /**
   * AI 面板唯一的"下一步"入口（经 `AiSettingsNavigationContext` 传给四个面板）。
   *
   * 🔴 它**只做两件事**：切视图、记落点。授权到这里为止 ——
   * 真正写 `consents` 的仍然只有 `AiSettings` 里的 `grant()` / `updateRouting`。
   * 用 `useCallback` 是因为它是 context 的 value：每次渲染换一个新函数
   * 会让四个面板连带重渲染。
   */
  const openAiSettings = useCallback((target: SettingsTarget) => {
    setSecondaryAccountSurface('settings');
    setSettingsReturnSurface(undefined);
    setSettingsAnchor(undefined);
    setSettingsSection('settings-group-ai');
    setSettingsFocus(target);
    setView('settings');
  }, []);

  /**
   * 别人要求"去看同步设置"⇒ 开设置浮层并**落在同步那一节**。
   *
   * 🔴 为什么这个请求必须走壳：同步设置自 H9 第 3 刀起**不再是浮层**，它是
   * 设置浮层里的一节（`features/sync/SyncSettingsPanel.tsx`）。而"切到设置视图"
   * 是壳的状态，store 里的 `openSettings()` 够不着 —— 订阅提示那颗
   * 「改用你自己的服务器」就是这么到达它的。
   *
   * ⚠️ 请求**取到即清**（`closeSettings()`）：它是一次性请求，不是状态。
   * 不清的话，用户关掉设置再点第二次时 store 里仍是 `true` ⇒ React 看不到变化
   * ⇒ effect 不重跑 ⇒ 界面停在原地（"点了没反应"）。
   * 落在哪一节由 `settingsAnchor` 接力，所以清掉请求不会把滚动一起清掉。
   */
  const syncSettingsRequested = useSyncStore((s) => s.syncSettingsRequested);
  useEffect(() => {
    if (!syncSettingsRequested) return;
    setSecondaryAccountSurface('settings');
    setSettingsReturnSurface(undefined);
    setSettingsFocus(undefined);
    setView('settings');
    setSettingsAnchor('sync');
    useSyncStore.getState().closeSettings();
  }, [syncSettingsRequested]);

  /**
   * 深链：`?settings=<节 id>` ⇒ 打开设置并**落在那一节**（2026-10-24）。
   *
   * 为什么需要它：落地页付费两档要变成"能买"的入口，而落地页**不**该自己拉一份收银台
   * （AGENTS §3.5）。它能做的最诚实的事是把人送进应用里**已经存在**的那一节
   * （设置 → 订阅 → `RenewPanel` → `startCheckout`）。没有这条参数时，
   * 「立即购买」只能把人丢到任务列表让他自己找 —— 那不是购买按钮。
   *
   * 🔴 三条纪律：
   *   1. **只在挂载时跑一次**（`[]`），它不是状态、是一次性意图；跟着 URL 变化重跑
   *      会在用户手动切节之后又把他拽回去。
   *   2. **认不出的 id 不猜**：不打开设置，而不是把一整页 hidden 掉或猜一个默认组
   *      （见 `resolveSettingsSection`）。
   *   3. **旧 id 要折到新组**：七组同构之后 `settings-group-sync` / `-account` /
   *      `-general` 这些还在别人手里（旧链接、桌面壳、移动端口径的深链），
   *      折叠表在 `lib/settings-deep-link.ts` 的 `LEGACY_SETTINGS_SECTIONS`。
   * 参数名的唯一事实源在 `lib/settings-deep-link.ts`（落地页抄了一份字面量，判据钉着相等）。
   */
  /**
   * 这一页是不是"独立设置窗口"的载荷（`?settings=…&standalone=1`）。
   * 一次性读数，与上面那条 effect 同源：参数不是状态，跟着 URL 变重算没有意义。
   * 判据（`settings-deep-link.spec.tsx`）钉的是**只有带 settings 时**才认它。
   */
  const { initialSettingsSection, settingsStandalone } = useMemo(() => {
    const wanted = settingsSectionOnLoad();
    const section = wanted === null ? null : resolveSettingsSection(wanted);
    return {
      initialSettingsSection: section,
      settingsStandalone: section !== null && settingsStandaloneOnLoad(),
    };
  }, []);

  useEffect(() => {
    if (initialSettingsSection === null) return;
    setSecondaryAccountSurface('settings');
    setSettingsReturnSurface(undefined);
    setSettingsFocus(undefined);
    setSettingsAnchor(undefined);
    setSettingsSection(initialSettingsSection);
    setView('settings');
  }, [initialSettingsSection]);

  /**
   * 侧栏里点一个筛选（智能清单 / 象限 / 清单）。
   *
   * 🔴 **必须同时切回 `tasks` 视图。** 在此之前侧栏的 `onClick` 只写
   * `setFilter`，于是"人在习惯页、点收集箱"会什么都没发生 ——
   * 筛选真的变了，但当前视图根本不读它，标题也跟着 tab 显示成「习惯」。
   * 用户看到的是**点了没反应**。
   *
   * 侧栏里的每一项都是**任务筛选**（`TaskFilter` 的全部 5 个分支都只作用于
   * 任务视图），所以"点它就进任务视图"不是补丁，而是这个控件本来的语义。
   * 加「已完成」那条入口时才发现这条一直是坏的 —— 新入口若继承这个 bug，
   * 就会出现"加了按钮但还是看不见已完成"。
   *
   * `setSettingsFocus(undefined)` 与视图 tab 的点击保持一致：用户自己导航
   * = 不做定位（见 `settingsFocus` 的说明）。
   */
  const goToFilter = useCallback(
    (filter: TaskFilter) => {
      setScopeDrawerOpen(false);
      setSettingsFocus(undefined);
      setView('tasks');
      setAssistantExpanded(false);
      setAssistantPanelOpen(false);
      if (!isActive(useTaskStore.getState().filter, filter)) selection.clear('task');
      useTaskStore.getState().setFilter(filter);
    },
    [],
  );

  // 🔴 密钥只在内存里，只活在这个标签页（Web 没有系统钥匙串）
  const [aiSecrets] = useState(createSessionSecretStore);
  const captureAccount = useSyncStore(() => currentAccount());
  const captureAccess = useMemo(() => ({
    account: captureAccount, routing: aiRouting, consents: aiSettings.consents,
  }), [captureAccount, aiRouting, aiSettings.consents]);
  const service = useMemo(() => captureService(captureAccess), [captureAccess]);
  const [approval, setApproval] = useState<string>();
  const enabledScope = service?.scope === approval ? approval : undefined;
  const liveScope = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    liveScope.current = enabledScope;
    if (!enabledScope) setApproval(undefined);
    return () => { liveScope.current = undefined; };
  }, [enabledScope]);
  const askAssistant = useMemo(() => !enabledScope ? undefined : (value: string) =>
    askCaptureAssistant(captureAccess, enabledScope, value, {
      secretStore: aiSecrets, managedTransport: webManagedTransport,
    }, () => currentAccount() === captureAccount && liveScope.current === enabledScope),
  [enabledScope, captureAccess, captureAccount, aiSecrets]);

  /**
   * 自动收集那条 worker 循环挂在**应用级**，不挂在设置面板上。
   *
   * 🔴 原来它挂在 `InboundAutomationSettings` 的 effect 里，于是"离开设置视图 = 停止收集"，
   * 而用户理解的那句是"开着 heyta 就会收"。协议 §8 承诺的边界是前台执行 —— 前台指的是
   * 这个应用可见，不是某一屏正显示着。闸门（可见性、路由、Vault、出境同意）仍在循环里逐趟现读。
   */
  useEffect(() => {
    configureWebInboundDeps({ routing: aiSettings.routing, consents: aiSettings.consents, secretStore: aiSecrets });
  }, [aiSecrets, aiSettings]);
  useEffect(() => startWebInboundWorker(), []);

  /**
   * 右栏（`.ht-app__detail`）此刻**占不占位置**。
   *
   * 🔴 2026-10-04 产品负责人把 AI 面搬进这一栏：「把那个 AI 的功能移到右边那个区，
   * 就是最右边那一栏区……无状态的时候就可以默认显示 AI Chatbot」。
   * 搬过去就必须回答另一件事：**这一栏在窄屏是不出现的**（≤1023px，账算在
   * `styles/app/narrow.css`），直接搬等于让平板档与小窗用户的 AI 功能凭空消失。
   *
   * 所以这里不写 `min-width: 1024px` —— 那条规则的**真源是 CSS**，JS 里再抄一个
   * 数字就是一份会漂的抄件（改 CSS 的人不会被告知这里有一条，而它的表现是
   * "AI 面板在某档宽度上不见了"）。这里量的是那一列**实际有没有宽度**：
   * 有 ⇒ AI 面挂在右栏；没有 ⇒ 退回中间列。**功能一个都不少**是这条的判据。
   *
   * ⚠️ 这里原来写的是"跨这一步会重挂载面板，丢的只是正在飞的那一发请求，而拖窗口
   *    不是正常用户动作"。**那句话被实测否证了，两条都不成立**（2026-10-04）：
   *    ① 丢的不止请求 —— 一次性**出境披露**那个对话框连同用户已经打出来的草稿
   *      一起回到初始态，等于替用户悄悄取消了一次同意请求；
   *    ② 不需要人拖窗口就会跨这一步：`e2e/tests/ai-assistant.spec.ts` 里那张
   *      `fullPage` 截图会改视口，`resize` 监听因此来回各触发一次
   *      （现量：探针打出 `hasRoom=false` → 两次挂载 → `hasRoom=true` → 两次挂载）。
   *    ⇒ 重挂载本身保留（它是这条设计的代价），但**未决的那三样不再住在组件里**
   *      —— 见 `features/ai/panel-ephemeral.tsx`：两个 AI 面板各自的未决状态（草稿、等披露确认的那一句、
   *      阶段、结果卡）提到这里的 Provider，跨挂载点存活。
   *    试过并**否证**掉的两条：portal 把两个挂载点合成一份子树（换 portal 的容器
   *    同样重挂载，探针数到 4 次挂载）；模块级 ephemeral（同一进程里反复挂载的
   *    vitest 用例互相串状态 ⇒ 4 个套件 16 failed）。**Provider 是第三种**：
   *    状态由一次挂载拥有，不落在模块上。
   *    ⚠️ 一条**已知没修完**的边界：请求正在飞的时候跨断点，返回的那一句会随
   *    旧实例一起丢掉（`turn()` 仍在跑，但 `append` 落在已卸载的组件上）。
   *    症状从"悄悄取消一次同意"降级成"少了一条回答"，不是同一件事，登记在
   *    BLOCKED.md B79。
   */
  // 🔴 `detailRef` 上只挂**一枚**探针：`detailHasContent`（下面那段，量"这一栏画没画出孩子"，
  // 驱动 `base.css` 的 `[data-detail-empty]`）。
  // 2026-10-04 起这里还挂过第二枚 `detailHasRoom`（量"这一栏实际有没有宽度"，回答
  // "AI 面挂哪一列"），第二刀把它删了，两个理由各自独立：
  //   ① 它与"空 ⇒ 轨道归零"**互相定义**（栏因为没内容而 0 宽，而"有没有内容"又取决于
  //     AI 挂哪），且只在 `resize` 时重测 ⇒ 首屏量到 0 就**粘住**：现量过一次"AI 配好
  //     之后两处都不渲染"（`ai-assistant.spec.ts` 当场红，DOM 里 `[data-testid^="ai-"]` 0 个）；
  //   ② 它替装配处量了一个本来就写得出的布尔 —— 落点是 `detailColumnShown`（几何 + 用户
  //     选择，与 `narrow.css` 同源）。旧版之所以不敢用它：分支链第 4 支 `taskPaneInColumn`
  //     在任务视图里**恒真**（`TaskDetailCard` 未选中时渲染空），AI 面从来走不到兜底那一支。
  //     第二刀给那一支补上"确实选中了一条任务"，这条才成立。
  // ⇒ 现在**挂不挂**由布尔决定、**画没画出来**由 DOM 量，两件事各有一处真源。
  const detailRef = useRef<HTMLElement>(null);
  /**
   * 详情列此刻**画没画出东西**。
   *
   * 🔴 产品负责人 2026-10-06 第 5 条：「数据侧边栏和那个侧边栏，哪有这么排版的？」
   * 指的就是这一栏。现量（出厂默认态，四道 AI 闸全关、没选中任何东西）：
   * 轨道 `64px 240px 624px 352px`、`aside.childElementCount === 0`、
   * `aside.textContent === ''` —— **右边那 352px 是一格零内容的轨道**。
   * 一条永远画着空白的列不是"留白"，是界面在说"这里有个东西"而那里什么都没有。
   * ⇒ 没有东西可画的时候，轨道归零（`base.css` 的 `[data-detail-empty]`），
   *   中间那一列把拿回来的宽度用掉；一旦有内容（选中任务 / 习惯面单 / AI 开着），
   *   它按 `--ht-detail-width` 回来。
   *
   * 🔴 **为什么是量 DOM，而不是把上面那条分支链再算一遍**：那条链有五个分支，
   * 在 JS 里重抄一次就是"同一个判断写两遍"—— 本仓为这个形状付过的账写在
   * `AGENTS.md` §3.5。这一栏自己知道它有没有孩子。
   *
   * ⚠️ 与 `detailColumnShown`（几何 + 用户选择）**不是**同一件事，也不许合成一个布尔：
   * 那条算的是"这一栏该不该出现"，这条量的是"这一格画没画出东西"。
   * 两者可以各真各假：宽窗口 + 无内容 ⇒ 该出现、没东西。
   *
   * ⚠️ 用 `useLayoutEffect` 而不是 `useEffect`：后者要等一帧才收，
   * 症状是"每次进应用，右边那道空白先亮一下再收"—— 那正是这条要消掉的东西。
   */
  const [detailHasContent, setDetailHasContent] = useState(true);
  useLayoutEffect(() => {
    const node = detailRef.current;
    if (node === null) return undefined;
    const sync = (): void => setDetailHasContent(node.childElementCount > 0);
    sync();
    // 面单是**异步**出现的（选中、切视图、AI 设置加载完），只看这一次会漏。
    const observer = new MutationObserver(sync);
    observer.observe(node, { childList: true });
    return () => {
      observer.disconnect();
    };
  }, []);
  /**
   * 截止时间的呈现方式。
   *
   * ⚠️ 它是**视图开关**，读的是同一个 `dueDate` 字段，可随时切回 ——
   * 这是刻意的（见 `DueBadge.tsx` 文件头）：倒计时是**待验证的 UI 假设**，
   * 做成开关才有对照组，也才能一键回退。
   */
  /**
   * 截止时间的呈现方式。
   *
   * ⚠️ 它是**视图开关**，读的是同一个 `dueDate` 字段，可随时切回 ——
   * 这是刻意的（见 `DueBadge.tsx` 文件头）：倒计时是**待验证的 UI 假设**，
   * 做成开关才有对照组，也才能一键回退。
   *
   * 🔴 2026-09-30 从任务页头**搬进设置**（带说明的选项组）：页头上两个
   * 光秃秃的「日期 | 倒计时」用户根本不知道是什么；且空列表时点了没有
   * 任何可见变化。偏好按设备本地持久化（`due-display-pref.ts`）。
   */
  const [dueDisplay, setDueDisplayState] = useState<DueDisplayMode>(loadDueDisplay);
  const setDueDisplay = useCallback((mode: DueDisplayMode) => {
    setDueDisplayState(mode);
    saveDueDisplay(mode);
  }, []);

  /**
   * 详情列（右侧那一栏）的收起状态（工单 W4 ②③）。
   *
   * 🔴 它是**用户的选择**，与"这一栏今天画不画得出来"是两件事：后者由视口几何决定，
   * 断点在 `styles/app/narrow.css`（≤768 / 769–1023 / ≥1024 但高 < 480 三种都不出现）。
   * 两处不许合成一个布尔 —— 合成就等于把"这台屏幕放不下"说成"用户关掉了它"，
   * 于是窗口拉宽之后界面自己改了主意，而设置里那一项显示的是"收起"。
   *
   * 三条恢复路径各自独立成立：页头的开关、设置里这一项、⌘/Ctrl + Shift + \\。
   * 判据逐条各走一次（`e2e/tests/detail-pane-collapse.spec.ts`），
   * 因为"三条路径"最容易写成"其实只有同一个 onClick 调了三遍"。
   */
  const [detailPane, setDetailPaneState] = useState<DetailPanePref>(loadDetailPane);
  const setDetailPane = useCallback((value: DetailPanePref) => {
    setDetailPaneState(value);
    saveDetailPane(value);
  }, []);
  const toggleDetailPane = useCallback(() => {
    setDetailPane(detailPane === 'collapsed' ? 'open' : 'collapsed');
  }, [detailPane, setDetailPane]);

  /**
   * 详情列**此刻看得见吗** —— 几何（宽/高够不够）与"用户主动收起"两个输入一起算，
   * 规则与 `narrow.css` 那两条媒体规则同源（`features/shell/detail-pane-visible.ts`）。
   *
   * 🔴 面单往哪一栏放是**渲染时**的决定，不能只交给 CSS：CSS 在放不下时是 `display:none`，
   * 真按它放，窄屏/收起态下用户点一条便签会得到一枚藏在 `display:none` 里的编辑器 ——
   * 界面什么都不说，数据却已经进模型。所以看不见时编辑卡回到便签板上方。
   */
  const { column: detailColumnShown, compact: focusInline } = useDetailPlacement(detailPane === 'collapsed');
  const [assistantPanelOpen, setAssistantPanelOpen] = useState(false);
  const [assistantExpanded, setAssistantExpanded] = useState(false);
  const assistantWorkspace = assistantExpanded && contentView === 'tasks';
  const assistantPanel = assistantPanelOpen && contentView === 'tasks' && !assistantWorkspace;
  const assistantOverlay = assistantPanel && view === 'tasks' && !detailColumnShown;
  useEffect(() => {
    if (contentView !== 'tasks') {
      setAssistantPanelOpen(false);
      setAssistantExpanded(false);
    }
  }, [contentView]);
  useEffect(() => {
    if (!assistantOverlay) return;
    const pane = detailRef.current;
    const focusable = () => [...(pane?.querySelectorAll<HTMLElement>('button:not([disabled]), textarea, select, input:not([disabled]), a[href]') ?? [])].filter((el) => el.getClientRects().length > 0);
    const previous = document.activeElement;
    pane?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (usePrivacyStore.getState().open) return;
      if (event.key === 'Escape') { event.preventDefault(); setAssistantPanelOpen(false); }
      if (event.key !== 'Tab') return;
      const items = focusable();
      const first = items[0]; const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (previous instanceof HTMLElement && previous.isConnected && !pane?.contains(previous) && previous !== document.body) {
        previous.focus();
      } else if (!pane?.isConnected || !pane.getClientRects().length) {
        document.querySelector<HTMLElement>('[data-testid="rail-assistant"]')?.focus();
      }
    };
  }, [assistantOverlay]);

  /**
   * 任务面单**此刻真的画在详情列里**的那个条件 —— 栏在画（几何 + 没被收起）、
   * 当前是任务那一族的视图（列表 / 四象限 / 时间线：同一批任务行、同一个 `'task'` 选中态），
   * 🔴 **并且确实选中了一条任务**。
   *
   * 第三半是 2026-10-06 第二刀补的。旧的两半让这一支在任务视图里**恒真**，而
   * `TaskDetailCard` 未选中时渲染**空** ⇒ 两件事同时发生：分支链第 5 支（AI 面）
   * 从来没有拿到过那一格（2026-10-04 那句拍板"落地了但从来没生效"，判据
   * `ai-row-layout.spec.ts` 一直红），而行尾的整理/备注触发器已经让位给了一个
   * **没在画东西的栏**（`calendar-sidebar` / `glass-materials` 等
   * `[data-testid="task-organize-summary"]` 超时 = B90 那 8 枚红的另一条侧）。
   *
   * 🔴 行尾那颗备注 chip 用的是**这同一个布尔的反向**，不是再算一遍条件：两处共用一枚变量，
   * "chip 没了而栏里也没有输入框"（= 任何档下都写不了备注）这一档就结构上不可能出现。
   * 工单 §8.138。这半**必须写在布尔里**而不是只写在装配处：只写装配处的话，
   * 未选中的宽档就是"行尾让了位、栏里没人接"，而钉这件事的正是
   * `apps/web/tests/task-detail-card.spec.tsx` 那条"同一枚布尔"的源码形状门禁。
   */
  // Only expose a pane control when this destination can actually render a pane.
  // Do not depend on detailColumnShown: a collapsed pane still needs its opener.
  const selectedNoteId = useSelected('note');
  const hasHabits = useHabitStore((state) => state.habits.length > 0);
  const canToggleDetailPane = view !== 'settings' && (
    ['tasks', 'focus'].includes(contentView) ||
    (contentView === 'notes' && selectedNoteId !== null) ||
    (contentView === 'habits' && hasHabits) ||
    (selectedTaskId !== null && ['quadrant', 'timeline'].includes(contentView))
  );
  /**
   * 详情列**这一档会不会接住任务面单** —— 只看几何与视图族，不看"选中了没有"。
   *
   * 🔴 它与 `taskPaneInColumn` 拆开是为了让"选一条任务之后面单会不会出现"
   * **在选中之前就能回答**：右键菜单的「打开详情」要在选中之前决定
   * "落在详情列还是落在对话框"（选中之后再算就晚了一帧，用户看到的是一下闪动）。
   * 合成一个布尔必然要把 `selectedTaskId` 塞进去，于是又答不了这个问题。
   */
  const taskPaneWillShow =
    detailColumnShown && (contentView === 'tasks' || contentView === 'quadrant' || contentView === 'timeline');
  const taskPaneInColumn = taskPaneWillShow && selectedTaskId !== null;

  /**
   * 点一行 = **打开它**（行操作 UX 重设计之后这是界面上**唯一看得见**的入口，
   * 右键菜单只是它的加速键，见 `TaskRowMenu` 文件头）。
   *
   * 🔴 两档落点，同一只 `TaskDetailCard`：
   *   · 详情列这一档在（几何够 + 视图对）⇒ 选中即可，面单自己出现在右栏；
   *   · 否则（窄窗口 / 用户把栏收起了 / 日历这种没有栏的视图）⇒ 对话框。
   *
   * 🔴 第二档不是锦上添花：行尾那一排编辑器被撤掉之后，这里是那些字段
   * （截止 / 提醒 / 清单 / 标签 / 子任务 / 备注 / 优先级 / 重复 / AI）在窄档的**唯一**落点。
   * 少了它，窄窗口下"改截止"这个动作会**整个消失**，而且不报错。
   *
   * 🔴 必须是 `useCallback` 而不是行内箭头：`TaskList` 把 `onOpenTask` 放进了
   * 行渲染的 `useMemo` 依赖里，每次渲染换新函数 = 整表所有行重建，
   * 而这一栏是要装常驻详情面的（W2），白重渲染的代价会从"看不见"变成"看得见地卡"。
   */
  const openTask = useCallback(
    (taskId: string, inColumn = taskPaneWillShow) => {
      setAssistantPanelOpen(false);
      selection.select('task', taskId);
      setDetailDialogOpen(!inColumn);
    },
    [taskPaneWillShow],
  );

  // 搜索从任意视图进入任务列表。用目标视图的栏位决定详情落点。
  const [revealTaskId, setRevealTaskId] = useState<string | null>(null);
  const openTaskFromSearch = useCallback((taskId: string) => {
    const task = useTaskStore.getState().entities.tasks[taskId];
    if (!task) return;
    clearBulkSelection();
    setAssistantExpanded(false);
    setAssistantPanelOpen(false);
    goToFilter(taskSearchDestination(task, store.filter, visible));
    openTask(taskId, detailColumnShown);
    setRevealTaskId(taskId);
  }, [clearBulkSelection, detailColumnShown, goToFilter, openTask, store.filter, visible]);

  // 用目标列表实际渲染的分组定位，只展开命中项所在的组。
  useLayoutEffect(() => {
    if (revealTaskId === null || view !== 'tasks') return;
    const section = sectionGroups?.find((group) => group.tasks.some((task) => task.id === revealTaskId));
    const date = dateGroups?.find((group) => group.tasks.some((task) => task.id === revealTaskId));
    const key = section ? section.sectionId ?? 'ungrouped' : date && taskGroupKey(date);
    if (key !== undefined && collapsedGroups.has(key)) {
      setCollapsedGroups((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
      return;
    }
    const rows = document.querySelectorAll<HTMLElement>('[data-testid="task-list"] [data-testid^="task-item-"]');
    Array.from(rows).find((row) => row.dataset.testid === `task-item-${revealTaskId}`)
      ?.scrollIntoView({ block: 'center' });
    setRevealTaskId(null);
  }, [collapsedGroups, dateGroups, revealTaskId, sectionGroups, view]);

  /**
   * ⌘/Ctrl + Shift + \\ 开合详情列 —— 三条恢复路径里的"快捷键"那一条。
   *
   * 值得为它加一个界面上没画出来的入口：键盘用户收起它的那一下就是想要"临时让列表变宽"，
   * 而把它叫回来要跑三次鼠标（页头 → 按钮 → 点）比收起它还麻烦 —— 那条不对称会让人
   * 干脆不去收。开关本身在页头与设置里都有名字，所以这不是"藏一个入口"。
   * ⚠️ 选 \\ 而不是字母：`Ctrl+Shift+D`（Chrome 书签管理器）、`Ctrl+Shift+K`
   * （Firefox 控制台）都被浏览器占着，字母组合在这两个浏览器里**根本到不了页面**。
   * 🔴 监听挂**捕获阶段**，理由与搜索浮层那条同（§7 #80：RNW 的输入框在 keydown 里
   *    无条件 `stopPropagation()`，焦点在输入框时冒泡阶段的监听永远收不到）。
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || !(event.metaKey || event.ctrlKey) || !event.shiftKey) return;
      if (event.key !== '\\') return;
      event.preventDefault();
      toggleDetailPane();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [toggleDetailPane]);

  /**
   * 记忆落差的 op 窗口（最近 `MEMORY_OP_WINDOW` 条 op）。
   *
   * `null` = **还读不到**（store 未就绪 / 读取失败）—— 面板据此**如实说明**
   * "暂时算不出推迟次数"，而不是把"算不出"渲染成"推迟 0 次"。
   */
  const [opWindow, setOpWindow] = useState<readonly MemoryOp[] | null>(null);

  /**
   * 🔴 记忆层：**每次从 op-log 派生，不落盘**（ADR-0014 §3.3）。
   *
   * 为什么在这里算而不是存起来：存了就会漂移，而漂移的"用户画像"比没有更糟。
   * `inferPreferences` 是纯函数，重算的代价是 O(任务数) —— 可以忽略。
   *
   * ⚠️ 顺序很重要：先算**原始**推断，再应用用户的纠正。
   * "你已忘记"那一区必须拿**纠正之前**的 id 列表去算 ——
   * 被抑制的偏好已经不在纠正后的集合里了。
   */
  const memory = useMemo(() => {
    /**
     * 🔴 总开关关着时**一个集合都不取**。
     *
     * `inferPreferences` 内部本来就有这道闸门（`memoryEnabled:false` ⇒ 空集），
     * 但实参在**调用点先求值**：`Object.values(store.entities.tasks)` 会把整张任务表
     * 物化成数组，`focusSessions` / `aiFeedback` / `preferenceCorrections` 同理。
     * 闸门在被调方里 ⇒ 关着的时候照样付全额的 O(全部实体)，付完立刻扔掉。
     *
     * 隐私语义也要求这一刀在**取数之前**：ADR-0014 的承诺是"关着就不推断",
     * 而不是"推断完不显示"。放在这里之后，关闭态连一次属性读取都不发生。
     */
    if (aiSettings.memoryEnabled !== true) {
      return {
        preferenceSet: emptyPreferenceSet(false),
        feedbackSet: emptyFeedbackPreferenceSet(false),
        rawPresentIds: [] as string[],
        corrections: [] as { id: string; preferenceId: string; kind: 'suppress'; deletedAt?: number }[],
        focusGaps: null,
      };
    }

    const offsets = { now: Date.now(), utcOffsetMinutes: -new Date().getTimezoneOffset() };

    /**
     * 🔴 「说的 vs 做的」落差 —— 记忆护城河第一次真正接到界面上。
     *
     * 只在**事件流已就绪**时计算：
     *   - `opWindow === null` 时传 `null`，面板据此说明"暂时算不出推迟次数"
     *     —— 绝不能退化成"推迟 0 次"（那是编造）。
     */
    const focusGaps =
      opWindow !== null
        ? computeFocusGaps({
            tasks: Object.values(store.entities.tasks),
            focusSessions: Object.values(store.entities.focusSessions),
            operations: opWindow,
            now: offsets.now,
          })
        : null;

    const raw = inferPreferences({
      memoryEnabled: aiSettings.memoryEnabled,
      tasks: Object.values(store.entities.tasks),
      focusSessions: Object.values(store.entities.focusSessions),
      ...offsets,
    });
    const rawFeedback = inferFeedbackPreferences({
      memoryEnabled: aiSettings.memoryEnabled,
      feedback: Object.values(store.entities.aiFeedback),
    });

    const corrections = Object.values(store.entities.preferenceCorrections);
    const suppressed = suppressedPreferenceIds(corrections);

    return {
      preferenceSet: applyPreferenceCorrections(raw, suppressed),
      feedbackSet: applyFeedbackCorrections(rawFeedback, suppressed),
      // 🔴 故意用 raw 算：被抑制的偏好不在 corrected 里
      rawPresentIds: presentPreferenceIds(raw, rawFeedback),
      // ⚠️ `deletedAt` 必须传下去：面板要据此排除**已撤销**的纠正，
      // 否则"恢复"之后那条偏好会同时出现在「我了解到的你」和「你已忘记」里。
      corrections: corrections.map((c) => ({
        id: c.id,
        preferenceId: c.preferenceId,
        kind: 'suppress' as const,
        ...(c.deletedAt === undefined ? {} : { deletedAt: c.deletedAt }),
      })),
      focusGaps,
    };
  }, [aiSettings.memoryEnabled, store.entities, opWindow]);

  const getDurationPreferenceHints = useCallback(
    () => renderPreferenceHints(memory.preferenceSet, 'duration-estimate')
      .map(({ id, text }) => ({ id, text })),
    [memory.preferenceSet],
  );

  /**
   * 把最近一段 op 事件流读进 state（`computeFocusGaps` 推算推迟次数必需）。
   *
   * 三个刻意的选择：
   *   1. **只在记忆开启时读** —— 关闭时连读都不读，省电且不留中间态；
   *   2. **订阅 `onEngineChange` 保持新鲜** —— 只在挂载时读一次会造成
   *      "数据到了、界面没去看"（本仓库记过的同类 bug）；
   *   3. **读失败不崩、也不装作成功**：`setOpWindow(null)` → 面板如实说
   *      "暂时算不出推迟次数"。
   */
  useEffect(() => {
    if (aiSettings.memoryEnabled !== true) {
      setOpWindow(null);
      return;
    }

    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const ops = await readRecentOps();
        if (!cancelled) setOpWindow(ops);
      } catch {
        // store 尚未初始化 / IndexedDB 不可用 —— 诚实降级，绝不装作"推迟 0 次"。
        if (!cancelled) setOpWindow(null);
      }
    };

    void load();
    const unsubscribe = onEngineChange(() => {
      void load();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [aiSettings.memoryEnabled]);

  /**
   * 选中态的**回落**（W1）：实体不在了就把选中丢掉，免得详情面继续显示一条
   * 已经不存在的东西 —— 那是界面在说谎。
   *
   * 🔴 判据是"**实体还在不在**"，**不是**"它在当前筛选下可不可见"。
   * 写成后者的话，用户从「今天」切到「收集箱」的那一刻，正在详情面里编辑的
   * 那条任务会被判定"不存在"、面板自己关掉。这条红线在 `app-host` 的
   * `selection.ts` 文件头，判据钉在 `packages/app-host/tests/selection.spec.ts`；
   * 本行只是它的**消费者**，所以这里连比较都不写，只把物化状态递进去。
   *
   * ⚠️ 软删除（进回收站）**算"不在了"**：详情面跟着关，恢复动作在回收站里做。
   */
  useEffect(() => {
    pruneSelectionFromEntities(store.entities);
  }, [store.entities]);

  /**
   * 「跟随系统」要**真的跟**：`prefers-color-scheme` 变了就重解析。
   * 只解析一次的话，用户开着应用过夜、系统入夜切暗色，界面纹丝不动 ——
   * 那正是"选了跟随系统却不跟随"的症状，而它没有报错。
   */
  const [systemPrefersDark, setSystemPrefersDark] = useState(() =>
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false),
  );
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (query === undefined) return undefined;
    const onChange = (event: MediaQueryListEvent): void => setSystemPrefersDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  /**
   * 最终明暗 = 三态解析的结果。`system` 时看 `systemPrefersDark`（已订阅），
   * 而不是每次渲染现问 `matchMedia` —— 后者不会触发重渲染，界面就停在旧值上。
   */
  const theme = useMemo(
    () => (themeMode === 'system' ? (systemPrefersDark ? 'dark' : 'light') : themeMode),
    [themeMode, systemPrefersDark],
  );

  useLayoutEffect(() => {
    applyAppearance(appearance, theme);
  }, [appearance, theme]);

  /**
   * 应用图标 → 动态换 `<link rel="icon">`（设备属性、零 op）。
   * 取色读的是 `document` 上的 token，必须等样式表就绪；`app-icon.ts` 内部已经
   * 对"取不到颜色 → 回落真实图标"做了兜底，所以这里不做额外判断。
   */
  useEffect(() => {
    applyAppIcon(appIcon);
  }, [appIcon]);

  /**
   * 行首那枚「清单图标」的颜色（产品拍板：**只有清单图标着色**）。
   *
   * 🔴 三档的解析在 `features/tasks/row-color.ts`，这里只把两张**实体表**递进去：
   * 清单表来自 `useProjectStore`，标签表**必须含墓碑**（解析别名要它，
   * 见 `packages/domain/src/tags.ts` 文件头 —— 用存活表会让"合并之后标签色没了"，
   * 而它不报错）。
   *
   * `off` 档返回 `undefined` ⇒ 共享层**不渲染**那枚节点（这就是"关"）。
   */
  const rowIconColorOf = useMemo(() => {
    if (rowColorMode === 'off') return undefined;
    const projectById: Record<string, (typeof projects.projects)[number]> = {};
    for (const project of projects.projects) projectById[project.id] = project;
    const tagById = store.entities.tags;
    return (row: Parameters<typeof rowIconColorToken>[0]): ReturnType<typeof rowIconColorToken> =>
      rowIconColorToken(row, rowColorMode, { projects: projectById, tags: tagById });
  }, [rowColorMode, projects.projects, store.entities.tags]);

  /**
   * 🔴 **同一套开关也要交给共享层**（`packages/ui` 的 RN 组件不吃 CSS 变量）。
   *
   * `tokens.css` 的暗色覆盖挂在 `<html data-theme>` 上，web 自己的界面因此是对的；
   * 但 `<HeytaUiProvider>` 不读那个属性 —— 它调 `useColorScheme()`，
   * 在 Web 上就是 `prefers-color-scheme`，也就是**操作系统的**配色。
   * 于是"应用选暗、系统亮"时日历卡片画成纯白（实测 25 个文字元素对比度 < 3:1），
   * 反过来"应用亮、系统暗"时它画成深夜蓝底 + 黑字。
   * 症状只出现在用共享组件的那几屏，所以看起来像"某个组件坏了"。
   *
   * 这里在**根上**解析一次并传下去，嵌套的 25 层 Provider 会继承它
   * （见 `packages/ui/src/theme.tsx`）。
   *
   * ⚠️ `reducedMotion` 原先**刻意不传**（取 `false`），理由是"web 的动效偏好由
   * `tokens.css` 的 `@media (prefers-reduced-motion)` 负责"。
   * 那句话对 **CSS 动画**成立，对 **JS 驱动的动画不成立** ——
   * 媒体查询管不到 `requestAnimationFrame` 里的逐帧推进。
   * 2026-11-10 加流式揭示动效（`packages/ui/src/ai/reveal.ts`）时这条取舍失效了：
   * 不接上它，开了"减少动态效果"的用户**照样**会看到逐字动画 ——
   * 而那正是这个无障碍开关要阻止的事。
   * ⇒ 现在按与 `systemPrefersDark` 完全相同的形状订阅（含会话中途改设置）。
   */
  const [systemPrefersReducedMotion, setSystemPrefersReducedMotion] = useState(
    () =>
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false),
  );
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (query === undefined) return undefined;
    const onChange = (event: MediaQueryListEvent): void =>
      setSystemPrefersReducedMotion(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const uiTheme = useMemo(
    () =>
      resolveHeytaUiTheme({
        scheme: theme,
        reducedMotion: systemPrefersReducedMotion,
        appearance,
      }),
    [theme, systemPrefersReducedMotion, appearance],
  );

  // 「今天」视图需要 now 保持新鲜，否则跨过午夜后它不会更新
  useEffect(() => {
    const id = window.setInterval(() => store.refreshNow(), 60_000);
    return () => window.clearInterval(id);
    // store.refreshNow 是稳定引用，不放进依赖数组以免反复装定时器
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * 行内插槽。**这些是"内容"，本来就该各端各写**，所以留在 App.tsx。
   *
   * ⚠️ 这两个回调是在共享组件的渲染过程中被调用的，**不是组件边界** ——
   * 所以里面不能调 hook。它们返回的是**组件元素**（`<TaskRowMeta/>`、
   * `<NoteEditor/>`…），那些组件自己的 hook 在自己的边界里跑，没问题。
   *
   * 🔴 元信息这一整条**已经不再是本文件手写的了**（原先这里是
   * `<span data-testid="task-meta">` + `<DueBadge/>` + `P{数字}`）：
   * 字形、顺序、逾期变红、无障碍退化全部在共享 `TaskBadges` 一份里，
   * 与移动端同一份源码。`task-meta` 这个**锚点**也跟着搬到了那边
   * （`TaskRowMeta` 把 `testID="task-meta"` 传进去），按它定位的判据不用改。
   */
  const renderTaskMeta = useCallback(
    (row: SharedTaskRow): React.ReactNode => (
      <TaskRowMeta row={row} mode={dueDisplay} now={store.now} fields={contentView === 'tasks' ? shownFields : undefined}
        filter={contentView === 'tasks' ? store.filter : undefined} />
    ),
    [dueDisplay, store.now, contentView, store.filter, shownFields],
  );

  /**
   * 行尾：**只有只读徽标，没有任何编辑器**（行操作 UX 重设计，2026-11）。
   *
   * ## 改之前是什么
   *
   * 行尾是一枚「⋯ 更多」的 `<details>`，展开后把九个控件摊成一行：
   * 备注 / 子任务 / 清单+标签 / 重复 / 截止 / 提醒 / AI 拆解 / AI 估时 / 删除。
   * 九个同级、无分组、无主次，"删除"与"重复"同一视觉重量。产品负责人的原话是
   * 「不需要有更多的三个点」，参照产品那一行只有**勾选 + 标题 + 一行淡元信息**。
   *
   * ## 现在
   *
   * | 东西 | 去哪 | 为什么 |
   * |---|---|---|
   * | 字段编辑器（备注 / 子任务 / 清单+标签 / 重复 / 截止 / 提醒 / 优先级） | `TaskDetailCard`（详情列，或窄档的对话框） | 每个字段只有一个编辑所有者；行上九个编辑器的第二个代价是行宽被吃光 |
   * | AI 拆解 / AI 估时 | **已整体收进单个对话 Agent**（不再有独立入口） | 产品裁决：AI 能力只走一个 Agent，不再在行或面单里挂独立 AI 动作 |
   * | 只读徽标（这几枚） | **留在这里** | §8.138 那条不变量：**扫一眼要能看出**哪些任务写过备注 / 是重复的 / 挂在谁下面 / 挂了几条提醒 / 打了什么标签。删掉就是功能倒退 |
   * | 完整的删除入口 | 右键菜单（`TaskRowMenu`） | 危险项不与日常项并列 |
   *
   * 🔴 **能力没有减少一条**：徽标是只读的，编辑器全在面单里，而面单在两档（详情列 /
   * 对话框）都可达 —— 判据 `apps/web/tests/task-row-menu.spec.tsx` 的 P3 钉的就是这件事。
   * 🔴 也不再把控件留在 web 侧手写整行：行的骨架、触控区、排序、无障碍 role/state
   * 仍然只有共享 `TaskList` 一份实现。
   */
  const [editingRowTaskId, setEditingRowTaskId] = useState<string | null>(null);
  const inlineRenameSettledRef = useRef(false);
  if (editingRowTaskId !== null && editingRowTaskId !== selectedTaskId) {
    setEditingRowTaskId(null);
  }

  const commitInlineRowRename = useCallback(
    (taskId: string, nextTitle: string, prevTitle: string) => {
      if (inlineRenameSettledRef.current) return;
      inlineRenameSettledRef.current = true;
      setEditingRowTaskId(null);
      const trimmed = nextTitle.trim();
      if (trimmed === '' || trimmed === prevTitle) return;
      void store.renameTask(taskId, trimmed);
    },
    [store],
  );

  const renderTaskTitle = useCallback(
    (row: SharedTaskRow): React.ReactNode | undefined => {
      if (editingRowTaskId !== row.id) return undefined;
      return (
        <input
          data-testid={`task-row-title-input-${row.id}`}
          className="ht-row__title-input ht-type-body-sm"
          aria-label={t('web.ai.capture.field.titleAria')}
          autoFocus
          defaultValue={row.title}
          onFocus={(event) => {
            const len = event.currentTarget.value.length;
            event.currentTarget.setSelectionRange(len, len);
          }}
          onBlur={(event) => {
            commitInlineRowRename(row.id, event.currentTarget.value, row.title);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitInlineRowRename(row.id, event.currentTarget.value, row.title);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              inlineRenameSettledRef.current = true;
              setEditingRowTaskId(null);
            }
          }}
        />
      );
    },
    [commitInlineRowRename, editingRowTaskId, t],
  );

  const renderTaskTrailing = useCallback(
    (row: SharedTaskRow): React.ReactNode => {
      const task = row.source;
      return (
        <span className="ht-row-badges" data-testid={`task-trailing-${task.id}`}>
          <SubtaskBadge task={task} />
          <RepeatChip task={task} now={store.now} />
          <ReminderBadge task={task} />
          <ReorderHandle label={t('web.tasks.reorder.handle')} />
        </span>
      );
    },
    [store.now, t],
  );

  const renderTaskSubline = useCallback(
    (row: SharedTaskRow): React.ReactNode => {
      const task = row.source;
      const hasNote = task.note !== undefined && task.note.trim() !== '';
      const hasTags = resolveTags(task.tagIds, indexTags(projects.tags)).length > 0;
      if (!hasNote && !hasTags) return null;
      return (
        <div className="ht-row__subline" data-testid={`task-subline-${task.id}`}>
          <NoteBadge task={task} />
          {hasTags ? (
            <div className="ht-row__tags">
              <TagChips task={task} />
            </div>
          ) : null}
        </div>
      );
    },
    [projects.tags],
  );


  /**
   * 删一条任务 + 撤销回执（P3）。
   *
   * 🔴 任务**进回收站**（ADR-0048 四态里的 `deletedAt`），所以撤销是真的可执行
   * ⇒ 这一格必须给回执。原先它只写在行尾那枚删除按钮的 `onClick` 里；
   * 入口换成右键菜单之后**抽出来共用一份** —— 两个入口各写一遍回执，
   * 迟早一个有一句、一个没有（`check:undo-receipt` R2 钉的就是这档）。
   */
  const [actionFailed, setActionFailed] = useState(false);
  const toggleTask = (taskId: string) => {
    setActionFailed(false);
    void store.toggleComplete(taskId).catch(() => setActionFailed(true));
  };
  const deleteTaskWithReceipt = useCallback(
    (taskId: string) => {
      const title = store.entities.tasks[taskId]?.title ?? '';
      return store.deleteTask(taskId).then(() => {
        setDetailDialogOpen(false);
        setUndoAction({
          label: t('web.feedback.undo.task', { title }),
          run: async () => {
            // `restoreTask` 返回布尔而不是抛错：捞不回来（已被 purge）时
            // 必须变成**拒绝**，否则 `UndoReceipt` 会当成功把整条收掉 ——
            // 那正好把"失败不许静默"这条判据读反。规则住在 `restoreOrRefuse`，
            // 四处删除共用一份（各写一遍迟早分家）。
            await restoreOrRefuse(
              () => store.restoreTask(taskId),
              t('web.feedback.undo.refused', { title }),
            );
          },
        });
      });
    },
    [store, t],
  );

  /**
   * ── 行操作：右键上下文菜单（行操作 UX 重设计，2026-11）─────────────────
   *
   * ## 三条通路，一条判断
   *
   * | 通路 | 谁用 | 落地 |
   * |---|---|---|
   * | **右键** | 有鼠标的人 | 本文件的 `onContextMenu`（一个**委托**监听，挂在 `.ht-content` 上） |
   * | **键盘** | 没有鼠标的人 | `Shift+F10` / 菜单键 ⇒ 同一个处理函数（浏览器会替聚焦元素派发 `contextmenu`；个别引擎不派发，所以宿主另接了一条 `keydown`） |
   * | **点行 → 详情** | 所有人（**可发现的那一条**） | `openTask` 已有行为；窄档由下面的对话框接住 |
   *
   * 🔴 **为什么用委托，而不是在 `TaskRow` 上加一个 `onContextMenu` 属性**：
   * `packages/ui` 的 `TaskRow` 是四个端共用的一份，而"右键"是 **web 独有的输入方式**
   * （RN 上没有这个事件）⇒ 它属于 `apps/*` 的平台差异层（AGENTS §3.5）。
   * 委托还顺带解决了一件事：列表在页面上有两个渲染面（平铺 / 按日期分组），
   * 一个监听覆盖两处，不会出现"分组那一面忘了接"。
   *
   * 🔴 **右键不做任何选中**：它只开菜单。改选中会让右侧详情列跳走，
   * 而用户可能只是想删掉那条、继续看原来那条。
   */
  const [relationRequest, setRelationRequest] = useState<TaskRelationRequest>();
  const [rowMenu, setRowMenu] = useState<{
    taskId: string; x: number; y: number; trigger: HTMLElement; owner?: HTMLElement;
  } | null>(null);
  useLayoutEffect(() => {
    if (!rowMenu?.owner) return;
    const owner = rowMenu.owner;
    owner.dataset.taskContext = 'active';
    return () => { delete owner.dataset.taskContext; };
  }, [rowMenu]);

  /** 从任一后代元素回溯到"这是哪一行"（`task-item-<id>` 是共享行唯一的稳定 handle）。 */
  const taskIdFromEventTarget = (target: EventTarget | null): { taskId: string; row: HTMLElement } | null => {
    if (!(target instanceof Element)) return null;
    if (target.closest('input, textarea, [contenteditable="true"]')) return null;
    const prefixes = ['task-item-', 'kanban-card-', 'quadrant-row-', 'timeline-row-', 'timeline-bar-', 'timeline-lane-item-', 'calendar-agenda-task-', 'calendar-arrange-'];
    const row = target.closest(prefixes.map(prefix => `[data-testid^="${prefix}"]`).join(','));
    if (!(row instanceof HTMLElement)) return null;
    const id = row.dataset.testid ?? '';
    const prefix = prefixes.find(value => id.startsWith(value));
    return prefix && id.length > prefix.length ? { taskId: id.slice(prefix.length), row } : null;
  };

  const openRowMenuFromRow = useCallback((taskId: string, row: HTMLElement, x?: number, y?: number) => {
    const rect = row.getBoundingClientRect();
    /*
     * 没有指针坐标（键盘那条通路）⇒ 落在这一行的**左下角**：
     * 菜单从行的位置长出来，读者仍然知道"这是哪一条的菜单"。
     */
    const trigger = row.querySelector<HTMLElement>('[data-testid^="task-row-"][tabindex],[data-testid^="timeline-open-task-"]') ??
      (row.matches('button,[tabindex]') ? row : row.querySelector<HTMLElement>('button,[tabindex]')) ?? row;
    setRowMenu({ taskId, x: x ?? rect.left, y: y ?? rect.bottom, owner: row, trigger });
  }, []);

  /**
   * 从**面单**打开这一条的动作菜单（C2 第三枚「更多」）。
   *
   * 与上面那条同一个状态、同一个菜单本体，只是锚点由调用方给（按钮自己的下沿）——
   * 这里没有行元素可回溯：详情列与窄档对话框都可能在屏幕上看不到那一行。
   */
  const openRowMenuAt = useCallback((taskId: string, anchor: { x: number; y: number }, trigger: HTMLButtonElement) => {
    setRowMenu({ taskId, ...anchor, trigger });
  }, []);

  const touchMenu = useTouchMenu<HTMLDivElement>(taskIdFromEventTarget, openRowMenuFromRow, bulkSelecting || !!rowMenu);
  const handleTaskContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (bulkSelecting) return;
      const hit = taskIdFromEventTarget(event.target);
      if (hit === null) return;
      event.preventDefault();
      // ⚠️ 键盘派发的合成 `contextmenu` 坐标恒为 (0,0)：那不是"左上角"，
      //    而是"没有坐标"。按 0 处理会把菜单画到屏幕角上 —— 分离这两档。
      const hasPointer = event.clientX !== 0 || event.clientY !== 0;
      openRowMenuFromRow(hit.taskId, hit.row, hasPointer ? event.clientX : undefined, hasPointer ? event.clientY : undefined);
    },
    [openRowMenuFromRow, bulkSelecting],
  );

  const handleTaskContentClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const hit = taskIdFromEventTarget(target);
      if (hit === null || !hit.row.dataset.testid?.startsWith('task-item-')) return;
      if (bulkSelecting) return;
      const onTitle = target.closest('[data-testid^="task-title-"]') !== null;
      if (onTitle && taskPaneWillShow && selectedTaskId === hit.taskId) {
        inlineRenameSettledRef.current = false;
        setEditingRowTaskId(hit.taskId);
        return;
      }
      if (
        target.closest(
          'button, [role="button"], [role="checkbox"], input, textarea, select, a, summary',
        ) === null
      ) {
        openTask(hit.taskId);
      }
    },
    [bulkSelecting, openTask, selectedTaskId, taskPaneWillShow],
  );

  const handleTaskContentDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target;
      if (!(target instanceof Element) || bulkSelecting || !taskPaneWillShow) return;
      if (target.closest('[data-testid^="task-title-"]') === null) return;
      const hit = taskIdFromEventTarget(target);
      if (hit === null) return;
      selection.select('task', hit.taskId);
      inlineRenameSettledRef.current = false;
      setEditingRowTaskId(hit.taskId);
    },
    [bulkSelecting, taskPaneWillShow],
  );

  const handleTaskRowKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      // `ContextMenu` 是键盘上那枚菜单键；`Shift+F10` 是 Windows/Linux 的等价键。
      const wantsMenu = event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
      if (!wantsMenu || bulkSelecting) return;
      const hit = taskIdFromEventTarget(event.target);
      if (hit === null) return;
      event.preventDefault();
      openRowMenuFromRow(hit.taskId, hit.row);
    },
    [openRowMenuFromRow, bulkSelecting],
  );

  /**
   * 关菜单 + **把焦点还给那一行**。
   *
   * 🔴 不还焦点 = 键盘用户打开一次菜单之后，焦点落在 `body` 上，接下来
   * ↑↓ 不动、Tab 从头开始。`WebModalShell` 那一族由共享壳负责归还原位，
   * 菜单不是模态、壳不管这一格，所以由宿主补。
   */
  const closeRowMenu = useCallback(() => {
    if (!rowMenu) return;
    setRowMenu(current => current === rowMenu ? null : current);
    if (rowMenu.trigger.isConnected) rowMenu.trigger.focus({ preventScroll: true });
  }, [rowMenu]);

  // 栏回来了 / 换了视图 ⇒ 对话框自动退场，不留下两个都在画的同一张面单。
  useEffect(() => {
    if (taskPaneWillShow || selectedTaskId === null) setDetailDialogOpen(false);
  }, [taskPaneWillShow, selectedTaskId]);

  /** 菜单上那一条任务（有的数据层面已被删掉 ⇒ 菜单自己收走）。 */
  const rowMenuTask = rowMenu === null ? undefined : store.entities.tasks[rowMenu.taskId];
  /**
   * 菜单上那一条的**重复规则**（R3「跳过这一次」要不要出现）。
   *
   * 🔴 判据在领域层的 `repeatOf`：它对坏规则串返回 `undefined`（退化成"不重复"），
   * 所以壳里**不读** `repeatRule` 再判一次合法性 —— 那就是第二套裁决。
   * 这里直接读物化状态里的字段做"有没有规则"的存在性判断，交给
   * `TaskActions.repeatOf` 的同一套规则：`repeatRule` 与 `repeatDtstart` 必须成对。
   */
  const rowMenuRepeat =
    rowMenuTask === undefined ||
    rowMenuTask.repeatRule === undefined ||
    rowMenuTask.repeatDtstart === undefined
      ? undefined
      : rowMenuTask.repeatRule;
  useEffect(() => {
    if (rowMenu && (!rowMenuTask || !isLive(rowMenuTask) || rowMenuTask.purgedAt !== undefined ||
      !rowMenu.trigger.isConnected)) setRowMenu(null);
  }, [rowMenu, rowMenuTask, view, store.filter, detailDialogOpen]);

  /**
   * 直接子任务数 —— 危险档位的 `collateralImpact`。
   *
   * 🔴 口径来自领域层，不在宿主里数：删除只给**父任务**写墓碑，而
   * `buildTaskTree` 会把"父已删除"的子任务**提到顶层**（那是它文件头里
   * `promotedFromDeletedParent` 那条读时安全网）。所以"带子任务还删"的后果是
   * "子任务跑到顶层"，不是"子任务一起没了" —— 那句后果文案与这个数同源。
   */
  const rowMenuChildCount = useMemo(() => {
    if (rowMenu === null) return 0;
    const tree = buildTaskTree(Object.values(store.entities.tasks));
    return tree.nodeById.get(rowMenu.taskId)?.children.length ?? 0;
  }, [rowMenu, store.entities.tasks]);

  /** 行级无障碍文案。**每一项都是一整句**，不要用前缀拼标题。 */
  const taskRowLabels = useMemo(
    () => ({
      toggleOn: (row: SharedTaskRow) => t('web.shell.tasks.complete', { title: row.title }),
      toggleOff: (row: SharedTaskRow) => t('web.shell.tasks.uncomplete', { title: row.title }),
      selectOn: (row: SharedTaskRow) => t('web.shell.tasks.unselect', { title: row.title }),
      selectOff: (row: SharedTaskRow) => t('web.shell.tasks.select', { title: row.title }),
    }),
    [t],
  );

  const title = useMemo(() => {
    const headerView = view === 'settings' ? view : contentView;
    if (view === 'settings' && secondaryAccountSurface === 'profile') {
      return t('web.profile.overview.title');
    }
    const f = store.filter;
    /**
     * 🔴 标题由**当前视图**裁决；`store.filter` 只在任务视图里才有发言权。
     *
     * 原来这里是一张**白名单**（`VIEW_TITLED_BY_TAB`：列出"标题跟视图走"的视图），
     * 不在表上的就回落到读 filter。而日历是后来才加进 `MODULE_VIEW_TABS` 的
     * 模块视图，**没登记进那张表** —— 于是"在收集箱点过「重要不紧急」→ 再点日历"，
     * 内容区切过去了，标题还写着上一个视图残留的 filter。用户看到的是
     * 「日历页的页头挂着象限名」，而侧栏在日历视图下已经换成日历自己的了，
     * **没有任何入口能把它切回去**。
     *
     * 白名单要人记得登记，而"记得登记"不是机制。默认反过来之后，新增视图
     * 天然由自己的 tab 标签命名 —— 漏登记这条路不存在了。
     */
    /**
     * 🔴 2026-11-25：**只有任务视图**才允许用"某个象限名"当标题。
     * `view === 'quadrant'`（四象限看板）的标题**永远是「四象限」** —— 它是
     * 四个象限的合成视图，不是"某一个象限"。此前这里把 `view === 'quadrant'`
     * 也算进来，于是侧栏残留的象限筛选（如「不重要不紧急」）会顶掉看板标题，
     * 用户看到"四象限页的标题写着不重要不紧急"。产品负责人当场指出。
     */
    if (f.kind === 'quadrant' && headerView === 'tasks') {
      // 在任务视图里落在某个象限上就用**更具体的象限名**（「重要不紧急」比「四象限」有用）。
      const entry = QUADRANT_NAV.find(
        (n) => n.filter.kind === 'quadrant' && n.filter.quadrant === f.quadrant,
      );
      return entry === undefined ? t('web.shell.nav.quadrant') : t(entry.labelKey);
    }
    if (headerView === 'tasks') {
      if (f.kind === 'compound') {
        // 组合筛选没有固定名字：命中某条已存视图就用它的名字，否则给一个中性标题。
        return savedFilterNameOf(f) ?? t('web.filter.compoundTitle');
      }
      if (f.kind === 'all') return isInboxFilter(f) ? t('web.shell.nav.inbox') : t('web.shell.nav.allTasks');
      if (f.kind === 'today') return t('web.shell.nav.today');
      if (f.kind === 'tomorrow') return t('web.shell.nav.tomorrow');
      // 「最近 7 天」的标题就是那一行侧栏的名字 —— 它是**一条智能清单**，
      // 不是"某个日期的任务"，所以标题不需要跟着具体日期变。
      if (f.kind === 'next7Days') return t('web.shell.nav.next7Days');
      if (f.kind === 'assignedToMe') return t('web.shell.nav.assignedToMe');
      if (f.kind === 'completed') return t('web.shell.nav.completed');
      if (f.kind === 'abandoned') return t('web.shell.nav.abandoned');
      if (f.kind === 'project') {
        // 清单名是**用户自己的字**，原样显示、不翻译。
        return projects.projects.find((p) => p.id === f.projectId)?.name ?? t('web.shell.nav.project');
      }
      if (f.kind === 'tag') {
        // 同理：标签名也是用户自己的字，原样显示。
        return projects.tags.find((tag) => tag.id === f.tagId)?.name ?? t('web.shell.nav.tag');
      }
    }
    // 其余视图（日历 / 习惯 / 番茄钟 / 时间线 / 成长 / 便签 / 搜索 / 回收站 / 设置）：
    // 标题跟**视图**走。这些视图里没有"任务筛选"这回事。
    //
    // 🔴 取的是 `labelKey` 再 `t(...)`，**不是**表里的中文本身 ——
    // 模块级常量里不能有句子（见 `NavEntry.labelKey` 的注释）。
    // `t` 与 `view` 都进依赖：语言变了标题必须跟着变，视图换了标题也得跟着换。
    // `projects.projects` 同理 —— 清单改名后标题不该还是旧名字。
    const tab = VIEW_TABS.find((v) => v.key === headerView);
    return tab === undefined ? t('web.shell.nav.tasks') : t(tab.labelKey);
  }, [store.filter, projects.projects, projects.tags, view, contentView, secondaryAccountSurface, t]);

  /**
   * 快速捕获的**落点**：筛选真的停在某个清单时，新任务就留在那个清单。
   *
   * 🔴 这不是锦上添花。在这个面板停在「家庭装修」时按回车，任务以前**一定**
   * 落进收集箱 —— 于是它刚从眼前这条列表里消失，而界面从头到尾没说过这件事。
   * 用户能观察到的形态是"我加的任务不见了"，最难归因的那一类。
   *
   * 清单归属与日期分开决定。单日范围由 captureDateForFilter 提供日期。
   * 清单名取不到（被删了）也回 `undefined` —— 宁可不带 `projectId`，
   * 也不要写进一条已经不存在的清单。
   */
  const captureDestination = useMemo(() => {
    const f = store.filter;
    if (f.kind !== 'project') return undefined;
    const name = projects.projects.find((p) => p.id === f.projectId)?.name;
    // 🔴 名字必须是**用户自己的字**，原样进占位符、不翻译（与 `title` 同源）。
    return name === undefined ? undefined : { projectId: f.projectId, name };
  }, [store.filter, projects.projects]);

  /**
   * 🔴 #2「用户可见通知」的接线：把**已到点、还没投递**的提醒真的投出去。
   *
   * 在此之前 `reminders/store.ts` 早就把 `due` 算出来写进 state 了，
   * 而**没有任何东西读它** —— 用户可以建提醒、提醒能同步、能到点，
   * 到点之后什么都不会发生。全仓也一个 `new Notification(` 都没有。
   */
  useReminderNotifications();
  // 共享清单的实时信号（M5）：账号级的东西，用户停在哪一屏都该收到，所以挂在根上
  // —— 与提醒通知同一个挂载点（拆两处就会有一处被忘掉）。
  useShareActivitySignal();
  useShareRosterSignal();

  /** 全部便签（未删除、规范序 —— 见 `useNoteStore`）。 */
  const allNotes = useNoteStore(useShallow((s) => s.notes));

  /**
   * 共享清单入口的两块前置事实（W4）：
   * - `currentProject`：当前**停在**的清单行（智能清单不算 —— 它们是查看方式）。
   * - `syncConfigured`：同步已配置才有共享可谈；未登录时按钮出现只会走进死路。
   */
  const currentProject = useMemo(() => {
    const f = store.filter;
    if (view !== 'tasks' || f.kind !== 'project') return undefined;
    return projects.projects.find((p) => p.id === f.projectId);
  }, [store.filter, view, projects.projects]);
  /**
   * 🔴 停在某份**共享**清单上 ⇒ 拉一次那条下行的既有内容。
   * 判据本体与理由在 `features/share/use-share-open-pull.ts`（同一枚洞在 iOS 设备腿
   * L2 那一格实测抓到：实时信号只在"有人新写"时响，加入之前就在清单里的东西没人带）。
   */
  useShareOpenPull(currentProject?.shareId);
  const canUseBoard = enabledModules.has('kanban') && !tourView &&
    ((store.filter.kind === 'all' && visibleSmartSet.has('all')) || currentProject !== undefined);
  const showBoard = contentView === 'tasks' && canUseBoard && !bulkSelecting &&
    (currentProject ? projectViewModeOf(currentProject) === 'board' : allBoard);
  const [allGroup, chooseGroup] = useBoardGroup(projects.projects.length > 0);
  const [createdColumn, setCreatedColumn] = useState<string>();
  const inbox = isInboxFilter(store.filter);
  const group = currentProject || inbox ? 'priority' : allGroup;
  const layoutActions = !tourView && !bulkSelecting && (canUseBoard || store.filter.kind === 'all') ? (
    <TaskLayoutChoices value={showBoard ? group : 'list'} inProject={!!currentProject}
      enabled={canUseBoard} inbox={inbox}
      onChangeScope={() => {
        goToFilter(inbox ? ALL_TASKS_FILTER : INBOX_FILTER);
      }}
      onChoose={(next) => {
        if (currentProject) {
          if (showBoard !== (next !== 'list')) {
            void projects.setProjectViewMode(currentProject.id, next === 'list' ? 'list' : 'board');
          }
        } else {
          if (inbox && next === 'project') goToFilter(ALL_TASKS_FILTER);
          if (next !== 'list') chooseGroup(next);
          setAllBoard(next !== 'list');
        }
        setScopeDrawerOpen(false);
      }} />
  ) : undefined;
  const [planPreview, setPlanPreview] = useState<PlanPreview>();
  const planVisible = !tourView && !bulkSelecting && (contentView === 'timeline' ||
    (contentView === 'tasks' && store.filter.kind === 'today'));
  const dayPlan = useMemo(() => planVisible ? createTaskPlanner(store.entities, store.now, syncAccountId).next() : undefined,
    [planVisible, store.entities, store.now, syncAccountId]);
  const syncConfigured = !syncNeedsSignIn;

  /**
   * rail 上段「去哪看」= **任务 + 已启用的模块**。
   *
   * 🔴 **任务永远在**（它是这个应用本身，不给关）；`settings` / `trash` 归下段工具。
   * 顺序沿用 `VIEW_TABS`（DOM 顺序的事实源）。
   *
   * ⚠️ 它声明在这里而不是下面的 rail 段：搜索浮层的「快速跳转」列的**就是这张表**
   * （见 `quickActions`），而 `const` 没有提升 —— 放后面会撞 TDZ。
   */
  const focusInUse = useFocusStore(s => s.state.phase !== 'idle');
  const showFocus = view === 'focus' || focusInUse;
  const visibleMainTabs = useMemo(
    () =>
      VIEW_TABS.filter(
        (v) =>
          v.key !== 'settings' &&
          v.key !== 'trash' &&
          v.key !== 'kanban' &&
          // 「任务」与「搜索」常驻（不给关）；其余视图由功能模块开关决定。
          (v.key === 'tasks' || v.key === 'search' || (v.key === 'focus' && showFocus) || enabledModules.has(v.key as ShellModuleKey)),
      ),
    [enabledModules, showFocus],
  );
  /**
   * 切到一个视图（rail 的 tab、搜索里的「快速跳转」共用）。
   *
   * 与 tab 自己的 `onClick` **逐字同形**：先清 `settingsFocus`，再切视图。
   * "用户自己导航 = 不做定位"这条规则只有一份，多一处就多一处漂移
   *（漏掉 `setSettingsFocus(undefined)` 的表现是：这次进设置页自己滚了一下）。
   */
  const goToView = useCallback(
    (key: ViewKey) => {
      // 🔴 "从哪儿来"必须**在 setView 之前**记。浮层一挂起来，面板输入框的 `autoFocus`
      // 就抢走焦点，等到 effect 再读 `activeElement` 读到的是**浮层自己** ——
      // 于是"焦点还回触发器"这条从来没成立过（2026-10-01 真浏览器量到：Esc 关掉搜索后
      // `document.activeElement` 是 `BODY`，而那个 effect 记下的触发器正要被卸载）。
      if (key === 'search' || key === 'settings') {
        const active = document.activeElement;
        sheetReturnFocus.current =
          active instanceof HTMLElement && active !== document.body ? active : null;
      }
      setSettingsFocus(undefined);
      setView(key);
    },
    [],
  );

  /**
   * 「快速跳转」的候选 = **rail 上真有的目的地 + 用户的清单与标签**。
   *
   * 🔴 从 `visibleMainTabs` 派生，**不是**从 `VIEW_TABS`：关掉的功能模块不在 rail 上，
   * 却能从搜索里跳过去，等于给用户一个"看不见、跳到了也找不到回来"的视图。
   * ⚠️ 「搜索」自己排掉 —— 人就在搜索浮层里，那是一条按下去什么都没发生的行。
   *
   * `keywords` 只给视图：本地化后的名字（「日历」）覆盖不到有人打 `calendar`，
   * 而 key 本来就是英文的视图标识。清单/标签的名字**是**用户起的，
   * 补任何通用词都会让"打一个词跳出十几条"，那是筛掉的结果又被捞回来。
   */
  const quickActions = useMemo<QuickAction[]>(
    () => [
      ...visibleMainTabs
        .filter((tab) => tab.key !== 'search')
        .map((tab) => ({
          id: `view:${tab.key}`,
          label: t(tab.labelKey),
          group: 'view' as const,
          hint: t('web.search.hint.view'),
          keywords: [tab.key],
          onSelect: () => goToView(tab.key),
        })),
      // 回收站也是**侧栏底部**那一行（2026-11-04 滴答对齐 D2 从 rail 搬过来的），
      // 跳过去和点它等价 —— 而它是此刻**唯一**在非任务视图也走得通的路。
      // ⚠️ 读模块级的 `SIDEBAR_TOOL_TABS` 而不是把它复制一份：那张表的家在 `view-tabs.ts`。
      ...SIDEBAR_TOOL_TABS.map((tab) => ({
        id: `view:${tab.key}`,
        label: t(tab.labelKey),
        group: 'view' as const,
        hint: t('web.search.hint.view'),
        keywords: [tab.key],
        onSelect: () => goToView(tab.key),
      })),
      ...projects.projects.map((project) => ({
        id: `project:${project.id}`,
        label: project.name,
        group: 'project' as const,
        hint: t('web.search.hint.project'),
        // ⚠️ 这里的 `onSelect` 是**搜索面板自己的字段**（拾取这一条候选），和清单/标签那一格的
        // "选中"不是一回事：实参走 `goToFilter` ⇒ 容器从来不进选中宇宙（工单 §8.122 / C1 #14 A）。
        // rail 上那两行同动作的名字已改成 `onFilterWith`，这里没改是因为它属于 `QuickAction` 契约、
        // 视图项与回收站项也共用同一个字段名。**按 `onSelect` 形状扫选中消费方会把这两行读成已接**
        // （工单 §8.96 那条 grep 配方就是这类探针）—— 名册（`check-selection-single-source` 断言 I/D）
        // 认的是 `useSelected('…')` / `selection.select('…')`，所以它不会读错；人读的时候带这句。
        onSelect: () => goToFilter({ kind: 'project', projectId: project.id }),
      })),
      ...projects.tags.map((tag) => ({
        id: `tag:${tag.id}`,
        label: tag.name,
        group: 'tag' as const,
        hint: t('web.search.hint.tag'),
        onSelect: () => goToFilter({ kind: 'tag', tagId: tag.id }),
      })),
    ],
    [visibleMainTabs, projects.projects, projects.tags, t, goToView, goToFilter],
  );

  /**
   * 键盘光标指着结果里的第几条（{@link CURSOR_IN_INPUT} = 还在输入框里）。
   *
   * 🔴 它**只能住在宿主**，不能住进共享面板：RN 0.84.1 的 `TextInput` 类型上
   * 只有 `onKeyPress`、没有 `onKeyDown`，而 react-native-web 的 `TextInput`
   * 又在 keydown 里无条件 `stopPropagation()`（§7 第 80 条）——
   * "面板自己听键"这条路在两端都不成立。所以宿主听键、把光标传进去，
   * 而**怎么走**（越界、空结果不许有幽灵光标）是 `search/model.ts` 的纯函数。
   *
   * ⚠️ 它是**视图态**，不进 store、不进 op-log：换设备不该同步"我上次按了几次下箭头"。
   */
  const [searchCursor, setSearchCursor] = useState<number>(CURSOR_IN_INPUT);

  /**
   * 搜索结果 —— **两个域函数各管一半**，不在这里重写匹配逻辑。
   *
   * ⚠️ 输入被 `trim()`：`searchTasks` 对空查询返回"全部"，所以"还没输入"
   * 这个状态必须在**渲染层**判（见 `SearchPanel` 的 `prompt`），
   * 否则一打开浮层就会把整个库列出来。
   *
   * 🔴 「快速跳转」用的是**另一个**判据（`filterQuickActions`）：它能匹配清单名
   * 与标签名，而任务搜索**刻意不**匹配（`domain/search.ts` 文件头第 1 条）。
   * 这不矛盾 —— 那一半给出的替代说法就是"想按清单找就去点清单"，这一组是那个"点"。
   */
  const searchResults = useMemo(() => {
    const q = searchQuery.trim();
    if (q === '') return { tasks: [], notes: [], quick: [] as QuickAction[] };
    return {
      tasks: sortTasks(searchTasks(Object.values(store.entities.tasks), q)),
      notes: searchNotes(allNotes, q),
      quick: filterQuickActions(quickActions, q),
    };
  }, [searchQuery, store.entities.tasks, allNotes, quickActions]);

  /**
   * 摊平成**有序**的一维结果 —— 键盘光标数的是这个数组的下标。
   *
   * 顺序（任务 → 便签 → 快速跳转）由共享的 `buildResultEntries` 定义，
   * 面板渲染分组用的是同一条，所以"高亮第 3 条"与"看得见第 3 条"不会分家。
   */
  const searchEntries = useMemo(() => buildResultEntries(searchResults), [searchResults]);

  /**
   * 光标当前指着哪一条。
   *
   * ⚠️ `?? null` 不是装饰：边打字边按方向键时结果会**变短**，光标下标可能越界。
   * 越界就当没有光标（回车什么都不做），下一支方向键会由 `moveCursor` 绕回 0。
   */
  const activeSearchEntry =
    searchCursor === CURSOR_IN_INPUT ? null : (searchEntries[searchCursor] ?? null);

  /** 搜索面板要的全部文案（共享层不许 `import '@heyta/i18n'`，所以由宿主注入）。 */
  const searchLabels = useMemo(
    () => ({
      title: t('web.search.title'),
      placeholder: t('web.search.placeholder'),
      tasksSection: t('web.search.tasksSection'),
      notesSection: t('web.search.notesSection'),
      quickSection: t('web.search.quickSection'),
      prompt: t('web.search.prompt'),
      noResults: t('web.search.noResults'),
      count: (n: number) => t('web.search.count', { count: n }),
      taskRow: {
        toggleOn: (row: { title: string }) => t('web.shell.tasks.complete', { title: row.title }),
        toggleOff: (row: { title: string }) => t('web.shell.tasks.uncomplete', { title: row.title }),
      },
      // 🔴 只有 web 传这一项：触屏端没有 esc / ↵，面板对没传的形态**不渲染**那排芯片。
      keyHints: {
        navigate: t('web.search.keys.navigate'),
        open: t('web.search.keys.open'),
        close: t('web.search.keys.close'),
      },
    }),
    [t],
  );

  /**
   * 输入变了：查询词与光标**一起**归位。
   *
   * 🔴 光标不能留在"第 5 条"上。结果集每敲一个字都换一批，旧下标多半指向
   * 另一条完全不同的行（或越界）—— 症状是"我改了个字，回车打开了一个我没选的东西"。
   */
  const onSearchQueryChange = useCallback((next: string) => {
    setSearchQuery(next);
    setSearchCursor(CURSOR_IN_INPUT);
  }, []);

  /**
   * 打开一条便签结果 = **选中它并进便签视图**（浮层挂在 `view` 上，切过去就自然关掉）。
   * 点与 ↵ 共用这一条，出口才不会漂成两份。
   *
   * 🔴 `noteId` 以前是**丢掉的**（回调签名不带参数，TS 不报错），于是"点了搜索结果
   * 里的便签"只换来一次视图切换 —— 与上面 `openTaskFromSearch` 那条 2026-09-30 修掉的
   * 缺陷同一个形状。选中态成为一等状态之后，这里必须把它写进去，
   * 便签面板才知道要打开哪一条。
   */
  const openNoteFromSearch = useCallback((noteId: string) => {
    selection.select('note', noteId);
    setSettingsFocus(undefined);
    setView('notes');
  }, []);

  /**
   * 打开光标所指的那一条 —— ↵ 与鼠标点**共用**这一条分派。
   *
   * 三类目的地的"打开"是三件事（任务是"跳到它并滚进视野"、便签是"进那一页"、
   * 跳转项是"跑它自己带的 `onSelect`"），但判据必须只有一个出处。
   */
  const openSearchEntry = useCallback(
    (entry: SearchResultEntry) => {
      if (entry.kind === 'task') {
        openTaskFromSearch(entry.id);
        return;
      }
      if (entry.kind === 'note') {
        openNoteFromSearch(entry.id);
        return;
      }
      // 跳转项的动作住在宿主给的 `quickActions` 里，这里只按 id 找回它。
      quickActions.find((action) => action.id === entry.id)?.onSelect();
    },
    [openTaskFromSearch, openNoteFromSearch, quickActions],
  );

  /**
   * 每次**打开**浮层把光标送回输入框。
   *
   * ⚠️ 上一次关浮层时光标可能停在第 3 行，而查询词关掉并不会清空 ——
   * 不归位的话按一次 ↓ 会跳到第 4 行，用户看到"光标凭空出现在中间"。
   */
  useEffect(() => {
    if (view === 'search') setSearchCursor(CURSOR_IN_INPUT);
  }, [view]);

  /**
   * 搜索浮层的键盘导航：↑↓ 在结果里走，↵ 打开光标那一条。
   *
   * 🔴 与 Esc 那条一样必须挂**捕获阶段**（§7 第 80 条）：焦点常态就在面板的
   * `TextInput` 里，而它在 keydown 上无条件 `stopPropagation()` ——
   * 挂在冒泡阶段的话这套快捷键**从来没被按通过**，而单测全绿。
   * ⚠️ 带修饰键的先让路：`⌘↑`／`⌥↓` 是系统的；`Shift+↑↓` 是输入框里选文字，
   *    不是走结果。抢过来的表现不是报错，是"快捷键坏了"。
   * ⚠️ 回车在**没有光标**时什么都不做（光标还在输入框里 = 用户想接着打字），
   *    所以这里读的是解析后的 `activeSearchEntry`，不是"有没有结果"。
   */
  useEffect(() => {
    if (view !== 'search') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (event.shiftKey) return;
        // 不拦的话页面会在浮层后面滚，看起来像"光标跳走了"。
        event.preventDefault();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        setSearchCursor((current) => moveCursor(current, searchEntries.length, delta));
        return;
      }
      if (event.key === 'Enter' && activeSearchEntry !== null) {
        event.preventDefault();
        openSearchEntry(activeSearchEntry);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [view, searchEntries, activeSearchEntry, openSearchEntry]);

  /**
   * ⌘ / Ctrl+K 开合搜索。
   *
   * 值得为它加一个界面上没画出来的入口：这是键盘用户找"搜索"的第一反应
   *（macOS 聚焦、VS Code、Linear 都是这条），而 rail 上那个放大镜要先移动鼠标。
   * 🔴 监听**不挂在 `view === 'search'` 上** —— 它得能在任何视图里打开，
   *    也要能在浮层开着时把它关掉。关掉走 `closeSecondarySurface`，与 Esc
   *    同一个出口，"焦点还回触发器"这条行为才不会三条出口各一份。
   * ⚠️ 打开时**不**清空查询词：点 rail 那个放大镜也不会清，两条入口必须同形。
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || !(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      if (view === 'search') {
        closeSecondarySurface();
        return;
      }
      goToView('search');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [view, closeSecondarySurface, goToView]);

  /**
   * 命令面板 / 快捷键一览的键位（覆盖图谱 #6 / #7）。
   *
   * 🔴 与搜索分开、并列存在：`⌘K` 仍是搜索（现有判据锁死），这里给 `⌘⇧P`（面板）
   *    与 `⌘/`（一览）。键位判断走 `@heyta/ui` 的 `matchShortcut`（纯函数），
   *    本处只做"命中 → 开哪个态"的接线。
   */
  const paletteBindings = useMemo<ShortcutBinding[]>(
    () => [
      ...COMMAND_PALETTE_COMBOS.map((combo) => ({ id: 'commandPalette', combo })),
      ...SHORTCUT_OVERVIEW_COMBOS.map((combo) => ({ id: 'shortcutOverview', combo })),
    ],
    [],
  );

  const openPalette = useCallback((mode: 'commands' | 'shortcuts') => {
    setPaletteMode(mode);
    setPaletteOpen(true);
  }, []);

  const closePalette = useCallback(() => setPaletteOpen(false), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey) return;
      const hit = matchShortcut(paletteBindings, keyComboFromEvent(event));
      if (hit === undefined) return;
      event.preventDefault();
      openPalette(hit === 'shortcutOverview' ? 'shortcuts' : 'commands');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [paletteBindings, openPalette]);

  /** 「新建任务」= 切到任务视图并把光标放进收集框（复用既有输入框，不另建一个）。 */
  const focusCapture = useCallback(() => {
    goToView('tasks');
    const focus = () =>
      document.querySelector<HTMLElement>('[data-testid="capture-input"]')?.focus();
    // 视图切换是异步提交的：等两帧后再聚焦，避免"切过去时输入框还没挂载"。
    requestAnimationFrame(() => requestAnimationFrame(focus));
  }, [goToView]);

  const paletteCommands = useMemo<Command[]>(() => {
    const list: Command[] = quickActions.map((action) => ({
      id: `nav:${action.id}`,
      title: action.label,
      group: 'navigate',
      keywords: action.keywords,
      run: action.onSelect,
    }));
    list.push({
      id: 'create:task',
      title: t('web.commandPalette.newTask'),
      group: 'create',
      keywords: ['task', 'add'],
      run: focusCapture,
    });
    list.push({
      id: 'open:search',
      title: t('web.commandPalette.openSearch'),
      group: 'open',
      keywords: ['search'],
      run: () => goToView('search'),
    });
    list.push({
      id: 'open:settings',
      title: t('web.commandPalette.openSettings'),
      group: 'open',
      keywords: ['settings', 'preferences'],
      run: () => goToView('settings'),
    });
    list.push({
      id: 'open:toggleDetail',
      title: t('web.commandPalette.toggleDetail'),
      group: 'open',
      keywords: ['detail'],
      run: toggleDetailPane,
    });
    const selectedForTemplate =
      selectedTaskId === null ? undefined : store.entities.tasks[selectedTaskId];
    if (selectedForTemplate !== undefined && selectedForTemplate.deletedAt === undefined) {
      list.push({
        id: 'create:templateFromTask',
        title: t('web.commandPalette.saveAsTemplate'),
        group: 'create',
        keywords: ['template', 'save'],
        run: () => {
          const title = selectedForTemplate.title.trim();
          if (title !== '') void store.saveTaskAsTemplate(selectedForTemplate.id, title);
        },
      });
    }
    for (const tpl of aliveTemplates(Object.values(store.entities.taskTemplates ?? {}))) {
      list.push({
        id: `create:fromTemplate:${tpl.id}`,
        title: t('web.commandPalette.createFromTemplate', { name: tpl.name }),
        group: 'create',
        keywords: ['template', tpl.name],
        run: () => {
          void store.createTaskFromTemplate(tpl.id);
        },
      });
    }
    return list;
  }, [quickActions, t, goToView, toggleDetailPane, focusCapture, selectedTaskId, store.entities.tasks, store.entities.taskTemplates]);

  const paletteLabels = useMemo(
    () => ({
      title: t('web.commandPalette.title'),
      inputAria: t('web.commandPalette.inputAria'),
      placeholder: t('web.commandPalette.placeholder'),
      noResults: t('web.commandPalette.noResults'),
      groupLabels: {
        navigate: t('web.commandPalette.group.navigate'),
        create: t('web.commandPalette.group.create'),
        open: t('web.commandPalette.group.open'),
      },
      shortcutsEntry: t('web.commandPalette.shortcutsEntry'),
      shortcutsTitle: t('web.shortcuts.title'),
      scopeLabels: {
        global: t(SHORTCUT_SCOPE_LABEL_KEYS.global),
        navigation: t(SHORTCUT_SCOPE_LABEL_KEYS.navigation),
        palette: t(SHORTCUT_SCOPE_LABEL_KEYS.palette),
      },
    }),
    [t],
  );

  const paletteShortcuts = useMemo<ResolvedShortcut[]>(
    () =>
      SHORTCUT_CATALOG.map((entry) => ({
        id: entry.id,
        label: t(entry.labelKey),
        combos: entry.combos,
        scope: entry.scope,
      })),
    [t],
  );

  /**
   * 把光标那一行滚进视野。
   *
   * 只能在宿主做：共享层不许碰 DOM（它要跑在 RN 上），而"按 8 次 ↓ 之后
   * 高亮行滚出面板"在四端是同一个问题。
   * 🔴 选择器必须限定在面板**里面**：搜索是浮层，下层视图仍在渲染，
   * 而面板里的任务行与列表里的用的是**同一个** `data-testid="task-item-<id>"` ——
   * 全局 `querySelector` 命中哪一个取决于 DOM 顺序，症状是"这边按方向键，
   * 后面那个列表在滚，光标那一行没动"。
   */
  useEffect(() => {
    if (view !== 'search' || activeSearchEntry === null) return;
    const testID =
      activeSearchEntry.kind === 'task'
        ? `task-item-${activeSearchEntry.id}`
        : `search-panel-${activeSearchEntry.kind}-${activeSearchEntry.id}`;
    document
      .querySelector<HTMLElement>('[data-testid="search-panel"]')
      ?.querySelector<HTMLElement>(`[data-testid="${testID}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [view, activeSearchEntry]);


  /**
   * 次级浮层的标准出口：**Esc 关掉，回到"从哪来"的那个视图**。
   *
   * 搜索与设置共用这一条 —— 它们同形态（`aria-modal=false` 的浮层、下层继续渲染），
   * 退出口也必须同形。🔴 搜索面板**没有 ✕**（2026-10-01 改成聚焦搜索形态时删掉了：
   * 那个位置放一个关闭按钮，与"这一行就是打字的地方"抢注意力），
   * 出口只有 Esc、点 scrim、⌘K 三条，全部走 `closeSecondarySurface`；
   * 设置这边由下面那个 `.ht-sheet__close` 提供。
   *
   * 🔴 必须挂在**捕获阶段**（`capture: true`）。面板的输入框是共享层
   * `SearchPanel` 的 RN-web `TextInput`，它在自己的 keydown 处理器里
   * **无条件 `stopPropagation()`**（react-native-web #612："Prevent key events
   * bubbling"）—— 冒泡阶段挂在 window 上的监听器**永远收不到**焦点在输入框里
   * 时的按键（输入框 autoFocus，那正是常态）。实测：keyup 能到 window、
   * keydown 到不了。捕获阶段在下传时先于目标处理器触发，才拦得到。
   *
   * 隐私面板可能在设置之上打开，且它的 window 捕获监听注册得更晚。
   * 底层必须主动让路；顶层 stopImmediatePropagation 阻止不了已经执行的监听。
   */
  useEffect(() => {
    if (view !== 'search' && view !== 'settings') return;
    const onKey = (event: KeyboardEvent) => {
      if (usePrivacyStore.getState().open || useSyncStore.getState().signInOpen || event.isComposing || event.keyCode === 229) return;
      // 设置之上的模态层独占本次 Esc，避免连同设置一起关闭。
      if (event.key === 'Escape' && !document.getElementById('app-update-title')) {
        closeSecondarySurface();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [view, closeSecondarySurface]);

  /**
   * 开关一个功能模块。
   *
   * 🔴 **立刻落盘、立刻反映到 rail**：把"存哪儿"与"看到什么"分成两步，
   * 会出现"开关动了、导航没变"，而用户会以为坏了。
   */
  const onToggleModule = useCallback((key: ShellModuleKey) => {
    setEnabledModules((current) => {
      const next = toggleModule(current, key);
      saveEnabledModules(next);
      return next;
    });
  }, []);

  /** 智能清单：三态可见性改动立刻落盘、立刻反映到侧栏（与功能模块同一条）。 */
  const onSetSmartListVisibility = useCallback(
    (key: SmartListKey, visibility: SmartListVisibility) => {
      setSmartListConfig((current) => {
        const next = setSmartListVisibility(current, key, visibility);
        saveSmartListConfig(next);
        return next;
      });
    },
    [],
  );

  const onOpenModuleSettings = useCallback((key: ShellModuleKey) => {
    if (key === 'calendar') {
      setSettingsAnchor('calendarSubscriptions');
      return;
    }
    if (key === 'focus' || key === 'habits') {
      setEnabledModules((current) => {
        if (current.has(key)) return current;
        const next = toggleModule(current, key);
        saveEnabledModules(next);
        return next;
      });
      setAssistantExpanded(false);
      setSettingsFocus(undefined);
      setView(key);
    }
  }, []);

  /** 通知行为默认值改动立刻落盘（与功能模块同一条：即时生效、无保存按钮）。 */
  const onChangeNotificationDefaults = useCallback((next: NotificationDefaults) => {
    setNotificationDefaults(next);
    saveNotificationDefaults(next);
  }, []);



  /**
   * AI 面：**一个 Agent，一个聊天入口**。
   *
   * 工具调用是 Agent 的内部执行过程，不再作为与会话并列的产品面板展示。
   * 这样用户只需要理解「我想让助手做什么」，而不是先判断「应该打开工具还是会话」。
   * 写入仍然遵守提案 → 用户确认的安全边界，工具目录与授权继续留在设置里。
   * 这一份 JSX 同时是右栏内容与窄屏回退内容，挂载点不变，未决披露状态也不丢。
   *
   */
  const aiPanels = (
    contentView === 'tasks' ? (
      <section className="ht-ai-agent-surface" data-testid="ai-agent-surface">
        <AssistantPanel
            /* 接线开关：`?cloudHarness=1` 打开云端 Agent Harness（读/写+可撤销）；默认走既有路径。 */
            useCloudHarness={typeof window === 'undefined' || new URLSearchParams(window.location.search).get('cloudHarness') !== '0'}
            expanded={assistantWorkspace}
            onToggleExpanded={() => {
              setAssistantPanelOpen(assistantWorkspace);
              setAssistantExpanded(!assistantWorkspace);
            }}
            onClose={() => {
              setAssistantExpanded(false);
              setAssistantPanelOpen(false);
              document.querySelector<HTMLElement>('[data-testid="rail-assistant"]')?.focus();
            }}
            routing={aiRouting}
            onSignIn={() => useSyncStore.getState().openSignIn()}
            onConsent={(consents) => {
              setAiSettings((previous) => {
                const next = { ...previous, consents };
                saveAiSettings(next);
                return next;
              });
            }}
            consents={aiSettings.consents}
            secrets={aiSecrets}
            memoryEnabled={aiSettings.memoryEnabled}
            getDurationPreferenceHints={getDurationPreferenceHints}
            healthSnapshot={aiSettings.health}
            onHealth={(health) => {
              setAiSettings((previous) => {
                const next = {
                  ...previous,
                  health: toHealthSnapshot(health, Date.now()),
                };
                saveAiSettings(next);
                return next;
              });
            }}
        />
      </section>
    ) : null
  );


  /*
   * `/admin` 这个地址：整棵树换成后台壳，不画应用本体。
   *
   * 🔴 位置是刻意的 —— 必须在**所有 hook 之后**。往上挪一行，`/admin` 就会在
   * 第一个条件分支处违反 rules-of-hooks，症状是"只有这一个地址打不开、
   * 别处全好"，而报错只在那一个 URL 上出现。
   *
   * 地址只在挂载这一次读：后台壳里点分区改的是 `store.activeTab`，**不改地址**，
   * 所以这里不监听 popstate，也不需要路由库（ADR-0038 §3.3）。
   *
   * ⚠️ 这里判的是"该画哪个壳"，不是权限。权限只有服务端 `requireAdmin` 那一个
   * 裁决者（§4.3）：手工把地址敲成 `/admin` 的人拿到的是一个说明原因的页面，
   * 不是一条数据。
   */
  if (isAdminConsoleLocation()) {
    return (
      <>
        <AdminConsolePage />
        {appLockEnabled && locked ? <LockScreen onUnlocked={() => setLocked(false)} /> : null}
      </>
    );
  }

  return (
    /*
      🔴 共享层的主题在**这里**交出去（唯一的 `value`）。

      下面各功能还各自包了一层 `<HeytaUiProvider>`（`check:ui-provider` 要求
      消费者在 Provider 子树之内），它们没有 `value` ⇒ 会**继承**这一层的值
      （见 `packages/ui/src/theme.tsx`）。所以宿主只需要在这里说一次。

      🔴 「去设置」的导航通道同理挂在下一层：四个 AI 面板里，捕获那个是
      `CaptureComposer` 渲染的，而那个文件不在本轮的写入白名单里。
      用 context 让**唯一的新接入点**留在 `App.tsx`（视图切换本来就在这里），
      而不是为一个导航参数去改别的功能。
    */
    <HeytaUiProvider value={uiTheme} locale={locale}>
      {/*
        🔴 助手面那份**未决状态**必须住在两个挂载点的**共同祖先**下，
        所以 Provider 只能开在这里（`panel-ephemeral.tsx` 文件头写了为什么：
        换挂载点=换子树=重挂载，而它不能让一次未决的出境披露跟着没）。
        挂在 `aiPanels` 那一份 JSX 里等于没有 —— 两份子树会各得一个 Provider 实例。
      */}
      <NoteDraftProvider>
      <PlanPreviewContext.Provider value={setPlanPreview}>
      <PanelEphemeralProvider>
      <AiSettingsNavigationContext.Provider value={openAiSettings}>
      <div
        className={`ht-app${withSidebar ? ' ht-app--with-sidebar' : ''}`}
        // 🔴 详情列的**用户选择**（不是几何判断）落在这里，CSS 按它把轨道归零 +
        // 不渲染那一列（`styles/app/base.css`）。两条各管一件事，见上面那段注释。
        data-detail={detailPane}
        // 🔴 独立设置窗口：壳（rail / 主区 / 详情列）由 CSS 收起，只留设置自己。
        //    用属性而不是"条件渲染整棵壳" —— 后者会让设置面板在窗口里重挂载一次，
        //    而它带着未决的订阅/授权状态（与上面那段 Provider 理由同源）。
        data-settings-standalone={settingsStandalone ? '' : undefined}
        data-assistant-workspace={assistantWorkspace ? '' : undefined}
        data-detail-agent={assistantPanel ? '' : undefined}
        // 详情挂载点保留，只有实际内容占据轨道。
        data-detail-empty={detailHasContent ? undefined : ''}
        // 🔴 W2（审计 §4.2）：设置浮层是独占注意力的主表面，不能跟详情列同屏抢空间
        // （`evidence/detail-pane-overlay/settings-sheet.png` 那张"设置 ~60% + 任务面单
        // ~30% 并排、无遮罩无主次"的实测图）。浮层开着 ⇒ 这一栏整根退场
        // （`hidden` 出 a11y 树 + `[data-detail-suppressed]` 把轨道归零，规则在 base.css）；
        // 关掉后选中态天然恢复 —— 选中住在 store 里，从未被清。它与 `data-detail-empty`
        // 是**两条规则**：那条说"没内容"，这条说"有内容也要让位给浮层"。
        data-detail-suppressed={view === 'settings' ? '' : undefined}
        onDragOver={handleAppDragOver}
        onDragLeave={(event) => {
          if (event.relatedTarget === null || !(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
            clearWorkspaceDropOver();
          }
        }}
        onDrop={handleAppDrop}
      >
      {/*
        ═══════════════════════════════════════════════════════════════════════
        🔴 外壳分三层（2026-09-29，落实 `dida-view-unification.md` §1.3 / §4.1 / §4.4）
        ═══════════════════════════════════════════════════════════════════════

        原来这里只有 `ht-sidebar` + `ht-main` 两层，而**四类东西堆在同一列**：
        视图（9 个）、范围筛选（收集箱/今天/已完成）、四象限筛选、"清单/标签"。
        其中「四象限」这个词还**同时**指两件不同的事：

          · `view === 'quadrant'` → 渲染 `QuadrantBoard`（2×2 网格）
          · `goToFilter({kind:'quadrant'})` → **一律 `setView('tasks')`**，
            也就是"任务列表按单个象限筛选"

        ⇒ 用户点侧栏的「四象限」，得到的**不是**那个四象限视图。这就是
        "切视图与切筛选混为一谈"的实测形态。

        现在的分层（与滴答同构）：

          ┌──────┬──────────┬─────────────────────────┐
          │ rail │ sidebar  │ main                     │
          │ 视图 │ 当前视图 │ header + content         │
          │      │ 的范围   │                         │
          └──────┴──────────┴─────────────────────────┘

        · **rail**：上段「去哪看」= **4 个视图 + 1 个「更多」**，下段贴底 = **工具（设置）**；
          ⚠️ 按钮数刻意压到最少（产品负责人 2026-09-29：「左边的侧边栏那个按钮应该尽可能地减少」），
          依据是滴答 rail 的实测清单（见 `MODULE_VIEW_TABS` 上方的说明）；
        · **sidebar**：**只放"当前视图的范围"**，没有范围的视图不显示它。
          有范围的现在是两个：`tasks`（智能清单 / 按象限筛选 / 清单 / 标签）和
          `calendar`（迷你月历 + "看得见哪些清单/标签"的勾选）。
          🔴 后者是 2026-09-30 改的：这里原来写着"日历/四象限/习惯视图里 ②直接消失"，
          而产品负责人给的日历参考图左边**就有**这一列 —— 判据本来就是
          "这个视图有没有范围"，不是"只有任务视图有"。
        · **main**：标题 + 工具 + 内容。

        ⚠️ 四象限视图**仍然不显示 sidebar** —— 它的 2×2 网格自己就是完整语义。
      */}
      {/* `onPointerOver` / `onFocus` 在 React 里都会冒泡 ⇒ 挂在 nav 上就覆盖了
          全部 rail 按钮（视图 tab、工具、铃铛、帮助），不必给每个按钮加 props。
          见 `RailNavigation` 中的 `anchorLabel()`：它只写 CSS 自定义属性，不产生 state。 */}
      <RailNavigation
        view={tourView ?? view}
        visibleMainTabs={visibleMainTabs}
        syncEmail={syncEmail}
        syncNeedsSignIn={syncNeedsSignIn}
        growthEnabled={enabledModules.has('growth')}
        assistantActive={assistantWorkspace}
        onOpenAssistant={() => { setSettingsFocus(undefined); setView('tasks'); setAssistantPanelOpen(false); setAssistantExpanded(true); }}
        onNavigate={(key) => {
          // 全屏助手沿用任务视图。只有在任务列表里重选任务才清空范围。
          if (key === 'tasks' && view === 'tasks' && !assistantWorkspace) {
            goToFilter(store.primaryScope);
            return;
          }
          setAssistantExpanded(false);
          setSettingsFocus(undefined);
          setView(key);
        }}
        onSignIn={() => useSyncStore.getState().openSignIn()}
        onOpenSettings={() => {
          setSecondaryAccountSurface('settings');
          setSettingsReturnSurface(undefined);
          setSettingsFocus(undefined);
          setView('settings');
        }}
        onOpenProfile={() => {
          setSecondaryAccountSurface('settings');
          setSettingsReturnSurface(undefined);
          setSettingsFocus(undefined);
          setSettingsAnchor('profile');
          setView('settings');
        }}
        onOpenProfileCenter={() => {
          setSecondaryAccountSurface('profile');
          setSettingsReturnSurface(undefined);
          setSettingsAnchor(undefined);
          setView('settings');
        }}
        onOpenGrowth={() => {
          setSettingsFocus(undefined);
          setView('growth');
        }}
        onOpenHelp={() => {
          setSecondaryAccountSurface('settings');
          setSettingsReturnSurface(undefined);
          setSettingsFocus(undefined);
          setView('settings');
          setSettingsAnchor('help');
        }}
      />

      {/*
        sidebar **只在有范围的视图里出现**，而且每个视图渲染**自己那一列**：
        `tasks` = 智能清单 / 按象限筛选 / 清单 / 标签（单选筛选）；
        `calendar` = 迷你月历 + 显示范围（多选勾选，见 `features/calendar/CalendarSidebar`）。
        其余视图（四象限 / 习惯 / 时间线 / 便签 / 回收站 / 设置…）没有范围，主区吃满。
      */}
      {contentView === 'tasks' ? (
        <ScopeDrawer open={scopeDrawerOpen} onClose={() => setScopeDrawerOpen(false)}>
        <SidebarFrame variant="tasks" label={t('web.shell.nav.scopeAria')}>
            <div className="ht-nav ht-sidebar__primary">
              {visiblePrimaryNav.map((entry) => (
                <NavButton
                  key={entry.labelKey}
                  entry={entry}
                  count={
                    entry.filter.kind === 'all'
                      ? (showAllTasks ? navCounts.all : navCounts.inbox)
                      : entry.filter.kind === 'today'
                        ? navCounts.today
                        : entry.filter.kind === 'tomorrow'
                          ? navCounts.tomorrow
                          : entry.filter.kind === 'next7Days'
                            ? navCounts.next7Days
                            : entry.filter.kind === 'assignedToMe'
                              ? navCounts.assignedToMe
                              : entry.filter.kind === 'completed'
                                ? navCounts.completed
                                : entry.filter.kind === 'abandoned'
                                  ? navCounts.abandoned
                                  : undefined
                  }
                  actions={entry.filter.kind === 'all' && store.filter.kind === 'all' ? layoutActions : undefined}
                  active={isActive(store.filter, entry.filter)}
                  onClick={() => goToFilter(entry.filter)}
                />
              ))}
            </div>

            <ProjectsPanel
              onFilterWith={goToFilter}
              layoutActions={currentProject ? layoutActions : undefined}
              onColumnCreated={showBoard && group === 'project' ? (id) => {
                setCreatedColumn(id);
                setScopeDrawerOpen(false);
              } : undefined}
              showTagsSection={visibleSmartSet.has('tags')}
              betweenSections={
                visibleSmartSet.has('filters') ? (
                  <FilterPanel onApplyFilter={goToFilter} onCountChange={setSavedFiltersCount} />
                ) : null
              }
            />

            {visibleSmartSet.has('completed') ||
            visibleSmartSet.has('abandoned') ||
            SIDEBAR_TOOL_TABS.some((tab) => tab.key !== 'trash' || visibleSmartSet.has('trash')) ? (
              <div className="ht-nav ht-sidebar__tools" role="group" aria-label={t('web.shell.views.groupTools')}>
                {visibleSmartSet.has('completed') ? (
                  <NavButton
                    entry={COMPLETED_NAV_ENTRY}
                    count={navCounts.completed}
                    active={isActive(store.filter, COMPLETED_NAV_ENTRY.filter)}
                    onClick={() => goToFilter(COMPLETED_NAV_ENTRY.filter)}
                  />
                ) : null}
                {visibleSmartSet.has('abandoned') ? (
                  <NavButton
                    entry={ABANDONED_NAV_ENTRY}
                    count={navCounts.abandoned}
                    active={isActive(store.filter, ABANDONED_NAV_ENTRY.filter)}
                    onClick={() => goToFilter(ABANDONED_NAV_ENTRY.filter)}
                  />
                ) : null}
                {SIDEBAR_TOOL_TABS.filter((tab) => tab.key !== 'trash' || visibleSmartSet.has('trash')).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    className="ht-nav__item"
                    aria-current={view === tab.key}
                    data-testid={`sidebar-tool-${tab.key}`}
                    onClick={() => goToView(tab.key)}
                  >
                    <tab.Icon size={ICON_SIZE.sm} aria-hidden="true" />
                    <span>{t(tab.labelKey)}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </SidebarFrame>
        </ScopeDrawer>
      ) : null}

      {/* 日历那一列自己带 `SidebarResizer`（同一份宽度状态，所以两端拖哪边都一样）。 */}
      {contentView === 'calendar' && (narrowLayout || calendarSidebarOpen) ? (
        <ScopeDrawer open={scopeDrawerOpen} onClose={() => setScopeDrawerOpen(false)}>
          <CalendarSidebar />
        </ScopeDrawer>
      ) : null}

      <main className="ht-main">
        {/*
          退出登录之后**还差什么**（服务端那一枚没撤掉 / 所有设备都退了）。
          挂在主区顶部而不是设置浮层里：点完「退出登录」浮层就关了自己，
          而这两句话讲的是**这一次点击的结果** —— 结果要出现在用户做出动作的那个位置。
        */}
        <SignOutNotice />
        {/*
          运营公告那一横条（ADR-0075）。挂在主区顶部：它讲的不是某一个视图的事，
          而是"这个部署现在要告诉所有用户一句话"。
          一次显示一条，警告优先，忽略记在本机 —— 见 `features/announcements/store.ts`。
        */}
        <AnnouncementBanner showInfo={notificationDefaults.showInfoBanner} />
        <AppUpdateNotice />
        <WebTopBar
          title={title}
          className={contentView === 'calendar' ? 'ht-header--calendar' : undefined}
          leading={
            <>
              {contentView === 'tasks' ? (
                <Button
                  tone="ghost"
                  className="ht-scope-trigger"
                  aria-label={t('web.shell.nav.scopeAria')}
                  aria-haspopup="dialog"
                  aria-expanded={scopeDrawerOpen}
                  onClick={() => setScopeDrawerOpen(true)}
                  data-testid="task-scope-toggle"
                  leadingIcon={<PanelLeft size={ICON_SIZE.md} aria-hidden="true" />}
                />
              ) : null}
              {contentView === 'calendar' ? (
                <Button
                  tone="ghost"
                  className="ht-header__calendar-sidebar-toggle"
                  data-testid="calendar-sidebar-toggle"
                  aria-pressed={calendarSidebarToggleOn}
                  aria-controls="calendar-sidebar"
                  aria-label={calendarSidebarToggleOn ? t('web.calendar.sidebar.hide') : t('web.calendar.sidebar.show')}
                  title={calendarSidebarToggleOn ? t('web.calendar.sidebar.hide') : t('web.calendar.sidebar.show')}
                  onClick={() => {
                    if (narrowLayout) setScopeDrawerOpen((open) => !open);
                    else useCalendarViewStore.getState().toggleCalendarSidebar();
                  }}
                  leadingIcon={<PanelLeft size={ICON_SIZE.md} aria-hidden="true" />}
                />
              ) : null}
            </>
          }
          trailing={contentView === 'habits' ? <div className="ht-header__habits-slot" data-habits-header-slot /> : null}
        >

          {/*
            🔴 2026-10-01：**这里原来有一个搜索输入框，已删**（产品负责人：
            "搜索这个地方有左边那个侧边栏按钮就够了，不需要有另外的按钮了"）。
            删的理由不是"少一个控件"，是同屏两个都能打搜索词的框要求用户先回答
            "我该在哪个里打字"，而两个框的结果还不是一回事（一个筛当前列表、
            一个搜全库）—— 那是把内部不一致摆到界面上。
            唯一入口现在是 rail 的「搜索」→ 下面的聚焦式浮层（`SearchPanel`）。

            ⚠️ 词条 `web.shell.search.*` **没跟着删**：mobile 任务页那个输入框
            （`apps/mobile/src/screens/TasksScreen.tsx`）还在用它们 —— 那是当前
            列表的筛选，不是这个搜索面。
          */}
          {/*
            🔴 视图切换**曾经在这里**（顶栏一行平铺 9 个 tab）。
            2026-09-29 挪进侧栏 —— 实测 1280px 下只能完全看见 5/8，现在有 9 个只会更挤。
            见 `VIEW_TAB_GROUPS` 上方的说明与 `dida-view-unification.md` §4.4。
            **不要把它搬回来。**
          */}
          <div className="ht-header__actions">
            {/*
              🔴 2026-11-02：这里原本平铺着 9 个控件，现在只剩「图标按钮 + 一枚 `⋯`」。

              搬走的三件与它们的现居地：
                · 共享清单入口 → `⋯` 里的 `share-open-button`（低频动作：建清单时点一次，
                  却常年占着页头一份横向空间）；
                · 排序（`12px 文字 + 44px 原生 select` 的混合体）→ `⋯` 里的单选组；
                · 「选择任务」→ `⋯` 里的一项，**进入批量模式**之后才由下面对那段渲染。
              判据一条没放宽，只是换了位置：`check:share-entry-visible` 仍钉入口可达、
              `task-sort.spec.tsx` 改钉"排序可从页头 `⋯` 到达"，理由写在那两份文件里。
            */}
            {/*
              🔴 批量选择是**模式**，不是一枚常驻控件。
              原来它常驻：非模式态下页头也画着「选择任务」，与排序下拉、分享按钮并列 ——
              于是用户在任何时刻都在看一组自己没在用的控件，而每加一个功能页头就更长一寸。
              现在非模式态这里什么都没有；进入模式的动作在 `⋯` 里（`task-select-open`）。
            */}
            {contentView === 'tasks' && bulkSelecting ? (
              <div className="pk-record-tools" data-testid="bulk-toolbar" role="group" aria-label={t('web.shell.bulk.select')}>
                <TaskPriorityRule
                  rows={selectedRows.length === selectedTaskIds.size ? selectedRows : []}
                  current={() => selectVisibleTasks(useTaskStore.getState(), syncAccountId).filter(task => selectedTaskIds.has(task.id))}
                  write={entries => useTaskStore.getState().bulkSetPriorities(entries)}
                  done={clearBulkSelection} fail={setBulkError}>
                  {toggle => (
                    <div className="pk-record-bar">
                      <span className="ht-type-caption" role="status">
                        {t('web.shell.bulk.selected', { count: selectedTaskIds.size })}
                      </span>
                      <div className="pk-record-actions">
                        <Button
                          tone="ghost"
                          disabled={selectedTaskIds.size === 0 || selectedHasRepeat}
                          data-testid="bulk-complete" aria-label={t('web.shell.bulk.complete')}
                          aria-describedby={selectedHasRepeat ? 'bulk-repeat-warning' : undefined}
                          onClick={() => void runBulkAction('complete')}
                        >
                          {t('web.records.complete')}
                        </Button>
                        {toggle}
                        <Select
                          hideLabel
                          label={t('web.shell.bulk.move')}
                          placeholder={t('web.records.move')}
                          testID="bulk-move"
                          disabled={selectedTaskIds.size === 0 || bulkMoveNowhere}
                          value=""
                          onChange={value => {
                            if (value) void runBulkAction('move', value === '__inbox__' ? undefined : value);
                          }}
                          options={[
                            { value: '__inbox__', label: t('web.shell.bulk.moveInbox'), disabled: bulkMoveBlocked(undefined) },
                            ...projects.projects.map(project => {
                              const disabled = bulkMoveBlocked(project.id);
                              return {
                                value: project.id,
                                label: disabled ? project.name + ' · ' + t('web.organize.moveBlockedShared') : project.name,
                                disabled,
                              };
                            }),
                          ]}
                        />
                        <Button
                          tone="danger"
                          disabled={selectedTaskIds.size === 0}
                          data-testid="bulk-delete" aria-label={t('web.shell.bulk.delete')}
                          onClick={() => void runBulkAction('delete')}
                        >
                          {t('web.records.delete')}
                        </Button>
                      </div>
                      {/* 退出模式：图标而不是又一句文字。模式栏里已经有三个文字按钮了。 */}
                      <Button
                        tone="ghost"
                        data-testid="bulk-exit"
                        aria-label={t('web.shell.bulk.cancel')}
                        onClick={() => {
                          clearBulkSelection();
                        }}
                        leadingIcon={<X size={ICON_SIZE.sm} aria-hidden="true" />}
                      />
                    </div>
                  )}
                </TaskPriorityRule>
                {selectedHasRepeat ? (
                  <span
                    id="bulk-repeat-warning"
                    className="ht-type-caption ht-settings__hint"
                    role="status"
                    data-testid="bulk-repeat-warning"
                  >
                    {t('web.shell.bulk.repeatNotice')}
                  </span>
                ) : null}
              </div>
            ) : null}
            {bulkError === undefined ? null : (
              <span className="ht-settings__danger" role="alert">{t('web.shell.bulk.error', { message: bulkError })}</span>
            )}
            {/*
              ⌘Z 没做成的那一句（R19）。**只有失败才出现**，4 秒自己消失。
              用 `role="status"` 而不是 `alert`：它是"这一步没生效"的信息，
              不是在打断用户（`alert` 会强读，适合"已经出事了"那一档）。
            */}
            {actionFailed && <span className="ht-settings__danger" role="alert">{t('web.rowMenu.failed')}</span>}
            {historyNotice === undefined ? null : (
              <span className="ht-settings__danger" role="status" data-testid="history-notice">
                {t(historyNotice)}
              </span>
            )}
            {undoAction === undefined ? null : (
              <UndoReceipt
                label={undoAction.label}
                onUndo={undoAction.run}
                data-testid="bulk-undo"
                onDismiss={() => { setUndoAction(undefined); }}
              />
            )}
            {/*
              🔴 排序（2026-10-01 进页头；2026-11-02 进 `⋯`）。

              进页头那一版是"页头 = 标题 + 排序 + ⋯"的中间态 —— 其中 `⋯` 从来没被造出来，
              于是排序自己占了一格，形态是 `12px 文字标签 + 44px 原生 select`：
              页头上唯一一枚**带边框的下拉**，与旁边的图标按钮、ghost 文字按钮
              三种控制语法并列。而且它 gate 在 `visible.length > 0` 上 ——
              空的收集箱里排序整个消失，而排序是**视图属性**，不该随数据条数变形。

              现在它是 `⋯` 里的单选组：入口恒定存在（空列表也在），档位一屏可见，
              选完自动收起。选项仍来自 `TASK_SORT_KEYS`（判据在领域层），
              排序仍**不进 op-log**（§3.4：阅读偏好不是用户意图），
              落盘仍走 `features/tasks/sort-pref.ts`。
            */}
            {contentView === 'calendar' ? (
              <CalendarHeaderToolbar />
            ) : null}
            {/*
              🔴 工单 H9（2026-10-06）：`<SyncBar/>` **不在这里了** —— 它搬进 rail 底部
              （见下面 `rail-help` 之后那一行）。页头这一排原本平铺着
              状态 / 立即同步 / 同步设置 / 语言 / 详情开关 / 主题 六枚不相关控件
              （2026-10-06 两刀之后只剩**详情开关**一枚：同步整组下移 rail 底部，
              语言与主题搬进 设置 → 显示 —— 裁决见 §9.3/§9.6），
              而"同步"在滴答里是左下角的东西。裁决与现量：
              `docs/plans/goal-layout-audit.md` §9.1 第 1 行。
              全局冲突、隐私与补签面板挂在应用根层；助手工作区会隐藏主内容，
              `position: fixed` 仍受隐藏祖先影响，不能把全局决定放在页头里。
            */}
            {/*
              详情列的开关（工单 W4 ②的第一条路径）。
              与主题按钮同一档位：**纯图标 + 自带可访问名**，名字说的是"点下去会怎样"
              （`web.shell.detailPane.{collapse,expand}`），所以文案随状态翻转而不是恒一个"详情"。
              🔴 它在几何不可行的三档视口里由 CSS 一起藏掉（`narrow.css`）：
              那一栏没地方画，还留一个按钮就是界面在说谎。
              `aria-pressed` 报的是"这一栏现在在不在"，与名字互为对照 ——
              读屏用户不需要看见图标就能知道自己刚按下会收还是会展。
            */}
            {/*
              列表和看板共用当前范围，布局入口归侧栏的当前行。

              ⚠️ 排序那三项在**空列表时也渲染**（原来 gate 在 `visible.length > 0`）：
              排序是视图属性，不该随数据条数出现和消失。
              只有「选择任务」按 `visible.length` 禁用 —— 没有任务时选不出东西，
              禁用态仍然说明"这里有这个能力"。
            */}
            {contentView === 'tasks' && !bulkSelecting ? (
              <>
                <Button
                  ref={taskMenuTriggerRef}
                  tone="ghost"
                  data-testid="task-menu-open"
                  aria-haspopup="menu"
                  aria-expanded={taskMenuOpen}
                  aria-label={t('web.shell.overflow.label')}
                  onClick={() => { setTaskMenuOpen((open) => !open); }}
                  leadingIcon={<MoreHorizontal size={ICON_SIZE.md} aria-hidden="true" />}
                />
                <AnchoredMenu
                  open={taskMenuOpen}
                  onClose={() => { setTaskMenuOpen(false); }}
                  triggerRef={taskMenuTriggerRef}
                  label={t('web.shell.overflow.label')}
                  testID="task-menu"
                >
                  <MenuSection>{t('web.shell.overflow.sortSection')}</MenuSection>
                  {TASK_SORT_KEYS.map((key) => (
                    <MenuItem
                      key={key}
                      checked={effectiveTaskSort === key}
                      testID={`task-sort-${key}`}
                      onSelect={() => { changeTaskSort(key as TaskSortKey); }}
                    >
                      {t(SORT_LABEL[key])}
                    </MenuItem>
                  ))}
                  <MenuSeparator />
                  <MenuItem testID="task-views" onSelect={() => {setBoardOpen(false);setViewsOpen(true)}}>
                    {t('web.records.views')}
                  </MenuItem>
                  {(currentProject || isInboxFilter(store.filter)) && <MenuItem testID="task-board" onSelect={() => {setViewsOpen(false);setBoardOpen(true)}}>
                    {t('web.records.workspace')}
                  </MenuItem>}
                  <MenuSection>{t('web.records.fields')}</MenuSection>
                  {taskFields.map(key => (
                    <MenuItem multiple key={key} testID={`task-field-${key}`} checked={shownFields.includes(key)}
                      onSelect={() => {
                        const next = shownFields.includes(key) ? [...hiddenFields,key] : hiddenFields.filter(k => k !== key);
                        setTaskFields(next);
                      }}>
                      {t(`web.records.${key}`)}
                    </MenuItem>
                  ))}
                  <MenuSeparator />
                  {/*
                    R8 标签管理（B 包）。**视图层入口、全局作用域** ——
                    「作用域决定层」允许全局动作落在视图层（入口表 J1：
                    `全局 → 全局 | 视图`），而它的粒度是"一次操作"而不是"一屏"，
                    所以不做成新的 `ViewKey`（那会连带三处登记，见 `view-tabs.ts`）。
                    它与 `sort` / `select` 同居 `⋯`：这一枚管的是**列表之外**的
                    对象（标签表），但入口收在同一个"视图设置"面里，用户不必记住
                    "标签在哪儿管"。
                  */}
                  <MenuItem
                    testID="manage-tags-open"
                    icon={<Tag size={ICON_SIZE.sm} aria-hidden="true" />}
                    onSelect={() => { setTagsManagerOpen(true); }}
                  >
                    {t('web.tags.manage.open')}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    testID="task-select-open"
                    icon={<ListChecks size={ICON_SIZE.sm} aria-hidden="true" />}
                    disabled={visible.length === 0}
                    onSelect={() => { setBulkSelecting(true); }}
                  >
                    {t('web.shell.bulk.select')}
                  </MenuItem>
                  {/*
                    🔴 详情列的开关**只有页头那一枚**（2026-11-06，R14 · B5）。

                    这里原来还有一枚「展开详情栏」（testid 前缀 `detail-pane-`、以
                    `open` 结尾的那一枚），条件才判 `!detailColumnShown` ——
                    于是**收起态下两枚同时在场**：页头那枚
                    （它只判 `canToggleDetailPane`）和这一枚，用户点哪个都展开，
                    而没有任何一条门禁会红。

                    更糟的是上面那段注释写的是"页头那枚图标让位给助手"—— **代码没让位**，
                    注释替一个不存在的实现做了担保。R14 的取证把这一格记为真缺陷
                    （`docs/research/ticktick-ux-ia-and-entry-paths.md` §5.2 B5）。

                    二选一的裁决：**留页头那枚，删这一枚**。理由是三条事实，不是偏好：
                    1. 页头那枚是**开关**（`aria-pressed` + 名字随状态翻转），两态都可达；
                       这一枚只能"展开"，删掉页头那枚会让「收起」变成不可达 —— 那是把
                       一个重复换成一次功能缺失。
                    2. `check-surface-budget.mjs` 的页头预算写的就是「`⋯` + 一枚结构开关」，
                       页头那枚正是被预算量的那一件；这一枚住在菜单里，预算看不见它。
                    3. 入口表的规则（R14 · R2「入口账本只减不增」）：重复要**减**，
                       而减掉的应该是那个**能力更弱**的落点。

                    判据在 `docs/plans/r14-entry-table.mjs` 的第 8 条（B5 那一格）：
                    **剥掉注释之后**，`⋯` 里不许再有任何以 `detail-pane` 开头的 `MenuItem`，
                    而页头那枚 `data-testid` 必须恰好一枚。把这一枚加回来，读数立刻红。
                  */}
                  {/*
                    共享清单入口（ADR-0062 W4）从页头搬到这里。

                    条件一个字没改：只停在**自己的清单**上、且同步已配置时才出现 ——
                    智能清单（今天/收集箱…）不是"存放位置"，共享无从谈起；
                    未配置同步的屏上挂一枚点了必失败的按钮更糟。
                    可达性由 `check:share-entry-visible` 与
                    `apps/web/tests/share-entry-visible.spec.tsx` 一起钉，两者都跟着搬到这一层。
                  */}
                  {currentProject !== undefined && syncConfigured ? (
                    <MenuItem
                      testID="share-open-button"
                      icon={<Users size={ICON_SIZE.sm} aria-hidden="true" />}
                      onSelect={() => {
                        setShareDialog({ projectId: currentProject.id, shareId: currentProject.shareId });
                      }}
                    >
                      {t(currentProject.shareId === undefined ? 'web.share.open.new' : 'web.share.open.manage')}
                    </MenuItem>
                  ) : null}
                </AnchoredMenu>
              </>
            ) : null}
            {canToggleDetailPane ? <Button
              tone="ghost"
              className="ht-app__detail-toggle"
              data-testid="detail-pane-toggle"
              aria-label={
                detailPane === 'collapsed'
                  ? t('web.shell.detailPane.expand')
                  : t('web.shell.detailPane.collapse')
              }
              aria-pressed={detailPane === 'open'}
              onClick={toggleDetailPane}
              leadingIcon={detailPane === 'collapsed' ? (
                <PanelRightOpen size={ICON_SIZE.md} aria-hidden="true" />
              ) : (
                <PanelRightClose size={ICON_SIZE.md} aria-hidden="true" />
              )}
            /> : null}
          </div>
        </WebTopBar>

        {/*
          🔴 行操作的两条**输入**通路挂在 `.ht-content` 这一层（委托），不是每一行上：
          右键是 web 独有的输入方式（`packages/ui` 的 `TaskRow` 四个端共用，不能长出
          web 专属属性 —— AGENTS §3.5），而任务列表在本文件里有**两个渲染面**
          （平铺 / 按日期分组），委托一次覆盖两处，不会出现"分组那一面忘了接"。
          两条通路最终都走同一个 `openRowMenuFromRow`。
        */}
        <div
          className="ht-content"
          onClick={handleTaskContentClick}
          onDoubleClick={handleTaskContentDoubleClick}
          {...touchMenu}
          onContextMenu={handleTaskContextMenu}
          onKeyDown={handleTaskRowKeyDown}
        >
          {contentView === 'tasks' && !bulkSelecting && boardOpen && (currentProject || isInboxFilter(store.filter)) && (
            <section className="pk-record-tools" aria-label={t('web.records.workspace')}>
              <div className="pk-record-actions">
                <strong>{t('web.records.workspace')}</strong>
                <Button tone="ghost" aria-label={t('web.records.close')} onClick={() => setBoardOpen(false)}
                  leadingIcon={<X size={ICON_SIZE.sm} aria-hidden="true" />} />
              </div>
              <TaskBoard key={JSON.stringify([syncAccountId,projectSortId])} projectId={projectSortId}
                tasks={visible} sort={effectiveTaskSort} hidden={hiddenFields}
                apply={(hidden,sort)=>{setTaskFields(hidden);if(sort!==effectiveTaskSort) changeTaskSort(sort)}}/>
            </section>
          )}
          {contentView === 'tasks' && !bulkSelecting && viewsOpen && (
            <section className="pk-record-tools" aria-label={t('web.records.views')}>
              <div className="pk-record-actions">
                <strong>{t('web.records.views')}</strong>
                <Button tone="ghost" aria-label={t('web.records.close')} onClick={() => setViewsOpen(false)}
                  leadingIcon={<X size={ICON_SIZE.sm} aria-hidden="true" />} />
              </div>
              <SavedViews object="task" scope={JSON.stringify([syncAccountId, projectSortId])}
                current={{layout:'list', hidden:hiddenFields, option:effectiveTaskSort}}
                columns={taskFields} options={TASK_SORT_KEYS}
                labels={{
                  name:t('web.records.name'), save:t('web.records.save'), remove:t('web.records.remove'),
                  failed:t('web.records.failed'), duplicate:t('web.records.duplicate'),
                }}
                apply={view => {
                  setTaskFields(view.hidden);
                  changeTaskSort(view.option as TaskSortKey);
                  setViewsOpen(false);
                }} />
            </section>
          )}
          {/**
           * 这里**曾经**是「今日进度」卡（`0/0 今天还没有安排`）。
           * 🔴 2026-10-01 产品负责人看图后拍板彻底删除，不是"再挪一次位置"——
           * 这是它第三次被要求缩小范围（09-29 常驻 → 09-30 只在任务视图 → 现在没有），
           * 前两次都留着它，所以这次要记清**为什么这次不是再挪一次**：
           * 对照滴答清单，"今天做了多少"这件事**从来不是一个占位的面板**，
           * 而是**分散在数字该待的三个位置**（侧栏每行的右侧计数 / 分组头的计数 /
           * 行右侧的元信息）。把它做成一张卡，等于把三个位置的信息压成一个
           * 谁都不看的分数，而且 0/0 时它说的还是"你什么都没安排"——
           * 一个每天开局都给人打 0 分的组件。数字的去处见
           * [`docs/plans/ui-review-fill-zh-timeline.md`](../../../docs/plans/ui-review-fill-zh-timeline.md) R6。
           *
           * ⚠️ 共享的 `TodayProgressCard` **没有删**：成长页（`GrowthView` →
           * `GrowthBoard` 的 `showToday` 段）仍然用它。那一页整页就是讲"尺度"，
           * 数字在那里是主内容而不是占位面板 —— 这条边界是刻意的，
           * 要一起删需要另一次拍板。
           */}
          {/* 🔴 托管同步到期/被拒时的提示。它**只解释**"哪一件事被限制了"
              （通过官方托管服务的同步；含超出免费额度的新设备），不挡任何功能 ——
              本地任务照常查看 / 编辑 / 导出（subscription-boundary.md §2）。
              未配置 / 自托管 / 断网时不渲染任何东西。 */}
          <SubscriptionNotice />
          {/* 🔴 任务动作失败了要说一行（布局审计 §8.2 第 12 条）。
              挂在这里而不是各视图里：这一条要覆盖收集箱/看板/象限/日历/时间线/回收站
              六个面，逐面各挂一份就会长成六份各自维护的提示。
              组件自己读 store，所以这里不需要任何条件 —— 没失败时它渲染 `null`。 */}
          <TaskActionError />
          {/* 🔴 共享内容**验签没过**时被拒了几条，必须说出来（ADR-0069 裁决五的界面落点）。
              与上面同一位置逻辑：被拒的可能是一条任务、一张便签或一句评论，
              挂在评论区里就等于"被拦掉的是任务时界面一句都不说"。
              没拒时它渲染 `null`，所以这里不需要任何条件。 */}
          <ShareSignatureNotice />
          {/* AI 捕获的接线**留在这个组件内部** —— 输入框的草稿是它的状态，
              而草稿就是 AI 要解析的那句话。把草稿镜像到这里再传回去
              会造出两份状态，且"应用后清空输入框"没法做（清不动上游的 state）。

              配置关着时它**仍然在**，点了会说明该去开什么，而不是消失。 */}
          {/*
            🔴 **只在任务视图渲染**（2026-09-30 页8 扫描的裁定）。它曾经无条件下渲染，
            于是便签页出现**两条采集条叠贴**（任务条紧贴便签的「写点什么…」）、
            习惯/番茄钟/回收站各顶一条文不对题的任务输入 —— 每个采集面
            应该归它自己的视图（习惯页有「新习惯」、便签页有「写点什么」）。
            草稿状态在组件内部，卸载即清 —— 换视图丢草稿是**可接受的**
            （切回来正要重新想的那句话，值不上一个跨视图的全局状态）。
          */}
          {contentView === 'tasks' && !showBoard && (
            /* 收集框本地解析优先。只有本次会话明确开启后才注入只读的消歧请求。 */
            <CaptureComposer
              askAssistant={askAssistant}
              destination={captureDestination}
              anchorDate={captureDateForFilter(store.filter, store.now)}
            />
          )}

          {/*
            🔴 列表体里只放任务，没有任何 AI 动作行。
            AI 能力统一走右侧那一个对话助手（Agent）：要排优先级就"跟助手说一句"，
            不再在列表体、也不再在助手面挂独立的「AI 排优先级」按钮。
            判据：`check:surface-budget` 的「列表体不许有动作行」那一臂。
          */}


          {/*
            AI Agent 在**右栏不画**时才退回这里（≤1023px、用户收起）。
            右栏与中间列共用下面 `aiPanels` 那一份 JSX —— 不抄第二份。
            🔴 决定它是"栏在不在画"（`detailColumnShown` = 几何 + 用户选择），**不是**
            "栏里有没有东西"：后者取决于 AI 挂哪，用它就成了自己决定自己的循环
            （2026-10-06 第一刀那版正是这样把 AI 面永远锁在中间列的）。
          */}


          {/*
            任务列表。**一行只有一个实现** —— 就是 `@heyta/ui` 的 `TaskList`
            （与 mobile 同一份源码）。

            `HeytaUiProvider` 必须包在外面：共享组件从 context 取 token /
            文字样式，缺了会**运行时抛错**而类型与单测都不会红
            （`check:ui-provider` 拦这个）。

            ⚠️ 空态仍由本端给（`EmptyState`）。它是**宿主内容**（按 filter
            给图标/标题/提示），不是"一行"的机制 —— 共享层的 `emptyMessage`
            只是一个字符串，装不下它。

            🔴 **分组头（2026-09-30，滴答同款）**：`dateGroups` 有值时列表
            按日期分组（已过期 / 今天 / 明天 / 逐日 / 无截止时间），
            逾期组头带「顺延」。`testID="task-list"` 挪到**外层容器**：
            既有断言（浮层 IA、e2e）都拿它认"任务视图在不在"，
            而分组后 `TaskList` 一屏会有多个 —— 重复的 testid 会把
            Playwright 的 strict mode 打红。
          */}
          {dayPlan && <DaySuggestions preview={planPreview} plan={dayPlan} now={store.now} today={contentView === 'tasks'} onOpen={openTask} />}
          {contentView === 'tasks' && !showBoard &&
            (visible.length === 0 && !schedule.size ? (
            /*
              🔴 空态**包在 `task-list` 这个锚点里**，而不是另起一个名字。
              这个 testID 判的是"任务视图渲染出了自己的那块面"，而空 inbox
              不是白屏 —— 它有自己的图标、标题和下一步动作。
              原先这一格由常驻的进度卡占着（`today-progress`），所以白屏检测
              拿它当锚点；卡删掉之后（R6），如果空态没有锚点，
              **空 inbox 会被判成白屏** —— 一个只在用户什么都没做时才红的假红。
            */
            <div data-testid="task-list">
              {!dayPlan?.pick && !dayPlan?.conflict && !dayPlan?.todaySchedule.length && <EmptyState filter={store.filter} />}
            </div>
          ) : sectionGroups !== undefined ? (
              <div data-testid="task-list">
                {sectionGroups.map((group) => {
                  const skey = group.sectionId ?? 'ungrouped';
                  return (
                    <section key={skey} data-testid={`task-section-${skey}`} style={{ marginBlockEnd: cssVar('space.2') }}>
                      <HeytaUiProvider>
                        <TaskGroupHead
                          title={group.section === undefined ? t('web.tasks.section.ungrouped') : group.section.name}
                          count={group.tasks.length}
                          collapse={{ collapsed: collapsedGroups.has(skey), onToggle: () => { toggleGroupCollapsed(skey); } }}
                          testID={`task-section-${skey}-head`}
                        />
                        {!collapsedGroups.has(skey) && (
                          <ManualSortWrapper manual={manualSortActive} tasks={group.tasks} onSetOrder={(id, order) => useTaskStore.getState().setOrder(id, order)}>
                            <TaskList tasks={group.tasks} sort={effectiveTaskSort} density={appearance.density} {...(manualRowWrapper === undefined ? {} : { renderRowWrapper: manualRowWrapper })} onOpenTask={openTask} activeTaskId={selectedTaskId} selectedTaskIds={bulkSelecting ? selectedTaskIds : undefined} selectionMode={bulkSelecting} onToggleTask={(taskId) => { if (bulkSelecting) { toggleBulkSelection(taskId); } else { toggleTask(taskId); } }} labels={taskRowLabels} renderTitle={renderTaskTitle} renderMeta={renderTaskMeta} renderTrailing={renderTaskTrailing} renderSubline={renderTaskSubline} {...(rowIconColorOf === undefined ? {} : { iconColorOf: rowIconColorOf })} contiguousRows testID={`task-list-section-${skey}`} />
                          </ManualSortWrapper>
                        )}
                      </HeytaUiProvider>
                    </section>
                  );
                })}
              </div>
            ) : dateGroups === undefined ? (
            <HeytaUiProvider>
              <ManualSortWrapper
                manual={manualSortActive}
                tasks={visible}
                onSetOrder={(id, order) => useTaskStore.getState().setOrder(id, order)}
              >
              <TaskList
                tasks={visible}
                sort={effectiveTaskSort}
                density={appearance.density}
                {...(manualRowWrapper === undefined ? {} : { renderRowWrapper: manualRowWrapper })}
                onOpenTask={openTask}
                activeTaskId={selectedTaskId}
                selectedTaskIds={bulkSelecting ? selectedTaskIds : undefined}
                selectionMode={bulkSelecting}
                onToggleTask={(taskId) => {
                  if (bulkSelecting) {
                    toggleBulkSelection(taskId);
                  } else {
                    toggleTask(taskId);
                  }
                }}
                labels={taskRowLabels}
                renderTitle={renderTaskTitle}
                renderMeta={renderTaskMeta}
                renderTrailing={renderTaskTrailing}
                renderSubline={renderTaskSubline}
                {...(rowIconColorOf === undefined ? {} : { iconColorOf: rowIconColorOf })}
                contiguousRows
                testID="task-list"
              />
              </ManualSortWrapper>
            </HeytaUiProvider>
          ) : (
            <div data-testid="task-list">
              {dateGroups.map((group) => {
                const key = taskGroupKey(group);
                const events = group.date ? schedule.get(group.date) ?? [] : [];
                const clock = (n: number) => new Date(n).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
                const { before, after } = placeAgenda(group.tasks, events, effectiveTaskSort);
                const eventRow = (event: (typeof events)[number]) => (
                  <div key={event.id} className="ht-content__agenda-entry" data-testid="task-agenda-event">
                    <CalendarClock size={ICON_SIZE.md} aria-hidden="true" />
                    <span className="ht-type-row-title">{event.summary}</span>
                    <span className="ht-type-caption">{clock(event.start!)} – {clock(event.end!)}</span>
                  </div>
                );
                return (
                  /*
                    🔴 组头是共享层 `TaskGroupHead`（页7 做的时候曾手写
                    `.ht-task-group` CSS，被 `check:row-single-source` 拦下：
                    "任务列表的实现只长在 packages/ui"——组头是列表的机制，
                    留在 web 里 mobile 就得抄第二遍）。web 只留三件宿主事：
                    措辞（`taskGroupTitle`）、动作（逾期组的「顺延」按钮，
                    走既有按钮组件的 ghost 档，不长新前缀族），以及**折叠状态
                    归谁**（`collapsedGroups`，见上）。
                    收起时**整条 `TaskList` 不进 DOM**，不是 `display:none`：
                    留在树里就等于读屏还得逐条念完看不见的那些任务。
                  */
                  <section
                    key={key}
                    data-testid={`task-group-${key}`}
                    style={{ marginBlockEnd: cssVar('space.2') }}
                  >
                    <HeytaUiProvider>
                      <TaskGroupHead
                        title={taskGroupTitle(group, store.now, t)}
                        count={group.tasks.length + events.length}
                        collapse={{
                          collapsed: collapsedGroups.has(key),
                          onToggle: () => {
                            toggleGroupCollapsed(key);
                          },
                        }}
                        action={
                          group.kind === 'overdue' ? (
                            <Button
                              tone="ghost"
                              onClick={() => {
                                void postponeOverdueGroup(group);
                              }}
                              disabled={postponingOverdue}
                              aria-label={t('web.tasks.group.postponeAria', {
                                count: group.tasks.length,
                              })}
                              className="ht-overdue-action"
                              data-testid="task-group-postpone"
                            >
                              {t('web.tasks.group.postpone')}
                            </Button>
                          ) : undefined
                        }
                        testID={`task-group-${key}-head`}
                      />
                      {!collapsedGroups.has(key) && before.map(eventRow)}
                      {!collapsedGroups.has(key) && group.tasks.length > 0 && (
                        <ManualSortWrapper
                          manual={manualSortActive}
                          tasks={group.tasks}
                          onSetOrder={(id, order) => useTaskStore.getState().setOrder(id, order)}
                        >
                        <TaskList
                          tasks={group.tasks}
                          sort={effectiveTaskSort}
                          density={appearance.density}
                          {...(after.size ? {
                            renderRowWrapper: (row, node) => <>{node}{after.get(row.id)?.map(eventRow)}</>,
                          } : manualRowWrapper === undefined ? {} : { renderRowWrapper: manualRowWrapper })}
                          onOpenTask={openTask}
                          activeTaskId={selectedTaskId}
                          selectedTaskIds={bulkSelecting ? selectedTaskIds : undefined}
                          selectionMode={bulkSelecting}
                          onToggleTask={(taskId) => {
                            if (bulkSelecting) {
                              toggleBulkSelection(taskId);
                            } else {
                              toggleTask(taskId);
                            }
                          }}
                          labels={taskRowLabels}
                          renderTitle={renderTaskTitle}
                          renderMeta={(row) => <TaskRowMeta row={row} mode={dueDisplay} now={store.now}
                            filter={store.filter} day={group.date} />}
                          renderTrailing={renderTaskTrailing}
                          renderSubline={renderTaskSubline}
                          {...(rowIconColorOf === undefined ? {} : { iconColorOf: rowIconColorOf })}
                          contiguousRows
                          testID={`task-list-${key}`}
                        />
                        </ManualSortWrapper>
                      )}
                    </HeytaUiProvider>
                  </section>
                );
              })}
            </div>
          ))}

          {/*
            全局搜索（跨任务 + 便签 + 快速跳转）。🔴 它补的缺口是**便签从来没有搜索入口**。
            2026-10-01 起它同时是**唯一**搜索入口 —— 顶栏那个内联框已删：同屏放两个都能
            打字的框，等于把"两个框结果不是一回事"的内部不一致摆到界面上。

            形态借 macOS 聚焦搜索（Spotlight）：内容区上一层 scrim + **贴顶**的一张卡片
           （`.ht-search-overlay { align-items: flex-start }`，不是垂直居中 ——
            居中的话结果少时卡片悬在半屏中间，与"输入法"这个用途不符）。

            🔴 **它是浮层，不是一路由**：`view === 'search'` 时 `contentView` 仍是开搜索前
            的那个视图，**下层视图透出**（`aria-modal="false"` 说的就是这件事）。
            判据同设置 sheet：打开搜索时，下层视图的标记必须仍在 DOM 里。
            改成"替换内容区"就会让判据变红。
          */}
          {view === 'search' && (
            <div
              className="ht-search-overlay"
              role="dialog"
              aria-modal="false"
              aria-label={searchLabels.title}
              data-testid="search-overlay-surface"
              onClick={(event) => {
                // 点到 scrim 本身（而不是卡片内的任何东西）= 想关掉。
                // 目标同 Esc：回到**开搜索前**的那个视图。
                if (event.target === event.currentTarget) closeSecondarySurface();
              }}
            >
            <HeytaUiProvider>
              <SearchPanel
                query={searchQuery}
                onQueryChange={onSearchQueryChange}
                tasks={searchResults.tasks}
                notes={searchResults.notes}
                quick={searchResults.quick}
                activeEntry={activeSearchEntry}
                onToggleTask={(taskId) => {
                  toggleTask(taskId);
                }}
                onOpenTask={(taskId) => {
                  // 点与 ↵ 走同一条分派（见 `openSearchEntry`）：两条路各自实现"打开"，
                  // 迟早会出现"鼠标能打开、回车没反应"这类只在一边坏掉的缺陷。
                  openSearchEntry({ kind: 'task', id: taskId });
                }}
                onOpenNote={openNoteFromSearch}
                labels={searchLabels}
                testID="search-panel"
              />
            </HeytaUiProvider>
            </div>
          )}
          {/*
            命令面板 / 快捷键一览（覆盖图谱 #6 / #7）。与搜索是**并列**的两个浮层：
            `⌘K` 搜索、`⌘⇧P` 面板、`⌘/` 一览。它是非模态键盘浮层（不带 role=dialog），
            动作用 `App` 里装配好的 `paletteCommands`，全部复用既有命令（quickActions /
            goToView / toggleDetailPane），面板本身不重写任何业务逻辑。
          */}
          <CommandPalette
            open={paletteOpen}
            mode={paletteMode}
            commands={paletteCommands}
            shortcuts={paletteShortcuts}
            labels={paletteLabels}
            onClose={closePalette}
            onOpenShortcuts={() => setPaletteMode('shortcuts')}
          />
          {contentView === 'calendar' && (
            <>
              <CalendarView />
              <CalendarSubscriptionsAutoSync />
            </>
          )}
          {/**
           * 四象限 = 同一批任务的另一种投影（共享 `QuadrantBoard` 每格直接渲染
           * 共享 `TaskList`）。🔴 所以**选中必须接同一个值**：在列表里选中一条再切过来，
           * 那一条要还是高亮的那一条 —— 各投影各留一份选中，就是各答一遍回落规则。
           */}
          {contentView === 'quadrant' && (
            <QuadrantBoard renderMeta={renderTaskMeta} onOpenTask={openTask} activeTaskId={selectedTaskId} />
          )}
          {showBoard && (
            <KanbanView
              key={JSON.stringify([currentProject?.id, group])}
              projectId={currentProject?.id}
              filter={store.filter}
              group={group}
              createdColumn={group === 'project' ? createdColumn : undefined}
              onReveal={() => setCreatedColumn(undefined)}
              tasks={visible}
              projects={projects.projects}
              onOpenTask={openTask}
              dueDisplay={dueDisplay}
              onMoveTask={(taskId, projectId) => taskFieldActions(taskId).move(projectId)}
            />
          )}
          {contentView === 'habits' && <HabitsView paneInColumn={detailColumnShown} />}
          {/**
           * 番茄钟。**计时核心来自 `@heyta/ui` 的共享 `FocusPanel`**
           * （与 mobile 同一份实现）。
           *
           * 🔴 `HeytaUiProvider` 必须包在**这一处**：上面 `tasks` 那棵树的
           * Provider 不会覆盖到这里。`check:ui-provider` 只断言"宿主里出现过
           * Provider"，**不检查嵌套** —— 所以漏掉这一层时它照样全绿，
           * 而打开专注页会在运行时抛「useHeytaUiTheme 必须在 Provider 内使用」。
           */}
          {contentView === 'focus' && (
            <HeytaUiProvider>
              <FocusTimer />
              {focusInline ? <FocusDetailPane /> : null}
            </HeytaUiProvider>
          )}
          {/**
           * 时间线有独立入口，展示全部待办，不继承隐藏的清单筛选。
           *
           * 🔴 `today` 取 `store.now` 推出的同一个本地日历日：窗口的周锚点与
           * 今天线都从它来。它只是**展示参数**，不落任何持久化字段。
           * 2026-10-01 重画：板上任务的三态位置来自 `dueDate`（`planTimelineRows`）。
           */}
          {contentView === 'timeline' && (
            <TimelinePanel
              tasks={selectVisibleTasks({ ...store, filter: { kind: 'all' } }, syncAccountId)}
              today={toLocalDate(store.now)}
              now={store.now}
              onScheduleTask={(taskId, change) => store.setSchedule(taskId, change)}
              editable
              // 点行 = 选中，与列表/四象限同一个值（同一批任务的第三种投影）。
              // 触屏端早就接了，web 这边此前行体不可点 ⇒ 两端同一个界面两种能力。
              onOpenTask={openTask}
              activeTaskId={selectedTaskId}
            />
          )}
          {contentView === 'growth' && <GrowthView />}
          {/* 便签。🔴 `NotesView` 里自带一层 `HeytaUiProvider` ——
              上面 tasks 那棵树的 Provider 不覆盖兄弟节点（见该文件头）。 */}
          {contentView === 'notes' && <NotesView editorInColumn={detailColumnShown} />}
          {/* 倒数纪念日（W5）。与便签同一类：`CountdownView` 自带 `HeytaUiProvider`。 */}
          {contentView === 'countdown' && <CountdownView today={toLocalDate(store.now)} />}
          {contentView === 'trash' && <TrashView />}
          {/*
            🔴 **设置是浮层（sheet），不是一路由** —— 见 `settingsBaseView` 的说明与
            `docs/research/dida-capture/INTERFACE-NOTES.md` §11.5。

            判据（可注入故障）：**打开设置时，下层视图的标记必须仍在 DOM 里**
            —— `contentView` 保证下层继续渲染，`.ht-sheet` 只盖在它上面。
            改回"替换内容区"（让下层不渲染）就会让那条判据变红。
          */}
          {view === 'settings' && (
            <div
              className={`ht-sheet${sheetExiting ? ' ht-sheet--exiting' : ''}`}
              role="dialog"
              aria-modal="false"
              aria-label={
                secondaryAccountSurface === 'profile'
                  ? t('web.profile.overview.title')
                  : t('web.shell.views.settings')
              }
              data-testid="settings-sheet"
              data-account-surface={secondaryAccountSurface}
              ref={sheetRef}
              tabIndex={-1}
              onAnimationEnd={(e) => {
                if (e.animationName === 'ht-sheet-out') finishSheetExit();
              }}
            >

            <header className={`ht-settings__header${secondaryAccountSurface === 'settings' && settingsReturnSurface !== 'profile' ? ' ht-settings__header--compact' : ''}`}>
              <div>
                {secondaryAccountSurface === 'settings' && settingsReturnSurface === 'profile' ? (
                  <Button
                    tone="ghost"
                    data-testid="settings-back-to-profile"
                    onClick={() => {
                      setSecondaryAccountSurface('profile');
                      setSettingsReturnSurface(undefined);
                      setSettingsAnchor(undefined);
                    }}
                    leadingIcon={<ArrowLeft size={ICON_SIZE.sm} aria-hidden="true" />}
                  >
                    {t('web.profile.overview.back')}
                  </Button>
                ) : null}
                {secondaryAccountSurface === 'profile' ? (
                  <>
                    <h1 className="ht-settings__page-title ht-type-screen-title">
                      {t('web.profile.overview.title')}
                    </h1>
                  </>
                ) : null}
                {/*
                  🔴 这一屏原来有一句常驻副句（"昵称和头像只保存在本机…"），
                  2026-10-24 之后它也进了 `?`（挂在下面的 `h1` 上）——
                  设置里**一句常驻说明都不留**，这是那条禁令的字面意思。
                */}
                {/*
                  🔴 **2026-11-08 删掉了一枚问号**（J2）：它的正文是
                  「查看你的身份、近期状态和成长进度。」—— 这不是信息，
                  是**把这一屏已经摆出来的东西再说一遍**。
                  J2 归出的第二类靶子：**背景知识 / 复述界面**。
                  ⚠️ 判断标准是"用户此刻要不要知道"，不是"这句话对不对"：它对，但没用。
                */}
                {null}
              </div>
              <button
                type="button"
                className="ht-sheet__close"
                data-testid="settings-sheet-close"
                aria-label={
                  secondaryAccountSurface === 'profile'
                    ? t('web.shell.profile.close')
                    : t('web.shell.settings.close')
                }
                onClick={() => {
                  closeSecondarySurface();
                }}
              >
                <X size={ICON_SIZE.sm} aria-hidden="true" />
              </button>
            </header>
            {secondaryAccountSurface === 'profile' ? (
              <ProfileOverview
                growthEnabled={enabledModules.has('growth')}
                onSignOut={() => {
                  /*
                    🔴 「退出登录」的主入口在这里（R13a：我的页最后一位）。头像菜单里那条已删
                    —— 一个动作一个主入口。判断本体仍住在 `signOutStore`：本机清理排在网络之前、
                    失败后的那句实话、"重试那一次绝不清凭据"，这里只转交这一次点击。
                  */
                  void useSignOutStore.getState().signOutCurrentDevice();
                }}
                onEditProfile={() => {
                  setSecondaryAccountSurface('settings');
                  setSettingsReturnSurface('profile');
                  setSettingsAnchor('profile');
                }}
                onOpenSettings={() => {
                  setSettingsFocus(undefined);
                  setSettingsAnchor(undefined);
                  setSecondaryAccountSurface('settings');
                  setSettingsReturnSurface('profile');
                }}
                onOpenGrowth={() => {
                  closeSecondarySurface();
                  setView('growth');
                }}
              />
            ) : (
            <div className="ht-settings__layout">
              <SettingsSectionNav active={activeSettingsSection} onSelect={(id) => {
                setSettingsAnchor(undefined);
                setSettingsFocus(undefined);
                setSettingsSection(id);
              }} />
              <div className="ht-settings__content" ref={settingsContentRef}>

            {/*
              🔴 **个人信息**（R10，2026-10-03）放在设置浮层**第一段**。
              理由不是"它最重要"，是它的**触发路径**：头像菜单里那一项叫
              「编辑个人信息」，从那儿进来的人必须一屏就看到它，而不是先看到「显示」
              再往下翻 —— 六家竞品都是"头像 → 菜单 → 资料页"，而资料页第一屏就是
              昵称与头像（调研见 docs/plans/ui-review-fill-zh-timeline.md §8.2）。
              ⚠️ 外面那层 `<div id>` 只为"从菜单进来要落在这一节"这个滚动锚点存在；
              它不带 `ht-*` 前缀，因为 `check:row-single-source` 只许 `ht-*` 前缀族
              **下降**，新造一族（哪怕只包一层）是要被拒的。
            */}
            {/*
              G1 账号 = 「个人资料」+「账号与安全」的合体（2026-10 七组同构）。

              🔴 为什么并成一组：这两块回答的是**同一个问题** —— "我是谁、谁能用这个
              账号登录"。拆成两组时，用户想改昵称要点第一组、想改密码要点第七组，
              而两组之间隔着订阅、同步、AI 三整屏。移动端先落地的六→七组也是这么并的
              （`profile` + `security` ⇒ `account`，见移动端 `LEGACY_SECTION`）。

              ⚠️ id 仍是 `settings-group-profile`（**没有改 id**，理由见
              `SETTINGS_NAV_ITEMS` 上面那段）；`settings-group-account` 由
              `LEGACY_SETTINGS_SECTIONS` 折到这一组，旧链接照样落得进来。

              组内顺序 = 身份 → 登录方式 → 已登录的设备 → 危险区（注销账号最后）：
              危险动作不进日常项中间（`ux-principles.md` §6 / 计划 §5.2 的 G1）。
            */}
            <section className="ht-settings__group" hidden={activeSettingsSection !== 'settings-group-profile'} id="settings-group-profile" aria-label={t('mobile.settings.section.account')}>
              <div id="settings-profile" data-testid="profile-section-anchor">
                <ProfilePanel active={activeSettingsSection === 'settings-group-profile'} />
              </div>
              {/*
                本地应用锁（#61）：设备属性、零 op，**与是否登录无关** —— 所以放在
                `accountNeedsSignIn` 那道登录门槛**之外**，未登录时也能开关。
                它回答的是"谁能在这台设备上打开它"，与下面四块"谁能登录这个账号"同组。
              */}
              <AppLockPanel
                enabled={appLockEnabled}
                onChangeEnabled={handleAppLockEnabledChange}
                onLockNow={lockNow}
              />
              {/*
                账号门槛：**四个账号能力共享一个登录入口**，避免未登录时同一屏重复渲染四张卡。
                🔴 未登录时这一块整段由下面这张卡承接；四个面板自身仍保留独立 guard，
                单独挂载时不会误显示注销控件。
              */}
              {accountNeedsSignIn ? null : (
                <>
              {/* 账号安全：管理自己的通行密钥（列 / 删）。见 PasskeyPanel 文件头。 */}
              <PasskeyPanel active={activeSettingsSection === 'settings-group-profile'} />
              {/* 账号安全：改登录密码（`/api/password/change` 的唯一界面入口）。 */}
              <PasswordPanel />
              {/* 账号安全：两步验证（TOTP）。排在密码之后、设备会话之前。 */}
              <TotpPanel active={activeSettingsSection === 'settings-group-profile'} />
              {/*
                账号安全：**谁现在还能用你的账号登录**（列 / 逐个撤销）。
                它排在两种"登录方式"之后、"注销账号"之前 —— 这一面板管的不是能不能登录，
                而是**已经登录着的那些**还在不在。见 SessionsPanel 文件头。
              */}
              <SessionsPanel active={activeSettingsSection === 'settings-group-profile'} />
              {/*
                账号安全：注销账号（批次 E3）。服务端 `DELETE /api/account` 一直在，
                缺的是调用点 —— 而 E2 那条"收到注销信号就清本机"的反应也等在这里
                被主动触发一次，不然它只能靠下一次同步的回声。
                🔴 它是这一组的**最后一块**、也是唯一的不可逆动作（计划 §5.2 的"危险区"）。
              */}
              <CloseAccountPanel />
                </>
              )}
            </section>
            {/*
              🔴 「订阅」是**独立一节**（2026-10-24）。页内三段：状态 → 选一档 → 关于收费。
              它不再挂在账号下面：那一节管的是"谁能登录这台账号"，
              而这一节管的是"我们替你运维的那台服务器还要不要续" —— 两件不同的事。
              ⚠️ 支付渠道与入口由 `check:payment-entry` 钉成同一件事：没配渠道时
              界面如实说"这台实例没有配置收款通道"，不假装能买。
            */}
            <section className="ht-settings__group" hidden={activeSettingsSection !== 'settings-group-subscription'} id="settings-group-subscription" aria-label={t('mobile.settings.section.subscription')}>
              <SubscriptionPanel active={activeSettingsSection === 'settings-group-subscription'} />
            </section>
            <section
              className="ht-settings__group"
              hidden={activeSettingsSection !== 'settings-group-feature-modules'}
              id="settings-group-feature-modules"
              aria-label={t('mobile.settings.section.featureModules')}
            >
              <FeatureModulesPanel
                enabled={enabledModules}
                onToggle={onToggleModule}
                onOpenModuleSettings={onOpenModuleSettings}
              />
            </section>
            <section
              className="ht-settings__group"
              hidden={activeSettingsSection !== 'settings-group-smart-lists'}
              id="settings-group-smart-lists"
              aria-label={t('mobile.settings.section.smartLists')}
            >
              <SmartListSettingsPanel
                config={smartListConfig}
                onSetVisibility={onSetSmartListVisibility}
              />
            </section>
            {/*
              G3 数据与同步 = 「数据管理」+「同步与隐私」的合体（2026-10 七组同构）。

              🔴 为什么并：这两块回答的是**同一个问题** —— "我的东西在哪、怎么带走、
              删错了怎么办"。拆成两组时，"备份"在第六组、"同步状态"在第四组，
              而它们是同一条链上的前后两段（移动端同样是 `sync` ⇒ `data`）。

              ⚠️ id 仍是 `settings-group-data`；`settings-group-sync` 由
              `LEGACY_SETTINGS_SECTIONS` 折到这一组。

              组内顺序 = 连到哪 → 准不准出门 → 带走/找回：
              地址是隐私同意与 AI 出境的**前提**，反过来排会让人在一个永远不可能
              生效的开关上花时间。
            */}
            <section className="ht-settings__group" hidden={activeSettingsSection !== 'settings-group-data'} id="settings-group-data" aria-label={t('mobile.settings.section.data')}>
              {/*
                🔴 **同步**（工单 H9 第 3 刀，2026-10-06）：地址 / 令牌 / 口令 / 密钥库
                这一块原来是一个**同级浮层**（rail 那颗齿轮点开它）。产品负责人第 2 条
                「设置不应该点击头像之后再打开吗？」的病根就在这：那颗齿轮长得像全局设置，
                点开的却只是同步。现在它是设置里的**一节**，与「隐私同意」「数据」并列 ——
                一个屏幕、一套出口（✕ / Esc / 点回别的视图），§8.2 第 6 条登记的
                "这个浮层没有 Esc、焦点进不去"从此没有载体。
              */}
              <SyncSettingsPanel
                active={activeSettingsSection === 'settings-group-data'}
              />
              <CloudBackupPanel />
              <PrivacyPanel active={activeSettingsSection === 'settings-group-data'} />
              <DataSettingsPanel active={activeSettingsSection === 'settings-group-data'} />
            </section>
            {/*
              G4 提醒与通知：**这一组是拆出来的**（2026-10 七组同构）。

              🔴 改前这四块全挤在「任务与显示」里 —— 那一组同时装着"长什么样"（主题/语言/
              日期显示）、"开哪些能力"（功能模块）、"什么时候吵你"（提醒）和"桌面长什么样"
              （小组件）。组名叫任务与显示、内容的一半跟显示无关，用户每次都要先猜
              "这个词是按什么分的"。现在它们回答的是同一句用户会说出口的话：
              **它什么时候、用什么方式找我。**

              组内顺序 = 系统授权 → 打扰偏好 → 桌面小组件（怎么加 → 怎么刷新）。
            */}
            <section className="ht-settings__group" hidden={activeSettingsSection !== 'settings-group-notifications'} id="settings-group-notifications" aria-label={t('mobile.settings.section.notifications')}>
              {/*
                提醒送达：拒绝授权之后**唯一**的再授权入口（用户得先知道它被拒了，
                而入口必须和那句话在同一屏上 —— 挂在详情面板里等于要用户再找第二条路）。
              */}
              <ReminderNotifyPanel />
              <NotificationDefaultsPanel
                defaults={notificationDefaults}
                onChange={onChangeNotificationDefaults}
              />
              {/*
                共享协作的**本地**通知偏好（W5）：它是同步的下游偏好（服务端只广播信号，
                响不响由本机过滤），所以归属是"打扰偏好"而不是"连到哪"。
                没配同步时整节不渲染，避免把一堆永不生效的开关摆到界面上。
              */}
              {syncConfigured ? <ShareNotificationSettings /> : null}
              <WidgetJourneyPanel />
              <WidgetPushPanel active={activeSettingsSection === 'settings-group-notifications'} />
            </section>
            {/*
              G5 个性化（R13a 改名）：「让它看起来像我」。

              🔴 组 id 仍是 `settings-group-appearance` —— 深链 `?settings=` 只认组 id，
              改 id 就是断链；改的只是显示名。按 ADR-0085 的分层，这一组装的全是
              **表达类**（主题 / 语言 / 截止显示 / 详情栏默认），全部写本机、零 op。
              ⚠️ 「行为默认值」那一区**这一轮没有建**：ADR 点名的五项（周起始 / 默认提醒 /
              默认清单 / 默认时长 / 智能识别）全仓一个都不存在，建了就是一个空组。
              登记在 `docs/plans/r13a-settings-tree-2026-11.md`。
            */}
            <section className="ht-settings__group" hidden={activeSettingsSection !== 'settings-group-appearance'} id="settings-group-appearance" aria-label={t('mobile.settings.section.personalization')}>
            {/*
              🔴 **显示偏好**（2026-09-30 从任务页头搬进来）：「日期 | 倒计时」
              两个词悬在页头上，用户不知道它是什么、影响什么 —— 它其实是
              “任务行上的截止时间怎么显示”。显示偏好属于设置：带说明、带上下文。
              设备本地持久化（`due-display-pref.ts`），不进 op-log。
            */}
            {/*
              这一块是「一组行」，不是「一屏」—— 所以是 `.ht-settings` **加**
              `.ht-settings__rows`：内边距与字号照留（否则这一组的左缘会比别的组
              偏 16px），`gap` 归零。套整层 `.ht-settings` 的后果是四行之间各多出
              16px 空隙，行距中位数从 53 撑到 **72**，而判据钉的是 44–56；
              发丝线本来就在分节，再叠空隙等于把一屏拆成四个孤块。
            */}
            <section className="ht-settings ht-settings__rows" data-testid="display-pref-panel">
              {/* 左侧导航已经写着「外观与语言」；这里再写一个「显示」就是同一屏两行近义标题。 */}
              <div className="ht-settings__preference-row">
              <h3 className="ht-settings__h3 ht-type-row-title">{t('web.shell.dueMode.aria')}</h3>
              <div
                role="radiogroup"
                aria-label={t('web.shell.dueMode.aria')}
                className="ht-settings__options"
                data-testid="due-display-pref"
              >
                {(
                  [
                    { key: 'date' as DueDisplayMode, labelKey: 'web.shell.dueMode.date' },
                    { key: 'countdown' as DueDisplayMode, labelKey: 'web.shell.dueMode.countdown' },
                  ] as const
                ).map((d) => (
                  <label key={d.key} className="ht-settings__option">
                    <input
                      type="radio"
                      name="due-display"
                      checked={dueDisplay === d.key}
                      onChange={() => setDueDisplay(d.key)}
                    />
                    <span>{t(d.labelKey)}</span>
                  </label>
                ))}
              </div>
              </div>
              {/* 窄窗会自动收起辅助栏；说明只解释这一项非直觉的行为。 */}
              <div className="ht-settings__preference-row">
                <div className="ht-settings__preference-label">
              <h3 className="ht-settings__h3 ht-type-row-title">
                {t('web.settings.display.detail.title')}
                <SettingsInfoTip
                  testId="tip-detail-pane"
                  label={t('web.settings.display.detail.title')}
                  text={t('web.settings.display.detailNote')}
                />
              </h3>
                </div>
              <div
                role="radiogroup"
                aria-label={t('web.settings.display.detail.title')}
                className="ht-settings__options"
                data-testid="detail-pane-pref"
              >
                {(
                  [
                    { key: 'open' as DetailPanePref, labelKey: 'web.settings.display.detail.modeOpen' },
                    {
                      key: 'collapsed' as DetailPanePref,
                      labelKey: 'web.settings.display.detail.modeCollapsed',
                    },
                  ] as const
                ).map((d) => (
                  <label key={d.key} className="ht-settings__option">
                    <input
                      type="radio"
                      name="detail-pane-pref"
                      checked={detailPane === d.key}
                      onChange={() => setDetailPane(d.key)}
                    />
                    <span>{t(d.labelKey)}</span>
                  </label>
                ))}
              </div>
              </div>
              <div className="ht-settings__preference-row">
                <h3 className="ht-settings__h3 ht-type-row-title">{t('web.shell.lang.label')}</h3>
                <LanguageSwitcher />
              </div>
              <div className="ht-settings__preference-row">
                <h3 className="ht-settings__h3 ht-type-row-title">{t('web.settings.display.themeTitle')}</h3>
              <button
                type="button"
                className="ht-settings__theme-toggle"
                aria-label={theme === 'light' ? t('common.a11y.toDarkTheme') : t('common.a11y.toLightTheme')}
                aria-pressed={theme === 'dark'}
                data-testid="theme-toggle"
                onClick={() => {
                  const next: ThemeMode = theme === 'light' ? 'dark' : 'light';
                  // 🔴 这是**唯一**记账的地方：启动时的那次 `applyTheme` 只改 DOM。
                  // 否则"用户没做过选择"与"用户选了亮色"在存储里长得一模一样，
                  // 系统偏好从此再也进不来（`lib/theme.ts` 里记着症状）。
                  rememberThemeMode(next);
                  setThemeMode(next);
                }}
              >
                {theme === 'light' ? <Sun size={ICON_SIZE.md} aria-hidden="true" /> : <Moon size={ICON_SIZE.md} aria-hidden="true" />}
                <span>
                  {theme === 'light' ? t('web.settings.display.themeLight') : t('web.settings.display.themeDark')}
                </span>
              </button>
              </div>
              {/*
                自动深浅（R13b）：三态。`system` 是**删键**而不是存一个 'system'
                —— 与"从没选过"同形，两者行为本来就一样（见 `lib/theme.ts`）。
              */}
              <div className="ht-settings__preference-row">
                <h3 className="ht-settings__h3 ht-type-row-title">
                  {t('web.settings.display.autoThemeTitle')}
                </h3>
                <button
                  type="button"
                  className="ht-settings__theme-toggle"
                  aria-pressed={themeMode === 'system'}
                  data-testid="theme-auto-toggle"
                  onClick={() => {
                    const next: ThemeMode = themeMode === 'system' ? resolvedThemeOf('system') : 'system';
                    rememberThemeMode(next);
                    setThemeMode(next);
                  }}
                >
                  <Monitor size={ICON_SIZE.md} aria-hidden="true" />
                  <span>
                    {themeMode === 'system'
                      ? t('web.settings.display.autoThemeOn')
                      : t('web.settings.display.autoThemeOff')}
                  </span>
                </button>
              </div>
              <AppearanceSettings
                library={library}
                theme={theme}
                failed={appearanceError}
                onChange={(next) => {
                  setLibrary(next);
                  setAppearanceError(!persistAppearance(next));
                }}
              />
              {/*
                应用图标（#56）：Web 的等价物是动态换 favicon（`lib/app-icon.ts`）。
                装进系统的应用图标由各平台决定、Web 运行期改不了 —— 这条**边界**如实写进 `?`，
                然后真的提供能换的那一层（浏览器标签页图标），不假装改了系统图标。
                选项来自 `APP_ICONS`；色块与强调色同源（`ACCENT_SWATCH`）。
              */}
              <div className="ht-settings__preference-row">
                <h3 className="ht-settings__h3 ht-type-row-title">
                  {t('web.settings.display.appIconTitle')}
                  <SettingsInfoTip
                    testId="tip-app-icon"
                    label={t('web.settings.display.appIconTitle')}
                    text={t('web.settings.display.appIconTip')}
                  />
                </h3>
                <div
                  className="ht-settings__preset-grid"
                  role="radiogroup"
                  aria-label={t('web.settings.display.appIconTitle')}
                >
                  {APP_ICONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={appIcon === option}
                      className="ht-settings__preset-option"
                      data-testid={`app-icon-${option}`}
                      onClick={() => {
                        setAppIcon(option);
                      }}
                    >
                      <span
                        className="ht-settings__preset-swatch"
                        style={{ background: ACCENT_SWATCH[option] }}
                        aria-hidden="true"
                      />
                      <span>{t(`web.settings.display.appIcon.${option}` as const)}</span>
                    </button>
                  ))}
                </div>
              </div>
              {/*
                行着色三态（**只有清单图标着色**，产品拍板 2026-11-08）。
                🔴 第三档「关」是**不渲染那枚图标节点**，不是把它画成透明 ——
                判据在 `packages/ui/tests/task-row-icon-color.spec.ts`。
              */}
              <div className="ht-settings__preference-row">
                <h3 className="ht-settings__h3 ht-type-row-title">
                  {t('web.settings.display.rowColorTitle')}
                </h3>
                <div
                  className="ht-settings__preset-grid"
                  role="radiogroup"
                  aria-label={t('web.settings.display.rowColorTitle')}
                >
                  {(['project', 'tag', 'off'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={rowColorMode === mode}
                      className="ht-settings__preset-option"
                      data-testid={`row-color-${mode}`}
                      onClick={() => {
                        // 只有这一处记账（与主题开关同一条纪律：启动时那次不写盘）。
                        saveRowColorMode(mode);
                        setRowColorMode(mode);
                      }}
                    >
                      <span>{t(`web.settings.display.rowColor.${mode}` as const)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </section>
            </section>
            <section className="ht-settings__group" hidden={activeSettingsSection !== 'settings-group-ai'} id="settings-group-ai" aria-label={t('mobile.settings.section.aiOnly')}>
              <AiSettings
                section="ai"
                capturePreference={{
                  service: service?.label,
                  enabled: !!enabledScope,
                  change: enabled => setApproval(enabled ? service?.scope : undefined),
                }}
                active={activeSettingsSection === 'settings-group-ai'}
                initial={aiSettings}
                secrets={aiSecrets}
                focusTarget={settingsFocus}
                // 托管档的端点来自同步服务器 ⇒ 没配就选不了（见该 prop 的注释）。
                managedServerReady={!syncNeedsSignIn}
                // 「本周期已用 X / 300」—— 与托管通道同一对（地址 + **活**令牌）。
                managedUsage={{
                  baseUrl: syncBaseUrl,
                  getToken: async () => useSyncStore.getState().token,
                }}
                memorySlot={
                  <MemoryPanel
                    memoryEnabled={aiSettings.memoryEnabled}
                    autoExtractMemories={aiSettings.autoExtractMemories === true}
                    onAutoExtractChange={(value) => {
                      const next = { ...aiSettings, autoExtractMemories: value };
                      setAiSettings(next);
                      saveAiSettings(next);
                    }}
                    preferenceSet={memory.preferenceSet}
                    feedbackSet={memory.feedbackSet}
                    rawPresentIds={memory.rawPresentIds}
                    corrections={memory.corrections}
                    focusGaps={memory.focusGaps}
                    onSuppress={(id) => void store.suppressPreference(id)}
                    onRestore={(id) => void store.restorePreference(id)}
                    memories={Object.values(store.entities.userMemories)}
                    onAddMemory={(text) => void store.addUserMemory({ kind: 'preference', text })}
                    onUpdateMemory={(id, text) => void store.updateUserMemory(id, text)}
                onForgetMemory={(id) => void store.forgetUserMemory(id)}
                    onConfirmMemory={(id) => void store.confirmUserMemory(id)}
                    onDismissMemory={(id) => void store.forgetUserMemory(id)}
                  />
                }
                /**
                 * 🔴 回传并落盘。不传的话 `AiSettings` 会退回自己存 localStorage，
                 * 于是 `aiSettings` 这个 state **不会更新** ——
                 * 用户关掉记忆开关后，界面上的偏好要刷新才消失。
                 * 隐私开关"关不掉当下的行为"是不可接受的。
                 */
                onChange={(next) => {
                  setAiSettings(next);
                  saveAiSettings(next);
                }}
              />
            </section>
            <section className="ht-settings__group" hidden={activeSettingsSection !== 'settings-group-integrations'} id="settings-group-integrations" aria-label={t('mobile.settings.section.integrations')}>
              <FeishuCalendarSettingsCard active={activeSettingsSection === 'settings-group-integrations'} />
              <CalendarSubscriptionsCard active={activeSettingsSection === 'settings-group-integrations'} />
              <AiSettings
                section="local-api"
                active={activeSettingsSection === 'settings-group-integrations'}
                initial={aiSettings}
                secrets={aiSecrets}
                onChange={(next) => {
                  setAiSettings(next);
                  saveAiSettings(next);
                }}
              />
              <InboundAutomationSettings
                active={activeSettingsSection === 'settings-group-integrations'}
                routing={aiSettings.routing}
                consents={aiSettings.consents}
                secretStore={aiSecrets}
              />
            </section>
            <section className="ht-settings__group" hidden={activeSettingsSection !== 'settings-group-help'} id="settings-group-help" aria-label={t('mobile.settings.section.about')}>
              <div id="settings-help">
                <HelpPanel active={activeSettingsSection === 'settings-group-help'}
                  replay={initialSettingsSection !== null ? undefined : () => {
                    finishSheetExit();
                    setReplayTour(true);
                  }} />
              </div>
            </section>
              </div>
            </div>
            )}
            </div>
          )}
        </div>
        {/*
          🔴 详情列的拖宽把手（产品负责人 2026-10-06 第 6 条：「右边那一栏…中间那条线
          应该是可以调整的。侧边栏的宽度都可以自己调整」）。
          它挂在 `.ht-main` 的右边缘上、**不在**被拖的那一列里 —— 详情列自己是滚动容器，
          而绝对定位的孩子会跟着内容滚走（滚一下之后就没有可拖的地方了），
          往槽里补一层滚动包装又被 `check:detail-pane-slot` 腿 A 判红。
          两条理由写在 `features/shell/ColumnResizer.tsx` 文件头。
          轨道归零（用户收起 / 这一栏没内容）时 CSS 把它一起藏掉 ——
          "能点、能聚焦、拖了没反应"是这一仓明令禁止的形状（见 `narrow.css` 里
          `.ht-sidebar__resizer { display: none }` 那一段的同一条理由）。
        */}
        {canToggleDetailPane ? <DetailColumnResizer /> : null}
      </main>
      {/*
       * 🔴 详情列（工单 W2）：`.ht-app` 的**直接子项**，与 `<main>` 平级。
       *
       * 为什么必须是兄弟而不是 `.ht-content` 的后代：那一层带
       * `max-inline-size: var(--ht-layout-content-max)` + `margin-inline: auto`，
       * 挂在里面的列**永远贴不到窗口右边缘**，读起来就不是"三栏 + 右详情"而是
       * "中间一坨里再分两栏"。这条是 W2 的承重判据（`boundingBox` 右边缘相等），
       * 变异臂就是把这一列搬回 `.ht-content` 里面 —— 搬回去它必须转红。
       *
       * 任务列表保留用户开启的详情宽度，点任务时不会挤动标题与时间。
       * 助手从侧栏主动打开，收起全屏时可停靠在此；选择任务即交还详情列。
       */}
      {assistantOverlay ? <div className="ht-app__assistant-backdrop" onClick={() => setAssistantPanelOpen(false)} /> : null}
      <aside
        id="assistant-detail"
        role={assistantOverlay ? 'dialog' : undefined}
        aria-modal={assistantOverlay ? true : undefined}
        aria-label={assistantOverlay ? t('web.ai.assistant.title') : undefined}
        data-assistant-overlay={assistantOverlay ? '' : undefined}
        ref={detailRef}
        className="ht-app__detail"
        data-testid="detail-column"
        /* W2：浮层开着这一栏不可见、不可聚焦、出 a11y 树。节点保持挂载 ——
           `detailRef` 上那枚 MutationObserver 是挂在节点上的，卸载再重挂会让
           `detailHasContent` 冻结在卸载前的值（effect 依赖是 `[]`）。 */
        hidden={view === 'settings'}
      >
        {assistantWorkspace || assistantPanel ? aiPanels : contentView === 'focus' && !focusInline ? (
          <FocusDetailPane />
        ) : contentView === 'notes' && detailColumnShown ? (
          /* 那一栏本身没有内边距（`.ht-app__detail` 只有 `border-left`）：每一面自己给 inset。
             🔴 inset 是**递给生产者的必填参数**，不是在这里包一层 `<div>` ——
             `check:detail-pane-slot` 的腿 A 不许装配处手写 DOM 标记（它红过一次，实测）。 */
          <NoteEditorCard inset />
        ) : contentView === 'habits' && detailColumnShown ? (
          /* 习惯面单（工单 §8.133）：选中哪一条，这一格就是那一条的板子。
             没选中时它仍然挂载，说的是"选一条习惯…"（`paneEmptyText`）——
             板子始终一枚是 `motivation.spec` 白屏检测的前提，与落点无关。 */
          <HabitDetailCard inset />
        ) : taskPaneInColumn ? (
          /* 任务面单（工单 §8.138）：选中哪一条，这一格就是那一条的面单；没选中就不画
             （沿用便签那一支的先例，见 `TaskDetailCard` 文件头那一段"为什么没有空态"）。
             四象限与时间线走同一批任务行、同一个 `'task'` 选中态 ⇒ 三面共用这一支。
             🔴 "没选中"这一半住在 `taskPaneInColumn` 里（第二刀补的），不写在这一支上 ——
             因为同一枚布尔还决定行尾让不让位，拆开就会写成"行尾让位、栏里没人接"。
             🔴 备注编辑器的落点在**这一格**，所以行尾那颗备注 chip 在这一支成立时不渲染
             （`renderTaskTrailing` 里的 `noteInColumn`）—— 同一字段任何时刻只有一个所有者。 */
          <TaskDetailCard
            actionsOpen={rowMenu !== null}
            relationRequest={relationRequest}
            onRelationHandled={() => setRelationRequest(undefined)}
            onShowActions={openRowMenuAt}
          />
        ) : null}
      </aside>
      </div>
      {/* Keep global decisions outside the view grid: hidden views must not
          hide them, and mobile grid order must not put authentication above them. */}
      {/*
        🔴 行操作的两条渲染物：右键菜单与窄档的「任务详情」对话框。
        都排在**全局决策层之外**（与 `ConflictDialog` 同级），因为它们不是视图内容 ——
        任务视图切走时菜单必须已经不在了（`rowMenuTask` 那条 effect 会把失效的收走）。
      */}
      {/*
        R8 标签管理浮层。挂在**全局决策层之外**（与行菜单同级）：
        它不是视图内容 —— 切视图时它不该跟着留在内容区里。
      */}
      <TagsManager
        open={tagsManagerOpen}
        onClose={() => {
          setTagsManagerOpen(false);
        }}
      />

      {rowMenu !== null && rowMenuTask !== undefined ? (
        <TaskRowMenu
          key={rowMenu.taskId}
          task={rowMenuTask}
          fromDetail={!rowMenu.owner}
          taskId={rowMenu.taskId}
          taskTitle={rowMenuTask.title}
          childCount={rowMenuChildCount}
          anchor={rowMenu}
          onClose={closeRowMenu}
          onOpenDetail={openTask}
          onDelete={deleteTaskWithReceipt}
          onAddSubtask={taskId => {
            openTask(taskId);
            setRelationRequest({ taskId, mode: 'child' });
          }}
          onRelation={mode => {
            openTask(rowMenu.taskId);
            setRelationRequest({ taskId: rowMenu.taskId, mode });
          }}
          onFocus={async () => {
            const status = await startTaskFocus(rowMenu.taskId);
            if (status === 'busy') return false;
            setDetailDialogOpen(false);
            selection.select('task', rowMenu.taskId);
            goToView('focus');
            return true;
          }}
          onSchedule={async (startDate, durationMinutes) => {
            const { id, title } = rowMenuTask;
            const before = snapshotSchedule(rowMenuTask);
            const after = { startDate, durationMinutes };
            await useTaskStore.getState().setSchedule(id, after);
            setDetailDialogOpen(false);
            setUndoAction({
              label: t('web.plan.undo') + ' · ' + title,
              run: async () => {
                const current = useTaskStore.getState().entities.tasks[id];
                if (!current || !isLive(current) || !scheduleMatches(current, after)) throw new Error(t('web.plan.stale'));
                await useTaskStore.getState().setSchedule(id, before);
              },
            });
          }}
          onCopy={async () => {
            const id = await duplicateTask(rowMenu.taskId, title => t('web.rowMenu.copyTitle', { title }));
            openTaskFromSearch(id);
          }}
          onSetPinned={(id, pinned) => useTaskStore.getState().setPinned(id, pinned)}
          pinned={isPinned(rowMenuTask)}
          onSetAbandoned={async (id, abandoned) => {
            await useTaskStore.getState().setAbandoned(id, abandoned);
            setDetailDialogOpen(false);
            if (abandoned) setUndoAction({
              label: t('web.rowMenu.abandoned', { title: rowMenuTask.title }),
              run: () => useTaskStore.getState().setAbandoned(id, false),
            });
          }}
          abandoned={isAbandoned(rowMenuTask)}
          onSkipOccurrence={id => useTaskStore.getState().skipOccurrence(id)}
          repeating={rowMenuRepeat !== undefined}
        />
      ) : null}

      {/*
        窄档的「任务详情」。走 `WebModalShell` 而不是自绘一层：关闭策略由
        `closePolicyOf('modal-readonly')` 裁决（背景 / Esc / 返回键都是出口 —— 这一层
        里没有"关掉就丢"的草稿，字段改一个写一个），焦点隔离与归还也在壳里。

        🔴 为什么要它：行尾那一排编辑器撤掉之后，**这一档是窄窗口下唯一能编辑字段的地方**。
        少了它，"改截止 / 加提醒 / 挂标签"在窄窗口里会整个消失，而且不报错。
      */}
      {detailDialogOpen && selectedTaskId !== null ? (
        <WebModalShell
          policy="modal-readonly"
          testId="task-detail-dialog"
          /* 两枚类名显式给：共享壳的缺省值只带**圆角**（`.ht-app__modal-*`，
             2026-11-03 起有定义），遮罩与居中仍归宿主。 */
          overlayClass="ht-row-menu__scrim"
          dialogClass="ht-row-menu__dialog"
          labelledBy="task-detail-dialog-title"
          onCancel={() => {
            setDetailDialogOpen(false);
          }}
        >
          <div className="ht-row-menu__dialog-head">
            <h2 id="task-detail-dialog-title" className="ht-type-panel-title" data-testid="task-detail-dialog-title">
              {t('web.rowMenu.detailTitle')}
            </h2>
            <button
              type="button"
              className="ht-row-menu__dialog-close"
              aria-label={t('web.rowMenu.detailClose')}
              data-testid="task-detail-dialog-close"
              onClick={() => {
                setDetailDialogOpen(false);
              }}
            >
              <X size={ICON_SIZE.sm} aria-hidden="true" />
            </button>
          </div>
          <TaskDetailCard
            actionsOpen={rowMenu !== null}
            relationRequest={relationRequest}
            onRelationHandled={() => setRelationRequest(undefined)}
            onShowActions={openRowMenuAt}
          />
        </WebModalShell>
      ) : null}

      <ConflictDialog />
      <PrivacyConsentSheet />
      <LegalReconfirmSheet />
      {/* Web 首启导览（#69）：每次冷启动只在"这台设备从没看过"时出现一次。 */}
      {/* 直达设置的窗口不消费首次导览，留给常规启动。 */}
      {initialSettingsSection === null && !(appLockEnabled && locked) && (
        <WelcomeTour key={String(replayTour)} replay={replayTour} onPreview={setTourView}
          onFinish={() => {
            if (replayTour) {
              setReplayTour(false);
              setView('settings');
              requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="replay-tour"]')?.focus());
            }
          }} />
      )}
      {/* 本地应用锁（#61）：开启后冷启动先挡这一层，输对 PIN 才摘掉（纯客户端 gate）。 */}
      {appLockEnabled && locked ? <LockScreen onUnlocked={() => setLocked(false)} /> : null}
      {shareDialog !== undefined ? (
        <ShareFeature
          projectId={shareDialog.projectId}
          initialShareId={shareDialog.shareId}
          onClose={() => setShareDialog(undefined)}
        />
      ) : null}
      </AiSettingsNavigationContext.Provider>
      </PanelEphemeralProvider>
      </PlanPreviewContext.Provider>
      </NoteDraftProvider>
    </HeytaUiProvider>
  );
}

/**
 * `@heyta/app-host`
 * ===================
 *
 * 宿主无关的应用接线与写入动作。ADR-0003 §2.1 的**唯一实现处**：
 *
 *   - `openAppHost()`       —— 把平台 SQLite 驱动接到 op-log 引擎与同步客户端
 *   - `createTaskActions()`     —— 任务 op 的构造
 *   - `createProjectActions()`  —— 清单 / 标签 op 的构造
 *   - `createHabitActions()`    —— 习惯 / 打卡 op 的构造
 *   - `createFocusActions()`    —— 专注记录 op 的构造
 *   - `randomId()` / `newTaskId()` —— 带 RN 安全回退的标识符生成
 *
 * 宿主（`apps/*`）应当**只**提供三样东西：驱动工厂、库路径、同步参数。
 * 任何"这个平台要怎么建任务"的代码出现在 `apps/` 里，都是分层的失败。
 */

export { createAutoSyncScheduler, FAILURE_BACKOFF_MS, type AutoSyncScheduler, type TimerHandle } from './auto-sync.js';
export { HEYTA_APP_VERSION } from './app-version.generated.js';

export {
  openAppHost,
  openOpLogStore,
  resolveClientId,
  materializedState,
  type AppHost,
  type AppHostOptions,
  type SyncConfig,
  type VaultRootRotationOptions,
} from './host.js';

export { type InboundAutomationHostOptions } from './inbound-host-options.js';

export {
  createTaskActions,
  type ActionContext,
  type TaskActions,
  type NewTaskFields,
  type TaskDetailsPatch,
} from './actions.js';

/**
 * 专注动作。与任务动作同一个理由：**op 的构造只有一份**（AGENTS.md §3.5）。
 *
 * 🔴 `apps/*` 里**不得出现 `entityType: 'FOCUS_SESSION'` 的字面量** ——
 * 出现就说明宿主在自己拼 op。
 */
export {
  createFocusActions,
  FOCUS_LOG_FAILURE_CODES,
  focusLogFailureCode,
  manualFocusSession,
  type ManualFocusInput,
  type FocusActions,
  type FocusActionsOptions,
  type FocusLogFailureCode,
} from './focus-actions.js';

/**
 * 专注概览（工单 W7）。**"两端今日专注时长来自同一个出口"这条判据的载体就是这一行** ——
 * web 与 mobile 各自 `import { focusOverview }`，谁都不许自己 reduce。
 */
export {
  focusOverview,
  FOCUS_PULSE_DAYS,
  type FocusDayPulse,
  type FocusOverview,
  type FocusRecord,
} from './focus-overview.js';

/**
 * 统计视图读侧（覆盖图谱 #16/#46/#48/#50）：习惯打卡记录、完成率/连续趋势、
 * 专注日周月序列、今日/本周总结数字。口径全在 `@heyta/domain` 的纯函数里，
 * 与 `focusOverview` / `motivation` 同一个"摊平 + 注入 now"的分工。
 */
export {
  summaryFromState,
  habitCheckInRecordsFromState,
  habitRateSeriesFromState,
  habitStreakSeriesFromState,
  focusSeriesFromState,
  type SummarySnapshot,
} from './stats.js';

/**
 * 清单 / 标签 / 习惯动作。同一理由：**op 的构造只有一份**（AGENTS.md §3.5）。
 *
 * 🔴 `apps/*` 里**不得出现 `entityType: 'PROJECT' | 'TAG' | 'HABIT' | 'HABIT_LOG'`
 * 的字面量** —— 出现就说明宿主在自己拼 op。这条由 `pnpm check:layering` 的
 * `no-op-construction-in-apps` 规则钉住（它上线时一次抓出了 17 处真实违规）。
 */
export {
  createProjectActions,
  type ProjectActions,
  type ProjectActionsOptions,
} from './project-actions.js';

/**
 * 标签管理（合并 / 批量删）—— B 包 R8 新增的那一部分。
 * 改名仍走 `createProjectActions().renameTag`（**不在这里再实现一份**）。
 */
export {
  canonicalMergeTarget,
  createTagManagementActions,
  type TagManagementActions,
  type TagManagementOptions,
  type TagMergeImpact,
} from './tag-actions.js';

/**
 * 清单内分组（SECTION，ADR-0091）：建 / 改名 / 调序 / 任务归组 / 软删。
 *
 * 🔴 `apps/*` 里**不得出现 `entityType: 'SECTION'` 的字面量** —— 出现就说明
 * 宿主在自己拼 op。共享清单的写入路由由 `ctx.dispatch`（路由派发器）裁决，
 * 本层不判断 `shareId`。
 */
export {
  createSectionActions,
  type SectionActions,
  type SectionActionsOptions,
} from './section-actions.js';

export {
  createHabitActions,
  habitLogId,
  normalizeHabitFrequency,
  type HabitActions,
  type HabitActionsOptions,
  type NewHabitFields,
} from './habit-actions.js';
export {
  buildHabitExportRows,
  renderHabitCsv,
  type HabitExportRow,
  type HabitCsvColumns,
} from './habit-export.js';

/**
 * 提醒动作（B1-1 的写路径）。
 *
 * 🔴 `apps/*` 里**不得出现 `entityType: 'REMINDER'` 的字面量** —— 出现就说明
 * 宿主在自己拼 op（同 `no-op-construction-in-apps` 规则，见 AGENTS.md §3.5）。
 * 到期判定在 `@heyta/domain` 的 `reminders.ts`，这里只负责把它变成 op。
 */
export {
  createReminderActions,
  reminderId,
  rescheduleRemindersForRepeat,
  type NewReminderFields,
  type ReminderActions,
  type ReminderActionsOptions,
} from './reminder-actions.js';
/**
 * 任务动态（一条任务的变更流水）—— **纯读路径**。
 *
 * 🔴 判据在 `@heyta/domain` 的 `projectTaskActivity`，这里只取 op 与问覆盖范围。
 * 宿主拿 `coverage` 决定能说什么：`'device-local-only'` 时只许说
 * "这台设备记录到的变更"，说成"完整历史"是不实陈述（新设备只有快照+增量）。
 */
export {
  readTaskActivity,
  type ReadTaskActivityOptions,
  type TaskActivityCoverage,
  type TaskActivityOpSource,
  type TaskActivityRead,
} from './task-activity.js';
export { canNotifyTask, planNativeReminders, type NativeReminderPlan } from './reminder-scheduler.js';
export {
  createVaultKeyMigrationRemote,
  createVaultMigrationInventorySource,
  cancelVaultPayloadMigration,
  cancelVaultPayloadMigrationForScope,
  createVaultMigrationJournal,
  acknowledgeVaultPayloadMigration,
  migrateVaultPayloads,
  VAULT_KEY_MIGRATION_INVENTORY_PATH,
  VAULT_KEY_MIGRATION_PATH,
  VaultMigrationError,
  type VaultKeyMigrationRemote,
  type VaultKeyMigrationRemoteOptions,
  type VaultMigrationInventoryOperation,
  type VaultMigrationInventoryPage,
  type VaultMigrationInventorySnapshot,
  type VaultMigrationInventorySource,
  type VaultMigrationJournal,
  type VaultMigrationJournalRecord,
  type VaultMigrationOptions,
  type VaultMigrationProgress,
} from './vault-migration.js';
export {
  createReminderReconciler,
  reconcileReminderDelivery,
  type ReminderAuthorization,
  type ReminderDeliveryOptions,
  type ReminderDeliveryPort,
} from './reminder-delivery.js';
export {
  MAX_WAKE_SLEEP_MS,
  deliverForegroundReminders,
  startForegroundReminderLoop,
  type ForegroundDeliveryResult,
  type ForegroundReminderLabels,
  type ForegroundReminderLoopOptions,
  type ReminderForegroundPort,
} from './reminder-foreground.js';

/**
 * 便签动作（幻觉 #12「笔记模块」的写路径）。
 *
 * 🔴 `apps/*` 里**不得出现 `entityType: 'NOTE'` 的字面量** —— 出现就说明
 * 宿主在自己拼 op（同 `no-op-construction-in-apps` 规则，见 AGENTS.md §3.5）。
 * 排序 / 归属 / 摘要全在 `@heyta/domain` 的 `notes.ts`，这里只负责把它变成 op。
 *
 * ⚠️ 与任务上的 `note` 字段**不是同一个东西**：那是任务正文（估时会往里写，
 * 见 `duration-note.ts`），这是独立的一条记录（可不挂项目、可钉到「今天」、
 * 任务删掉它还在）。理由写在 `packages/domain/src/notes.ts` 的文件头上。
 */
export {
  createNoteActions,
  type NewNoteFields,
  type NoteActions,
  type NoteActionsOptions,
} from './note-actions.js';

/**
 * 共享清单里的**任务评论**（ADR-0062 W3/W4）。与 `createNoteActions` 同一个理由：
 * **op 的构造只能有一份** —— 而且这一族还多一层：**写入路由**（"这条任务所属清单
 * 在不在共享册里"）也住在这里，ADR-0062 决策 4 原文是
 * 「写入路由住在 `packages/app-host`（AGENTS §3.5），`apps/*` 不出现这个判断」。
 *
 * 🔴 `apps/*` 里**不得出现 `entityType: 'COMMENT'` 的字面量**（同
 * `no-op-construction-in-apps` 规则），也**不得**出现"这条清单是不是共享的"
 * 这个判断 —— 后者一旦有两份就会漂移，症状是"一个入口能发评论、另一个静默失败"。
 *
 * 🔴 **它不走 `ctx.dispatch`**：COMMENT 在个人 op-log 上会被永久拒绝
 * （白名单 + role 门都在服务端，见 `op-log/src/state.ts` 的 `comments` 桶注释），
 * 所以写入经注入端口 `CommentActionsOptions.dispatchShareOp` 出去。
 * 本段只定义那个端口并调用，**不实现传输**（share 引擎/加密/签名住在
 * `share-comments.ts` 与 `share-client.ts` 那两层，不在本文件）。
 *
 * 排序、"软删不进线程"、正文上限与空白拒绝全在 `@heyta/domain` 的 `comments.ts`。
 */
export {
  ListNotSharedError,
  createCommentActions,
  type CommentActions,
  type CommentActionsOptions,
  type ShareOpIntent,
  type SharedCommentEntityType,
  type UnsharedListReason,
} from './comment-actions.js';
/**
 * 任务附件（工单 `task-detail-ticktick-parity` #9）。
 *
 * 两件事分两个文件，是刻意的：`attachment-actions.ts` 只构造 op（一个附件=一个实体），
 * `attachment-http.ts` 只做字节的那条 HTTP 通道。动作层认的是**端口**而不是 fetch，
 * 这样"上传失败 ⇒ 一个字节都不写进 op-log"这条最重要的路径能在不碰网络的情况下测。
 * 字节为什么绝不进 op-log，写在 `@heyta/shared-schema` 的 `attachment-http-contract.ts`。
 */
export {
  createAttachmentActions,
  type AttachmentActions,
  type AttachmentActionsOptions,
  type NewAttachmentFields,
} from './attachment-actions.js';
export {
  createAttachmentBlobPort,
  type AttachmentBlobPort,
  type AttachmentRemoveResult,
  type AttachmentUploadReceipt,
  type AttachmentUploadResult,
} from './attachment-http.js';
export {
  createEventActions,
  type EventActions,
  type EventActionsOptions,
  type NewEventFields,
} from './event-actions.js';

/**
 * 同步接线。**所有宿主共用这一份** —— 见 `sync-wiring.ts` 文件头：
 * 它此前在 `packages/app-host` 与 `apps/web` 里各有一份，连注释都是复制的。
 *
 * 🔴 `apps/*` 里**不得出现 `new SyncClient(`**。宿主能决定的只有
 * 地址、令牌、口令、网络实现，以及"应用远端后要不要通知 UI"。
 */
export {
  createHostRealtimeClient,
  createSyncClient,
  type RealtimeWiringOptions,
  type SyncWiringOptions,
} from './sync-wiring.js';

export {
  createInboundUploadAuthorization,
  claimAutomationEvent,
  journalCommitProofBeforeDispatch,
  publishAutomationResult,
  readAutomationPreparedResult,
  reserveAutomationAiAttempt,
  advanceAutomationAiAttempt,
  registerAutomationWorker,
  renewAutomationLease,
  requestCommitPermitAndJournal,
  AutomationEntitlementRequiredError,
  type AutomationCommitJournal,
  type AutomationWorkerCredential,
  type AutomationWorkerSecretStore,
  type InboundWorkerAuthorizationOptions,
  type CommitPermitRequest,
  type ClaimedAutomationEvent,
  type RegisterAutomationWorkerOptions,
} from './inbound-worker.js';

export { newTaskId, randomId, usingRandomIdFallback } from './ids.js';

/**
 * Hosted device listing and revocation. The server invalidates every session
 * when one device is revoked; callers must re-authenticate all devices and
 * perform the root-key rotation separately.
 */
export {
  HOSTED_SYNC_DEVICES_PATH,
  HostedDeviceManagementError,
  listHostedSyncDevices,
  revokeHostedSyncDevice,
  revokeHostedSyncDeviceBound,
  runHostedDeviceRevocation,
  type HostedDeviceManagementErrorCode,
  type HostedDeviceManagementOptions,
  type HostedDeviceRevocation,
  type BoundHostedDeviceRevocation,
  type HostedDeviceRevocationControllerOptions,
  type HostedSyncAuthSnapshot,
  type HostedSyncDevice,
} from './device-management.js';

/**
 * 本机数据销毁器：宿主在自己的启动路径注册，`createSyncClient()` 在共享接缝
 * 装默认回调（为什么是注册表而不是逐端传参，见 `local-erasure.ts` 文件头）。
 */
export {
  eraseLocalData,
  hasLocalEraser,
  lastErasureReports,
  type LocalEraser,
  registerLocalEraser,
} from './local-erasure.js';

/**
 * 本机库归属（ADR-0084）：库是谁的、登出前要不要确认、销毁走哪条路。
 */
export {
  LocalLibraryOwnedByAnotherAccountError,
  LocalLibraryOwnerUnreadableError,
  assertLibraryOwner,
  claimLibraryOwner,
  planLibraryPurge,
  purgeLocalLibrary,
  readLibraryOwner,
  type ClaimLibraryResult,
  type LibraryIdentity,
  type LibraryOwner,
  type LibraryPurgePlan,
  type LibraryPurgeResult,
} from './library-owner.js';

/**
 * 注销账号那条**主动**路径（批次 E3）：服务端级联硬删 + 本机销毁，
 * 以及"服务端没删成就不许清本机"这条顺序。见 `account-closure.ts` 文件头。
 */
export { closeAccountAndEraseLocal, type ClosureDisposition, type ClosureResult } from './account-closure.js';

/**
 * 权益探测。**所有宿主共用这一份** —— 见 `entitlement.ts` 文件头：
 * 它是一次**不携带任何任务内容**的 GET（E2EE 硬约束：计费只碰账户与权益状态）。
 * 判定本身是 `@heyta/domain` 的纯函数，这里只负责发请求。
 */
export {
  HOSTED_ENTITLEMENT_PATH,
  fetchHostedEntitlementReading,
  type HostedEntitlementProbeOptions,
} from './entitlement.js';

/**
 * 收银台客户端。**所有宿主共用这一份**（AGENTS.md §3.5）—— 见 `checkout.ts` 文件头：
 * 🔴 请求体里**没有金额字段**，收多少钱只由服务端报价决定。
 */
export {
  CHECKOUT_PATH,
  CHECKOUT_TIERS,
  CHECKOUT_TIER_PRICE_IDS,
  DEFAULT_CHECKOUT_TIER_ID,
  RENEWAL_PRICE_ID,
  startCheckout,
  type CheckoutFailure,
  type CheckoutFailureReason,
  type CheckoutFailureCode,
  type CheckoutOutcome,
  type CheckoutQr,
  type CheckoutRedirect,
  type CheckoutTierId,
  type RejectedCouponEcho,
  type StartCheckoutOptions,
} from './checkout.js';

/**
 * 运营管理后台的数据访问（ADR-0038）。**宿主无关**地放在这里，
 * 与权益探测同一条口径（AGENTS.md §3.5：`apps/*` 只留平台差异）。
 *
 * 🔴 这里**不做**权限判断 —— 401/403 只是呈现层的事实，
 * 真正的授权在 `server/src/admin/admin.middleware.ts`。
 */
export {
  ADMIN_API_PREFIX,
  adminApproveRefund,
  adminCreateRefundRequest,
  adminForceUserLogout,
  adminRejectRefund,
  adminPublishAnnouncement,
  adminGrantSubscription,
  adminUpgradeSubscription,
  adminRevokeSubscriptionGrant,
  adminSetUserQuota,
  adminWithdrawAnnouncement,
  adminUnlockUser,
  adminDeleteHolidayYear,
  adminPutHolidayYear,
  fetchAdminAnnouncements,
  fetchAdminCoupons,
  fetchAdminGrantSkus,
  fetchAdminHolidayYears,
  fetchAdminAiGateway,
  adminPutAiGateway,
  adminTestAiUpstream,
  fetchAdminInvites,
  fetchAdminOrders,
  fetchAdminOverview,
  fetchAdminRefunds,
  fetchAdminRevenue,
  fetchAdminSubscriptionGrants,
  fetchAdminSubscriptions,
  fetchAdminUser,
  fetchAdminUsers,
  type AdminAnnouncementList,
  type AdminAnnouncementPublishInput,
  type AdminAnnouncementRow,
  type AdminClientOptions,
  type AdminCouponRow,
  type AdminFailureReason,
  type AdminGrantInput,
  type AdminGrantList,
  type AdminGrantOutcome,
  type AdminGrantRow,
  type AdminGrantSku,
  type AdminGrantSkuList,
  type AdminGrantSubscription,
  type AdminHolidayYear,
  type AdminHolidayYearPut,
  type AdminAiUpstream,
  type AdminAiGatewayView,
  type AdminAiUpstreamInput,
  type AdminAiGatewayPutResult,
  type AdminAiUpstreamTestResult,
  type AdminHolidayYearPutResult,
  type AdminHolidayYears,
  type AdminInvites,
  type AdminOrderRow,
  type AdminOverview,
  type AdminPage,
  type AdminRefundRow,
  type AdminResult,
  type AdminRevenue,
  type AdminRevenuePoint,
  type AdminRevenueSeries,
  type AdminSubscriptionRow,
  type AdminUserDetail,
  type AdminUserRow,
  fetchAdminBlocklist,
  fetchAdminExpiring,
  type AdminBlocklist,
  type AdminExpiring,
  type AdminBlocklistItem,
  type AdminExpiringItem,
  fetchAdminAuditLogs,
  type AdminAuditLogItem,
  type AdminAuditLogs,
  fetchAdminFeedback,
  type AdminFeedbackItem,
  type AdminFeedback,
  fetchAdminRateLimitHits,
  type AdminRateLimitItem,
  type AdminRateLimitHits,
  fetchAdminCampaigns,
  type AdminCampaignItem,
  type AdminCampaigns,
  fetchAdminModeration,
  type AdminModerationItem,
  type AdminModeration,
  fetchAdminExportTasks,
  type AdminExportItem,
  type AdminExportTasks,
  fetchAdminAutoDiscounts,
  type AdminAutoDiscountItem,
  type AdminAutoDiscounts,
  fetchAdminPushTasks,
  type AdminPushItem,
  type AdminPushTasks,
  fetchAdminExperiments,
  type AdminExperimentItem,
  type AdminExperiments,
  fetchAdminRetention,
  type AdminRetentionItem,
  type AdminRetention,
  fetchAdminMeta,
  suggestAdminUsers,
  extendAdminSubscription,
  type AdminMeta,
  type AdminUserSuggestion,
  type AdminExtendInput,
  type AdminExtendOutcome,
  fetchAdminAnomalies,
  type AdminAnomalyHotspot,
  type AdminClientAnomalyItem,
  type AdminServerAnomalyItem,
  type AdminPaymentEventItem,
  type AdminAnomalySummary,
  type AdminAnomaliesView,
  fetchAdminTelemetryFunnel,
  adminRecomputeRetention,
  type AdminTelemetryFunnel,
  type AdminTopEventItem,
  type AdminTelemetryFunnelView,
  type AdminRetentionRecomputeOutcome,
  fetchAdminAuditActions,
  type AdminAuditActionItem,
  type AdminAuditActionsView,
  fetchAdminChannelRevenue,
  type AdminChannelRevenueItem,
  type AdminChannelRevenueView,
  adminUpdateFeedback,
  type AdminFeedbackTriageItem,
  adminCreateCampaign,
  adminUpdateCampaign,
  adminCreateAutoDiscount,
  adminUpdateAutoDiscount,
  adminCreatePushTask,
  adminSendPushTask,
  adminDecideModeration,
  adminCreateExperiment,
  adminUpdateExperiment,
  adminCreateExportTask,
  fetchAdminExportCsv,
} from './admin-client.js';

/**
 * 通知中心 / 活动（福利中心）的读取。**所有宿主共用这一份** ——
 * 见 `inbox.ts` 文件头：三个请求都不携带任何用户内容（E2EE 硬约束），
 * 并且都 fail-open（读不到 ≠ 没有通知）。
 */
export {
  ACTIVITY_PATH,
  NOTIFICATIONS_PATH,
  NOTIFICATIONS_READ_PATH,
  fetchAccountNotifications,
  fetchActivityFeed,
  markNotificationsRead,
  type AccountNotificationItem,
  type RenderableNotification,
  toRenderableNotifications,
  type ActivityReading,
  type CampaignItem,
  type InboxReading,
  type InboxRequestOptions,
  type InboxUnavailableCause,
  type InviteActivity,
  type PromotionItem,
  type ReferralItem,
  type WriteOutcome,
} from './inbox.js';

/**
 * 服务端认证客户端。**所有宿主共用这一份** —— 见 `hosted-auth.ts` 文件头：
 * 服务端早就有完整认证，而此前**没有任何客户端调用它**（用户只能在同步设置里
 * 手填令牌，没人告诉他令牌从哪来）。
 *
 * 🔴 协议语义（哪个路径、发什么字段、凭据在响应体里不是 cookie、
 * 失败如何归类）一律在 `packages/app-host`，`apps/*` 只负责
 * 「用什么网络实现」和「把通行密钥 options 交给平台的人机接口」。
 *
 * ⚠️ 邮箱 + 口令那六条（`registerWithEmailPassword` / `loginWithEmailPassword` /
 * `requestPasswordReset` / `resetPasswordWithToken` / `changePassword` /
 * `setInitialPassword`）在这一版
 * 才补上导出：函数与契约测在 W5 就写完了，但**包外一个调用方都没有** ——
 * 症状正是本仓库反复记过的那类"功能做完了、用户做不到"。
 *
 * ⚠️ 头像/昵称的**类型**（`AccountProfileResponse`、`AvatarPayload`、
 * `ACCOUNT_AVATAR_MAX_*` 那几个上限）不在下面这张名单里 —— 它们的家在
 * `@heyta/shared-schema`（两端共用的契约层）。在这里再导一次就是一份抄件，
 * 而抄件一定会漂：加一种图片格式时改契约、忘了改这条 re-export，
 * 症状是"服务端收了、客户端拒显示"。宿主直接从 shared-schema 取。
 */
export {
  HOSTED_AUTH_PATHS,
  HOSTED_PASSKEY_NAME_MAX_LENGTH,
  beginPasskeyEnrollment,
  beginPasskeyLogin,
  beginPasskeyRegistration,
  changePassword,
  completePasskeyEnrollment,
  completePasskeyLogin,
  completePasskeyRecovery,
  completePasskeyRegistration,
  confirmLegalConsent,
  deleteAccountAvatar,
  deletePasskey,
  extractAuthLinkToken,
  fetchAccountAvatar,
  getAccountProfile,
  getLegalConsentStatus,
  getPasskeyRecoveryOptions,
  LEGAL_CONSENT_REASONS,
  listPasskeys,
  loginWithEmailPassword,
  parseLegalConsentStatus,
  passkeyDeletePath,
  passkeyPath,
  planDisplayNameWrite,
  registerWithEmailPassword,
  requestEmailPasswordRegistrationCode,
  requestEmailLoginCode,
  resendEmailLoginCode,
  verifyEmailLoginCode,
  verifyEmailPasswordRegistrationCode,
  resendEmailPasswordRegistrationCode,
  registerWithMagicLink,
  renamePasskey,
  requestMagicLink,
  requestPasskeyRecovery,
  requestPasswordReset,
  resetPasswordWithToken,
  resolveAccountAvatarImage,
  setInitialPassword,
  updateAccountDisplayName,
  updateAccountLocale,
  uploadAccountAvatar,
  verifyEmailAddress,
  verifyMagicLink,
  closeAccount,
  type AccountAvatarImage,
  type AvatarFetchResult,
  type DisplayNameWritePlan,
  type HostedAuthFailure,
  type HostedAuthFailureReason,
  type HostedAuthLocale,
  type HostedAuthOptions,
  type HostedAuthOutcome,
  type HostedAuthSession,
  type HostedPasskeyCredential,
  type HostedPasskeyOptions,
  type HostedPasskeySummary,
  type HostedPasswordPolicyCode,
  type HostedRegistrationChallengeResult,
  type LegalConsentReason,
  type LegalConsentStatus,
} from './hosted-auth.js';

/**
 * 换绑登录邮箱 + 登录会话（ADR-0063）。**所有宿主共用这一份** ——
 * 见 `account-security.ts` 文件头：路径、Bearer、失败归类是业务语义，不许各写一份。
 *
 * 🔴 刻意**不含** confirm 那一条：点邮件链接的人手上没有会话，那一侧的出口是
 * 服务端渲染的凭据页 `/change-email`。客户端再加一条通路就是造第二个裁决点。
 */
export {
  ACCOUNT_SECURITY_PATHS,
  cancelEmailChange,
  emailChangeStage,
  getEmailChangeStatus,
  listHostedSessions,
  logoutCurrentDevice,
  logoutEveryDevice,
  planSignOut,
  requestEmailChange,
  revokeHostedSession,
  type EmailChangeRequestResult,
  type EmailChangeStage,
  type SignOutPlan,
} from './account-security.js';

/**
 * 账号级"重新确认"闸门（G-27）。
 *
 * 🔴 与链 5 那道设备级闸**串联、不合并**：判据不同、事实源不同、失败方向也不同
 * （详见 `legal-recheck.ts` 文件头那张对照表）。宿主只许用
 * `dataEgressAllowed()` 这一处判断"数据现在能不能出门"，不许在壳里再判一遍 `phase` ——
 * 漏掉 `checking` 就是"改版后每次冷启动先推一次再拦"，而那正是这道闸存在的理由。
 */
export {
  createLegalRecheckGate,
  type LegalRecheckGate,
  type LegalRecheckPhase,
  type LegalRecheckPorts,
  type LegalRecheckView,
} from './legal-recheck.js';

/**
 * 重复规则的预设。**"每周"到底是哪一天是产品语义**，所以在这里而不在界面里
 * （判据见 §3.5："这段代码里有没有一行在决定业务上该怎么做？"）。
 * 界面只负责选 id 与显示文字。
 */
export {
  REPEAT_PRESET_IDS,
  repeatPresetRule,
  type RepeatPresetId,
} from './repeat-presets.js';

export {
  createLocalApiHost,
  fromLocalDateString,
  LOCAL_API_DUE_FORMAT_HINT,
  taskToItem,
  toLocalApiDueString,
  toLocalDateString,
  type LocalApiHostOptions,
} from './local-api-host.js';

export {
  MAX_BREAKDOWN_ITEMS,
  MAX_ITEM_LENGTH,
  buildBreakdownInvocation,
  manualChecklistSkeleton,
  mergeChecklistIntoNote,
  parseBreakdownItems,
  renderChecklist,
  requestBreakdown,
  type BreakdownFailureReason,
  type BreakdownOutcome,
  type BreakdownProposal,
  type BreakdownSource,
  type RequestBreakdownDeps,
} from './ai-breakdown.js';
export {
  createAiFeedbackActions,
  createPreferenceCorrectionActions,
  type AiFeedbackActions,
  type AiFeedbackInput,
  type PreferenceCorrectionActions,
} from './ai-feedback-actions.js';
export {
  MAX_USER_MEMORIES,
  captureInferredMemories,
  captureStatedMemory,
  createUserMemoryActions,
  type AddUserMemoryInput,
  type UserMemoryActions,
} from './user-memory-actions.js';
export {
  MAX_PRIORITIZE_TASKS,
  MAX_REASON_LENGTH,
  PRIORITIZE_PRIORITY_VALUES,
  buildPrioritizeInvocation,
  parsePrioritizeResult,
  requestPrioritize,
  type PrioritizeDecision,
  type PrioritizeFailureReason,
  type PrioritizeOutcome,
  type PrioritizeProposal,
  type PrioritizeSource,
  type PrioritizeSuggestion,
  type PrioritizeTaskInput,
  type RequestPrioritizeDeps,
} from './ai-prioritize.js';
export {
  MAX_DURATION_MINUTES,
  MAX_HISTORY_ROWS,
  MIN_DURATION_MINUTES,
  buildDurationInvocation,
  clampDurationMinutes,
  countUsableDurationHistory,
  parseDurationMinutes,
  parseDurationResult,
  requestDuration,
  selectDurationHistory,
  type DurationEstimate,
  type DurationFailureReason,
  type DurationHistoryRow,
  type DurationOutcome,
  type DurationProposal,
  type DurationSource,
  type RequestDurationDeps,
} from './ai-duration.js';
export {
  DEFAULT_TOOL_SELECTION_RULES,
  findCatalogTool,
  resolveToolSelection,
  type ResolveToolSelectionOptions,
  type ToolArgs,
  type ToolCandidate,
  type ToolSelection,
  type ToolSelectionContext,
  type ToolSelectionNoneReason,
  type ToolSelectionRule,
} from './ai-tool-selection.js';
export {
  ASSISTANT_BASE_EGRESS_FIELDS,
  assistantEgressFields,
  assistantGrants,
  assistantMessages,
  assistantNeedsEgressDisclosure,
  LOCAL_ANSWER_MAX_ITEMS,
  assistantSystemPrompt,
  localObservationText,
  declaredFieldNames,
  observedFieldNames,
  planAssistantEgress,
  hasAppliedWrite,
  requestAssistantTurn,
  type AssistantEgressPlan,
  type AssistantFailureReason,
  type AssistantMessage,
  type AssistantOutcome,
  type AssistantStep,
  type AssistantTurnDeps,
  type AssistantTurnEvent,
  type LocalObservationKey,
  type LocalObservationTranslate,
} from './ai-assistant.js';
export {
  createAiSettingsStore,
  defaultAiSettingsState,
  parseAiSettingsState,
  type AiSettingsState,
  type AiSettingsStore,
  type AiSettingsStorePort,
} from './ai-settings-store.js';
export {
  pickNoCandidateReason,
  resolveAiRoute,
  type AiNoCandidateReason,
  type AiRouteTarget,
} from './ai-route-target.js';
export {
  assistantAccess,
  type AssistantAccess,
  withAssistantDefaults,
  destinationForFeature,
  isAiSupplyUsable,
  recomputeConsents,
} from './ai-settings-shared.js';
export {
  createManagedTransport,
  type ManagedTransport,
  type ManagedTransportSource,
} from './ai-managed-transport.js';
export {
  MANAGED_AI_USAGE_PATH,
  fetchManagedAiUsage,
  type ManagedAiUsageProbeOptions,
  type ManagedAiUsageReading,
} from './managed-ai-usage.js';
export {
  CALENDAR_ANCHOR_RULES,
  calendarAnchor,
  calendarAnchorLine,
  utcOffsetLabel,
  type CalendarAnchor,
} from './calendar-anchor.js';

export {
  aiToolProposalRequiresConfirmation,
  confirmAiToolProposal,
  executeAiToolProposal,
  runSelectedTool,
  type AiToolAuthorization,
  type AiToolProposal,
  type AiToolRunOutcome,
  type AiToolRunnerDeps,
} from './ai-tool-run.js';
export {
  MAX_TOOL_CALL_TEXT_LENGTH,
  TOOL_CALL_EGRESS_FIELDS,
  buildToolCallInvocation,
  parseToolArguments,
  requestToolCall,
  toToolDescriptors,
  type ParsedToolArguments,
  type RequestToolCallDeps,
  type ToolCallFailureReason,
  type ToolCallOutcome,
  type ToolCallSource,
} from './ai-tool-call.js';
export {
  readDurationFromNote,
  removeDurationFromNote,
  renderDurationLine,
  writeDurationIntoNote,
} from './duration-note.js';
export {
  deriveTaskTimePosition,
  planTimelineBlock,
  planTimelineRow,
  planTimelineRows,
  type TimelineTaskLike,
} from './timeline-plan.js';
export {
  aliveRecords,
  categoryReportFromState,
  categoryReportFromTables,
  type CategoryTables,
} from './category-report.js';

/**
 * 激励体系：物化状态 → 领域输入（`category-report.ts` 的同形状第二次）。
 *
 * 两个宿主（Web / 移动端）画的是同一批数字，所以"摊平 + 滤墓碑 + 注入 now"
 * 只有这一份实现。领域算法仍全在 `@heyta/domain`。
 */
export {
  DEFAULT_ACTIVITY_DAYS,
  activityTotalsFromState,
  bestCurrentStreak,
  dailyActivityCountsFromState,
  habitGrowth,
  habitGrowthFromState,
  identityTagsFromState,
  milestonesFromState,
  todayProgressFromState,
  weeklyReviewFromState,
  type DailyActivityCount,
  type HabitGrowthRow,
  type MotivationTables,
} from './motivation.js';

/**
 * 本周小结的纯文本。两端共用一份（原来只有 web 一份，移动端接分享块时会逼出第二份
 * —— 理由见 `share-summary.ts` 文件头与 AGENTS §3.5）。
 */
export {
  SHARE_SUMMARY_KEYS,
  buildShareSummary,
  type ShareSummaryKey,
  type ShareSummaryTranslate,
} from './share-summary.js';

/**
 * 共享清单密钥本地信封的**合成 AAD 身份**（ADR-0062 W4）。
 *
 * 🔴 它不是派发的 op，但带 `entityType` 字面量 —— `check:layering` 的
 * `no-op-construction-in-apps` 按 op 形状拦，不看意图。放在这里（而不是留在
 * `apps/web`）就是那条规则的口径：op 形状的构造不住在外壳（AGENTS §3.5）。
 * 纯函数、零浏览器依赖，换钥/解锁各宿主共用同一标签约定。
 */
export { shareKeyStoreIdentity } from './share-key-identity.js';
export { shareTransferFailure, SHARE_TRANSFER_TARGET_UNSEALED_CODE, type ShareTransferFailure } from './share-transfer-error.js';

/**
 * 导出（**导出自由**，README 设计原则第 5 条）。
 *
 * 🔴 导出的**内容形状**是产品语义，所以它在这里而不在 `apps/*` ——
 * 理由见 `export-dump.ts` 文件头。宿主只负责把状态、op-log、时间戳递进来，
 * 以及把结果写进文件/触发下载。
 */
export {
  EXPORT_APP_NAME,
  EXPORT_FORMAT_VERSION,
  buildExportDocument,
  buildTaskExportRows,
  exportDocumentFromHost,
  exportFileName,
  renderTasksMarkdown,
  renderTasksCsv,
  serializeExportDocument,
  type BuildExportOptions,
  type ExportCounts,
  type ExportDocument,
  type RestoreDocument,
  type ExportEntityCount,
  type ExportFormat,
  type ExportTaskRow,
  type TasksMarkdownCopy,
  type TasksCsvCopy,
} from './export-dump.js';

/**
 * 导入 / 还原（**导出自由的另一半**）。
 *
 * 🔴 本轮**只做「还原到空库」**，不做「合并到已有数据的库」——
 * 理由（id 冲突、时钟/顺序、本地是否更新版本）见 `import-dump.ts` 文件头。
 * 还原**绝不**清空或覆盖现有数据：目标非空直接拒绝，且在写之前就拒绝。
 */
export {
  parseExportDocument,
  previewRestore,
  restoreIntoEmptyTarget,
  stateMatchesDocument,
  type ExportImportFailureReason,
  type ImportTarget,
  type ParseExportResult,
  type RestoreExportResult,
} from './import-dump.js';

/**
 * 小组件意图的落地（`widget-core/intents.ts` → 真正的 op）。
 *
 * 🔴 这一组导出是 `packages/widget-core` **在类型上产生不了 op** 那条红线的另一半：
 * 组件写意图，`widget-core` 负责合并与分类，**只有这里**把意图变成 op。
 *
 * 这条边界由 `scripts/check-widgets.mjs` 反向钉住：
 * `packages/widget-core` 不得 import `@heyta/app-host`（否则就绕回来了）。
 */
export {
  drainWidgetIntents,
  widgetIntentReceipt,
  type WidgetDrainResult,
  type WidgetDrainTasks,
} from './widget-actions.js';

/**
 * 滴答清单导入：**导入计划 → op 批次**的构造器。
 *
 * `packages/domain` 产出纯数据的 `TickTickImportPlan` + `TickTickImportReport`；
 * 这个文件把它按引用完整性排好序、翻成 op、派发进 op-log，并把报告**原样**
 * 交回调用方。顺序 / 幂等 / 引用校验都单点定义在那里 —— 见文件头。
 *
 * 🔴 `apps/*` 里**不得**自己把计划拼成 op，也不得把"先建清单再建任务"
 * 的次序写第二遍 —— 出现就说明宿主在重造产品语义（AGENTS.md §3.5）。
 * 这条由 `pnpm check:layering` 的 `no-op-construction-in-apps` 规则钉住
 * （`entityType: 'TASK' | 'PROJECT' | 'TAG'` 字面量）。
 */
export {
  TICKTICK_IMPORT_ORDER,
  createTickTickImportActions,
  planTickTickImportBatch,
  tickTickTaskPayload,
  type TickTickImportActions,
  type TickTickImportBatch,
  type TickTickImportBatchEntry,
  type TickTickImportCounts,
  type TickTickImportKind,
  type TickTickImportResult,
} from './ticktick-import-actions.js';

/**
 * 条款链接的分流（链 2）。**宿主无关**：用户连的是哪台服务端，就该看到那台
 * 服务端发布的规则 —— 这是协议知识，不是界面知识（AGENTS.md §3.5）。
 */
export {
  LEGAL_SITE_PATHS,
  OFFICIAL_SITE_ORIGIN,
  OPERATOR_LEGAL_PATHS,
  isOfficialHostedInstance,
  resolveLegalLinks,
  type LegalLinks,
} from './legal-links.js';

/**
 * 隐私同意闸门（链 5，计划里的 **G-11 / G-12**）。
 *
 * 🔴 「同意之前不得发起任何请求」是**产品语义**而不是平台差异，所以判定住在这里：
 * 四个壳只能注入自己的存储端口（`localStorage` / op-sqlite / 内存）并把
 * {@link createConsentGatedFetch} 套在自己的 `fetchImpl` 上。
 * 宿主里出现"没同意也照发"的判断，就是把这条合规前提交回给约定 ——
 * 而约定挡不住"新加一个调用点忘了传"。
 */
export {
  PRIVACY_CONSENT_BLOCKED_MARKER,
  PRIVACY_CONSENT_KEY,
  PRIVACY_DECISIONS,
  PrivacyConsentBlockedError,
  UNAVAILABLE_PRIVACY_CONSENT_PORT,
  createConsentGatedFetch,
  type ConsentBlockedHook,
  createPrivacyConsentGate,
  formatPrivacyDecisionTime,
  parsePrivacyConsent,
  privacyNetworkAllowed,
  serializePrivacyConsent,
  type PrivacyConsentGate,
  type PrivacyConsentPort,
  type PrivacyConsentReadout,
  type PrivacyConsentRecord,
  type PrivacyDecision,
} from './privacy-consent.js';

/**
 * 公共事实（调休 / 补班）的下行（W4b，ADR-0052）。
 *
 * 🔴 这是 heyta 第一条服务端→客户端的**内容**通道，宿主必须只从 `app-host` 拿它：
 * 判断（匿名、失败不动缓存、坏形状不覆盖好数据、装进 domain 的覆盖表）出现在
 * `apps/*` 里就是 AGENTS.md §3.5 那个分界线上的一次后退 —— 四个壳会各抄一份，
 * 而"抄了没抄"在界面上完全看不出来（它的失败态就是"日历少一块"，判据①禁的正是这个）。
 */
export {
  installPublicFactsFromCache,
  readPublicFactsCache,
  refreshPublicFacts,
  type PublicFactsCachePort,
  type PublicFactsRefreshOptions,
  type PublicFactsRefreshResult,
  type PublicFactsSnapshot,
  type PublicFactsUnavailableCause,
} from './public-facts.js';

/**
 * 外部日历（Hub）→ `CALENDAR_EVENT` 的只读镜像管道（阶段 A，ADR-0089）。
 *
 * 🔴 宿主只从 `app-host` 拿它：拉取、校验、diff、删除判定全部在这里，壳只做
 * "启动 / 回前台 / 用户点同步时调一次"。谁把判断搬到 `apps/*`，就会出现四份
 * 行为不一致的"哪些窗口算在范围内"，而那些分歧在界面上表现为"某台设备的会议
 * 莫名其妙不见了"（AGENTS.md §3.5）。
 */
export {
  refreshCalendarMirror,
  type CalendarMirrorOptions,
  type CalendarMirrorPort,
  type CalendarMirrorRefreshResult,
  type CalendarMirrorUnavailableCause,
} from './calendar-mirror.js';

/**
 * 通用「数据源连接器」框架 + ICS 日历订阅（对标滴答「日历订阅」）。
 *
 * 契约与实现都在 `packages/app-host/src/connectors/`：框架（registry / cursor /
 * 可选流式）+ ICS 解析器 + `refreshCalendarSubscription` 只读镜像管道。
 * 这里只做对外出口；判断与写入都在下面那个目录里（AGENTS §3.5）。
 */
export {
  ConnectorError,
  ConnectorRegistry,
  isStreaming,
  type Connector,
  type ConnectorMetadata,
  type ConnectorResource,
  type FetchedItem,
  type StreamHandler,
  type StreamingConnector,
  type SyncCursor,
} from './connectors/types.js';
export {
  createIcsConnector,
  fetchIcsText,
  parseIcs,
  type IcsConnectorConfig,
  type IcsEvent,
  type IcsParseResult,
} from './connectors/ics.js';
export {
  refreshCalendarSubscription,
  type CalendarSubscription,
  type CalendarSubscriptionOptions,
  type CalendarSubscriptionSyncPort,
  type CalendarSubscriptionSyncResult,
} from './connectors/calendar-subscription.js';
export {
  addCalendarSubscription,
  hostOf,
  loadCalendarSubscriptions,
  newSubscriptionId,
  removeCalendarSubscription,
  saveCalendarSubscriptions,
  updateCalendarSubscription,
  type CalendarSubscriptionRecord,
  type SubscriptionMetaPort,
} from './connectors/subscription-store.js';

/**
 * 外部日历自动同步的**纯调度判断**（阶段 A，ADR-0089）。
 *
 * 🔴 「多久算该同步一次」是产品语义，写在纯函数里、四个壳共用同一份；而
 * `visibilitychange` / `focus` / `setInterval` 那些平台差异只能待在 `apps/web`。
 * 本模块连定时器都不建 —— 见 `calendar-sync-scheduler.ts` 文件头。
 */
export {
  CALENDAR_AUTO_SYNC_MIN_INTERVAL_MS,
  shouldAutoSync,
  type ShouldAutoSyncInput,
} from './calendar-sync-scheduler.js';

/**
 * 外部日历日程的**本地写动作**（阶段 A 只有标签，ADR-0089）。
 *
 * 🔴 壳只许通过这里写 `CALENDAR_EVENT`：一条 `UPD {tagIds}` 的形状、去重、
 * "空集合写 `null`"、以及"引用必须存在"都在这一处。谁在 `apps/*` 里拼这条 op，
 * 就会出现四份行为不一致的标签写入，而它们的分歧在界面上完全看不出来
 * （AGENTS.md §3.5）。
 */
export { setCalendarEventTags } from './calendar-event-actions.js';

/**
 * 自动更新：客户端检查核心（宿主无关）。判定标志来自服务端（`GET /api/app-version`），
 * 这里只做「发请求 + 校验形状 + 该不该弹」。定性见 `docs/plans/app-auto-update.md`。
 * 各宿主只注入「本机版本 + fetch + 上次提示过的版本」，不自己比版本大小。
 */
export {
  APP_UPDATE_START_DELAY_MS,
  APP_UPDATE_INTERVAL_MS,
  buildAppVersionUrl,
  checkAppUpdate,
  scheduleUpdateChecks,
  trustedUpdateUrl,
  decideAppUpdatePrompt,
  type AppUpdateCheckInput,
  type AppUpdateCheckResult,
  type AppUpdatePrompt,
} from './app-update.js';


export {
  createVaultKeyPackageStore,
  type VaultKeyPackageStore,
  type VaultKeyPackageScope,
} from './vault-key-package-store.js';

export {
  VAULT_KEY_PACKAGE_PATH,
  VaultSessionError,
  createVaultKeyPackageRemote,
  createVaultKeySession,
  type PendingVaultCreation,
  type VaultKeyPackageRemote,
  type VaultKeyPackageRemoteOptions,
  type VaultKeyPackageRemoteState,
  type VaultRootRotationMigration,
  type VaultRootRotationMigrationInput,
  type VaultRootRotationMigrationResult,
  type VaultRootRotationPort,
  type VaultKeySession,
  type VaultSessionState,
} from './vault-session.js';

/**
 * 公共事实（调休 / 补班）的下行（W4b，ADR-0052）。
 *
 * 🔴 这是 heyta 第一条服务端→客户端的**内容**通道，宿主必须只从 `app-host` 拿它：
 * 判断（匿名、失败不动缓存、坏形状不覆盖好数据、装进 domain 的覆盖表）出现在
 * `apps/*` 里就是 AGENTS.md §3.5 那个分界线上的一次后退 —— 四个壳会各抄一份，
 * 而"抄了没抄"在界面上完全看不出来（它的失败态就是"日历少一块"，判据①禁的正是这个）。
 *//**
 * 跨视图、跨端的**选中态**（详情面的地基）。
 *
 * 🔴 「哪一类当前选中了哪一条」此前散成三份实现（web 任务侧**根本没有**、
 * web 习惯侧一个 `useState`、移动端任务侧另一个 `useState`），
 * 三份 = 三套回落规则。它和任务 op 构造同一条理由待在这里（AGENTS.md §3.5）：
 * **每个宿主都要做、且必须一模一样**，而"选中对象消失时怎么办"正是最容易各写各的那一行。
 *
 * ⚠️ 它**不是数据**：不进 op-log、不参与向量时钟、绝不同步。
 * 所以这里一个 op 都不构造 —— 也别指望 `check:layering` 的
 * `no-op-construction-in-apps` 会管它，它管不着没有 op 的东西，
 * 这条由 `pnpm check:selection-single-source` 钉（宿主重新长出本地选中态即红）。
 *
 * 🔴 React 绑定**不在**本包：`@heyta/ui` 不依赖 `@heyta/app-host`（实测零 import），
 * 而本包对宿主是"可直接 require 的接线层"，拽进 react 会让 node-host / CLI 跟着背上 UI 依赖。
 * 所以宿主各留三行 `useSyncExternalStore` 的胶水 —— 胶水里不许有规则，
 * 有规则的那几行（词表 / 替换 / 回落 / 通知）全在这里。
 */
export {
  SELECTABLE_KINDS,
  createSelectionStore,
  moveSelectionInList,
  pruneMissingSelection,
  pruneSelection,
  type CursorDelta,
  type SelectableKind,
  type SelectionSnapshot,
  type SelectionStore,
} from './selection.js';

/**
 * 助手会话的**跨设备实体**（ADR-0045 D-4 (ii)，产品负责人 2026-10-05 拍"做"）。
 *
 * 🔴 op 的构造只在这里一份（AGENTS §3.5）。此前会话历史只落这台设备的
 * `localStorage`（D-4 (i)），换端点的两台设备合并历史时既读不到彼此的对话、
 * 也分不出"这句是哪个端点答的"。`destinationKind` 与 `originClientId` 两格
 * 就是为了让那两件事在合并后仍然可判 —— 逐条理由在 `assistant-session-actions.ts` 文件头。
 */
export {
  createAssistantSessionActions,
  type AssistantSessionActions,
  type AssistantSessionActionsOptions,
  type NewAssistantTurn,
} from './assistant-session-actions.js';

export { prepareTaskBatchIntent, createTaskBatch, type TaskBatchAuthorization, type TaskBatchContext } from './task-batch-actions.js';
export { requestInboundAutomation, runInboundAutomationEvent, type InboundAutomationRunOptions } from './inbound-runner.js';
export {
  processInboundAutomationEvent,
  type InboundAutomationCycleResult,
  type InboundAutomationCycleState,
  type ProcessInboundAutomationOptions,
} from './inbound-process.js';
export { startInboundWorkerLoop, type InboundWorkerLoopOptions, type InboundWorkerLoop } from './inbound-worker-loop.js';
export { INBOUND_AUTOMATION_SYSTEM_PROMPT } from '@heyta/inbound-core';
export { verifyAutomationEntitlementTicket, AutomationEntitlementVerifyError, type AutomationEntitlementStatus } from './inbound-entitlement-remote.js';
export {
  requestAutomationSessionTicket,
  startAutomationSessionKeepalive,
  type AutomationSessionKeepalive,
  type AutomationSessionState,
} from './inbound-session-keepalive.js';
export {
  AutomationTicketError,
  createAutomationTicketSource,
  loadOrCreateAutomationInstallationId,
  newAutomationInstallationId,
  type AutomationActionTicketAction,
  type AutomationInstallationStore,
  type AutomationTicketRequest,
} from './inbound-entitlement-tickets.js';
export { AUTOMATION_ACTION_TICKET_ACTIONS, AUTOMATION_ENTITLEMENT_TICKET_HEADER } from './inbound-entitlement-tickets.js';
export { createAutomationInstallationMetaStore } from './inbound-installation-store.js';
export { createInboundRecipientKeyStore, type InboundRecipientKeyScope } from './inbound-key-store.js';
export { createVaultWrappedAutomationWorkerStore, createInboundCommitJournal } from './inbound-secret-store.js';
export { generateInboundKeyPair, inboundPublicKey } from '@heyta/inbound-core';

/**
 * 进行中一轮的归约（`AssistantTurnEvent` → 屏上看得见的「这一刻」）。
 *
 * 🔴 下沉到这里而不是留在 `apps/web`：移动端接流式时**也要同一个函数**
 * （`AGENTS.md` §3.5 —— `apps/*` 不许有决定"业务上该怎么做"的一行），
 * 而抄第二份必然分叉。逐条理由在 `assistant-live.ts` 文件头。
 */
export {
  EMPTY_LIVE,
  reduceAssistantLive,
  type LiveRow,
  type LiveTurn,
} from './assistant-live.js';

/** 跨端本地会话历史：宿主只注入存储，不另造恢复与账号隔离规则。 */
export type { ChatAttachment, ChatItem, WithoutId } from './assistant-local-transcript.js';
export {
  ASSISTANT_HISTORY_STORAGE_KEY, ASSISTANT_HISTORY_VERSION, MAX_PERSISTED_ITEMS,
  truncateForPersistence, saveAssistantHistory, loadAssistantHistory, clearAssistantHistory,
  scopeAssistantHistoryStorage, assistantHistoryAccount, createAssistantHistoryAccountResolver,
  reviveStoredChatItems,
  type HistoryStorage, type StoredChatItem, type PersistedAssistantHistory,
} from './assistant-local-history.js';

export {
  ASSISTANT_SESSIONS_STORAGE_KEY, ASSISTANT_SESSIONS_VERSION, MAX_ASSISTANT_SESSIONS,
  assistantSessionsStorageKey, saveAssistantSessions, loadAssistantSessions,
  clearAssistantSessions, newAssistantSessionId,
  type AssistantSessionInput, type LoadedAssistantSession, type LoadedAssistantSessions,
} from './assistant-sessions.js';

export {
  createInboundRecipientRemote,
  InboundRecipientRemoteError,
  type InboundRecipientRegistration,
} from './inbound-recipient-remote.js';
export { createInboundRulesRemote, INBOUND_EVENT_LIST_LIMIT, InboundRulesRemoteError, type InboundAutomationRule, type InboundAutomationRuleConfig, type InboundAutomationField, type InboundAutomationEventSummary, type InboundSenderCredential } from './inbound-rules-remote.js';
export { createInboundDraftReviewer, type InboundDraftReviewOptions, type InboundDraftReview } from './inbound-draft-review.js';
export type { InboundDraftTask } from '@heyta/shared-schema';

export { planWidgetPublish, type WidgetPublishStateSlice, type WidgetPublishPlan } from './widget-publish.js';
export { createNativeWidgetSession, type NativeWidgetBridge } from './native-widget-session.js';
export * from './share-client.js';
export * from './share-op-log.js';
export * from './share-replay.js';
export * from './share-verify.js';
export * from './share-comments.js';
export * from './share-routing.js';
export * from './share-view.js';
export * from './share-publish.js';
export * from './share-conflicts.js';
export * from './conflict-routing.js';
export * from './share-rekey.js';
export * from './share-signals.js';
export * from './share-roster-signals.js';
export * from './share-signing-key.js';
export * from './share-key-store.js';

// 运营公告的用户侧读面（ADR-0075）。与 admin-client 同一条短路纪律，
// 但是**另一个客户端**：它没有权限维度，拉不到就不画那一横条。
export {
  fetchActiveAnnouncements,
  type ActiveAnnouncement,
  type AnnouncementClientOptions,
  type AnnouncementsResult,
} from './announcement-client.js';

// ADR-0080：关掉端到端加密 = 一次整库解密重传（宿主编排，不碰钥匙）。
export {
  disableVaultPayloadEncryption,
  enableVaultPayloadEncryption,
  type EnableEncryptionOptions,
  DisableEncryptionError,
  type DisableEncryptionOptions,
  type DisableEncryptionResult,
} from './payload-mode-migration.js';
export {
  payloadModeUrl,
  readRemotePayloadMode,
  type HostPayloadMode,
  type PayloadModeReadOptions,
} from './payload-mode-client.js';

// 云端工具客户端桥（"tool calling 只针对云端"的客户端半边；产出 PI 内核可用的 customTools）。
export {
  createHttpCloudToolTransport,
  createServerToolTransport,
  toCloudAgentTools,
  toCloudToolDescriptors,
  type CloudToolTransport,
  type CloudToolInvokeResult,
  type CloudToolInvokeOptions,
  type CloudAgentTool,
  type CloudToolDescriptor,
  type HttpCloudToolTransportOptions,
  type CloudToolSelectOptions,
} from './ai-cloud-tools.js';

// 云端 Agent 循环（引擎无关的"设备本地 loop"；与 PI 内核共用 CloudAgentTool 契约）。
export {
  runCloudAgentTurn,
  type HarnessMessage,
  type HarnessToolCall,
  type HarnessModelReply,
  type HarnessStep,
  type HarnessEvent,
  type CloudAgentHarnessOptions,
  type CloudAgentTurnResult,
} from './agent-harness.js';

// 路由模型适配 + 整机生产函数（设备本地 loop + 云端模型 invokeRouted + 云端工具）。
export {
  createRoutedModelCall,
  harnessMessagesToChat,
  parseToolCallArguments,
  type RoutedInvoke,
  type RoutedModelCallOptions,
} from './ai-routed-model.js';
export {
  structuredJson,
  parseStructuredOutput,
  type StructuredParse,
} from './ai-structured-output.js';
export {
  aggregateWeekly,
  aggregateYearEnd,
  createReportAwareTransport,
  REPORT_TOOL_DESCRIPTORS,
  type ReportState,
  type WeeklyReportData,
  type YearEndReportData,
} from './ai-report-tools.js';
export {
  requestCloudAssistantTurn,
  CLOUD_ASSISTANT_SYSTEM_PROMPT,
  type CloudAssistantTurnDeps,
} from './ai-cloud-assistant.js';

// 本地工具传输（同一 CloudToolTransport 契约；读工具在 app 数据上本地执行，写走确认流程）。
export { createLocalToolTransport, createAutoWriteLocalToolTransport, toolRunToCloudResult } from './ai-local-tools.js';

// 壳编排：记录 seq → 跑一轮云端 Agent → 可撤销（撤销这次 AI 操作）。
export {
  runAiTurnWithUndo,
  undoLastAiTurn,
  type TurnUndoBindings,
  type RunAiTurnOptions,
  type RunAiTurnResult,
} from './ai-turn-orchestrator.js';

/**
 * 自定义保存筛选（`FILTER`）动作。同一理由：**op 的构造只有一份**（AGENTS §3.5）。
 *
 * 🔴 `apps/*` 里**不得出现 `entityType: 'FILTER'` 的字面量** —— 出现就说明宿主在自己拼 op。
 * `FILTER` 是个人数据，永不进 share op-log（ADR-0092 §3.3）。
 */
export {
  createFilterActions,
  type FilterActions,
  type FilterActionsOptions,
  type NewFilterFields,
} from './filter-actions.js';

// 任务模板（`TASK_TEMPLATE`，ADR-0093）：保存任务为模板 / 从模板建任务。
// 个人数据，永不进 share op-log；写入只经本动作层的 `ctx.dispatch` 单入口。
export {
  createTaskTemplateActions,
  type TaskTemplateActions,
  type TaskTemplateActionsOptions,
  type TaskTemplateWriteFields,
} from './template-actions.js';

// 长会话历史压缩（确定性，零额外出境）——把"撞上界硬停"换成"先压缩再发"
export {
  ASSISTANT_COMPACT_KEEP_RECENT,
  ASSISTANT_COMPACT_SNIPPET_MAX,
  ASSISTANT_COMPACT_TRIGGER,
  compactAssistantHistory,
  type CompactableMessage,
  type CompactionResult,
} from './assistant-compaction.js';

// 工具结果结构化卡片（读结果；确定性投影、可 JSON 序列化）
export {
  MAX_ASSISTANT_CARDS,
  MAX_CARD_ITEMS,
  projectAssistantCards,
  type AssistantCardItem,
  type AssistantDataCard,
} from './assistant-cards.js';

// 服务端 run/session 的客户端 journal 核心（ADR-0093）
export {
  startAssistantJournal,
  type AssistantJournal,
  type JournalFinishStatus,
  type JournalTransport,
  type StartAssistantJournalOptions,
} from './assistant-server-journal.js';

export * from './product-events.js';
// First-party client telemetry, anomaly reporting, and user feedback client
export {
  TELEMETRY_ENABLED_STORAGE_KEY,
  TELEMETRY_OUTBOX_STORAGE_KEY,
  TELEMETRY_MAX_OUTBOX_ITEMS,
  TELEMETRY_OUTBOX_TTL_MS,
  TELEMETRY_BATCH_MAX_EVENTS,
  TELEMETRY_BATCH_MAX_ANOMALIES,
  isTelemetryEnabled,
  setTelemetryEnabled,
  isDiagnosticsEnabled,
  setDiagnosticsEnabled,
  scrubTelemetryProps,
  createTelemetryReporter,
  reportClientAnomaly,
  submitUserFeedback,
  type TelemetryAnomalyKind,
  type TelemetryEventInput,
  type TelemetryEventPayload,
  type ClientAnomalyInput,
  type ClientAnomalyPayload,
  type FeedbackKind,
  type FeedbackSubmitInput,
  type TelemetryStoragePort,
  type TelemetryOutboxSnapshot,
  type TelemetryFlushResult,
  type TelemetryReporterOptions,
  type TelemetryReporter,
  type FeedbackSubmitOptions,
  type FeedbackSubmitResult,
} from './telemetry-client.js';

export { assistantChange } from './ai-confirmation.js';

export * from './screenshot-import.js';

export * from './task-row-context.js';

export * from './task-planning.js';
export { taskCopyDraft, taskFocusCandidates, taskFocusDecision } from './task-context-commands.js';
export { taskFields, visibleTaskFields, priorityRule, prepareTaskRule, priorityChoices } from './task-records.js';
export * from './product-kit/recordBoard.js';
export { taskBoard, taskBoardRow, boardIntent, cellsIntent } from './task-board.js';
export * from './capture-assistant.js';
export { setSyncForeground } from './sync-quality.js';

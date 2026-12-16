# 仓库地图（脚本生成）

> ⚠️ **本文件由脚本自动生成，禁止手工改正文**；责任描述只改「人工批注」区，重跑不覆盖它。
> 状态：自动生成，当前有效性以代码指纹比对结果为准。
> 生成时间：`2026-12-16 22:48:43` · 生成命令：`python3 "$CTX_KIT/bin/ctx" map --root . --out docs/agents`
> 代码指纹 tree_hash：`8cfaeede9559c7c353704bf8f77fc283209efee994a8277504d2832240b7d37a`（按源码与包清单的路径和内容计算）

- 源码文件：**4081** 个 · 约 **51.7 MB**
- 语言分布：TS 2305、TSX 632、JS 534、Shell 228、Python 196、Swift 71、Kotlin 53、C# 41、C 20、Ruby 1

## 1. 目录与源码规模

| 目录 | 源码文件 | 体积 | 修改前 |
|---|---|---|---|
| `apps/` | 1457 | 15110 KB | 查项目约定 |
| `packages/` | 1066 | 15222 KB | 查项目约定 |
| `server/` | 454 | 6722 KB | 查项目约定 |
| `scripts/` | 388 | 7267 KB | 查项目约定 |
| `research/` | 376 | 4858 KB | 查项目约定 |
| `e2e/` | 255 | 2803 KB | 查项目约定 |
| `品牌资料/` | 42 | 472 KB | 查项目约定 |
| `tmp/` | 22 | 135 KB | 查项目约定 |
| `docs/` | 16 | 303 KB | 查项目约定 |
| `design-system/` | 2 | 36 KB | 查项目约定 |
| `(root)/` | 1 | 22 KB | 查项目约定 |
| `assets/` | 1 | 2 KB | 查项目约定 |
| `design-demos/` | 1 | 1 KB | 查项目约定 |

> 模块职责和修改权限见项目约定。

## 2. 关键入口（优先读这些）

- `apps/desktop/src/index.ts`
- `apps/desktop/src/main.ts`
- `apps/landing/src/pages/index.ts`
- `apps/mobile/index.js`
- `apps/mobile/src/App.tsx`
- `apps/node-host/src/index.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/components/hta/index.ts`
- `packages/ai/src/index.ts`
- `packages/app-host/src/connectors/index.ts`
- `packages/app-host/src/index.ts`
- `packages/design-system/src/index.ts`
- `packages/domain/src/index.ts`
- `packages/i18n/src/index.ts`
- `packages/inbound-core/src/index.ts`
- `packages/legal/src/index.ts`
- `packages/local-api/src/index.ts`
- `packages/local-api/src/server.ts`
- `packages/op-log/src/index.ts`
- `packages/shared-schema/src/index.ts`
- `packages/shared-schema/src/migrations/index.ts`
- `packages/storage/src/index.ts`
- `packages/storage/src/indexeddb/index.ts`
- `packages/storage/src/sqlite/index.ts`
- `packages/sync-client/src/index.ts`

## 3. 被引用较多的文件（最多 15 项）

| 文件 | 引用文件数 | 谁在依赖它 |
|---|---|---|
| `packages/i18n/src/index.ts` | 524 | apps/landing/dist-types/mockup/TaskList.js, apps/landing/dist-types/mockup/app-shell-shape.d.ts, apps/landing/dist-types/site/PageSections.js, apps/landing/dist-types/site/help-search.js … |
| `packages/domain/src/index.ts` | 519 | apps/desktop/renderer/main.tsx, apps/desktop/tests/reuse.spec.ts, apps/desktop/tests/tag-alias-filter.spec.ts, apps/mobile/src/ai/AssistantScreen.tsx … |
| `packages/app-host/src/index.ts` | 317 | apps/mobile/src/App.tsx, apps/mobile/src/ai/AiSettingsSection.tsx, apps/mobile/src/ai/AssistantScreen.tsx, apps/mobile/src/ai/chat-controller.ts … |
| `packages/ui/src/index.ts` | 258 | apps/desktop/renderer/main.tsx, apps/landing/tests/mockup-project-shape.spec.tsx, apps/mobile/src/ai/AssistantScreen.tsx, apps/mobile/src/ai/chat-transcript.tsx … |
| `packages/design-system/src/index.ts` | 252 | apps/landing/dist-types/mockup/TaskList.js, apps/landing/dist-types/site/help-search.js, apps/landing/src/components/AssistantIcon.tsx, apps/landing/src/components/Capabilities.tsx … |
| `packages/sync-core/src/index.ts` | 204 | apps/mobile/hermes-aed-probe-entry.js, apps/mobile/src/screens/JoinShareScreen.tsx, apps/mobile/src/screens/ProfileScreen.tsx, apps/mobile/src/screens/ShareSpaceScreen.tsx … |
| `packages/shared-schema/src/index.ts` | 168 | apps/mobile/src/auth/account-security-copy.ts, apps/mobile/src/lib/attachment-pick.ts, apps/mobile/src/lib/avatar-prepare.ts, apps/mobile/src/lib/card-export-units.ts … |
| `e2e/tests/helpers.ts` | 163 | e2e/_probe/goal-live-b4.spec.ts, e2e/_probe/goal-live.spec.ts, e2e/auth-journey/auth-journey.spec.ts, e2e/auth-journey/helpers.ts … |
| `packages/op-log/src/index.ts` | 152 | apps/mobile/hermes-aed-probe-entry.js, apps/mobile/src/db/open-host.ts, apps/mobile/src/lib/share-activity-copy.ts, apps/mobile/src/share/share-session.ts … |
| `packages/storage/src/index.ts` | 141 | apps/mobile/hermes-aed-probe-entry.js, apps/mobile/src/db/op-sqlite-driver.ts, apps/mobile/tests/calendar-event-source.spec.ts, apps/mobile/tests/focus-task-source.spec.ts … |
| `apps/web/src/features/sync/store.ts` | 110 | apps/web/src/App.tsx, apps/web/src/features/admin/AdminConsolePage.tsx, apps/web/src/features/admin/store.ts, apps/web/src/features/ai/managed-transport.ts … |
| `server/src/db.ts` | 103 | server/scripts/admin.ts, server/scripts/clear-data.ts, server/scripts/delete-user.ts, server/scripts/pricing.ts … |
| `apps/web/src/components/hta/index.ts` | 99 | apps/web/src/App.tsx, apps/web/src/dev/universal-slice.tsx, apps/web/src/features/admin/AdminConsolePage.tsx, apps/web/src/features/admin/formatters.ts … |
| `apps/web/src/features/tasks/store.ts` | 99 | apps/web/src/App.tsx, apps/web/src/features/ai/AiToolRun.tsx, apps/web/src/features/ai/AssistantPanel.tsx, apps/web/src/features/ai/cloud-harness.ts … |
| `apps/web/src/lib/oplog.ts` | 94 | apps/web/src/App.tsx, apps/web/src/features/ai/AssistantPanel.tsx, apps/web/src/features/ai/cloud-harness.ts, apps/web/src/features/calendar/CalendarHubPanel.tsx … |

> 按静态导入估算，动态注册和跨服务调用需另查源码与测试。

## 4. 关键文件里定义了什么（枢纽 + 入口）

- `packages/i18n/src/index.ts` → （无顶层定义 / 未抽出）
- `packages/domain/src/index.ts` → （无顶层定义 / 未抽出）
- `packages/app-host/src/index.ts` → （无顶层定义 / 未抽出）
- `packages/ui/src/index.ts` → （无顶层定义 / 未抽出）
- `packages/design-system/src/index.ts` → （无顶层定义 / 未抽出）
- `packages/sync-core/src/index.ts` → （无顶层定义 / 未抽出）
- `packages/shared-schema/src/index.ts` → （无顶层定义 / 未抽出）
- `e2e/tests/helpers.ts` → （无顶层定义 / 未抽出）
- `packages/op-log/src/index.ts` → （无顶层定义 / 未抽出）
- `packages/storage/src/index.ts` → （无顶层定义 / 未抽出）
- `apps/web/src/features/sync/store.ts` → `SyncStoreState`, `writeEncryptionModeFor`, `buildClient`, `active`, `fetchImpl`, `applyRemote`, `stopSyncSession`, `armAutomatic`, `onVisible`, `onOffline`, `restartRealtime`, `consentGate` …(+3)
- `server/src/db.ts` → `prisma`, `disconnectDb`
- `apps/web/src/components/hta/index.ts` → （无顶层定义 / 未抽出）
- `apps/web/src/features/tasks/store.ts` → `TaskState`, `initOpLog`, `__resetOpLogForTests`, `TaskActionFailureCode`, `withActionFailure`, `createTaskWithId`, `widgetDrainTasks`, `createAiToolHost`, `initialTaskScope`, `useTaskStore`, `selectVisibleTasks`, `selectQuadrantCounts` …(+1)
- `apps/web/src/lib/oplog.ts` → `StorageBackend`, `hostWindow`, `resolveStorageBackend`, `onEngineChange`, `notify`, `openStorage`, `releaseStorageWorker`, `destroyLiveStorage`, `migrateLegacyIndexedDb`, `migrateLegacyOpfsSqlite`, `importIntoEmptyTarget`, `awaitWorkerReady` …(+22)
- `apps/desktop/src/index.ts` → （无顶层定义 / 未抽出）
- `apps/desktop/src/main.ts` → `reportFatal`, `guardedLoad`, `armReminders`, `bootHost`, `settingsSectionFromEnv`, `resolveWebRoot`, `sendToMainWindow`, `flushPendingCommands`, `showMainWindow`, `hideMainWindow`, `toggleMainWindow`, `showToday` …(+10)
- `apps/landing/src/pages/index.ts` → `PAGE_COMPONENTS`
- `apps/mobile/index.js` → （无顶层定义 / 未抽出）
- `apps/mobile/src/App.tsx` → `GlobalErrorUtils`, `installMobileGlobalErrorHandler`, `handleMobileBoundaryError`, `Shell`, `flush`, `App`, `LocaleHost`, `Root`
- `apps/node-host/src/index.ts` → （无顶层定义 / 未抽出）
- `apps/web/src/App.tsx` → `isSettingsSectionId`, `resolveSettingsSection`, `SettingsSectionNav`, `App`, `onKeyDown`, `onKeyDown`, `focusable`, `onKey`, `onKey`, `toggleTask`, `onKey`, `onKey` …(+4)
- `packages/ai/src/index.ts` → （无顶层定义 / 未抽出）
- `packages/app-host/src/connectors/index.ts` → （无顶层定义 / 未抽出）
- `packages/inbound-core/src/index.ts` → （无顶层定义 / 未抽出）

> 只列这些关键文件的顶层定义（模块级 API），不做全库符号排行——后者按词频排会被通用名淹没，无意义。

## 5. 人工批注（重跑不覆盖）

<!-- MANUAL:BEGIN -->
（写：每个目录的真实职责 / 哪个模块最容易出事 / 新人从哪看起。脚本不动这一段。）
<!-- MANUAL:END -->

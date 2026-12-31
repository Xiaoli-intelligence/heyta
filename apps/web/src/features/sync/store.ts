/**
 * 同步状态 store
 * =================
 *
 * 界面必须能看出四种状态（计划 3.3 的判据）：
 * 已同步 / 同步中 / 冲突 / 离线。
 *
 * 🔴 **E2EE 口令绝不明文长期存储。**
 * localStorage 会被任何同源脚本读到，而口令能解开用户全部数据。
 * 这里只在内存里持有（可选"记住"时也只放 sessionStorage，
 * 关闭标签页即失效）。这是一个刻意的取舍：便利性让位于安全性。
 */

import { reportSyncFailure } from '@heyta/app-host';
import { create } from 'zustand';

import { publishWidgetPlaceholders } from '../../pwa/publish.js';

import { META_KEYS } from '@heyta/storage';
import {
  applyRemoteOps,
  currentState,
  hasEngine,
  onEngineChange,
  requireEngine,
  requireStore,
} from '../../lib/oplog.js';

// 共享清单的实时信号出口（一块垫片：共享侧在这里注册，store 不认识共享侧）。
import { dispatchShareRosterSignal, dispatchShareSignal } from '../../lib/share-signal-sink.js';

import {
  createRetryScheduler,
  type ConflictInfo,
  type RealtimeClient,
  type SyncClient,
  type SyncStatus,
} from '@heyta/sync-client';
// 🔴 接线只有一份。见下方 `buildClient` 的说明。
import {
  claimLibraryOwner,
  createAutoSyncScheduler,
  readLibraryOwner,
  readRemotePayloadMode,
  createHostRealtimeClient,
  createSyncClient,
} from '@heyta/app-host';
import { getWebInboundUploadAuthorization } from '../settings/inbound-runtime.js';

// W4：凭据持久化。**只存 baseUrl 与 token，绝不存口令** —— 见该文件头。
import { clearStoredCredentials, loadCredentials, saveCredentials } from './credential-storage.js';
import {
  getWebVaultSession,
  invalidateWebVaultSession,
  withWebSyncMutationExclusive,
} from '../../lib/vault-session.js';

// 🔴 同意闸门（G-12）。这个文件**只**用它做两件事：给客户端注入带闸的 `fetch`，
// 以及在闸门关闭时不建实时通道。判定逻辑全在 `@heyta/app-host`。
import { consentFetch, privacyConsent, subscribePrivacyConsent } from '../privacy/consent-gate.js';
import {
  bindLegalRecheckCredentials,
  clearLegalRecheckCredentials,
  legalRecheck,
  syncLegalRecheckCredentials,
} from '../legal-recheck/gate.js';
import { requireLegalReconfirm } from '../legal-recheck/store.js';
import { requireNetworkConsent } from '../privacy/store.js';
// 🔴 G-27 的第二道闸：装配在 `legal-recheck/gate.ts`，界面状态在同目录的 `store.ts`，
// 判定本身在 `@heyta/app-host`。这里只用它们，不再长出一份。

interface SyncStoreState {
  status: SyncStatus;
  /** 服务端地址。空字符串 = 未配置。 */
  baseUrl: string;
  /** 访问令牌。和口令一样只放内存。 */
  token?: string;
  /** 凭据传输方式。仅有自建本地认证：恒为 `'bearer'`。 */
  authTransport: 'bearer' | 'cookie';
  /**
   * 本机库属于另一个账号（ADR-0084）。**不是**同步错误：这是"这台机器上的数据
   * 不是当前登录者的"，处置办法只有一条 —— 清除本机数据。
   */
  libraryOwnerConflict?: { accountId: string; serverOrigin: string };
  /**
   * 账号邮箱（头像的首字母靠它）。
   *
   * ⚠️ 它**不是**秘密，所以跟 `token` 一起落盘（见 `credential-storage.ts` 的说明）。
   * 未登录 / 老版本凭据里没有它时是 `undefined` —— 头像退回通用图标。
   */
  email?: string;
  /** Stable authenticated account id; presence selects vault encryption mode. */
  accountId?: string;
  /**
   * 账号在服务端的载荷模式（ADR-0080/0081，服务端权威）。
   * `plain` = readable（明文、**不需要口令**）；`e2ee` = 加密账号（需要口令/vault）。
   */
  payloadMode?: 'plain' | 'e2ee';
  /** 是否已读到过模式；没读到前 buildClient 按 e2ee fail-closed。 */
  payloadModeLoaded: boolean;
  /** E2EE 口令。**只在内存**。 */
  password?: string;
  /** 上次同步时间。 */
  lastSyncedAt?: number;
  /**
   * 还没上传的改动条数（R7）。三态：`undefined` = 还没读到，`0` = 全都上去了。
   * 🔴 与移动端同一套语义（`resolvePendingUploadPresentation`），别压成布尔：
   * "还没读"和"没有待上传"是两句不同的话。
   *
   * 🔴 **它数的是"没到服务端"，不是"还在队列里"** ——
   * `pending`（下次还会重传）**加上** `rejected`（服务端永久拒绝，已移出队列）。
   * 只数 pending 的话，一次永久拒绝会让这个读数**下降**：界面从「3 项没上传」
   * 变成「2 项没上传」，而实际上一分数据都没多上去。这就是 A 包验收记录
   * §三 第 4 条登记的那个缺口（`rejected` 没有计数）。
   *
   * 所以：`refreshPendingUpload()` 取两数之和写进这里；`rejectedUpload` 单独留一份
   * 说明哪些不会重传（`markRejected` 之后 pending 会减、rejected 会涨，和是守恒的）。
   */
  pendingUpload?: number;
  /**
   * 上面那个和里，有多少是**服务端永久拒绝**的（`uploadStatus === 'rejected'`）。
   *
   * 单独留一份的理由：它们对用户的含义与 `pending` 不同 ——
   * pending 会自动重试，rejected 已停止重传。侧栏与设置显示总数和其中的拒绝数。
   */
  rejectedUpload?: number;
  /**
   * 冲突对话框是否打开。
   *
   * 🔴 **与 `status` 分开**，因为"有没有冲突"和"正在不正在看冲突"是两件事。
   * 我第一版让关闭对话框把 `status` 改回 `idle`，于是用户一按 Esc，
   * 冲突提示就整个消失了 —— 数据还卡在待上传队列里，
   * 但他再也找不到处理的入口，问题从"没法解决"变成"看不见了"，更糟。
   */
  conflictDialogOpen: boolean;
  /**
   * 「请把界面落到 **设置 → 同步** 那一节」的请求。
   *
   * 🔴 从 `SyncBar` 的局部 state **提到这里**，是因为有两个入口要提出它：
   * rail 底部那枚同步（2026-10-06 之前它旁边还有一颗齿轮）以及订阅提示的
   * 「改用你自己的服务器」。让两处各持一份 state 就必然漂移（一处打开、
   * 另一处不知道），而这一条正是 `AGENTS.md §3.5` 反复记过的形状。
   *
   * 🔴 H9 第 3 刀之后它**不是**"对话框是否打开"了 —— 同步设置不再是浮层，
   * 它是设置浮层里的**一节**（`features/sync/SyncSettingsPanel.tsx`）。
   * 所以这个名字写的是**请求**而不是**状态**：`App.tsx` 消费它（切到设置视图、
   * 滚到那一节）之后立刻清掉。留着 `settingsOpen` 这个名字会指着两个真相：
   * "某一节是开着的"（它没有开关，永远整节渲染）和"有人要求去看它"（真的那个）。
   */
  syncSettingsRequested: boolean;
  /**
   * 设置 → 同步 那一节里三个输入框的**草稿**。
   *
   * 🔴 与上面的 `baseUrl` / `token` / `password`（= 已生效的配置）刻意分开：
   * 草稿要点了「保存并同步」才走 `configure()` 变成配置。
   *
   * 为什么从组件的局部 state 提到这里：H9 第 3 刀之后**触发者在读屏的另一侧** ——
   * `AuthPanel` 仍挂在常驻的 `SyncBar`（rail 底部），而地址输入框现在住在设置浮层里。
   * 「注册 / 登录」必须用**用户眼前那个地址**，否则会出现"对着 A 登录、令牌存到 B"
   * （这条搬家理由与 `signInOpen` 逐字同形，见下面那段注释）。
   */
  syncDraft: { baseUrl: string; token: string; password: string };
  /**
   * 那一节当前**在不在屏幕上**。
   *
   * 它决定 `AuthPanel` 的地址来源（在 = 用草稿，不在 = 用已保存的配置），
   * 取代原来那个"`open`（对话框开着）"的判据。由面板自己的挂载 effect 写。
   */
  syncDraftShown: boolean;
  /**
   * 注册 / 登录面板是否打开。
   *
   * 🔴 从 `SyncBar` 的局部 state **提到这里**（2026-09-29，产品负责人指出
   * "注册/登录该长在头像区，不该顶栏横一块大按钮"）：入口搬进 rail 顶部的
   * **账号区**（`AccountMenu`，未登录时它旁边出现紧凑入口），而面板本体
   * 仍渲染在 `SyncBar`（地址来源的语义都在那边）。触发者在 A、面板在 B，
   * 局部 state 就够不着了 —— 与 `syncSettingsRequested` 同一条搬家理由。
   */
  signInOpen: boolean;

  openSignIn: () => void;
  closeSignIn: () => void;

  configure: (baseUrl: string, token: string, password: string) => void;
  /**
   * 认证成功后写回同步配置。
   *
   * 🔴 **只动 `baseUrl` 与 `token`。** 口令是用户在设置里另填的一件事，
   * 这里"顺手"把它清掉的话，症状是"登录明明成功了，同步却说自己没配置" ——
   * 而用户刚在上一屏把口令输进去过。所以它是一条**专门的、窄的**动作，
   * 而不是复用 `configure(baseUrl, token, '')`。
   */
  applyAuthToken: (baseUrl: string, token: string, email?: string, accountId?: string) => void;
  /**
   * 管理后台页（`/admin`）启动时采用飞书回程投递的会话。
   *
   * 🔴 与 `applyAuthToken` **刻意不同**：后台页走独立启动路径，**没有 op-log**
   *（ADR-0078）。`applyAuthToken` 末尾会 `verifyLibraryOwner()`（要本地库）并
   * `restartRealtime`（要引擎），在这条路径上会当场抛/建出一个本来不需要的通道。
   * 所以这里只做两件事：把「服务端地址 + 令牌」写进内存与凭据存储，让后台的
   * `clientOptions()` 能现读到令牌；**不碰本地库、不拉实时通道、不做库归属校验**。
   * 后台的数据全部走服务端 HTTP，本来就不需要本地引擎。
   */
  adoptConsoleSession: (baseUrl: string, token: string, email: string) => void;
  clearCredentials: () => void;
  /** 登录/启动时确认本机库归属；`mismatch` 会**先撤掉凭据**再记冲突。 */
  verifyLibraryOwner: () => Promise<'ok' | 'anonymous' | 'mismatch'>;
  /** 重算「待上传 N 项」；本地计数，不发请求。 */
  refreshPendingUpload: () => Promise<void>;
  /** 从 META 读回上次成功同步的时间（刷新之后仍然在）。 */
  hydrateLastSyncedAt: () => Promise<void>;
  clearLibraryOwnerConflict: () => void;
  syncNow: () => Promise<SyncStatus>;
  /**
   * 按**当前**凭据启动实时通道。幂等。
   *
   * 🔴 宿主必须在 **op-log 初始化之后**调一次：
   * 冷启动时 `baseUrl`/`token` 是从磁盘读回来的，而通道要拿 `engine.clientId`
   * 才会建连（`requireEngine()` 在引擎就绪前会抛）。
   * 不调的话症状是"**刷新页面之后就再也没有实时同步了**，而重新登录一次又能好" ——
   * 那是这类缺陷最难归因的形态。
   */
  startRealtime: () => void;
  /** 用户手动解决一处冲突。两个方向都走 op-log（重新派发），不直接改状态。 */
  resolveConflict: (
    conflict: ConflictInfo,
    choice: 'keep-local' | 'keep-remote',
  ) => Promise<SyncStatus>;
  openConflictDialog: () => void;
  closeConflictDialog: () => void;
  openSettings: () => void;
  /** 读服务端当前账号的载荷模式并记进 store（决定用明文还是 vault 写）。 */
  refreshPayloadMode: () => Promise<void>;
  closeSettings: () => void;
  /** 改设置 → 同步 那一节的草稿（只改传入的字段）。 */
  setSyncDraft: (patch: Partial<SyncStoreState['syncDraft']>) => void;
  /** 面板挂载：按**当前已生效的配置**播种草稿并标记"在屏"。 */
  /** Mark the sync section visible; preserve keeps an unsaved UI draft intact. */
  showSyncDraft: (preserve?: boolean) => void;
  /** 面板卸载：撤掉"在屏"标记 ⇒ `AuthPanel` 退回已保存的配置。 */
  hideSyncDraft: () => void;
  startAutoRetry: () => void;
  stopAutoRetry: () => void;
}

let retry: { start: () => void; stop: () => void } | undefined;
// A late central-session probe must never reinstate credentials after logout
// or overwrite a newer login/server choice.
let credentialRevision = 0;

/**
 * 「没配置同步服务」的**错误码**。
 *
 * 🔴 这是个**数据值**，不是文案。这一条错误是我们自己产生的、而且用户能自己修好，
 * 所以它值得一条专门的词条（告诉用户"去填地址和令牌"），但句子属于壳 ——
 * 见 `SyncBar` 的 `describeSyncStatus`。store 里塞中文句子的话，
 * 英文界面会永远漏出一句中文（这正是本轮要修的缺陷）。
 */
// 🔴 原来这里有一个 `SYNC_NOT_CONFIGURED` 哨兵字符串塞在 `message` 里 ——
// 那是"类型里没有结构化原因"的绕路。`SyncStatus` 现在有 `reason` 了，
// 哨兵整个删掉：`message` 是字符串字段，拿它当码用没有任何类型保护。

/**
 * 游标读写**已删除**。
 *
 * 这里原先自己开第二个 `IndexedDbAdapter('heyta')` 去读 `meta` store ——
 * 既重复了 `OpLogStore` 已经提供的 `getLastServerSeq`/`setLastServerSeq`，
 * 又把「游标存在哪个键」这个知识复制了第二份。
 * 现在游标由 `requireStore()` 提供，键名只在 `packages/storage` 里定义一次。
 */

/**
 * 构造一个同步客户端。
 *
 * 🔴 **接线只有一份**，在 `@heyta/app-host` 的 `createSyncClient`。
 * 这里此前手写了全部 12 个回调 —— 与 `packages/app-host/src/host.ts`
 * 里那份**逐字相同，连注释都是复制的**。两套接线一定会漂移，
 * 而 `ids.ts` 已经记过一次同形状的事故。
 *
 * 现在宿主能决定的只剩真正的平台差异：
 * 地址、令牌、口令，以及「应用远端之后要不要通知 UI」。
 *
 * ⚠️ **每次重建，不缓存。** 缓存的话 configure() 改了地址/令牌后旧客户端
 * 还在用旧值 —— 而"令牌过期后同步一直失败"是最难排查的一类问题。
 */
/**
 * 载荷模式 → 同步客户端写模式（**决策只有这一处**，便于单测）。
 *   `plain`(readable) → 明文写，不需要口令；
 *   `e2ee` / 未知 → vault（未知按加密 fail-closed，绝不因没读到就写明文）。
 */
export function writeEncryptionModeFor(
  payloadMode: 'plain' | 'e2ee' | undefined,
): 'plain' | 'vault' {
  return payloadMode === 'plain' ? 'plain' : 'vault';
}

function buildClient(
  get: () => SyncStoreState,
  _set: (partial: Partial<SyncStoreState>) => void,
): SyncClient | undefined {
  const { baseUrl, token, authTransport } = get();
  if (baseUrl.trim() === '' || token === undefined || token.trim() === '') return undefined;

  const revision = credentialRevision;
  const engine = requireEngine();
  const active = () => revision === credentialRevision && hasEngine() && requireEngine() === engine &&
    privacyConsent.networkAllowed() && legalRecheck.dataEgressAllowed();
  const fetchImpl: typeof consentFetch = async (input, init) => {
    if (!active()) throw new Error('sync session ended');
    const response = await consentFetch(input, init);
    if (!active()) throw new Error('sync session ended');
    return response;
  };
  const applyRemote: typeof applyRemoteOps = async (ops) => {
    if (!active()) throw new Error('sync session ended');
    await applyRemoteOps(ops);
  };

  const accountId = get().accountId;
  if (accountId !== undefined && accountId !== '') {
    // 🔴 账号是明文（readable）时**必须**选 plain：明文账号服务端没有 key package，
    // vault 的 getPayloadCipher 会返回 undefined，被误判成 `no-encryption-password`
    // 而停掉同步 —— 那正是"没设口令就不能同步"的根因。普通用户本不该填口令。
    if (writeEncryptionModeFor(get().payloadMode) === 'plain') {
      return createSyncClient({
        engine: requireEngine(),
        store: requireStore(),
        baseUrl,
        getToken: async () => active() ? token : undefined,
        authTransport,
        getPassword: async () => undefined,
        encryptionMode: 'plain',
        applyRemote,
        fetchImpl,
      });
    }
    return createSyncClient({
      engine: requireEngine(),
      store: requireStore(),
      baseUrl,
      getToken: async () => active() ? token : undefined,
      authTransport,
      getPassword: async () => undefined,
      encryptionMode: 'vault',
      getInboundUploadAuthorization: async (input) => {
        const current = get();
        if (current.accountId !== accountId || current.baseUrl !== baseUrl || current.token !== input.token) return undefined;
        return getWebInboundUploadAuthorization(accountId, input);
      },
      getPayloadCipher: async () => {
        const current = get();
        if (current.accountId === undefined || current.accountId === '') return undefined;
        const session = await getWebVaultSession(
          current.accountId,
          current.baseUrl,
          async () => get().token,
          current.authTransport,
        );
        return session.getPayloadCipher();
      },
      applyRemote,
      fetchImpl,
    });
  }

  return createSyncClient({
    engine: requireEngine(),
    store: requireStore(),
    baseUrl,
    getToken: async () => active() ? token : undefined,
    authTransport,
    getPassword: async () => get().password,
    // 🔴 Web 宿主特有的那一步：应用完远端 op 必须通知订阅者。
    // 不通知的话数据到了、界面不动 —— 而原生宿主没有这层订阅，
    // 所以它是**注入项**而不是接线内部的固定行为。
    applyRemote,
    /**
     * 🔴 带同意闸门的 `fetch`（G-12）。
     *
     * 这里**显式**传它，而不是只靠 `main.tsx` 换掉 `window.fetch`：
     * `SyncClient` 在构造时做 `options.fetchImpl ?? globalThis.fetch.bind(globalThis)`，
     * 只换全局的话这一层就变成"靠装配顺序成立"—— 而那正是本仓库反复记过的
     * "看起来在保护一件事，其实保护的是另一件"。两处都做，判据才能在**这一层**数得出次数。
     */
    fetchImpl,
  });
}

/* ========================================================================
 * 实时通道（WS）—— 补上 #10「实时多设备同步」的最后一米
 * ====================================================================== */

/**
 * 🔴 **`packages/sync-client/src/realtime.ts` 早就写完了，而宿主一行都没接。**
 * 这与本仓反复记过的形状完全一样："能力齐全、用户收不到"：
 * 服务端的 WS 广播、连接服务、快照通知都在，客户端也有 450 行
 * （指数退避 + 抖动 + 上限 + 令牌活取值），**但没有任何地方 `createRealtimeClient()`**。
 * 症状是"改了另一台设备要等很久才出现，而且看起来像同步坏了"。
 *
 * ## 这一层只做三件事
 *
 * 1. **拿真值建连**：`getToken` 是**活取值器**（用户是应用起来之后才填地址/令牌的，
 *    静态传一次的结果是"永远以未登录失败，而界面上只是看不到同步"）；
 *    `clientId` 取自引擎（LWW 的决胜依据，协议要求每个请求带上）。
 * 2. **把信号翻成一次普通同步**：`onNewOps` → `syncNow()`。
 *    🔴 契约见 `realtime.ts` 文件头：**这条通道只传"有新 op 了"，不传内容**，
 *    真正的 op 密文仍走 `/api/sync/ops`。不要顺手把内容搬进来。
 * 3. **合并并发**：写入和实时信号共用一份调度，忙时合并到下一轮；真正的同步请求
 *    还要经过 `withWebSyncMutationExclusive`，与 root migration 共用同一条
 *    进程内队列。否则 inventory/stage/commit 窗口中的本地上传会制造自发的
 *    `stale_latest_seq`，把本来可以完成的迁移变成用户可见的失败。
 */
let realtime: RealtimeClient | undefined;
let stopAutomatic: (() => void) | undefined;

function stopSyncSession(): void {
  stopAutomatic?.();
  stopAutomatic = undefined;
  realtime?.dispose();
  realtime = undefined;
}

// HTTP 与推送共用调度，推送不可用也能上传。只监听当前个人库的已提交写入。
function armAutomatic(get: () => SyncStoreState) {
  const engine = requireEngine();
  const revision = credentialRevision;
  const scheduler = createAutoSyncScheduler({
    now: Date.now,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    canPoll: () => globalThis.document?.visibilityState === 'visible' && get().status.kind === 'synced',
    ready: () => revision === credentialRevision && hasEngine() && engine === requireEngine() &&
      globalThis.navigator?.onLine !== false && privacyConsent.networkAllowed() &&
      legalRecheck.dataEgressAllowed() && get().status.kind !== 'conflict',
    sync: async () => {
      const status = await get().syncNow();
      return status.kind !== 'offline' && !(status.kind === 'error' && status.retryable);
    },
    onError: () => console.warn('[sync] 自动同步暂时失败，将重试'),
  });
  const unsubscribe = engine.onLocalCommit(scheduler.notifyLocalWrite);
  const onVisible = () => {
    if (document.visibilityState === 'visible') scheduler.notifyForeground();
  };
  const onOffline = () => {
    const { kind } = get().status;
    if (kind === 'idle' || kind === 'synced') {
      useSyncStore.setState({ status: { kind: 'offline', since: Date.now() } });
    }
  };
  if (globalThis.navigator?.onLine === false) onOffline();
  globalThis.window?.addEventListener('offline', onOffline);
  globalThis.window?.addEventListener('online', scheduler.notifyReachable);
  globalThis.document?.addEventListener('visibilitychange', onVisible);
  stopAutomatic = () => {
    scheduler.dispose();
    unsubscribe();
    globalThis.window?.removeEventListener('offline', onOffline);
    globalThis.window?.removeEventListener('online', scheduler.notifyReachable);
    globalThis.document?.removeEventListener('visibilitychange', onVisible);
  };
  scheduler.notifyConfigured();
  return scheduler;
}

/**
 * 按**当前**凭据重建实时连接。
 *
 * ⚠️ **每次重建，不缓存**（与 `buildClient` 同一个理由）：
 * 缓存的话 configure() 改了地址/令牌后旧连接还在用旧值，
 * 而"令牌过期后实时一直连不上"是最难排查的一类问题。
 * `dispose()` 之后那个客户端**绝不再连**（realtime.ts 的既定语义）。
 */
function restartRealtime(get: () => SyncStoreState): void {
  stopSyncSession();

  /**
   * 🔴 **闸门关闭就不连，而且这条必须排在 `dispose()` 之后**（G-12）。
   *
   * WebSocket 不经 `window.fetch`，所以带闸的那层 fetch 罩不到它 —— 这一处就是它唯一的闸。
   * 排在 dispose 之后是为了让**撤回同意**真的把连接断掉：先判后 dispose 的话，
   * 界面说"已撤回"而那条连接还挂着，那是比不撤回更坏的状态
   * （`privacy-consent.ts` 的 `revoke()` 写的是同一条纪律）。
   *
   * ⚠️ 全仓只有这一个 `createHostRealtimeClient()` 调用点（已 grep 确认），
   * 所以这一条闸对 WS 是**穷尽**的 —— 新增第二个构造点时必须同样调它。
   */
  if (!privacyConsent.networkAllowed()) return;

  // 🔴 G-27：账号还没补签 ⇒ 实时通道也不连。WS 本身只传"有新 op 了"的信号，
  // 但那个信号会触发 `syncNow()`，而它会被 `reconfirmGate()` 拦下 ——
  // 与其留一条"连着但每次都不干活"的通道，不如当场不建。
  // 补签完成后 `legalRecheck.subscribe()` 那个订阅者会按新状态重建。
  if (!legalRecheck.dataEgressAllowed()) return;

  const { baseUrl, token, authTransport } = get();
  // 未配置/未登录就**不连**。登录之后再调一次本函数即可 ——
  // 这正是 `configure` / `applyAuthToken` 里两处调用的意义。
  if (baseUrl.trim() === '' || (authTransport === 'bearer' && (token === undefined || token.trim() === ''))) return;

  /**
   * 🔴 **先问"引擎就绪了吗"，而不是让 `requireEngine()` 抛了再 catch。**
   *
   * "还没初始化"是**正常状态**（冷启动早期，以及任何在 `initOpLog()` 之前
   * 调 `applyAuthToken()` 的路径）。用 try/catch 兜的话，那条 catch 分不清
   * "正常的还没就绪"与"真的接线坏了" —— 两者会打**同一句警告**，
   * 于是在日志里（以及 `check:journey-coverage` 的输出里）变成噪声，
   * 而**噪声里的警告等于没有警告**。
   *
   * ⚠️ 这也解释了为什么这里**不**在未就绪时排队等待：`main.tsx` 会在
   * `initOpLog()` 之后显式调一次 `startRealtime()`（冷启动那条路），
   * 所以"现在没连上"迟早会被补上，而在这里 sleep/重试只是多一条要维护的路径。
   */
  if (!hasEngine()) return;
  const scheduler = armAutomatic(get);

  // 🔴 **实时是增强，不是功能前提。**
  //
  // `requireEngine()` 在 op-log 就绪前会抛，而本函数是从 `configure` /
  // `applyAuthToken` 里调的 —— 那两处分别是"用户填了凭据"与"用户刚登录成功"。
  // 让一次实时通道的接线问题把**登录**搞挂，是明确的错误优先级：
  // 没有实时同步时数据仍然是安全的（用户动作照样触发同步），
  // 而"登录点了没反应"是用户立刻看得见的坏。
  //
  // ⚠️ 但**不能静默**：失败要留痕，否则将来排查时完全看不出这里跑过。
  try {
    // 🔴 **走共享接线**（`@heyta/app-host` 的 `createHostRealtimeClient`）——
    // 与 `createSyncClient` 同一份文件、同一个 `clientId` 来源。
    // 这个文件头写过"接线只有一份，两套一定会漂移"，实时通道没有理由例外。
    realtime = createHostRealtimeClient({
      engine: requireEngine(),
      baseUrl,
      // 🔴 活取值器，不是当下的值。
      getToken: async () => get().token,
      authTransport,
      onNewOps: scheduler.notifyForeground,
      onConnected: scheduler.notifyReachable,
      // 🔴 共享清单那条信号**不触发个人全量同步**：它说的是"某一份 share 有动静"，
      // 要做的只有按 shareId 去下载那一份（`share-signal-sink` 那边注册消费者）。
      // 把它并进 `onNewOps` 会让一条别人发的评论变成全设备重跑一次同步。
      onNewShareOps: dispatchShareSignal,
      // 成员面那条（ADR-0070）同样**不触发个人全量同步**，也不下载任何 op：
      // 它说的只是"名册/邀请/信封/公钥里有一格变了，去重取那份详情"。
      onShareRosterChanged: dispatchShareRosterSignal,
    });
    realtime.connect();
  } catch (error: unknown) {
    realtime = undefined;
    console.warn('[sync] 实时通道没能建立（不影响登录与手动同步）：', error);
  }
}

/**
 * 🔴 同意状态一变，实时通道**当场**按新闸门重建（G-12 的另一半）。
 *
 * 少了这一条会出两种静默失效，而且方向相反：
 *   · 用户在首启面板点「同意」→ 已经跑过的 `startRealtime()` 早就 return 了，
 *     **不重连的话他要刷新一次才有实时同步**（"这次好了下次又坏了"）；
 *   · 用户在设置页**撤回**→ 不重连的话那条 WS 会继续带着旧令牌重连，
 *     而界面上写的是"已撤回"。
 *
 * 为什么放在同步 store 而不是隐私面板：`realtime` 这个变量归本文件所有，
 * 让外部去 `dispose()` 它等于把所有权漏出去（同一个理由见上面的 `restartRealtime`）。
 */
subscribePrivacyConsent(() => {
  restartRealtime(() => useSyncStore.getState());
});

/**
 * 🔴 补签闸门（G-27）的**另一半**，与上面那条同形：答案回来时要当场重建。
 *
 * 少了它会出两种坏，方向相反：
 *   · 登录后那次询问还在路上 ⇒ `restartRealtime()` 停在 `checking` 直接 return，
 *     答案回来后**没人再叫它** ⇒ 这个账号直到刷新前都没有实时同步；
 *   · 用户在面板上点「我已读完并确认」⇒ 闸门放开，同样没人重连。
 *
 * ⚠️ 通知在 `checking` 这一次也会到达，于是**在途询问会先把连接断掉**。
 * 这不是浪费，是那条闸的语义：一次"结果还不知道"的重新裁决期间留一条活连接，
 * 等于留着它去触发一个必然被 `reconfirmGate()` 拦下的 `syncNow()` ——
 * 那正是上面注释里"连着但每次都不干活"的状态。询问一般在几百毫秒内落定，
 * 而触发的四个时机（冷启动、换地址、换令牌、点确认）本来就该重建连接。
 */
legalRecheck.subscribe(() => {
  restartRealtime(() => useSyncStore.getState());
});

/**
 * 🔴 W4：冷启动时把**已保存的凭据**读回来。
 *
 * 没有这一步，用户每次刷新都要重新登录一次 —— 而那让"完整旅程"不成立。
 * ⚠️ 只读 `baseUrl` 与 `token`；口令**永远**是 `undefined`（见 credential-storage.ts）。
 */
const persisted = loadCredentials();

// 🔴 G-27：冷启动就把落盘回来的凭据交给第二道闸（**只交值、不问**）。
// 问的时机在启动序列的 `arm()` —— 那之前设备级闸门多半还是关的，问了也是白问
// （而且那一问本身就是一个出站请求，正被 G-12 拦着）。
// 不交值则是另一种坏：`arm()` 来问的时候闸门手里没有令牌，直接判成 `anonymous`。
bindLegalRecheckCredentials({
  token: persisted?.token,
  baseUrl: persisted?.baseUrl ?? '',
});

/**
 * 用户**主动**发起一次出站动作时的那道闸（G-12）。
 *
 * 🔴 位置：**在真正会发请求的那一行之前，但在"本地配置齐不齐"那一项之后**。
 * 两条理由分别是：
 *   · 排在 `c.sync()` 之前 ⇒ 没同意时一个字节都出不去（这是 G-12 本身）。
 *   · 排在 `buildClient()` 之后 ⇒ 没配服务端的用户拿到的是 `not-configured`，
 *     不是 `consent-required`。读 baseUrl/token 是**纯本机**动作，不涉及出境，
 *     而"你还没配同步服务"对着一个什么都没配的人来说是真话、且可操作；
 *     反过来让他先去处理隐私面板，是在让他做一件此刻不必要的事。
 *     ⚠️ 这不等于他没有面板 —— 首启仍然会问（`shouldAskOnFirstLaunch`）。
 *
 * 单独一种 `consent-required` 的理由见 `packages/sync-client/src/client.ts`。
 *
 * @returns 被拦下时要写进 `status` 的那条错误（同时把面板弹起来）；放行时 `null`。
 */
function consentGate(): SyncStatus | null {
  if (requireNetworkConsent()) return null;
  return { kind: 'error', reason: 'consent-required', retryable: false };
}

/**
 * 🔴 **第二道闸：账号级补签（G-27）**。与上面那道**串联**，不是它的替身。
 *
 * 排在 `consentGate()` **之后**：设备级同意是更前置的事实（没同意时连这个请求
 * 都不该发出去，也就无从知道要不要补签），而且它的句子是"去作出隐私选择" ——
 * 让一个从没被问过的人先去处理账号条款，是在让他做一件此刻不必要的事。
 *
 * 判据用 `dataEgressAllowed()`，**不在这里重判 `phase`**：漏掉 `checking` 就是
 * "冷启动先把数据推出去、再收到要补签"，那道闸只剩弹个窗。
 *
 * 🔴 但先要 `await legalRecheck.settled()`。原来这里是同步判的，于是
 * "还没问到答案"被写成了 `legal-reconfirm-required`，界面上那句话是
 * "条款文本已经更新，而这个账号还没有重新确认" —— 而实测（自建栈真浏览器，
 * 全新设备登录后第一次点同步）服务端对同一账号已答 `needsReconfirm:false`，
 * 下载请求一个都没发，再点一次才同步成功。**既谎了，又拦住了一件本来该成的事。**
 * 等一问落定再判不是新增等待：那一问在登录时就已经发出去了，等的是同一个请求。
 */
async function reconfirmGate(): Promise<SyncStatus | null> {
  await legalRecheck.settled();
  if (requireLegalReconfirm()) return null;
  return { kind: 'error', reason: 'legal-reconfirm-required', retryable: false };
}

export const useSyncStore = create<SyncStoreState>((set, get) => ({
  status: { kind: 'idle' },
  baseUrl: persisted?.baseUrl ?? '',
  token: persisted?.token,
  authTransport: 'bearer',
  email: persisted?.email,
  accountId: persisted?.accountId,
  payloadMode: undefined,
  payloadModeLoaded: false,
  conflictDialogOpen: false,
  syncSettingsRequested: false,
  syncDraft: {
    baseUrl: persisted?.baseUrl ?? '',
    token: persisted?.token ?? '',
    password: '',
  },
  syncDraftShown: false,
  signInOpen: false,

  openConflictDialog: () => {
    set({ conflictDialogOpen: true });
  },

  closeConflictDialog: () => {
    // 只关窗口，**不动 status** —— 冲突还在，SyncBar 仍会提示，还能再打开
    set({ conflictDialogOpen: false });
  },

  /** 提出"请把界面落到 设置 → 同步 那一节"的请求（由 `App.tsx` 消费并清掉）。 */
  openSettings: () => {
    set({ syncSettingsRequested: true });
  },

  closeSettings: () => {
    set({ syncSettingsRequested: false });
  },

  setSyncDraft: (patch) => {
    set({ syncDraft: { ...get().syncDraft, ...patch } });
  },

  showSyncDraft: (preserve = false) => {
    const { baseUrl, token, password } = get();
    set({
      ...(preserve ? {} : { syncDraft: { baseUrl, token: token ?? '', password: password ?? '' } }),
      syncDraftShown: true,
    });
  },

  hideSyncDraft: () => {
    set({ syncDraftShown: false });
  },

  openSignIn: () => {
    /*
      🔴 2026-11-16（ADR-0086）：**打开面板不设闸，提交才设。**

      我最初在这里加了 `requireNetworkConsent()`，结果是"点了登录先弹一次设备级同意"。
      那个时机偏早了：**点登录只是打开界面，一个请求都还没发**。

      产品里本来就有更准确的落点 —— `AuthPanel` 在未同意时画的是**本地表单**
      （`centralNotAskedYet` 分支），用户填完点提交，`createConsentGatedFetch`
      在那一刻拦下。所以"问"应该发生在提交，不是打开。

      这也让 `auth-panel-esc` 那类"测面板自身"的用例不必为了绕过一道墙而
      去伪造自建服务器（那会连带触发补签读接口，见 `helpers.ts` 的 stubLegalRecheck 说明）。
    */
    set({ signInOpen: true });
  },

  closeSignIn: () => {
    set({ signInOpen: false });
  },

  configure: (baseUrl, token, password) => {
    credentialRevision += 1;
    // A server/token edit changes the authentication binding. Fence any
    // in-flight vault load before the new credentials can be used.
    const previous = get();
    const authBindingChanged = previous.baseUrl !== baseUrl || previous.token !== token;
    if (authBindingChanged) invalidateWebVaultSession();
    // An account id is scoped to the server/token session that produced it.
    // Keeping it across a manual advanced/self-hosted credential change makes
    // the UI enter hosted Vault mode for the previous account and hides the
    // legacy E2EE password path. Re-authentication is the only operation that
    // may establish a new hosted account scope.
    const accountId = authBindingChanged ? undefined : previous.accountId;
    const email = authBindingChanged ? undefined : previous.email;
    // 🔴 草稿跟着走：「保存并同步」之后，那一节的输入框与配置**必须是同一份值**。
    // 不写这一半的话，症状是配置已经生效、框里还留着上一次的内容 ——
    // 那是 2026-09-30 那条"框与配置两套真相"缺陷的镜像版本。
    set({ baseUrl, token, authTransport: 'bearer', password, accountId, email, payloadMode: undefined, payloadModeLoaded: false, status: { kind: 'idle' }, syncDraft: { baseUrl, token, password } });
    // 🔴 W4：口令**不进** saveCredentials 的参数 —— 它只在内存。
    // 手填新凭据没有核验账号身份，不能继承上一枚令牌的邮箱标签。
    if (baseUrl !== '' && token !== '') {
      saveCredentials({ baseUrl, token, email: get().email, accountId: get().accountId });
    }
    // 🔴 凭据变了 ⇒ 补签状态必须**重问**（上一个账号的答案不属于这个账号）。
    syncLegalRecheckCredentials({ token, baseUrl });
    // 地址/令牌变了 ⇒ 实时连接必须跟着重建（见 restartRealtime 的说明）。
    restartRealtime(get);
  },

  applyAuthToken: (baseUrl, token, email, accountId) => {
    stopSyncSession();
    credentialRevision += 1;
    invalidateWebVaultSession();
    const previous = get();
    const sameBinding = previous.baseUrl === baseUrl && previous.token === token;
    const nextEmail = email ?? (sameBinding ? previous.email : undefined);
    const nextAccountId = accountId ?? (sameBinding ? previous.accountId : undefined);
    // 口令与上次同步时间原样保留 —— 见接口上的说明。
    //
    // 认证入口提供核验后的 email/accountId。缺少身份的调用只有同一凭据可以
    // 保留标签；换地址或令牌不能借用上一位账号的身份。
    set({
      baseUrl,
      token,
      authTransport: 'bearer',
      email: nextEmail,
      accountId: nextAccountId,
      payloadMode: undefined,
      payloadModeLoaded: false,
      status: { kind: 'idle' },
      // 🔴 登录成功时**那一节可能正开着**（头像 → 登录，设置浮层还在下面）。
      // 地址与令牌要一起对齐，否则用户登录完看到的还是两个空框 ——
      // 这是 2026-09-30 Windows 旅程验收 W3 那条缺陷的形状。
      // ⚠️ **口令原样保留**：它可能是用户正在框里输入的那半截，
      //    而登录从不代填口令（与上面 `password` 不进 `set` 是同一条理由）。
      syncDraft: { baseUrl, token, password: get().syncDraft.password },
    });
    // 🔴 W4：登录成功即落盘 ⇒ "登录后重开还在"。
    saveCredentials({
      baseUrl,
      token,
      email: nextEmail,
      accountId: nextAccountId,
    });
    // 🔴 登录后**先问补签状态，再**建实时连接（顺序有意义：`refresh()` 同步把闸门
    // 置成 `checking`，于是新连接不会在"还没问到答案"的窗口里建立起来）。
    // 答案回来后由 `legalRecheck.subscribe()` 重建，不需要这里等它。
    syncLegalRecheckCredentials({ token, baseUrl });
    // ADR-0084：登录之后先问一句"这个库是不是你的"，再开始实时连接。
    // 顺序有意义：实时通道一建立就会拉数据，而归属不符时连一次都不该拉。
    const revision = credentialRevision;
    void get().verifyLibraryOwner().then((result) => {
      if (revision === credentialRevision && result !== 'mismatch') restartRealtime(get);
    });
  },

  adoptConsoleSession: (baseUrl, token, email) => {
    stopSyncSession();
    // 见接口说明：后台页无本地库，只写认证绑定与凭据，不启动任何需要引擎的东西。
    credentialRevision += 1;
    set({
      baseUrl,
      token,
      authTransport: 'bearer',
      email: email === '' ? undefined : email,
      status: { kind: 'idle' },
    });
    saveCredentials({ baseUrl, token, ...(email === '' ? {} : { email }) });
  },


  startRealtime: () => {
    restartRealtime(get);
  },

  clearCredentials: () => {
    credentialRevision += 1;
    // Logout must not await/open the host or let a pending GET/loader install
    // a session after the token has been cleared.
    invalidateWebVaultSession();
    retry?.stop();
    retry = undefined;
    // 🔴 登出必须断开实时通道 —— 否则那个连接会**带着已失效的令牌**继续重连，
    // 而 realtime.ts 的退避会让它在后台一直撞（服务端的重连冷却正是为这种客户端准备的）。
    stopSyncSession();
    // 🔴 G-27：登出要把补签状态一起清掉 —— 不许留着**上一个人**的版本与答案，
    // 否则下一个人（可能是另一次登录的另一个账号）会看到不相干的面板。
    set({
      token: undefined,
      authTransport: 'bearer',
      email: undefined,
      accountId: undefined,
      payloadMode: undefined,
      payloadModeLoaded: false,
      password: undefined,
      status: { kind: 'idle' },
      // 🔴 框里也不许留着**上一个人**的令牌与口令：登出是"这台设备不再代表这个人"，
      // 而设置那一节如果还显示着旧令牌，下一次"保存并同步"会把它当现值写回去。
      // 地址留着（与上面 `baseUrl` 不进 `set` 同一条理由：换账号不必重填服务器）。
      syncDraft: { baseUrl: get().baseUrl, token: '', password: '' },
    });
    // 清空凭据后再通知补签订阅者，避免按旧账号重建连接。
    clearLegalRecheckCredentials();
    // 🔴 W4：登出必须把**落盘的那份**也清掉。
    // 只清内存的话，刷新一次令牌就"活"回来了 —— 用户以为登出了，其实没有。
    clearStoredCredentials();

    // 🔴 **登出必须同时把桌面的四款小组件置成占位态（决策 D6）。**
    //
    // 少了这一步，**组件会在用户已经登出之后继续显示他的任务** ——
    // 而这是这一类缺陷里最严重的一种：用户以为"我登出了"，屏幕上却还挂着
    // 他的任务标题。⚠️ 而且它**不会报错**、不会崩、看起来一切正常，
    // 只有"组件上的内容"与"用户的心智模型"不一致 —— 而那一处没有断言。
    //
    // ⚠️ **刻意不 `await`、也不让失败冒泡**：
    //    登出这个动作本身必须成功（用户点了就要生效），
    //    而推送占位只是它的一个副作用。`void` + `catch` 是有意的：
    //    原生/浏览器端推不动时，**用户仍然登出成功**，只是组件可能还挂着旧内容 ——
    //    那是一个可接受的降级，而"登出点了没反应"不是。
    // ⚠️ 但**不能静默**：失败要留痕，否则将来排查时完全看不出这里跑过。
    void publishWidgetPlaceholders().catch((error: unknown) => {
      console.warn('[widget] 登出后推送占位态失败（用户已登出，组件可能仍显示旧内容）：', error);
    });
  },

  refreshPendingUpload: async () => {
    if (!hasEngine()) return;
    try {
      /*
        🔴 **"没到服务端" = `pending + rejected`，不是一个 `pending`。**
        `markRejected` 把服务端永久拒绝的 op **移出** pending 队列，所以只数
        pending 时那个读数会在"一次上传被永久拒绝"之后**下降** ——
        界面从「3 项没上传」变成「2 项没上传」，而一分数据都没多上去。
        两个数分开读（`@heyta/storage` 的 `countPendingUpload` /
        `countRejectedUpload` 走同一个 `by_uploadStatus` 索引的两档），
        和才是用户要的那个数。
        判据：`e2e/tests/shell-sync-rail.spec.ts` S7（真浏览器 + 真拒绝路径）。
      */
      const store = requireStore();
      const [pending, rejected] = await Promise.all([
        store.countPendingUpload(),
        store.countRejectedUpload(),
      ]);
      /*
        🔴 值没变就**不 set**。zustand 的 `set` 只要收到一个新的 partial 对象就会通知
        所有订阅者（哪怕值一个字没变），而 `armWebShareSession` 一收到通知就可能再
        `attachShareWiring` / `notify` 一轮 —— 这是"登录框打字卡"那个环的另一半。
        这里返回同一个 state 引用时 zustand 会跳过通知，环因此在原地停住。
      */
      const nextPending = pending + rejected;
      set((state) =>
        state.pendingUpload === nextPending && state.rejectedUpload === rejected
          ? state
          : { pendingUpload: nextPending, rejectedUpload: rejected },
      );
    } catch {
      // 计数读失败不改变任何数据；保留上一次的值，不谎报 0。
    }
  },

  hydrateLastSyncedAt: async () => {
    if (!hasEngine()) return;
    try {
      const value = await requireStore().getMetaValue(META_KEYS.LAST_SYNCED_AT);
      if (typeof value === 'number') set({ lastSyncedAt: value });
    } catch {
      // 读不到就是"不知道"，界面那一行会显示"还没有成功同步过"以外的未知态。
    }
  },

  verifyLibraryOwner: async () => {
    const revision = credentialRevision;
    const { accountId, baseUrl } = get();
    if (accountId === undefined || accountId.trim() === '' || baseUrl.trim() === '') return 'anonymous';
    let serverOrigin: string;
    try {
      serverOrigin = new URL(baseUrl).origin;
    } catch {
      return 'anonymous';
    }
    // 引擎还没起来时无从判定：**不阻断开机**（本地优先，离线也要能用），
    // 但下一次同步会再问一次。
    if (!hasEngine()) return 'anonymous';
    const claim = await claimLibraryOwner(requireStore(), { accountId, serverOrigin });
    if (revision !== credentialRevision) return 'mismatch';
    if (claim === 'mismatch') {
      const owner = await readLibraryOwner(requireStore());
      if (revision !== credentialRevision) return 'mismatch';
      // 先撤凭据：留着新账号的令牌，界面会以新账号的身份继续画旧账号的数据，
      // 而下一次上传就等于把 A 的数据交给 B。
      get().clearCredentials();
      set({
        libraryOwnerConflict: owner === undefined
          ? undefined
          : { accountId: owner.accountId, serverOrigin: owner.serverOrigin },
        status: { kind: 'idle' },
      });
      return 'mismatch';
    }
    if (get().libraryOwnerConflict !== undefined) set({ libraryOwnerConflict: undefined });
    return 'ok';
  },

  clearLibraryOwnerConflict: () => {
    set({ libraryOwnerConflict: undefined });
  },

  refreshPayloadMode: async () => {
    const { baseUrl, token, accountId, authTransport } = get();
    if (
      accountId === undefined || accountId.trim() === '' ||
      baseUrl.trim() === '' || token === undefined || token.trim() === ''
    ) {
      set({ payloadMode: undefined, payloadModeLoaded: false });
      return;
    }
    const revision = credentialRevision;
    let unavailable = false;
    let unauthorized = false;
    const mode = await readRemotePayloadMode({
      baseUrl, token, authTransport, fetchImpl: consentFetch,
      onUnavailable: (status) => { unavailable = true; unauthorized = status === 401 || status === 403; },
    });
    if (revision !== credentialRevision || get().accountId !== accountId || get().token !== token) return;
    if (unavailable) {
      set({ status: unauthorized
        ? { kind: 'error', reason: 'unauthorized', retryable: false }
        : { kind: 'offline', since: Date.now() } });
      return;
    }
    set({ payloadMode: mode, payloadModeLoaded: true });
  },

  syncNow: async () => {
    const revision = credentialRevision;
    const stale = () => revision !== credentialRevision;
    /**
     * 🔴 归属不符 ⇒ **一个请求都不发**。
     *
     * 这条闸比"同步失败"更靠前：把 A 的 op 用 B 的令牌传上去，等于把 A 的数据
     * 交给 B 的账号（本地优先 + E2EE 的产品里，这是最严重的一种越权）。
     * 这里返回 `idle`（"什么都没做"是事实），界面由那条专门的冲突提示负责说话 ——
     * 不编一个新的失败原因去污染同步状态词表。
     */
    if (await get().verifyLibraryOwner() === 'mismatch' || stale()) return { kind: 'idle' };

    // 先确认这个账号是明文还是加密（服务端权威）。没确认前 buildClient 按 e2ee 处理。
    const accountIdNow = get().accountId;
    if (accountIdNow && (!privacyConsent.networkAllowed() || !legalRecheck.dataEgressAllowed())) {
      const blocked = consentGate() ?? await reconfirmGate();
      if (stale()) return { kind: 'idle' };
      if (blocked) { set({ status: blocked }); return blocked; }
    }
    if (accountIdNow !== undefined && accountIdNow.trim() !== '' && !get().payloadModeLoaded) {
      await get().refreshPayloadMode();
      if (stale()) return { kind: 'idle' };
      if (!get().payloadModeLoaded) return get().status;
    }

    const c = buildClient(get, set);
    if (c === undefined) {
      const s: SyncStatus = {
        kind: 'error',
        reason: 'not-configured',
        retryable: false,
      };
      set({ status: s });
      return s;
    }

    const blocked = consentGate();
    if (blocked !== null) {
      set({ status: blocked });
      return blocked;
    }

    // 🔴 第二道闸（G-27）。两处出站动作都要过，一处理由见 `reconfirmGate()`。
    const reconfirm = await reconfirmGate();
    if (stale()) return { kind: 'idle' };
    if (reconfirm !== null) {
      set({ status: reconfirm });
      return reconfirm;
    }

    const status = await withWebSyncMutationExclusive(async (): Promise<SyncStatus> => {
      if (stale() || !privacyConsent.networkAllowed() || !legalRecheck.dataEgressAllowed()) return { kind: 'idle' };
      return c.sync((next) => { if (!stale()) set({ status: next }); });
    });
    if (stale()) return { kind: 'idle' };

    reportSyncFailure(status);
    // 出现冲突就自动打开一次 —— 否则用户只会看到状态栏变了字，
    // 不知道需要自己去点一下
    if (status.kind === 'conflict') set({ conflictDialogOpen: true });
    if (status.kind === 'synced') set({ lastSyncedAt: status.at });
    // R7：同步之后（无论成败）重算"还有多少没上去" —— 成败都会改变这个数。
    void get().refreshPendingUpload();
    return status;
  },

  resolveConflict: async (conflict, choice) => {
    const c = buildClient(get, set);
    if (c === undefined) {
      const s: SyncStatus = {
        kind: 'error',
        reason: 'not-configured',
        retryable: false,
      };
      set({ status: s });
      return s;
    }

    const blocked = consentGate();
    if (blocked !== null) {
      set({ status: blocked });
      return blocked;
    }

    // 🔴 第二道闸（G-27）。两处出站动作都要过，一处理由见 `reconfirmGate()`。
    const reconfirm = await reconfirmGate();
    if (reconfirm !== null) {
      set({ status: reconfirm });
      return reconfirm;
    }

    set({ status: { kind: 'syncing', phase: 'upload' } });
    const status = await withWebSyncMutationExclusive(() => c.resolveConflict(conflict, choice));

    // 解决完后把剩下的冲突（可能还有别的）一并反映到状态里
    set({ status });
    if (status.kind === 'synced') set({ lastSyncedAt: status.at });
    return status;
  },

  startAutoRetry: () => {
    retry ??= createRetryScheduler(() => get().syncNow());
    retry.start();
  },

  stopAutoRetry: () => {
    retry?.stop();
  },
}));

/**
 * 「还有几条没上传」必须在**本地写入之后**立刻变，而不是等到下一次同步或刷新。
 *
 * 计划 §4.2 的原话是"挂 `onEngineChange`"；在此之前只有两处刷新点：启动
 * （`main.tsx`）与同步结束（上面 `syncNow` 的尾巴）。于是"刚写完 3 条、还没同步"
 * 这一态在界面上**根本看不到** —— rail 那句「N 项还没上传」要等一次同步才出现，
 * 而那次同步如果成功，N 就已经归零了。**唯一能被看见的时刻永远不会到来。**
 *
 * 🔴 **一次微任务合并，不是每条都读**：`notify()` 在一次同步里会连着触发很多次
 * （每条远端 op 应用后都发一次），而每次刷新是两条索引计数查询。
 * 合并只决定"这一拍要不要再读"，不影响读到的值 —— 读到的永远是当下最新的库。
 */
let pendingRefreshQueued = false;
onEngineChange(() => {
  if (pendingRefreshQueued) return;
  pendingRefreshQueued = true;
  queueMicrotask(() => {
    pendingRefreshQueued = false;
    void useSyncStore.getState().refreshPendingUpload();
  });
});

/**
 * ⚠️ 「状态 → 语义色」的映射**已经不在这里**。
 *
 * 它原来叫 `statusColorToken`，是 web 独有的一份；移动端另有一份
 * （`apps/mobile/src/sync/status-text.ts` 的 `statusTone`），
 * 而两份**三行对不上**（`offline` 一端警示一端中性、`syncing` 一端信息一端普通、
 * `conflict` 一端警示一端危险）—— 同一个状态在两端呈现成三种态度，
 * 且没有任何测试会红。
 *
 * 现在它是 `@heyta/ui` 的 `syncStatusSeverity` / `syncStatusColorToken`
 * （`packages/ui/src/sync/model.ts`，有单测）。store 只管状态，不管怎么画。
 */

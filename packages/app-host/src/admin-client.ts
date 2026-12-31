/**
 * 运营管理后台的数据访问（**宿主无关**）
 * =======================================
 *
 * 依据：[`docs/adr/0038-admin-console-scope.md`](../../../docs/adr/0038-admin-console-scope.md)。
 *
 * ## 为什么在 `packages/app-host` 而不是 `apps/web`
 *
 * AGENTS.md §3.5：`apps/*` 只允许有**一处**平台差异，其余管道一律在
 * `packages/app-host`。本仓库已有的先例是 `fetchHostedEntitlementReading`
 * （`./entitlement.ts`）与 `createSyncClient()`（`./sync-wiring.ts`）——
 * "怎么跟服务端说话"属于共享管道，不属于某个界面。
 *
 * ## 🔴 不抛异常，全部归一成返回值
 *
 * 与 `entitlement.ts` 同一条口径。后台面板的失败**必须可区分**：
 * "没登录"（401）、"不是管理员"（403）、"断网"、"服务端 500" 是四件不同的事，
 * 而它们对用户意味着完全不同的下一步。把 403 说成"网络错误"会让人一直重试。
 *
 * ## 🔴 这里**不做**任何权限判断
 *
 * 本文件拿到的 401/403 只是**呈现层**的事实。真正的授权在服务端
 * （`server/src/admin/admin.middleware.ts`）。前端把按钮藏起来不是安全措施 ——
 * 一个手工构造的请求绕得过去，而服务端绕不过去。
 *
 * ## 令牌从哪来
 *
 * 由调用方注入（`getToken`），与 `entitlement.ts` 一致 —— 这个包**不知道**
 * 令牌存在哪，那是宿主的事。
 */

import { joinEndpointUrl } from './endpoint-url.js';

/** 后台接口的统一前缀。放在常量里，测试可以断言它。 */
export const ADMIN_API_PREFIX = '/api/admin';

export interface AdminClientOptions {
  /** 服务端根地址，例如 `https://heyta.waytofuture.cn`。空串 = 未配置。 */
  readonly baseUrl: string;
  /** 取访问令牌。`undefined` = 未登录。 */
  readonly getToken: () => Promise<string | undefined>;
  /** 网络实现，便于测试注入。默认 `globalThis.fetch`。 */
  readonly fetchImpl?: typeof fetch;
}

/**
 * 失败原因。
 *
 * `forbidden` 与 `unauthorized` **分开**：前者是"这个账号没有后台权限"（重试无意义），
 * 后者是"令牌过期了"（重新登录就好）。合并成一个 `auth-error` 会让界面
 * 给用户一句"请重新登录"，而他其实登录着、只是永远不会有权限。
 *
 * 🔴 `conflict`（409）也必须**独立于 `server`（5xx）**：409 说的是"请求本身没写错，
 * 是被操作那一行的当前状态拒绝了"，它的下一步是**换一个动作或换一单**，
 * 而 5xx 的下一步是重试。把它折进 `server`，运营会对着一条"已过 7 天的退款申请"
 * 反复点同一个按钮 —— 这正是 `admin.routes.ts` 里"409 而不是 400"那条注释要防的事，
 * 只是它防在了服务端，而界面这一半此前没人接。
 */
export type AdminFailureReason =
  | 'unconfigured'
  | 'no-token'
  | 'network'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'invalid'
  | 'conflict'
  | 'server';

export type AdminResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly reason: AdminFailureReason;
      /** HTTP 状态码（`network` / `unconfigured` / `no-token` 时没有）。 */
      readonly status?: number;
      /**
       * 服务端在 4xx 响应体里带回来的**业务码**（`reason` 字段，原样交出去）。
       *
       * 🔴 传输层**不翻译、不裁决、不白名单** —— 它只做"把服务端给的那个码搬到返回值里"。
       * 哪些码存在、每个码对界面意味着什么，只有后台那一片知道
       * （`apps/web/src/features/admin/store.ts` 的 `ADMIN_REFUND_CODE_KEY`）。
       * 在这里写一份枚举就是 §3.5 那条"同一个判断抄两遍"。
       *
       * ⚠️ 之所以要有这一格：`{ok:false, reason, status}` 这三元组里，`reason` 是
       * **HTTP 的**原因（409 ⇒ conflict），它答不了"为什么这一单被拒"。
       * 退款恰恰是必须告诉运营**为什么**的这类操作（ADR-0053 §5 第 11 条）。
       */
      readonly serverReason?: string;
    };

// ─────────────────────────────────────────────────────────────────────
// 响应形状（与服务端 `server/src/admin/admin.routes.ts` 一一对应）
// ─────────────────────────────────────────────────────────────────────

export interface AdminOverview {
  readonly users: { total: number; verified: number; admins: number; locked: number };
  readonly subscriptions: {
    total: number;
    active: number;
    entitledStatuses: string[];
    byStatus: { status: string | null; count: number }[];
  };
  readonly orders: {
    total: number;
    byStatus: { status: string; count: number }[];
    paidByCurrency: { currency: string; paidOrders: number; revenueMinor: number }[];
  };
  readonly coupons: { total: number; enabled: number; settledRedemptions: number };
  readonly invites: {
    codes: number;
    codesDisabled: number;
    referrals: number;
    referralsActivated: number;
    referralsRewarded: number;
  };
  // ── 可选增强字段（旧服务端没有这些键；界面按"有没有"决定画不画那一格）──
  readonly activity?: {
    readonly dau: number;
    readonly wau: number;
    readonly mau: number;
    readonly newUsers7d: number;
    readonly newUsers30d: number;
    readonly activeDevices30d: number;
    readonly lockedUsers: number;
  };
  readonly alerts?: {
    readonly expiring30d: number;
    readonly pendingRefunds: number;
    readonly lockedUsers: number;
  };
  readonly subscriptionsBySku?: readonly { readonly priceId: string; readonly count: number }[];
  readonly aiUsage30d?: { readonly requests: number; readonly activeUsers: number };
}

/** `GET /api/admin/meta` —— 运维一眼要的那几件事（均为脱敏投影）。 */
export interface AdminMeta {
  readonly env: string;
  /** 只有库名，**不是**整条 DSN（DSN 里有口令、主机名、端口）。 */
  readonly dbNameMasked: string;
  readonly publicUrl: string | null;
  readonly serverVersion: string;
  readonly adminEmail: string;
}

/** 用户联想项：`activeSubscription` 只是呈现摘要，不是权益裁决。 */
export interface AdminUserSuggestion {
  readonly id: number;
  readonly email: string;
  readonly isAdmin: boolean;
  readonly lockedUntil: number | null;
  readonly activeSubscription: {
    readonly id: number;
    readonly priceId: string | null;
    readonly provider: string | null;
    readonly status: string | null;
    readonly currentPeriodEnd: number | null;
  } | null;
}

export interface AdminUserRow {
  readonly id: number;
  readonly email: string;
  readonly isVerified: boolean;
  readonly isAdmin: boolean;
  readonly locked: boolean;
  readonly lockedUntil: number | null;
  readonly createdAt: number;
  readonly storageUsedBytes: number;
  readonly storageQuotaBytes: number;
}

export interface AdminPage<T> {
  readonly items: T[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export interface AdminUserDetail {
  readonly user: AdminUserRow & {
    readonly failedLoginAttempts: number;
    readonly termsAcceptedAt: number | null;
    /**
     * 同意时那一套对外文本的版本指纹。**null ≠ 没同意** —— 它说的是"这条记录只有
     * 时间戳，证明不了是哪一版"：迁移之前的老账号，或运营者自托管实例（那台机器发布
     * 的是它自己的文本，版本不由我们命名）。后台要把这两种情况和"没同意"分开显示。
     */
    readonly termsDocumentVersion: string | null;
    readonly tokenVersion: number;
  };
  readonly counts: { passkeys: number; operations: number; notifications: number };
  readonly subscriptions: {
    id: number;
    provider: string | null;
    priceId: string | null;
    status: string | null;
    grants: string[];
    currentPeriodEnd: number | null;
    createdAt: number;
    updatedAt: number;
  }[];
  readonly orders: {
    id: number;
    outTradeNo: string;
    provider: string;
    priceId: string;
    currency: string;
    finalAmountMinor: number;
    discountMinor: number;
    status: string;
    createdAt: number;
    paidAt: number | null;
  }[];
  readonly devices: {
    clientId: string;
    deviceName: string | null;
    appVersion: string | null;
    lastSeenAt: number;
  }[];
  /**
   * 🔴 **并集能力读数**：这个人此刻实际能用什么，以及每一项是从哪几行来的。
   *
   * 它不是 `subscriptions` 那份逐行列表的另一种写法：那份要运营自己心里做并集，
   * 而"自己做的并集"没有判据。这一份由服务端调用**守卫用的同一批函数**算出来
   * （`admin.routes.ts::projectEntitlements`），所以后台说的与线上拦的是同一次裁决。
   *
   * `reason` 是**机器码**（ADR-0074 §三.1：能外分的只有码）。`sources` 可以为空
   * 而 `allowed` 为真 —— 那是 `selfhost-online` 下的自动收集：它的判据是官方签发的
   * 票据，本机订阅行根本不参与，于是"来源"这一格没有订阅行可念。
   */
  readonly entitlements: {
    capability: string;
    allowed: boolean;
    reason: string | null;
    sources: {
      provider: string | null;
      priceId: string | null;
      currentPeriodEnd: number | null;
    }[];
  }[];
}

export interface AdminSubscriptionRow {
  readonly id: number;
  readonly userId: number;
  readonly email: string;
  readonly provider: string | null;
  readonly priceId: string | null;
  readonly status: string | null;
  readonly grants: string[];
  readonly currentPeriodEnd: number | null;
  readonly createdAt: number;
}

export interface AdminOrderRow {
  readonly id: number;
  readonly outTradeNo: string;
  readonly userId: number;
  readonly email: string;
  readonly provider: string;
  readonly priceId: string;
  readonly currency: string;
  readonly region: string;
  readonly originalAmountMinor: number;
  readonly discountMinor: number;
  readonly finalAmountMinor: number;
  readonly status: string;
  readonly createdAt: number;
  readonly paidAt: number | null;
}

export interface AdminCouponRow {
  readonly id: string;
  readonly code: string | null;
  readonly name: string;
  readonly kind: string;
  readonly percentOffBp: number | null;
  readonly amountOffMinor: number | null;
  readonly currency: string;
  readonly enabled: boolean;
  readonly validFrom: number;
  readonly validUntil: number | null;
  readonly maxRedemptions: number | null;
  readonly redemptions: number;
}

export interface AdminInvites {
  readonly codes: AdminPage<{
    id: number;
    code: string;
    disabled: boolean;
    createdAt: number;
    userId: number;
    email: string;
  }>;
  readonly referrals: AdminPage<{
    id: number;
    code: string;
    createdAt: number;
    activatedAt: number | null;
    rewardDays: number | null;
    rewardedAt: number | null;
    inviter: { id: number; email: string };
    invitee: { id: number; email: string };
  }>;
}

// ─────────────────────────────────────────────────────────────────────
// 传输
// ─────────────────────────────────────────────────────────────────────

/** HTTP 状态码 → 失败原因。`0` 表示请求根本没发出去（网络层）。 */
function reasonFromStatus(status: number): AdminFailureReason {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-found';
  if (status === 400) return 'invalid';
  if (status === 409) return 'conflict';
  return 'server';
}

/**
 * 这一格为什么要带**上界**：`serverReason` 要进 DOM。
 *
 * 我们自己的服务端给的是短业务码（`WINDOW_PASSED` 这类）。但这一层读的是
 * **任意**非 2xx 响应体 —— 换过版本的服务端、挡在前面的反代、以及
 * 未来任何一条忘了带码的 4xx 都从这里过。长度上界是这条边界上唯一的形状约束，
 * 它不裁决"这个码合不合法"（那是后台那一片的事）。
 */
const MAX_SERVER_REASON_LENGTH = 80;

/** 从非 2xx 的响应体里取 `reason`。取不到就 `undefined` —— **不抛**。 */
async function readServerReason(response: Response): Promise<string | undefined> {
  if (typeof response.json !== 'function') return undefined;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // 反代给的 HTML / 空体：这一次失败仍然按状态码说话。
    return undefined;
  }
  if (body === null || typeof body !== 'object') return undefined;
  const value = (body as { readonly reason?: unknown }).reason;
  if (typeof value !== 'string') return undefined;
  const code = value.trim();
  return code === '' || code.length > MAX_SERVER_REASON_LENGTH ? undefined : code;
}

/**
 * 后台请求的方法集合。
 *
 * 🔴 只有**这一套**传输。后台新加一个动词 = 在这一处登记一种方法，
 * 不是另起一个 fetch（`AGENTS` §3.5 那条"同一个判断抄两遍"在传输层同样成立：
 * 第二份 fetch 意味着第二份令牌闸与第二份状态码映射，而漂移不会报错）。
 */
export type AdminRequestMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * 哪些方法**不带请求体**。
 *
 * 判据是从这里推导的，不是拍的：`DELETE /api/admin/holiday-adjustments/years`
 * 的年份按契约住在**查询串**里（`HOLIDAY_ADJUSTMENT_PATHS.adminDelete` 写清了
 * 为什么不许走路径参数），而请求体里再放一份年分会凭空造出
 * "body 说 2026、query 说 2027"这种必须**额外写一条守卫**才拦得住的请求
 * —— 那条守卫的缺失是静默的。所以这一类方法在类型上就不接受载荷。
 *   （`POST /users/:id/unlock` 传的是 `{}`：它带请求头与空体，语义上没有载荷，
 *    但**形状上仍是 POST**，所以留在"带体"那一侧 —— 改它会动既有三条端点的字节。）
 */
const ADMIN_METHODS_WITHOUT_BODY: readonly AdminRequestMethod[] = ['DELETE'];

function methodCarriesBody(method: AdminRequestMethod): boolean {
  return !ADMIN_METHODS_WITHOUT_BODY.includes(method);
}

/**
 * 发一个后台 HTTP 请求并返回原始 `Response`。
 *
 * 🔴 **不抛**。`adminRequest` 与 `fetchAdminExportCsv` 共用这一道令牌闸、地址闸与状态码映射。
 */
async function sendAdminRequest(
  options: AdminClientOptions,
  path: string,
  init?: { method: AdminRequestMethod; body?: unknown },
): Promise<AdminResult<Response>> {
  // 🔴 先问**有没有会话**，再问有没有地址。两格同时为空的时候（未登录打开 `/admin`
  // 就是这个形状：官方构建的 `baseUrl` 是账号态填进来的，没登录时它必然还是空）
  // 报"没有配置服务器地址"会让人去查一个没坏的配置，而真正的前一步是登录。
  // 反过来不成立：有会话而地址为空是自托管真配错了，那时 `unconfigured` 才是对的。
  const token = await options.getToken();
  if (token === undefined || token === '') return { ok: false, reason: 'no-token' };

  if (options.baseUrl.trim() === '') return { ok: false, reason: 'unconfigured' };

  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  const withBody = init !== undefined && methodCarriesBody(init.method);
  if (withBody) headers['content-type'] = 'application/json';

  let response: Response;
  try {
    response = await fetchImpl(joinEndpointUrl(options.baseUrl, path), {
      method: init?.method ?? 'GET',
      headers,
      ...(withBody ? { body: JSON.stringify(init?.body ?? {}) } : {}),
    });
  } catch {
    return { ok: false, reason: 'network' };
  }

  if (!response.ok) {
    return {
      ok: false,
      reason: reasonFromStatus(response.status),
      status: response.status,
      serverReason: await readServerReason(response),
    };
  }

  return { ok: true, data: response };
}

/**
 * 发一个后台 JSON 请求。
 *
 * 🔴 **不抛**。断网、DNS、证书、平台策略拦截全部落成 `network`。
 */
async function adminRequest<T>(
  options: AdminClientOptions,
  path: string,
  init?: { method: AdminRequestMethod; body?: unknown },
): Promise<AdminResult<T>> {
  const res = await sendAdminRequest(options, path, init);
  if (!res.ok) return res;

  try {
    return { ok: true, data: (await res.data.json()) as T };
  } catch {
    // 2xx 但不是 JSON —— 服务端坏了，别把它说成"网络问题"。
    return { ok: false, reason: 'server', status: res.data.status };
  }
}

// ─────────────────────────────────────────────────────────────────────
// 调休 / 补班（公共事实）—— 与 `server/src/admin/admin.routes.ts` 那三条端点一一对应。
//
// 🔴 载荷与响应的**合法性规则不在这里**：它们只有一份，在
// `packages/shared-schema/src/holiday-adjustment-contract.ts` 的
// `holidayYearPutSchema`。本文件只做传输（照文件头那条纪律：这里不做判断）。
// 界面把"一行一个值"拆成数组属于**收集输入**，不是裁决 —— 真正拦下
// "2026-02-30"、"`isOffDay` 不是布尔"、"同一天出现两次"的是服务端那一次 `safeParse`。
// ─────────────────────────────────────────────────────────────────────

/** 一年：出处链接 + 逐日表 + 服务端算出的元信息。 */
export interface AdminHolidayYear {
  readonly year: number;
  /** 公告原文链接（后台渲染成可点链接 = 判据②要的"回显"）。 */
  readonly papers: string[];
  readonly days: { day: string; isOffDay: boolean }[];
  /** 库里实际行数：界面用它核对"存进去的 == 显示出来的"。 */
  readonly dayCount: number;
  readonly updatedAt: number;
  readonly updatedBy: string | null;
  readonly note: string | null;
}

export interface AdminHolidayYears {
  /** 内容版本令牌 `<max(updated_at)>.<年数>.<行数>`（契约里写明它不是校验和）。 */
  readonly version: string;
  readonly years: AdminHolidayYear[];
}

/** `PUT` 成功回的就是"存进去的那份坐标"，界面拿它做回显核对。 */
export interface AdminHolidayYearPutResult {
  readonly ok: true;
  readonly year: number;
  readonly papers: string[];
  readonly dayCount: number;
}

/** `PUT /api/admin/holiday-adjustments/years` 的载荷：**一次一个年度、整年替换**。 */
export interface AdminHolidayYearPut {
  readonly year: number;
  readonly papers: readonly string[];
  readonly note?: string | null;
  readonly days: readonly { readonly day: string; readonly isOffDay: boolean }[];
}

/** `GET /api/admin/holiday-adjustments` —— 已录入的年度，含 papers。 */
export const fetchAdminHolidayYears = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminHolidayYears>> =>
  adminRequest<AdminHolidayYears>(options, `${ADMIN_API_PREFIX}/holiday-adjustments`);

/** `PUT /api/admin/holiday-adjustments/years` —— **整年替换**某一年。 */
export const adminPutHolidayYear = (
  options: AdminClientOptions,
  payload: AdminHolidayYearPut,
): Promise<AdminResult<AdminHolidayYearPutResult>> =>
  adminRequest<AdminHolidayYearPutResult>(options, `${ADMIN_API_PREFIX}/holiday-adjustments/years`, {
    method: 'PUT',
    body: payload,
  });

/**
 * `DELETE /api/admin/holiday-adjustments/years?year=` —— **撤销那一年的录入**。
 *
 * 产品语义（`docs/plans/countdown-anniversary.md` W4b 判据④那条分支）是
 * "无覆盖 ⇒ **退回随包表**"，**不是**"那一年没有任何安排"。
 * 年份走查询串：契约 `HOLIDAY_ADJUSTMENT_PATHS.adminDelete` 写清了为什么
 * 它不许住进路径（两个来源 = 一条必须额外写的守卫）。
 */
export const adminDeleteHolidayYear = (
  options: AdminClientOptions,
  year: number,
): Promise<AdminResult<{ ok: true; year: number; deleted: number }>> =>
  adminRequest<{ ok: true; year: number; deleted: number }>(
    options,
    `${ADMIN_API_PREFIX}/holiday-adjustments/years${query({ year })}`,
    { method: 'DELETE' },
  );

/** 把分页/搜索拼成查询串。`undefined` 的项不出现（服务端有默认值）。 */
function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const asString = search.toString();
  return asString === '' ? '' : `?${asString}`;
}

// ─────────────────────────────────────────────────────────────────────
// 接口
// ─────────────────────────────────────────────────────────────────────

/**
 * 🔴 2xx 且是 JSON **不等于**"这是一份概览"。
 *
 * `adminRequest` 的成功分支是 `(await response.json()) as T` —— 一次盲转。
 * 于是服务端回 `200 {}`（路由还在、代理却改写了载荷；或自建者接了个半成品网关）时，
 * `probe()` 拿到 `ok:true` 就把 `access` 记成 `'admin'`、把 `overview` 记成 `{}`，
 * 而面板随即读 `overview.users.total` ⇒ **整页白屏**（2026-11 实测：e2e 的
 * `inbound-automation` 点开「数据与同步」后页面全空，`pageerror` 停在
 * `AdminPanel.tsx` 那一行；截图是一整张空背景）。
 *
 * 这与上面"2xx 但不是 JSON ⇒ `server`"是**同一件事的另一半**：都是"服务端给的
 * 东西不是契约里的形状"，都不该被说成"你是管理员"。所以判据放在这里、理由码复用
 * `server`（不加新码：它不是一个新的用户处境，就是服务端坏了）。
 * ⚠️ 这不违反文件头那条"这里不做权限判断"—— 权限判断是"这个账号能不能看"，
 * 这里问的是"这份载荷是不是那份载荷"。
 */
const OVERVIEW_GROUPS = ['users', 'subscriptions', 'orders', 'coupons', 'invites'] as const;

function isAdminOverview(value: unknown): value is AdminOverview {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  // 五组必须都是对象（渲染层逐组解引用），且 `users.total` 必须是数字 ——
  // 那一格是面板画的第一个数，缺了必崩，所以拿它当"形状成立"的最小见证。
  for (const group of OVERVIEW_GROUPS) {
    const part = record[group];
    if (typeof part !== 'object' || part === null) return false;
  }
  return typeof (record['users'] as Record<string, unknown>)['total'] === 'number';
}

export const fetchAdminOverview = async (
  options: AdminClientOptions,
): Promise<AdminResult<AdminOverview>> => {
  const result = await adminRequest<unknown>(options, `${ADMIN_API_PREFIX}/overview`);
  if (!result.ok) return result;
  if (!isAdminOverview(result.data)) return { ok: false, reason: 'server' };
  return { ok: true, data: result.data };
};

export const fetchAdminUsers = (
  options: AdminClientOptions,
  params: { q?: string; limit?: number; offset?: number } = {},
): Promise<AdminResult<AdminPage<AdminUserRow>>> =>
  adminRequest<AdminPage<AdminUserRow>>(
    options,
    `${ADMIN_API_PREFIX}/users${query({ q: params.q, limit: params.limit, offset: params.offset })}`,
  );

export const fetchAdminUser = (
  options: AdminClientOptions,
  id: number,
): Promise<AdminResult<AdminUserDetail>> =>
  adminRequest<AdminUserDetail>(options, `${ADMIN_API_PREFIX}/users/${String(id)}`);

export const adminUnlockUser = (
  options: AdminClientOptions,
  id: number,
): Promise<AdminResult<{ ok: true; user: { id: number; email: string } }>> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/users/${String(id)}/unlock`, {
    method: 'POST',
    body: {},
  });

export const adminSetUserQuota = (
  options: AdminClientOptions,
  id: number,
  quotaBytes: number,
): Promise<AdminResult<{ ok: true }>> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/users/${String(id)}/quota`, {
    method: 'POST',
    body: { quotaBytes },
  });

export const adminForceUserLogout = (
  options: AdminClientOptions,
  id: number,
): Promise<AdminResult<{ ok: true }>> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/users/${String(id)}/logout`, {
    method: 'POST',
    body: {},
  });

export const fetchAdminMeta = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminMeta>> =>
  adminRequest<AdminMeta>(options, `${ADMIN_API_PREFIX}/meta`);

export const suggestAdminUsers = (
  options: AdminClientOptions,
  params: { q?: string; limit?: number } = {},
): Promise<AdminResult<{ readonly items: readonly AdminUserSuggestion[] }>> =>
  adminRequest<{ readonly items: readonly AdminUserSuggestion[] }>(
    options,
    `${ADMIN_API_PREFIX}/users/suggest${query({ q: params.q, limit: params.limit })}`,
  );

export const fetchAdminSubscriptions = (
  options: AdminClientOptions,
  params: { limit?: number; offset?: number; q?: string; status?: string; provider?: string } = {},
): Promise<AdminResult<AdminPage<AdminSubscriptionRow>>> =>
  adminRequest<AdminPage<AdminSubscriptionRow>>(
    options,
    `${ADMIN_API_PREFIX}/subscriptions${query({
      limit: params.limit,
      offset: params.offset,
      q: params.q,
      status: params.status,
      provider: params.provider,
    })}`,
  );

export const fetchAdminOrders = (
  options: AdminClientOptions,
  params: { limit?: number; offset?: number; q?: string; status?: string } = {},
): Promise<AdminResult<AdminPage<AdminOrderRow>>> =>
  adminRequest<AdminPage<AdminOrderRow>>(
    options,
    `${ADMIN_API_PREFIX}/orders${query({
      limit: params.limit,
      offset: params.offset,
      q: params.q,
      status: params.status,
    })}`,
  );

export const fetchAdminCoupons = (
  options: AdminClientOptions,
  params: { limit?: number; offset?: number } = {},
): Promise<AdminResult<AdminPage<AdminCouponRow>>> =>
  adminRequest<AdminPage<AdminCouponRow>>(
    options,
    `${ADMIN_API_PREFIX}/coupons${query({ limit: params.limit, offset: params.offset })}`,
  );

export const fetchAdminInvites = (
  options: AdminClientOptions,
  params: { limit?: number; offset?: number } = {},
): Promise<AdminResult<AdminInvites>> =>
  adminRequest<AdminInvites>(
    options,
    `${ADMIN_API_PREFIX}/invites${query({ limit: params.limit, offset: params.offset })}`,
  );

// ─────────────────────────────────────────────────────────────────────
// 营收看板（只读聚合）。
//
// 🔴 与那三条支持动作同一立场：**这里一个数都不算**。逐日分桶、日界按谁裁、
// 净收入怎么折、混币能不能加 —— 全部住在
// `server/src/admin/admin.routes.ts` 的 `/revenue`。本文件只把响应搬过来。
// 在这里"顺手"把两个币种相加，界面就会显示一个服务端从没说过、也不成立的总数。
// ─────────────────────────────────────────────────────────────────────

/** 窗口里的一天 × 一个币种。零与缺席是两件事：服务端把每一天都发出来。 */
export interface AdminRevenuePoint {
  readonly dayMs: number;
  readonly paidMinor: number;
  readonly refundedMinor: number;
  readonly paidOrders: number;
  readonly refundedOrders: number;
}

/**
 * 一个币种一条序列。`total*` 是服务端算好的窗口合计。
 *
 * 🔴 连"净收入"都是服务端给的。哪些退款算进这一格是一个业务判定
 * （只有 `refunded_at` 非空的算），界面自己减一次就是第二套标准。
 */
export interface AdminRevenueSeries {
  readonly currency: string;
  readonly totalPaidMinor: number;
  readonly totalRefundedMinor: number;
  readonly totalNetMinor: number;
  readonly totalPaidOrders: number;
  readonly totalRefundedOrders: number;
  readonly points: readonly AdminRevenuePoint[];
}

export interface AdminRevenue {
  readonly window: {
    readonly days: number;
    readonly offsetMinutes: number;
    readonly fromMs: number;
    readonly toMs: number;
  };
  readonly series: readonly AdminRevenueSeries[];
}

export const fetchAdminRevenue = (
  options: AdminClientOptions,
  params: { days?: number; offsetMinutes?: number } = {},
): Promise<AdminResult<AdminRevenue>> =>
  adminRequest<AdminRevenue>(
    options,
    `${ADMIN_API_PREFIX}/revenue${query({ days: params.days, offsetMinutes: params.offsetMinutes })}`,
  );

// ─────────────────────────────────────────────────────────────────────
// 退款（申请 / 批准 / 驳回）—— 与 `server/src/admin/admin.routes.ts` 那四条端点一一对应。
//
// 决策依据在 [`docs/adr/0053-refunds-only-for-countable-segments.md`]
// （../../../docs/adr/0053-refunds-only-for-countable-segments.md）。本文件只做传输：
//
// 🔴 **能退不该退、退多少，一个都不在这里判。** 三条 CHECK、7×24 窗口、
// "金额只能等于结算冻下的实付"、"同一单不许有第二条开着的退款"全部住在服务端
// （`server/src/billing/refund-policy.ts` + `refund-store.ts`）。界面这一侧多判一次
// 就是两套标准，而漂移表现为"界面放行了、服务端 409"或反过来。
//
// 🔴 **这里也不枚举 `status`**。词表在 `REFUND_STATUSES`（服务端）。抄一份进客户端
// 就有了第二份词表；订单与订阅那两列同样是原样显示服务端码，退款这一列跟着做。
// ─────────────────────────────────────────────────────────────────────

/**
 * 列表行：与服务端 `listRefunds` 的投影**逐键对齐**（判据钉在
 * `apps/web/tests/admin-panel.spec.tsx` 的「列表投影键集合」那一条）。
 *
 * ⚠️ 投影里**没有** `note`、`reason`、`refundedAt`、`providerRefundId` ——
 * 库里都有，但 `listRefunds` 没选。所以这一片界面**说不出**"谁写的理由"和
 * "通道那头的单号"，只能列出这 9 个键。要显示就得先扩服务端投影（独立的一步）。
 */
export interface AdminRefundRow {
  readonly id: number;
  readonly orderId: number;
  readonly userId: number;
  readonly provider: string;
  readonly outRefundNo: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly periodDays: number;
  readonly status: string;
}

/** `GET /api/admin/refunds` 的响应（**不分页**：只有 `limit`，没有 `offset`）。 */
export interface AdminRefundList {
  readonly refunds: AdminRefundRow[];
}

/** `POST /api/admin/refunds` 成功（201）回的就是这三件事。被拒走 409，不落在这里。 */
export interface AdminRefundRequestResult {
  readonly ok: true;
  readonly outcome: 'requested';
  readonly refundId: number;
  readonly outRefundNo: string;
  readonly amountMinor: number;
}

/**
 * `POST /refunds/:id/approve` 的 2xx 响应体。
 *
 * 🔴 四个臂都可能是 **200**：批准这个**决定**已经成立，通道那一步是**下一步**的事实，
 * 所以通道失败不报 5xx（服务端注释写明了理由）。界面因此**不许**把这一条读成
 * "退款已经完成" —— 完成只由签名有效的回调认领。
 */
export type AdminRefundApproveBody =
  | { readonly ok: true; readonly outcome: 'submitted'; readonly status: string; readonly providerRefundId: string | null }
  | { readonly ok: true; readonly outcome: 'channel-failed'; readonly reason: string }
  | { readonly ok: true; readonly outcome: 'not-submittable'; readonly status: string }
  | { readonly ok: true; readonly outcome: 'not-found' };

/** `POST /refunds/:id/reject` 的 2xx 响应体（拒绝**不碰钱也不碰权益**）。 */
export interface AdminRefundRejectBody {
  readonly ok: true;
  readonly outcome: 'decided';
  readonly status: string;
}

/** `GET /api/admin/refunds` —— 最新的若干条退款行。 */
export const fetchAdminRefunds = (
  options: AdminClientOptions,
  params: { userId?: number; limit?: number } = {},
): Promise<AdminResult<AdminRefundList>> =>
  adminRequest<AdminRefundList>(
    options,
    `${ADMIN_API_PREFIX}/refunds${query({ userId: params.userId, limit: params.limit })}`,
  );

/**
 * `POST /api/admin/refunds` —— 为某一条**已付订单**开一张退款申请。
 *
 * ⚠️ `note` 在服务端是可选的，但 `operatorApproved: true` 时**必须**非空
 * （一次没有理由的例外批准，事后与"运营手滑"无法区分）。界面把这一条交给服务端，
 * 不在这里预先禁用按钮。
 */
export const adminCreateRefundRequest = (
  options: AdminClientOptions,
  input: { readonly orderId: number; readonly note?: string; readonly operatorApproved?: boolean },
): Promise<AdminResult<AdminRefundRequestResult>> =>
  adminRequest<AdminRefundRequestResult>(options, `${ADMIN_API_PREFIX}/refunds`, {
    method: 'POST',
    body: input,
  });

/** `POST /api/admin/refunds/:id/approve` —— 批准并**这一步就把退款发给通道**。 */
export const adminApproveRefund = (
  options: AdminClientOptions,
  id: number,
  note: string,
): Promise<AdminResult<AdminRefundApproveBody>> =>
  adminRequest<AdminRefundApproveBody>(options, `${ADMIN_API_PREFIX}/refunds/${String(id)}/approve`, {
    method: 'POST',
    body: { note },
  });

/** `POST /api/admin/refunds/:id/reject` —— 驳回。钱与权益都不动。 */
export const adminRejectRefund = (
  options: AdminClientOptions,
  id: number,
  note: string,
): Promise<AdminResult<AdminRefundRejectBody>> =>
  adminRequest<AdminRefundRejectBody>(options, `${ADMIN_API_PREFIX}/refunds/${String(id)}/reject`, {
    method: 'POST',
    body: { note },
  });

// ─────────────────────────────────────────────────────────────────────
// 运营公告（ADR-0075）—— 与 `server/src/admin/admin.routes.ts` 那三条一一对应。
//
// 🔴 **这里不判"该不该发"，也不判"现在挂着没有"。**
// 有效期、`level` 词表、长度上限全部住在服务端
// （`server/src/announcements/announcement-store.ts` 是唯一裁决者）。
// 尤其**不许**在这一侧比 `publishedAt` / `expiresAt` 的 timestamp：
// 两处的差会表现为"运营以为已经下架了，用户还看得见"。
//
// ⚠️ 时刻是**浏览器算好的 epoch 毫秒**（`datetime-local` 那个控件给的是运营者
// 墙上时钟，而这台服务器在 UTC）。换算属于设备本地事实，所以它住在客户端。
// ─────────────────────────────────────────────────────────────────────

/** 一条公告行。`level` 是**语义**档位，不是颜色名。 */
export interface AdminAnnouncementRow {
  readonly id: number;
  readonly title: string;
  readonly body: string;
  readonly level: 'info' | 'warning';
  readonly publishedAt: number;
  /** `null` = 不过期。 */
  readonly expiresAt: number | null;
  /** 谁发的。**只有后台这一侧看得到**，用户侧那条读面故意不给。 */
  readonly createdBy: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  /**
   * 🔴 **服务端算的**状态（`announcementStateAt`）。
   * 界面不许拿 `Date.now()` 自己比 `publishedAt` / `expiresAt` ——
   * 那会造出第二个裁决者，症状是"运营以为已经下架了，用户还看得见"。
   */
  readonly state: 'pending' | 'active' | 'expired';
}

export interface AdminAnnouncementList {
  /** 服务端算 `state` 用的那一刻，随响应一起给（界面不自己取时钟）。 */
  readonly now: number;
  readonly announcements: AdminAnnouncementRow[];
}

export interface AdminAnnouncementPublishInput {
  readonly title: string;
  readonly body: string;
  readonly level: 'info' | 'warning';
  readonly publishedAtMs: number;
  readonly expiresAtMs?: number;
}

/** `GET /api/admin/announcements` —— 全量（含未生效与已过期，后台要看的就是现状）。 */
export const fetchAdminAnnouncements = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminAnnouncementList>> =>
  adminRequest<AdminAnnouncementList>(options, `${ADMIN_API_PREFIX}/announcements`);

/** `POST /api/admin/announcements` —— 发一条。 */
export const adminPublishAnnouncement = (
  options: AdminClientOptions,
  input: AdminAnnouncementPublishInput,
): Promise<AdminResult<{ ok: true; announcement: AdminAnnouncementRow }>> =>
  adminRequest<{ ok: true; announcement: AdminAnnouncementRow }>(
    options,
    `${ADMIN_API_PREFIX}/announcements`,
    { method: 'POST', body: input },
  );

/** `DELETE /api/admin/announcements/:id` —— 下架。404 = 它已经不在了（界面要这么说）。 */
export const adminWithdrawAnnouncement = (
  options: AdminClientOptions,
  id: number,
): Promise<AdminResult<{ ok: true; withdrawn: true }>> =>
  adminRequest<{ ok: true; withdrawn: true }>(
    options,
    `${ADMIN_API_PREFIX}/announcements/${String(id)}`,
    { method: 'DELETE', body: {} },
  );

// ─────────────────────────────────────────────────────────────────────
// 订阅发放（ADR-0076）—— 与 `server/src/admin/admin.routes.ts` 那五条一一对应。
//
// 🔴 **这一层不知道"能发几天""这一档给什么能力"。**
// 天数上下界、SKU → 能力的派生、"交付不了就不许发"全部住在
// `server/src/admin/subscription-grant-store.ts`；界面把数字填进那一格只是**收集输入**。
// 所以这里的入参**没有 `grants`**，而那也不是靠纪律：服务端那一侧是 `strictObject`，
// 多一个键就 400（判据在 `server/tests/admin-subscription-grant.spec.ts`）。
//
// ⚠️ 发放与钱无关：这三条不建 `checkout_orders` 行，因此**不会**出现在营收看板里。
// 界面不许把发放读数当成营收的一部分去解释（ADR-0076 §4.2）。
// ─────────────────────────────────────────────────────────────────────────

/** 档位下拉的一项。**没有价格、没有那句"为什么发不了"** —— 见 store 里那段 ADR-0074 的理由。 */
export interface AdminGrantSku {
  readonly priceId: string;
  readonly grants: readonly string[];
  readonly sellable: boolean;
}

export interface AdminGrantSkuList {
  readonly skus: AdminGrantSku[];
  /** 服务端那一侧的上界，随响应给：界面拿它做输入提示，**不**自己抄一个数。 */
  readonly grantDaysMax: number;
}

/** 发放行的当前状态（动作成功后回给界面的那一格）。 */
export interface AdminGrantSubscription {
  readonly subscriptionId: number;
  readonly userId: number;
  readonly priceId: string | null;
  readonly grants: readonly string[];
  readonly status: string;
  readonly currentPeriodEnd: number;
}

/** 一笔发放记录（动作史）。 */
export interface AdminGrantRow {
  readonly id: number;
  readonly userId: number;
  readonly actorUserId: number;
  readonly action: 'grant' | 'upgrade' | 'revoke';
  readonly sku: string | null;
  readonly days: number | null;
  readonly grants: readonly string[];
  readonly beforePeriodEnd: number | null;
  readonly afterPeriodEnd: number | null;
  readonly reason: string;
  readonly createdAt: number;
}

export interface AdminGrantList {
  readonly items: AdminGrantRow[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

/** 三个动作的返回信封。 */
export interface AdminGrantOutcome {
  readonly ok: true;
  readonly subscription: AdminGrantSubscription;
  readonly audit: AdminGrantRow;
}

export interface AdminGrantInput {
  readonly userId: number;
  readonly sku: string;
  readonly days: number;
  readonly reason: string;
}

export interface AdminUpgradeInput {
  readonly userId: number;
  readonly sku: string;
  readonly reason: string;
}

export interface AdminRevokeInput {
  readonly userId: number;
  readonly reason: string;
}

/** `GET /api/admin/skus` —— 档位投影。 */
export const fetchAdminGrantSkus = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminGrantSkuList>> =>
  adminRequest<AdminGrantSkuList>(options, `${ADMIN_API_PREFIX}/skus`);

/** `GET /api/admin/subscriptions/grants` —— 发放记录（可按账号过滤）。 */
export const fetchAdminSubscriptionGrants = (
  options: AdminClientOptions,
  query?: { readonly userId?: number; readonly limit?: number; readonly offset?: number },
): Promise<AdminResult<AdminGrantList>> => {
  const search = new URLSearchParams();
  if (query?.userId !== undefined) search.set('userId', String(query.userId));
  if (query?.limit !== undefined) search.set('limit', String(query.limit));
  if (query?.offset !== undefined) search.set('offset', String(query.offset));
  const qs = search.toString();
  return adminRequest<AdminGrantList>(
    options,
    `${ADMIN_API_PREFIX}/subscriptions/grants${qs === '' ? '' : `?${qs}`}`,
  );
};

/** `POST /api/admin/subscriptions/grant` —— 赠送订阅（延长 N 天 + 设档位）。 */
export const adminGrantSubscription = (
  options: AdminClientOptions,
  input: AdminGrantInput,
): Promise<AdminResult<AdminGrantOutcome>> =>
  adminRequest<AdminGrantOutcome>(options, `${ADMIN_API_PREFIX}/subscriptions/grant`, {
    method: 'POST',
    body: input,
  });

/** `POST /api/admin/subscriptions/upgrade` —— 免费升级（只换档位，一天都不加）。 */
export const adminUpgradeSubscription = (
  options: AdminClientOptions,
  input: AdminUpgradeInput,
): Promise<AdminResult<AdminGrantOutcome>> =>
  adminRequest<AdminGrantOutcome>(options, `${ADMIN_API_PREFIX}/subscriptions/upgrade`, {
    method: 'POST',
    body: input,
  });

export interface AdminExtendInput {
  readonly days: number;
  readonly reason: string;
}

export interface AdminExtendOutcome {
  readonly ok: true;
  readonly subscription: {
    readonly id: number;
    readonly userId: number;
    readonly priceId: string | null;
    readonly provider: string | null;
    readonly status: string;
    readonly currentPeriodEnd: number;
  };
  readonly beforeEnd: number;
  readonly afterEnd: number;
}

/** `POST /api/admin/subscriptions/revoke` —— 收回发放（只作用在发放行上）。 */
export const adminRevokeSubscriptionGrant = (
  options: AdminClientOptions,
  input: AdminRevokeInput,
): Promise<AdminResult<AdminGrantOutcome>> =>
  adminRequest<AdminGrantOutcome>(options, `${ADMIN_API_PREFIX}/subscriptions/revoke`, {
    method: 'POST',
    body: input,
  });

/** `POST /api/admin/subscriptions/:id/extend` —— 延期单条发放订阅（仅允许 admin-grant 行）。 */
export const extendAdminSubscription = (
  options: AdminClientOptions,
  subscriptionId: number,
  input: AdminExtendInput,
): Promise<AdminResult<AdminExtendOutcome>> =>
  adminRequest<AdminExtendOutcome>(
    options,
    `${ADMIN_API_PREFIX}/subscriptions/${String(subscriptionId)}/extend`,
    {
      method: 'POST',
      body: input,
    },
  );


// ─────────────────────────────────────────────────────────────────────
// AI 网关（管理后台）—— 与 `server/src/admin/ai-gateway.routes.ts` 三条端点一一对应。
//   传输层照旧**不做判断**：校验/脱敏/选择都在服务端 `ai-gateway.ts`。
// ─────────────────────────────────────────────────────────────────────

/** 一条上游（**脱敏视图**：服务端不回显 apiKey，只说配没配）。 */
export interface AdminAiUpstream {
  readonly id: string;
  readonly label: string;
  readonly baseUrl: string;
  readonly modelId: string;
  readonly enabled: boolean;
  readonly weight: number;
  readonly priority: number;
  readonly hasApiKey: boolean;
  /** 运行态健康（服务端进程内）：成败计数与连续失败。可选（旧服务端无此字段）。 */
  readonly health?: {
    readonly consecutiveFails: number;
    readonly lastOkAt: number | null;
    readonly lastFailAt: number | null;
    readonly totalOk: number;
    readonly totalFail: number;
  };
}

export interface AdminAiGatewayView {
  readonly ok: true;
  readonly source: 'file' | 'env';
  readonly upstreams: readonly AdminAiUpstream[];
  readonly skipped: readonly { readonly index: number; readonly reason: string }[];
}

/** PUT 的入参：可带 apiKey（写入时）；省略 apiKey = 保留原值由服务端合并（当前服务端整份替换）。 */
export interface AdminAiUpstreamInput {
  readonly id: string;
  readonly label?: string;
  readonly baseUrl: string;
  readonly modelId: string;
  readonly apiKey?: string;
  readonly enabled?: boolean;
  readonly weight?: number;
  readonly priority?: number;
}

export interface AdminAiGatewayPutResult {
  readonly ok: true;
  readonly upstreams: readonly AdminAiUpstream[];
}

export interface AdminAiUpstreamTestResult {
  readonly ok: boolean;
  readonly status?: number;
  readonly message?: string;
}

/** `GET /api/admin/ai-gateway`。 */
export const fetchAdminAiGateway = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminAiGatewayView>> =>
  adminRequest<AdminAiGatewayView>(options, `${ADMIN_API_PREFIX}/ai-gateway`);

/** `PUT /api/admin/ai-gateway` —— 整份替换上游列表。 */
export const adminPutAiGateway = (
  options: AdminClientOptions,
  upstreams: readonly AdminAiUpstreamInput[],
): Promise<AdminResult<AdminAiGatewayPutResult>> =>
  adminRequest<AdminAiGatewayPutResult>(options, `${ADMIN_API_PREFIX}/ai-gateway`, {
    method: 'PUT',
    body: { upstreams },
  });

/** `POST /api/admin/ai-gateway/test` —— 试连一条上游（https /models）。 */
export const adminTestAiUpstream = (
  options: AdminClientOptions,
  id: string,
): Promise<AdminResult<AdminAiUpstreamTestResult>> =>
  adminRequest<AdminAiUpstreamTestResult>(options, `${ADMIN_API_PREFIX}/ai-gateway/test`, {
    method: 'POST',
    body: { id },
  });

// ── A 档只读端点：黑名单 / 到期预警 ──
export interface AdminBlocklistItem {
  readonly id: number;
  readonly user: string;
  readonly reason: string;
  readonly at: string;
}
export interface AdminBlocklist {
  readonly items: readonly AdminBlocklistItem[];
  readonly total: number;
}
export const fetchAdminBlocklist = (options: AdminClientOptions): Promise<AdminResult<AdminBlocklist>> =>
  adminRequest<AdminBlocklist>(options, `${ADMIN_API_PREFIX}/blocklist`);

export interface AdminExpiringItem {
  readonly id: number;
  readonly user: string;
  readonly plan: string;
  readonly expiresAt: string;
  readonly daysLeft: number;
}
export interface AdminExpiring {
  readonly items: readonly AdminExpiringItem[];
  readonly total: number;
}
export const fetchAdminExpiring = (options: AdminClientOptions): Promise<AdminResult<AdminExpiring>> =>
  adminRequest<AdminExpiring>(options, `${ADMIN_API_PREFIX}/subscriptions/expiring`);

// ── A 档只读端点：审计日志（operation 元数据投影）──
export interface AdminAuditLogItem {
  readonly id: string;
  readonly at: string;
  readonly actor: string;
  readonly action: string;
  readonly target: string;
}
export interface AdminAuditLogs {
  readonly items: readonly AdminAuditLogItem[];
  readonly total: number;
}
export const fetchAdminAuditLogs = (options: AdminClientOptions): Promise<AdminResult<AdminAuditLogs>> =>
  adminRequest<AdminAuditLogs>(options, `${ADMIN_API_PREFIX}/audit-logs`);

// ── B 档：帮助反馈 ──
export interface AdminFeedbackItem {
  readonly id: number;
  readonly title: string;
  readonly user: string;
  readonly kind: string;
  readonly status: string;
  readonly at: string;
  readonly detail?: string | null;
  readonly platform?: string | null;
  readonly appVersion?: string | null;
  readonly replyNote?: string | null;
  readonly updatedAt?: string | number | null;
}
export interface AdminFeedback {
  readonly items: readonly AdminFeedbackItem[];
  readonly total: number;
}
export const fetchAdminFeedback = (options: AdminClientOptions): Promise<AdminResult<AdminFeedback>> =>
  adminRequest<AdminFeedback>(options, `${ADMIN_API_PREFIX}/feedback`);

// ── B 档：限流记录 ──
export interface AdminRateLimitItem {
  readonly id: number;
  readonly endpoint: string;
  readonly limit: string;
  readonly hits: number;
  readonly at: string;
  readonly atMs?: number;
}
export interface AdminRateLimitHits {
  readonly items: readonly AdminRateLimitItem[];
  readonly total: number;
}
export const fetchAdminRateLimitHits = (options: AdminClientOptions): Promise<AdminResult<AdminRateLimitHits>> =>
  adminRequest<AdminRateLimitHits>(options, `${ADMIN_API_PREFIX}/rate-limit-hits`);

// ── B 档：营销活动 / 内容审核 ──
export interface AdminCampaignItem {
  readonly id: number;
  readonly name: string;
  readonly type: string;
  readonly status: string;
  readonly discount: string;
}
export interface AdminCampaigns {
  readonly items: readonly AdminCampaignItem[];
  readonly total: number;
}
export const fetchAdminCampaigns = (options: AdminClientOptions): Promise<AdminResult<AdminCampaigns>> =>
  adminRequest<AdminCampaigns>(options, `${ADMIN_API_PREFIX}/campaigns`);

export interface AdminModerationItem {
  readonly id: number;
  readonly item: string;
  readonly author: string;
  readonly kind: string;
  readonly status: string;
  readonly at: string;
}
export interface AdminModeration {
  readonly items: readonly AdminModerationItem[];
  readonly total: number;
}
export const fetchAdminModeration = (options: AdminClientOptions): Promise<AdminResult<AdminModeration>> =>
  adminRequest<AdminModeration>(options, `${ADMIN_API_PREFIX}/moderation`);

// ── B 档：导出 / 自动折扣 ──
export interface AdminExportItem {
  readonly id: number;
  readonly kind: string;
  readonly scope: string;
  readonly status: string;
  readonly at: string;
}
export interface AdminExportTasks {
  readonly items: readonly AdminExportItem[];
  readonly total: number;
}
export const fetchAdminExportTasks = (options: AdminClientOptions): Promise<AdminResult<AdminExportTasks>> =>
  adminRequest<AdminExportTasks>(options, `${ADMIN_API_PREFIX}/export-tasks`);

export interface AdminAutoDiscountItem {
  readonly id: number;
  readonly name: string;
  readonly condition: string;
  readonly off: string;
  readonly active: boolean;
}
export interface AdminAutoDiscounts {
  readonly items: readonly AdminAutoDiscountItem[];
  readonly total: number;
}
export const fetchAdminAutoDiscounts = (options: AdminClientOptions): Promise<AdminResult<AdminAutoDiscounts>> =>
  adminRequest<AdminAutoDiscounts>(options, `${ADMIN_API_PREFIX}/auto-discounts`);

// ── B 档：推送 / A-B 实验 ──
export interface AdminPushItem {
  readonly id: number;
  readonly title: string;
  readonly target: string;
  readonly status: string;
  readonly at: string;
}
export interface AdminPushTasks {
  readonly items: readonly AdminPushItem[];
  readonly total: number;
}
export const fetchAdminPushTasks = (options: AdminClientOptions): Promise<AdminResult<AdminPushTasks>> =>
  adminRequest<AdminPushTasks>(options, `${ADMIN_API_PREFIX}/push-tasks`);

export interface AdminExperimentItem {
  readonly id: number;
  readonly name: string;
  readonly hypothesis: string;
  readonly status: string;
  readonly lift: string;
}
export interface AdminExperiments {
  readonly items: readonly AdminExperimentItem[];
  readonly total: number;
}
export const fetchAdminExperiments = (options: AdminClientOptions): Promise<AdminResult<AdminExperiments>> =>
  adminRequest<AdminExperiments>(options, `${ADMIN_API_PREFIX}/experiments`);

// ── B 档：数据分析留存 ──
export interface AdminRetentionItem {
  readonly id: number;
  readonly cohort: string;
  readonly d1: number | null;
  readonly d7: number | null;
  readonly d30: number | null;
  readonly createdAt?: number;
}
export interface AdminRetention {
  readonly items: readonly AdminRetentionItem[];
  readonly total: number;
}
export const fetchAdminRetention = (options: AdminClientOptions): Promise<AdminResult<AdminRetention>> =>
  adminRequest<AdminRetention>(options, `${ADMIN_API_PREFIX}/retention`);

// ─────────────────────────────────────────────────────────────────────
// 运维与运营控制台（`server/src/admin/ops.routes.ts`）
// ─────────────────────────────────────────────────────────────────────

// ── 1. 异常与死点/狂点热点（GET /api/admin/anomalies）──
export interface AdminAnomalyHotspot {
  readonly route: string;
  readonly selector: string;
  readonly kind: string;
  readonly count: number;
  readonly blockingSelector: string | null;
  readonly lastSeenAt: number;
}

export interface AdminClientAnomalyItem {
  readonly id: number;
  readonly userId: number | null;
  readonly kind: string;
  readonly platform: string;
  readonly appVersion: string | null;
  readonly route: string | null;
  readonly selector: string | null;
  readonly blockingSelector: string | null;
  readonly message: string;
  readonly errorCode: string | null;
  readonly metaJson: unknown;
  readonly occurredAt: number;
  readonly receivedAt: number;
}

export interface AdminServerAnomalyItem {
  readonly id: number;
  readonly kind: string;
  readonly route: string;
  readonly statusCode: number;
  readonly errorCode: string | null;
  readonly message: string;
  readonly userId: number | null;
  readonly occurredAt: number;
}

export interface AdminPaymentEventItem {
  readonly id: number;
  readonly provider: string;
  readonly providerEventId: string;
  readonly eventType: string | null;
  readonly subscriptionId: number | null;
  readonly occurredAt: number | null;
  readonly receivedAt: number;
  readonly processedAt: number | null;
}

export interface AdminAnomalySummary {
  readonly clientTotal: number;
  readonly deadClicks: number;
  readonly rageClicks: number;
  readonly jsErrors: number;
  readonly hotspotCount: number;
  readonly serverTotal: number;
  readonly rateLimitTotal: number;
  readonly paymentEventTotal: number;
}

export interface AdminSyncQualityStats {
  readonly p50: number | null;
  readonly p95: number | null;
  readonly p99: number | null;
  readonly arrived: number;
  readonly missing: number;
  readonly pending: number;
  readonly unknown: number;
  readonly within: number;
  readonly sessions: number;
  readonly retrySessions: number;
  readonly pulses: number;
  readonly online: number;
  readonly retries: number;
  readonly reconnected: number;
  readonly recovered: number;
  readonly withoutHint: number;
}

export interface AdminAnomaliesView {
  readonly syncQuality?: {
    readonly truncated: boolean;
    readonly total: AdminSyncQualityStats;
    readonly groups: readonly (AdminSyncQualityStats & {
      platform: string; appVersion: string | null; mode: 'readable' | 'vault' | 'password';
    })[];
  };
  readonly hotspots: readonly AdminAnomalyHotspot[];
  readonly clientEvents: readonly AdminClientAnomalyItem[];
  readonly serverEvents: readonly AdminServerAnomalyItem[];
  readonly rateLimitHits: readonly AdminRateLimitItem[];
  readonly paymentEvents: readonly AdminPaymentEventItem[];
  readonly summary: AdminAnomalySummary;
}

/** `GET /api/admin/anomalies` —— 死点/狂点热点、前后端异常、限流与支付回调事件。 */
export const fetchAdminAnomalies = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminAnomaliesView>> =>
  adminRequest<AdminAnomaliesView>(options, `${ADMIN_API_PREFIX}/anomalies`);

// ── 2. 转化漏斗、热门遥测事件与留存重算 ──
export interface AdminTelemetryFunnel {
  readonly registered: number;
  readonly activated: number;
  readonly paid: number;
  readonly renewed: number;
}

export interface AdminTopEventItem {
  readonly lastReceivedAt?: number;
  readonly eventName: string;
  readonly count: number;
}

export interface AdminTelemetryFunnelView {
  readonly funnel: AdminTelemetryFunnel;
  readonly topEvents: readonly AdminTopEventItem[];
  readonly cohorts: readonly AdminRetentionItem[];
}

export interface AdminRetentionRecomputeOutcome {
  readonly ok: true;
  readonly recomputed: number;
  readonly items: readonly AdminRetentionItem[];
  readonly total: number;
}

/** `GET /api/admin/telemetry/funnel` —— 转化漏斗与高频遥测事件。 */
export const fetchAdminTelemetryFunnel = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminTelemetryFunnelView>> =>
  adminRequest<AdminTelemetryFunnelView>(options, `${ADMIN_API_PREFIX}/telemetry/funnel`);

/** `POST /api/admin/retention/recompute` —— 实时重算最近队列留存。 */
export const adminRecomputeRetention = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminRetentionRecomputeOutcome>> =>
  adminRequest<AdminRetentionRecomputeOutcome>(options, `${ADMIN_API_PREFIX}/retention/recompute`, {
    method: 'POST',
    body: {},
  });

// ── 3. 管理后台操作审计（GET /api/admin/admin-actions）──
export interface AdminAuditActionItem {
  readonly id: number;
  readonly actorUserId: number;
  readonly targetUserId: number | null;
  readonly action: string;
  readonly resource: string;
  readonly resourceId: string | null;
  readonly reason: string | null;
  readonly diffJson: unknown;
  readonly createdAt: number;
}

export interface AdminAuditActionsView {
  readonly items: readonly AdminAuditActionItem[];
  readonly total: number;
}

/** `GET /api/admin/admin-actions` —— 管理员写操作持久化审计流水。 */
export const fetchAdminAuditActions = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminAuditActionsView>> =>
  adminRequest<AdminAuditActionsView>(options, `${ADMIN_API_PREFIX}/admin-actions`);

// ── 4. 渠道收入汇总（GET /api/admin/channel-revenue）──
export interface AdminChannelRevenueItem {
  readonly id: string;
  readonly provider: string;
  readonly region: string;
  readonly currency: string;
  readonly orders: number;
  readonly revenueMinor: number;
}

export interface AdminChannelRevenueView {
  readonly items: readonly AdminChannelRevenueItem[];
  readonly total: number;
}

/** `GET /api/admin/channel-revenue` —— 按支付商 / 地区 / 币种聚合的已付订单营收。 */
export const fetchAdminChannelRevenue = (
  options: AdminClientOptions,
): Promise<AdminResult<AdminChannelRevenueView>> =>
  adminRequest<AdminChannelRevenueView>(options, `${ADMIN_API_PREFIX}/channel-revenue`);

// ── 5. 反馈处置（PATCH /api/admin/feedback/:id）──
export interface AdminFeedbackTriageItem {
  readonly id: number;
  readonly userId: number | null;
  readonly title: string;
  readonly detail: string | null;
  readonly kind: string;
  readonly status: string;
  readonly appVersion: string | null;
  readonly platform: string | null;
  readonly replyNote: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** `PATCH /api/admin/feedback/:id` —— 更新反馈处理状态与回复备注。 */
export const adminUpdateFeedback = (
  options: AdminClientOptions,
  id: number,
  input: { readonly status: 'open' | 'progress' | 'closed'; readonly replyNote?: string },
): Promise<AdminResult<{ readonly ok: true; readonly item: AdminFeedbackTriageItem }>> =>
  adminRequest<{ readonly ok: true; readonly item: AdminFeedbackTriageItem }>(
    options,
    `${ADMIN_API_PREFIX}/feedback/${String(id)}`,
    { method: 'PATCH', body: input },
  );

// ── 6. 营销活动（POST /api/admin/campaigns, PATCH /api/admin/campaigns/:id）──
/** `POST /api/admin/campaigns` —— 新建营销活动。 */
export const adminCreateCampaign = (
  options: AdminClientOptions,
  input: {
    readonly name: string;
    readonly type?: string;
    readonly status?: 'draft' | 'active' | 'ended';
    readonly discount?: string;
    readonly startAt?: number;
    readonly endAt?: number;
  },
): Promise<
  AdminResult<{
    readonly ok: true;
    readonly item: AdminCampaignItem & {
      readonly startAt: number | null;
      readonly endAt: number | null;
      readonly createdAt: number;
    };
  }>
> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/campaigns`, {
    method: 'POST',
    body: input,
  });

/** `PATCH /api/admin/campaigns/:id` —— 切换活动状态。 */
export const adminUpdateCampaign = (
  options: AdminClientOptions,
  id: number,
  input: { readonly status: 'draft' | 'active' | 'ended' },
): Promise<
  AdminResult<{
    readonly ok: true;
    readonly item: AdminCampaignItem & {
      readonly startAt: number | null;
      readonly endAt: number | null;
      readonly createdAt: number;
    };
  }>
> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/campaigns/${String(id)}`, {
    method: 'PATCH',
    body: input,
  });

// ── 7. 自动折扣（POST /api/admin/auto-discounts, PATCH /api/admin/auto-discounts/:id）──
/** `POST /api/admin/auto-discounts` —— 新建自动折扣规则。 */
export const adminCreateAutoDiscount = (
  options: AdminClientOptions,
  input: {
    readonly name: string;
    readonly condition: string;
    readonly off: string;
    readonly active?: boolean;
  },
): Promise<
  AdminResult<{
    readonly ok: true;
    readonly item: AdminAutoDiscountItem & { readonly createdAt: number };
  }>
> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/auto-discounts`, {
    method: 'POST',
    body: input,
  });

/** `PATCH /api/admin/auto-discounts/:id` —— 启停自动折扣规则。 */
export const adminUpdateAutoDiscount = (
  options: AdminClientOptions,
  id: number,
  input: { readonly active: boolean },
): Promise<
  AdminResult<{
    readonly ok: true;
    readonly item: AdminAutoDiscountItem & { readonly createdAt: number };
  }>
> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/auto-discounts/${String(id)}`, {
    method: 'PATCH',
    body: input,
  });

// ── 8. 触达推送任务（POST /api/admin/push-tasks, POST /api/admin/push-tasks/:id/send）──
/** `POST /api/admin/push-tasks` —— 新建草稿推送任务。 */
export const adminCreatePushTask = (
  options: AdminClientOptions,
  input: { readonly title: string; readonly target: string },
): Promise<
  AdminResult<{
    readonly ok: true;
    readonly item: AdminPushItem & { readonly createdAt: number };
  }>
> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/push-tasks`, {
    method: 'POST',
    body: input,
  });

/** `POST /api/admin/push-tasks/:id/send` —— 发送指定推送任务。 */
export const adminSendPushTask = (
  options: AdminClientOptions,
  id: number,
): Promise<
  AdminResult<{
    readonly ok: true;
    readonly item: AdminPushItem & { readonly sentAt: number };
  }>
> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/push-tasks/${String(id)}/send`, {
    method: 'POST',
    body: {},
  });

// ── 9. 内容审核裁决（POST /api/admin/moderation/:id/decide）──
/** `POST /api/admin/moderation/:id/decide` —— 通过或驳回审核项。 */
export const adminDecideModeration = (
  options: AdminClientOptions,
  id: number,
  input: { readonly status: 'approved' | 'rejected'; readonly reason?: string },
): Promise<AdminResult<{ readonly ok: true; readonly item: AdminModerationItem }>> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/moderation/${String(id)}/decide`, {
    method: 'POST',
    body: input,
  });

// ── 10. A/B 实验（POST /api/admin/experiments, PATCH /api/admin/experiments/:id）──
/** `POST /api/admin/experiments` —— 新建 A/B 实验（支持 `'draft' | 'running' | 'done' | 'paused' | 'completed'`）。 */
export const adminCreateExperiment = (
  options: AdminClientOptions,
  input: {
    readonly name: string;
    readonly hypothesis: string;
    readonly status?: string;
    readonly lift?: string;
  },
): Promise<
  AdminResult<{
    readonly ok: true;
    readonly item: AdminExperimentItem & { readonly createdAt: number };
  }>
> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/experiments`, {
    method: 'POST',
    body: input,
  });

/** `PATCH /api/admin/experiments/:id` —— 更新实验状态或提升幅度。 */
export const adminUpdateExperiment = (
  options: AdminClientOptions,
  id: number,
  input: { readonly status?: string; readonly lift?: string },
): Promise<
  AdminResult<{
    readonly ok: true;
    readonly item: AdminExperimentItem & { readonly createdAt: number };
  }>
> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/experiments/${String(id)}`, {
    method: 'PATCH',
    body: input,
  });

// ── 11. 脱敏数据导出（POST /api/admin/export-tasks, GET /api/admin/export-tasks/:id/download）──
/** `POST /api/admin/export-tasks` —— 生成脱敏 CSV 导出任务。 */
export const adminCreateExportTask = (
  options: AdminClientOptions,
  input: {
    readonly kind: 'users' | 'orders' | 'anomalies' | 'audit' | 'feedback';
    readonly scope: string;
  },
): Promise<
  AdminResult<{
    readonly ok: true;
    readonly item: AdminExportItem & { readonly createdAt: number };
  }>
> =>
  adminRequest(options, `${ADMIN_API_PREFIX}/export-tasks`, {
    method: 'POST',
    body: input,
  });

/** `GET /api/admin/export-tasks/:id/download` —— 下载脱敏 CSV 文本（共用同一令牌与地址闸）。 */
export async function fetchAdminExportCsv(
  options: AdminClientOptions,
  id: number,
): Promise<AdminResult<string>> {
  const res = await sendAdminRequest(
    options,
    `${ADMIN_API_PREFIX}/export-tasks/${String(id)}/download`,
  );
  if (!res.ok) return res;

  try {
    return { ok: true, data: await res.data.text() };
  } catch {
    return { ok: false, reason: 'server', status: res.data.status };
  }
}

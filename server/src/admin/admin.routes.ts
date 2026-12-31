/**
 * 运营管理后台的 HTTP 面：`/api/admin/*`。
 * ============================================
 *
 * 依据：[`docs/adr/0038-admin-console-scope.md`](../../../docs/adr/0038-admin-console-scope.md)。
 *
 * ## 只读为主 + 会动数据的那几条
 *
 * | 方法 | 路径 | 用途 |
 * |---|---|---|
 * | GET  | `/overview`              | 概览统计（用户 / 订阅 / 订单 / 优惠码 / 邀请） |
 * | GET  | `/users`                 | 用户列表（搜索 + 分页） |
 * | GET  | `/users/:id`             | 用户详情（订阅 / 订单 / 设备 / 配额） |
 * | POST | `/users/:id/unlock`      | 解锁被锁账号（清 `lockedUntil` + `failedLoginAttempts`） |
 * | POST | `/users/:id/quota`       | 调整存储配额 |
 * | POST | `/users/:id/logout`      | 强制登出（`tokenVersion++`，撤销该账号全部令牌） |
 * | GET  | `/subscriptions`         | 订阅列表 |
 * | GET  | `/skus`                  | 后台的档位下拉（`SKU_GRANTS` 的投影，界面上不许硬编码档位）—— ADR-0076 |
 * | GET  | `/subscriptions/grants`  | 发放记录（动作史，可只看某个账号）—— ADR-0076 |
 * | POST | `/subscriptions/grant`   | **赠送订阅**：发放行延长 N 天 + 设档位（不建订单行 ⇒ 不进营收） |
 * | POST | `/subscriptions/upgrade` | **免费升级**：只换发放行的档位，一天都不加 |
 * | POST | `/subscriptions/revoke`  | **收回发放**：把发放行判死，行留着（付费行一格不动） |
 * | GET  | `/orders`                | 订单列表 |
 * | GET  | `/coupons`               | 优惠码 + 核销数 |
 * | GET  | `/invites`               | 邀请码 + 推荐关系 |
 * | GET  | `/revenue`               | 营收看板：逐日 × 逐币种的进账与退款（只读聚合，日界由调用方时区裁） |
 * | GET  | `/refunds`               | 退款列表 |
 * | POST | `/refunds`               | 发起退款申请（只对收银台下过、`checkout_orders` 里有自己那一行的单）—— ADR-0053 |
 * | POST | `/refunds/:id/approve`   | 批准并送通道（通道确认到账后才回收权益） |
 * | POST | `/refunds/:id/reject`    | 拒绝（必须带口径码） |
 * | GET  | `/announcements`         | 运营公告全量（含未生效与已过期；后台要看现状）—— ADR-0075 |
 * | POST | `/announcements`         | 发一条公告（`level` 词表 + 有效期由服务端判） |
 * | DELETE | `/announcements/:id`     | 下架 = 删掉那一行（0 行 ⇒ 404，不折成"已完成"） |
 * | GET  | `/holiday-adjustments`   | 调休/补班已录入的年度（含 `papers` 出处回显） |
 * | PUT  | `/holiday-adjustments/years` | **整年替换**某一年（公共事实的唯一写入口，判据③的载体） |
 * | DELETE | `/holiday-adjustments/years?year=` | 撤销某一年（退回随包表，不是"下发空的一年"） |
 *
 * ## 那三条发放路由为什么可以出现在这张表里
 *
 * ADR-0038 §2 三当时写的是「**不做**：改订阅、退款、发券、群发通知」。
 * 那句话现在被两份 ADR 分别开了口子，而**一行已知为假的注释留在文件头，
 * 就会有人照它做决定**（比如"这里没有写面，那我新加一个也不破坏任何东西"）：
 *
 * | 那一项 | 现在的状态 | 谁动的 |
 * |---|---|---|
 * | 退款 | 四条路由，唯一**真的动钱**的一组；闸门 = 单级 `isAdmin` + 批准必须带非空理由 | ADR-0053 |
 * | 改订阅 | 三条发放路由。但**仍然不改写已存在的行**：只写 `provider='admin-grant'` 那一行 | ADR-0076 §2 二 |
 * | 发券 / 群发通知 | **仍然不做** —— 没有 `Coupon` 写面，没有新增通知 `kind` | — |
 *
 * 🔴 「不碰钱」这一句仍然是真的，但它的含义变成了一件需要写清的事：
 * 发放**不建 `checkout_orders` 行**，因此结构上进不了营收看板与对账口径 ——
 * 它动的是**权益**，不是**账**。那条性质由 `server/tests/admin-subscription-grant.spec.ts`
 * 钉住（发放后订单行数不变 + `/revenue` 读数逐字段相同），不是靠这句注释。
 *
 * ## 🔴 响应一律走**白名单投影**
 *
 * `passwordHash`、`verificationToken` / `resetPasswordToken` / `passkeyRecoveryToken` /
 * `loginToken`、`Passkey.credentialId` 与公钥 —— **一个都不出现在响应里**。
 * 不靠"记得别 select"，而是每个投影函数显式列出要哪些字段。
 * 这与 `packages/local-api` 的 `projectForTool`（可列举、不可读）是同一条纪律。
 *
 * ## `BigInt` 的序列化
 *
 * Prisma 的时间戳列都是 `BigInt`，而 `JSON.stringify` **不能**序列化 BigInt
 * （会抛 `TypeError: Do not know how to serialize a BigInt`）。所以每个出参都
 * 显式过 `toMs()` / `toMinor()`。漏一个的症状是整个端点 500 —— 响亮，但很浪费时间。
 */

import { FastifyInstance } from 'fastify';
import { z } from 'zod';

import {
  HOLIDAY_ADJUSTMENT_PATHS,
  holidayAdjustmentAdminDeleteQuerySchema,
} from '@heyta/shared-schema';

import {
  DEFAULT_ENTITLEMENT_POLICY,
  ENTITLEMENT_CAPABILITIES,
  evaluateAutomationEntitlementForUser,
  evaluateCapability,
  evaluateCapabilityAcross,
  resolveAutomationEntitlementMode,
  type AnyEntitlementDenialReason,
  type EntitlementSubscription,
} from '../entitlement';
import { HEYTA_DEPLOYED_APP_VERSION } from '../app-version/deployed-app-version.generated';
import { getAuthUser } from '../middleware';
import { parseStoredAutoDiscountFields } from '../billing/auto-discount';
import { Logger } from '../logger';
import { revokeAllTokens } from '../auth';
import { revokeAllDeviceSessions } from '../account/access-sessions';
import {
  deleteHolidayAdjustmentYear,
  listHolidayAdjustmentYearsForAdmin,
  parseHolidayYearPut,
  replaceHolidayAdjustmentYear,
} from '../holidays/holiday-adjustment-store';
import { requireAdmin } from './admin.middleware';
import { createBillingAdapterRegistry } from '../billing/registry';
import type { BillingAdapter } from '../billing/types';
import {
  decideRefund,
  listRefunds,
  refundChannelOf,
  requestRefund,
  submitRefundToChannel,
} from '../billing/refund-store';
import { createPrismaSqlExecutor } from '../billing/pricing-store';
import {
  ANNOUNCEMENT_LEVELS,
  announcementStateAt,
  listAllAnnouncements,
  publishAnnouncement,
  withdrawAnnouncement,
} from '../announcements/announcement-store';
import {
  GRANT_DAYS_MAX,
  GRANT_DAYS_MIN,
  GrantUserNotFoundError,
  InvalidGrantDaysError,
  MissingGrantReasonError,
  NoActiveGrantError,
  PaidRowNotExtendableError,
  SkuNotDeliverableError,
  SubscriptionNotFoundError,
  UnknownGrantSkuError,
  extendSubscriptionGrant,
  grantSubscription,
  listGrantSkuOptions,
  listSubscriptionGrants,
  revokeSubscriptionGrant,
  upgradeSubscriptionGrant,
} from './subscription-grant-store';
import { prisma } from '../db';
import { recordAdminAudit } from '../telemetry/anomaly-recorder';

/** epoch 毫秒。`null` 原样返回（"未知"与 0 是两件事）。 */
const toMs = (value: bigint | null): number | null => (value === null ? null : Number(value));

/** epoch 毫秒，必填列。 */
const toMsRequired = (value: bigint): number => Number(value);

/**
 * 金额（最小货币单位）。
 *
 * 用 `Number` 是安全的：分单位金额远低于 `Number.MAX_SAFE_INTEGER`（2^53-1）。
 * 真正会溢出的是纳秒时间戳那一类，这里没有。
 */
const toMinor = (value: bigint | number): number => Number(value);

/** 分页参数。上限刻意比通知列表宽（后台是宽屏表格），但仍有上限。 */
const PageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
const DEFAULT_LIMIT = 50;

/** 用户列表的搜索词。空串等同于不搜索。 */
const UserListQuerySchema = PageQuerySchema.extend({
  q: z.string().trim().max(200).optional(),
});

/** 后台运行环境。`HEYTA_ENV` 优先，其次按 `NODE_ENV` 推断。 */
export const ADMIN_ENVS = ['development', 'test', 'staging', 'production'] as const;
export type AdminEnv = (typeof ADMIN_ENVS)[number];

export function resolveAdminEnv(env: NodeJS.ProcessEnv = process.env): AdminEnv {
  const explicit = env.HEYTA_ENV?.trim().toLowerCase();
  if (explicit !== undefined && (ADMIN_ENVS as readonly string[]).includes(explicit)) {
    return explicit as AdminEnv;
  }
  if (env.NODE_ENV === 'test') return 'test';
  if (env.NODE_ENV === 'production') return 'production';
  return 'development';
}

/**
 * 从 `DATABASE_URL` 里只取数据库名。
 *
 * 🔴 这里**绝不**把整条 DSN 原样交出去：DSN 里有口令、主机名、端口。
 * 返回的是路径里的最后一段（去掉查询串），解析失败时 `unknown`。
 * 字段名保留 `dbNameMasked` 是给运维一眼认出是哪一库用的：它已经是
 * “只保留库名”的脱敏投影，而不是另一份连接串。
 */
export function maskedDatabaseName(raw: string | undefined = process.env.DATABASE_URL): string {
  const value = raw?.trim();
  if (value === undefined || value === '') return 'unknown';

  try {
    const url = new URL(value);
    const name = decodeURIComponent(url.pathname.replace(/^\/+/, '').split('/')[0] ?? '');
    return name === '' ? 'unknown' : name;
  } catch {
    // 不是标准 URL（少数部署把 DSN 写成 `host/db` 形状）时走保守的字符串切分：
    // 先去掉查询串与凭据段，再取最后一个 `/` 之后的部分。
    const withoutQuery = value.split('?')[0]?.split('#')[0] ?? '';
    const afterCredentials = withoutQuery.slice(withoutQuery.lastIndexOf('@') + 1);
    const slash = afterCredentials.indexOf('/');
    if (slash < 0) return 'unknown';
    try {
      const name = decodeURIComponent(afterCredentials.slice(slash + 1));
      return name === '' ? 'unknown' : name;
    } catch {
      return 'unknown';
    }
  }
}

/** 建议搜索：纯数字走 ID 精确匹配，其余（以及数字本身）都按邮箱包含匹配。 */
const UserSuggestQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(8),
});

/** 订阅列表：原有的分页 + 可选的 q/status/provider。 */
const SubscriptionListQuerySchema = PageQuerySchema.extend({
  q: z.string().trim().max(200).optional(),
  status: z.string().trim().min(1).max(50).optional(),
  provider: z.string().trim().min(1).max(50).optional(),
});

/** 订单列表：原有的分页 + 可选的 q/status。 */
const OrderListQuerySchema = PageQuerySchema.extend({
  q: z.string().trim().max(200).optional(),
  status: z.string().trim().min(1).max(50).optional(),
});

/** 纯数字查询词同时按 `id` / `userId` 精确匹配。 */
const numericQuery = (q: string | undefined): number | null => {
  if (q === undefined || !/^\d+$/.test(q)) return null;
  const value = Number(q);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 后台概览的增强查询要能在**只 mock 了一部分表的单测**里跑。
 *
 * 这不只是为了测试好写：概览是一个“顺手看一眼”的页面，它不该因为某个
 * 可选统计表在当前部署里不存在/迁移落后就整页 500。所以每个增强块都单独
 * `try` + 缺方法即 0 —— 已有的五组读数是既有契约，绝不受这些新块影响。
 */
const prismaModels = prisma as unknown as Record<string, Record<string, unknown> | undefined>;

async function callOptionalModel<T>(
  model: string,
  method: string,
  args: unknown,
  fallback: T,
): Promise<T> {
  const target = prismaModels[model];
  const fn = target?.[method];
  if (typeof fn !== 'function') return fallback;
  try {
    return (await (fn as (arg: unknown) => Promise<T>).call(target, args)) ?? fallback;
  } catch {
    return fallback;
  }
}

async function countOptional(model: string, args: unknown = {}): Promise<number> {
  const value = await callOptionalModel<unknown>(model, 'count', args, 0);
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** 近 N 天有过活动的**去重用户数**。AccessSession 优先，其次 Operation。 */
async function activeUsersSince(cutoffMs: number): Promise<number> {
  const since = BigInt(cutoffMs);
  for (const [model, field] of [
    ['accessSession', 'lastSeenAt'],
    ['operation', 'receivedAt'],
  ] as const) {
    const rows = await callOptionalModel<unknown>(
      model,
      'groupBy',
      { by: ['userId'], where: { [field]: { gte: since } } },
      null,
    );
    if (Array.isArray(rows)) return rows.length;
    const count = await callOptionalModel<unknown>(
      model,
      'count',
      { where: { [field]: { gte: since } } },
      null,
    );
    if (typeof count === 'number' && Number.isFinite(count)) return count;
  }
  return 0;
}

async function activeDevicesSince(cutoffMs: number): Promise<number> {
  const args = { where: { lastSeenAt: { gte: BigInt(cutoffMs) } } };
  for (const model of ['syncDevice', 'device'] as const) {
    const value = await callOptionalModel<unknown>(model, 'count', args, null);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return 0;
}

async function countExpiringSubscriptions(now: number): Promise<number> {
  return countOptional('subscription', {
    where: {
      status: { in: ['active', 'trialing'] },
      currentPeriodEnd: { gte: BigInt(now), lte: BigInt(now + 30 * DAY_MS) },
    },
  });
}

async function subscriptionsBySku(): Promise<{ priceId: string; count: number }[]> {
  const rows = await callOptionalModel<unknown>(
    'subscription',
    'groupBy',
    {
      by: ['priceId'],
      where: { status: { in: ['active', 'trialing'] }, priceId: { not: null } },
      _count: { _all: true },
    },
    [],
  );
  if (!Array.isArray(rows)) return [];
  return rows
    .flatMap((row) => {
      if (typeof row !== 'object' || row === null) return [];
      const record = row as Record<string, unknown>;
      const priceId = record['priceId'];
      const count = (record['_count'] as { _all?: unknown } | undefined)?._all;
      if (typeof priceId !== 'string' || priceId === '') return [];
      if (typeof count !== 'number' || !Number.isFinite(count)) return [];
      return [{ priceId, count }];
    })
    .sort((a, b) => b.count - a.count || a.priceId.localeCompare(b.priceId));
}

async function aiUsage30d(cutoffMs: number): Promise<{ requests: number; activeUsers: number }> {
  const where = { updatedAt: { gte: BigInt(cutoffMs) } };

  const groups = await callOptionalModel<unknown>(
    'aiUsageCounter',
    'groupBy',
    { by: ['userId'], where, _sum: { requests: true } },
    null,
  );
  if (Array.isArray(groups)) {
    let requests = 0;
    for (const row of groups) {
      const sum = (row as { _sum?: { requests?: unknown } } | null)?._sum?.requests;
      if (typeof sum === 'number' && Number.isFinite(sum)) requests += sum;
    }
    return { requests, activeUsers: groups.length };
  }

  const aggregate = await callOptionalModel<unknown>(
    'aiUsageCounter',
    'aggregate',
    { where, _sum: { requests: true } },
    null,
  );
  if (typeof aggregate === 'object' && aggregate !== null) {
    const sum = (aggregate as { _sum?: { requests?: unknown } })._sum?.requests;
    const requests = typeof sum === 'number' && Number.isFinite(sum) ? sum : 0;
    return { requests, activeUsers: 0 };
  }

  const rows = await callOptionalModel<unknown>(
    'aiUsageCounter',
    'findMany',
    { where, select: { userId: true, requests: true } },
    null,
  );
  if (!Array.isArray(rows)) return { requests: 0, activeUsers: 0 };
  const users = new Set<number>();
  let requests = 0;
  for (const row of rows) {
    const record = row as { userId?: unknown; requests?: unknown } | null;
    if (typeof record?.userId === 'number') users.add(record.userId);
    if (typeof record?.requests === 'number' && Number.isFinite(record.requests)) {
      requests += record.requests;
    }
  }
  return { requests, activeUsers: users.size };
}

const QuotaBodySchema = z.object({
  // 1 MiB 下限：把配额设成 0 会让那台设备**立刻**同步不了，且用户看不懂为什么。
  // 要停用一个人应该是停用账号，不是把配额调到 0 制造一个"神秘故障"。
  quotaBytes: z.coerce
    .number()
    .int()
    .min(1024 * 1024)
    .max(1024 * 1024 * 1024 * 1024),
});

const IdParamSchema = z.object({ id: z.coerce.number().int().positive() });

/** 发放记录那一页：可以只看某一个账号的（`userId` 是可选过滤，不是必填）。 */
const GrantListQuerySchema = PageQuerySchema.extend({
  userId: z.coerce.number().int().positive().optional(),
});

/** 分页信封。统一形状 ⇒ 前端一个表格组件能吃所有列表。 */
interface Page<T> {
  readonly items: T[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

function pageParams(query: { limit?: number; offset?: number }): { take: number; skip: number } {
  return { take: query.limit ?? DEFAULT_LIMIT, skip: query.offset ?? 0 };
}

// ─────────────────────────────────────────────────────────────────────
// 投影（白名单）
// ─────────────────────────────────────────────────────────────────────

/** 列表里的用户行。**刻意不含**任何 token / 密码哈希。 */
const USER_LIST_SELECT = {
  id: true,
  email: true,
  isVerified: true,
  isAdmin: true,
  lockedUntil: true,
  createdAt: true,
  storageUsedBytes: true,
  storageQuotaBytes: true,
} as const;

type UserListRow = {
  id: number;
  email: string;
  isVerified: number;
  isAdmin: boolean;
  lockedUntil: bigint | null;
  createdAt: Date;
  storageUsedBytes: bigint;
  storageQuotaBytes: bigint;
};

function projectUserListRow(row: UserListRow, now: number) {
  return {
    id: row.id,
    email: row.email,
    isVerified: row.isVerified === 1,
    isAdmin: row.isAdmin,
    // 🔴 `locked` 是**算出来的**，不是把 `lockedUntil` 原样给出去 ——
    // 一个过去的时间戳在前端看是"已锁定"，而它其实早就自动解锁了。
    locked: row.lockedUntil !== null && Number(row.lockedUntil) > now,
    lockedUntil: toMs(row.lockedUntil),
    createdAt: row.createdAt.getTime(),
    storageUsedBytes: toMinor(row.storageUsedBytes),
    storageQuotaBytes: toMinor(row.storageQuotaBytes),
  };
}

/**
 * 判权益用的行形状：判定只看三列，念来源要再多两列。
 *
 * 🔴 `currentPeriodEnd` 在这里**收窄成 `number | null`**（判定本身接受 `bigint`）：
 * 这一格出的是 HTTP 响应，`bigint` 序列化会直接抛 —— 不收窄的话
 * "带着一枚 bigint 走进 JSON"这条老坑会在这条新路上重新长出来。
 */
type EntitlementRow = EntitlementSubscription & {
  readonly provider: string | null;
  readonly priceId: string | null;
  readonly currentPeriodEnd: number | null;
};

/**
 * 🔴 「这个人**此刻**实际能用什么」—— 后台那一格的读数。
 *
 * ## 为什么要有它，`/subscriptions` 那一格不是已经给了逐行吗
 *
 * 权益是**跨行的并集**（`entitlement.ts::evaluateCapabilityAcross` 的头注释：付费行 +
 * 邀请行 + 赠送行各自授予自己的能力，"最新那一行说了算"会让已付时长静默消失）。
 * 逐行给出去，等于让运营自己在心里做并集 —— 而"自己做的并集"没有判据：他会把
 * 一条 `past_due` 读成有效，也会把一条过期赠送读成"这档根本没交付"。
 *
 * 所以这里**不做第二套判定**：放行那一判逐字调用守卫用的那几个函数
 * （`hosting` / `ai` → `evaluateCapabilityAcross`；`automation` → `evaluateAutomationEntitlementForUser`）。
 * 后台说的与线上拦的是同一次裁决，不是同一份抄件。
 *
 * ## 三档的来源不是同一个地方
 *
 * `automation` 的权益来源由**部署模式**二选一：`official` 才看本机订阅行，
 * `selfhost-online` 只看官方签发的票据（在自己的库里给自己发货不算买到了）。
 * 因此 `sources` 只在 `official` 下按订阅行填 —— 模式不是 official 还照订阅行念来源，
 * 念出口的就是一句守卫根本没看的话。
 */
async function projectEntitlements(
  userId: number,
  rows: readonly EntitlementRow[],
  now: number,
): Promise<
  {
    capability: (typeof ENTITLEMENT_CAPABILITIES)[number];
    allowed: boolean;
    reason: AnyEntitlementDenialReason | null;
    sources: { provider: string | null; priceId: string | null; currentPeriodEnd: number | null }[];
  }[]
> {
  const mode = resolveAutomationEntitlementMode();
  const automation = await evaluateAutomationEntitlementForUser({ userId, now, mode });

  return ENTITLEMENT_CAPABILITIES.map((capability) => {
    const decision =
      capability === 'automation' ? automation : evaluateCapabilityAcross(rows, capability, now);
    const fromRows = capability !== 'automation' || mode === 'official';
    return {
      capability,
      allowed: decision.allowed,
      // 拒绝时给的是**机器码**（ADR-0074 §三.1：能外分的只有码，散文留给日志）。
      reason: decision.allowed ? null : decision.reason,
      sources: fromRows
        ? rows
            .filter((row) => evaluateCapability(row, capability, now).allowed)
            .map((row) => ({
              provider: row.provider ?? null,
              priceId: row.priceId ?? null,
              currentPeriodEnd: row.currentPeriodEnd ?? null,
            }))
        : [],
    };
  });
}

// ─────────────────────────────────────────────────────────────────────
// 路由
// ─────────────────────────────────────────────────────────────────────

/**
 * 后台路由的可选注入。**只有退款那三条需要它**：
 * 发起退款要挑一个支付通道 adapter，而"挑哪个"是配置事实，不是路由能猜的。
 *
 * ⚠️ 不传 = 这台实例没有配任何通道 ⇒ 批准会落到 `channel-failed`
 * （`noop.adapter.ts#refund` 抛 `BILLING_PROVIDER_NOT_CONFIGURED`），
 * 而**权益一格不动**。这不是降级路径，它就是"没有通道"的如实结果。
 */
export interface AdminRoutesOptions {
  readonly adapters?: readonly BillingAdapter[];
}

export const adminRoutes = async (
  fastify: FastifyInstance,
  options: AdminRoutesOptions = {},
): Promise<void> => {
  // 🔴 一个**路由级**的闸门：下面每条路由都继承它。
  //    用插件级 `addHook` 而不是给每条路由重复写 `preHandler` —— 漏写一条就是一个洞，
  //    而漏写是**静默**的。认证与判权都在 `requireAdmin` 内部按代码顺序完成。
  fastify.addHook('preHandler', requireAdmin);

  // 所有管理端响应（含 401/403/500）都带一枚环境标记：运维从一个响应头就能
  // 看出自己刚才点的是哪套环境，不必去翻部署信息。
  fastify.addHook('onSend', async (_req, reply, payload) => {
    reply.header('x-heyta-env', resolveAdminEnv());
    return payload;
  });

  // ── 元信息 ────────────────────────────────────────────────────────
  fastify.get('/meta', async (req, reply) => {
    const authUser = getAuthUser(req);
    const admin = await prisma.user.findUnique({
      where: { id: authUser.userId },
      select: { email: true },
    });
    return reply.send({
      env: resolveAdminEnv(),
      dbNameMasked: maskedDatabaseName(),
      publicUrl: process.env.PUBLIC_URL?.trim() || null,
      serverVersion: HEYTA_DEPLOYED_APP_VERSION,
      adminEmail: admin?.email ?? authUser.email,
    });
  });

  // ── 概览 ──────────────────────────────────────────────────────────
  fastify.get('/overview', async (_req, reply) => {
    try {
      const now = Date.now();
      const entitledStatuses = [...DEFAULT_ENTITLEMENT_POLICY.entitledStatuses];

      const [
        usersTotal,
        usersVerified,
        usersAdmins,
        usersLocked,
        subscriptionGroups,
        orderGroups,
        paidOrders,
        couponsTotal,
        couponsEnabled,
        redemptionsSettled,
        inviteCodes,
        inviteCodesDisabled,
        referralsTotal,
        referralsActivated,
        referralsRewarded,
      ] = await Promise.all([
        prisma.user.count(),
        prisma.user.count({ where: { isVerified: 1 } }),
        prisma.user.count({ where: { isAdmin: true } }),
        prisma.user.count({ where: { lockedUntil: { gt: BigInt(now) } } }),
        // 不写死状态词表：按状态分组返回，词表变了这里自动跟着变。
        prisma.subscription.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.checkoutOrder.groupBy({ by: ['status'], _count: { _all: true } }),
        // 营收按币种分组 —— 混币求和是一个**错得很像真的**数字。
        prisma.checkoutOrder.groupBy({
          by: ['currency'],
          where: { paidAt: { not: null } },
          _sum: { finalAmountMinor: true },
          _count: { _all: true },
        }),
        prisma.coupon.count(),
        prisma.coupon.count({ where: { enabled: true } }),
        // 🔴 「已结算」是 `settledAt` 这一列，不是 `state` 的一个取值 ——
        //   `REDEMPTION_STATES` 只有 reserved/applied/expired/reversed，写 `state: 'settled'`
        //   会命中一个**存在的索引**从而又快又错地恒返回 0。
        prisma.couponRedemption.count({ where: { settledAt: { not: null } } }),
        prisma.inviteCode.count(),
        prisma.inviteCode.count({ where: { disabled: true } }),
        prisma.referral.count(),
        prisma.referral.count({ where: { activatedAt: { not: null } } }),
        prisma.referral.count({ where: { rewardedAt: { not: null } } }),
      ]);

      const activeSubscriptions = subscriptionGroups
        .filter((group) => group.status !== null && entitledStatuses.includes(group.status))
        .reduce((sum, group) => sum + group._count._all, 0);

      // 增强读数：每一块都独立兜底，缺表/mock 未覆盖时回到 0，
      // 绝不影响上面那五组既有契约字段。
      const [
        dau,
        wau,
        mau,
        newUsers7d,
        newUsers30d,
        activeDevices30d,
        expiring30d,
        pendingRefunds,
        subscriptionsBySkuRows,
        aiUsage,
      ] = await Promise.all([
        activeUsersSince(now - DAY_MS),
        activeUsersSince(now - 7 * DAY_MS),
        activeUsersSince(now - 30 * DAY_MS),
        countOptional('user', { where: { createdAt: { gte: new Date(now - 7 * DAY_MS) } } }),
        countOptional('user', { where: { createdAt: { gte: new Date(now - 30 * DAY_MS) } } }),
        activeDevicesSince(now - 30 * DAY_MS),
        countExpiringSubscriptions(now),
        countOptional('refund', {
          where: { status: { in: ['requested', 'approved', 'processing'] } },
        }),
        subscriptionsBySku(),
        aiUsage30d(now - 30 * DAY_MS),
      ]);

      return reply.send({
        users: {
          total: usersTotal,
          verified: usersVerified,
          admins: usersAdmins,
          locked: usersLocked,
        },
        subscriptions: {
          total: subscriptionGroups.reduce((sum, group) => sum + group._count._all, 0),
          active: activeSubscriptions,
          entitledStatuses,
          byStatus: subscriptionGroups.map((group) => ({
            status: group.status,
            count: group._count._all,
          })),
        },
        orders: {
          total: orderGroups.reduce((sum, group) => sum + group._count._all, 0),
          byStatus: orderGroups.map((group) => ({
            status: group.status,
            count: group._count._all,
          })),
          paidByCurrency: paidOrders.map((group) => ({
            currency: group.currency,
            paidOrders: group._count._all,
            revenueMinor: toMinor(group._sum.finalAmountMinor ?? 0),
          })),
        },
        coupons: {
          total: couponsTotal,
          enabled: couponsEnabled,
          settledRedemptions: redemptionsSettled,
        },
        invites: {
          codes: inviteCodes,
          codesDisabled: inviteCodesDisabled,
          referrals: referralsTotal,
          referralsActivated,
          referralsRewarded,
        },
        // ── 以下为可选增强字段（旧客户端忽略即可）──────────────────
        activity: {
          dau,
          wau,
          mau,
          newUsers7d,
          newUsers30d,
          activeDevices30d,
          lockedUsers: usersLocked,
        },
        alerts: { expiring30d, pendingRefunds, lockedUsers: usersLocked },
        subscriptionsBySku: subscriptionsBySkuRows,
        aiUsage30d: aiUsage,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin overview error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_admin_overview', message: 'Failed to load admin overview.' });
    }
  });

  // ── 用户 ──────────────────────────────────────────────────────────
  fastify.get('/users', async (req, reply) => {
    const parsed = UserListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ code: 'invalid_query_parameters', message: 'Invalid query parameters.' });
    }
    const { take, skip } = pageParams(parsed.data);
    const q = parsed.data.q;

    // 🔴 搜索是 `contains` + `insensitive`：后台最常用的动作就是
    // "拿一个用户报的邮箱去搜"，而人报邮箱时大小写与空格都不确定。
    const where =
      q === undefined || q === ''
        ? {}
        : { email: { contains: q, mode: 'insensitive' as const } };

    try {
      const now = Date.now();
      const [total, rows] = await Promise.all([
        prisma.user.count({ where }),
        prisma.user.findMany({
          where,
          select: USER_LIST_SELECT,
          orderBy: { id: 'desc' },
          take,
          skip,
        }),
      ]);

      const page: Page<ReturnType<typeof projectUserListRow>> = {
        items: rows.map((row) => projectUserListRow(row, now)),
        total,
        limit: take,
        offset: skip,
      };
      return reply.send(page);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin user list error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_users', message: 'Failed to load users.' });
    }
  });

  /**
   * 用户联想（后台搜索框的自动补全）。
   *
   * 纯数字查询词同时按 `id` 精确匹配与邮箱包含匹配：运营手里可能是一个账号号，
   * 也可能是一段邮箱；两种都试一次，比让他在两种搜索框之间切换便宜。
   *
   * `activeSubscription` 是"当前挂着的那一条 active 订阅"（取到期日最晚的一条）。
   * 它只是一个**呈现用的摘要**，不是权益裁决 —— 真正的并集读数在 `/users/:id`。
   */
  fastify.get('/users/suggest', async (req, reply) => {
    const parsed = UserSuggestQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ code: 'invalid_query_parameters', message: 'Invalid query parameters.' });
    }
    const { q, limit } = parsed.data;
    const numeric = q === undefined || q === '' ? null : numericQuery(q);

    const where =
      q === undefined || q === ''
        ? {}
        : numeric !== null
          ? {
              OR: [
                { id: numeric },
                { email: { contains: q, mode: 'insensitive' as const } },
              ],
            }
          : { email: { contains: q, mode: 'insensitive' as const } };

    try {
      const rows = await prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          isAdmin: true,
          lockedUntil: true,
          subscriptions: {
            where: { status: 'active' },
            orderBy: { currentPeriodEnd: 'desc' },
            take: 1,
            select: {
              id: true,
              priceId: true,
              provider: true,
              status: true,
              currentPeriodEnd: true,
            },
          },
        },
        orderBy: { id: 'desc' },
        take: limit,
      });

      return reply.send({
        items: rows.map((row) => {
          const active = row.subscriptions[0];
          return {
            id: row.id,
            email: row.email,
            isAdmin: row.isAdmin,
            lockedUntil: toMs(row.lockedUntil),
            activeSubscription:
              active === undefined
                ? null
                : {
                    id: active.id,
                    priceId: active.priceId,
                    provider: active.provider,
                    status: active.status,
                    currentPeriodEnd: toMs(active.currentPeriodEnd),
                  },
          };
        }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin user suggest error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_suggest_users', message: 'Failed to suggest users.' });
    }
  });

  fastify.get('/users/:id', async (req, reply) => {
    const parsed = IdParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ code: 'invalid_user_id', message: 'Invalid user id.' });

    try {
      const now = Date.now();
      const user = await prisma.user.findUnique({
        where: { id: parsed.data.id },
        select: {
          ...USER_LIST_SELECT,
          failedLoginAttempts: true,
          termsAcceptedAt: true,
          termsDocumentVersion: true,
          tokenVersion: true,
          subscriptions: {
            select: {
              id: true,
              provider: true,
              priceId: true,
              status: true,
              grants: true,
              currentPeriodEnd: true,
              createdAt: true,
              updatedAt: true,
            },
            orderBy: { id: 'desc' },
          },
          checkoutOrders: {
            select: {
              id: true,
              outTradeNo: true,
              provider: true,
              priceId: true,
              currency: true,
              finalAmountMinor: true,
              discountMinor: true,
              status: true,
              createdAt: true,
              paidAt: true,
            },
            orderBy: { id: 'desc' },
            take: 50,
          },
          devices: {
            select: {
              clientId: true,
              deviceName: true,
              appVersion: true,
              lastSeenAt: true,
            },
            orderBy: { lastSeenAt: 'desc' },
            take: 50,
          },
          // 🔴 只数个数，**不取** `credentialId` / 公钥 —— 那是指纹类标识，
          // 后台不需要它，"顺手带上"只会扩大泄漏面。
          _count: { select: { passkeys: true, operations: true, notifications: true } },
        },
      });

      if (user === null) return reply.status(404).send({ code: 'user_not_found', message: 'User not found.' });

      // 投影一次，两处用：响应里那一份逐行列表，和下面那份并集读数。
      // 分成两份各算一次的话，两处对"同一个字段叫什么"会漂移，而漂移的读数最难查。
      const subscriptionRows: EntitlementRow[] = user.subscriptions.map((s) => ({
        status: s.status,
        currentPeriodEnd: toMs(s.currentPeriodEnd),
        grants: s.grants,
        provider: s.provider,
        priceId: s.priceId,
        id: s.id,
        createdAt: toMsRequired(s.createdAt),
        updatedAt: toMsRequired(s.updatedAt),
      }));

      return reply.send({
        user: {
          ...projectUserListRow(user, now),
          failedLoginAttempts: user.failedLoginAttempts,
          termsAcceptedAt: toMs(user.termsAcceptedAt),
          // 同意留痕的版本指针。`null` 不是"没同意"，是"这条记录证明不了哪一版"
          //（老账号，或运营者自托管实例上的账号）—— 后台要能把这两种情况分开说。
          termsDocumentVersion: user.termsDocumentVersion,
          tokenVersion: user.tokenVersion,
        },
        counts: {
          passkeys: user._count.passkeys,
          operations: user._count.operations,
          notifications: user._count.notifications,
        },
        subscriptions: subscriptionRows,
        // 🔴 并集读数：与守卫同一次裁决，不是这里再判一遍（见 `projectEntitlements`）。
        entitlements: await projectEntitlements(parsed.data.id, subscriptionRows, now),
        orders: user.checkoutOrders.map((o) => ({
          id: o.id,
          outTradeNo: o.outTradeNo,
          provider: o.provider,
          priceId: o.priceId,
          currency: o.currency,
          finalAmountMinor: o.finalAmountMinor,
          discountMinor: o.discountMinor,
          status: o.status,
          createdAt: toMsRequired(o.createdAt),
          paidAt: toMs(o.paidAt),
        })),
        devices: user.devices.map((d) => ({
          clientId: d.clientId,
          deviceName: d.deviceName,
          appVersion: d.appVersion,
          lastSeenAt: toMsRequired(d.lastSeenAt),
        })),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin user detail error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_user', message: 'Failed to load user.' });
    }
  });

  // ── 三个支持动作（都不碰钱，都可逆）────────────────────────────────

  /**
   * 解锁账号。
   *
   * 清 `lockedUntil` **并且**清 `failedLoginAttempts` —— 只清前者会让用户
   * 再输错一次就**立刻**又被锁上（计数还在阈值附近），而工单会再回来一次。
   */
  fastify.post('/users/:id/unlock', async (req, reply) => {
    const parsed = IdParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ code: 'invalid_user_id', message: 'Invalid user id.' });

    try {
      const user = await prisma.user.update({
        where: { id: parsed.data.id },
        data: { lockedUntil: null, failedLoginAttempts: 0 },
        select: { id: true, email: true },
      });
      // 日志里不落邮箱：GDPR 下这是可识别个人信息，而日志既没有脱敏也没有到期删除机制
      // （隐私政策自己就写着这句）。审计要的是"谁被解锁了"，userId 足够定位。
      Logger.info(`Admin unlocked user #${String(user.id)}`);
      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        targetUserId: user.id,
        action: 'user.unlock',
        resource: 'user',
        resourceId: String(user.id),
      });
      return reply.send({ ok: true, user });
    } catch (err) {
      // Prisma 的 P2025 = 记录不存在。这是预期结果（并发删除 / 手输错 id），
      // 不该报 500。
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2025') {
        return reply.status(404).send({ code: 'user_not_found', message: 'User not found.' });
      }
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin unlock error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_unlock_user', message: 'Failed to unlock user.' });
    }
  });

  fastify.post('/users/:id/quota', async (req, reply) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) return reply.status(400).send({ code: 'invalid_user_id', message: 'Invalid user id.' });
    const body = QuotaBodySchema.safeParse(req.body);
    if (!body.success) {
      return reply.status(400).send({
        code: 'invalid_quota',
        message: 'Invalid quota.',
        details: body.error.issues.map((issue) => issue.message),
      });
    }

    try {
      const user = await prisma.user.update({
        where: { id: params.data.id },
        data: { storageQuotaBytes: BigInt(body.data.quotaBytes) },
        select: { id: true, email: true, storageQuotaBytes: true, storageUsedBytes: true },
      });
      Logger.info(
        `Admin set quota of user #${String(user.id)} to ${String(body.data.quotaBytes)} bytes`,
      );
      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        targetUserId: user.id,
        action: 'user.quota.update',
        resource: 'user',
        resourceId: String(user.id),
        diffJson: { quotaBytes: body.data.quotaBytes },
      });
      return reply.send({
        ok: true,
        user: {
          id: user.id,
          email: user.email,
          storageQuotaBytes: toMinor(user.storageQuotaBytes),
          storageUsedBytes: toMinor(user.storageUsedBytes),
        },
      });
    } catch (err) {
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2025') {
        return reply.status(404).send({ code: 'user_not_found', message: 'User not found.' });
      }
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin quota error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_update_quota', message: 'Failed to update quota.' });
    }
  });

  /**
   * 强制登出：让该账号**已签发**的全部 JWT 立刻失效。
   *
   * 🔴 这里原来只写了一行 `tokenVersion: { increment: 1 }` 的 `user.update` ——
   * 那个形状**看起来**是止血，实际三件事都没做，而 ADR-0063 之后每一处撤销都必须同时做完三件：
   *
   * | 缺的那一件 | 不做的后果 |
   *|---|---|
   *| `authCache.invalidate(userId)` | 缓存命中那条路**整段跳过 DB 读**，而 `verifyToken` 是拿令牌里的 `tokenVersion` 与**缓存里那一格**比 —— 两边都是旧值，于是照样放行。一台正在同步的设备可以让这次强制登出**永远不生效**（`get()` 每次命中都把有效期往后推）。 |
   *| 会话行没删（`revokeAllSessions`） | `access_sessions` 的行留着，界面上那些会话仍然显示"活着"。 |
   *| `closeForUser(userId)` | 实时通道是在**升级时**鉴权的：不关掉，旧令牌继续收 op 通知。 |
   *
   * 三条都不是假设：第一条是本批次在 `account-security.routes.ts` 里逐处补的那条纪律，
   * 后台这一处是它的**同一个类的最后一个成员**（`grep 'tokenVersion: { increment'` 能数全）。
   *
   * ⚠️ 它**不撤销 passkey**：通行密钥是设备本地的，撤销要用户自己在设置里删（ADR-0029）。
   */
  fastify.post('/users/:id/logout', async (req, reply) => {
    const parsed = IdParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ code: 'invalid_user_id', message: 'Invalid user id.' });

    try {
      // 收口函数：抬版本 + 抬完/抬前各失效一次缓存（那一对 invalidate 是承重的，
      // 不在这里重新抄一遍 —— 抄一份就是给下一次漏一条留位置）。
      await revokeAllTokens(parsed.data.id);
      // 上面那张表的后两件事是一个助手（`revokeAllDeviceSessions` = 删会话行 + 关实时通道）：
      // 两半分开写正是这一族漏掉东西的形状 —— 漏掉的那一半没有任何界面会报出来。
      await revokeAllDeviceSessions(parsed.data.id);

      const user = await prisma.user.findUniqueOrThrow({
        where: { id: parsed.data.id },
        select: { id: true, email: true, tokenVersion: true },
      });
      // 同上：强制登出的审计行不落邮箱明文（`admin-log-pii` 门禁会红，见
      // `server/tests/admin-log-pii.spec.ts`）。
      Logger.info(`Admin forced logout of user #${String(user.id)}`);
      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        targetUserId: user.id,
        action: 'user.force_logout',
        resource: 'user',
        resourceId: String(user.id),
      });
      return reply.send({ ok: true, user });
    } catch (err) {
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2025') {
        return reply.status(404).send({ code: 'user_not_found', message: 'User not found.' });
      }
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin logout error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_force_logout', message: 'Failed to force logout.' });
    }
  });

  // ── 订阅 / 订单 / 优惠码 / 邀请 ────────────────────────────────────
  fastify.get('/subscriptions', async (req, reply) => {
    const parsed = SubscriptionListQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ code: 'invalid_query_parameters', message: 'Invalid query parameters.' });
    const { take, skip } = pageParams(parsed.data);
    const { q, status, provider } = parsed.data;
    const numeric = q === undefined || q === '' ? null : numericQuery(q);

    // `q` 的两种口径：纯数字当 userId 精确匹配，其余按用户邮箱包含匹配。
    // `status` / `provider` 是各自独立的等值过滤，与 q 之间是 AND。
    const where = {
      ...(q === undefined || q === ''
        ? {}
        : numeric !== null
          ? { userId: numeric }
          : { user: { email: { contains: q, mode: 'insensitive' as const } } }),
      ...(status === undefined ? {} : { status }),
      ...(provider === undefined ? {} : { provider }),
    };

    try {
      const [total, rows] = await Promise.all([
        prisma.subscription.count({ where }),
        prisma.subscription.findMany({
          where,
          select: {
            id: true,
            userId: true,
            provider: true,
            priceId: true,
            status: true,
            grants: true,
            currentPeriodEnd: true,
            createdAt: true,
            user: { select: { email: true } },
          },
          orderBy: { id: 'desc' },
          take,
          skip,
        }),
      ]);

      return reply.send({
        items: rows.map((s) => ({
          id: s.id,
          userId: s.userId,
          email: s.user.email,
          provider: s.provider,
          priceId: s.priceId,
          status: s.status,
          grants: s.grants,
          currentPeriodEnd: toMs(s.currentPeriodEnd),
          createdAt: toMsRequired(s.createdAt),
        })),
        total,
        limit: take,
        offset: skip,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin subscriptions error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_subscriptions', message: 'Failed to load subscriptions.' });
    }
  });

  /** 「延长」的载荷：天数与一句人话理由（理由是会改变别人处境的必需项）。 */
  const ExtendBodySchema = z.object({
    // 上下界与发放共用同一对常量（`GRANT_DAYS_MIN` / `GRANT_DAYS_MAX`）：
    // 两处各写一个数字，下一次抬上界时一定有一处被忘掉。
    days: z.coerce.number().int().min(GRANT_DAYS_MIN).max(GRANT_DAYS_MAX),
    reason: z.string().trim().min(1).max(500),
  });

  /**
   * `POST /subscriptions/:id/extend` —— 延长一条**发放行**的周期。
   *
   * | 失败 | 码 | 为什么不是别的 |
   * |---|---|---|
   * | 订阅不存在 | 404 | "没有可动的东西"不是一句"已完成" |
   * | 不是 `admin-grant` 行 | 409 `PAID_ROW_NOT_EXTENDABLE` | 付费行是购买事实，改它就是伪造（ADR-0076 §2 二） |
   *
   * `beforeEnd` / `afterEnd` 原样交出去：界面要能当场核对"加了几天"，
   * 而不是只在刷新后看到一个变了的时间戳。
   */
  fastify.post('/subscriptions/:id/extend', async (req, reply) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      return reply.status(400).send({ code: 'invalid_subscription_id', message: 'Invalid subscription id.' });
    }
    const body = ExtendBodySchema.safeParse(req.body);
    if (!body.success) {
      return reply.status(400).send({
        code: 'invalid_extend',
        message: 'Invalid extend payload.',
        details: body.error.issues.map((issue) => issue.message),
      });
    }

    try {
      const outcome = await extendSubscriptionGrant({
        subscriptionId: params.data.id,
        days: body.data.days,
        reason: body.data.reason,
        actorUserId: getAuthUser(req).userId,
        now: Date.now(),
      });
      Logger.info(
        `Admin extended subscription #${String(params.data.id)} by ${String(body.data.days)}d`,
      );
      return reply.send({
        ok: true,
        subscription: outcome.subscription,
        beforeEnd: outcome.audit.beforePeriodEnd,
        afterEnd: outcome.audit.afterPeriodEnd,
      });
    } catch (err) {
      if (err instanceof SubscriptionNotFoundError) {
        return reply.status(404).send({ code: 'subscription_not_found', message: 'Subscription not found.' });
      }
      if (err instanceof PaidRowNotExtendableError) {
        return reply.status(409).send({
          code: 'PAID_ROW_NOT_EXTENDABLE',
          message: 'Paid subscription row cannot be extended.',
          reason: 'PAID_ROW_NOT_EXTENDABLE',
        });
      }
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin subscription extend error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_extend_subscription', message: 'Failed to extend subscription.' });
    }
  });

  // GET /retention —— 留存队列（只读）
  fastify.get('/retention', async (_req, reply) => {
    try { const rows = await prisma.retentionCohort.findMany({ orderBy: { cohort: 'desc' }, take: 200 });
      return reply.send({ items: rows.map((r) => ({ id: r.id, cohort: r.cohort, d1: r.d1, d7: r.d7, d30: r.d30 })), total: rows.length });
    } catch (err) { const m = err instanceof Error ? err.message : 'Unknown'; Logger.error(`Admin retention error: ${m}`); return reply.status(500).send({ code: 'failed_to_load_retention', message: 'Failed.' }); }
  });

  // GET /push-tasks —— 触达推送（只读）
  fastify.get('/push-tasks', async (_req, reply) => {
    try { const rows = await prisma.pushTask.findMany({ orderBy: { id: 'desc' }, take: 200 });
      return reply.send({ items: rows.map((p) => ({ id: p.id, title: p.title, target: p.target ?? '—', status: p.status, at: p.sentAt ? new Date(Number(p.sentAt)).toISOString().slice(0, 16).replace('T', ' ') : '—' })), total: rows.length });
    } catch (err) { const m = err instanceof Error ? err.message : 'Unknown'; Logger.error(`Admin push error: ${m}`); return reply.status(500).send({ code: 'failed_to_load_push', message: 'Failed.' }); }
  });

  // GET /auto-discounts —— 自动折扣（只读）
  fastify.get('/auto-discounts', async (_req, reply) => {
    try { const rows = await prisma.autoDiscount.findMany({ orderBy: { id: 'desc' }, take: 200 });
      return reply.send({ items: rows.map((d) => ({ id: d.id, name: d.name, condition: d.condition, off: d.off, active: d.active && parseStoredAutoDiscountFields(d) !== null })), total: rows.length });
    } catch (err) { const m = err instanceof Error ? err.message : 'Unknown'; Logger.error(`Admin auto-discount error: ${m}`); return reply.status(500).send({ code: 'failed_to_load_auto_discount', message: 'Failed.' }); }
  });

  // GET /experiments —— A/B 实验（只读）
  fastify.get('/experiments', async (_req, reply) => {
    try { const rows = await prisma.experiment.findMany({ orderBy: { id: 'desc' }, take: 200 });
      return reply.send({ items: rows.map((e) => ({ id: e.id, name: e.name, hypothesis: e.hypothesis, status: e.status, lift: e.lift ?? '—' })), total: rows.length });
    } catch (err) { const m = err instanceof Error ? err.message : 'Unknown'; Logger.error(`Admin experiment error: ${m}`); return reply.status(500).send({ code: 'failed_to_load_experiments', message: 'Failed.' }); }
  });

  // GET /export-tasks —— 导出任务（只读）
  fastify.get('/export-tasks', async (_req, reply) => {
    try { const rows = await prisma.exportTask.findMany({ select: { id:true,kind:true,scope:true,status:true,createdAt:true }, orderBy: { id: 'desc' }, take: 200 });
      return reply.send({ items: rows.map((e) => ({ id: e.id, kind: e.kind, scope: e.scope ?? '—', status: e.status === 'done' && Number(e.createdAt) <= Date.now() - 86_400_000 ? 'expired' : e.status, at: new Date(Number(e.createdAt)).toISOString().slice(0, 16).replace('T', ' ') })), total: rows.length });
    } catch (err) { const m = err instanceof Error ? err.message : 'Unknown'; Logger.error(`Admin export error: ${m}`); return reply.status(500).send({ code: 'failed_to_load_exports', message: 'Failed.' }); }
  });

  // GET /campaigns —— 营销活动（只读）
  fastify.get('/campaigns', async (_req, reply) => {
    try {
      const rows = await prisma.campaign.findMany({ orderBy: { id: 'desc' }, take: 200 });
      return reply.send({ items: rows.map((c) => ({ id: c.id, name: c.name, type: c.type, status: c.status, discount: c.discount ?? '—' })), total: rows.length });
    } catch (err) { const m = err instanceof Error ? err.message : 'Unknown'; Logger.error(`Admin campaigns error: ${m}`); return reply.status(500).send({ code: 'failed_to_load_campaigns', message: 'Failed to load campaigns.' }); }
  });

  // GET /moderation —— 内容审核队列（只读）
  fastify.get('/moderation', async (_req, reply) => {
    try {
      const rows = await prisma.moderationItem.findMany({ orderBy: { id: 'desc' }, take: 200 });
      return reply.send({ items: rows.map((m) => ({ id: m.id, item: m.item, author: m.author ?? '—', kind: m.kind, status: m.status, at: new Date(Number(m.createdAt)).toISOString().slice(0, 16).replace('T', ' ') })), total: rows.length });
    } catch (err) { const m = err instanceof Error ? err.message : 'Unknown'; Logger.error(`Admin moderation error: ${m}`); return reply.status(500).send({ code: 'failed_to_load_moderation', message: 'Failed to load moderation.' }); }
  });

  // GET /rate-limit-hits —— 限流记录（只读）
  fastify.get('/rate-limit-hits', async (_req, reply) => {
    try {
      const rows = await prisma.rateLimitHit.findMany({ orderBy: { id: 'desc' }, take: 200 });
      return reply.send({ items: rows.map((r) => ({ id: r.id, endpoint: r.endpoint, limit: r.limitVal, hits: r.hits, at: new Date(Number(r.at)).toISOString().slice(0, 16).replace('T', ' ') })), total: rows.length });
    } catch (err) { const m = err instanceof Error ? err.message : 'Unknown'; Logger.error(`Admin rate-limit error: ${m}`); return reply.status(500).send({ code: 'failed_to_load_rate_limit', message: 'Failed to load rate-limit hits.' }); }
  });

  // GET /feedback —— 帮助反馈队列（只读）
  fastify.get('/feedback', async (_req, reply) => {
    try {
      const rows = await prisma.feedback.findMany({ orderBy: { id: 'desc' }, take: 200 });
      const formatAt = (epochMs: bigint): string =>
        new Date(Number(epochMs)).toISOString().slice(0, 16).replace('T', ' ');
      return reply.send({
        items: rows.map((f) => ({
          id: f.id,
          title: f.title,
          detail: f.detail,
          kind: f.kind,
          status: f.status,
          user: f.userId !== null ? String(f.userId) : '—',
          appVersion: f.appVersion,
          platform: f.platform,
          replyNote: f.replyNote,
          at: formatAt(f.createdAt),
          updatedAt: Number(f.updatedAt) > 0 ? formatAt(f.updatedAt) : null,
        })),
        total: rows.length,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin feedback error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_feedback', message: 'Failed to load feedback.' });
    }
  });

  // GET /audit-logs —— 数据活动记录（operation 元数据投影，只读，不碰加密 payload）
  fastify.get('/audit-logs', async (_req, reply) => {
    try {
      const rows = await prisma.operation.findMany({
        select: { id: true, userId: true, actionType: true, entityType: true, entityId: true, receivedAt: true },
        orderBy: { receivedAt: 'desc' },
        take: 200,
      });
      return reply.send({
        items: rows.map((o) => ({
          id: o.id,
          at: o.receivedAt !== null ? new Date(Number(o.receivedAt)).toISOString().slice(0, 16).replace('T', ' ') : '—',
          actor: String(o.userId),
          action: o.actionType,
          target: o.entityType + (o.entityId ? `#${o.entityId}` : ''),
        })),
        total: rows.length,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin audit-logs error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_audit_logs', message: 'Failed to load audit logs.' });
    }
  });

  // GET /blocklist —— 黑名单（当前锁定 / 多次失败登录的账号），只读
  fastify.get('/blocklist', async (_req, reply) => {
    try {
      const now = BigInt(Date.now());
      const rows = await prisma.user.findMany({
        where: { OR: [{ lockedUntil: { gt: now } }, { failedLoginAttempts: { gte: 5 } }] },
        select: { id: true, email: true, lockedUntil: true, failedLoginAttempts: true },
        orderBy: { id: 'desc' },
        take: 200,
      });
      return reply.send({
        items: rows.map((u) => ({
          id: u.id,
          user: u.email,
          reason: u.lockedUntil !== null && u.lockedUntil > now ? 'login_locked' : 'failed_attempts',
          at: u.lockedUntil !== null ? new Date(Number(u.lockedUntil)).toISOString().slice(0, 10) : '—',
        })),
        total: rows.length,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin blocklist error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_blocklist', message: 'Failed to load blocklist.' });
    }
  });

  // GET /subscriptions/expiring —— 30 天内到期的订阅（只读）
  fastify.get('/subscriptions/expiring', async (_req, reply) => {
    try {
      const now = BigInt(Date.now());
      const in30d = BigInt(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const rows = await prisma.subscription.findMany({
        where: { currentPeriodEnd: { gte: now, lte: in30d } },
        select: { id: true, userId: true, priceId: true, grants: true, currentPeriodEnd: true, user: { select: { email: true } } },
        orderBy: { currentPeriodEnd: 'asc' },
        take: 200,
      });
      return reply.send({
        items: rows.map((s) => {
          const end = s.currentPeriodEnd !== null ? Number(s.currentPeriodEnd) : 0;
          return {
            id: s.id,
            user: s.user?.email ?? String(s.userId),
            plan: s.priceId ?? (s.grants.length > 0 ? s.grants.join(',') : '—'),
            expiresAt: end > 0 ? new Date(end).toISOString().slice(0, 10) : '—',
            daysLeft: end > 0 ? Math.max(0, Math.ceil((end - Date.now()) / (24 * 60 * 60 * 1000))) : 0,
          };
        }),
        total: rows.length,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin expiring error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_expiring', message: 'Failed to load expiring subscriptions.' });
    }
  });

  fastify.get('/orders', async (req, reply) => {
    const parsed = OrderListQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ code: 'invalid_query_parameters', message: 'Invalid query parameters.' });
    const { take, skip } = pageParams(parsed.data);
    const { q, status } = parsed.data;
    const numeric = q === undefined || q === '' ? null : numericQuery(q);

    // `q` 一次匹配三个地方：订单号包含、纯数字时的 userId 精确、用户邮箱包含。
    // 运营手里拿着的东西不一定是哪一种（工单里经常只贴一个订单号或一段邮箱）。
    const where = {
      ...(q === undefined || q === ''
        ? {}
        : {
            OR: [
              { outTradeNo: { contains: q, mode: 'insensitive' as const } },
              ...(numeric === null ? [] : [{ userId: numeric }]),
              { user: { email: { contains: q, mode: 'insensitive' as const } } },
            ],
          }),
      ...(status === undefined ? {} : { status }),
    };

    try {
      const [total, rows] = await Promise.all([
        prisma.checkoutOrder.count({ where }),
        prisma.checkoutOrder.findMany({
          where,
          select: {
            id: true,
            outTradeNo: true,
            userId: true,
            provider: true,
            priceId: true,
            currency: true,
            region: true,
            originalAmountMinor: true,
            discountMinor: true,
            finalAmountMinor: true,
            status: true,
            createdAt: true,
            paidAt: true,
            user: { select: { email: true } },
          },
          orderBy: { id: 'desc' },
          take,
          skip,
        }),
      ]);

      return reply.send({
        items: rows.map((o) => ({
          id: o.id,
          outTradeNo: o.outTradeNo,
          userId: o.userId,
          email: o.user.email,
          provider: o.provider,
          priceId: o.priceId,
          currency: o.currency,
          region: o.region,
          originalAmountMinor: o.originalAmountMinor,
          discountMinor: o.discountMinor,
          finalAmountMinor: o.finalAmountMinor,
          status: o.status,
          createdAt: toMsRequired(o.createdAt),
          paidAt: toMs(o.paidAt),
        })),
        total,
        limit: take,
        offset: skip,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin orders error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_orders', message: 'Failed to load orders.' });
    }
  });

  fastify.get('/coupons', async (req, reply) => {
    const parsed = PageQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ code: 'invalid_query_parameters', message: 'Invalid query parameters.' });
    const { take, skip } = pageParams(parsed.data);

    try {
      const [total, rows] = await Promise.all([
        prisma.coupon.count(),
        prisma.coupon.findMany({
          select: {
            id: true,
            code: true,
            name: true,
            kind: true,
            percentOffBp: true,
            amountOffMinor: true,
            currency: true,
            enabled: true,
            validFrom: true,
            validUntil: true,
            maxRedemptions: true,
            // 核销数用 `_count` 数，不把核销行本身拉出来（那是另一张会长的表）。
            _count: { select: { redemptions: true } },
          },
          orderBy: { createdAt: 'desc' },
          take,
          skip,
        }),
      ]);

      return reply.send({
        items: rows.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
          kind: c.kind,
          percentOffBp: c.percentOffBp,
          amountOffMinor: c.amountOffMinor,
          currency: c.currency,
          enabled: c.enabled,
          validFrom: toMsRequired(c.validFrom),
          validUntil: toMs(c.validUntil),
          maxRedemptions: c.maxRedemptions,
          redemptions: c._count.redemptions,
        })),
        total,
        limit: take,
        offset: skip,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin coupons error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_coupons', message: 'Failed to load coupons.' });
    }
  });

  fastify.get('/invites', async (req, reply) => {
    const parsed = PageQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ code: 'invalid_query_parameters', message: 'Invalid query parameters.' });
    const { take, skip } = pageParams(parsed.data);

    try {
      const [referralsTotal, codesTotal, codes, referrals] = await Promise.all([
        prisma.referral.count(),
        prisma.inviteCode.count(),
        prisma.inviteCode.findMany({
          select: {
            id: true,
            code: true,
            disabled: true,
            createdAt: true,
            userId: true,
            user: { select: { email: true } },
          },
          orderBy: { id: 'desc' },
          take,
          skip,
        }),
        prisma.referral.findMany({
          select: {
            id: true,
            code: true,
            createdAt: true,
            activatedAt: true,
            rewardDays: true,
            rewardedAt: true,
            inviter: { select: { id: true, email: true } },
            invitee: { select: { id: true, email: true } },
          },
          orderBy: { id: 'desc' },
          take,
          skip,
        }),
      ]);

      return reply.send({
        codes: {
          items: codes.map((c) => ({
            id: c.id,
            code: c.code,
            disabled: c.disabled,
            createdAt: toMsRequired(c.createdAt),
            userId: c.userId,
            email: c.user.email,
          })),
          total: codesTotal,
          limit: take,
          offset: skip,
        },
        referrals: {
          items: referrals.map((r) => ({
            id: r.id,
            code: r.code,
            createdAt: toMsRequired(r.createdAt),
            activatedAt: toMs(r.activatedAt),
            rewardDays: r.rewardDays,
            rewardedAt: toMs(r.rewardedAt),
            inviter: r.inviter,
            invitee: r.invitee,
          })),
          total: referralsTotal,
          limit: take,
          offset: skip,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin invites error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_invites', message: 'Failed to load invites.' });
    }
  });

  // ── 调休/补班（公共事实的唯一写入口）。W4b，定性见 ADR-0052 ─────────
  //
  // 🔴 这三条路由是这个服务端上**唯一**能写"会下发给所有人的内容"的地方，
  //    所以它们继承上面那个插件级闸门（`addHook('preHandler', requireAdmin)`）。
  //    闸门挂在这个文件里而不是 `admin.middleware.ts` —— 那个文件只有 `requireAdmin`
  //    的**定义**；把注册当挂载等于没挂（工单原句就是这么写的，实测纠正过）。
  //
  //    为什么这件事值得单独一句：公共事实的**读**面是匿名的
  //   （`GET /api/holiday-adjustments`），而**写**面是全后台权限最高的一组。
  //    两者路径只差一个前缀（`/api/` vs `/api/admin/`），一个漏掉鉴权的复制粘贴
  //    就会把"任何人可改国务院公告"变成一个 200。
  fastify.get('/holiday-adjustments', async (_req, reply) => {
    try {
      // 🔴 与公开那条读**同一次换算**（`fetchYearRows`），只是出参多了元信息。
      return reply.send(await listHolidayAdjustmentYearsForAdmin());
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin holiday adjustments error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_holiday_adjustments', message: 'Failed to load holiday adjustments.' });
    }
  });

  fastify.put('/holiday-adjustments/years', async (req, reply) => {
    // 判据③的**实际载体**：非法日期 / `isOffDay` 不是布尔 ⇒ 400 + 逐字段原因。
    // ⚠️ 校验入口只有 `parseHolidayYearPut` 这一个（它包着契约里那份
    //    `holidayYearPutSchema`）。在 handler 里另写一份 zod 就是 §3.5 那条
    //    "同一个判断抄两遍"，而两遍的区别会表现为"HTTP 收了、CLI 拒了"。
    const parsed = parseHolidayYearPut(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        code: 'invalid_holiday_adjustment_year',
        message: 'Invalid holiday adjustment year.',
        // 逐字段回给运营看。**不含**任何用户数据 —— 这里根本没有用户数据可泄，
        // 而把 `issues` 原样返回是 zod 的默认形状，改写成"人类可读"要一套映射、
        // 一套映射就会漂。
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
    }

    // 操作者邮箱：`updatedBy` 是审计事实。`requireAdmin` 只查了 `isAdmin`
    //（它不必读 email），所以这里补一次按主键的 `findUnique` ——
    // 写一年一次，这次查询不是热路径。
    const actor = await prisma.user.findUnique({
      where: { id: getAuthUser(req).userId },
      select: { email: true },
    });

    try {
      await replaceHolidayAdjustmentYear({
        year: parsed.data.year,
        papers: parsed.data.papers,
        note: parsed.data.note ?? null,
        days: parsed.data.days,
        updatedAt: Date.now(),
        updatedBy: actor?.email ?? null,
      });
    } catch (err) {
      // 🔴 走到了这里说明**契约层放过、库层拒了** —— 两层校验的并集漏了一格。
      // 不能报 500 就当没事：500 会让运营以为"服务坏了，等等再试"，
      // 而那一条数据永远进不去。报 400 + 把原始信息记进日志（日志是唯一能
      // 指出"哪一层该补一条 CHECK"的地方）。
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(
        `Admin holiday adjustment PUT rejected by the database (zod accepted it): ${message}`,
      );
      return reply.status(400).send({ code: 'rejected_by_database_constraints', message: 'Rejected by database constraints.', rejectedBy: 'database' });
    }

    recordAdminAudit({
      actorUserId: getAuthUser(req).userId,
      action: 'holiday_adjustment.put',
      resource: 'holiday_adjustment_year',
      resourceId: String(parsed.data.year),
      diffJson: {
        year: parsed.data.year,
        dayCount: parsed.data.days.length,
        paperCount: parsed.data.papers.length,
      },
    });

    // 🔴 判据②：`papers` 随数据入库且**能回显**。回显在 PUT 的响应里也给一份，
    //    是为了让"提交了 3 条出处、界面只显示 2 条"这种丢法当场可见 ——
    //    只让运营去刷列表的话，丢一行与列表坏了分不开。
    return reply.send({
      ok: true,
      year: parsed.data.year,
      papers: parsed.data.papers,
      dayCount: parsed.data.days.length,
    });
  });

  fastify.delete('/holiday-adjustments/years', async (req, reply) => {
    // 年份走查询串而不是 `/years/:year` —— 与 PUT 同一口径，理由见契约里
    // `HOLIDAY_ADJUSTMENT_PATHS.adminDelete` 那段（两个来源 = 一条必须额外写的守卫）。
    const parsed = holidayAdjustmentAdminDeleteQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ code: 'invalid_query_parameters', message: 'Invalid query parameters.' });

    const deleted = await deleteHolidayAdjustmentYear(parsed.data.year);
    recordAdminAudit({
      actorUserId: getAuthUser(req).userId,
      action: 'holiday_adjustment.delete',
      resource: 'holiday_adjustment_year',
      resourceId: String(parsed.data.year),
      diffJson: { year: parsed.data.year, deleted },
    });
    // 0 = 那一年本来就没录过。**这是幂等成功**，不是 404：
    // "撤销一次录入"重复执行一次没有副作用，而把它报成错误会让运营以为没撤销掉。
    return reply.send({ ok: true, year: parsed.data.year, deleted });
  });

  // ── 退款（ADR-0053） ─────────────────────────────────────────────
  //
  // 🔴 这三条是**动钱**的入口，所以它们的设计前提与上面那些"改配置"的路由不同：
  // 每一个失败模式都必须留下一个**可举证的状态**，而不是一个 HTTP 码。
  // 具体说：批准之后如果通道拒了，响应是 200 + `status:'failed'`，
  // 不是 500 —— 因为"批准"这个决定**已经成立并落库**了，报 500 会让运营
  // 以为什么都没发生而再点一次，而那一次点下去是**第二次向通道发起退款**。
  //
  // ⚠️ ADR-0038 当年把"退款"列在后台范围**之外**，理由是那时没有任何支付通道。
  // 通道接通之后这一项由 ADR-0053 修订；本文件不重述那份理由。

  const refundRequestSchema = z.object({
    orderId: z.number().int().positive(),
    note: z.string().trim().min(1).max(500).optional(),
    // 🔴 跳过时间窗的唯一开关。它**必须**配一句理由（下面的 refine），
    // 因为一次没有理由的例外批准在事后与"运营手滑"无法区分。
    operatorApproved: z.boolean().optional(),
  }).refine(
    (value) => value.operatorApproved !== true || (value.note !== undefined && value.note.length > 0),
    { message: 'operatorApproved requires a non-empty note', path: ['note'] },
  );

  const refundDecisionSchema = z.object({
    note: z.string().trim().min(1).max(500),
  });

  const adminActor = async (userId: number): Promise<string> => `admin:${userId}`;

  fastify.get('/refunds', async (req, reply) => {
    const query = z
      .object({
        userId: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().positive().max(200).optional(),
      })
      .safeParse(req.query);
    if (!query.success) return reply.status(400).send({ code: 'invalid_query_parameters', message: 'Invalid query parameters.' });

    try {
      const refunds = await listRefunds(createPrismaSqlExecutor(prisma), {
        userId: query.data.userId,
        limit: query.data.limit,
      });
      return reply.send({ refunds });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin refunds list error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_refunds', message: 'Failed to load refunds.' });
    }
  });

  fastify.post('/refunds', async (req, reply) => {
    const parsed = refundRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        code: 'invalid_refund_request',
        message: 'Invalid refund request.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const actor = await adminActor(getAuthUser(req).userId);

    try {
      const result = await requestRefund(createPrismaSqlExecutor(prisma), {
        orderId: parsed.data.orderId,
        actor,
        note: parsed.data.note,
        operatorApproved: parsed.data.operatorApproved,
        now: Date.now(),
      });

      if (result.outcome === 'not-found') {
        return reply.status(404).send({ code: 'order_not_found', message: 'Order not found.' });
      }
      if (result.outcome === 'denied') {
        // 🔴 409 而不是 400：请求本身是**合法的**，被拒的是那一单当前的状态
        // （过期、已退过、不是收银台的单）。把状态冲突报成"你传错了"，
        // 运营会去改参数重试，而改参数永远改不动"这笔已经过了 7 天"。
        return reply.status(409).send({ code: 'refund_not_allowed', message: 'Refund not allowed.', reason: result.reason });
      }
      return reply.status(201).send({ ok: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin refund request error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_create_refund', message: 'Failed to create refund.' });
    }
  });

  fastify.post('/refunds/:id/approve', async (req, reply) => {
    const params = req.params as { id?: string };
    const id = z.coerce.number().int().positive().safeParse(params.id);
    const body = refundDecisionSchema.safeParse(req.body);
    if (!id.success || !body.success) {
      return reply.status(400).send({ code: 'invalid_refund_approval', message: 'Invalid refund approval.' });
    }
    const actor = await adminActor(getAuthUser(req).userId);
    const sql = createPrismaSqlExecutor(prisma);

    const decided = await decideRefund(sql, {
      refundId: id.data,
      decision: 'approve',
      actor,
      note: body.data.note,
      now: Date.now(),
    });
    if (decided.outcome === 'not-found') return reply.status(404).send({ code: 'refund_not_found', message: 'Refund not found.' });
    if (decided.outcome === 'not-decidable') {
      // 🔴 409 一律带 `reason` 这个**机器码**：`error` 是给人读的散文，而界面要按码选措辞。
      // 后台那一片拿不到码就只能说"状态冲突"，运营分不清"这条已经决定过了"与"这一单过期了"
      // （ADR-0053 §5 第 11 条）。
      return reply.status(409).send({
        code: 'refund_already_decided_or_finished',
        message: 'Refund already decided or finished.',
        reason: 'NOT_DECIDABLE',
      });
    }

    const channel = await refundChannelOf(sql, id.data);
    if (channel === null) return reply.status(404).send({ code: 'refund_not_found', message: 'Refund not found.' });
    const adapter = createBillingAdapterRegistry(options.adapters ?? []).get(channel.provider);
    if (adapter === undefined) {
      // 订单写着某个 provider，而这台实例**没有**注册它 —— 换过支付商的形状。
      // 如实报 409：批准已经落库，钱没动，等运营把旧通道接回来或改走人工。
      return reply.status(409).send({
        ok: true,
        status: 'approved',
        channel: 'unavailable',
        error: 'Refund provider is not registered on this instance.',
        reason: 'REFUND_PROVIDER_NOT_REGISTERED',
      });
    }

    const submitted = await submitRefundToChannel(sql, {
      refundId: id.data,
      adapter,
      now: Date.now(),
    });
    // 🔴 200 而不是 502：`approved` 这个决定已经成立，通道失败是**下一步**的事实，
    // 它已经如实落在 `refunds.status='failed'` + 审计里。
    return reply.send({ ok: true, ...submitted });
  });

  fastify.post('/refunds/:id/reject', async (req, reply) => {
    const params = req.params as { id?: string };
    const id = z.coerce.number().int().positive().safeParse(params.id);
    const body = refundDecisionSchema.safeParse(req.body);
    if (!id.success || !body.success) {
      return reply.status(400).send({ code: 'invalid_refund_rejection', message: 'Invalid refund rejection.' });
    }

    const decided = await decideRefund(createPrismaSqlExecutor(prisma), {
      refundId: id.data,
      decision: 'reject',
      actor: await adminActor(getAuthUser(req).userId),
      note: body.data.note,
      now: Date.now(),
    });
    if (decided.outcome === 'not-found') return reply.status(404).send({ code: 'refund_not_found', message: 'Refund not found.' });
    if (decided.outcome === 'not-decidable') {
      // 与 approve 那条同一码、同一理由：界面要能区分"这条已经决定过了"与别的状态冲突。
      return reply.status(409).send({
        code: 'refund_already_decided_or_finished',
        message: 'Refund already decided or finished.',
        reason: 'NOT_DECIDABLE',
      });
    }
    // 拒绝**不碰钱也不碰权益** —— 它是这条流程里唯一"什么都不发生"的出口，
    // 所以响应里如实只带状态，不带任何金额或到期日字段。
    return reply.send({ ok: true, ...decided });
  });

  /* ── 营收看板（只读聚合）───────────────────────────────────────
   *
   * 这是后台里**唯一一处把订单行折成数字**的地方，所以它服务的领域就是
   * "这台部署上收了多少、退了多少"。它**不新造任何事实**：
   *
   *   · 进账 = `checkout_orders.paid_at` 非空的那些行，金额取 `final_amount_minor`
   *     （实付，不是标价 —— 用券的那一单按标价计会让看板与对账差一张券）；
   *   · 退款 = `refunds.refunded_at` 非空的那些行。
   *
   * 🔴 退款那一格用的谓词是 `refunded_at IS NOT NULL`，**不是** `status='success'`。
   *   schema 上那条双向 CHECK 让两者此刻等价，但"钱真的出去了"这个事实的载体
   *   是那一列（见 `billing/refund-store.ts` 文件头对 `refunds_success_needs_refunded_at`
   *   的说明）。按状态取，是在读一个**关于**事实的字段，而不是事实本身。
   *
   * 🔴 混币求和是一个"错得很像真的"数字，所以**逐币种各算各的**，
   *   响应里没有任何一个"总计金额"。要跨币种只能比数量，不能比钱。
   *
   * ⚠️ 日界由调用方给的 `offsetMinutes` 裁。这台服务器跑 UTC，而"今天收了多少"
   *   是运营者本地那个日子的问题：不裁的话，北京时间凌晨 0–8 点的进账会算到昨天。
   *   默认 0（UTC）而不是猜一个 —— 界面把自己那个时区的偏移传进来。
   */
  const DAY_MS = 86_400_000;

  const RevenueQuerySchema = z.object({
    days: z.coerce.number().int().min(7).max(365).default(90),
    offsetMinutes: z.coerce.number().int().min(-14 * 60).max(14 * 60).default(0),
  });

  fastify.get('/revenue', async (req, reply) => {
    const query = RevenueQuerySchema.safeParse(req.query);
    if (!query.success) {
      return reply.status(400).send({ code: 'bad_request', message: 'Invalid revenue query.' });
    }
    const { days, offsetMinutes } = query.data;
    const offsetMs = offsetMinutes * 60_000;

    // 先在"运营者的本地时间轴"上取整日边界，再减回偏移换成本机 epoch 毫秒。
    // 反过来做（先裁 UTC 再挪）会在负偏移上取错格子。
    const localNow = Date.now() + offsetMs;
    const localTodayStart = Math.floor(localNow / DAY_MS) * DAY_MS;
    const localWindowStart = localTodayStart - (days - 1) * DAY_MS;
    const fromMs = localWindowStart - offsetMs;
    // 右开边界 = 本地"明天零点"，于是今天这一格是完整的一天（含此刻之后的进账）。
    const toMs = localTodayStart + DAY_MS - offsetMs;

    const [paidRows, refundRows] = await Promise.all([
      prisma.checkoutOrder.findMany({
        where: { paidAt: { not: null, gte: BigInt(fromMs), lt: BigInt(toMs) } },
        select: { paidAt: true, currency: true, finalAmountMinor: true },
      }),
      prisma.refund.findMany({
        where: { refundedAt: { not: null, gte: BigInt(fromMs), lt: BigInt(toMs) } },
        select: { refundedAt: true, currency: true, amountMinor: true },
      }),
    ]);

    /** 一条 epoch 毫秒 → 它所在那个**本地日**的 dayMs（值仍是本机 epoch 毫秒）。 */
    const dayBucket = (valueMs: number): number =>
      Math.floor((valueMs + offsetMs) / DAY_MS) * DAY_MS - offsetMs;

    interface Cell {
      dayMs: number;
      currency: string;
      paidMinor: number;
      refundedMinor: number;
      paidOrders: number;
      refundedOrders: number;
    }
    const cells = new Map<string, Cell>();
    const cellAt = (dayMs: number, currency: string): Cell => {
      const key = `${String(dayMs)}|${currency}`;
      const existing = cells.get(key);
      if (existing !== undefined) return existing;
      const created: Cell = {
        dayMs,
        currency,
        paidMinor: 0,
        refundedMinor: 0,
        paidOrders: 0,
        refundedOrders: 0,
      };
      cells.set(key, created);
      return created;
    };

    for (const row of paidRows) {
      if (row.paidAt === null) continue; // `where` 已经排除，这一格是给类型的那个 null。
      const cell = cellAt(dayBucket(Number(row.paidAt)), row.currency);
      cell.paidMinor += row.finalAmountMinor;
      cell.paidOrders += 1;
    }
    for (const row of refundRows) {
      if (row.refundedAt === null) continue;
      const cell = cellAt(dayBucket(Number(row.refundedAt)), row.currency);
      cell.refundedMinor += row.amountMinor;
      cell.refundedOrders += 1;
    }

    // 出现过的币种（按字母序，响应要可重放）。
    // ⚠️ `[...cells.values()].map(...)` 而不是 `cells.values().map(...)`：后者是
    //    **迭代器助手**（Node 22 运行时支持），但本仓 server 的 `tsc` 目标/lib 不含它
    //    ⇒ `pnpm -r build` 在 `Property 'map' does not exist on type 'MapIterator<Cell>'`
    //    上停住，连带挡住 `reinstall:all` 的第 0 步（2026-10-24 实测）。展开成数组语义等价。
    const currencies = [...new Set([...cells.values()].map((cell) => cell.currency))].sort();

    // 🔴 **每一天都发一个点**，包括零。只发非零日的话，界面上"3 月 5 日"和
    // "3 月 6 日"之间那根没画出来的柱子会被读成"那天没人付钱"，而它其实
    // 只是**没被列出来** —— 零与缺席在两处界面上长得一样，含义完全不同。
    const series = currencies.map((currency) => {
      const points: { dayMs: number; paidMinor: number; refundedMinor: number; paidOrders: number; refundedOrders: number }[] = [];
      for (let i = 0; i < days; i += 1) {
        const dayMs = localWindowStart + i * DAY_MS - offsetMs;
        const cell = cells.get(`${String(dayMs)}|${currency}`);
        points.push({
          dayMs,
          paidMinor: cell?.paidMinor ?? 0,
          refundedMinor: cell?.refundedMinor ?? 0,
          paidOrders: cell?.paidOrders ?? 0,
          refundedOrders: cell?.refundedOrders ?? 0,
        });
      }
      return {
        currency,
        totalPaidMinor: points.reduce((sum, point) => sum + point.paidMinor, 0),
        totalRefundedMinor: points.reduce((sum, point) => sum + point.refundedMinor, 0),
        // 🔴 净收入在**这里**折，不在界面折。"哪些退款算进这一格"是一个业务判定
        // （只有 `refunded_at` 非空的算），让界面自己减一次就是第二套标准 ——
        // 两处的差会表现为"看板与对账差一笔"，而没人知道是哪一侧错了。
        totalNetMinor: points.reduce(
          (sum, point) => sum + point.paidMinor - point.refundedMinor,
          0,
        ),
        totalPaidOrders: points.reduce((sum, point) => sum + point.paidOrders, 0),
        totalRefundedOrders: points.reduce((sum, point) => sum + point.refundedOrders, 0),
        points,
      };
    });

    return reply.send({
      window: { days, offsetMinutes, fromMs, toMs },
      series,
    });
  });

  /* ── 运营公告（写面）──────────────────────────────────────────
   *
   * 定性见 [`docs/adr/0075`](../../../docs/adr/0075-announcements-are-a-content-channel.md)。
   * 三条路由都**不写 `preHandler`** —— 它们继承上面那个插件级 `requireAdmin`
   * （那一条结构性保证：新增路由忘了鉴权是不可能的）。
   *
   * 🔴 时刻是**浏览器算好的 epoch 毫秒**，不是服务端解析的日期串。
   *   `datetime-local` 那个控件给的是"运营者墙上时钟的 10:00"，而这台服务器在 UTC。
   *   服务端 `Date.parse` 一个不带时区的串会按服务器时区解释 ⇒ 差几个小时，
   *   表现是"我说今晚 10 点挂出来，结果 2 点才出现"。换算属于设备本地事实，
   *   所以它住在客户端；这里只收一个数。
   *
   * ⚠️ 这里**不判**"这条该不该发"。有效期、词表、长度都在下面那一道 `safeParse`
   *   与 store 里；界面那一侧多判一次就是第二套标准。
   */
  const AnnouncementPublishSchema = z.object({
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(2_000),
    level: z.enum(ANNOUNCEMENT_LEVELS),
    publishedAtMs: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    // 不给 = 不过期。给的话必须晚于生效时刻（一条"已经结束了"的公告是一个操作失误，
    // 而不是一个合法状态 —— 那种情况该做的是不发）。
    expiresAtMs: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  });

  fastify.get('/announcements', async (_req, reply) => {
    const now = Date.now();
    const announcements = await listAllAnnouncements();
    // 后台这一侧**多给一格 `createdBy`**：运营要知道是谁发的。
    // 用户侧那条读面故意不给（见 `announcements/announcement.routes.ts` 的投影注释）。
    //
    // 🔴 `state` 是**服务端算的**（`announcementStateAt`），界面不许自己比时间戳 ——
    // 那会造出第二个裁决者，而它的症状是"运营以为已经下架了，用户还看得见"。
    return reply.send({
      now,
      announcements: announcements.map((item) => ({
        ...item,
        state: announcementStateAt(item, now),
      })),
    });
  });

  fastify.post('/announcements', async (req, reply) => {
    const body = AnnouncementPublishSchema.safeParse(req.body);
    if (!body.success) {
      return reply.status(400).send({ code: 'bad_request', message: 'Invalid announcement payload.' });
    }
    const publishedAt = body.data.publishedAtMs;
    const expiresAt = body.data.expiresAtMs;
    if (expiresAt !== undefined && expiresAt <= publishedAt) {
      return reply.status(400).send({
        code: 'bad_request',
        message: 'Invalid announcement payload.',
        reason: 'EXPIRES_BEFORE_PUBLISH',
      });
    }
    const created = await publishAnnouncement(
      {
        title: body.data.title,
        body: body.data.body,
        level: body.data.level,
        publishedAt,
        expiresAt: expiresAt ?? null,
      },
      getAuthUser(req).userId,
      Date.now(),
    );
    recordAdminAudit({
      actorUserId: getAuthUser(req).userId,
      action: 'announcement.publish',
      resource: 'announcement',
      resourceId: String(created.id),
      diffJson: {
        level: created.level,
        publishedAt: created.publishedAt,
        expiresAt: created.expiresAt,
      },
    });
    return reply.send({ ok: true, announcement: created });
  });

  const AnnouncementIdParam = z.object({ id: z.coerce.number().int().positive() });

  fastify.delete('/announcements/:id', async (req, reply) => {
    const id = AnnouncementIdParam.safeParse(req.params);
    if (!id.success) return reply.status(400).send({ code: 'bad_request', message: 'Invalid announcement id.' });
    const withdrawn = await withdrawAnnouncement(id.data.id);
    if (!withdrawn) {
      // 与退款那几条同一立场：**"它已经不在了"不是一句"已完成"**。
      // 把 0 行折成成功，界面就会对一个没发生过的动作点头。
      return reply.status(404).send({ code: 'announcement_not_found', message: 'Announcement not found.' });
    }
    recordAdminAudit({
      actorUserId: getAuthUser(req).userId,
      action: 'announcement.withdraw',
      resource: 'announcement',
      resourceId: String(id.data.id),
    });
    return reply.send({ ok: true, withdrawn: true });
  });

  // ── 订阅发放（ADR-0076）────────────────────────────────────────────
  /**
   * 后台的三种发放动作。
   *
   * 🔴 载荷是 `strictObject`：多一个键就 400。这条形状**就是**"客户端发不出 `grants`"
   * 这件事的实现 —— 能力只能从 `price-book.ts` 的 `grantsForSku` 派生（ADR-0076 §3.3）。
   * 把它写成普通 `z.object` 也照样能跑，但那扇门就只是"暂时没人走进来"。
   */
  const GrantSkuSchema = z.string().trim().min(1).max(100);
  const GrantReasonSchema = z.string().trim().min(1).max(500);
  const GrantUserIdSchema = z.coerce.number().int().positive();

  const GrantBodySchema = z.strictObject({
    userId: GrantUserIdSchema,
    sku: GrantSkuSchema,
    // 上下界在 store 里**也**判了一遍（`assertGrantDays`）：这里是给人看的 400，
    // 那里是给"绕过路由直接调 store"的人准备的。两处数字同一个来源。
    days: z.coerce.number().int().min(GRANT_DAYS_MIN).max(GRANT_DAYS_MAX),
    reason: GrantReasonSchema,
  });

  const UpgradeBodySchema = z.strictObject({
    userId: GrantUserIdSchema,
    sku: GrantSkuSchema,
    reason: GrantReasonSchema,
  });

  const RevokeBodySchema = z.strictObject({
    userId: GrantUserIdSchema,
    reason: GrantReasonSchema,
  });

  /**
   * 三个动作的失败**共用一张码表**。
   *
   * 为什么不让每条路由各写一遍 if-else：那样三处会漂移，而漂移的方向永远是
   * "某一条把 409 报成了 500" —— 界面只能显示"服务端出错了"，运营会以为是自己网不好。
   *
   * 🔴 `reason` 带的是**码**，不是句子（与退款那四条同一约定，见 ADR-0053 §5 第 11 条；
   * 而"码 vs 散文"这条规矩本身在 [ADR-0074](../../../docs/adr/0074-checkout-rejection-reason-is-a-token.md) §三.1）。
   * 传输层只搬 `reason` 那一格（`admin-client.ts` 的 `readServerReason`），所以这里如果
   * 放一句人话，那句话会**绕过 i18n** 直接出现在界面上 —— 而它是服务端写的中文，
   * 切了英文也不会变。句子该由词条表负责；这一层只负责说"是哪一种拒绝"。
   */
  const grantFailure = (reply: import('fastify').FastifyReply, err: unknown) => {
    if (err instanceof UnknownGrantSkuError) {
      return reply
        .status(400)
        .send({ code: 'unknown_sku', message: 'Invalid sku.', reason: 'UNKNOWN_SKU', sku: err.sku });
    }
    if (err instanceof SkuNotDeliverableError) {
      return reply.status(409).send({
        code: 'sku_not_deliverable',
        message: 'This sku is not deliverable right now.',
        reason: 'SKU_NOT_DELIVERABLE',
        sku: err.sku,
      });
    }
    if (err instanceof InvalidGrantDaysError) {
      return reply.status(400).send({ code: 'invalid_days', message: 'Invalid days.' });
    }
    if (err instanceof MissingGrantReasonError) {
      return reply.status(400).send({ code: 'reason_required', message: 'Reason is required.' });
    }
    if (err instanceof GrantUserNotFoundError) {
      // 这里**可以**说"账号不存在"：它不是一种权限状态，没有可泄漏的东西 ——
      // 后台的 `/users` 本来就能列出全部账号（与 `/users/:id/unlock` 那条 404 同形）。
      return reply.status(404).send({ code: 'user_not_found', message: 'User not found.' });
    }
    if (err instanceof NoActiveGrantError) {
      // 与公告下架那条同一立场：**"没有可动的东西"不是一句"已完成"**。
      return reply
        .status(409)
        .send({ code: 'no_active_grant', message: 'No active grant.', reason: 'NO_ACTIVE_GRANT' });
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    Logger.error(`Admin subscription grant error: ${message}`);
    return reply.status(500).send({ code: 'grant_failed', message: 'Failed to mutate grant.' });
  };

  fastify.get('/skus', async (_req, reply) =>
    reply.send({ skus: listGrantSkuOptions(), grantDaysMax: GRANT_DAYS_MAX })
  );

  fastify.get('/subscriptions/grants', async (req, reply) => {
    const parsed = GrantListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ code: 'invalid_query_parameters', message: 'Invalid query parameters.' });
    }
    const { take, skip } = pageParams(parsed.data);
    try {
      const { items, total } = await listSubscriptionGrants({
        take,
        skip,
        ...(parsed.data.userId === undefined ? {} : { userId: parsed.data.userId }),
      });
      // 🔴 这一页**不回显邮箱**：动作史是"谁被发过什么"，`userId` 足够定位；
      // 把邮箱带进一个可以翻页的列表，等于给每一次翻表附赠一份可识别信息（同 `/unlock` 那条纪律）。
      return reply.send({ items, total, limit: take, offset: skip });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin grant list error: ${message}`);
      return reply.status(500).send({ code: 'failed_to_load_grants', message: 'Failed to load grants.' });
    }
  });

  fastify.post('/subscriptions/grant', async (req, reply) => {
    const body = GrantBodySchema.safeParse(req.body);
    if (!body.success) {
      return reply.status(400).send({
        code: 'invalid_grant',
        message: 'Invalid grant payload.',
        details: body.error.issues.map((issue) => issue.message),
      });
    }
    try {
      const outcome = await grantSubscription(
        {
          userId: body.data.userId,
          sku: body.data.sku,
          days: body.data.days,
          reason: body.data.reason,
          actorUserId: getAuthUser(req).userId,
          now: Date.now(),
        },
      );
      Logger.info(
        `Admin granted user #${String(body.data.userId)} ${body.data.sku} +${String(body.data.days)}d`,
      );
      return reply.send({ ok: true, ...outcome });
    } catch (err) {
      return grantFailure(reply, err);
    }
  });

  fastify.post('/subscriptions/upgrade', async (req, reply) => {
    const body = UpgradeBodySchema.safeParse(req.body);
    if (!body.success) {
      return reply.status(400).send({
        code: 'invalid_grant',
        message: 'Invalid upgrade payload.',
        details: body.error.issues.map((issue) => issue.message),
      });
    }
    try {
      const outcome = await upgradeSubscriptionGrant({
        userId: body.data.userId,
        sku: body.data.sku,
        reason: body.data.reason,
        actorUserId: getAuthUser(req).userId,
        now: Date.now(),
      });
      Logger.info(`Admin upgraded user #${String(body.data.userId)} to ${body.data.sku}`);
      return reply.send({ ok: true, ...outcome });
    } catch (err) {
      return grantFailure(reply, err);
    }
  });

  fastify.post('/subscriptions/revoke', async (req, reply) => {
    const body = RevokeBodySchema.safeParse(req.body);
    if (!body.success) {
      return reply.status(400).send({
        code: 'invalid_grant',
        message: 'Invalid revoke payload.',
        details: body.error.issues.map((issue) => issue.message),
      });
    }
    try {
      const outcome = await revokeSubscriptionGrant({
        userId: body.data.userId,
        reason: body.data.reason,
        actorUserId: getAuthUser(req).userId,
        now: Date.now(),
      });
      Logger.info(`Admin revoked the grant of user #${String(body.data.userId)}`);
      return reply.send({ ok: true, ...outcome });
    } catch (err) {
      return grantFailure(reply, err);
    }
  });
};

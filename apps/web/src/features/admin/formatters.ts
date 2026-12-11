import type { MessageKey } from '@heyta/i18n';
import type { BadgeTone } from '../../components/hta/index.js';

/**
 * 后台状态码 → 徽标（文案键 + 语义色）。
 *
 * 🔴 状态码的词表住在服务端/支付通道，这一层**只认已知的几枚**：
 * 认识的给出词条键，其余一律 `labelKey: null` + 原样念出码 ——
 * 一个没翻译的码是"这里要加词条"的响亮提示，编一个中文名是安静的错。
 */
interface StatusInfo {
  readonly labelKey: MessageKey | null;
  readonly fallback: string;
  readonly tone: BadgeTone;
}

const SUBSCRIPTION_STATUS_KEYS: Readonly<Record<string, MessageKey>> = {
  active: 'web.admin.status.subscription.active',
  trialing: 'web.admin.status.subscription.trialing',
  past_due: 'web.admin.status.subscription.past_due',
  incomplete: 'web.admin.status.subscription.incomplete',
  unpaid: 'web.admin.status.subscription.unpaid',
  canceled: 'web.admin.status.subscription.canceled',
  expired: 'web.admin.status.subscription.expired',
  revoked: 'web.admin.status.subscription.revoked',
};

const SUBSCRIPTION_STATUS_TONES: Readonly<Record<string, BadgeTone>> = {
  active: 'success',
  trialing: 'success',
  past_due: 'warning',
  incomplete: 'warning',
  unpaid: 'warning',
  canceled: 'danger',
  expired: 'danger',
  revoked: 'danger',
};

const ORDER_STATUS_KEYS: Readonly<Record<string, MessageKey>> = {
  paid: 'web.admin.status.order.paid',
  pending: 'web.admin.status.order.pending',
  failed: 'web.admin.status.order.failed',
  refunded: 'web.admin.status.order.refunded',
  canceled: 'web.admin.status.order.canceled',
};

const ORDER_STATUS_TONES: Readonly<Record<string, BadgeTone>> = {
  paid: 'success',
  pending: 'warning',
  failed: 'danger',
  refunded: 'info',
  canceled: 'neutral',
};

const REFUND_STATUS_KEYS: Readonly<Record<string, MessageKey>> = {
  pending: 'web.admin.status.refund.pending',
  approved: 'web.admin.status.refund.approved',
  rejected: 'web.admin.status.refund.rejected',
  succeeded: 'web.admin.status.refund.succeeded',
  failed: 'web.admin.status.refund.failed',
};

const REFUND_STATUS_TONES: Readonly<Record<string, BadgeTone>> = {
  pending: 'warning',
  approved: 'info',
  rejected: 'neutral',
  succeeded: 'success',
  failed: 'danger',
};

/** 未知状态保持裸码 + `neutral`；空值给占位而不是编一个状态。 */
function statusInfo(
  status: string | null,
  keys: Readonly<Record<string, MessageKey>>,
  tones: Readonly<Record<string, BadgeTone>>,
): StatusInfo {
  if (status === null || status === '') {
    return { labelKey: null, fallback: '—', tone: 'neutral' };
  }
  return {
    labelKey: keys[status] ?? null,
    fallback: status,
    tone: tones[status] ?? 'neutral',
  };
}

export function subscriptionStatusInfo(status: string | null): StatusInfo {
  return statusInfo(status, SUBSCRIPTION_STATUS_KEYS, SUBSCRIPTION_STATUS_TONES);
}

export function orderStatusInfo(status: string | null): StatusInfo {
  return statusInfo(status, ORDER_STATUS_KEYS, ORDER_STATUS_TONES);
}

export function refundStatusInfo(status: string | null): StatusInfo {
  return statusInfo(status, REFUND_STATUS_KEYS, REFUND_STATUS_TONES);
}

const BLOCKLIST_REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  login_locked: 'web.admin.blocklist.reason.login_locked',
  failed_attempts: 'web.admin.blocklist.reason.failed_attempts',
};

/** 黑名单原因码 → 词条键；码表外的原因（例如服务端以后新增的）保留裸码。 */
export function blocklistReasonKey(reason: string | null): MessageKey | null {
  if (reason === null) return null;
  return BLOCKLIST_REASON_KEYS[reason] ?? null;
}

const SKU_KEYS: Readonly<Record<string, MessageKey>> = {
  'hosted-monthly': 'web.admin.sku.hosted-monthly',
  'hosted-ai-monthly': 'web.admin.sku.hosted-ai-monthly',
};

/** 价目表里的档位 → 可读名；未知档位念裸 `priceId`，空值给占位。 */
export function skuLabel(priceId: string | null, t: (k: MessageKey) => string): string {
  if (priceId === null || priceId === '') return '—';
  const key = SKU_KEYS[priceId];
  return key === undefined ? priceId : t(key);
}

const ENV_KEYS: Readonly<Record<string, MessageKey>> = {
  production: 'web.admin.env.production',
  staging: 'web.admin.env.staging',
  development: 'web.admin.env.development',
  test: 'web.admin.env.test',
};

const ENV_TONES: Readonly<Record<string, BadgeTone>> = {
  production: 'success',
  staging: 'warning',
  development: 'info',
  test: 'neutral',
};

/** 环境徽标；未知/未上报按生产环境呈现，不额外造一个错误词条。 */
export function envBadgeInfo(env: string | null): { labelKey: MessageKey; tone: BadgeTone } {
  const normalized = env === null || env === '' ? 'production' : env;
  return {
    labelKey: ENV_KEYS[normalized] ?? 'web.admin.env.production',
    tone: ENV_TONES[normalized] ?? 'neutral',
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** `days` 天后（从 `fromMs` 起算）的本地日期，`YYYY-MM-DD`。 */
export function formatExpectedExpiry(days: number, fromMs: number = Date.now()): string {
  if (!Number.isFinite(days) || !Number.isFinite(fromMs)) return '—';
  const date = new Date(fromMs + days * 86_400_000);
  if (Number.isNaN(date.getTime())) return '—';
  return `${String(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 金额最小单位 → `12.34 CNY`。后台只做展示，不做汇率换算。 */
export function formatMinorAmount(minor: number, currency: string): string {
  if (!Number.isFinite(minor)) return '—';
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

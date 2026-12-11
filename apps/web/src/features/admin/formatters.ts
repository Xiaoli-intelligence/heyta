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
  expired: 'web.admin.status.order.expired',
};

const ORDER_STATUS_TONES: Readonly<Record<string, BadgeTone>> = {
  paid: 'success',
  pending: 'warning',
  failed: 'danger',
  refunded: 'info',
  canceled: 'neutral',
  expired: 'neutral',
};

const REFUND_STATUS_KEYS: Readonly<Record<string, MessageKey>> = {
  requested: 'web.admin.status.refund.requested',
  pending: 'web.admin.status.refund.pending',
  approved: 'web.admin.status.refund.approved',
  processing: 'web.admin.status.refund.processing',
  rejected: 'web.admin.status.refund.rejected',
  success: 'web.admin.status.refund.succeeded',
  succeeded: 'web.admin.status.refund.succeeded',
  failed: 'web.admin.status.refund.failed',
};

const REFUND_STATUS_TONES: Readonly<Record<string, BadgeTone>> = {
  requested: 'warning',
  pending: 'warning',
  approved: 'info',
  processing: 'info',
  rejected: 'neutral',
  success: 'success',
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
  e2e: 'web.admin.sku.e2e',
};

/** 价目表里的档位 → 可读名；未知档位念裸 `priceId`，空值给占位。 */
export function skuLabel(priceId: string | null, t: (k: MessageKey) => string): string {
  if (priceId === null || priceId === '') return '—';
  const key = SKU_KEYS[priceId];
  return key === undefined ? priceId : t(key);
}

const AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  CRT: '新建',
  UPD: '更新',
  DEL: '删除',
  MOV: '移动',
  SYNC: '同步',
  SYNC_IMPORT: '全量导入',
  ADD_TASK: '新建任务',
  UPDATE_TASK: '更新任务',
  DELETE_TASK: '删除任务',
  ADD_PROJECT: '新建清单',
  UPDATE_PROJECT: '更新清单',
  DELETE_PROJECT: '删除清单',
  ADD_TAG: '新建标签',
  UPDATE_TAG: '更新标签',
  DELETE_TAG: '删除标签',
  ADD_NOTE: '新建笔记',
  UPDATE_NOTE: '更新笔记',
  DELETE_NOTE: '删除笔记',
};

const AUDIT_ENTITY_LABELS: Readonly<Record<string, string>> = {
  TASK: '任务',
  PROJECT: '清单',
  TAG: '标签',
  NOTE: '笔记',
  HABIT: '习惯',
  REMINDER: '提醒',
  BOOKMARK: '收藏',
  SIMPLE_COUNTER: '计数',
  GLOBAL_CONFIG: '全局设置',
  ALL: '全部数据',
};

/** 审计日志操作码转中文，未知码保留原文。 */
export function auditActionLabel(action: string): string {
  const direct = AUDIT_ACTION_LABELS[action];
  if (direct !== undefined) return direct;
  return AUDIT_ACTION_LABELS[action.toUpperCase()] ?? action;
}

/** 审计日志目标实体前缀转中文（如 `TASK:abc` → `任务 · abc`）。 */
export function auditTargetLabel(target: string): string {
  const idx = target.indexOf(':');
  if (idx <= 0) {
    return AUDIT_ENTITY_LABELS[target.toUpperCase()] ?? target;
  }
  const head = target.slice(0, idx).toUpperCase();
  const rest = target.slice(idx + 1);
  const mapped = AUDIT_ENTITY_LABELS[head];
  return mapped === undefined ? target : `${mapped} · ${rest}`;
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

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  CNY: '¥',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
};

/** 金额最小单位 → `¥6,237.00`（带千分位与货币符号）。后台只做展示，不做汇率换算。 */
export function formatMinorAmount(minor: number, currency: string): string {
  if (!Number.isFinite(minor)) return '—';
  const neg = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const formatted = (abs / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const code = currency.toUpperCase();
  const sym = CURRENCY_SYMBOLS[code];
  return sym !== undefined ? `${neg}${sym}${formatted}` : `${neg}${formatted} ${code}`;
}

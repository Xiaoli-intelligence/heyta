/**
 * Server-side anomaly, rate-limit, and admin-audit recorders + PII scrubber.
 * =========================================================================
 *
 * All persistence helpers are strictly non-throwing fire-and-forget writes so
 * telemetry/monitoring never breaks or blocks primary request paths or tests
 * that use partial Prisma mocks.
 */
import type { Prisma } from '@prisma/client';

import { prisma } from '../db';

const MAX_PROP_STRING_LENGTH = 256;
const MAX_KEY_LENGTH = 64;
const MAX_ROUTE_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 400;
const MAX_REASON_LENGTH = 500;
const MAX_LIMIT_VAL_LENGTH = 100;
const MAX_PROP_KEYS = 32;
const MAX_ARRAY_ITEMS = 20;
const MAX_SCRUB_DEPTH = 4;

const FORBIDDEN_EXACT_KEYS = new Set([
  'email',
  'password',
  'token',
  'secret',
  'content',
  'body',
  'title',
  'text',
  'prompt',
  'note',
  'passphrase',
]);

const FORBIDDEN_ANY_SEGMENT_KEYS = new Set([
  'email',
  'password',
  'token',
  'secret',
  'passphrase',
  'prompt',
]);

const FORBIDDEN_SUFFIX_KEYS = new Set([
  'content',
  'body',
  'title',
  'text',
  'note',
]);

/** Truncates a string to `maxLength`, appending `...` when clipped. */
export function truncateTelemetryString(value: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  if (value.length <= maxLength) return value;
  if (maxLength <= 3) return value.slice(0, maxLength);
  return `${value.slice(0, maxLength - 3)}...`;
}

/** Strips query strings and fragments from a URL/route and bounds its length. */
export function stripUrlQuery(rawUrl: string, maxLength = MAX_ROUTE_LENGTH): string {
  const withoutQuery = rawUrl.split('?', 1)[0] ?? '';
  const withoutHash = withoutQuery.split('#', 1)[0] ?? '';
  const normalized = withoutHash.trim() || '/';
  return truncateTelemetryString(normalized, maxLength);
}

/** Redacts bearer tokens from free-form text and truncates it. */
export function sanitizeTelemetryText(value: string, maxLength: number): string {
  const redacted = value.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  return truncateTelemetryString(redacted.trim(), maxLength);
}

function isForbiddenTelemetryKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (FORBIDDEN_EXACT_KEYS.has(lower)) return true;

  const segments = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  if (segments.some((segment) => FORBIDDEN_ANY_SEGMENT_KEYS.has(segment))) {
    return true;
  }

  const last = segments[segments.length - 1];
  return last !== undefined && FORBIDDEN_SUFFIX_KEYS.has(last);
}

function scrubValue(value: unknown, depth: number): unknown {
  if (value === null) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return sanitizeTelemetryText(value, MAX_PROP_STRING_LENGTH);

  if (depth >= MAX_SCRUB_DEPTH) return undefined;

  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (let i = 0; i < value.length && out.length < MAX_ARRAY_ITEMS; i++) {
      const scrubbed = scrubValue(value[i], depth + 1);
      if (scrubbed !== undefined) out.push(scrubbed);
    }
    return out;
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (count >= MAX_PROP_KEYS) break;
      if (isForbiddenTelemetryKey(k)) continue;
      const scrubbed = scrubValue(v, depth + 1);
      if (scrubbed === undefined) continue;
      out[truncateTelemetryString(k, MAX_KEY_LENGTH)] = scrubbed;
      count++;
    }
    return out;
  }

  return undefined;
}

/**
 * Recursively strips forbidden PII/content keys (`email`, `password`, `token`,
 * `secret`, `content`, `body`, `title`, `text`, `prompt`, `note`, `passphrase`)
 * and truncates strings to bounded lengths.
 */
export function scrubTelemetryProps(raw: unknown): Record<string, unknown> | undefined {
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const scrubbed = scrubValue(raw, 0);
  if (scrubbed === null || typeof scrubbed !== 'object' || Array.isArray(scrubbed)) {
    return undefined;
  }
  return scrubbed as Record<string, unknown>;
}

export interface RecordServerAnomalyInput {
  readonly kind: string;
  readonly route: string;
  readonly statusCode?: number;
  readonly errorCode?: string | null;
  readonly message: string;
  readonly userId?: number | null;
}

/**
 * Non-throwing fire-and-forget write to `server_anomaly_events`.
 */
export function recordServerAnomaly(input: RecordServerAnomalyInput): void {
  try {
    const delegate = (
      prisma as unknown as {
        serverAnomalyEvent?: { create?: (args: unknown) => Promise<unknown> };
      }
    )?.serverAnomalyEvent;
    if (typeof delegate?.create !== 'function') return;

    const cleanRoute = stripUrlQuery(input.route);
    const cleanMessage = sanitizeTelemetryText(input.message || 'Server error', MAX_MESSAGE_LENGTH) || 'Server error';
    const cleanKind = truncateTelemetryString(input.kind.trim() || 'http_5xx', 64);
    const cleanCode =
      input.errorCode !== undefined && input.errorCode !== null && input.errorCode.trim() !== ''
        ? truncateTelemetryString(input.errorCode.trim(), 100)
        : null;

    void Promise.resolve(
      delegate.create({
        data: {
          kind: cleanKind,
          route: cleanRoute,
          statusCode: input.statusCode ?? 500,
          errorCode: cleanCode,
          message: cleanMessage,
          userId: input.userId ?? null,
          occurredAt: BigInt(Date.now()),
        },
      }),
    ).catch(() => {});
  } catch {
    // Recorder must never throw into request paths.
  }
}

export interface RecordRateLimitHitInput {
  readonly endpoint: string;
  readonly limitVal: string;
}

/**
 * Non-throwing fire-and-forget write to `rate_limit_hits`.
 */
export function recordRateLimitHit(input: RecordRateLimitHitInput): void {
  try {
    const delegate = (
      prisma as unknown as {
        rateLimitHit?: { create?: (args: unknown) => Promise<unknown> };
      }
    )?.rateLimitHit;
    if (typeof delegate?.create !== 'function') return;

    const cleanEndpoint = stripUrlQuery(input.endpoint);
    const cleanLimit = truncateTelemetryString(input.limitVal.trim() || 'rate_limited', MAX_LIMIT_VAL_LENGTH);

    void Promise.resolve(
      delegate.create({
        data: {
          endpoint: cleanEndpoint,
          limitVal: cleanLimit,
          hits: 1,
          at: BigInt(Date.now()),
        },
      }),
    ).catch(() => {});
  } catch {
    // Recorder must never throw into request paths.
  }
}

export interface RecordAdminAuditInput {
  readonly actorUserId: number;
  readonly targetUserId?: number | null;
  readonly action: string;
  readonly resource: string;
  readonly resourceId?: string | number | null;
  readonly reason?: string | null;
  readonly diffJson?: Record<string, unknown> | null;
}

/**
 * Non-throwing fire-and-forget write to `admin_audit_logs` with PII scrubbing on `diffJson`.
 */
export function recordAdminAudit(input: RecordAdminAuditInput): void {
  try {
    const delegate = (
      prisma as unknown as {
        adminAuditLog?: { create?: (args: unknown) => Promise<unknown> };
      }
    )?.adminAuditLog;
    if (typeof delegate?.create !== 'function') return;

    const scrubbedDiff = scrubTelemetryProps(input.diffJson);
    const cleanReason =
      input.reason !== undefined && input.reason !== null && input.reason.trim() !== ''
        ? sanitizeTelemetryText(input.reason, MAX_REASON_LENGTH)
        : null;

    void Promise.resolve(
      delegate.create({
        data: {
          actorUserId: input.actorUserId,
          targetUserId: input.targetUserId ?? null,
          action: truncateTelemetryString(input.action.trim(), 100),
          resource: truncateTelemetryString(input.resource.trim(), 100),
          resourceId:
            input.resourceId !== undefined && input.resourceId !== null
              ? truncateTelemetryString(String(input.resourceId), 120)
              : null,
          reason: cleanReason,
          ...(scrubbedDiff !== undefined ? { diffJson: scrubbedDiff as Prisma.InputJsonValue } : {}),
          createdAt: BigInt(Date.now()),
        },
      }),
    ).catch(() => {});
  } catch {
    // Recorder must never throw into admin handlers.
  }
}

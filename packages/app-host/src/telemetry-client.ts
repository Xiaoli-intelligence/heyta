/**
 * First-party client telemetry, anomaly reporting, and user feedback client.
 * =========================================================================
 *
 * Host-agnostic pipeline living in `@heyta/app-host` so Web, Desktop, and
 * Mobile share identical PII scrubbing, outbox persistence/TTL/caps, batching,
 * and endpoint contracts without duplicating logic in `apps/*`.
 */

import { joinEndpointUrl } from './endpoint-url.js';

export const TELEMETRY_ENABLED_STORAGE_KEY = 'heyta.telemetry.enabled';
export const TELEMETRY_OUTBOX_STORAGE_KEY = 'heyta.telemetry.outbox.v1';
export const TELEMETRY_MAX_OUTBOX_ITEMS = 200;
export const TELEMETRY_OUTBOX_TTL_MS = 604_800_000; // 7 days
export const TELEMETRY_BATCH_MAX_EVENTS = 50;
export const TELEMETRY_BATCH_MAX_ANOMALIES = 30;

const DIAGNOSTICS_KEY = 'heyta.diagnostics.enabled';
const MAX_PROP_STRING_LENGTH = 256;
const MAX_MESSAGE_LENGTH = 500;
const MAX_SELECTOR_LENGTH = 200;
const MAX_ROUTE_LENGTH = 200;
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

export type TelemetryAnomalyKind =
  | 'js_error'
  | 'unhandled_rejection'
  | 'boot_whitescreen'
  | 'dead_click'
  | 'rage_click'
  | 'sync_error'
  | 'api_error';

export interface TelemetryEventInput {
  readonly eventName: string;
  readonly category: string;
  readonly route?: string;
  readonly props?: Record<string, unknown>;
  readonly clientOccurredAt?: number;
}

export interface TelemetryEventPayload {
  readonly eventName: string;
  readonly category: string;
  readonly route?: string;
  readonly props?: Record<string, unknown>;
  readonly clientOccurredAt: number;
}

export interface ClientAnomalyInput {
  readonly kind: TelemetryAnomalyKind;
  readonly route?: string;
  readonly selector?: string;
  readonly blockingSelector?: string;
  readonly message: string;
  readonly errorCode?: string;
  readonly meta?: Record<string, unknown>;
  readonly occurredAt?: number;
}

export interface ClientAnomalyPayload {
  readonly kind: TelemetryAnomalyKind;
  readonly route?: string;
  readonly selector?: string;
  readonly blockingSelector?: string;
  readonly message: string;
  readonly errorCode?: string;
  readonly meta?: Record<string, unknown>;
  readonly occurredAt: number;
}

export type FeedbackKind = 'bug' | 'feature' | 'billing' | 'other';

export interface FeedbackSubmitInput {
  readonly title: string;
  readonly detail?: string;
  readonly kind: FeedbackKind;
  readonly platform?: string;
  readonly appVersion?: string;
}

export interface TelemetryStoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface TelemetryOutboxSnapshot {
  readonly events: readonly TelemetryEventPayload[];
  readonly anomalies: readonly ClientAnomalyPayload[];
}

export interface TelemetryFlushResult {
  readonly ok: boolean;
  readonly sentEvents: number;
  readonly sentAnomalies: number;
  readonly status?: number;
  readonly reason?: 'empty' | 'unconfigured' | 'blocked' | 'network' | 'server';
}

export interface TelemetryReporterOptions {
  /** 宿主提供稳定的账号编号，切换账号或实例后丢弃旧队列，凭据不进存储。 */
  readonly accountId?: () => string | undefined;
  /** Server base URL or lazy getter (empty string = unconfigured). */
  readonly baseUrl: string | (() => string);
  /** Optional auth token getter (omitted for anonymous boot/crash diagnostics). */
  readonly getToken?: () => string | undefined | Promise<string | undefined>;
  /** Fetch implementation (defaults to `globalThis.fetch`). */
  readonly fetchImpl?: typeof fetch;
  /** Custom storage backend (defaults to `globalThis.localStorage` with in-memory fallback). */
  readonly storage?: TelemetryStoragePort;
  /** Storage key override for outbox persistence. */
  readonly storageKey?: string;
  /** Platform tag attached to batch payloads (e.g. `'web'`, `'ios'`, `'android'`). */
  readonly platform?: string;
  /** App version attached to batch payloads. */
  readonly appVersion?: string;
  /** Optional route resolver used when an event/anomaly omits `route`. */
  readonly getRoute?: () => string | undefined;
  /** Consent gates both collection and delivery. Network failures use the outbox. */
  readonly canSend?: () => boolean;
  /** Override for product telemetry opt-in check (defaults to `isTelemetryEnabled`). */
  readonly isEnabled?: () => boolean;
  /** Override for diagnostics including interaction anomalies. */
  readonly isCrashDiagnosticsEnabled?: () => boolean;
  /** Clock override for deterministic tests. */
  readonly now?: () => number;
  /** Optional auto-flush interval in ms when `start()` is called (defaults to 30000). */
  readonly autoFlushIntervalMs?: number;
}

export interface TelemetryReporter {
  qualityScope?(): string | undefined;
  track(event: TelemetryEventInput): void;
  reportAnomaly(anomaly: ClientAnomalyInput): void;
  flush(): Promise<TelemetryFlushResult>;
  getOutboxSnapshot(): TelemetryOutboxSnapshot;
  clearOutbox(): void;
  start(): () => void;
  stop(): void;
}

export interface FeedbackSubmitOptions {
  readonly baseUrl: string;
  readonly getToken?: () => string | undefined | Promise<string | undefined>;
  readonly fetchImpl?: typeof fetch;
}

export type FeedbackSubmitResult =
  | { readonly ok: true; readonly id?: string | number; readonly status: number }
  | {
      readonly ok: false;
      readonly reason: 'unconfigured' | 'invalid' | 'unauthorized' | 'network' | 'server';
      readonly status?: number;
      readonly code?: string;
      readonly message?: string;
    };

function truncateString(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

function sanitizeText(value: string, maxLength: number): string {
  const redacted = value.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  return truncateString(redacted.trim(), maxLength);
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
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return sanitizeText(value, MAX_PROP_STRING_LENGTH);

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
      out[truncateString(k, 64)] = scrubbed;
      count += 1;
    }
    return out;
  }

  return undefined;
}

/**
 * Strips forbidden PII / user-content keys and truncates strings to safe bounds.
 */
export function scrubTelemetryProps(props: Record<string, unknown>): Record<string, unknown>;
export function scrubTelemetryProps(props: undefined): undefined;
export function scrubTelemetryProps(
  props: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined;
export function scrubTelemetryProps(
  props: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (props === undefined || typeof props !== 'object' || props === null) {
    return undefined;
  }
  const scrubbed = scrubValue(props, 0);
  return typeof scrubbed === 'object' && scrubbed !== null && !Array.isArray(scrubbed)
    ? (scrubbed as Record<string, unknown>)
    : {};
}

function tryGlobalLocalStorage(): TelemetryStoragePort | undefined {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (
      ls !== undefined &&
      ls !== null &&
      typeof ls.getItem === 'function' &&
      typeof ls.setItem === 'function' &&
      typeof ls.removeItem === 'function'
    ) {
      return ls;
    }
  } catch {
    // Accessing `globalThis.localStorage` throws in restricted environments (e.g., private browsing).
  }
  return undefined;
}

/**
 * Checks whether optional product telemetry is enabled (opt-out stored in localStorage).
 */
export function isTelemetryEnabled(storage?: TelemetryStoragePort): boolean {
  try {
    const backend = storage ?? tryGlobalLocalStorage();
    const raw = backend?.getItem(TELEMETRY_ENABLED_STORAGE_KEY);
    if (raw === null || raw === undefined) return true;
    const normalized = raw.trim().toLowerCase();
    return normalized !== 'false' && normalized !== '0' && normalized !== 'off';
  } catch {
    return true;
  }
}

/**
 * Persists user preference for optional product telemetry.
 */
export function setTelemetryEnabled(enabled: boolean, storage?: TelemetryStoragePort): void {
  try {
    const backend = storage ?? tryGlobalLocalStorage();
    backend?.setItem(TELEMETRY_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
    if (!enabled) discardDisabled(backend, false);
  } catch {
    // Ignore storage quota / security errors.
  }
}

export function isDiagnosticsEnabled(storage?: TelemetryStoragePort): boolean {
  try {
    const backend = storage ?? tryGlobalLocalStorage();
    return backend?.getItem(DIAGNOSTICS_KEY) !== 'false';
  } catch { return false; }
}

export function setDiagnosticsEnabled(enabled: boolean, storage?: TelemetryStoragePort): void {
  try {
    const backend = storage ?? tryGlobalLocalStorage();
    backend?.setItem(DIAGNOSTICS_KEY, String(enabled));
    if (!enabled) discardDisabled(backend, true);
  } catch { /* 由设置界面回读真实状态。 */ }
}

// 点击模式也属于使用统计。关闭任意一项时都不能收集或补发。
function isInteractionAnomaly({ kind }: { kind: TelemetryAnomalyKind }): boolean {
  return kind === 'dead_click' || kind === 'rage_click';
}

function discardDisabled(storage: TelemetryStoragePort | undefined, diagnostics: boolean) {
  const raw = storage?.getItem(TELEMETRY_OUTBOX_STORAGE_KEY);
  if (!raw) return;
  const queue = JSON.parse(raw) as MutableOutbox;
  if (diagnostics) {
    queue.anomalies = [];
    queue.events = queue.events.filter(e => e.eventName !== 'sync_quality');
  }
  else {
    queue.events = [];
    queue.anomalies = queue.anomalies.filter(item => !isInteractionAnomaly(item));
  }
  storage?.setItem(TELEMETRY_OUTBOX_STORAGE_KEY, JSON.stringify(queue));
}

interface MutableOutbox {
  events: TelemetryEventPayload[];
  anomalies: ClientAnomalyPayload[];
}

function pruneOutbox(outbox: MutableOutbox, nowMs: number): MutableOutbox {
  const cutoff = nowMs - TELEMETRY_OUTBOX_TTL_MS;
  const events = outbox.events.filter(
    (item) => typeof item.clientOccurredAt === 'number' && item.clientOccurredAt > cutoff,
  );
  const anomalies = outbox.anomalies.filter(
    (item) => typeof item.occurredAt === 'number' && item.occurredAt > cutoff,
  );

  // Enforce global cap of 200 items, evicting oldest product events before crash anomalies.
  while (events.length + anomalies.length > TELEMETRY_MAX_OUTBOX_ITEMS) {
    if (events.length > 0) {
      events.shift();
    } else if (anomalies.length > 0) {
      anomalies.shift();
    } else {
      break;
    }
  }

  return { events, anomalies };
}

function resolveBaseUrl(baseUrl: string | (() => string)): string {
  try {
    return (typeof baseUrl === 'function' ? baseUrl() : baseUrl).trim();
  } catch {
    return '';
  }
}

function resolveFetch(fetchImpl?: typeof fetch): typeof fetch | undefined {
  if (typeof fetchImpl === 'function') return fetchImpl;
  try {
    return typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined;
  } catch {
    return undefined;
  }
}

function normalizeEvent(
  event: TelemetryEventInput,
  nowMs: number,
  getRoute?: () => string | undefined,
): TelemetryEventPayload | undefined {
  const eventName = truncateString(event.eventName.trim(), 120);
  const category = truncateString(event.category.trim(), 60);
  if (eventName === '' || category === '') return undefined;

  const rawRoute = event.route ?? getRoute?.();
  const route =
    typeof rawRoute === 'string' && rawRoute.trim() !== ''
      ? truncateString(rawRoute.trim(), MAX_ROUTE_LENGTH)
      : undefined;

  const scrubbedProps = scrubTelemetryProps(event.props);
  const props =
    scrubbedProps !== undefined && Object.keys(scrubbedProps).length > 0
      ? scrubbedProps
      : undefined;

  const clientOccurredAt =
    typeof event.clientOccurredAt === 'number' && Number.isFinite(event.clientOccurredAt)
      ? event.clientOccurredAt
      : nowMs;

  return {
    eventName,
    category,
    ...(route !== undefined ? { route } : {}),
    ...(props !== undefined ? { props } : {}),
    clientOccurredAt,
  };
}

function normalizeAnomaly(
  anomaly: ClientAnomalyInput,
  nowMs: number,
  getRoute?: () => string | undefined,
): ClientAnomalyPayload {
  const rawRoute = anomaly.route ?? getRoute?.();
  const route =
    typeof rawRoute === 'string' && rawRoute.trim() !== ''
      ? truncateString(rawRoute.trim(), MAX_ROUTE_LENGTH)
      : undefined;

  const selector =
    typeof anomaly.selector === 'string' && anomaly.selector.trim() !== ''
      ? truncateString(anomaly.selector.trim(), MAX_SELECTOR_LENGTH)
      : undefined;

  const blockingSelector =
    typeof anomaly.blockingSelector === 'string' && anomaly.blockingSelector.trim() !== ''
      ? truncateString(anomaly.blockingSelector.trim(), MAX_SELECTOR_LENGTH)
      : undefined;

  const errorCode =
    typeof anomaly.errorCode === 'string' && anomaly.errorCode.trim() !== ''
      ? truncateString(anomaly.errorCode.trim(), 80)
      : undefined;

  const scrubbedMeta = scrubTelemetryProps(anomaly.meta);
  const meta =
    scrubbedMeta !== undefined && Object.keys(scrubbedMeta).length > 0 ? scrubbedMeta : undefined;

  const occurredAt =
    typeof anomaly.occurredAt === 'number' && Number.isFinite(anomaly.occurredAt)
      ? anomaly.occurredAt
      : nowMs;

  return {
    kind: anomaly.kind,
    ...(route !== undefined ? { route } : {}),
    ...(selector !== undefined ? { selector } : {}),
    ...(blockingSelector !== undefined ? { blockingSelector } : {}),
    message: sanitizeText(anomaly.message || anomaly.kind, MAX_MESSAGE_LENGTH),
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(meta !== undefined ? { meta } : {}),
    occurredAt,
  };
}

function dropSentPrefix<T>(
  current: readonly T[],
  sent: readonly T[],
  matches: (a: T, b: T) => boolean,
): T[] {
  if (sent.length === 0) return [...current];
  let matched = 0;
  for (let i = 0; i < current.length && matched < sent.length; i++) {
    if (matches(current[i]!, sent[matched]!)) {
      matched += 1;
    } else {
      break;
    }
  }
  if (matched === sent.length) {
    return current.slice(sent.length);
  }
  // Fallback if head items were evicted during concurrent enqueue while flush was in flight.
  const remaining: T[] = [];
  let sentIdx = 0;
  for (const item of current) {
    if (sentIdx < sent.length && matches(item, sent[sentIdx]!)) {
      sentIdx += 1;
    } else {
      remaining.push(item);
    }
  }
  return remaining;
}

/**
 * Creates a resilient telemetry & anomaly reporter backed by a bounded persistent outbox.
 */
export function createTelemetryReporter(options: TelemetryReporterOptions): TelemetryReporter {
  const storageKey = options.storageKey ?? TELEMETRY_OUTBOX_STORAGE_KEY;
  const nowFn = options.now ?? (() => Date.now());
  const memoryFallback = new Map<string, string>();
  let inFlightFlush: Promise<TelemetryFlushResult> | undefined;
  let stopLifecycle: (() => void) | undefined;

  const readRaw = (): string | null => {
    try {
      const backend = options.storage ?? tryGlobalLocalStorage();
      if (backend !== undefined) {
        return backend.getItem(storageKey);
      }
    } catch {
      // Fall through to memory fallback.
    }
    return memoryFallback.get(storageKey) ?? null;
  };

  const writeRaw = (raw: string | null): void => {
    try {
      const backend = options.storage ?? tryGlobalLocalStorage();
      if (backend !== undefined) {
        if (raw === null) backend.removeItem(storageKey);
        else backend.setItem(storageKey, raw);
        return;
      }
    } catch {
      // Fall through to memory fallback.
    }
    if (raw === null) memoryFallback.delete(storageKey);
    else memoryFallback.set(storageKey, raw);
  };

  const scope = () => {
    if (!options.accountId) return undefined;
    const url = resolveBaseUrl(options.baseUrl);
    const destination = url.split(/[?#]/)[0]!.replace(/\/\/[^/]*@/, '//');
    return JSON.stringify([destination, options.accountId() ?? null]);
  };

  const loadOutbox = (): MutableOutbox => {
    try {
      const raw = readRaw();
      if (raw === null || raw === '') return { events: [], anomalies: [] };
      const parsed = JSON.parse(raw) as { scope?: string; events?: unknown; anomalies?: unknown };
      if (parsed.scope !== scope()) return { events: [], anomalies: [] };
      const events = Array.isArray(parsed.events)
        ? (parsed.events as TelemetryEventPayload[])
        : [];
      const anomalies = Array.isArray(parsed.anomalies)
        ? (parsed.anomalies as ClientAnomalyPayload[])
        : [];
      const usage = productEnabled();
      return pruneOutbox({
        events: usage ? events.filter(e => e.eventName !== 'sync_quality' || crashDiagnosticsEnabled()) : [],
        anomalies: crashDiagnosticsEnabled()
          ? anomalies.filter(item => usage || !isInteractionAnomaly(item))
          : [],
      }, nowFn());
    } catch {
      return { events: [], anomalies: [] };
    }
  };

  const saveOutbox = (outbox: MutableOutbox): void => {
    const pruned = pruneOutbox(outbox, nowFn());
    if (pruned.events.length === 0 && pruned.anomalies.length === 0) {
      writeRaw(null);
      return;
    }
    try {
      writeRaw(JSON.stringify({ ...pruned, scope: scope() }));
    } catch {
      // Ignore serialization / quota errors so telemetry never crashes the host.
    }
  };

  const productEnabled = (): boolean => {
    try {
      if (options.canSend && !options.canSend()) return false;
      return options.isEnabled ? options.isEnabled() : isTelemetryEnabled(options.storage);
    } catch {
      return false;
    }
  };

  const crashDiagnosticsEnabled = (): boolean => {
    try {
      if (options.canSend && !options.canSend()) return false;
      return options.isCrashDiagnosticsEnabled ? options.isCrashDiagnosticsEnabled() : isDiagnosticsEnabled(options.storage);
    } catch {
      return false;
    }
  };

  const track = (event: TelemetryEventInput): void => {
    try {
      if (!productEnabled() || (event.eventName === 'sync_quality' && !crashDiagnosticsEnabled())) return;
      const normalized = normalizeEvent(event, nowFn(), options.getRoute);
      if (normalized === undefined) return;
      const outbox = loadOutbox();
      outbox.events.push(normalized);
      saveOutbox(outbox);
    } catch {
      // Telemetry must never throw.
    }
  };

  const reportAnomaly = (anomaly: ClientAnomalyInput): void => {
    try {
      if (!crashDiagnosticsEnabled() || (isInteractionAnomaly(anomaly) && !productEnabled())) return;
      const normalized = normalizeAnomaly(anomaly, nowFn(), options.getRoute);
      const outbox = loadOutbox();
      outbox.anomalies.push(normalized);
      saveOutbox(outbox);
    } catch {
      // Anomaly reporting must never throw.
    }
  };

  const runFlush = async (): Promise<TelemetryFlushResult> => {
    const owner = scope();
    const outbox = loadOutbox();
    saveOutbox(outbox);

    if (outbox.events.length === 0 && outbox.anomalies.length === 0) {
      return { ok: true, sentEvents: 0, sentAnomalies: 0, reason: 'empty' };
    }

    const baseUrl = resolveBaseUrl(options.baseUrl);
    if (baseUrl === '') {
      return { ok: false, sentEvents: 0, sentAnomalies: 0, reason: 'unconfigured' };
    }

    try {
      if (options.canSend && !options.canSend()) {
        return { ok: false, sentEvents: 0, sentAnomalies: 0, reason: 'blocked' };
      }
    } catch {
      return { ok: false, sentEvents: 0, sentAnomalies: 0, reason: 'blocked' };
    }

    const fetchImpl = resolveFetch(options.fetchImpl);
    if (fetchImpl === undefined) {
      return { ok: false, sentEvents: 0, sentAnomalies: 0, reason: 'network' };
    }

    const eventsBatch = outbox.events.slice(0, TELEMETRY_BATCH_MAX_EVENTS);
    const anomaliesBatch = outbox.anomalies.slice(0, TELEMETRY_BATCH_MAX_ANOMALIES);

    let token: string | undefined;
    try {
      const rawToken = await options.getToken?.();
      if (typeof rawToken === 'string' && rawToken.trim() !== '') {
        token = rawToken.trim();
      }
    } catch {
      token = undefined;
    }

    if (owner !== scope() ||
        ((eventsBatch.length || anomaliesBatch.some(isInteractionAnomaly)) && !productEnabled()) ||
        ((anomaliesBatch.length || eventsBatch.some(e => e.eventName === 'sync_quality')) && !crashDiagnosticsEnabled())) {
      return { ok: false, sentEvents: 0, sentAnomalies: 0, reason: 'blocked' };
    }
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
    };

    const body = JSON.stringify({
      ...(options.platform !== undefined ? { platform: options.platform } : {}),
      ...(options.appVersion !== undefined ? { appVersion: options.appVersion } : {}),
      events: eventsBatch,
      anomalies: anomaliesBatch,
    });

    let response: Response;
    try {
      response = await fetchImpl(joinEndpointUrl(baseUrl, '/api/telemetry/batch'), {
        method: 'POST',
        headers,
        body,
      });
    } catch {
      return { ok: false, sentEvents: 0, sentAnomalies: 0, reason: 'network' };
    }

    if (!response.ok) {
      return {
        ok: false,
        sentEvents: 0,
        sentAnomalies: 0,
        status: response.status,
        reason: 'server',
      };
    }

    if (owner !== scope()) {
      return { ok: true, sentEvents: eventsBatch.length, sentAnomalies: anomaliesBatch.length, status: response.status };
    }
    const latest = loadOutbox();
    const nextEvents = dropSentPrefix(
      latest.events,
      eventsBatch,
      (a, b) => a.clientOccurredAt === b.clientOccurredAt && a.eventName === b.eventName,
    );
    const nextAnomalies = dropSentPrefix(
      latest.anomalies,
      anomaliesBatch,
      (a, b) => a.occurredAt === b.occurredAt && a.kind === b.kind && a.message === b.message,
    );
    saveOutbox({ events: nextEvents, anomalies: nextAnomalies });

    return {
      ok: true,
      sentEvents: eventsBatch.length,
      sentAnomalies: anomaliesBatch.length,
      status: response.status,
    };
  };

  const flush = (): Promise<TelemetryFlushResult> => {
    if (inFlightFlush !== undefined) return inFlightFlush;
    inFlightFlush = runFlush().catch((): TelemetryFlushResult => ({
      ok: false, sentEvents: 0, sentAnomalies: 0, reason: 'blocked',
    })).finally(() => {
      inFlightFlush = undefined;
    });
    return inFlightFlush;
  };

  const stop = (): void => {
    stopLifecycle?.();
    stopLifecycle = undefined;
  };

  const start = (): (() => void) => {
    if (stopLifecycle !== undefined) return stopLifecycle;

    const intervalMs = options.autoFlushIntervalMs ?? 30_000;
    const timer = setInterval(() => {
      void flush();
    }, intervalMs);

    const onOnline = (): void => {
      void flush();
    };
    const onVisibilityChange = (): void => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        void flush();
      }
    };

    const win = typeof window !== 'undefined' ? window : undefined;
    const doc = typeof document !== 'undefined' ? document : undefined;
    win?.addEventListener?.('online', onOnline);
    doc?.addEventListener?.('visibilitychange', onVisibilityChange);

    stopLifecycle = () => {
      clearInterval(timer);
      win?.removeEventListener?.('online', onOnline);
      doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
    };

    return () => {
      stop();
    };
  };

  return {
    qualityScope: () => productEnabled() && crashDiagnosticsEnabled() && options.accountId?.() ? scope() : undefined,
    track,
    reportAnomaly,
    flush,
    getOutboxSnapshot: (): TelemetryOutboxSnapshot => {
      const current = loadOutbox();
      return { events: [...current.events], anomalies: [...current.anomalies] };
    },
    clearOutbox: (): void => {
      writeRaw(null);
    },
    start,
    stop,
  };
}

/**
 * Convenience helper for one-shot scrubbed client anomaly reporting (never throws).
 */
export async function reportClientAnomaly(
  options: Pick<
    TelemetryReporterOptions,
    'baseUrl' | 'getToken' | 'fetchImpl' | 'platform' | 'appVersion' | 'canSend'
  >,
  anomaly: ClientAnomalyInput,
): Promise<TelemetryFlushResult> {
  try {
    const reporter = createTelemetryReporter({
      baseUrl: options.baseUrl,
      getToken: options.getToken,
      fetchImpl: options.fetchImpl,
      platform: options.platform,
      appVersion: options.appVersion,
      canSend: options.canSend,
    });
    reporter.reportAnomaly(anomaly);
    return await reporter.flush();
  } catch {
    return { ok: false, sentEvents: 0, sentAnomalies: 0, reason: 'network' };
  }
}

/**
 * Submits user feedback to `POST ${baseUrl}/api/feedback` with `{ code, message }` error parsing.
 */
export async function submitUserFeedback(
  options: FeedbackSubmitOptions,
  input: FeedbackSubmitInput,
): Promise<FeedbackSubmitResult> {
  const title = input.title.trim();
  if (title === '') {
    return { ok: false, reason: 'invalid', message: 'Feedback title is required' };
  }

  const baseUrl = options.baseUrl.trim();
  if (baseUrl === '') {
    return { ok: false, reason: 'unconfigured' };
  }

  const fetchImpl = resolveFetch(options.fetchImpl);
  if (fetchImpl === undefined) {
    return { ok: false, reason: 'network' };
  }

  let token: string | undefined;
  try {
    const rawToken = await options.getToken?.();
    if (typeof rawToken === 'string' && rawToken.trim() !== '') {
      token = rawToken.trim();
    }
  } catch {
    token = undefined;
  }

  const detail = input.detail?.trim();
  let response: Response;
  try {
    response = await fetchImpl(joinEndpointUrl(baseUrl, '/api/feedback'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        title,
        ...(detail !== undefined && detail !== '' ? { detail } : {}),
        kind: input.kind,
        ...(input.platform !== undefined ? { platform: input.platform } : {}),
        ...(input.appVersion !== undefined ? { appVersion: input.appVersion } : {}),
      }),
    });
  } catch {
    return { ok: false, reason: 'network' };
  }

  if (response.ok) {
    try {
      const payload = (await response.json()) as { id?: string | number };
      return { ok: true, id: payload.id, status: response.status };
    } catch {
      return { ok: true, status: response.status };
    }
  }

  let code: string | undefined;
  let message: string | undefined;
  try {
    const errBody = (await response.json()) as { code?: unknown; message?: unknown };
    if (typeof errBody.code === 'string') code = errBody.code;
    if (typeof errBody.message === 'string') message = errBody.message;
  } catch {
    // Response may have no JSON body.
  }

  const reason =
    response.status === 401
      ? 'unauthorized'
      : response.status >= 400 && response.status < 500
        ? 'invalid'
        : 'server';

  return {
    ok: false,
    reason,
    status: response.status,
    ...(code !== undefined ? { code } : {}),
    ...(message !== undefined ? { message } : {}),
  };
}

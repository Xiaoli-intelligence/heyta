import type { SyncStatus } from '@heyta/sync-client';
import type { TelemetryReporter } from './telemetry-client.js';

/** 成功事件与后台字典共用一个词表。调用点不能附带任务、提醒或账号内容。 */
export const PRODUCT_EVENTS = {
  app_opened: 'lifecycle',
  task_created: 'task',
  task_completed: 'task',
  task_reopened: 'task',
  reminder_created: 'reminder',
  reminder_snoozed: 'reminder',
  notifications_read: 'inbox',
} as const;
export type ProductEvent = keyof typeof PRODUCT_EVENTS;

let sink: Pick<TelemetryReporter, 'track' | 'reportAnomaly' | 'qualityScope'> | undefined;

export function bindProductTelemetry(reporter: typeof sink): void {
  sink = reporter;
}

export function qualityScope(): string | undefined {
  try { return sink?.qualityScope?.(); } catch { return undefined; }
}

export function trackSyncQuality(props: Record<string, unknown>): void {
  try { sink?.track({ eventName: 'sync_quality', category: 'sync', props }); } catch { /* optional */ }
}

export function trackProductEvent(eventName: ProductEvent): void {
  try {
    sink?.track({ eventName, category: PRODUCT_EVENTS[eventName] });
  } catch {
    // 统计故障不能让已提交的操作变成失败。
  }
}

export function reportSyncFailure(status: SyncStatus): void {
  if (status.kind !== 'error') return;
  try {
    sink?.reportAnomaly({
      kind: 'sync_error', message: 'Sync failed', errorCode: status.reason,
      meta: { retryable: status.retryable },
    });
  } catch {
    // 保留同步自己的错误和重试逻辑。
  }
}

/** 不上传原始异常文本和堆栈。只取标准错误类型及首个脚本坐标。 */
export function runtimeDiagnostic(error: unknown, source: 'boundary' | 'global' | 'promise') {
  const type = error instanceof TypeError ? 'TypeError'
    : error instanceof RangeError ? 'RangeError'
    : error instanceof ReferenceError ? 'ReferenceError'
    : error instanceof SyntaxError ? 'SyntaxError' : 'Error';
  let frame: string | undefined;
  try {
    const match = error instanceof Error
      ? error.stack?.match(/\.(?:m?js|bundle|tsx?):(\d{1,8}):(\d{1,8})\)?(?:\n|$)/)
      : undefined;
    if (match) frame = match[1] + ':' + match[2];
  } catch { /* 某些运行时按需生成 stack。 */ }
  return { message: type, errorCode: [source, type, frame].filter(Boolean).join(':') };
}

/** 只观察产品 API 的失败，保留原响应和异常。跳过遥测自身，防止上报失败产生无限回路。 */
export function observeApiFailures(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    let area: string | undefined;
    try {
      const url = typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
      const path = url.split(/[?#]/)[0] ?? '';
      area = path.match(/\/api\/(account|auth|notifications|announcements|shares|billing|feedback|sync|ai)(?:\/|$)/)?.[1];
    } catch { /* 非标准 Request 交给底层实现。 */ }

    const report = (code: string) => {
      if (!area) return;
      try {
        sink?.reportAnomaly({ kind: 'api_error', route: area, message: 'API request failed', errorCode: code });
      } catch { /* 上报失败不影响响应。 */ }
    };
    try {
      const response = await fetchImpl(input, init);
      if (response.status >= 500) report('HTTP_' + String(response.status));
      return response;
    } catch (error) {
      if (!init?.signal?.aborted && !(error instanceof Error && error.name === 'AbortError')) report('NETWORK');
      throw error;
    }
  };
}

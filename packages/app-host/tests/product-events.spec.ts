import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bindProductTelemetry, observeApiFailures, reportSyncFailure, runtimeDiagnostic,
} from '../src/product-events.js';
import {
  createTelemetryReporter, setTelemetryEnabled, setDiagnosticsEnabled, type TelemetryStoragePort,
} from '../src/telemetry-client.js';

function fixture() {
  const map = new Map<string, string>();
  const storage: TelemetryStoragePort = {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: key => { map.delete(key); },
  };
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response('{}'));
  const state = { allowed: true, account: '1', url: 'https://server.test' };
  const reporter = createTelemetryReporter({
    fetchImpl, storage, baseUrl: () => state.url,
    accountId: () => state.account, canSend: () => state.allowed,
  });
  bindProductTelemetry(reporter);
  return { storage, fetchImpl, state, reporter };
}

afterEach(() => bindProductTelemetry(undefined));

describe('诊断与业务统计', () => {
  it('本机模式不补采，关闭统计可保留诊断，关闭诊断不补发旧异常', async () => {
    const { storage, state, reporter, fetchImpl } = fixture();
    const event = { eventName: 'task_created', category: 'task' };
    const failure = { kind: 'error', reason: 'unexpected', message: 'private', retryable: true } as const;
    state.allowed = false;
    reporter.track(event);
    reportSyncFailure(failure);
    state.allowed = true;
    expect(reporter.getOutboxSnapshot()).toEqual({ events: [], anomalies: [] });
    reporter.track(event);
    reportSyncFailure(failure);
    setTelemetryEnabled(false, storage);
    setTelemetryEnabled(true, storage);
    const snapshot = reporter.getOutboxSnapshot();
    expect(snapshot.events).toHaveLength(0);
    expect(snapshot.anomalies[0]?.errorCode).toBe('unexpected');
    expect(JSON.stringify(snapshot)).not.toContain('private');
    setDiagnosticsEnabled(false, storage);
    reportSyncFailure(failure);
    setDiagnosticsEnabled(true, storage);
    await reporter.flush();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('尊重历史统计开关，交互异常同时受统计和诊断开关控制', () => {
    const { storage, reporter } = fixture();
    reporter.reportAnomaly({ kind: 'dead_click', message: 'No change' });
    setTelemetryEnabled(false, storage);
    reporter.reportAnomaly({ kind: 'rage_click', message: 'Repeated click' });
    reporter.reportAnomaly({ kind: 'js_error', message: 'TypeError' });
    setTelemetryEnabled(true, storage);
    expect(reporter.getOutboxSnapshot().anomalies.map(item => item.kind)).toEqual(['js_error']);
    setDiagnosticsEnabled(false, storage);
    reporter.reportAnomaly({ kind: 'dead_click', message: 'No change' });
    expect(reporter.getOutboxSnapshot().anomalies).toEqual([]);
  });

  it.each(['account', 'url'] as const)('切换 %s 不能把旧队列发给新身份', async key => {
    const { state, reporter, fetchImpl } = fixture();
    reporter.track({ eventName: 'task_created', category: 'task' });
    state[key] += '2';
    await reporter.flush();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('断网保留，恢复时并发刷新只提交一批', async () => {
    const { reporter, fetchImpl } = fixture();
    reporter.track({ eventName: 'task_created', category: 'task' });
    fetchImpl.mockRejectedValueOnce(new Error('offline'));
    expect((await reporter.flush()).ok).toBe(false);
    await Promise.all([reporter.flush(), reporter.flush()]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(reporter.getOutboxSnapshot().events).toHaveLength(0);
  });

  it('API 只记录模块和状态，跳过自身、取消和正常业务拒绝', async () => {
    const { reporter } = fixture();
    const response = new Response('private', { status: 503 });
    const fetcher = observeApiFailures(async () => response);
    expect(await fetcher('https://a.test/api/notifications/123?token=private')).toBe(response);
    await fetcher('https://a.test/api/telemetry/batch');
    await observeApiFailures(async () => new Response('', { status: 401 }))('/api/auth');
    const abort = Object.assign(new Error('private'), { name: 'AbortError' });
    await expect(observeApiFailures(async () => { throw abort; })('/api/ai')).rejects.toBe(abort);
    expect(reporter.getOutboxSnapshot().anomalies).toEqual([
      expect.objectContaining({ route: 'notifications', errorCode: 'HTTP_503' }),
    ]);
    expect(JSON.stringify(reporter.getOutboxSnapshot())).not.toContain('private');
  });

  it('错误指纹不含消息、脚本地址或调用栈', () => {
    const error = new TypeError('private@example.test');
    error.stack = 'at f (https://example.test/private.js:87:16)';
    expect(runtimeDiagnostic(error, 'global')).toEqual({ message: 'TypeError', errorCode: 'global:TypeError:87:16' });
  });
});

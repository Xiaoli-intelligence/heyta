import { expect, it, vi } from 'vitest';
import { notifyConfigured, startAutoSync } from '../src/sync/auto-sync';

const platform = vi.hoisted(() => ({
  change: (_state: string) => {},
  allowed: true,
  status: { kind: 'synced' },
  sync: vi.fn(async () => platform.status),
}));

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_type: string, change: typeof platform.change) => {
      platform.change = change;
      return { remove: () => {} };
    },
  },
}));
vi.mock('../src/sync/config', () => ({
  readSyncConfig: () => ({ serverUrl: 'https://example.test', token: 'test' }),
}));
vi.mock('../src/legal-recheck/gate', () => ({
  askLegalRecheck: vi.fn(),
  legalRecheck: { dataEgressAllowed: () => platform.allowed, subscribe: () => () => {} },
}));
vi.mock('../src/privacy/consent-gate', () => ({
  privacyConsent: { networkAllowed: () => true }, subscribePrivacyConsent: () => () => {},
}));
vi.mock('../src/sync/realtime', () => ({ startRealtime: vi.fn(), stopRealtime: vi.fn() }));
vi.mock('../src/sync/store', () => ({
  syncNow: platform.sync, getSnapshot: () => ({ status: platform.status, busy: false }),
}));

it('没有推送时在前台补拉，后台、待补签和冲突状态不会定时同步', async () => {
  vi.useFakeTimers();
  const stop = startAutoSync();
  try {
    notifyConfigured();
    await vi.advanceTimersByTimeAsync(60_001);
    expect(platform.sync).toHaveBeenCalledTimes(2);
    platform.change('background');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(platform.sync).toHaveBeenCalledTimes(2);
    platform.change('active');
    await vi.advanceTimersByTimeAsync(1);
    expect(platform.sync).toHaveBeenCalledTimes(3);
    platform.allowed = false;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(platform.sync).toHaveBeenCalledTimes(3);
    platform.allowed = true;
    platform.status = { kind: 'conflict' };
    notifyConfigured();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(platform.sync).toHaveBeenCalledTimes(4);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

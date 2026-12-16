import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutoSyncScheduler, FAILURE_BACKOFF_MS } from '../src/auto-sync.js';

function setup() {
  const sync = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
  const scheduler = createAutoSyncScheduler({
    now: Date.now,
    ready: () => true,
    sync,
    setTimer: (fn, delay) => setTimeout(fn, delay),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  });
  return { scheduler, sync };
}

describe('重连与在途同步', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(['notifyReachable', 'notifyConfigured'] as const)('%s 不被上轮迟到的失败重新推入退避', async (resume) => {
    const { scheduler, sync } = setup();
    let finish!: (settled: boolean) => void;
    sync.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    scheduler.notifyLocalWrite();
    await vi.advanceTimersByTimeAsync(0);
    scheduler[resume]();
    scheduler[resume]();
    scheduler.notifyLocalWrite();
    expect(sync).toHaveBeenCalledTimes(1);
    finish(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(scheduler.debugState().dirty).toBe(true);
    sync.mockResolvedValueOnce(true);
    await vi.advanceTimersByTimeAsync(FAILURE_BACKOFF_MS);
    expect(sync).toHaveBeenCalledTimes(3);
    expect(scheduler.debugState().dirty).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('普通写入不绕过退避，重连后再次失败从首档开始', async () => {
    const { scheduler, sync } = setup();
    scheduler.notifyLocalWrite();
    await vi.advanceTimersByTimeAsync(FAILURE_BACKOFF_MS);
    expect(sync).toHaveBeenCalledTimes(2);
    scheduler.notifyLocalWrite();
    await vi.advanceTimersByTimeAsync(FAILURE_BACKOFF_MS);
    expect(sync).toHaveBeenCalledTimes(2);
    scheduler.notifyReachable();
    await vi.advanceTimersByTimeAsync(0);
    expect(sync).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(FAILURE_BACKOFF_MS);
    expect(sync).toHaveBeenCalledTimes(4);
    scheduler.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

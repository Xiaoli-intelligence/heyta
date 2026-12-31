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

describe('自动补传预算', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('连续八次失败后停止计时，普通写入不绕过，重连带上积压操作', async () => {
    const { scheduler, sync } = setup();
    scheduler.notifyLocalWrite();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(sync).toHaveBeenCalledTimes(8);
    expect(scheduler.debugState()).toMatchObject({ dirty: true, scheduled: false });
    scheduler.notifyLocalWrite();
    scheduler.notifyForeground();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sync).toHaveBeenCalledTimes(8);
    sync.mockResolvedValueOnce(true);
    scheduler.notifyReachable();
    await vi.advanceTimersByTimeAsync(1);
    expect(sync).toHaveBeenCalledTimes(9);
    expect(scheduler.debugState().dirty).toBe(false);
  });

  it('进程重建后由配置就绪触发拉取本地队列，不需要新写入', async () => {
    const old = setup();
    old.scheduler.notifyLocalWrite();
    await vi.advanceTimersByTimeAsync(1);
    old.scheduler.dispose();
    const fresh = setup();
    fresh.sync.mockResolvedValueOnce(true);
    fresh.scheduler.notifyConfigured();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(old.sync).toHaveBeenCalledTimes(1);
    expect(fresh.sync).toHaveBeenCalledTimes(1);
  });
});

describe('前台漏推补拉', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function foreground() {
    const sync = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const canPoll = vi.fn(() => true);
    const ready = vi.fn(() => true);
    const scheduler = createAutoSyncScheduler({
      now: Date.now, ready, canPoll, sync,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
    scheduler.notifyConfigured();
    return { scheduler, sync, canPoll, ready };
  }

  it('收到真实信号立即同步，重新计算空闲时间，连续漏推仍会补拉', async () => {
    const { scheduler, sync } = foreground();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(sync).toHaveBeenCalledTimes(1);
    scheduler.notifyForeground();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(sync).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_001);
    expect(sync).toHaveBeenCalledTimes(4);
    scheduler.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('到期重新判断前台及凭据，恢复后立即补拉，注销取消定时器', async () => {
    const { scheduler, sync, canPoll, ready } = foreground();
    await vi.advanceTimersByTimeAsync(1);
    canPoll.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(sync).toHaveBeenCalledTimes(1);
    canPoll.mockReturnValue(true);
    scheduler.notifyForeground();
    await vi.advanceTimersByTimeAsync(1);
    ready.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(65_000);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    ready.mockReturnValue(true);
    scheduler.notifyConfigured();
    await vi.advanceTimersByTimeAsync(1);
    scheduler.dispose();
    await vi.advanceTimersByTimeAsync(70_000);
    expect(sync).toHaveBeenCalledTimes(3);
  });

  it('不并发补拉，不越过重试上限', async () => {
    const { scheduler, sync } = foreground();
    let finish!: (result: boolean) => void;
    sync.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(sync).toHaveBeenCalledTimes(1);
    finish(false);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(sync).toHaveBeenCalledTimes(8);
    expect(vi.getTimerCount()).toBe(0);
    scheduler.dispose();
  });
});

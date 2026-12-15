import { describe, expect, it, vi } from 'vitest';
import { startExclusiveStorage } from '../src/lib/storage-startup.js';

describe('OPFS startup', () => {
  it('reopens an occupied pool without rerunning successful startup', async () => {
    vi.useFakeTimers();
    try {
      const open = vi.fn().mockRejectedValue(new Error('Access Handles cannot be created if there is another open Access Handle'));
      const waiting = vi.fn();
      const started = startExclusiveStorage(open, waiting, undefined);
      await vi.advanceTimersByTimeAsync(700);
      expect(waiting).toHaveBeenCalledTimes(1);
      open.mockResolvedValue(undefined);
      await vi.advanceTimersByTimeAsync(800);
      await started;
      expect(open).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });
  it('surfaces non-lock failures immediately', async () => {
    const open = vi.fn().mockRejectedValue(new Error('QuotaExceededError'));
    const waiting = vi.fn();
    await expect(startExclusiveStorage(open, waiting, undefined)).rejects.toThrow('QuotaExceededError');
    expect(open).toHaveBeenCalledTimes(1);
    expect(waiting).not.toHaveBeenCalled();
  });
});

import { afterEach, expect, it, vi } from 'vitest';
import { bindProductTelemetry } from '../src/product-events.js';
import { SyncQuality, setSyncForeground } from '../src/sync-quality.js';
import { createTelemetryReporter } from '../src/telemetry-client.js';

afterEach(() => {
  setSyncForeground(true);
  bindProductTelemetry(undefined);
  vi.useRealTimers();
});

it('measures ordinary commits using a server anchor, omitting content and stale account observations', () => {
  const now = 1800000000000;
  vi.useFakeTimers().setSystemTime(now);
  let account = 'A';
  let allowed = true;
  const reporter = createTelemetryReporter({
    baseUrl: 'https://example.test', accountId: () => account,
    isEnabled: () => true, isCrashDiagnosticsEnabled: () => allowed,
  });
  bindProductTelemetry(reporter);
  const q = new SyncQuality();
  const events = () => reporter.getOutboxSnapshot().events.map(e=>e.props);
  q.clock('readable', now + 100, now-10, now);
  q.applied(4, now - 86_400_000);
  expect(events()).toHaveLength(1);
  q.commit('private-op');
  q.uploaded(new Map([['private-op', 12]]));
  q.transport('down');
  q.transport('retry');
  q.transport('connected');
  q.hint(15);
  q.applied(15);
  expect(events().map(e=>e?.phase)).toEqual(['pulse','sent','retry','reconnected','hint','applied']);
  expect(events()[1]).toMatchObject({seq:12,at:now+105,mode:'readable'});
  expect(events().at(-1)).toMatchObject({hinted:true,online:true});
  expect(JSON.stringify(events())).not.toContain('private-op');
  setSyncForeground(false);
  q.applied(16);
  setSyncForeground(true);
  q.applied(17);
  expect(events()).toHaveLength(6);
  q.clock('vault', now, now-401, now);
  q.applied(18);
  expect(events()).toHaveLength(6);
  allowed = false;
  expect(events()).toHaveLength(0);
  allowed = true;
  q.clock('vault', now, now-5, now);
  q.commit('private-op-2');
  account = 'B';
  q.uploaded(new Map([['private-op-2', 19]]));
  expect(events()).toHaveLength(0);
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createTelemetryReporter,
  scrubTelemetryProps,
  setTelemetryEnabled,
  submitUserFeedback,
  TELEMETRY_ENABLED_STORAGE_KEY,
  TELEMETRY_MAX_OUTBOX_ITEMS,
  TELEMETRY_OUTBOX_STORAGE_KEY,
  TELEMETRY_OUTBOX_TTL_MS,
  type ClientAnomalyPayload,
  type TelemetryEventPayload,
} from '@heyta/app-host';

import {
  buildSanitizedSelector,
  installInteractionTelemetry,
  type InteractionTelemetryHandle,
} from '../src/lib/interaction-telemetry.js';

describe('telemetry-client: scrubTelemetryProps & outbox', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('strips all forbidden PII and user-content keys and truncates long strings', () => {
    const longValue = 'x'.repeat(400);
    const scrubbed = scrubTelemetryProps({
      email: 'user@example.com',
      password: 'hunter2',
      token: 'secret-jwt',
      secret: 'top-secret',
      content: 'private task content',
      body: 'private body',
      title: 'Buy milk',
      text: 'raw text',
      prompt: 'summarize my tasks',
      note: 'private note',
      passphrase: 'e2ee-passphrase',
      accessToken: 'nested-access-token',
      taskTitle: 'Do not leak',
      nested: {
        email: 'nested@example.com',
        safeNested: 'ok',
      },
      route: '/tasks',
      count: 3,
      ok: true,
      longMeta: longValue,
    });

    expect(scrubbed).toEqual({
      nested: { safeNested: 'ok' },
      route: '/tasks',
      count: 3,
      ok: true,
      longMeta: `${'x'.repeat(253)}...`,
    });
  });

  it('persists outbox in localStorage, enforces 200-item cap and 7-day TTL', () => {
    const reporter1 = createTelemetryReporter({
      baseUrl: 'https://api.example.com',
    });

    for (let i = 0; i < 205; i++) {
      reporter1.track({
        eventName: `evt_${i}`,
        category: 'ui',
        clientOccurredAt: Date.now() + i,
      });
    }

    const rawAfterCap = window.localStorage.getItem(TELEMETRY_OUTBOX_STORAGE_KEY);
    expect(rawAfterCap).not.toBeNull();

    // Rehydrate in a second reporter instance to verify persistence across reloads.
    const reporter2 = createTelemetryReporter({
      baseUrl: 'https://api.example.com',
    });
    const snap = reporter2.getOutboxSnapshot();
    expect(snap.events.length).toBe(TELEMETRY_MAX_OUTBOX_ITEMS);
    expect(snap.events[0]?.eventName).toBe('evt_5');
    expect(snap.events[199]?.eventName).toBe('evt_204');

    // Advance past 7-day TTL -> expired events are evicted, fresh anomaly stays.
    vi.advanceTimersByTime(TELEMETRY_OUTBOX_TTL_MS + 1000);
    reporter2.reportAnomaly({
      kind: 'js_error',
      message: 'fresh crash',
      occurredAt: Date.now(),
    });

    const afterTtl = reporter2.getOutboxSnapshot();
    expect(afterTtl.events.length).toBe(0);
    expect(afterTtl.anomalies.length).toBe(1);
    expect(afterTtl.anomalies[0]?.message).toBe('fresh crash');
  });

  it('batches up to 50 events + 30 anomalies, clears on 200, and keeps on network error', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const reporter = createTelemetryReporter({
      baseUrl: 'https://api.example.com/',
      getToken: () => 'tok-123',
      fetchImpl: fetchMock,
      platform: 'web',
    });

    for (let i = 0; i < 55; i++) {
      reporter.track({ eventName: `ev_${i}`, category: 'nav' });
    }
    for (let i = 0; i < 35; i++) {
      reporter.reportAnomaly({ kind: 'js_error', message: `err_${i}` });
    }

    // Network failure keeps all items intact.
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const failRes = await reporter.flush();
    expect(failRes.ok).toBe(false);
    expect(failRes.reason).toBe('network');
    expect(reporter.getOutboxSnapshot().events.length).toBe(55);
    expect(reporter.getOutboxSnapshot().anomalies.length).toBe(35);

    // 200 OK flushes 50 events + 30 anomalies and leaves the remainder (5 + 5).
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const okRes = await reporter.flush();
    expect(okRes).toMatchObject({ ok: true, sentEvents: 50, sentAnomalies: 30, status: 200 });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('https://api.example.com/api/telemetry/batch');
    expect((init?.headers as Record<string, string>)['authorization']).toBe('Bearer tok-123');

    const sentBody = JSON.parse(String(init?.body)) as {
      events: TelemetryEventPayload[];
      anomalies: ClientAnomalyPayload[];
    };
    expect(sentBody.events.length).toBe(50);
    expect(sentBody.anomalies.length).toBe(30);

    const remaining = reporter.getOutboxSnapshot();
    expect(remaining.events.length).toBe(5);
    expect(remaining.anomalies.length).toBe(5);
  });

  it('supports unauthenticated crash flush and respects telemetry opt-out toggle', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    setTelemetryEnabled(false);
    expect(window.localStorage.getItem(TELEMETRY_ENABLED_STORAGE_KEY)).toBe('false');

    const reporter = createTelemetryReporter({
      baseUrl: 'https://api.example.com',
      fetchImpl: fetchMock,
    });

    reporter.track({ eventName: 'app_opened', category: 'lifecycle' });
    reporter.reportAnomaly({ kind: 'boot_whitescreen', message: 'blank root' });

    const snap = reporter.getOutboxSnapshot();
    expect(snap.events.length).toBe(0);
    expect(snap.anomalies.length).toBe(1);

    const res = await reporter.flush();
    expect(res).toMatchObject({ ok: true, sentEvents: 0, sentAnomalies: 1 });

    const [, init] = fetchMock.mock.calls[0]!;
    expect((init?.headers as Record<string, string>)['authorization']).toBeUndefined();
  });

  it('submits user feedback and parses server { code, message } errors', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'fb_1' }), { status: 201 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'RATE_LIMITED', message: 'Slow down' }), {
          status: 429,
        }),
      );

    const ok = await submitUserFeedback(
      { baseUrl: 'https://api.example.com', getToken: () => 't1', fetchImpl: fetchMock },
      { title: 'Sync issue', detail: 'Details here', kind: 'bug', platform: 'web' },
    );
    expect(ok).toEqual({ ok: true, id: 'fb_1', status: 201 });

    const err = await submitUserFeedback(
      { baseUrl: 'https://api.example.com', fetchImpl: fetchMock },
      { title: 'Feature idea', kind: 'feature' },
    );
    expect(err).toEqual({
      ok: false,
      reason: 'invalid',
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Slow down',
    });
  });
});

describe('interaction-telemetry probes', () => {
  let rootEl: HTMLDivElement;
  let handle: InteractionTelemetryHandle | undefined;
  let originalElementFromPoint: typeof document.elementFromPoint | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
    document.body.innerHTML = '';
    rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);
    originalElementFromPoint = document.elementFromPoint;
  });

  afterEach(() => {
    handle?.uninstall();
    handle = undefined;
    if (originalElementFromPoint !== undefined) {
      document.elementFromPoint = originalElementFromPoint;
    } else {
      delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint;
    }
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  function createSpyReporter() {
    const anomalies: Parameters<Parameters<typeof installInteractionTelemetry>[0]['reporter']['reportAnomaly']>[0][] = [];
    return {
      anomalies,
      reporter: {
        reportAnomaly: (anomaly: (typeof anomalies)[number]) => {
          anomalies.push(anomaly);
        },
      },
    };
  }

  function clickAt(target: Element, clientX: number, clientY: number): void {
    target.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      }),
    );
  }

  it('builds sanitized selectors without leaking user text', () => {
    const btn = document.createElement('button');
    btn.setAttribute('data-testid', 'save-btn');
    btn.textContent = 'Secret User Task Title';
    rootEl.appendChild(btn);

    const selector = buildSanitizedSelector(btn);
    expect(selector).toBe('button[data-testid="save-btn"]');
    expect(selector).not.toContain('Secret');
  });

  it('detects rage_click for >= 3 clicks within <= 30px and <= 1000ms', () => {
    const { anomalies, reporter } = createSpyReporter();
    const btn = document.createElement('button');
    btn.id = 'stuck-btn';
    btn.textContent = 'Private Task Text';
    rootEl.appendChild(btn);

    handle = installInteractionTelemetry({
      reporter,
      rootElement: rootEl,
      getRoute: () => '/today',
    });

    clickAt(btn, 100, 100);
    vi.advanceTimersByTime(200);
    clickAt(btn, 108, 105);
    vi.advanceTimersByTime(200);
    clickAt(btn, 110, 108);

    const rage = anomalies.filter((a) => a.kind === 'rage_click');
    expect(rage.length).toBe(1);
    expect(rage[0]?.selector).toBe('button#stuck-btn');
    expect(rage[0]?.route).toBe('/today');
    expect(JSON.stringify(rage[0])).not.toContain('Private Task Text');
  });

  it('does not emit rage_click when clicks are outside 30px radius or > 1000ms apart', () => {
    const { anomalies, reporter } = createSpyReporter();
    const btn = document.createElement('button');
    btn.id = 'wide-btn';
    rootEl.appendChild(btn);

    handle = installInteractionTelemetry({ reporter, rootElement: rootEl });

    clickAt(btn, 10, 10);
    vi.advanceTimersByTime(100);
    clickAt(btn, 60, 10); // 50px away
    vi.advanceTimersByTime(100);
    clickAt(btn, 120, 10);

    vi.advanceTimersByTime(1100);
    clickAt(btn, 120, 10);
    vi.advanceTimersByTime(1100);
    clickAt(btn, 120, 10);

    expect(anomalies.filter((a) => a.kind === 'rage_click').length).toBe(0);
  });

  it('emits dead_click when no liveness occurs, suppresses when DOM mutates, and captures blockingSelector', async () => {
    const { anomalies, reporter } = createSpyReporter();
    const deadBtn = document.createElement('button');
    deadBtn.setAttribute('data-testid', 'dead-action');
    const liveBtn = document.createElement('button');
    liveBtn.setAttribute('data-testid', 'live-action');
    const ignoredBtn = document.createElement('button');
    ignoredBtn.setAttribute('data-testid', 'ignored-action');
    ignoredBtn.setAttribute('data-no-dead-click', 'true');
    const overlay = document.createElement('div');
    overlay.className = 'transparent-modal-backdrop';

    rootEl.append(deadBtn, liveBtn, ignoredBtn, overlay);

    document.elementFromPoint = vi.fn((x: number, y: number) => {
      if (x === 200 && y === 200) return overlay;
      return liveBtn;
    });

    handle = installInteractionTelemetry({
      reporter,
      rootElement: rootEl,
      getRoute: () => '/inbox',
      deadClickDelayMs: 800,
    });

    // 1. Live click: DOM mutates right after click -> no dead_click.
    clickAt(liveBtn, 50, 50);
    const toast = document.createElement('span');
    toast.textContent = 'Saved';
    rootEl.appendChild(toast);
    await vi.advanceTimersByTimeAsync(900);
    expect(anomalies.filter((a) => a.kind === 'dead_click').length).toBe(0);

    // 2. Ignored click: [data-no-dead-click] -> no dead_click.
    clickAt(ignoredBtn, 80, 80);
    await vi.advanceTimersByTimeAsync(900);
    expect(anomalies.filter((a) => a.kind === 'dead_click').length).toBe(0);

    // 3. Dead click intercepted by overlay -> emits dead_click with blockingSelector.
    clickAt(deadBtn, 200, 200);
    await vi.advanceTimersByTimeAsync(900);

    const dead = anomalies.filter((a) => a.kind === 'dead_click');
    expect(dead.length).toBe(1);
    expect(dead[0]?.selector).toBe('button[data-testid="dead-action"]');
    expect(dead[0]?.blockingSelector).toBe('div#root > div.transparent-modal-backdrop');
    expect(dead[0]?.route).toBe('/inbox');

    // 4. Subsequent click within 30s on same selector is throttled.
    clickAt(deadBtn, 200, 200);
    await vi.advanceTimersByTimeAsync(900);
    expect(anomalies.filter((a) => a.kind === 'dead_click').length).toBe(1);
  });

  it('clears dead_click when fetch activity occurs during observation window', async () => {
    const fetchSpy = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{}', { status: 200 }));
    const prevFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;

    try {
      const { anomalies, reporter } = createSpyReporter();
      const syncBtn = document.createElement('button');
      syncBtn.id = 'sync-now';
      rootEl.appendChild(syncBtn);

      handle = installInteractionTelemetry({
        reporter,
        rootElement: rootEl,
        deadClickDelayMs: 800,
      });

      clickAt(syncBtn, 10, 10);
      await globalThis.fetch('https://api.example.com/api/sync');
      await vi.advanceTimersByTimeAsync(900);

      expect(anomalies.filter((a) => a.kind === 'dead_click').length).toBe(0);
    } finally {
      handle?.uninstall();
      handle = undefined;
      globalThis.fetch = prevFetch;
    }
  });

  it('fires boot_whitescreen after 3500ms if root stays empty, and stays silent if content mounts', async () => {
    // Empty root case
    const emptySpy = createSpyReporter();
    handle = installInteractionTelemetry({
      reporter: emptySpy.reporter,
      rootElement: rootEl,
      getRoute: () => '/',
    });

    await vi.advanceTimersByTimeAsync(3499);
    expect(emptySpy.anomalies.filter((a) => a.kind === 'boot_whitescreen').length).toBe(0);

    await vi.advanceTimersByTimeAsync(1);
    const whitescreens = emptySpy.anomalies.filter((a) => a.kind === 'boot_whitescreen');
    expect(whitescreens.length).toBe(1);
    expect(whitescreens[0]?.selector).toBe('div#root');
    handle.uninstall();

    // Mounted content case
    const mountedSpy = createSpyReporter();
    const child = document.createElement('main');
    child.textContent = 'App loaded';
    rootEl.appendChild(child);

    handle = installInteractionTelemetry({
      reporter: mountedSpy.reporter,
      rootElement: rootEl,
    });
    await vi.advanceTimersByTimeAsync(4000);
    expect(mountedSpy.anomalies.filter((a) => a.kind === 'boot_whitescreen').length).toBe(0);
  });
});

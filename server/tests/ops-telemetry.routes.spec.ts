import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isApiErrorBody } from '@heyta/shared-schema';

const mocks = vi.hoisted(() => ({
  $transaction: vi.fn(),
  user: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  telemetryEvent: {
    createMany: vi.fn(),
    groupBy: vi.fn(),
    findMany: vi.fn(),
  },
  clientAnomalyEvent: {
    createMany: vi.fn(),
    findMany: vi.fn(),
  },
  serverAnomalyEvent: {
    create: vi.fn(),
    findMany: vi.fn(),
  },
  rateLimitHit: {
    create: vi.fn(),
    findMany: vi.fn(),
  },
  paymentEvent: {
    findMany: vi.fn(),
  },
  adminAuditLog: {
    create: vi.fn(),
    findMany: vi.fn(),
  },
  feedback: {
    create: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  operation: {
    groupBy: vi.fn(),
    findMany: vi.fn(),
  },
  accessSession: {
    findMany: vi.fn(),
  },
  checkoutOrder: {
    groupBy: vi.fn(),
    findMany: vi.fn(),
  },
  retentionCohort: {
    findMany: vi.fn(),
    deleteMany: vi.fn(),
    createMany: vi.fn(),
  },
  campaign: {
    create: vi.fn(),
    update: vi.fn(),
  },
  autoDiscount: {
    create: vi.fn(),
    update: vi.fn(),
    findUnique: vi.fn(),
  },
  pushTask: {
    create: vi.fn(),
    update: vi.fn(),
    findUnique: vi.fn(),
    updateMany: vi.fn(),
  },
  announcement: {
    findMany: vi.fn(),
  },
  accountNotification: {
    createMany: vi.fn(),
    create: vi.fn(),
  },
  moderationItem: {
    update: vi.fn(),
  },
  experiment: {
    create: vi.fn(),
    update: vi.fn(),
  },
  exportTask: {
    create: vi.fn(),
    update: vi.fn(),
    findUnique: vi.fn(),
  },
}));

vi.mock('../src/db', () => ({ prisma: mocks }));

const authMocks = vi.hoisted(() => ({
  verifyToken: vi.fn(),
}));

vi.mock('../src/auth', () => ({
  verifyToken: authMocks.verifyToken,
  verifyRevocationToken: authMocks.verifyToken,
}));

import { attachErrorEnvelope } from '../src/api-error';
import { opsAdminRoutes } from '../src/admin/ops.routes';
import {
  recordAdminAudit,
  recordRateLimitHit,
  recordServerAnomaly,
  scrubTelemetryProps,
} from '../src/telemetry/anomaly-recorder';
import { telemetryRoutes } from '../src/telemetry/telemetry.routes';

const AUTH = { authorization: 'Bearer valid-token' };

let app: FastifyInstance;

beforeEach(async () => {
  vi.clearAllMocks();

  authMocks.verifyToken.mockResolvedValue({
    valid: true,
    userId: 7,
    email: 'admin@example.test',
    tokenVersion: 1,
    sessionId: null,
  });
  mocks.user.findUnique.mockResolvedValue({ isAdmin: true });
  mocks.user.count.mockResolvedValue(0);
  mocks.user.findMany.mockResolvedValue([]);
  mocks.$transaction.mockImplementation((arg: unknown) => {
    if (typeof arg === 'function') {
      return Promise.resolve().then(() => (arg as (tx: typeof mocks) => unknown)(mocks));
    }
    return Promise.all(arg as Promise<unknown>[]);
  });
  mocks.announcement.findMany.mockResolvedValue([]);
  mocks.accountNotification.createMany.mockResolvedValue({count: 2});
  mocks.accountNotification.create.mockResolvedValue({ id: 1 });
  mocks.pushTask.findUnique.mockResolvedValue(null);
  mocks.pushTask.updateMany.mockResolvedValue({ count: 0 });
  mocks.telemetryEvent.createMany.mockResolvedValue({ count: 0 });
  mocks.telemetryEvent.groupBy.mockResolvedValue([]);
  mocks.telemetryEvent.findMany.mockResolvedValue([]);
  mocks.clientAnomalyEvent.createMany.mockResolvedValue({ count: 0 });
  mocks.clientAnomalyEvent.findMany.mockResolvedValue([]);
  mocks.serverAnomalyEvent.create.mockResolvedValue({ id: 1 });
  mocks.serverAnomalyEvent.findMany.mockResolvedValue([]);
  mocks.rateLimitHit.create.mockResolvedValue({ id: 1 });
  mocks.rateLimitHit.findMany.mockResolvedValue([]);
  mocks.paymentEvent.findMany.mockResolvedValue([]);
  mocks.adminAuditLog.create.mockResolvedValue({ id: 1 });
  mocks.adminAuditLog.findMany.mockResolvedValue([]);
  mocks.operation.groupBy.mockResolvedValue([]);
  mocks.operation.findMany.mockResolvedValue([]);
  mocks.accessSession.findMany.mockResolvedValue([]);
  mocks.checkoutOrder.groupBy.mockResolvedValue([]);
  mocks.checkoutOrder.findMany.mockResolvedValue([]);
  mocks.retentionCohort.findMany.mockResolvedValue([]);
  mocks.retentionCohort.deleteMany.mockResolvedValue({ count: 0 });
  mocks.retentionCohort.createMany.mockResolvedValue({ count: 0 });
  mocks.feedback.findMany.mockResolvedValue([]);

  app = Fastify({ logger: false });
  attachErrorEnvelope(app);
  await app.register(telemetryRoutes, { prefix: '/api' });
  await app.register(opsAdminRoutes, { prefix: '/api/admin' });
  await app.ready();
});

afterEach(async () => {
  await app.close();
});

describe('anomaly-recorder & PII scrubber', () => {
  it('scrubs forbidden PII/content keys recursively and truncates strings', () => {
    const scrubbed = scrubTelemetryProps({
      email: 'alice@example.com',
      password: 'secret-pw',
      token: 'tok-123',
      secret: 's',
      content: 'task body',
      body: 'body',
      title: 'secret task',
      text: 'hello',
      prompt: 'write a poem',
      note: 'private note',
      passphrase: 'vault-passphrase',
      userEmail: 'nested@example.com',
      task_title: 'should drop',
      nested: {
        authToken: 'drop-me',
        keepCount: 42,
      },
      safeFlag: true,
      longStr: 'a'.repeat(300),
      authHeader: 'Bearer super.secret.jwt',
    });

    expect(scrubbed).toEqual({
      nested: { keepCount: 42 },
      safeFlag: true,
      longStr: `${'a'.repeat(253)}...`,
      authHeader: 'Bearer [REDACTED]',
    });
  });

  it('recordServerAnomaly / recordRateLimitHit / recordAdminAudit strip queries and never throw', async () => {
    mocks.serverAnomalyEvent.create.mockRejectedValueOnce(new Error('db down'));
    mocks.rateLimitHit.create.mockImplementationOnce(() => {
      throw new Error('sync boom');
    });
    mocks.adminAuditLog.create.mockRejectedValueOnce(new Error('db down'));

    expect(() =>
      recordServerAnomaly({
        kind: 'http_5xx',
        route: '/api/sync/ops?token=leak',
        statusCode: 500,
        errorCode: 'internal_error',
        message: 'x'.repeat(500),
        userId: 7,
      }),
    ).not.toThrow();

    expect(() =>
      recordRateLimitHit({
        endpoint: '/api/auth/login?email=a@b.c',
        limitVal: 'max_5',
      }),
    ).not.toThrow();

    expect(() =>
      recordAdminAudit({
        actorUserId: 7,
        targetUserId: 9,
        action: 'user.unlock',
        resource: 'user',
        resourceId: 9,
        diffJson: { email: 'secret@example.test', safeKey: 'ok' },
      }),
    ).not.toThrow();

    expect(mocks.serverAnomalyEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          route: '/api/sync/ops',
          message: `${'x'.repeat(397)}...`,
        }),
      }),
    );
    expect(mocks.adminAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          diffJson: { safeKey: 'ok' },
        }),
      }),
    );
  });
});

describe('telemetryRoutes (/api/telemetry/* & /api/feedback*)', () => {
  it('accepts anonymous batch telemetry and scrubs PII + query strings', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      payload: {
        platform: 'web',
        appVersion: '19.0.0',
        sessionId: 'sess-1',
        events: [
          {
            eventName: 'app_boot',
            category: 'lifecycle',
            route: '/app/inbox?secret=123',
            props: { email: 'hide@me.com', view: 'inbox' },
            clientOccurredAt: 1700000000000,
          },
        ],
        anomalies: [
          {
            kind: 'dead_click',
            route: '/app/settings?tab=billing',
            selector: 'button#pay',
            blockingSelector: '.modal-backdrop',
            message: 'No handler attached',
            meta: { token: 'jwt-secret', retries: 2 },
            occurredAt: 1700000001000,
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, acceptedEvents: 1, acceptedAnomalies: 1 });
    expect(mocks.$transaction.mock.calls[0]?.[0]).toHaveLength(2);
    expect(mocks.telemetryEvent.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          userId: null,
          eventName: 'app_boot',
          route: '/app/inbox',
          propsJson: { view: 'inbox' },
        }),
      ],
    });
    expect(mocks.clientAnomalyEvent.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          userId: null,
          kind: 'dead_click',
          route: '/app/settings',
          selector: 'button#pay',
          blockingSelector: '.modal-backdrop',
          metaJson: { retries: 2 },
        }),
      ],
    });
  });

  it('attaches userId when valid Bearer JWT is supplied, and falls back to null on invalid token', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: AUTH,
      payload: {
        events: [{ eventName: 'sync_ok', category: 'sync' }],
      },
    });

    expect(mocks.telemetryEvent.createMany).toHaveBeenLastCalledWith({
      data: [expect.objectContaining({ userId: 7, eventName: 'sync_ok' })],
    });

    authMocks.verifyToken.mockResolvedValueOnce({ valid: false, reason: 'expired', code: 'TOKEN_INVALID' });
    const anonRes = await app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { authorization: 'Bearer expired' },
      payload: {
        anomalies: [{ kind: 'boot_whitescreen', message: 'blank root' }],
      },
    });
    expect(anonRes.statusCode).toBe(200);
    expect(mocks.clientAnomalyEvent.createMany).toHaveBeenLastCalledWith({
      data: [expect.objectContaining({ userId: null, kind: 'boot_whitescreen' })],
    });
  });

  it('rejects oversized telemetry batches with { code, message } envelope', async () => {
    const events = Array.from({ length: 51 }, (_, i) => ({
      eventName: `ev_${i}`,
      category: 'product',
    }));
    const res = await app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      payload: { events },
    });

    expect(res.statusCode).toBe(400);
    expect(isApiErrorBody(res.json())).toBe(true);
    expect(res.json().code).toBe('invalid_telemetry_batch');
  });

  it('requires auth for POST /api/feedback and GET /api/feedback/mine', async () => {
    const unauthPost = await app.inject({
      method: 'POST',
      url: '/api/feedback',
      payload: { title: 'Bug', kind: 'bug' },
    });
    expect(unauthPost.statusCode).toBe(401);
    expect(isApiErrorBody(unauthPost.json())).toBe(true);

    mocks.feedback.create.mockResolvedValue({
      id: 42,
      userId: 7,
      title: 'Sync stuck',
      detail: 'Stuck on loading',
      kind: 'bug',
      status: 'open',
      appVersion: '19.0.0',
      platform: 'web',
      replyNote: null,
      createdAt: 1700000000000n,
      updatedAt: 1700000000000n,
    });

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/feedback',
      headers: AUTH,
      payload: {
        title: 'Sync stuck',
        detail: 'Stuck on loading',
        kind: 'bug',
        platform: 'web',
        appVersion: '19.0.0',
      },
    });
    expect(createRes.statusCode).toBe(200);
    expect(createRes.json()).toEqual({
      ok: true,
      id: 42,
      item: expect.objectContaining({
        id: 42,
        userId: 7,
        title: 'Sync stuck',
        status: 'open',
        createdAt: 1700000000000,
      }),
    });

    mocks.feedback.findMany.mockResolvedValue([
      {
        id: 42,
        userId: 7,
        title: 'Sync stuck',
        detail: null,
        kind: 'bug',
        status: 'open',
        appVersion: '19.0.0',
        platform: 'web',
        replyNote: null,
        createdAt: 1700000000000n,
        updatedAt: 1700000000000n,
      },
    ]);

    const mineRes = await app.inject({
      method: 'GET',
      url: '/api/feedback/mine',
      headers: AUTH,
    });
    expect(mineRes.statusCode).toBe(200);
    expect(mineRes.json().total).toBe(1);
    expect(mocks.feedback.findMany).toHaveBeenCalledWith({
      where: { userId: 7 },
      orderBy: { id: 'desc' },
      take: 50,
    });
  });
});

describe('opsAdminRoutes (/api/admin/*)', () => {
  it('enforces requireAdmin across all ops endpoints (401 without token, 403 for non-admin)', async () => {
    const routes: Array<[string, string]> = [
      ['GET', '/api/admin/anomalies'],
      ['GET', '/api/admin/telemetry/funnel'],
      ['POST', '/api/admin/retention/recompute'],
      ['GET', '/api/admin/admin-actions'],
      ['GET', '/api/admin/channel-revenue'],
      ['PATCH', '/api/admin/feedback/1'],
      ['POST', '/api/admin/campaigns'],
      ['PATCH', '/api/admin/campaigns/1'],
      ['POST', '/api/admin/auto-discounts'],
      ['PATCH', '/api/admin/auto-discounts/1'],
      ['POST', '/api/admin/push-tasks'],
      ['POST', '/api/admin/push-tasks/1/send'],
      ['POST', '/api/admin/moderation/1/decide'],
      ['POST', '/api/admin/experiments'],
      ['PATCH', '/api/admin/experiments/1'],
      ['POST', '/api/admin/export-tasks'],
      ['GET', '/api/admin/export-tasks/1/download'],
    ];

    for (const [method, url] of routes) {
      const noToken = await app.inject({ method: method as never, url });
      expect(noToken.statusCode, `${method} ${url} without token`).toBe(401);
      expect(isApiErrorBody(noToken.json())).toBe(true);

      mocks.user.findUnique.mockResolvedValueOnce({ isAdmin: false });
      const nonAdmin = await app.inject({ method: method as never, url, headers: AUTH });
      expect(nonAdmin.statusCode, `${method} ${url} non-admin`).toBe(403);
      expect(isApiErrorBody(nonAdmin.json())).toBe(true);
    }
  });

  it('GET /api/admin/anomalies groups dead/rage click hotspots and serializes events', async () => {
    mocks.clientAnomalyEvent.findMany.mockResolvedValue([
      {
        id: 1,
        userId: 7,
        kind: 'dead_click',
        platform: 'web',
        appVersion: '19.0.0',
        route: '/app/tasks?id=1',
        selector: 'button.save',
        blockingSelector: null,
        message: 'No click response',
        errorCode: null,
        metaJson: null,
        occurredAt: 1700000001000n,
        receivedAt: 1700000001000n,
      },
      {
        id: 2,
        userId: 8,
        kind: 'rage_click',
        platform: 'web',
        appVersion: '19.0.0',
        route: '/app/tasks',
        selector: 'button.save',
        blockingSelector: '.overlay',
        message: 'Repeated clicks',
        errorCode: null,
        metaJson: null,
        occurredAt: 1700000005000n,
        receivedAt: 1700000005000n,
      },
      {
        id: 3,
        userId: null,
        kind: 'js_error',
        platform: 'web',
        appVersion: '19.0.0',
        route: '/app/inbox',
        selector: null,
        blockingSelector: null,
        message: 'TypeError',
        errorCode: 'ERR_JS',
        metaJson: null,
        occurredAt: 1700000002000n,
        receivedAt: 1700000002000n,
      },
    ]);
    mocks.serverAnomalyEvent.findMany.mockResolvedValue([
      {
        id: 10,
        kind: 'http_5xx',
        route: '/api/sync/ops',
        statusCode: 500,
        errorCode: 'internal_error',
        message: 'Crash',
        userId: 7,
        occurredAt: 1700000003000n,
      },
    ]);
    mocks.rateLimitHit.findMany.mockResolvedValue([
      { id: 11, endpoint: '/api/auth/login', limitVal: '10/15m', hits: 1, at: 1700000004000n },
    ]);
    mocks.paymentEvent.findMany.mockResolvedValue([
      {
        id: 12,
        provider: 'stripe',
        providerEventId: 'evt_1',
        eventType: 'invoice.paid',
        subscriptionId: 3,
        occurredAt: 1700000000000n,
        receivedAt: 1700000001000n,
        processedAt: 1700000002000n,
      },
    ]);

    const res = await app.inject({ method: 'GET', url: '/api/admin/anomalies', headers: AUTH });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.hotspots).toEqual([
      {
        route: '/app/tasks',
        selector: 'button.save',
        kind: 'rage_click',
        count: 2,
        blockingSelector: '.overlay',
        lastSeenAt: 1700000005000,
      },
    ]);
    expect(body.summary).toEqual({
      clientTotal: 3,
      deadClicks: 1,
      rageClicks: 1,
      jsErrors: 1,
      hotspotCount: 1,
      serverTotal: 1,
      rateLimitTotal: 1,
      paymentEventTotal: 1,
    });
  });

  it('GET /api/admin/telemetry/funnel & GET /api/admin/channel-revenue aggregate data cleanly', async () => {
    mocks.user.count.mockResolvedValue(10);
    mocks.telemetryEvent.groupBy
      .mockResolvedValueOnce([{ userId: 1 }, { userId: 2 }])
      .mockResolvedValueOnce([{ eventName: 'app_boot', _count: { id: 15 }, _max: { receivedAt: 1700000000000n } }]);
    mocks.operation.groupBy.mockResolvedValue([{ userId: 2 }, { userId: 3 }]);
    mocks.checkoutOrder.groupBy
      .mockResolvedValueOnce([
        { userId: 1, _count: { id: 2 } },
        { userId: 2, _count: { id: 1 } },
      ])
      .mockResolvedValueOnce([
        {
          provider: 'wechat',
          region: 'CN',
          currency: 'CNY',
          _count: { id: 3 },
          _sum: { finalAmountMinor: 1500 },
        },
      ]);
    mocks.retentionCohort.findMany.mockResolvedValue([
      { id: 1, cohort: '2026-12-01', d1: 50, d7: 25, d30: null, createdAt: 1700000000000n },
    ]);

    const funnelRes = await app.inject({ method: 'GET', url: '/api/admin/telemetry/funnel', headers: AUTH });
    expect(funnelRes.statusCode).toBe(200);
    expect(funnelRes.json()).toEqual({
      funnel: { registered: 10, activated: 3, paid: 2, renewed: 1 },
      topEvents: [{ eventName: 'app_boot', count: 15, lastReceivedAt: 1700000000000 }],
      cohorts: [{ id: 1, cohort: '2026-12-01', d1: 50, d7: 25, d30: null, createdAt: 1700000000000 }],
    });

    const revRes = await app.inject({ method: 'GET', url: '/api/admin/channel-revenue', headers: AUTH });
    expect(revRes.statusCode).toBe(200);
    expect(revRes.json()).toEqual({
      items: [
        {
          id: 'wechat:CN:CNY',
          provider: 'wechat',
          region: 'CN',
          currency: 'CNY',
          orders: 3,
          revenueMinor: 1500,
        },
      ],
      total: 1,
    });
  });

  it('POST /api/admin/retention/recompute computes D1/D7/D30 and writes audit log', async () => {
    const now = Date.now();
    const tenDaysAgo = new Date(now - 10 * 86_400_000);
    const cohortDay = tenDaysAgo.toISOString().slice(0, 10);
    const d1Ms = BigInt(Date.parse(`${cohortDay}T00:00:00.000Z`) + 86_400_000 + 3600_000);

    mocks.user.findMany.mockResolvedValue([
      { id: 1, createdAt: tenDaysAgo },
      { id: 2, createdAt: tenDaysAgo },
    ]);
    mocks.telemetryEvent.findMany.mockResolvedValue([{ userId: 1, receivedAt: d1Ms }]);
    mocks.retentionCohort.findMany.mockResolvedValue([
      { id: 5, cohort: cohortDay, d1: 50, d7: 0, d30: null, createdAt: BigInt(now) },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/retention/recompute',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(200);
    expect(mocks.retentionCohort.deleteMany).toHaveBeenCalledWith({
      where: { cohort: { in: [cohortDay] } },
    });
    expect(mocks.retentionCohort.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          cohort: cohortDay,
          d1: 50,
          d7: 0,
          d30: null,
        }),
      ],
    });
    expect(mocks.adminAuditLog.create).toHaveBeenCalled();
  });

  it('POST /api/admin/retention/recompute covers 33 cohort days, computes matured D30, and leaves unended days unknown', async () => {
    const nowMs = Date.UTC(2026, 11, 31, 12, 0, 0);
    const dayMs = 86_400_000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(nowMs);

    try {
      const cohortDates: string[] = [];
      const users = Array.from({ length: 33 }, (_, i) => {
        const createdAt = new Date(nowMs - (32 - i) * dayMs);
        cohortDates.push(createdAt.toISOString().slice(0, 10));
        return { id: 100 + i, createdAt };
      });
      const registered31DaysAgo = users[1];
      const registered31DaysAgoDay = registered31DaysAgo.createdAt.toISOString().slice(0, 10);
      const yesterdayActivity = Date.UTC(2026, 11, 30, 10, 0, 0);

      mocks.user.findMany.mockResolvedValue(users);
      mocks.telemetryEvent.findMany
        .mockResolvedValueOnce(Array.from({length: 2000}, (_, i) => ({
          id:i+1, userId: 5000, receivedAt: BigInt(yesterdayActivity),
        })))
        .mockResolvedValueOnce([
          { id:2001, userId: registered31DaysAgo.id, receivedAt: BigInt(yesterdayActivity) },
          { id:2002, userId: registered31DaysAgo.id, receivedAt: BigInt(yesterdayActivity + 3600000) },
        ]);
      mocks.retentionCohort.findMany.mockResolvedValue([]);

      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/retention/recompute',
        headers: AUTH,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().recomputed).toBe(33);
      expect(mocks.$transaction).toHaveBeenCalledTimes(1);
      expect(mocks.retentionCohort.deleteMany).toHaveBeenCalledWith({
        where: { cohort: { in: [...cohortDates].sort((a, b) => b.localeCompare(a)) } },
      });
      const created = mocks.retentionCohort.createMany.mock.calls[0][0].data as Array<{
        cohort: string;
        d1: number | null;
        d7: number | null;
        d30: number | null;
      }>;
      expect(created).toHaveLength(33);
      expect(created.find((row) => row.cohort === registered31DaysAgoDay)).toMatchObject({
        cohort: '2026-11-30',
        d30: 100,
      });
      expect(created.find((row) => row.cohort === '2026-12-31')).toMatchObject({
        d1: null,
        d7: null,
        d30: null,
      });
      expect(mocks.user.findMany.mock.calls[0][0]).not.toHaveProperty('take');
      expect(mocks.telemetryEvent.findMany).toHaveBeenCalledTimes(2);
      expect(mocks.telemetryEvent.findMany.mock.calls[1][0].where.id).toEqual({gt:2000});
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('PATCH /api/admin/feedback/:id 仅改状态时不覆盖历史回复', async () => {
    const nowBig = 1700000000000n;
    mocks.feedback.update.mockResolvedValue({
      id: 1,
      userId: 5,
      title: 'Issue',
      detail: 'More info',
      kind: 'bug',
      status: 'progress',
      appVersion: '1.0',
      platform: 'web',
      replyNote: '历史回复保留',
      createdAt: nowBig,
      updatedAt: nowBig,
    });

    const res = await app.inject({
      method: 'PATCH',
      url: '/api/admin/feedback/1',
      headers: AUTH,
      payload: { status: 'progress' },
    });

    expect(res.statusCode).toBe(200);
    const updateData = mocks.feedback.update.mock.calls[0]?.[0]?.data as Record<string, unknown>;
    expect(updateData.status).toBe('progress');
    expect(updateData).not.toHaveProperty('replyNote');
    expect(res.json().item.replyNote).toBe('历史回复保留');
  });

  it('handles feedback/campaign/auto-discount/push/moderation/experiment mutations + 404 P2025 + audit log', async () => {
    const nowBig = 1700000000000n;

    mocks.feedback.update.mockResolvedValue({
      id: 1,
      userId: 5,
      title: 'Issue',
      detail: 'More info',
      kind: 'bug',
      status: 'closed',
      appVersion: '1.0',
      platform: 'web',
      replyNote: 'Fixed in 1.1',
      createdAt: nowBig,
      updatedAt: nowBig,
    });
    const fbRes = await app.inject({
      method: 'PATCH',
      url: '/api/admin/feedback/1',
      headers: AUTH,
      payload: { status: 'closed', replyNote: 'Fixed in 1.1' },
    });
    expect(fbRes.statusCode).toBe(200);
    expect(fbRes.json().item.status).toBe('closed');

    mocks.campaign.create.mockResolvedValue({
      id: 2,
      name: 'Winter Sale',
      type: 'seasonal',
      status: 'draft',
      discount: '20%',
      startAt: null,
      endAt: null,
      createdAt: nowBig,
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/admin/campaigns',
          headers: AUTH,
          payload: { name: 'Winter Sale', type: 'seasonal', discount: '20%' },
        })
      ).statusCode,
    ).toBe(200);

    mocks.campaign.update.mockRejectedValueOnce(Object.assign(new Error('Not found'), { code: 'P2025' }));
    const camp404 = await app.inject({
      method: 'PATCH',
      url: '/api/admin/campaigns/999',
      headers: AUTH,
      payload: { status: 'active' },
    });
    expect(camp404.statusCode).toBe(404);
    expect(isApiErrorBody(camp404.json())).toBe(true);

    mocks.autoDiscount.create.mockResolvedValue({
      id: 3,
      name: 'First Order',
      condition: 'v1:first_purchase',
      off: '10%',
      active: true,
      createdAt: nowBig,
    });
    const autoCreate = await app.inject({
      method: 'POST',
      url: '/api/admin/auto-discounts',
      headers: AUTH,
      payload: { name: 'First Order', condition: 'first_purchase', off: '10%' },
    });
    expect(autoCreate.statusCode).toBe(200);
    expect(mocks.autoDiscount.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        condition: 'v1:first_purchase',
        off: '10%',
        active: true,
      }),
    });

    mocks.autoDiscount.update.mockResolvedValue({
      id: 3,
      name: 'First Order',
      condition: 'v1:first_purchase',
      off: '10%',
      active: false,
      createdAt: nowBig,
    });
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: '/api/admin/auto-discounts/3',
          headers: AUTH,
          payload: { active: false },
        })
      ).json().item.active,
    ).toBe(false);

    mocks.announcement.findMany.mockResolvedValue([
      {
        id: 12,
        title: 'Scheduled maintenance',
        body: 'Details',
        level: 'info',
        publishedAt: 1n,
        expiresAt: null,
        createdBy: 7,
        createdAt: nowBig,
        updatedAt: nowBig,
      },
    ]);
    mocks.pushTask.create.mockResolvedValue({
      id: 4,
      title: 'announcement:12',
      target: 'all',
      status: 'draft',
      sentAt: null,
      createdAt: nowBig,
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/admin/push-tasks',
          headers: AUTH,
          payload: { title: 'announcement:12', target: 'all' },
        })
      ).statusCode,
    ).toBe(200);

    mocks.pushTask.findUnique.mockResolvedValue({
      id: 4,
      title: 'announcement:12',
      target: 'all',
      status: 'draft',
      sentAt: null,
      createdAt: nowBig,
    });
    mocks.pushTask.updateMany.mockResolvedValue({ count: 1 });
    mocks.user.findMany.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    expect(
      (await app.inject({ method: 'POST', url: '/api/admin/push-tasks/4/send', headers: AUTH })).json().item.status,
    ).toBe('delivered');

    mocks.moderationItem.update.mockResolvedValue({
      id: 5,
      item: 'Template #1',
      author: 'u1',
      kind: 'template',
      status: 'approved',
      createdAt: nowBig,
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/admin/moderation/5/decide',
          headers: AUTH,
          payload: { status: 'approved', reason: 'Looks safe' },
        })
      ).json().item.status,
    ).toBe('approved');

    mocks.experiment.create.mockResolvedValue({
      id: 6,
      name: 'Paywall CTA',
      hypothesis: 'Shorter copy converts better',
      status: 'draft',
      lift: null,
      createdAt: nowBig,
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/admin/experiments',
          headers: AUTH,
          payload: { name: 'Paywall CTA', hypothesis: 'Shorter copy converts better' },
        })
      ).statusCode,
    ).toBe(200);

    mocks.experiment.update.mockResolvedValue({
      id: 6,
      name: 'Paywall CTA',
      hypothesis: 'Shorter copy converts better',
      status: 'running',
      lift: '+4.2%',
      createdAt: nowBig,
    });
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: '/api/admin/experiments/6',
          headers: AUTH,
          payload: { status: 'running', lift: '+4.2%' },
        })
      ).json().item.lift,
    ).toBe('+4.2%');

    expect(mocks.adminAuditLog.create).toHaveBeenCalledTimes(9);
  });

  it('auto-discount rejects non-v1 conditions/invalid percentages and cannot enable legacy rules', async () => {
    const invalidPayloads = [
      { name: 'Bad condition', condition: 'VIP', off: '10%' },
      { name: 'Zero', condition: 'all', off: '0%' },
      { name: 'Hundred', condition: 'all', off: '100%' },
      { name: 'Decimal', condition: 'all', off: '12.5%' },
      { name: 'Bare', condition: 'all', off: '20' },
      { name: 'Padded', condition: 'all', off: '01%' },
    ];
    for (const payload of invalidPayloads) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/auto-discounts',
        headers: AUTH,
        payload,
      });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(isApiErrorBody(res.json())).toBe(true);
    }
    expect(mocks.autoDiscount.create).not.toHaveBeenCalled();

    mocks.autoDiscount.create.mockResolvedValue({
      id: 8,
      name: 'All good',
      condition: 'v1:all',
      off: '99%',
      active: true,
      createdAt: 1700000000000n,
    });
    const ok = await app.inject({
      method: 'POST',
      url: '/api/admin/auto-discounts',
      headers: AUTH,
      payload: { name: 'All good', condition: 'all', off: '99%' },
    });
    expect(ok.statusCode).toBe(200);
    expect(mocks.autoDiscount.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ condition: 'v1:all', off: '99%' }),
    });

    mocks.autoDiscount.findUnique.mockResolvedValueOnce({
      id: 9,
      name: 'Legacy',
      condition: 'VIP',
      off: '20%',
      active: false,
      createdAt: 1700000000000n,
    });
    const legacy = await app.inject({
      method: 'PATCH',
      url: '/api/admin/auto-discounts/9',
      headers: AUTH,
      payload: { active: true },
    });
    expect(legacy.statusCode).toBe(400);
    expect(legacy.json().code).toBe('legacy_auto_discount_not_enableable');
    expect(mocks.autoDiscount.update).not.toHaveBeenCalled();
  });

  it('push create requires an active announcement reference and explicit target', async () => {
    const freeText = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks',
      headers: AUTH,
      payload: { title: 'Release v19', target: 'all' },
    });
    expect(freeText.statusCode).toBe(400);
    expect(isApiErrorBody(freeText.json())).toBe(true);

    const missingTarget = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks',
      headers: AUTH,
      payload: { title: 'announcement:12' },
    });
    expect(missingTarget.statusCode).toBe(400);

    const badTarget = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks',
      headers: AUTH,
      payload: { title: 'announcement:12', target: 'everyone' },
    });
    expect(badTarget.statusCode).toBe(400);
    expect(mocks.pushTask.create).not.toHaveBeenCalled();

    mocks.announcement.findMany.mockResolvedValueOnce([
      {
        id: 12,
        title: 'Scheduled maintenance',
        body: 'Details',
        level: 'info',
        publishedAt: 1n,
        expiresAt: null,
        createdBy: 7,
        createdAt: 1n,
        updatedAt: 1n,
      },
    ]);
    const inactive = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks',
      headers: AUTH,
      payload: { title: 'announcement:99', target: 'all' },
    });
    expect(inactive.statusCode).toBe(409);
    expect(inactive.json().code).toBe('announcement_not_active');
    expect(mocks.pushTask.create).not.toHaveBeenCalled();

    mocks.announcement.findMany.mockResolvedValueOnce([
      {
        id: 12,
        title: 'Scheduled maintenance',
        body: 'Details',
        level: 'info',
        publishedAt: 1n,
        expiresAt: null,
        createdBy: 7,
        createdAt: 1n,
        updatedAt: 1n,
      },
    ]);
    mocks.pushTask.create.mockResolvedValueOnce({
      id: 4,
      title: 'announcement:12',
      target: 'user:123',
      status: 'draft',
      sentAt: null,
      createdAt: 1n,
    });
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks',
      headers: AUTH,
      payload: { title: 'announcement:12', target: 'user:123' },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().item).toMatchObject({
      id: 4,
      title: 'announcement:12',
      target: 'user:123',
      status: 'draft',
    });
    expect(mocks.pushTask.create).toHaveBeenCalledTimes(1);
  });

  it('push send atomically claims a draft and writes the fixed notification to the explicit user', async () => {
    mocks.announcement.findMany.mockResolvedValue([
      {
        id: 12,
        title: 'Scheduled maintenance',
        body: 'Details',
        level: 'info',
        publishedAt: 1n,
        expiresAt: null,
        createdBy: 7,
        createdAt: 1n,
        updatedAt: 1n,
      },
    ]);
    mocks.pushTask.findUnique.mockResolvedValue({
      id: 4,
      title: 'announcement:12',
      target: 'user:123',
      status: 'draft',
      sentAt: null,
      createdAt: 1n,
    });
    mocks.pushTask.updateMany.mockResolvedValue({ count: 1 });

    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks/4/send',
      headers: AUTH,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().item.status).toBe('delivered');
    expect(typeof res.json().item.sentAt).toBe('number');
    expect(mocks.pushTask.updateMany).toHaveBeenCalledWith({
      where: { id: 4, status: 'draft' },
      data: { status: 'delivered', sentAt: expect.any(BigInt) },
    });
    expect(mocks.accountNotification.create).toHaveBeenCalledTimes(1);
    expect(mocks.accountNotification.create).toHaveBeenCalledWith({
      data: {
        userId: 123,
        kind: 'announcement-published',
        payload: { announcementId: 12 },
        createdAt: expect.any(BigInt),
      },
    });
    expect(mocks.adminAuditLog.create).toHaveBeenCalled();
  });

  it('push send all fans out only to existing users and zero recipients fails', async () => {
    const active = {
      id: 12,
      title: 'Scheduled maintenance',
      body: 'Details',
      level: 'info',
      publishedAt: 1n,
      expiresAt: null,
      createdBy: 7,
      createdAt: 1n,
      updatedAt: 1n,
    };
    mocks.announcement.findMany.mockResolvedValue([active]);
    mocks.pushTask.findUnique.mockResolvedValue({
      id: 5,
      title: 'announcement:12',
      target: 'all',
      status: 'draft',
      sentAt: null,
      createdAt: 1n,
    });
    mocks.pushTask.updateMany.mockResolvedValue({ count: 1 });
    mocks.user.findMany.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);

    const allRes = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks/5/send',
      headers: AUTH,
    });
    expect(allRes.statusCode).toBe(200);
    expect(allRes.json().item.status).toBe('delivered');
    expect(mocks.user.findMany).toHaveBeenCalledWith({ where: { isVerified: 1 }, select: { id: true } });
    expect(mocks.accountNotification.createMany).toHaveBeenCalledWith({
      data: [1, 2].map(userId => ({userId, kind: 'announcement-published', payload: {announcementId: 12}, createdAt: expect.any(BigInt)}))
    });

    mocks.accountNotification.create.mockClear();
    mocks.pushTask.updateMany.mockClear();
    mocks.pushTask.updateMany.mockResolvedValue({ count: 0 });
    mocks.user.findMany.mockResolvedValueOnce([]);
    mocks.pushTask.findUnique.mockResolvedValueOnce({
      id: 5,
      title: 'announcement:12',
      target: 'all',
      status: 'draft',
      sentAt: null,
      createdAt: 1n,
    });
    const emptyRes = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks/5/send',
      headers: AUTH,
    });
    expect(emptyRes.statusCode).toBe(409);
    expect(emptyRes.json().code).toBe('push_task_no_recipients');
    expect(mocks.pushTask.updateMany).not.toHaveBeenCalled();
    expect(mocks.accountNotification.create).not.toHaveBeenCalled();
  });

  it('push send rejects legacy drafts, historical sent rows and inactive announcements', async () => {
    const cases = [
      {
        task: { id: 6, title: 'Release v19', target: 'all', status: 'draft', sentAt: null, createdAt: 1n },
        code: 'legacy_push_task_draft',
      },
      {
        task: { id: 7, title: 'announcement:12', target: 'everyone', status: 'draft', sentAt: null, createdAt: 1n },
        code: 'legacy_push_task_draft',
      },
      {
        task: { id: 8, title: 'announcement:12', target: 'all', status: 'sent', sentAt: 1n, createdAt: 1n },
        code: 'legacy_push_task_not_deliverable',
      },
    ];
    for (const item of cases) {
      mocks.pushTask.findUnique.mockResolvedValueOnce(item.task);
      const res = await app.inject({
        method: 'POST',
        url: `/api/admin/push-tasks/${String(item.task.id)}/send`,
        headers: AUTH,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe(item.code);
    }
    expect(mocks.pushTask.updateMany).not.toHaveBeenCalled();
    expect(mocks.accountNotification.create).not.toHaveBeenCalled();
    expect(mocks.adminAuditLog.create).not.toHaveBeenCalled();

    mocks.announcement.findMany.mockResolvedValueOnce([]);
    mocks.pushTask.findUnique.mockResolvedValueOnce({
      id: 9,
      title: 'announcement:12',
      target: 'all',
      status: 'draft',
      sentAt: null,
      createdAt: 1n,
    });
    const inactive = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks/9/send',
      headers: AUTH,
    });
    expect(inactive.statusCode).toBe(409);
    expect(inactive.json().code).toBe('announcement_not_active');
    expect(mocks.accountNotification.create).not.toHaveBeenCalled();
  });

  it('push send fails without success on notification write failure and zero user target', async () => {
    mocks.announcement.findMany.mockResolvedValue([
      {
        id: 12,
        title: 'Scheduled maintenance',
        body: 'Details',
        level: 'info',
        publishedAt: 1n,
        expiresAt: null,
        createdBy: 7,
        createdAt: 1n,
        updatedAt: 1n,
      },
    ]);
    mocks.pushTask.findUnique.mockResolvedValueOnce({
      id: 10,
      title: 'announcement:12',
      target: 'user:999',
      status: 'draft',
      sentAt: null,
      createdAt: 1n,
    });
    mocks.user.findUnique.mockImplementation(({ select }: { select?: { isAdmin?: boolean } }) => {
      if (select?.isAdmin === true) return Promise.resolve({ isAdmin: true });
      return Promise.resolve(null);
    });
    const emptyUser = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks/10/send',
      headers: AUTH,
    });
    expect(emptyUser.statusCode).toBe(409);
    expect(emptyUser.json().code).toBe('push_task_no_recipients');
    expect(mocks.pushTask.updateMany).not.toHaveBeenCalled();
    expect(mocks.accountNotification.create).not.toHaveBeenCalled();

    mocks.user.findUnique.mockResolvedValue({ isAdmin: true });
    mocks.pushTask.findUnique.mockResolvedValueOnce({
      id: 11,
      title: 'announcement:12',
      target: 'user:123',
      status: 'draft',
      sentAt: null,
      createdAt: 1n,
    });
    mocks.pushTask.updateMany.mockResolvedValueOnce({ count: 1 });
    mocks.accountNotification.create.mockRejectedValueOnce(new Error('notification write failed'));
    const failed = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks/11/send',
      headers: AUTH,
    });
    expect(failed.statusCode).toBe(500);
    expect(isApiErrorBody(failed.json())).toBe(true);
    expect(mocks.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it('push send is idempotent when already delivered and on losing the atomic draft claim', async () => {
    mocks.announcement.findMany.mockResolvedValue([
      {
        id: 12,
        title: 'Scheduled maintenance',
        body: 'Details',
        level: 'info',
        publishedAt: 1n,
        expiresAt: null,
        createdBy: 7,
        createdAt: 1n,
        updatedAt: 1n,
      },
    ]);
    mocks.pushTask.findUnique
      .mockResolvedValueOnce({
        id: 4,
        title: 'announcement:12',
        target: 'user:123',
        status: 'draft',
        sentAt: null,
        createdAt: 1n,
      })
      .mockResolvedValueOnce({
        id: 4,
        title: 'announcement:12',
        target: 'user:123',
        status: 'delivered',
        sentAt: 2n,
        createdAt: 1n,
      });
    mocks.pushTask.updateMany.mockResolvedValueOnce({ count: 1 });

    const first = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks/4/send',
      headers: AUTH,
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().item.status).toBe('delivered');
    expect(mocks.accountNotification.create).toHaveBeenCalledTimes(1);

    const second = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks/4/send',
      headers: AUTH,
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().item.status).toBe('delivered');
    expect(mocks.pushTask.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.accountNotification.create).toHaveBeenCalledTimes(1);
    expect(mocks.adminAuditLog.create).toHaveBeenCalledTimes(1);

    mocks.accountNotification.create.mockClear();
    mocks.pushTask.updateMany.mockClear();
    mocks.adminAuditLog.create.mockClear();
    mocks.pushTask.findUnique
      .mockResolvedValueOnce({
        id: 13,
        title: 'announcement:12',
        target: 'user:123',
        status: 'draft',
        sentAt: null,
        createdAt: 1n,
      })
      .mockResolvedValueOnce({
        id: 13,
        title: 'announcement:12',
        target: 'user:123',
        status: 'delivered',
        sentAt: 3n,
        createdAt: 1n,
      });
    mocks.pushTask.updateMany.mockResolvedValueOnce({ count: 0 });
    const raced = await app.inject({
      method: 'POST',
      url: '/api/admin/push-tasks/13/send',
      headers: AUTH,
    });
    expect(raced.statusCode).toBe(200);
    expect(raced.json().item.status).toBe('delivered');
    expect(mocks.accountNotification.create).not.toHaveBeenCalled();
    expect(mocks.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it('POST /api/admin/export-tasks & GET /api/admin/export-tasks/:id/download emit sanitized CSV', async () => {
    const nowBig = BigInt(Date.now());
    let storedSnapshot = '';
    mocks.exportTask.create.mockResolvedValue({
      id: 9,
      kind: 'users',
      scope: 'all',
      status: 'pending',
      createdAt: nowBig,
    });
    mocks.exportTask.update.mockImplementation(async ({ data }: { data: { snapshotCsv: string } }) => {
      storedSnapshot = data.snapshotCsv;
      return {
        id: 9,
        kind: 'users',
        scope: 'all',
        status: 'done',
        createdAt: nowBig,
        snapshotCsv: storedSnapshot,
      };
    });
    mocks.user.findMany.mockResolvedValue([
      {
        id: 1,
        email: '=CMD()@evil.test',
        isVerified: 1,
        isAdmin: false,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        storageUsedBytes: 100n,
        storageQuotaBytes: 1000n,
      },
    ]);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/admin/export-tasks',
      headers: AUTH,
      payload: { kind: 'users', scope: 'all' },
    });
    expect(createRes.statusCode).toBe(200);
    expect(createRes.json().item.status).toBe('done');
    expect(createRes.json().limit).toBe(1000);
    expect(createRes.json().truncated).toBe(false);
    expect(mocks.user.findMany.mock.calls[0]?.[0]?.where).toBeUndefined();
    expect(mocks.user.findMany.mock.calls[0]?.[0]?.take).toBe(1001);
    expect(storedSnapshot).toContain("'=CMD()@evil.test");
    expect(storedSnapshot).not.toContain('passwordHash');

    mocks.exportTask.findUnique.mockResolvedValue({
      id: 9,
      kind: 'users',
      scope: 'all',
      status: 'done',
      createdAt: nowBig,
      snapshotCsv: storedSnapshot,
    });
    const dlRes = await app.inject({
      method: 'GET',
      url: '/api/admin/export-tasks/9/download',
      headers: AUTH,
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.headers['content-type']).toContain('text/csv');
    expect(dlRes.body).toContain("'=CMD()@evil.test");
    expect(dlRes.body).not.toContain('passwordHash');
  });

  it('rejects missing, ambiguous, or inexpressible export scopes for every kind without creating tasks', async () => {
    const kinds = ['users', 'orders', 'anomalies', 'audit', 'feedback'] as const;
    const badScopes: readonly unknown[] = [
      undefined,
      '',
      '   ',
      'ALL',
      'everything',
      'users',
      'user',
      'user:',
      'user:0',
      'user:-2',
      'user:+2',
      'user:02',
      'user:abc',
      '2,3',
      'user:2147483648',
    ];

    for (const kind of kinds) {
      for (const scope of badScopes) {
        const payload = scope === undefined ? { kind } : { kind, scope };
        const res = await app.inject({
          method: 'POST',
          url: '/api/admin/export-tasks',
          headers: AUTH,
          payload,
        });
        expect(res.statusCode, `${kind} scope=${JSON.stringify(scope)}`).toBe(400);
        expect(res.json().code, `${kind} scope=${JSON.stringify(scope)}`).toBe('invalid_export_scope');
      }
    }

    expect(mocks.exportTask.create).not.toHaveBeenCalled();
    expect(mocks.exportTask.update).not.toHaveBeenCalled();
    expect(mocks.user.findMany).not.toHaveBeenCalled();
    expect(mocks.checkoutOrder.findMany).not.toHaveBeenCalled();
    expect(mocks.clientAnomalyEvent.findMany).not.toHaveBeenCalled();
    expect(mocks.adminAuditLog.findMany).not.toHaveBeenCalled();
    expect(mocks.feedback.findMany).not.toHaveBeenCalled();
  });

  it('accepts legacy single-user scope and applies the same user filter across every export kind', async () => {
    const nowBig = BigInt(Date.now());
    let nextId = 20;
    mocks.exportTask.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      nextId += 1;
      return { id: nextId, ...data, createdAt: nowBig };
    });

    const cases = [
      ['users', '2', 'user:2', mocks.user.findMany, { id: 2 }],
      ['orders', 'user:2', 'user:2', mocks.checkoutOrder.findMany, { userId: 2 }],
      ['anomalies', 'user:2', 'user:2', mocks.clientAnomalyEvent.findMany, { userId: 2 }],
      [
        'audit',
        'user:2',
        'user:2',
        mocks.adminAuditLog.findMany,
        { OR: [{ actorUserId: 2 }, { targetUserId: 2 }] },
      ],
      ['feedback', 'user:2', 'user:2', mocks.feedback.findMany, { userId: 2 }],
    ] as const;

    for (const [kind, inputScope, canonicalScope, findMany, expectedWhere] of cases) {
      mocks.exportTask.update.mockResolvedValue({
        id: nextId + 1,
        kind,
        scope: canonicalScope,
        status: 'done',
        createdAt: nowBig,
        snapshotCsv: 'id\n1\n',
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/export-tasks',
        headers: AUTH,
        payload: { kind, scope: inputScope },
      });
      expect(res.statusCode, kind).toBe(200);
      expect(res.json().item.scope, kind).toBe(canonicalScope);
      expect(mocks.exportTask.create).toHaveBeenLastCalledWith({
        data: expect.objectContaining({ kind, scope: canonicalScope, status: 'pending' }),
      });
      expect(findMany, kind).toHaveBeenLastCalledWith(expect.objectContaining({ where: expectedWhere, take: 1001 }));
    }
  });

  it('stores one snapshot on completion and downloads only that snapshot, never logging CSV content', async () => {
    const nowBig = BigInt(Date.now());
    let storedSnapshot: string | null = null;
    mocks.user.findMany.mockResolvedValue([
      {
        id: 1,
        email: 'first@example.test',
        isVerified: 1,
        isAdmin: false,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        storageUsedBytes: 1n,
        storageQuotaBytes: 2n,
      },
    ]);
    mocks.exportTask.create.mockResolvedValue({
      id: 31,
      kind: 'users',
      scope: 'all',
      status: 'pending',
      createdAt: nowBig,
    });
    mocks.exportTask.update.mockImplementation(async ({ data }: { data: { snapshotCsv?: string } }) => {
      storedSnapshot = data.snapshotCsv ?? null;
      return {
        id: 31,
        kind: 'users',
        scope: 'all',
        status: 'done',
        createdAt: nowBig,
        snapshotCsv: storedSnapshot,
      };
    });

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/admin/export-tasks',
      headers: AUTH,
      payload: { kind: 'users', scope: 'all' },
    });
    expect(createRes.statusCode).toBe(200);
    expect(storedSnapshot).not.toBeNull();
    const snapshot = storedSnapshot as unknown as string;
    expect(snapshot).toContain('first@example.test');

    const callsAfterCreate = mocks.user.findMany.mock.calls.length;
    mocks.user.findMany.mockResolvedValue([
      {
        id: 2,
        email: 'second@example.test',
        isVerified: 1,
        isAdmin: false,
        createdAt: new Date('2026-12-02T00:00:00.000Z'),
        storageUsedBytes: 3n,
        storageQuotaBytes: 4n,
      },
    ]);
    mocks.exportTask.findUnique.mockResolvedValue({
      id: 31,
      kind: 'users',
      scope: 'all',
      status: 'done',
      createdAt: nowBig,
      snapshotCsv: snapshot,
    });

    for (let i = 0; i < 2; i += 1) {
      const dlRes = await app.inject({
        method: 'GET',
        url: '/api/admin/export-tasks/31/download',
        headers: AUTH,
      });
      expect(dlRes.statusCode).toBe(200);
      expect(dlRes.body).toBe(snapshot);
      expect(dlRes.body).not.toContain('second@example.test');
    }
    expect(mocks.user.findMany).toHaveBeenCalledTimes(callsAfterCreate);

    const auditPayloads = mocks.adminAuditLog.create.mock.calls.map(([arg]) =>
      JSON.stringify(arg, (_key, value: unknown) => (typeof value === 'bigint' ? String(value) : value)),
    );
    const joinedAudit = auditPayloads.join('\n');
    expect(joinedAudit).not.toContain('first@example.test');
    expect(joinedAudit).not.toContain(snapshot);
    expect(joinedAudit).not.toContain('snapshotCsv');
  });

  it('rejects legacy tasks without a snapshot and snapshots older than 24 hours without recompiling', async () => {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const cases = [
      {
        task: {
          id: 41,
          kind: 'users',
          scope: '2',
          status: 'done',
          createdAt: BigInt(now - 1000),
          snapshotCsv: null,
        },
        status: 409,
        code: 'export_snapshot_unavailable',
      },
      {
        task: {
          id: 42,
          kind: 'users',
          scope: 'all',
          status: 'done',
          createdAt: BigInt(now - dayMs - 1000),
          snapshotCsv: 'id,email\n1,old@example.test\n',
        },
        status: 410,
        code: 'export_snapshot_expired',
      },
    ];

    for (const { task, status, code } of cases) {
      mocks.exportTask.findUnique.mockResolvedValue(task);
      const res = await app.inject({
        method: 'GET',
        url: `/api/admin/export-tasks/${String(task.id)}/download`,
        headers: AUTH,
      });
      expect(res.statusCode, code).toBe(status);
      expect(res.json().code, code).toBe(code);
    }

    expect(mocks.user.findMany).not.toHaveBeenCalled();
    expect(mocks.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it('caps export snapshots at 1000 rows and reports the limit and truncation explicitly', async () => {
    const nowBig = BigInt(Date.now());
    let storedSnapshot = '';
    mocks.user.findMany.mockResolvedValue(
      Array.from({ length: 1001 }, (_, idx) => ({
        id: idx + 1,
        email: `u${String(idx + 1)}@example.test`,
        isVerified: 1,
        isAdmin: false,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        storageUsedBytes: 1n,
        storageQuotaBytes: 2n,
      })),
    );
    mocks.exportTask.create.mockResolvedValue({
      id: 51,
      kind: 'users',
      scope: 'all',
      status: 'pending',
      createdAt: nowBig,
    });
    mocks.exportTask.update.mockImplementation(async ({ data }: { data: { snapshotCsv: string } }) => {
      storedSnapshot = data.snapshotCsv;
      return {
        id: 51,
        kind: 'users',
        scope: 'all',
        status: 'done',
        createdAt: nowBig,
        snapshotCsv: storedSnapshot,
      };
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/export-tasks',
      headers: AUTH,
      payload: { kind: 'users', scope: 'all' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ limit: 1000, truncated: true });
    expect(storedSnapshot.split('\n')).toHaveLength(1001);
    expect(storedSnapshot).toContain('u1000@example.test');
    expect(storedSnapshot).not.toContain('u1001@example.test');
  });

  it('attachErrorEnvelope records 5xx to ServerAnomalyEvent and 429 to RateLimitHit', async () => {
    const errApp = Fastify({ logger: false });
    attachErrorEnvelope(errApp);
    errApp.get('/boom', async () => {
      throw new Error('unexpected failure');
    });
    errApp.get('/limited', async () => {
      throw Object.assign(new Error('Too many requests'), { statusCode: 429, code: 'rate_limited' });
    });
    await errApp.ready();

    const r500 = await errApp.inject({ method: 'GET', url: '/boom?secret=1' });
    expect(r500.statusCode).toBe(500);
    expect(mocks.serverAnomalyEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'http_5xx',
          route: '/boom',
          statusCode: 500,
          errorCode: 'internal_error',
        }),
      }),
    );

    const r429 = await errApp.inject({ method: 'GET', url: '/limited?x=1' });
    expect(r429.statusCode).toBe(429);
    expect(mocks.rateLimitHit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          endpoint: '/limited',
          limitVal: 'rate_limited',
        }),
      }),
    );

    await errApp.close();
  });
});

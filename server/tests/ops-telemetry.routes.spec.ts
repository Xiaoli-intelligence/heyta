import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isApiErrorBody } from '@heyta/shared-schema';

const mocks = vi.hoisted(() => ({
  $transaction: vi.fn((writes: Promise<unknown>[]) => Promise.all(writes)),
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
  },
  pushTask: {
    create: vi.fn(),
    update: vi.fn(),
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
  mocks.$transaction.mockImplementation((writes: Promise<unknown>[]) => Promise.all(writes));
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
      condition: 'first_purchase',
      off: '10%',
      active: true,
      createdAt: nowBig,
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/admin/auto-discounts',
          headers: AUTH,
          payload: { name: 'First Order', condition: 'first_purchase', off: '10%' },
        })
      ).statusCode,
    ).toBe(200);

    mocks.autoDiscount.update.mockResolvedValue({
      id: 3,
      name: 'First Order',
      condition: 'first_purchase',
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

    mocks.pushTask.create.mockResolvedValue({
      id: 4,
      title: 'Release v19',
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
          payload: { title: 'Release v19', target: 'all' },
        })
      ).statusCode,
    ).toBe(200);

    mocks.pushTask.update.mockResolvedValue({
      id: 4,
      title: 'Release v19',
      target: 'all',
      status: 'sent',
      sentAt: nowBig,
      createdAt: nowBig,
    });
    expect(
      (await app.inject({ method: 'POST', url: '/api/admin/push-tasks/4/send', headers: AUTH })).json().item.status,
    ).toBe('sent');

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

  it('POST /api/admin/export-tasks & GET /api/admin/export-tasks/:id/download emit sanitized CSV', async () => {
    const nowBig = 1700000000000n;
    mocks.exportTask.create.mockResolvedValue({
      id: 9,
      kind: 'users',
      scope: 'all',
      status: 'pending',
      createdAt: nowBig,
    });
    mocks.exportTask.update.mockResolvedValue({
      id: 9,
      kind: 'users',
      scope: 'all',
      status: 'done',
      createdAt: nowBig,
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

    mocks.exportTask.findUnique.mockResolvedValue({
      id: 9,
      kind: 'users',
      scope: 'all',
      status: 'done',
      createdAt: nowBig,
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

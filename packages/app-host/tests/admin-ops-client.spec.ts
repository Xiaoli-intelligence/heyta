/**
 * 运维与运营控制台客户端传输契约（`packages/app-host/src/admin-client.ts` + `index.ts`）。
 *
 * 验证：
 *   1. 未登录 / 未配置 baseUrl 时，所有新增读写端点与 CSV 导出均不发起请求；
 *   2. 每个新端点的 URL、HTTP 动词（GET / POST / PATCH）、请求头与载荷形状与
 *      `server/src/admin/ops.routes.ts` 严格一致；
 *   3. `fetchAdminExportCsv` 复用同一条令牌/地址/状态码闸门并返回 `{ ok: true, data: csvText }`。
 */
import { describe, expect, it, vi, type Mock } from 'vitest';

import {
  ADMIN_API_PREFIX,
  adminCreateAutoDiscount,
  adminCreateCampaign,
  adminCreateExperiment,
  adminCreateExportTask,
  adminCreatePushTask,
  adminDecideModeration,
  adminRecomputeRetention,
  adminSendPushTask,
  adminUpdateAutoDiscount,
  adminUpdateCampaign,
  adminUpdateExperiment,
  adminUpdateFeedback,
  fetchAdminAnomalies,
  fetchAdminFeedback,
  fetchAdminAuditActions,
  fetchAdminChannelRevenue,
  fetchAdminExportCsv,
  fetchAdminTelemetryFunnel,
  type AdminClientOptions,
} from '../src/index.js';

const BASE = 'https://example.test';

function withFetch(fetchImpl: Mock, overrides: Partial<AdminClientOptions> = {}): AdminClientOptions {
  return {
    baseUrl: BASE,
    getToken: async () => 'tok',
    fetchImpl: fetchImpl as unknown as typeof fetch,
    ...overrides,
  };
}

function stubJsonResponse(status: number, body: unknown): Mock {
  return vi.fn(() =>
    Promise.resolve({
      status,
      ok: status >= 200 && status < 300,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
    } as unknown as Response),
  );
}

function stubTextResponse(status: number, textBody: string, textRejects = false): Mock {
  return vi.fn(() =>
    Promise.resolve({
      status,
      ok: status >= 200 && status < 300,
      json: () => Promise.reject(new Error('not json')),
      text: () => (textRejects ? Promise.reject(new Error('stream error')) : Promise.resolve(textBody)),
    } as unknown as Response),
  );
}

describe('新增运维与运营端点：未登录 / 未配置短路（绝不发无谓请求）', () => {
  it('未登录（token 为 undefined 或空串）时，所有读写与导出方法均返回 no-token 且不调 fetch', async () => {
    const fetchImpl = stubJsonResponse(200, {});

    for (const token of [undefined, ''] as const) {
      const options = withFetch(fetchImpl, { getToken: async () => token });
      const results = await Promise.all([
        fetchAdminAnomalies(options),
        fetchAdminTelemetryFunnel(options),
        adminRecomputeRetention(options),
        fetchAdminAuditActions(options),
        fetchAdminChannelRevenue(options),
        adminUpdateFeedback(options, 1, { status: 'closed', replyNote: 'done' }),
        adminCreateCampaign(options, { name: 'Spring' }),
        adminUpdateCampaign(options, 1, { status: 'active' }),
        adminCreateAutoDiscount(options, { name: 'VIP', condition: 'yearly', off: '20%' }),
        adminUpdateAutoDiscount(options, 1, { active: false }),
        adminCreatePushTask(options, { title: 'announcement:2', target: 'user:12' }),
        adminSendPushTask(options, 1),
        adminDecideModeration(options, 1, { status: 'approved' }),
        adminCreateExperiment(options, { name: 'Exp', hypothesis: 'H' }),
        adminUpdateExperiment(options, 1, { status: 'paused' }),
        adminCreateExportTask(options, { kind: 'users', scope: 'all' }),
        fetchAdminExportCsv(options, 1),
      ]);

      for (const res of results) {
        expect(res).toEqual({ ok: false, reason: 'no-token' });
      }
    }

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('已登录但 baseUrl 为空（或仅空白）时，所有读写与导出方法均返回 unconfigured 且不调 fetch', async () => {
    const fetchImpl = stubJsonResponse(200, {});

    for (const baseUrl of ['', '   '] as const) {
      const options = withFetch(fetchImpl, { baseUrl });
      const results = await Promise.all([
        fetchAdminAnomalies(options),
        fetchAdminTelemetryFunnel(options),
        adminRecomputeRetention(options),
        fetchAdminAuditActions(options),
        fetchAdminChannelRevenue(options),
        adminUpdateFeedback(options, 1, { status: 'progress' }),
        adminCreateCampaign(options, { name: 'Spring' }),
        adminUpdateCampaign(options, 1, { status: 'ended' }),
        adminCreateAutoDiscount(options, { name: 'VIP', condition: 'yearly', off: '20%' }),
        adminUpdateAutoDiscount(options, 1, { active: true }),
        adminCreatePushTask(options, { title: 'announcement:2', target: 'user:12' }),
        adminSendPushTask(options, 1),
        adminDecideModeration(options, 1, { status: 'rejected', reason: 'spam' }),
        adminCreateExperiment(options, { name: 'Exp', hypothesis: 'H' }),
        adminUpdateExperiment(options, 1, { status: 'completed', lift: '+4%' }),
        adminCreateExportTask(options, { kind: 'audit', scope: 'user:5' }),
        fetchAdminExportCsv(options, 1),
      ]);

      for (const res of results) {
        expect(res).toEqual({ ok: false, reason: 'unconfigured' });
      }
    }

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('同时无令牌与无地址时优先报 no-token（而非 unconfigured）', async () => {
    const fetchImpl = stubJsonResponse(200, {});
    const options = withFetch(fetchImpl, { baseUrl: '', getToken: async () => undefined });

    expect(await fetchAdminAnomalies(options)).toEqual({ ok: false, reason: 'no-token' });
    expect(await fetchAdminExportCsv(options, 9)).toEqual({ ok: false, reason: 'no-token' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('只读分析与审计端点请求形状', () => {
  it('fetchAdminAnomalies -> GET /api/admin/anomalies', async () => {
    const payload = {
      hotspots: [{ route: '/tasks', selector: '#save', kind: 'rage_click', count: 5, blockingSelector: null, lastSeenAt: 1000 }],
      clientEvents: [],
      serverEvents: [],
      rateLimitHits: [],
      paymentEvents: [],
      summary: { clientTotal: 1, deadClicks: 0, rageClicks: 1, jsErrors: 0, hotspotCount: 1, serverTotal: 0, rateLimitTotal: 0, paymentEventTotal: 0 },
    };
    const fetchImpl = stubJsonResponse(200, payload);

    const res = await fetchAdminAnomalies(withFetch(fetchImpl));

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/anomalies`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer tok');
    expect(res).toEqual({ ok: true, data: payload });
  });

  it('fetchAdminTelemetryFunnel -> GET /api/admin/telemetry/funnel', async () => {
    const payload = {
      funnel: { registered: 100, activated: 60, paid: 12, renewed: 4 },
      topEvents: [{ eventName: 'task.create', count: 320 }],
      cohorts: [{ id: 1, cohort: '2026-12-01', d1: 50, d7: 30, d30: null, createdAt: 1000 }],
    };
    const fetchImpl = stubJsonResponse(200, payload);

    const res = await fetchAdminTelemetryFunnel(withFetch(fetchImpl));

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/telemetry/funnel`);
    expect(init.method).toBe('GET');
    expect(res).toEqual({ ok: true, data: payload });
  });

  it('adminRecomputeRetention -> POST /api/admin/retention/recompute（空 JSON 体）', async () => {
    const payload = { ok: true, recomputed: 3, items: [], total: 3 };
    const fetchImpl = stubJsonResponse(200, payload);

    const res = await adminRecomputeRetention(withFetch(fetchImpl));

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/retention/recompute`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({});
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(res).toEqual({ ok: true, data: payload });
  });

  it('fetchAdminAuditActions -> GET /api/admin/admin-actions', async () => {
    const payload = {
      items: [{ id: 1, actorUserId: 7, targetUserId: null, action: 'campaign.create', resource: 'campaign', resourceId: '1', reason: null, diffJson: {}, createdAt: 1000 }],
      total: 1,
    };
    const fetchImpl = stubJsonResponse(200, payload);

    const res = await fetchAdminAuditActions(withFetch(fetchImpl));

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/admin-actions`);
    expect(init.method).toBe('GET');
    expect(res).toEqual({ ok: true, data: payload });
  });

  it('fetchAdminFeedback -> GET /api/admin/feedback 保留详情/版号/回复/更新时间映射', async () => {
    const payload = {
      items: [
        {
          id: 77,
          title: '同步偶现延迟',
          detail: '切换到后台后再回来需要 3 秒才刷新',
          user: '7',
          kind: 'bug',
          status: 'closed',
          platform: 'web',
          appVersion: '1.4.2',
          replyNote: '已定位轮询间隔',
          at: '2026-10-18 08:30',
          updatedAt: '2026-10-19 02:05',
        },
      ],
      total: 1,
    };
    const fetchImpl = stubJsonResponse(200, payload);

    const res = await fetchAdminFeedback(withFetch(fetchImpl));

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/feedback`);
    expect(init.method).toBe('GET');
    expect(res).toEqual({ ok: true, data: payload });
  });

  it('fetchAdminChannelRevenue -> GET /api/admin/channel-revenue', async () => {
    const payload = {
      items: [{ id: 'paddle:US:USD', provider: 'paddle', region: 'US', currency: 'USD', orders: 5, revenueMinor: 4950 }],
      total: 1,
    };
    const fetchImpl = stubJsonResponse(200, payload);

    const res = await fetchAdminChannelRevenue(withFetch(fetchImpl));

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/channel-revenue`);
    expect(init.method).toBe('GET');
    expect(res).toEqual({ ok: true, data: payload });
  });
});

describe('写操作端点请求形状（PATCH / POST）', () => {
  it('adminUpdateFeedback -> PATCH /api/admin/feedback/:id', async () => {
    const payload = {
      ok: true,
      item: {
        id: 15,
        userId: 3,
        title: 'Sync bug',
        detail: 'Details',
        kind: 'bug',
        status: 'closed',
        appVersion: '1.2.0',
        platform: 'web',
        replyNote: 'Fixed in 1.2.1',
        createdAt: 100,
        updatedAt: 200,
      },
    };
    const fetchImpl = stubJsonResponse(200, payload);

    const res = await adminUpdateFeedback(withFetch(fetchImpl), 15, {
      status: 'closed',
      replyNote: 'Fixed in 1.2.1',
    });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/feedback/15`);
    expect(init.method).toBe('PATCH');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({ status: 'closed', replyNote: 'Fixed in 1.2.1' });
    expect(res).toEqual({ ok: true, data: payload });
  });

  it('adminCreateCampaign & adminUpdateCampaign -> POST / PATCH /api/admin/campaigns', async () => {
    const createFetch = stubJsonResponse(200, {
      ok: true,
      item: { id: 4, name: 'Winter', type: 'seasonal', status: 'draft', discount: '25%', startAt: null, endAt: null, createdAt: 100 },
    });
    await adminCreateCampaign(withFetch(createFetch), {
      name: 'Winter',
      type: 'seasonal',
      status: 'draft',
      discount: '25%',
    });
    const [createUrl, createInit] = createFetch.mock.calls[0] as [string, RequestInit];
    expect(createUrl).toBe(`${BASE}${ADMIN_API_PREFIX}/campaigns`);
    expect(createInit.method).toBe('POST');
    expect(JSON.parse(String(createInit.body))).toEqual({
      name: 'Winter',
      type: 'seasonal',
      status: 'draft',
      discount: '25%',
    });

    const patchFetch = stubJsonResponse(200, {
      ok: true,
      item: { id: 4, name: 'Winter', type: 'seasonal', status: 'active', discount: '25%', startAt: null, endAt: null, createdAt: 100 },
    });
    await adminUpdateCampaign(withFetch(patchFetch), 4, { status: 'active' });
    const [patchUrl, patchInit] = patchFetch.mock.calls[0] as [string, RequestInit];
    expect(patchUrl).toBe(`${BASE}${ADMIN_API_PREFIX}/campaigns/4`);
    expect(patchInit.method).toBe('PATCH');
    expect(JSON.parse(String(patchInit.body))).toEqual({ status: 'active' });
  });

  it('adminCreateAutoDiscount & adminUpdateAutoDiscount -> POST / PATCH /api/admin/auto-discounts', async () => {
    const createFetch = stubJsonResponse(200, {
      ok: true,
      item: { id: 9, name: 'Student', condition: 'monthly', off: '30%', active: true, createdAt: 100 },
    });
    await adminCreateAutoDiscount(withFetch(createFetch), {
      name: 'Student',
      condition: 'monthly',
      off: '30%',
      active: true,
    });
    const [createUrl, createInit] = createFetch.mock.calls[0] as [string, RequestInit];
    expect(createUrl).toBe(`${BASE}${ADMIN_API_PREFIX}/auto-discounts`);
    expect(createInit.method).toBe('POST');
    expect(JSON.parse(String(createInit.body))).toEqual({
      name: 'Student',
      condition: 'monthly',
      off: '30%',
      active: true,
    });

    const patchFetch = stubJsonResponse(200, {
      ok: true,
      item: { id: 9, name: 'Student', condition: 'monthly', off: '30%', active: false, createdAt: 100 },
    });
    await adminUpdateAutoDiscount(withFetch(patchFetch), 9, { active: false });
    const [patchUrl, patchInit] = patchFetch.mock.calls[0] as [string, RequestInit];
    expect(patchUrl).toBe(`${BASE}${ADMIN_API_PREFIX}/auto-discounts/9`);
    expect(patchInit.method).toBe('PATCH');
    expect(JSON.parse(String(patchInit.body))).toEqual({ active: false });
  });

  it('adminCreatePushTask & adminSendPushTask -> POST /api/admin/push-tasks & /:id/send', async () => {
    const createFetch = stubJsonResponse(200, {
      ok: true,
      item: { id: 6, title: 'announcement:3', target: 'user:12', status: 'draft', at: '—', createdAt: 100 },
    });
    await adminCreatePushTask(withFetch(createFetch), { title: 'announcement:3', target: 'user:12' });
    const [createUrl, createInit] = createFetch.mock.calls[0] as [string, RequestInit];
    expect(createUrl).toBe(`${BASE}${ADMIN_API_PREFIX}/push-tasks`);
    expect(createInit.method).toBe('POST');
    expect(JSON.parse(String(createInit.body))).toEqual({ title: 'announcement:3', target: 'user:12' });

    const sendFetch = stubJsonResponse(200, {
      ok: true,
      item: { id: 6, title: 'announcement:3', target: 'user:12', status: 'delivered', at: '2026-12-12 07:00', sentAt: 200 },
    });
    await adminSendPushTask(withFetch(sendFetch), 6);
    const [sendUrl, sendInit] = sendFetch.mock.calls[0] as [string, RequestInit];
    expect(sendUrl).toBe(`${BASE}${ADMIN_API_PREFIX}/push-tasks/6/send`);
    expect(sendInit.method).toBe('POST');
    expect(JSON.parse(String(sendInit.body))).toEqual({});
  });

  it('adminDecideModeration -> POST /api/admin/moderation/:id/decide', async () => {
    const fetchImpl = stubJsonResponse(200, {
      ok: true,
      item: { id: 11, item: 'Shared template', author: 'user@a.test', kind: 'template', status: 'rejected', at: '2026-12-12 07:00' },
    });

    await adminDecideModeration(withFetch(fetchImpl), 11, { status: 'rejected', reason: 'policy' });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/moderation/11/decide`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ status: 'rejected', reason: 'policy' });
  });

  it('adminCreateExperiment & adminUpdateExperiment -> POST / PATCH /api/admin/experiments (含 paused / completed)', async () => {
    const createFetch = stubJsonResponse(200, {
      ok: true,
      item: { id: 3, name: 'Pricing v2', hypothesis: 'Higher annual conversion', status: 'running', lift: '+2%', createdAt: 100 },
    });
    await adminCreateExperiment(withFetch(createFetch), {
      name: 'Pricing v2',
      hypothesis: 'Higher annual conversion',
      status: 'running',
      lift: '+2%',
    });
    const [createUrl, createInit] = createFetch.mock.calls[0] as [string, RequestInit];
    expect(createUrl).toBe(`${BASE}${ADMIN_API_PREFIX}/experiments`);
    expect(createInit.method).toBe('POST');
    expect(JSON.parse(String(createInit.body))).toEqual({
      name: 'Pricing v2',
      hypothesis: 'Higher annual conversion',
      status: 'running',
      lift: '+2%',
    });

    const patchFetch = stubJsonResponse(200, {
      ok: true,
      item: { id: 3, name: 'Pricing v2', hypothesis: 'Higher annual conversion', status: 'completed', lift: '+6.4%', createdAt: 100 },
    });
    await adminUpdateExperiment(withFetch(patchFetch), 3, { status: 'completed', lift: '+6.4%' });
    const [patchUrl, patchInit] = patchFetch.mock.calls[0] as [string, RequestInit];
    expect(patchUrl).toBe(`${BASE}${ADMIN_API_PREFIX}/experiments/3`);
    expect(patchInit.method).toBe('PATCH');
    expect(JSON.parse(String(patchInit.body))).toEqual({ status: 'completed', lift: '+6.4%' });
  });
});

describe('脱敏导出任务与 CSV 下载', () => {
  it('adminCreateExportTask -> POST /api/admin/export-tasks', async () => {
    const payload = {
      ok: true,
      item: { id: 8, kind: 'anomalies', scope: 'user:21', status: 'done', at: '2026-12-12 07:00', createdAt: 100 },
    };
    const fetchImpl = stubJsonResponse(200, payload);

    const res = await adminCreateExportTask(withFetch(fetchImpl), { kind: 'anomalies', scope: 'user:21' });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/export-tasks`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ kind: 'anomalies', scope: 'user:21' });
    expect(res).toEqual({ ok: true, data: payload });
  });

  it('fetchAdminExportCsv -> GET /api/admin/export-tasks/:id/download 并原样返回 CSV 文本', async () => {
    const csv = 'id,email\n1,a@example.test';
    const fetchImpl = stubTextResponse(200, csv);

    const res = await fetchAdminExportCsv(withFetch(fetchImpl), 8);

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}${ADMIN_API_PREFIX}/export-tasks/8/download`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer tok');
    expect(res).toEqual({ ok: true, data: csv });
  });

  it('fetchAdminExportCsv 复用同一套 HTTP 错误与网络错误映射', async () => {
    expect(await fetchAdminExportCsv(withFetch(stubTextResponse(404, 'missing')), 99)).toEqual({
      ok: false,
      reason: 'not-found',
      status: 404,
      serverReason: undefined,
    });
    expect(await fetchAdminExportCsv(withFetch(stubTextResponse(403, 'denied')), 99)).toEqual({
      ok: false,
      reason: 'forbidden',
      status: 403,
      serverReason: undefined,
    });
    expect(await fetchAdminExportCsv(withFetch(stubTextResponse(200, '', true)), 99)).toEqual({
      ok: false,
      reason: 'server',
      status: 200,
    });
    const offlineFetch = vi.fn(() => Promise.reject(new Error('offline')));
    expect(await fetchAdminExportCsv(withFetch(offlineFetch), 99)).toEqual({
      ok: false,
      reason: 'network',
    });
  });
});

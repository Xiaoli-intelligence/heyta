/**
 * 运维与运营控制台（Anomaly / Analytics / ChannelRevenue / Feedback）及修复回归判据。
 * =================================================================================
 *
 * 覆盖：
 *   1. 侧栏菜单和可见分组须有可区分的名称；
 *   2. `AnomalySection` 汇总指标、死点/狂点热点与前后端/支付回调明细；
 *   3. `AnalyticsSection` 转化漏斗、高频遥测事件、留存队列与重算动作；
 *   4. `ChannelRevenueSection` 按渠道/地区/币种聚合营收；
 *   5. `FeedbackSection` 详情与版本回显，以及处置动作 `PATCH /api/admin/feedback/:id`；
 *   6. 5 项界面修复回归（settings 刷新当前页 / 用户筛选重置 / 退款筛选重置 /
 *      黑名单解锁不拉详情抽屉 / AI 网关新增行输入前缀不误禁用）；
 *   7. `HelpPanel` 登录态提交 `POST /api/feedback` 与 `PrivacyPanel` 遥测开关翻转 `isTelemetryEnabled()`。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isTelemetryEnabled } from '@heyta/app-host';
import { I18nProvider, zhCN } from '@heyta/i18n';

import { AdminPanel } from '../src/features/admin/AdminPanel.js';
import { ADMIN_NAV_GROUPS, ADMIN_SECTIONS, ADMIN_TABS } from '../src/features/admin/nav.js';
import { __resetAdminForTests, useAdminStore } from '../src/features/admin/store.js';

vi.mock('../src/features/privacy/consent-gate.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/features/privacy/consent-gate.js')>();
  return {
    ...actual,
    consentFetch: (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init),
  };
});

import { privacyConsentActions } from '../src/features/privacy/consent-gate.js';
import { HelpPanel } from '../src/features/settings/HelpPanel.js';
import { PrivacyPanel } from '../src/features/settings/PrivacyPanel.js';
import { useSyncStore } from '../src/features/sync/store.js';

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;

const BASE_OVERVIEW = {
  users: { total: 42, verified: 40, admins: 1, locked: 2 },
  subscriptions: {
    total: 7,
    active: 5,
    entitledStatuses: ['active'],
    byStatus: [{ status: 'active', count: 5 }],
  },
  orders: {
    total: 9,
    byStatus: [{ status: 'paid', count: 9 }],
    paidByCurrency: [{ currency: 'CNY', paidOrders: 9, revenueMinor: 12_300 }],
  },
  coupons: { total: 1, enabled: 1, settledRedemptions: 3 },
  invites: { codes: 4, codesDisabled: 0, referrals: 2, referralsActivated: 1, referralsRewarded: 1 },
  activity: { dau: 120, wau: 450, mau: 980, newUsers7d: 35, newUsers30d: 140 },
  aiUsage30d: { requests: 512, totalTokens: 100_000, quotaExceeded: 1 },
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function stubFetch(
  responder: (call: RecordedCall) => { status?: number; body: unknown },
): RecordedCall[] {
  const calls: RecordedCall[] = [];
  const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    let parsedBody: unknown = init?.body;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    const call: RecordedCall = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      body: parsedBody,
    };
    calls.push(call);
    const { status = 200, body } = responder(call);
    return Promise.resolve(jsonResponse(body, status));
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mountNode(element: React.JSX.Element): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<I18nProvider locale="zh-CN">{element}</I18nProvider>);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return container;
}

async function clickTab(el: HTMLElement, label: string): Promise<void> {
  const tab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (node) => node.textContent?.trim() === label,
  );
  if (tab === undefined) throw new Error(`找不到标签页「${label}」`);
  await act(async () => {
    tab.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function clickButtonByText(scope: ParentNode, text: string): Promise<void> {
  const button = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent?.trim() === text,
  );
  if (button === undefined) throw new Error(`找不到按钮「${text}」`);
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function setInputValue(
  input: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> {
  const proto =
    input instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flushAsync();
}

beforeEach(() => {
  localStorage.clear();
  __resetAdminForTests();
  privacyConsentActions.accept();
  useSyncStore.setState({ baseUrl: 'https://example.test', token: 'tok' });
});

afterEach(() => {
  if (root !== undefined) {
    act(() => {
      root!.unmount();
    });
    root = undefined;
  }
  container?.remove();
  container = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  __resetAdminForTests();
  privacyConsentActions.revoke();
});

describe('侧栏导航文案规范', () => {
  it('菜单和可见分组名称非空，同级入口可以按名称区分', () => {
    expect(ADMIN_TABS.length).toBeGreaterThanOrEqual(ADMIN_SECTIONS.length);
    for (const entries of [ADMIN_SECTIONS, ADMIN_NAV_GROUPS.filter(g => !g.hideLabel)]) {
      const labels = entries.map(entry => zhCN[entry.labelKey].trim());
      expect(labels.length).toBeGreaterThan(0);
      expect(labels).not.toContain('');
      expect(new Set(labels).size).toBe(labels.length);
    }
  });
});

describe('运维与运营后台新分区', () => {
  it('AnomalySection 渲染汇总指标、死点/狂点热点与客户端/服务端/支付事件', async () => {
    stubFetch(({ url }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      if (url.includes('/anomalies')) {
        return {
          body: {
            summary: {
              clientTotal: 18,
              deadClicks: 7,
              rageClicks: 4,
              jsErrors: 3,
              hotspotCount: 2,
              serverTotal: 5,
              rateLimitTotal: 9,
              paymentEventTotal: 2,
            },
            hotspots: [
              {
                route: '/app/calendar',
                selector: 'button.save-btn',
                kind: 'dead_click',
                count: 7,
                blockingSelector: 'div.modal-backdrop',
                lastSeenAt: 1_760_000_000_000,
              },
              {
                route: '/app/settings',
                selector: '#sync-now',
                kind: 'rage_click',
                count: 4,
                blockingSelector: null,
                lastSeenAt: 1_760_000_100_000,
              },
            ],
            clientEvents: [
              {
                id: 101,
                userId: 7,
                kind: 'js_error',
                platform: 'web',
                appVersion: '1.2.0',
                route: '/app/tasks',
                selector: null,
                blockingSelector: null,
                message: 'Cannot read properties of undefined',
                errorCode: null,
                metaJson: null,
                occurredAt: 1_760_000_200_000,
                receivedAt: 1_760_000_201_000,
              },
            ],
            serverEvents: [
              {
                id: 201,
                kind: 'http_5xx',
                route: '/api/sync/push',
                statusCode: 502,
                errorCode: 'UPSTREAM_TIMEOUT',
                message: 'Gateway timeout',
                userId: 7,
                occurredAt: 1_760_000_300_000,
              },
            ],
            rateLimitHits: [],
            paymentEvents: [
              {
                id: 301,
                provider: 'wechat',
                providerEventId: 'wx_evt_9981',
                eventType: 'TRANSACTION.SUCCESS',
                subscriptionId: 12,
                occurredAt: 1_760_000_400_000,
                receivedAt: 1_760_000_401_000,
                processedAt: 1_760_000_402_000,
              },
            ],
          },
        };
      }
      return { body: { items: [], total: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.anomalies']);

    expect(el.querySelector('[data-testid="admin-anomalies"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="admin-anomalies-client-total"]')?.textContent).toContain('18');
    expect(el.querySelector('[data-testid="admin-anomalies-dead-clicks"]')?.textContent).toContain('7');
    expect(el.querySelector('[data-testid="admin-anomalies-rage-clicks"]')?.textContent).toContain('4');
    expect(el.querySelector('[data-testid="admin-anomalies-js-errors"]')?.textContent).toContain('3');
    expect(el.querySelector('[data-testid="admin-anomalies-server-total"]')?.textContent).toContain('5');
    expect(el.querySelector('[data-testid="admin-anomalies-ratelimit-total"]')?.textContent).toContain('9');

    const hotspotsText = el.querySelector('[data-testid="admin-anomalies-hotspots"]')?.textContent ?? '';
    expect(hotspotsText).toContain('/app/calendar');
    expect(hotspotsText).toContain('button.save-btn');
    expect(hotspotsText).toContain('div.modal-backdrop');
    expect(hotspotsText).toContain('7');
    expect(hotspotsText).toContain('#sync-now');
    expect(hotspotsText).toContain('4');

    const clientText = el.querySelector('[data-testid="admin-anomalies-client"]')?.textContent ?? '';
    expect(clientText).toContain('/app/tasks');
    expect(clientText).toContain('Cannot read properties of undefined');

    const serverText = el.querySelector('[data-testid="admin-anomalies-server"]')?.textContent ?? '';
    expect(serverText).toContain('/api/sync/push');
    expect(serverText).toContain('502');
    expect(serverText).toContain('UPSTREAM_TIMEOUT');
    expect(serverText).toContain('Gateway timeout');

    const paymentText = el.querySelector('[data-testid="admin-anomalies-payment"]')?.textContent ?? '';
    expect(paymentText).toContain('wechat');
    expect(paymentText).toContain('wx_evt_9981');
    expect(paymentText).toContain('TRANSACTION.SUCCESS');
  });

  it('AnalyticsSection 渲染转化漏斗、高频事件、留存队列，点击重算发起 POST /api/admin/retention/recompute', async () => {
    const calls = stubFetch(({ url, method }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      if (url.includes('/telemetry/funnel')) {
        return {
          body: {
            funnel: { registered: 1000, activated: 640, paid: 180, renewed: 95 },
            topEvents: [
              { eventName: 'task.created', count: 4321 },
              { eventName: 'ai.plan.generated', count: 876 },
            ],
            cohorts: [{ id: 1, cohort: '2026-10', d1: 62, d7: 38, d30: 21 }],
          },
        };
      }
      if (url.includes('/retention/recompute') && method === 'POST') {
        return {
          body: {
            ok: true,
            recomputed: 1,
            items: [{ id: 1, cohort: '2026-10', d1: 65, d7: 40, d30: 22 }],
            total: 1,
          },
        };
      }
      if (url.includes('/retention')) {
        return {
          body: {
            items: [{ id: 1, cohort: '2026-10', d1: 62, d7: 38, d30: 21 }],
            total: 1,
          },
        };
      }
      return { body: { items: [], total: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.analytics']);

    expect(el.querySelector('[data-testid="admin-analytics-funnel-register"]')?.textContent).toContain('1000');
    expect(el.querySelector('[data-testid="admin-analytics-funnel-activate"]')?.textContent).toContain('640');
    expect(el.querySelector('[data-testid="admin-analytics-funnel-paid"]')?.textContent).toContain('180');
    expect(el.querySelector('[data-testid="admin-analytics-funnel-renew"]')?.textContent).toContain('95');

    const eventsText = el.querySelector('[data-testid="admin-analytics-events"]')?.textContent ?? '';
    expect(eventsText).toContain('task.created');
    expect(eventsText).toContain('4321');
    expect(eventsText).toContain('ai.plan.generated');
    expect(eventsText).toContain('876');
    expect(eventsText).toContain('reminder_snoozed');
    expect(eventsText).toContain(zhCN['web.admin.events.task_completed']);

    const retentionText = el.querySelector('[data-testid="admin-retention"]')?.textContent ?? '';
    expect(retentionText).toContain('2026-10');
    expect(retentionText).toContain('62%');
    expect(retentionText).toContain('38%');
    expect(retentionText).toContain('21%');

    const recomputeBtn = el.querySelector<HTMLButtonElement>('[data-testid="admin-retention-recompute"]');
    expect(recomputeBtn).not.toBeNull();
    await act(async () => {
      recomputeBtn!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(
      calls.some((c) => c.method === 'POST' && c.url.includes('/api/admin/retention/recompute')),
    ).toBe(true);
  });

  it('ChannelRevenueSection 渲染 GET /api/admin/channel-revenue 聚合行', async () => {
    const calls = stubFetch(({ url }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      if (url.includes('/channel-revenue')) {
        return {
          body: {
            items: [
              {
                id: 'wechat:CN:CNY',
                provider: 'wechat',
                region: 'CN',
                currency: 'CNY',
                orders: 14,
                revenueMinor: 25_600,
              },
              {
                id: 'stripe:US:USD',
                provider: 'stripe',
                region: 'US',
                currency: 'USD',
                orders: 3,
                revenueMinor: 4_500,
              },
            ],
            total: 2,
          },
        };
      }
      return { body: { items: [], total: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.channel']);

    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/api/admin/channel-revenue'))).toBe(
      true,
    );
    const tableText = el.querySelector('[data-testid="admin-channel-table"]')?.textContent ?? '';
    expect(tableText).toContain('CN');
    expect(tableText).toContain('CNY');
    expect(tableText).toContain('14');
    expect(tableText).toContain('¥256.00');
    expect(tableText).toContain('US');
    expect(tableText).toContain('USD');
    expect(tableText).toContain('3');
    expect(tableText).toContain('$45.00');
  });

  it('FeedbackSection 渲染详情与版本，处置按钮发送 PATCH /api/admin/feedback/:id', async () => {
    const calls = stubFetch(({ url, method }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      if (url.includes('/feedback/77') && method === 'PATCH') {
        return {
          body: {
            ok: true,
            item: {
              id: 77,
              userId: 7,
              title: '同步偶现延迟',
              detail: '切换到后台后再回来需要 3 秒才刷新',
              kind: 'bug',
              status: 'progress',
              appVersion: '1.4.2',
              platform: 'web',
              replyNote: '已定位轮询间隔',
              createdAt: 1,
              updatedAt: 2,
            },
          },
        };
      }
      if (url.includes('/feedback')) {
        return {
          body: {
            items: [
              {
                id: 77,
                title: '同步偶现延迟',
                detail: '切换到后台后再回来需要 3 秒才刷新',
                user: 'u@example.test',
                kind: 'bug',
                status: 'open',
                platform: 'web',
                appVersion: '1.4.2',
                replyNote: '已定位轮询间隔',
                at: '2026-10-18 08:30',
                updatedAt: '2026-10-19 02:05',
              },
            ],
            total: 1,
          },
        };
      }
      return { body: { items: [], total: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.feedback']);

    const feedbackText = el.querySelector('[data-testid="admin-feedback"]')?.textContent ?? '';
    expect(feedbackText).toContain('同步偶现延迟');
    expect(feedbackText).toContain('切换到后台后再回来需要 3 秒才刷新');
    expect(feedbackText).toContain('web · 1.4.2');
    expect(feedbackText).toContain('已定位轮询间隔');
    expect(feedbackText).toContain('2026-10-19 02:05');

    const replyInput = el.querySelector<HTMLInputElement>('[data-testid="admin-feedback-reply-77"]');
    expect(replyInput).not.toBeNull();
    await setInputValue(replyInput!, '已定位轮询间隔');

    const progressBtn = el.querySelector<HTMLButtonElement>('[data-testid="admin-feedback-progress-77"]');
    expect(progressBtn).not.toBeNull();
    await act(async () => {
      progressBtn!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const patchCall = calls.find(
      (c) => c.method === 'PATCH' && c.url.includes('/api/admin/feedback/77'),
    );
    expect(patchCall).toBeDefined();
    expect(patchCall!.body).toEqual({
      status: 'progress',
      replyNote: '已定位轮询间隔',
    });
  });

  it('反馈状态变更未填新回复时不抹历史回复，操作可键盘聚焦', async () => {
    let closed = false;
    const calls = stubFetch(({ url, method }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      if (url.includes('/feedback/88') && method === 'PATCH') {
        closed = true;
        return {
          body: {
            ok: true,
            item: {
              id: 88,
              userId: 8,
              title: '导出按钮无响应',
              detail: '点击导出后没有下载文件',
              kind: 'bug',
              status: 'closed',
              appVersion: '2.3.1',
              platform: 'desktop',
              replyNote: '已定位轮询间隔',
              createdAt: 1,
              updatedAt: 3,
            },
          },
        };
      }
      if (url.includes('/feedback')) {
        return {
          body: {
            items: [
              {
                id: 88,
                title: '导出按钮无响应',
                detail: '点击导出后没有下载文件',
                user: 'u8@example.test',
                kind: 'bug',
                status: closed ? 'closed' : 'progress',
                platform: 'desktop',
                appVersion: '2.3.1',
                replyNote: '已定位轮询间隔',
                at: '2026-10-18 08:30',
                updatedAt: '2026-10-19 02:05',
              },
            ],
            total: 1,
          },
        };
      }
      return { body: { items: [], total: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.feedback']);

    const feedback = el.querySelector<HTMLElement>('[data-testid="admin-feedback"]')!;
    expect(feedback.textContent).toContain('desktop · 2.3.1');
    expect(feedback.textContent).toContain('点击导出后没有下载文件');
    expect(feedback.textContent).toContain('已定位轮询间隔');

    const labels = [...feedback.querySelectorAll('.hta-feedback__label')].map((node) => node.textContent);
    expect(labels).toEqual(['反馈', '详情', '用户', '类型', '版本', '状态', '回复', '时间', '动作']);

    const replyInput = feedback.querySelector<HTMLInputElement>('[data-testid="admin-feedback-reply-88"]');
    const closeBtn = feedback.querySelector<HTMLButtonElement>('[data-testid="admin-feedback-close-88"]');
    expect(replyInput).not.toBeNull();
    expect(closeBtn).not.toBeNull();
    expect(closeBtn!.type).toBe('button');
    expect(closeBtn!.disabled).toBe(false);
    replyInput!.focus();
    expect(document.activeElement).toBe(replyInput);
    closeBtn!.focus();
    expect(document.activeElement).toBe(closeBtn);

    await act(async () => {
      closeBtn!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const patchCall = calls.find(
      (c) => c.method === 'PATCH' && c.url.includes('/api/admin/feedback/88'),
    );
    expect(patchCall).toBeDefined();
    expect(patchCall!.body).toEqual({ status: 'closed' });
    expect(feedback.textContent).toContain('已定位轮询间隔');
    expect(feedback.textContent).toContain('已处理');
  });
});

describe('管理后台缺陷修复回归', () => {
  it('settings 壳刷新按钮只重载当前激活分区（orders → /api/admin/orders），不写死 users', async () => {
    const calls = stubFetch(({ url }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      return { body: { items: [], total: 0, limit: 50, offset: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.orders']);
    expect(useAdminStore.getState().activeTab).toBe('orders');

    const beforeCount = calls.length;
    const refreshBtn = el.querySelector<HTMLButtonElement>('.ht-settings__admin-tab--icon');
    expect(refreshBtn).not.toBeNull();
    await act(async () => {
      refreshBtn!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const newCalls = calls.slice(beforeCount);
    expect(newCalls.some((c) => c.url.includes('/api/admin/orders'))).toBe(true);
    expect(newCalls.some((c) => c.url.includes('/api/admin/users'))).toBe(false);
  });

  it('UsersSection 重置按钮清空搜索框并重新拉取无搜索词的 /api/admin/users', async () => {
    const calls = stubFetch(({ url }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      return { body: { items: [], total: 0, limit: 50, offset: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.users']);

    const searchInput = el.querySelector<HTMLInputElement>('#admin-user-search');
    expect(searchInput).not.toBeNull();
    await setInputValue(searchInput!, 'alice');

    await clickButtonByText(el, zhCN['web.admin.query']);
    expect(
      calls.some((c) => c.url.includes('/api/admin/users') && c.url.includes('q=alice')),
    ).toBe(true);

    const beforeReset = calls.length;
    await clickButtonByText(el, zhCN['web.admin.reset']);

    expect(searchInput!.value).toBe('');
    expect(useAdminStore.getState().query).toBe('');
    const resetCall = calls.slice(beforeReset).find((c) => c.url.includes('/api/admin/users'));
    expect(resetCall).toBeDefined();
    expect(new URL(resetCall!.url).searchParams.get('q')).toBeNull();
  });

  it('RefundsSection 重置按钮清空筛选框并重新拉取无 userId 的 /api/admin/refunds', async () => {
    const calls = stubFetch(({ url }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      if (url.includes('/refunds')) return { body: { refunds: [], total: 0 } };
      return { body: { items: [], total: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.refunds']);

    const filterInput = el.querySelector<HTMLInputElement>('[data-testid="admin-refund-filter"]');
    expect(filterInput).not.toBeNull();
    await setInputValue(filterInput!, '42');

    await clickButtonByText(el, zhCN['web.admin.query']);
    expect(
      calls.some((c) => c.url.includes('/api/admin/refunds') && c.url.includes('userId=42')),
    ).toBe(true);

    const beforeReset = calls.length;
    await clickButtonByText(el, zhCN['web.admin.reset']);

    expect(filterInput!.value).toBe('');
    expect(useAdminStore.getState().refundFilter).toBe('');
    const resetCall = calls.slice(beforeReset).find((c) => c.url.includes('/api/admin/refunds'));
    expect(resetCall).toBeDefined();
    expect(new URL(resetCall!.url).searchParams.get('userId')).toBeNull();
  });

  it('BlocklistSection 解锁只调 /users/:id/unlock 与 /blocklist，不填充 useAdminStore.detail', async () => {
    const calls = stubFetch(({ url, method }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      if (url.includes('/blocklist')) {
        return {
          body: {
            items: [
              {
                id: 88,
                user: 'locked@example.test',
                reason: 'too_many_failed_logins',
                at: '2026-10-18',
              },
            ],
            total: 1,
          },
        };
      }
      if (url.includes('/users/88/unlock') && method === 'POST') {
        return { body: { ok: true } };
      }
      return { body: { items: [], total: 0, limit: 50, offset: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.blocklist']);

    const blocklistEl = el.querySelector('[data-testid="admin-blocklist"]');
    expect(blocklistEl).not.toBeNull();

    const beforeUnlock = calls.length;
    await clickButtonByText(blocklistEl!, zhCN['web.admin.blocklist.unlock']);

    const afterCalls = calls.slice(beforeUnlock);
    expect(
      afterCalls.some((c) => c.method === 'POST' && c.url.includes('/api/admin/users/88/unlock')),
    ).toBe(true);
    expect(
      afterCalls.some((c) => c.method === 'GET' && c.url.includes('/api/admin/blocklist')),
    ).toBe(true);
    expect(
      afterCalls.some((c) => c.method === 'GET' && /\/api\/admin\/users\/88$/.test(c.url)),
    ).toBe(false);
    expect(useAdminStore.getState().detail).toBeNull();
  });

  it('AiGatewaySection 新增行输入已有上游 ID 前缀（u1 → u）不会误禁用 ID 输入框', async () => {
    stubFetch(({ url }) => {
      if (url.includes('/overview')) return { body: BASE_OVERVIEW };
      if (url.includes('/ai-gateway')) {
        return {
          body: {
            source: 'file',
            upstreams: [
              {
                id: 'u1',
                label: 'Primary',
                baseUrl: 'https://api.example.test/v1',
                modelId: 'gpt-4o',
                enabled: true,
                priority: 0,
                weight: 1,
                hasApiKey: true,
              },
            ],
          },
        };
      }
      return { body: { items: [], total: 0 } };
    });

    const el = await mountNode(<AdminPanel />);
    await clickTab(el, zhCN['web.admin.tab.aiGateway']);

    const existingIdInput = el.querySelector<HTMLInputElement>('#admin-ai-id-0');
    expect(existingIdInput).not.toBeNull();
    expect(existingIdInput!.disabled).toBe(true);

    await clickButtonByText(el, zhCN['web.admin.aiGateway.add']);

    const draftIdInput = el.querySelector<HTMLInputElement>('#admin-ai-id-1');
    expect(draftIdInput).not.toBeNull();
    expect(draftIdInput!.disabled).toBe(false);

    await setInputValue(draftIdInput!, 'u');
    expect(draftIdInput!.value).toBe('u');
    expect(draftIdInput!.disabled).toBe(false);
  });
});

describe('设置页反馈与遥测开关', () => {
  it('HelpPanel 已登录时提交反馈发送 POST /api/feedback', async () => {
    const calls = stubFetch(({ url }) => {
      if (url.includes('/app-version')) {
        return { body: { updateAvailable: false, latestVersion: '0.0.0' } };
      }
      if (url.includes('/api/feedback')) {
        return { body: { ok: true, id: 1 } };
      }
      return { body: {} };
    });

    const el = await mountNode(<HelpPanel />);
    const summaryInput = el.querySelector<HTMLInputElement>('[data-testid="about-feedback-summary"]');
    const detailInput = el.querySelector<HTMLTextAreaElement>('[data-testid="about-feedback-detail"]');
    const form = el.querySelector<HTMLFormElement>('[data-testid="about-feedback-form"]');
    expect(summaryInput).not.toBeNull();
    expect(detailInput).not.toBeNull();
    expect(form).not.toBeNull();

    await setInputValue(summaryInput!, '导出异常');
    await setInputValue(detailInput!, 'CSV 导出为空');

    await act(async () => {
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const postCall = calls.find((c) => c.method === 'POST' && c.url.includes('/api/feedback'));
    expect(postCall).toBeDefined();
    expect(postCall!.body).toMatchObject({
      title: '导出异常',
      detail: 'CSV 导出为空',
      kind: 'bug',
      platform: 'web',
    });
  });

  it('PrivacyPanel 遥测开关点击后翻转 isTelemetryEnabled()', async () => {
    const el = await mountNode(<PrivacyPanel />);
    const initial = isTelemetryEnabled();

    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="privacy-telemetry-toggle"]');
    expect(toggle).not.toBeNull();

    await act(async () => {
      toggle!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(isTelemetryEnabled()).toBe(!initial);

    await act(async () => {
      toggle!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(isTelemetryEnabled()).toBe(initial);
  });
});

/**
 * 管理后台面板的界面测试。
 * ==========================
 *
 * 这里钉住的是**"谁能看见这个面板"**，而不是"表格画得好不好看"：
 *
 *   1. 🔴 **未登录时一个请求都不发**，面板不渲染 —— 设置页是所有用户都会打开的，
 *      不加这道闸，每个未登录访客都会往 `/api/admin/overview` 打一发 401；
 *   2. 🔴 **403（不是管理员）时什么都不渲染** —— 普通用户不该在设置页里
 *      看到一个点进去全是 403 的面板；
 *   3. 是管理员时才渲染，并把概览数字显示出来；
 *   4. 断网 / 服务端 5xx 也**不渲染**（而不是渲染一个红框给所有人看）。
 *
 * ⚠️ 这些断言**不是安全判据** —— 它们只证明"界面没多出来一块"。
 * 真正的授权由服务端 `requireAdmin` 承担（ADR-0038 §4.3），
 * 那一条的证据在 `server/tests/admin-routes.spec.ts`。
 *
 * 全程走真实链路：真实 store + 真实 `@heyta/app-host` 客户端 + 被 stub 的 `fetch`。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@heyta/i18n';
// 🔴 请求体的**唯一事实源**。测试直接拿它判发出的 body，所以界面里再写一份校验
// 既没必要、也不会让这里变松 —— 两边标准必须只有一个。
import { holidayYearPutSchema } from '@heyta/shared-schema';

import { AdminPanel } from '../src/features/admin/AdminPanel.js';
import { __resetAdminForTests } from '../src/features/admin/store.js';
import { useSyncStore } from '../src/features/sync/store.js';

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

/**
 * 用户详情里那份并集读数的替身，三档各给一种**不同形状**：
 * 付费行给的能力、能力不在那一档里（有行但没这项）、这台实例没配权益来源。
 */
const USER_DETAIL_ENTITLEMENTS = [
  {
    capability: 'hosting',
    allowed: true,
    reason: null,
    sources: [
      { provider: 'wechat', priceId: 'hosted-monthly', currentPeriodEnd: Date.parse('2026-12-01T00:00:00Z') },
    ],
  },
  { capability: 'ai', allowed: false, reason: 'GRANT_NOT_INCLUDED', sources: [] },
  { capability: 'automation', allowed: false, reason: 'ENTITLEMENT_MODE_UNCONFIGURED', sources: [] },
];

/** 概览的最小合法响应。 */
const OVERVIEW = {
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
  invites: {
    codes: 4,
    codesDisabled: 0,
    referrals: 2,
    referralsActivated: 1,
    referralsRewarded: 1,
  },
};

/** 让 `fetch` 按 URL 后缀回不同响应。`overview` 之外的一律 200 空页。 */
function stubFetch(overviewStatus: number): void {
  fetchMock = vi.fn((url: string) => {
    const status = url.includes('/overview') ? overviewStatus : 200;
    const body = url.includes('/overview') ? OVERVIEW : { items: [], total: 0, limit: 50, offset: 0 };
    return Promise.resolve({
      status,
      ok: status >= 200 && status < 300,
      json: () => Promise.resolve(body),
    } as unknown as Response);
  });
  vi.stubGlobal('fetch', fetchMock);
}

async function renderPanel(): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <I18nProvider locale="zh-CN">
        <AdminPanel />
      </I18nProvider>,
    );
    // 让挂载时的 probe 及其 promise 落定 —— 否则断言会看到初始（未探测）状态。
    await Promise.resolve();
    await Promise.resolve();
  });
  return container;
}

beforeEach(() => {
  __resetAdminForTests();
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
  __resetAdminForTests();
});

describe('🔴 未登录：一个请求都不发', () => {
  it('没有令牌时面板不渲染，且 fetch 从未被调用', async () => {
    useSyncStore.setState({ baseUrl: 'https://example.test', token: undefined });
    stubFetch(200);

    const el = await renderPanel();

    expect(el.querySelector('[data-testid="admin-panel"]')).toBeNull();
    // "未登录不发请求"这条**规则本身**在 `@heyta/app-host` 的 admin-client 里
    // （`adminRequest` 先取令牌，取不到就直接返回 `no-token`）——
    // 那里有一条会因变异而转红的测试。
    // ⚠️ 我一开始把这条断言记在 store 的"提前 return"上，结果**把那段代码删掉
    //    测试依然全绿** —— 因为真正的闸在客户端。这正是"判据钉错了层"：
    //    断言看起来在保护一件事，其实保护的是另一件。所以这里保留它作为
    //    **端到端**的确认，规则的单点判据改在 admin-client 那一层。
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('🔴 不是管理员：什么都不渲染', () => {
  it('403 ⇒ 面板不出现', async () => {
    stubFetch(403);
    const el = await renderPanel();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[data-testid="admin-panel"]')).toBeNull();
    // 也不许把 403 渲染成一段给用户看的红字 —— 普通用户不该知道有这么个接口。
    expect(el.textContent ?? '').not.toContain('管理后台');
  });

  it('401（令牌过期）⇒ 面板不出现', async () => {
    stubFetch(401);
    const el = await renderPanel();
    expect(el.querySelector('[data-testid="admin-panel"]')).toBeNull();
  });
});

describe('失败不该被读成"权限被撤"以外的样子', () => {
  it('断网 ⇒ 不渲染（而不是渲染一个红框给所有人看）', async () => {
    fetchMock = vi.fn(() => Promise.reject(new Error('offline')));
    vi.stubGlobal('fetch', fetchMock);

    const el = await renderPanel();
    expect(el.querySelector('[data-testid="admin-panel"]')).toBeNull();
  });

  it('服务端 500 ⇒ 不渲染', async () => {
    stubFetch(500);
    const el = await renderPanel();
    expect(el.querySelector('[data-testid="admin-panel"]')).toBeNull();
  });
});

describe('是管理员：渲染面板与概览', () => {
  it('200 ⇒ 面板出现，概览数字是服务端给的那些', async () => {
    stubFetch(200);
    const el = await renderPanel();

    const panel = el.querySelector('[data-testid="admin-panel"]');
    expect(panel).not.toBeNull();

    const overview = el.querySelector('[data-testid="admin-overview"]');
    expect(overview).not.toBeNull();
    // 42 = 用户总数；¥123.00 = 已付金额（12300 分）。金额已统一为人民币千分位
    // （`formatters.ts::formatMinorAmount`），不再是旧的 `123.00 CNY`。
    expect(overview!.textContent).toContain('42');
    expect(overview!.textContent).toContain('¥123.00');
  });

  it('面板上的标签页数量等于导航事实源（TABS）的长度，默认停在概览', async () => {
    stubFetch(200);
    const el = await renderPanel();

    const tabs = [...el.querySelectorAll('[role="tab"]')];
    // 重构后侧栏收敛为 8 个二级菜单、17 个三级 Tab（`nav.ts::ADMIN_SECTIONS` 的
    // 扁平化结果 ADMIN_TABS）：概览/数据分析/审计日志 · 用户/黑名单 ·
    // 订阅/到期预警/套餐/发放 · 营收/订单/退款 · 优惠码/邀请 · 公告 · AI 网关 · 调休/补班。
    // 判据仍是"标签页数 = ADMIN_TABS 的长度"：只改数字不改导航表（或反过来）都会红。
    expect(tabs).toHaveLength(17);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
  });

  it('切到「用户」标签会**另发一次**请求（概览那次不算）', async () => {
    stubFetch(200);
    const el = await renderPanel();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const usersTab = [...el.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.textContent === '用户',
    );
    await act(async () => {
      (usersTab as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('/api/admin/users');
  });
});

/* ──────────────────────────────────────────────────────────────────────────
 * 下面两组是真浏览器那一支（`e2e/tests/admin-console.spec.ts`）查出来的
 * 两条缺陷的回归判据。它们钉的是**修好之后**的行为 —— 拿掉修复就会红，
 * 而不是把当时的错误行为钉成期望。
 * ────────────────────────────────────────────────────────────────────────── */

const T0 = Date.UTC(2026, 8, 20, 4, 0, 0);

function json(body: unknown): Response {
  return { status: 200, ok: true, json: () => Promise.resolve(body) } as unknown as Response;
}

/** 那一行有三种可读出来的状态，假服务端必须每一种都能扮演。 */
const NO_CONSENT = { termsAcceptedAt: null, termsDocumentVersion: null };
/** 2026-10-02 生产上真实落库的那一枚指纹（L4 实跑从那一行读回来的形状）。 */
const FINGERPRINT = [
  'ai-and-transfer@1.0',
  'data-rights@1.1',
  'minors@1.1',
  'permissions@1.0',
  'personal-info-list@1.0',
  'privacy@1.1',
  'subscription-refund@1.0',
  'terms@1.1',
  'third-parties@1.0',
].join(';');

/**
 * 一台**带状态**的假服务端：`/users/7/unlock` 真的把 `locked` 改掉。
 *
 * 🔴 这是"界面显示的是服务端的新值"唯一可行的证法 —— 如果假服务端自己不变，
 * 那么一个只改本地副本的实现也能让断言通过（§7 第 50 条）。
 */
function stubAdminServer(
  consent: { termsAcceptedAt: number | null; termsDocumentVersion: string | null } = NO_CONSENT,
): { locked: boolean; listFetches: number } {
  const state = { locked: true, listFetches: 0 };
  fetchMock = vi.fn((url: string) => {
    const path = url.replace(/^.*\/api\/admin/, '').split('?')[0];
    if (path === '/overview') return Promise.resolve(json(OVERVIEW));
    if (path === '/users') {
      state.listFetches += 1;
      return Promise.resolve(
        json({
          items: [userRow(state.locked)],
          total: 1,
          limit: 50,
          offset: 0,
        }),
      );
    }
    if (path === '/users/7') {
      return Promise.resolve(
        json({
          user: {
            ...userRow(state.locked),
            failedLoginAttempts: 5,
            tokenVersion: 3,
            ...consent,
          },
          counts: { passkeys: 2, operations: 41, notifications: 3 },
          subscriptions: [],
          // 详情那一格的并集读数（判据本体在 `admin-entitlements.spec.tsx`，
          // 这一组只要求它渲染得出来）。
          entitlements: USER_DETAIL_ENTITLEMENTS,
          orders: [],
          devices: [],
        }),
      );
    }
    if (path === '/users/7/unlock') {
      state.locked = false;
      return Promise.resolve(json({ ok: true }));
    }
    if (path === '/invites') {
      return Promise.resolve(
        json({
          codes: {
            items: [
              {
                id: 31,
                code: 'ABCD2345',
                disabled: false,
                createdAt: T0,
                userId: 1,
                email: 'boss@example.test',
              },
            ],
            total: 4,
            limit: 50,
            offset: 0,
          },
          referrals: {
            items: [
              {
                id: 41,
                code: 'ABCD2345',
                createdAt: T0,
                activatedAt: T0 + 1,
                rewardDays: 5,
                rewardedAt: T0 + 1,
                inviter: { id: 1, email: 'boss@example.test' },
                invitee: { id: 9, email: 'newcomer@example.test' },
              },
            ],
            total: 2,
            limit: 50,
            offset: 0,
          },
        }),
      );
    }
    return Promise.resolve(json({ items: [], total: 0, limit: 50, offset: 0 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return state;
}

function userRow(locked: boolean) {
  return {
    id: 7,
    email: 'locked@example.test',
    isVerified: true,
    isAdmin: false,
    locked,
    lockedUntil: locked ? T0 : null,
    createdAt: T0,
    storageUsedBytes: 100,
    storageQuotaBytes: 104_857_600,
  };
}

/** 让 store 里那条 POST → GET → GET 的链子跑完（微任务在 timer 之前清空）。 */
async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

async function clickByTestId(el: HTMLElement, testId: string, text: string): Promise<void> {
  const scope = el.querySelector(`[data-testid="${testId}"]`);
  if (scope === null) throw new Error(`找不到 ${testId}`);
  // 先按按钮找（详情/表单里的控件）；用户列表已迁到 hta `DataTable`：行是
  // `<tr class="hta-table__row">`，点行触发 `onRowClick` 打开详情，所以找不到按钮时退到表格行。
  const target =
    [...scope.querySelectorAll('button')].find((button) => (button.textContent ?? '').includes(text)) ??
    [...scope.querySelectorAll<HTMLTableRowElement>('tbody tr')].find((row) =>
      (row.textContent ?? '').includes(text),
    );
  if (target === undefined) throw new Error(`找不到 ${testId} 里的「${text}」`);
  await act(async () => {
    (target as HTMLElement).click();
  });
  await flush();
}

async function clickTab(el: HTMLElement, label: string): Promise<void> {
  const tab = [...el.querySelectorAll('[role="tab"]')].find((entry) => entry.textContent === label);
  if (tab === undefined) throw new Error(`找不到标签页「${label}」`);
  await act(async () => {
    (tab as HTMLButtonElement).click();
  });
  await flush();
}

describe('🔴 邀请页必须把响应的两面都渲染出来', () => {
  it('codes.items 非空 ⇒ 界面上有邀请码列表（缺陷：拉回来却一块都不渲染）', async () => {
    stubAdminServer();
    const el = await renderPanel();
    await clickTab(el, '邀请');

    const codes = el.querySelector('[data-testid="admin-codes"]');
    expect(codes).not.toBeNull();
    expect(codes!.textContent).toContain('ABCD2345');
    expect(codes!.textContent).toContain('boss@example.test');
    // 重构后「邀请码」与「推荐关系」是同页两个子页（InvitesSection.tsx 的
    // view='codes'|'referrals'），一次只渲染一面。切到「推荐关系」后那一面必须把
    // 拉回来的 referrals 渲染出来（缺陷判据：拉回来却一块都不渲染）。
    await clickTab(el, '推荐关系');
    expect(el.querySelector('[data-testid="admin-referrals"]')!.textContent).toContain(
      'newcomer@example.test',
    );
  });
});

describe('🔴 动作之后，列表与详情都要重新读回服务端', () => {
  it('解锁后，用户列表那一行的「已锁定」徽标必须消失', async () => {
    const state = stubAdminServer();
    const el = await renderPanel();
    await clickTab(el, '用户');

    const badge = () =>
      [...el.querySelectorAll('[data-testid="admin-users"] .hta-badge')].filter(
        (node) => (node.textContent ?? '').includes('已锁定'),
      );
    expect(badge()).toHaveLength(1);
    expect(state.listFetches).toBe(1);

    await clickByTestId(el, 'admin-users', 'locked@example.test'); // 打开详情
    const detail = el.querySelector('[data-testid="admin-user-detail"]');
    expect(detail).not.toBeNull();
    // 🔴 解锁是**两步确认**：第一下只把按钮换成「确认 / 取消」这一对（一个请求都不发），
    //    第二击（确认按钮文案仍为「解锁账号」）才真正 POST。
    await clickIn(detail as HTMLElement, '解锁账号');
    await clickIn(detail as HTMLElement, '解锁账号');

    // 🔴 判据在这里：徽标消失**只能**来自第二次列表请求（假服务端真的解了锁）。
    // 拿掉 `reloadAfterUserAction` 里那句 `loadUsers` ⇒ 这里仍是 1 个徽标 ⇒ 红。
    expect(badge()).toHaveLength(0);
    expect(state.listFetches, '动作后必须重新拉列表，否则那一行停在旧值').toBe(2);
  });
});

/**
 * 🔴 G-36①：同意留痕那一行**必须被钉住**。
 *
 * 对外文本（`terms.ts`）承诺"注册时记下的是一整套版本指纹"，而这一行是那句
 * 承诺**唯一面向运营者的出口**。库里和 API 都能答"哪一版"，界面上没有那一行
 * 就等于没有 —— 而"没有那一行"这件事**没有任何一层会报错**，除非有人钉住它。
 *
 * 三条用例各钉一种可读出来的状态，关键在**后两条必须互不相同**：
 * "根本没同意"与"同意了但证明不了版本"混成一句，就是让运营者替数据库说谎。
 */
describe('🔴 同意留痕那一行', () => {
  async function openDetail(
    consent: { termsAcceptedAt: number | null; termsDocumentVersion: string | null },
  ): Promise<string | null> {
    stubAdminServer(consent);
    const el = await renderPanel();
    await clickTab(el, '用户');
    await clickByTestId(el, 'admin-users', 'locked@example.test');
    // 重构后同意留痕是 `UsersSection.tsx` 里一个 `<dl class="hta-kv">` 的
    // `<div class="hta-kv__row"><dt>同意留痕</dt><dd>…</dd></div>`，不再挂
    // `data-testid="admin-user-consent"`。按那一行的标签文字定位，断言值（时间+版本指纹 /
    // 没有同意记录 / 版本无法证明）都落在同一个 `<dd>` 与其所在行里。
    const row = [...el.querySelectorAll<HTMLElement>('.hta-kv__row')].find((node) =>
      (node.textContent ?? '').includes('同意留痕'),
    );
    return row?.textContent ?? null;
  }

  it('没有同意记录 ⇒ 说"没有"，且不许出现"版本无法证明"', async () => {
    const text = await openDetail(NO_CONSENT);
    expect(text).not.toBeNull();
    expect(text).toContain('同意留痕');
    expect(text).toContain('没有同意记录');
    expect(text).not.toContain('版本无法证明');
  });

  it('有时间也有指纹 ⇒ 两个值逐字出现在同一行（这就是那条证据）', async () => {
    const text = await openDetail({ termsAcceptedAt: T0, termsDocumentVersion: FINGERPRINT });
    expect(text).toContain(FINGERPRINT);
    expect(text).not.toContain('没有同意记录');
    expect(text).not.toContain('版本无法证明');
  });

  it('有时间但没有指纹 ⇒ 单独一句"版本无法证明"，且不冒充成没同意', async () => {
    const text = await openDetail({ termsAcceptedAt: T0, termsDocumentVersion: null });
    expect(text).toContain('版本无法证明');
    expect(text).not.toContain('没有同意记录');
    // 不许把空指纹渲染成一个假的版本号（`undefined` 漏进模板也是这一类）。
    expect(text).not.toMatch(/@1\.\d/);
    expect(text).not.toContain('undefined');
  });
});

/** 在详情面板里按文字找按钮并点它（三个动作的控件都只在详情里）。 */
async function clickIn(scope: HTMLElement, text: string): Promise<void> {
  const button = [...scope.querySelectorAll('button')].find((node) =>
    (node.textContent ?? '').includes(text),
  );
  if (button === undefined) throw new Error(`找不到按钮「${text}」`);
  await act(async () => {
    (button as HTMLButtonElement).click();
  });
  await flush();
}

/* ──────────────────────────────────────────────────────────────────────────
 * W4b · 后台「调休 / 补班」面板。
 *
 * 服务端与线协议先于这一块存在（三条端点在 `server/src/admin/admin.routes.ts`，
 * 请求体的**唯一事实源**是 `packages/shared-schema` 的 `holidayYearPutSchema`），
 * 所以这一组判据钉的全是**接线层**能做错的事：
 *
 *   ① 出处链接必须**作为链接**渲染出来（判据②"回显"；只印一个数量不算）；
 *   ② 保存发的是 **PUT**，body 过**契约**（界面里不许再写一份校验，
 *      所以这里也不是"照着界面实现写一份断言"，而是直接拿契约来判）；
 *   ③ 服务端拒绝时**错误可见**，而且不许把运营刚敲的那一年清空；
 *   ④ 令牌没了 ⇒ 写面与读面**一个请求都不发**（那道闸住在 admin-client，
 *      这里从界面侧确认它对新动词同样成立）；
 *   ⑤ 撤销是**两步**，措辞是"退回随包数据"，不是"清空那一年"。
 *
 * 假后台**带状态**（PUT 真的写进 state、GET 真的读回来）：如果假服务端自己不变，
 * 一个只改本地副本的实现也能让断言通过（§7 第 50 条）。
 * ──────────────────────────────────────────────────────────────────────── */

const PAPER_GOV_A = 'https://www.gov.cn/zhengce/content/202611/content_a.htm';
const PAPER_GOV_B = 'https://www.gov.cn/gongbao/content/2027/content_b.htm';
const HOLIDAY_T0 = Date.UTC(2026, 9, 1, 8, 30, 0);

/** 后台 GET 的一行（`holidayAdjustmentsAdminListSchema` 的年度形状）。 */
function recordedYear(overrides: Record<string, unknown> = {}) {
  return {
    year: 2026,
    papers: [PAPER_GOV_A, PAPER_GOV_B],
    days: [
      { day: '2026-01-03', isOffDay: false },
      { day: '2026-02-15', isOffDay: true },
    ],
    dayCount: 2,
    updatedAt: HOLIDAY_T0,
    updatedBy: 'boss@example.test',
    note: '据 2026-11 调整公告',
    ...overrides,
  };
}

interface FakeHolidayServer {
  listFetches: number;
  putBodies: unknown[];
  deletes: string[];
}

/**
 * @param putStatus 400 用来演"契约拒了这次录入"（服务端会把逐字段原因回出来，
 *                  但 `AdminResult` 的信封只带状态码 —— 界面要说的是"被拒绝"，
 *                  而不是假装知道是哪一行错了）。
 */
function stubHolidayServer(
  initial: ReturnType<typeof recordedYear>[] = [],
  putStatus = 200,
): FakeHolidayServer {
  const years: unknown[] = [...initial];
  const state: FakeHolidayServer = { listFetches: 0, putBodies: [], deletes: [] };
  fetchMock = vi.fn((url: string, init?: { method?: string; body?: string }) => {
    const path = url.replace(/^.*\/api\/admin/, '').split('?')[0];
    const method = init?.method ?? 'GET';
    if (path === '/overview') return Promise.resolve(json(OVERVIEW));
    if (path === '/holiday-adjustments' && method === 'GET') {
      state.listFetches += 1;
      return Promise.resolve(json({ version: `1.${String(years.length)}.2`, years }));
    }
    if (path === '/holiday-adjustments/years' && method === 'PUT') {
      const body = JSON.parse(String(init?.body)) as {
        year: number;
        papers: string[];
        note: string | null;
        days: { day: string; isOffDay: boolean }[];
      };
      state.putBodies.push(body);
      if (putStatus !== 200) {
        return Promise.resolve({
          status: putStatus,
          ok: false,
          json: () =>
            Promise.resolve({ error: 'Invalid holiday adjustment year.', issues: [] }),
        } as unknown as Response);
      }
      // 🔴 真的写进 state：判据②要的是"**入库后**能回显"，不是"把请求里的字符串再印一遍"。
      const stored = {
        ...body,
        dayCount: body.days.length,
        updatedAt: HOLIDAY_T0 + 1,
        updatedBy: 'boss@example.test',
      };
      years.splice(0, years.length, ...years.filter((y) => (y as { year: number }).year !== body.year), stored);
      return Promise.resolve(
        json({ ok: true, year: body.year, papers: body.papers, dayCount: body.days.length }),
      );
    }
    if (path === '/holiday-adjustments/years' && method === 'DELETE') {
      const year = Number(new URL(url).searchParams.get('year'));
      const before = years.length;
      years.splice(0, years.length, ...years.filter((y) => (y as { year: number }).year !== year));
      state.deletes.push(`${method} ${url}`);
      return Promise.resolve(json({ ok: true, year, deleted: before - years.length }));
    }
    return Promise.resolve(json({ items: [], total: 0, limit: 50, offset: 0 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return state;
}

/** 受控组件要**真的**触发 React 的 onChange（直接改 `.value` 会被 React 覆盖回去）。 */
async function typeInto(el: HTMLElement, testId: string, value: string): Promise<void> {
  const node = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[data-testid="${testId}"]`,
  );
  if (node === null) throw new Error(`找不到输入框 ${testId}`);
  const proto = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function pressTestId(el: HTMLElement, testId: string): Promise<void> {
  // 危险确认框走 `@radix-ui/react-dialog` 的 Portal，挂在 `document.body` 上，
  // 不在渲染容器 `el` 内；所以先查 el，查不到再在整个 document 里找。
  const node =
    el.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`) ??
    document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
  if (node === null) throw new Error(`找不到控件 ${testId}`);
  await act(async () => {
    node.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

/** 打开调休页（会触发一次列表 GET）。 */
async function openHolidayTab(el: HTMLElement): Promise<void> {
  await clickTab(el, '调休/补班');
}

describe('🔴 调休：出处链接必须回显成可点链接（判据②）', () => {
  it('papers 渲染成 <a href>，链接文字就是那条 URL 本身', async () => {
    stubHolidayServer([recordedYear()]);
    const el = await renderPanel();
    await openHolidayTab(el);

    const links = [
      ...el.querySelectorAll<HTMLAnchorElement>('[data-testid="admin-holiday-papers"] a'),
    ];
    expect(links).toHaveLength(2);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([PAPER_GOV_A, PAPER_GOV_B]);
    expect(links[0]?.textContent).toBe(PAPER_GOV_A);
    // 后台是被录入内容喂数据的页面：新标签页打开必须切断 window 反向引用。
    expect(links[0]?.getAttribute('rel')).toContain('noopener');
    // 录入者也要看得见 —— 这是"谁录的"这条审计事实唯一面向运营者的出口。
    expect(el.querySelector('[data-testid="admin-holiday-years"]')!.textContent).toContain(
      'boss@example.test',
    );
  });

  it('没有任何录入时说的是"各端读的是随包数据"，不是"出错了"', async () => {
    stubHolidayServer([]);
    const el = await renderPanel();
    await openHolidayTab(el);

    expect(el.querySelectorAll('[data-testid="admin-holiday-papers"] a')).toHaveLength(0);
    expect(el.textContent).toContain('还没有录入过任何一年');
  });
});

describe('🔴 调休：保存 = 一次 PUT，body 由契约判', () => {
  it('两个日期框各自决定 isOffDay，且整年只发一个请求', async () => {
    const state = stubHolidayServer([]);
    const el = await renderPanel();
    await openHolidayTab(el);

    await typeInto(el, 'admin-holiday-year-input', '2027');
    await typeInto(el, 'admin-holiday-papers-input', PAPER_GOV_A);
    await typeInto(el, 'admin-holiday-off-input', '2027-01-02\n2027-01-03\n');
    await typeInto(el, 'admin-holiday-work-input', '2027-01-09');

    await pressTestId(el, 'admin-holiday-save');

    expect(state.putBodies).toHaveLength(1);
    const body = state.putBodies[0];
    // 🔴 唯一事实源是契约：这里**不重写一份校验**，只是把发出的东西交给它判。
    // 界面少发一个键、把 isOffDay 写成字符串、note 发空串而不是 null ⇒ 这一条就红。
    const parsed = holidayYearPutSchema.safeParse(body);
    expect(parsed.success, JSON.stringify(parsed.success ? {} : parsed.error.issues)).toBe(true);
    expect(body).toEqual({
      year: 2027,
      papers: [PAPER_GOV_A],
      // 一个用户意图 = 一个请求：整年替换，不 fan-out。
      note: null,
      days: [
        { day: '2027-01-02', isOffDay: true },
        { day: '2027-01-03', isOffDay: true },
        { day: '2027-01-09', isOffDay: false },
      ],
    });

    // 保存**之后**必须再读一次服务端（`listFetches`：进页面 1 次 + 保存后 1 次）。
    expect(state.listFetches).toBe(2);
    const shown = [
      ...el.querySelectorAll<HTMLAnchorElement>('[data-testid="admin-holiday-papers"] a'),
    ];
    expect(shown.map((link) => link.getAttribute('href'))).toEqual([PAPER_GOV_A]);
    expect(el.querySelector('[data-testid="admin-holiday-notice"]')!.textContent).toContain(
      '2027 年已保存，共 3 天安排',
    );
  });

  it('填了备注就带上；不填是 null，不是空串', async () => {
    const state = stubHolidayServer([]);
    const el = await renderPanel();
    await openHolidayTab(el);
    await typeInto(el, 'admin-holiday-year-input', '2027');
    await typeInto(el, 'admin-holiday-papers-input', PAPER_GOV_A);
    await typeInto(el, 'admin-holiday-off-input', '2027-05-01');
    await typeInto(el, 'admin-holiday-note-input', '据 2026-11 调整公告');
    await pressTestId(el, 'admin-holiday-save');

    const body = state.putBodies[0] as { note: string | null };
    expect(body.note).toBe('据 2026-11 调整公告');
    expect(holidayYearPutSchema.safeParse(body).success).toBe(true);
  });
});

describe('🔴 调休：服务端拒绝时不许静默，也不许吞掉输入', () => {
  it('PUT 回 400 ⇒ 错误行与"没有保存"都在，而那一年逐日表还留在框里', async () => {
    const state = stubHolidayServer([], 400);
    const el = await renderPanel();
    await openHolidayTab(el);
    await typeInto(el, 'admin-holiday-year-input', '2027');
    await typeInto(el, 'admin-holiday-papers-input', PAPER_GOV_A);
    await typeInto(el, 'admin-holiday-off-input', '2027-02-30');
    await pressTestId(el, 'admin-holiday-save');

    // 界面**不判日期**：`2027-02-30` 照样发出去了 —— 判它的是契约。
    // 这条断言防的是"以后有人往界面里加一份正则校验"，那会变成两套标准。
    expect(state.putBodies).toHaveLength(1);
    expect(
      (state.putBodies[0] as { days: { day: string }[] }).days[0]?.day,
    ).toBe('2027-02-30');

    expect(el.querySelector('[data-testid="admin-error"]')!.textContent).toContain(
      '请求参数不合法',
    );
    expect(el.querySelector('[data-testid="admin-holiday-notice"]')!.textContent).toContain(
      '没有保存',
    );
    // 失败了还清空 = 把运营刚敲的一整年丢掉，让他从头再打一遍。
    expect(
      (el.querySelector('[data-testid="admin-holiday-off-input"]') as HTMLTextAreaElement).value,
    ).toBe('2027-02-30');
    // 没存进去就不许假装回显。
    expect(el.querySelectorAll('[data-testid="admin-holiday-papers"] a')).toHaveLength(0);
  });
});

describe('🔴 调休：没有令牌就一个请求都不发', () => {
  it('会话中途令牌消失 ⇒ 保存/撤销都不许出门，并把原因说出来', async () => {
    const state = stubHolidayServer([recordedYear({ year: 2026 })]);
    const el = await renderPanel();
    await openHolidayTab(el);
    const before = fetchMock.mock.calls.length;

    useSyncStore.setState({ token: undefined });
    await typeInto(el, 'admin-holiday-year-input', '2027');
    await typeInto(el, 'admin-holiday-papers-input', PAPER_GOV_A);
    await typeInto(el, 'admin-holiday-off-input', '2027-01-02');
    await pressTestId(el, 'admin-holiday-save');
    await pressTestId(el, 'admin-holiday-revoke');
    await pressTestId(el, 'admin-holiday-revoke-yes');

    // 写面与读面共用同一道闸（`adminRequest` 里那一处短路）。
    expect(fetchMock.mock.calls.length).toBe(before);
    expect(state.putBodies).toHaveLength(0);
    expect(state.deletes).toHaveLength(0);
    expect(el.querySelector('[data-testid="admin-error"]')!.textContent).toContain('尚未登录');
  });
});

describe('🔴 调休：撤销是两步，而且说的是"退回随包数据"', () => {
  it('第一下只出确认文案，第二下才发 DELETE，年份在查询串里', async () => {
    const state = stubHolidayServer([recordedYear({ year: 2026 })]);
    const el = await renderPanel();
    await openHolidayTab(el);

    await pressTestId(el, 'admin-holiday-revoke');
    const confirm = el.querySelector('[data-testid="admin-holiday-revoke-confirm"]');
    expect(confirm).not.toBeNull();
    // 🔴 语义判据：撤销一年 = 退回随包表，**不是**"清空那一年"。
    expect(confirm!.textContent).toContain('随包');
    expect(confirm!.textContent).not.toContain('清空');
    // 一次点击不许删数据。
    expect(state.deletes).toHaveLength(0);

    await pressTestId(el, 'admin-holiday-revoke-cancel');
    expect(el.querySelector('[data-testid="admin-holiday-revoke-confirm"]')).toBeNull();
    expect(state.deletes).toHaveLength(0);

    await pressTestId(el, 'admin-holiday-revoke');
    await pressTestId(el, 'admin-holiday-revoke-yes');

    expect(state.deletes).toHaveLength(1);
    expect(state.deletes[0]).toContain('DELETE');
    expect(state.deletes[0]).toContain('/api/admin/holiday-adjustments/years?year=2026');
    // 撤销之后重读：那一行是从服务端消失的，不是本地抹掉的。
    expect(state.listFetches).toBe(2);
    expect(el.querySelector('[data-testid="admin-holiday-notice"]')!.textContent).toContain(
      '2026 年的录入已撤销',
    );
    expect(el.querySelectorAll('[data-testid="admin-holiday-papers"] a')).toHaveLength(0);
  });
});

/* ──────────────────────────────────────────────────────────────────────────
 * 退款 tab（ADR-0053 落地面的最后一块：把那四条接口变成运营点得动的界面）。
 *
 * 这一组钉的全是**这一片界面自己能做错**的事：
 *   ① 列表按 `listRefunds` 的投影逐字段渲染（少画一个字段 = 运营看不见那条事实）；
 *   ② 🔴 **批准是两步**：点一次只出确认，第二次才发请求 —— 这一步会把钱交给通道，
 *      发出去收不回来。驳回一步就够（它是什么都不发生的出口）；
 *   ③ 动作之后**重新读回服务端**，界面说的状态来自 GET，不来自请求；
 *   ④ 🔴 409 的**原因码要渲染成人话**（§5 第 11 条）：折成一句"服务端出错了"
 *      就是让运营对一条"已经过了 7 天"的申请反复点同一个按钮；
 *   ⑤ 不认识的码 ⇒ 把**原码**打出来（降级成"看得见码"，不降级成"编一个原因"）；
 *   ⑥ 只有 `requested` 那一行给按钮（不是安全措施，是不制造一次注定失败的点击）。
 *
 * 假服务端**带状态**（批准真的把行改成 `processing`），理由与调休那一组相同：
 * 一个自己不变的替身，能让"只改本地副本"的实现也通过（§7 第 50 条）。
 * ──────────────────────────────────────────────────────────────────────── */
const REFUND_DEMO_ROW = {
  id: 1207,
  orderId: 3304,
  userId: 7719,
  provider: 'wechat',
  outRefundNo: 'HYRFDEMO0001',
  amountMinor: 4012,
  currency: 'CNY',
  periodDays: 30,
  status: 'requested',
};

interface FakeRefundServer {
  listFetches: number;
  approveBodies: unknown[];
  rejectBodies: unknown[];
  requestBodies: unknown[];
}

/**
 * @param requestStatus `POST /refunds` 的返回码：409 用来演"政策拒绝这次申请"，
 *                      而**被拒的那一单永远不该出现在列表里**。
 * @param denyReason    409 体里的原因码（`undefined` = 服务端没给码）。
 */
function stubRefundServer(
  initial: Record<string, unknown>[] = [REFUND_DEMO_ROW],
  requestStatus = 201,
  denyReason?: string,
): FakeRefundServer {
  // 🔴 逐行**浅拷贝一份**：假服务端会改 `row.status`，而 `initial` 的默认值是模块级常量 ——
  // 只摊开数组会让上一条用例把同一枚对象改脏，下一条用例于是报「找不到输入框」（本次实测撞到过）。
  const rows: Record<string, unknown>[] = initial.map((row) => ({ ...row }));
  let nextId = 9001;
  const state: FakeRefundServer = {
    listFetches: 0,
    approveBodies: [],
    rejectBodies: [],
    requestBodies: [],
  };
  const fail = (status: number, body: unknown) =>
    Promise.resolve({ status, ok: false, json: () => Promise.resolve(body) } as unknown as Response);

  fetchMock = vi.fn((url: string, init?: { method?: string; body?: string }) => {
    const path = url.replace(/^.*\/api\/admin/, '').split('?')[0] ?? '';
    const method = init?.method ?? 'GET';
    if (path === '/overview') return Promise.resolve(json(OVERVIEW));

    if (path === '/refunds' && method === 'GET') {
      state.listFetches += 1;
      return Promise.resolve(json({ refunds: rows }));
    }
    if (path === '/refunds' && method === 'POST') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      state.requestBodies.push(body);
      if (requestStatus !== 201) {
        return fail(requestStatus, {
          error: 'Refund not allowed.',
          ...(denyReason === undefined ? {} : { reason: denyReason }),
        });
      }
      rows.unshift({
        ...REFUND_DEMO_ROW,
        id: nextId,
        orderId: body.orderId,
        outRefundNo: `HYRFNEW${String(nextId)}`,
        status: 'requested',
      });
      nextId += 1;
      return Promise.resolve(
        json({ ok: true, outcome: 'requested', refundId: nextId - 1, outRefundNo: 'x', amountMinor: 4012 }),
      );
    }
    const decided = /^\/refunds\/(\d+)\/(approve|reject)$/.exec(path);
    if (decided !== null) {
      const id = Number(decided[1]);
      const body = JSON.parse(String(init?.body)) as { note: string };
      const row = rows.find((entry) => entry.id === id);
      if (row === undefined || row.status !== 'requested') {
        return fail(409, { error: 'Refund already decided or finished.', reason: 'NOT_DECIDABLE' });
      }
      // 🔴 真的改 state：批准之后 GET 回来的那一行必须是**新状态**，
      // 否则"界面说的是请求里带的字"这种实现也能通过。
      row.status = decided[2] === 'approve' ? 'processing' : 'rejected';
      (decided[2] === 'approve' ? state.approveBodies : state.rejectBodies).push(body);
      return Promise.resolve(
        json(
          decided[2] === 'approve'
            ? { ok: true, outcome: 'submitted', status: 'processing', providerRefundId: '5030' }
            : { ok: true, outcome: 'decided', status: 'rejected' },
        ),
      );
    }
    return Promise.resolve(json({ items: [], total: 0, limit: 50, offset: 0 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return state;
}

async function openRefundTab(el: HTMLElement): Promise<void> {
  await clickTab(el, '退款');
}

function refundNoticeText(el: HTMLElement): string {
  return el.querySelector('[data-testid="admin-refund-notice"]')?.textContent ?? '';
}

describe('🔴 退款：列表把投影里的每个字段都画出来', () => {
  it('9 个投影键逐键可见，且没有 undefined 漏进界面', async () => {
    stubRefundServer();
    const el = await renderPanel();
    await openRefundTab(el);

    const row = el.querySelector('[data-testid="admin-refunds"] tbody tr')!.textContent ?? '';
    // 存在性判据（W5 那条教训：**断言只会验界面写了什么，不会验界面少了什么**）：
    // 少画任何一列 ⇒ 这一条红，而"整块渲染了"是看不出来的。
    for (const value of [
      '#1207',
      '3304',
      '7719',
      'HYRFDEMO0001',
      '40.12',
      // 金额已统一为人民币千分位（`formatters.ts::formatMinorAmount` → `¥40.12`），
      // 币种 CNY 以 ¥ 符号体现，不再印 "CNY" 字面量；provider 'wechat' → '微信支付'，
      // status 'requested' → '待审核'（`formatters.ts::refundStatusInfo`）。逐字段仍可见。
      '¥40.12',
      '30',
      '微信支付',
      '待审核',
    ]) {
      expect(row).toContain(value);
    }
    expect(row).not.toContain('undefined');
  });

  it('一条申请都没有时说的是"还没有过任何一条"，不是"出错了"', async () => {
    stubRefundServer([]);
    const el = await renderPanel();
    await openRefundTab(el);

    expect(el.textContent).toContain('还没有过任何一条退款申请');
    expect(el.querySelector('[data-testid="admin-error"]')).toBeNull();
  });
});

describe('🔴 退款：批准要两步，驳回一步', () => {
  it('点「批准」只出确认，**不发请求**；确认之后才发给通道', async () => {
    const state = stubRefundServer();
    const el = await renderPanel();
    await openRefundTab(el);
    await typeInto(el, 'admin-refund-note-1207', '用户坚持，客服同意');

    await pressTestId(el, 'admin-refund-approve-1207');
    // 🔴 这一条是钱的那道闸：一次点击就动钱的界面，靠"再确认"挡住手滑。
    expect(state.approveBodies).toHaveLength(0);
    // 确认框在 Radix Dialog 的 Portal 里（document.body），不在渲染容器内。
    expect(document.querySelector('[data-testid="admin-refund-approve-confirm"]')).not.toBeNull();

    await pressTestId(el, 'admin-refund-approve-confirm-submit');
    expect(state.approveBodies).toEqual([{ note: '用户坚持，客服同意' }]);
    // 动作之后**再读一次**（进页面 1 次 + 动作后 1 次）。
    expect(state.listFetches).toBe(2);
    // 界面说的是重新读回来的那一行：processing（中文化后由 refundStatusInfo 输出「处理中」），
    // 而且**没有**"已退款"。
    const row = el.querySelector('[data-testid="admin-refunds"] tbody tr')!.textContent ?? '';
    expect(row).toContain('处理中');
    expect(refundNoticeText(el)).toContain('已交给支付通道');
    expect(el.textContent).not.toContain('已退款');
    // 已经不在 `requested` 的那一行不再给按钮（⑥）。
    expect(el.querySelector('[data-testid="admin-refund-approve-1207"]')).toBeNull();
  });

  it('「驳回」一步就发，且说的是"钱和权益都不动"', async () => {
    const state = stubRefundServer();
    const el = await renderPanel();
    await openRefundTab(el);
    await typeInto(el, 'admin-refund-note-1207', '不在政策内');

    await pressTestId(el, 'admin-refund-reject-1207');

    expect(state.rejectBodies).toEqual([{ note: '不在政策内' }]);
    expect(refundNoticeText(el)).toContain('已驳回');
    expect(refundNoticeText(el)).toContain('钱和权益都不动');
  });
});

describe('🔴 退款：409 的原因码必须到得了运营眼前（ADR-0053 §5 第 11 条）', () => {
  it('超窗被拒 ⇒ 界面说的是"时间窗"这句话，而不是一句笼统的服务端错误', async () => {
    const state = stubRefundServer([], 409, 'WINDOW_PASSED');
    const el = await renderPanel();
    await openRefundTab(el);
    await typeInto(el, 'admin-refund-order-input', '3304');
    await typeInto(el, 'admin-refund-request-note', '用户来申请');

    await pressTestId(el, 'admin-refund-request');

    expect(state.requestBodies).toEqual([{ orderId: 3304, note: '用户来申请' }]);
    // 🔴 变异点：把 `readServerReason` 拿掉 ⇒ 这里只剩通用措辞，这一条转红。
    expect(refundNoticeText(el)).toContain('超出当前退款政策的时间窗');
    // 折成 5xx 那句"服务端出错了"就是把"你的参数没问题、是那一单的状态不允许"这条事实弄丢了。
    expect(el.textContent).not.toContain('服务端出错了');
    // 被拒的申请**不该**出现在列表里（假服务端也没真的加行）。
    expect(el.querySelector('[data-testid="admin-refunds"] tbody tr')).toBeNull();
  });

  it('服务端给了一个这台界面**不认识**的码 ⇒ 原码打出来，界面不猜', async () => {
    stubRefundServer([], 409, 'SOMETHING_NEW');
    const el = await renderPanel();
    await openRefundTab(el);
    await typeInto(el, 'admin-refund-order-input', '3304');
    await pressTestId(el, 'admin-refund-request');

    expect(refundNoticeText(el)).toContain('SOMETHING_NEW');
  });

  it('409 但体里**没有**原因码 ⇒ 界面承认"没有码"，不编一个原因', async () => {
    stubRefundServer([], 409);
    const el = await renderPanel();
    await openRefundTab(el);
    await typeInto(el, 'admin-refund-order-input', '3304');
    await pressTestId(el, 'admin-refund-request');

    // 说的是"没给码"这一句（而不是某个具体原因，也不是"服务端坏了"）。
    expect(refundNoticeText(el)).toContain('而服务端没有给出原因码');
    expect(refundNoticeText(el)).not.toContain('原因码：');
    expect(el.textContent).not.toContain('服务端出错了');
  });

  it('服务端回了一个这台界面**不认识**的 outcome ⇒ 说"不认识"，不说成功', async () => {
    // 客户端那份 outcome 联合是手抄的（词表住在服务端）。这一条钉的是抄漏之后会静默
    // "读成成功"那一格：界面宁可承认自己看不懂，也不许替运营编一个"钱已经发出去了"。
    fetchMock = vi.fn((url: string, init?: { method?: string }) => {
      const path = url.replace(/^.*\/api\/admin/, '').split('?')[0];
      if (path === '/overview') return Promise.resolve(json(OVERVIEW));
      if (path === '/refunds' && (init?.method ?? 'GET') === 'GET') {
        return Promise.resolve(json({ refunds: [{ ...REFUND_DEMO_ROW }] }));
      }
      return Promise.resolve(
        json({ ok: true, outcome: 'refunded_out_of_band', status: 'success' }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const el = await renderPanel();
    await openRefundTab(el);
    await pressTestId(el, 'admin-refund-approve-1207');
    await pressTestId(el, 'admin-refund-approve-confirm-submit');

    expect(refundNoticeText(el)).toContain('不认识的结果码');
    expect(refundNoticeText(el)).toContain('refunded_out_of_band');
    expect(refundNoticeText(el)).not.toContain('已交给支付通道');
  });

  it('勾了"例外"才会带上 operatorApproved（不勾就是不带这个键，由服务端按默认处理）', async () => {
    const state = stubRefundServer();
    const el = await renderPanel();
    await openRefundTab(el);
    await typeInto(el, 'admin-refund-order-input', '3304');
    await typeInto(el, 'admin-refund-request-note', '超窗但客服同意');
    await pressTestId(el, 'admin-refund-exception');

    await pressTestId(el, 'admin-refund-request');

    expect(state.requestBodies).toEqual([
      { orderId: 3304, note: '超窗但客服同意', operatorApproved: true },
    ]);
  });
});

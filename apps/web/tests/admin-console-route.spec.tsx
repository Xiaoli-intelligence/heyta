/**
 * `/admin` 那个独立后台页的判据。
 * =================================
 *
 * 这里钉的三件事，各自挡的是不同的错法：
 *
 *   1. **地址判定是一整段相等，不是 `endsWith`** —— 后者会让自托管用户自己的
 *      某个 `…/admin` 路径把 heyta 切进后台壳；
 *   2. **管理员在这一页上看到的是同一份内容区**（不是第二个实现）——
 *      壳与内容分家之后两边会各自漂移，而 typecheck 抓不到；
 *   3. 🔴 **非管理员看到的是一句原因，不是一片空白** —— 这一页是有人**主动敲地址**
 *      进来的，空白会被读成"页面坏了"。设置页里那个壳对非管理员是 `return null`，
 *      那里合理（普通用户不该多看见一格），把那条规则照搬到这一页就是错。
 *
 * ⚠️ 与 `admin-panel.spec.tsx` 同一告诫：这些**不是安全判据**。
 * 授权在服务端 `requireAdmin`（ADR-0038 §4.3），证据在 `server/tests/admin-routes.spec.ts`。
 *
 * 全程真实链路：真实 store + 真实 `@heyta/app-host` 客户端 + 被 stub 的 `fetch`。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@heyta/i18n';

import { AdminConsolePage } from '../src/features/admin/AdminConsolePage.js';
import { isAdminConsolePath } from '../src/features/admin/route.js';
import { __resetAdminForTests, canSignInFrom, useAdminStore } from '../src/features/admin/store.js';
import { privacyConsentActions } from '../src/features/privacy/consent-gate.js';
import { useSyncStore } from '../src/features/sync/store.js';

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
  invites: { codes: 4, codesDisabled: 0, referrals: 2, referralsActivated: 1, referralsRewarded: 1 },
};

/**
 * 渲染这一页，并返回**它自己那一份**请求台账。
 *
 * 🔴 台账必须由这一枚函数造、由它返回。第一版是测试自己 `stubFetch(200, [])`
 * 再另拿一个 `seen` —— 两个数组不是同一个，于是"没登录 ⇒ 一个请求都不发"
 * 那条断言**恒真**（它数的是一个从没被写过的空数组），删掉短路逻辑它也照样绿。
 * 一条抓不住违规的判据比没有判据更糟：它会让下一个人以为这里有人守着。
 */
async function renderPage(
  overviewStatus = 200,
): Promise<{ el: HTMLDivElement; seen: string[]; root: Root }> {
  const seen: string[] = [];
  const fetchMock = vi.fn((url: string) => {
    seen.push(url);
    const isOverview = url.includes('/overview');
    const status = isOverview ? overviewStatus : 200;
    const body = isOverview
      ? OVERVIEW
      : url.includes('/skus')
        ? { skus: [] }
        : url.includes('/users')
          ? {
              items: [
                {
                  id: 1,
                  email: 'a@b.test',
                  createdAt: 1,
                  lockedUntil: null,
                  failedLoginAttempts: 0,
                },
              ],
              total: 1,
              limit: 50,
              offset: 0,
            }
          : { items: [], total: 0, limit: 50, offset: 0 };
    return Promise.resolve({
      status,
      ok: status >= 200 && status < 300,
      json: () => Promise.resolve(body),
    } as unknown as Response);
  });
  vi.stubGlobal('fetch', fetchMock);

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <I18nProvider locale="zh-CN">
        <AdminConsolePage />
      </I18nProvider>,
    );
    // 排空挂载那一次 probe 的 promise 链（`getToken` 是 async ⇒ 至少两个微任务）。
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { el: container, seen, root };
}

/** 每次渲染都要被卸载掉：残留的 root 会把下一发的请求记到上一个用例的台账里。 */
const teardown: { el: HTMLDivElement; seen: string[]; root: Root }[] = [];

async function render(
  overviewStatus = 200,
): Promise<{ el: HTMLDivElement; seen: string[]; root: Root }> {
  const rendered = await renderPage(overviewStatus);
  teardown.push(rendered);
  return rendered;
}

describe('地址判定：一整段相等', () => {
  it.each(['/admin', '/admin/', '/admin//', '/app/admin', '/app/admin/'])('%s ⇒ 后台', (path) => {
    expect(isAdminConsolePath(path)).toBe(true);
  });

  /**
   * 🔴 这一组是这条判据的全部价值所在。
   * 把实现改成 `pathname.endsWith('/admin')`，上面那一组照样全绿，只有这里会红。
   */
  it.each(['/', '/app/', '/app', '/administration', '/team/admin', '/help/admin/topic', '/en/admin'])(
    '%s ⇒ 不是后台',
    (path) => {
      expect(isAdminConsolePath(path)).toBe(false);
    },
  );
});

describe('管理员在 /admin 上', () => {
  beforeEach(() => {
    __resetAdminForTests();
    // 走生产代码那一次同意，不往 localStorage 手写自造串。
    privacyConsentActions.accept();
    useSyncStore.setState({ baseUrl: 'https://example.test', token: 'tok' });
  });

  afterEach(() => {
    for (const item of teardown.splice(0)) {
      act(() => {
        item.root.unmount();
      });
      item.el.remove();
    }
    vi.unstubAllGlobals();
    __resetAdminForTests();
    // 同意状态是本进程的一份全局闸门，不撤回会漏给下一个文件。
    privacyConsentActions.revoke();
  });

  it('渲染壳：三级架构侧栏（10 项二级菜单，菜单名称与可访问名称一致）与同一份内容区', async () => {
    const { el, seen } = await render(200);

    expect(el.querySelector('[data-testid="admin-console"]')).not.toBeNull();
    // 🔴 侧栏的**具体清单**（五组 10 菜单，同域子面收进右侧页内 Tab，对齐创业OS AdminLayout + AdminSectionTabs）。
    const navLabels = [...el.querySelectorAll('.ht-settings__console-navItem')].map(
      (node) => node.textContent?.trim() ?? '',
    );
    expect(navLabels).toEqual([
      '数据概览与导出',
      '用户管理与账号解锁',
      '用户反馈与内容审核',
      '订阅管理与套餐设置',
      '订单、退款与营收',
      '优惠码与营销活动',
      '公告与站内通知',
      '同步质量与异常监控',
      'AI 模型与网关',
      '节假日与调休设置',
    ]);
    const controls = el.querySelectorAll('.ht-settings__console-navItem');
    controls.forEach((node, index) => {
      expect(node.getAttribute('aria-label')).toBe(navLabels[index]);
    });
    // 控制台默认展示页内三级 Tab（概览 / 数据分析 / 同步记录 / 导出中心）
    const subTabLabels = [...el.querySelectorAll('.hta-subtab')].map(
      (node) => node.textContent?.trim() ?? '',
    );
    expect(subTabLabels).toEqual(['概览', '数据分析', '同步记录', '导出中心']);
    // 内容区是 `AdminPanel` 本身（`chrome="console"`），不是第二份实现。
    expect(el.querySelector('[data-testid="admin-panel"]')).not.toBeNull();
    // 概览那一格按 `activeTab` 的初值画出来 —— 那个数字只可能来自服务端的响应体。
    expect(el.textContent).toContain('42');
    expect(seen.filter((url) => url.includes('/overview'))).toHaveLength(1);
  });

  it('设置页那排横向 tab 在这一页上不画（标题与导航由壳给）', async () => {
    const { el } = await render(200);
    expect(el.querySelector('.ht-settings__admin-tabs')).toBeNull();
  });

  it('点侧栏「用户」⇒ 切的是共享状态，并按需拉那一格', async () => {
    const { el, seen } = await render(200);

    const usersButton = Array.from(
      el.querySelectorAll<HTMLButtonElement>('.ht-settings__console-navItem'),
    ).find((node) => node.textContent?.includes('用户'));
    expect(usersButton).toBeDefined();

    await act(async () => {
      usersButton!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // 分区状态在 store（两个壳共用），不在组件的 useState 里。
    expect(useAdminStore.getState().activeTab).toBe('users');
    expect(usersButton!.getAttribute('aria-current')).toBe('page');
    // 这一发请求只可能由"切到用户那一格"引起。
    expect(seen.some((url) => url.includes('/api/admin/users'))).toBe(true);
  });

  it('「返回应用」指向构建期 base，不是写死的 /app/', async () => {
    const { el } = await render(200);
    const link = el.querySelector<HTMLAnchorElement>('.ht-settings__console-navfootLink[href]');
    expect(link?.getAttribute('href')).toBe(import.meta.env.BASE_URL);
  });

  it('切到菜单内三级 Tab（如同步记录 / 套餐 / 同步质量与异常监控）会自动拉取对应后端接口', async () => {
    const { el, seen } = await render(200);
    const auditTab = [...el.querySelectorAll<HTMLButtonElement>('.hta-subtab')].find((b) =>
      b.textContent?.includes('同步记录'),
    );
    expect(auditTab).toBeDefined();
    await act(async () => {
      auditTab!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(seen.some((url) => url.includes('/api/admin/audit-logs'))).toBe(true);

    const subsNav = [...el.querySelectorAll<HTMLButtonElement>('.ht-settings__console-navItem')].find(
      (b) => b.textContent?.includes('订阅管理与套餐设置'),
    );
    expect(subsNav).toBeDefined();
    await act(async () => {
      subsNav!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const plansTab = [...el.querySelectorAll<HTMLButtonElement>('.hta-subtab')].find((b) =>
      b.textContent?.includes('套餐'),
    );
    expect(plansTab).toBeDefined();
    await act(async () => {
      plansTab!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(seen.some((url) => url.includes('/api/admin/skus'))).toBe(true);

    const anomaliesNav = [
      ...el.querySelectorAll<HTMLButtonElement>('.ht-settings__console-navItem'),
    ].find((b) => b.textContent?.includes('同步质量与异常监控'));
    expect(anomaliesNav).toBeDefined();
    await act(async () => {
      anomaliesNav!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(seen.some((url) => url.includes('/api/admin/anomalies'))).toBe(true);
  });
});

describe('🔴 非管理员 / 未登录在 /admin 上', () => {
  beforeEach(() => {
    __resetAdminForTests();
    // 走生产代码那一次同意，不往 localStorage 手写自造串。
    privacyConsentActions.accept();
    useSyncStore.setState({ baseUrl: 'https://example.test', token: 'tok' });
  });

  afterEach(() => {
    for (const item of teardown.splice(0)) {
      act(() => {
        item.root.unmount();
      });
      item.el.remove();
    }
    vi.unstubAllGlobals();
    __resetAdminForTests();
    // 同意状态是本进程的一份全局闸门，不撤回会漏给下一个文件。
    privacyConsentActions.revoke();
  });

  it('403 ⇒ 说明原因，且不渲染内容区', async () => {
    const { el } = await render(403);

    expect(el.querySelector('[data-testid="admin-console-status"]')).not.toBeNull();
    expect(el.textContent).toContain('当前账号没有管理后台权限');
    // 内容区那块**不许**出现（设置页里它是 null，这一页由状态块接管）。
    expect(el.querySelector('[data-testid="admin-panel"]')).toBeNull();
    // 🔴 分区导航**不画**（ADR-0078 D4）：非管理员看不到后台有哪 11 个分区。
    expect(el.querySelectorAll('.ht-settings__console-navItem').length).toBe(0);
    // 403 也不给「登录」：那个人已经登录了，问题在权限（`canSignInFrom`）。
    expect(el.querySelector('[data-testid="admin-console-signin"]')).toBeNull();
    // 🔴 也不许自动把登录面摆上来 —— 已经登录的人面前再要一次票，是一句谎。
    expect(el.querySelector('.ht-sheet__auth'), '403 那一格不该自动出现登录面').toBeNull();
  });

  it('没有令牌 ⇒ 一个后台请求都不发，并说明"尚未登录"', async () => {
    useSyncStore.setState({ token: undefined });
    const { el, seen } = await render(200);

    // 短路那条规则本身住在 `admin-client`，它的单点判据在
    // `packages/app-host/tests/admin-client.spec.ts`；这里只做端到端确认。
    expect(seen.filter((url) => url.includes('/api/admin'))).toHaveLength(0);
    expect(el.textContent).toContain('尚未登录');
  });

  it('🔴 未登录 ⇒ 不画分区导航，且**登录界面默认就在场**（ADR-0078 D4 + 2026-11-04 同一位负责人收窄）', async () => {
    useSyncStore.setState({ token: undefined });
    const { el, seen } = await render(200);

    // 分区名是后台的结构信息，非管理员看不到。
    expect(el.querySelectorAll('.ht-settings__console-navItem').length).toBe(0);

    // 🔴 这一条是那次收窄的本体：不许"先看见后台、再自己找那枚按钮"。
    expect(el.querySelector('.ht-sheet__auth'), '未登录进来第一眼就该是登录界面').not.toBeNull();
    // 这一面写清它**替谁**要凭据（负责人 2026-11-04：加上"管理后台"几个字）。
    expect(el.querySelector<HTMLElement>('.ht-sheet__auth')!.textContent).toContain('管理后台');
    // 🔴 而它还是同一份登录面，不是一块假牌子：口令登录那句副标题在场。
    // 分叉一份"后台专用登录"的代价，就是这句会先消失。
    expect(el.querySelector<HTMLElement>('.ht-sheet__auth')!.textContent).toContain('使用你的邮箱和登录密码继续');
    // 出路按钮此时**不画** —— 它只在他主动关掉登录面之后才回来（下一条）。
    expect(el.querySelector('[data-testid="admin-console-signin"]')).toBeNull();
    // 登录面在场本身不该发任何后台请求。
    expect(seen.filter((url) => url.includes('/api/admin'))).toHaveLength(0);
  });

  it('🔴 主动关掉登录面 ⇒ 退回「一句原因 + 一条出路」，而且那条出路还点得开', async () => {
    useSyncStore.setState({ token: undefined });
    const { el } = await render(200);

    await act(async () => {
      // 按 Esc 关，不锚某一支的关闭钮：官方地址那一支是 `central-auth-close`，
      // 自带端点那一支是 RN `AuthForm` 的 `${testID}-close` —— 锚任何一枚都会在另一支里变 null。
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(el.querySelector('.ht-sheet__auth')).toBeNull();
    const button = el.querySelector<HTMLButtonElement>('[data-testid="admin-console-signin"]');
    expect(button, '关掉了不能变成没门').not.toBeNull();

    await act(async () => {
      button!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(el.querySelector('.ht-sheet__auth')).not.toBeNull();
  });

  it('登录入口只在「没有会话 / 会话过期」两格出现', () => {
    // 这张表决定"点登录"会不会把人支去查一个没坏的东西。
    expect(canSignInFrom('web.admin.error.no-token')).toBe(true);
    expect(canSignInFrom('web.admin.error.unauthorized')).toBe(true);
    expect(canSignInFrom('web.admin.error.forbidden')).toBe(false);
    expect(canSignInFrom(null)).toBe(false);
  });

  it('🔴 会话中途拿到令牌 ⇒ 再探一次就进内容区（登录成功后自动重判的那条路）', async () => {
    // 起点就是"未登录"：`probe()` 在 no-token 上短路，一个请求都不发。
    useSyncStore.setState({ token: undefined });
    const { el, seen } = await render(200);
    expect(el.querySelectorAll('.ht-settings__console-navItem').length).toBe(0);

    // 登录成功之后壳做的事：带上新令牌再探一次（`clientOptions()` 每次调用现读令牌）。
    await act(async () => {
      useSyncStore.setState({ token: 'fresh-session-token' });
      await useAdminStore.getState().probe();
    });

    expect(seen.some((url) => url.includes('/overview'))).toBe(true);
    expect(useAdminStore.getState().access).toBe('admin');
    // 判定成管理员之后，分区导航才画出来。
    expect(el.querySelectorAll('.ht-settings__console-navItem').length).toBeGreaterThan(0);
  });

  it('🔴 未登录**且**地址也还没填（线上未登录那一屏的真实形状）⇒ 仍然只许说"尚未登录"', async () => {
    // 2026-10-25 线上取证抓到的：官方构建里 `baseUrl` 是账号态填进来的，
    // 所以没登录时它**必然**也是空 —— 而那一屏当时给的是
    // "没有配置服务器地址，管理后台不可用"，把一个人支去查一个没坏的配置。
    // 上面那条判据（地址在、令牌没）盖不住这一格：两格都为空时，
    // 谁先判就是谁说了算，而先判的必须是令牌。
    useSyncStore.setState({ baseUrl: '', token: undefined });
    const { el, seen } = await render(200);

    expect(seen.filter((url) => url.includes('/api/admin'))).toHaveLength(0);
    expect(el.textContent).toContain('尚未登录');
    expect(el.textContent).not.toContain('服务器地址');
  });
});

/**
 * 🔴 首启还没同意联网 —— 这一组是真浏览器那一趟抓出来的缺口，现在钉在快的那侧。
 *
 * `/admin` 是在 `App()` 的所有 hook **之后**才整棵换掉的：那个"该问就打开同意面板"
 * 的 effect 照样跑，而 `installConsentGatedFetch()` 挡的是整个 `window.fetch`。
 * 内容区一挂载就探测 ⇒ 探测被闸门挡下 ⇒ 界面停在「连不上服务器，请检查网络后重试」，
 * 而答完同意之后没有人再探一次。那句话是谎，真话是"你还没同意"。
 *
 * 修法不是"多探一次"，是**闸门放行之前不挂载会发请求的东西**
 * （`AdminConsolePage` 的 `useNetworkAllowed`）。
 */
describe('🔴 还没同意联网的 /admin', () => {
  beforeEach(() => {
    __resetAdminForTests();
    // 刻意**不** accept：这一组判的就是"没同意"那一个状态。
    privacyConsentActions.revoke();
    useSyncStore.setState({ baseUrl: 'https://example.test', token: 'tok' });
  });

  afterEach(() => {
    for (const item of teardown.splice(0)) {
      act(() => {
        item.root.unmount();
      });
      item.el.remove();
    }
    vi.unstubAllGlobals();
    __resetAdminForTests();
  });

  it('一个后台请求都不发', async () => {
    const { seen } = await render(200);
    expect(seen.filter((url) => url.includes('/api/admin'))).toHaveLength(0);
  });

  it('说的是"正在加载"，而不是"连不上服务器"', async () => {
    const { el } = await render(200);
    expect(el.textContent).toContain('正在加载');
    expect(el.textContent).not.toContain('连不上服务器');
    // 内容区没挂载 ⇒ 也没有管理员才看得见的那些数字。
    expect(el.querySelector('[data-testid="admin-panel"]')).toBeNull();
  });

  it('同意之后内容区才挂载，并在这一次才探测', async () => {
    const { el, seen } = await render(200);

    await act(async () => {
      privacyConsentActions.accept();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(el.querySelector('[data-testid="admin-panel"]')).not.toBeNull();
    expect(seen.filter((url) => url.includes('/overview'))).toHaveLength(1);
    expect(el.textContent).toContain('42');
  });
});

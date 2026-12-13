import { expect, test, type Page } from '@playwright/test';

import {
  decidePrivacyConsent,
  openApp,
  pinChineseUi,
  stubLegalRecheck,
  stubPublicFacts,
  waitForBootSplashGone,
} from './helpers';
import { STUB_ORIGIN, STUB_PORT } from '../ports';

/**
 * `/admin` 这个地址在真浏览器里长什么样（§6.2 规定一：判据是**图**）。
 * ================================================================
 *
 * jsdom 那一份（`apps/web/tests/admin-console-route.spec.tsx`）钉的是判定与状态；
 * 这一份钉的是**只有真浏览器才有的那两件事**：
 *
 *   1. 敲 `/admin` 这个**地址**（不是点界面）真的能把树切到后台壳 ——
 *      这一条住在 `main.tsx` / `App.tsx` 的挂载处，jsdom 那套根本不经过入口；
 *   2. 切过去之后**应用本体没画出来**：任务输入框不在 DOM 里。
 *      壳与本体同时画是这一族里最容易漏的错法（症状是"后台下面还挂着一屏任务"，
 *      而所有单测都绿）。
 *
 * ## 🔴 与 `admin-console.spec.ts` 同一纪律：假的只有服务端的响应体
 *
 * 被测对象是真的：真 Chromium、真 `fetch`、真 store、真路由。
 * 只有"`/api/admin/*` 回什么"是造的 —— 那一套要 PostgreSQL。
 *
 * ## 证据落点
 *
 * 图落在受版本控制的 `apps/web/evidence/admin-console/`。
 * `e2e/test-results/` 每趟被清，只活在那里的"截图为证"下一趟就没人能再打开看。
 */

const SERVER = STUB_ORIGIN;
const ADMIN = `${SERVER}/api/admin`;
const EVIDENCE = '../apps/web/evidence/admin-console';
/** 与 `admin-console.spec.ts` 同一个上游：塞了凭据应用就会真连实时通道。 */
const REALTIME_WS_GLOB = `ws://127.0.0.1:${String(STUB_PORT)}/api/sync/ws*`;

const OVERVIEW = {
  users: { total: 8, verified: 6, admins: 1, locked: 2 },
  subscriptions: {
    total: 3,
    active: 2,
    entitledStatuses: ['active'],
    byStatus: [{ status: 'active', count: 2 }],
  },
  orders: {
    total: 5,
    byStatus: [{ status: 'paid', count: 5 }],
    paidByCurrency: [{ currency: 'CNY', paidOrders: 5, revenueMinor: 3_900 }],
  },
  coupons: { total: 2, enabled: 1, settledRedemptions: 7 },
  invites: { codes: 3, codesDisabled: 1, referrals: 2, referralsActivated: 2, referralsRewarded: 1 },
};

/**
 * 三天的营收窗口。
 *
 * 🔴 `totalNetMinor` 与 `paid − refunded` **故意不等**（300 ≠ 900 − 500）：
 * 界面只要是自己减出来的，这一格就会显示 4.00，而那条判据就抓不到。
 * （第一版这里写的是 400 —— 恰好等于两者之差，于是这条断言**没有牙**：
 * 换成界面自己减的实现，图照样绿。）
 *
 * ⚠️ 日期用"今天往前推"的真实日界，不用 epoch 0 —— 那张截图是要给人看的，
 * 一排 `1970-01-02` 证明不了逐日列表真的会写日期。
 */
const DAY_MS = 86_400_000;
const todayUtc = Math.floor(Date.now() / DAY_MS) * DAY_MS;
const REVENUE = {
  window: { days: 3, offsetMinutes: -120, fromMs: todayUtc - 2 * DAY_MS, toMs: todayUtc + DAY_MS },
  series: [
    {
      currency: 'CNY',
      totalPaidMinor: 900,
      totalRefundedMinor: 500,
      totalNetMinor: 300,
      totalPaidOrders: 4,
      totalRefundedOrders: 2,
      points: [
        { dayMs: todayUtc - 2 * DAY_MS, paidMinor: 0, refundedMinor: 0, paidOrders: 0, refundedOrders: 0 },
        {
          dayMs: todayUtc - DAY_MS,
          paidMinor: 900,
          refundedMinor: 500,
          paidOrders: 4,
          refundedOrders: 2,
        },
        { dayMs: todayUtc, paidMinor: 0, refundedMinor: 0, paidOrders: 0, refundedOrders: 0 },
      ],
    },
  ],
};

/**
 * 后台的公告列表。
 *
 * 🔴 三条的 `state` 与它们的时间戳**故意互相矛盾**：jsdom 那一份已经钉过
 * "界面念的是服务端那个字段"，这一份钉的是**真浏览器里那一格的形状**——
 * 徽标、时刻区间、以及"下架"要点两次才发请求。
 */
const ANNOUNCEMENTS = {
  now: Date.now(),
  announcements: [
    {
      id: 3,
      title: '今晚维护',
      body: '同步暂停约 20 分钟。',
      level: 'warning',
      publishedAt: Date.now() + DAY_MS,
      expiresAt: Date.now() - DAY_MS,
      createdBy: 1,
      createdAt: Date.now() - 2 * DAY_MS,
      updatedAt: Date.now() - 2 * DAY_MS,
      state: 'active',
    },
    {
      id: 2,
      title: '新账号要邀请码',
      body: '注册入口暂时关闭，需要邀请码。',
      level: 'info',
      publishedAt: Date.now() - DAY_MS,
      expiresAt: null,
      createdBy: null,
      createdAt: Date.now() - DAY_MS,
      updatedAt: Date.now() - DAY_MS,
      state: 'active',
    },
  ],
};

/**
 * 后台的档位投影。
 *
 * 🔴 两处形状是这条判据的载体：
 *  · `grantDaysMax: 1234` 是一个人在界面上**写不出来**的数 —— 提示那一格如果
 *    不是读这个数（而是自己抄了一份 3650），下面那条判据就会红。
 *  · `hosted-ai-monthly` 是 `sellable: false`，而它**必须仍然出现在下拉里**：
 *    "现在发不了"与"这一档不存在"是两件事（ADR-0076 §1.3.4）。
 */
const GRANT_SKUS = {
  skus: [
    { priceId: 'hosted-monthly', grants: ['hosting'], sellable: true },
    { priceId: 'hosted-ai-monthly', grants: ['hosting', 'ai', 'automation'], sellable: false },
  ],
  grantDaysMax: 1234,
};

const GRANT_LOG = {
  items: [
    {
      id: 3,
      userId: 5,
      actorUserId: 1,
      action: 'grant',
      sku: 'hosted-monthly',
      days: 30,
      grants: ['hosting'],
      beforePeriodEnd: null,
      afterPeriodEnd: Date.now() + DAY_MS * 30,
      reason: '内测授权',
      createdAt: Date.now() - DAY_MS,
    },
    {
      id: 2,
      userId: 7,
      actorUserId: 1,
      action: 'revoke',
      sku: null,
      days: null,
      grants: [],
      beforePeriodEnd: Date.now() + DAY_MS * 3,
      afterPeriodEnd: Date.now(),
      reason: '内测结束',
      createdAt: Date.now() - 2 * DAY_MS,
    },
  ],
  total: 2,
  limit: 50,
  offset: 0,
};

/**
 * 装一个只认后台那几个端点的假服务端。**不动地址** —— 需要把后台页当
 * "第二张标签页"来开的用例复用它（主应用开在另一张时，这一页也要能进内容区）。
 *
 * @param overviewStatus 200 = 这个账号是管理员；403 = 不是。
 */
async function installConsoleFixtures(page: Page, overviewStatus: number): Promise<void> {
  await page.addInitScript((server: string) => {
    localStorage.setItem(
      'heyta.sync.credentials',
      JSON.stringify({ baseUrl: server, token: 'e2e-route-token', email: 'boss@example.test' }),
    );
  }, SERVER);

  await pinChineseUi(page);
  // 开机就会发的两条与本主题无关的读请求，不补位会把真正的失败淹掉
  // （理由逐字沿用 `admin-console.spec.ts` 那两条）。
  await stubLegalRecheck(page, SERVER);
  await stubPublicFacts(page, SERVER);

  await page.routeWebSocket(REALTIME_WS_GLOB, () => {
    // 保持打开即可，本支不验实时同步。
  });
  await page.route(`${SERVER}/api/sync/status**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ latestSeq: 0 }),
    });
  });

  await page.route(`${ADMIN}**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice('/api/admin'.length);
    if (path === '/overview') {
      await route.fulfill({
        status: overviewStatus,
        contentType: 'application/json',
        body: JSON.stringify(overviewStatus === 200 ? OVERVIEW : { error: 'forbidden' }),
      });
      return;
    }
    if (path === '/revenue') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(REVENUE),
      });
      return;
    }
    if (path === '/skus') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(GRANT_SKUS),
      });
      return;
    }
    if (path === '/subscriptions/grants') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(GRANT_LOG),
      });
      return;
    }
    if (
      path === '/subscriptions/grant' ||
      path === '/subscriptions/upgrade' ||
      path === '/subscriptions/revoke'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, subscription: {}, audit: {} }),
      });
      return;
    }
    if (path === '/announcements' && route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ANNOUNCEMENTS),
      });
      return;
    }
    if (/^\/announcements\/\d+$/.test(path) && route.request().method() === 'DELETE') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, withdrawn: true }),
      });
      return;
    }
    if (path === '/users') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: 1,
              email: 'ada@example.test',
              createdAt: 1_759_000_000_000,
              verified: true,
              admin: false,
              lockedUntil: null,
              failedLoginAttempts: 0,
              storageQuotaBytes: 104_857_600,
              storageUsedBytes: 12_345,
            },
          ],
          total: 1,
          limit: 50,
          offset: 0,
        }),
      });
      return;
    }
    await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  });

  await page.goto('/admin');
  await decidePrivacyConsent(page, 'accepted');
  await waitForBootSplashGone(page);
}

/** 装上假服务端，并把浏览器停在 `/admin`（单标签页那一族全走这一格）。 */
async function openConsole(page: Page, overviewStatus: number): Promise<void> {
  await installConsoleFixtures(page, overviewStatus);
  await page.goto('/admin');
  await decidePrivacyConsent(page, 'accepted');
  await waitForBootSplashGone(page);
}

test.describe('/admin 这个地址（真浏览器）', () => {
  test('后台壳画出来了，而应用本体没有', async ({ page }) => {
    await openConsole(page, 200);

    const console_ = page.getByTestId('admin-console');
    await expect(console_).toBeVisible();

    // 侧栏的每一格按**名字**点齐（`features/admin/nav.ts` 那份共享清单的界面后果）。
    // 这里刻意不写 `toHaveCount(N)`：清单加一格就把这条判据弄红，而红的是"没同步计数"
    // 这种谁也不会去读的原因。名字点齐才拦得住真错（改名、漏格、串了语言）。
    for (const label of [
      '运营控制台',
      '用户与风控',
      '反馈与审核',
      '订阅与权益',
      '订单与营收',
      '优惠与活动',
      '公告与触达',
      '异常与监控',
      '模型与网关',
      '调休与补班',
    ]) {
      await expect(console_.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    // 概览的八位数只可能来自 `/api/admin/overview` 的响应体。
    await expect(page.getByTestId('admin-panel')).toContainText('8');
    await expect(page.getByTestId('admin-panel')).toContainText('有效订阅');

    // 🔴 这一条是本支存在的另一半理由：换壳换得**干净**。
    await expect(page.locator('input[placeholder^="添加任务"]')).toHaveCount(0);
    await expect(page.locator('.ht-rail')).toHaveCount(0);

    await page.screenshot({ path: `${EVIDENCE}/admin-route-console-light.png`, fullPage: true });
  });

  test('点侧栏「用户」→ 表格是那一格按需拉回来的', async ({ page }) => {
    const calls: string[] = [];
    page.on('request', (request) => {
      if (request.url().startsWith(ADMIN)) calls.push(new URL(request.url()).pathname);
    });

    await openConsole(page, 200);
    await page.getByRole('button', { name: '用户与风控', exact: true }).click();

    await expect(page.getByTestId('admin-panel')).toContainText('ada@example.test');
    expect(calls).toContain('/api/admin/users');

    await page.screenshot({ path: `${EVIDENCE}/admin-route-users.png`, fullPage: true });
  });

  test('订阅详情 · 键盘进入、延期失败保留输入、重试后回到原列表', async ({ page }, info) => {
    await openConsole(page, 200);
    const row = {
      id: 27, userId: 8, email: 'plan@example.test', provider: 'admin-grant',
      priceId: 'hosted-monthly', status: 'active', grants: ['hosting'],
      currentPeriodEnd: Date.now() + 86400000, createdAt: Date.now(),
    };
    await page.route(`${ADMIN}/subscriptions?*`, (route) => route.fulfill({
      json: { items: [row], total: 1, offset: 0, limit: 50 },
    }));
    const writes: unknown[] = [];
    await page.route(`${ADMIN}/subscriptions/27/extend`, (route) => {
      writes.push(route.request().postDataJSON());
      return writes.length === 1
        ? route.fulfill({ status: 409, json: { error: 'conflict' } })
        : route.fulfill({ json: { ok: true, subscription: row, audit: {} } });
    });
    await page.getByRole('button', { name: '订阅与权益', exact: true }).click();
    await page.getByRole('button', { name: row.email }).press('Enter');
    const detail = page.getByTestId('admin-subscription-detail');
    const days = detail.locator('#admin-sub-detail-days');
    const reason = detail.locator('#admin-sub-detail-reason');
    await days.fill('7');
    await reason.fill('试用延期');
    const extend = detail.getByRole('button', { name: '延期', exact: true });
    await extend.click();
    await expect(page.getByTestId('admin-subscription-detail-notice')).toBeVisible();
    await page.screenshot({ path: info.outputPath('retry.png') });
    await expect(page.getByTestId('admin-subscription-detail-notice')).toBeInViewport();
    await expect(days).toHaveValue('7');
    await expect(reason).toHaveValue('试用延期');
    await extend.click();
    await expect(page.getByTestId('admin-subscriptions-notice')).toBeVisible();
    await expect(detail).toHaveCount(0);
    expect(writes).toEqual(Array(2).fill({ days: 7, reason: '试用延期' }));
  });

  for (const mobile of [false, true]) {
    test(`从用户行赠送订阅 · ${mobile ? '窄屏暗色' : '桌面'}`, async ({ page }, testInfo) => {
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      if (mobile) await page.addInitScript(() => localStorage.setItem('heyta.theme', 'dark'));
      await openConsole(page, 200);
      await page.getByRole('button', { name: '用户与风控', exact: true }).click();
      const gift = page.getByTestId('admin-users').getByRole('button', { name: '赠送订阅' });
      await gift.waitFor();
      await page.screenshot({ path: testInfo.outputPath('users.png') });
      await gift.click();
      const sheet = page.getByTestId('admin-subscription-gift');
      await sheet.waitFor();
      await page.screenshot({ path: testInfo.outputPath('gift.png') });
      await expect(sheet).toContainText('ada@example.test');
      await expect(page.getByTestId('admin-user-detail')).toHaveCount(0);
      const submit = sheet.getByRole('button', { name: '赠送订阅' });
      await expect(submit).toBeDisabled();
      await sheet.locator('#admin-grant-sku').click();
      await page.getByRole('option').first().click();
      await sheet.locator('#admin-grant-reason').fill('试用');
      await page.screenshot({ path: testInfo.outputPath('ready.png') });
      await expect(submit).toBeInViewport();
      const request = page.waitForRequest(`${ADMIN}/subscriptions/grant`);
      await submit.click();
      expect((await request).postDataJSON()).toEqual({ userId: 1, sku: 'hosted-monthly', days: 30, reason: '试用' });
      await expect(page.getByTestId('admin-users-notice')).toBeVisible();
    });
  }

  test('🔴 403 ⇒ 这一页给的是原因，不是一片空白', async ({ page }) => {
    await openConsole(page, 403);

    const console_ = page.getByTestId('admin-console');
    await expect(console_).toBeVisible();
    await expect(page.getByTestId('admin-console-reason')).toContainText('当前账号没有管理后台权限');
    // 内容区一块都不许出现。
    await expect(page.getByTestId('admin-panel')).toHaveCount(0);
    // 分区导航也不画（ADR-0078 D4），也不给登录入口（问题在权限，不是会话）。
    await expect(page.locator('.ht-settings__console-navItem')).toHaveCount(0);
    await expect(page.getByTestId('admin-console-signin')).toHaveCount(0);
    // 数字也不许出现（"没有权限"的那一屏上不该有从别处漏出来的读数）。
    await expect(console_.getByText('8', { exact: true })).toHaveCount(0);

    await page.screenshot({ path: `${EVIDENCE}/admin-route-denied.png`, fullPage: true });
  });

  test('营收那一格：三个合计读数是服务端给的那三个', async ({ page }) => {
    await openConsole(page, 200);
    await page.getByRole('button', { name: '订单与营收', exact: true }).click();

    const group = page.getByTestId('admin-revenue-CNY');
    await expect(group).toBeVisible();
    await expect(group).toContainText('3.00 CNY'); // 净：只有服务端知道这个数
    await expect(group).toContainText('9.00 CNY'); // 进账
    await expect(group).toContainText('5.00 CNY'); // 退款
    // 🔴 反向那一半才是这条判据的牙：界面自己减就会得到 4.00。
    await expect(group).not.toContainText('4.00 CNY');
    // 柱子：三天各一根（零的那两天也要有格子，只是高度为 0）。
    await expect(group.locator('rect.ht-settings__admin-revenueBarPaid')).toHaveCount(3);

    await page.screenshot({ path: `${EVIDENCE}/admin-route-revenue-light.png`, fullPage: true });
  });

  test('🔴 运营公告那一格：徽标念的是服务端的 `state`，下架要按两次', async ({ page }) => {
    const deletes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'DELETE' && request.url().startsWith(ADMIN)) {
        deletes.push(new URL(request.url()).pathname);
      }
    });

    await openConsole(page, 200);
    await page.getByRole('button', { name: '公告与触达', exact: true }).click();

    const panel = page.getByTestId('admin-announcements');
    await expect(panel).toBeVisible();

    // 明文警告常驻 —— 这一格是往**所有用户**的界面里写明文，约束不许只在有数据时才说。
    await expect(page.getByTestId('admin-announcements-plaintext')).toContainText('明文');

    const rows = panel.locator('.ht-settings__admin-row');
    await expect(rows).toHaveCount(2);
    // 🔴 第一条的 `publishedAt` 在**未来**、`expiresAt` 在**过去**，服务端说 active。
    // 界面自己比时钟的话，无论往哪边比都会念成「还没生效」或「已过期」。
    await expect(rows.first().locator('.ht-settings__admin-badge')).toHaveText('挂着');
    // 第二条 `expiresAt = null` ⇒ 念的是服务端那个 null，不是一个 1970 的时刻。
    await expect(rows.nth(1)).toContainText('不过期');

    // 下架第一步：只出确认，一个请求都不发。
    await rows.first().getByRole('button', { name: '下架', exact: true }).click();
    await expect(page.getByRole('button', { name: '确认下架这一条？', exact: true })).toBeVisible();
    expect(deletes).toHaveLength(0);

    await page.screenshot({ path: `${EVIDENCE}/admin-route-announcements-light.png`, fullPage: true });

    // 第二步才真的发。
    await page.getByRole('button', { name: '确认下架这一条？', exact: true }).click();
    await expect.poll(() => deletes).toEqual(['/api/admin/announcements/3']);
  });

  test('🔴 发放那一格：不可交付的档留在列表里、上界念服务端的数、收回要按两次', async ({ page }) => {
    const posts: { url: string; body: string | null }[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().startsWith(ADMIN)) {
        posts.push({ url: new URL(request.url()).pathname, body: request.postData() });
      }
    });

    await openConsole(page, 200);
    await page.getByRole('button', { name: '订阅与权益', exact: true }).click();
    await page.getByRole('tab', { name: '赠送与升级', exact: true }).click();

    const panel = page.getByTestId('admin-grants');
    await panel.waitFor();

    // 🔴 交付不了的那一档**不许从下拉里消失**：它今天是"现在发不了"，不是"不存在"，
    // 而后一种说法会让运营去翻价目表找一个并不存在的漏洞。
    await panel.locator('#admin-grant-sku').click();
    const options = page.getByRole('option');
    await expect(options).toHaveCount(2);
    await expect(options.first()).not.toContainText('现在发不了');
    await expect(options.last()).toContainText('现在发不了');
    await page.keyboard.press('Escape');

    const days = panel.locator('#admin-grant-days');
    await days.fill('1235');
    await expect(panel.getByRole('alert')).toContainText('1234');
    await expect(panel.getByRole('alert')).not.toContainText('3650');
    await days.fill('1234');
    await expect(panel.getByRole('alert')).toHaveCount(0);

    const compose = panel.getByRole('tab', { name: '给一个账号发放' });
    const history = panel.getByRole('tab', { name: '发放记录' });
    await compose.press('ArrowRight');
    await expect(history).toBeFocused();
    await expect(compose).toHaveAttribute('aria-selected', 'true');
    await history.press('Enter');
    await expect(panel.getByRole('tabpanel')).toHaveAccessibleName('发放记录');
    const rows = panel.locator('tbody tr');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('内测授权');
    await expect(rows.first()).toContainText('操作者 #1');
    // 收回那一行不带档位：那一档是什么由它自己那条 grant 记录说。
    await expect(rows.nth(1)).toContainText('不带档位');

    await page.screenshot({ path: `${EVIDENCE}/admin-route-grants-light.png`, fullPage: true });

    // 收回第一步：只出确认，一个 POST 都不发。
    await panel.getByRole('tab', { name: '给一个账号发放' }).click();
    await page.locator('#admin-grant-user').fill('5');
    await page.getByRole('option', { name: /#5/ }).first().click();
    await page.locator('#admin-grant-reason').fill('内测结束');
    await page.getByRole('button', { name: '收回发放', exact: true }).click();
    await expect(
      page.getByRole('button', {
        name: '收回会让这个账号立刻失去赠送那一份能力（已经付费的不动）。确认吗？',
        exact: true,
      }),
    ).toBeVisible();
    expect(posts).toHaveLength(0);

    // 第二步才真的发。
    await page.getByRole('button', { name: '收回会让这个账号立刻失去', exact: false }).click();
    await expect.poll(() => posts.map((post) => post.url)).toEqual([
      '/api/admin/subscriptions/revoke',
    ]);
  });

  test('🔴「免费升级」打的是 /upgrade，而且载荷里没有 days（"一天都不加"在界面上的唯一证明）', async ({ page }) => {
    const posts: { url: string; body: string | null }[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().startsWith(ADMIN)) {
        posts.push({ url: new URL(request.url()).pathname, body: request.postData() });
      }
    });

    await openConsole(page, 200);
    await page.getByRole('button', { name: '订阅与权益', exact: true }).click();
    await page.getByRole('tab', { name: '赠送与升级', exact: true }).click();
    await page.getByTestId('admin-grants').waitFor();

    await page.locator('#admin-grant-user').fill('5');
    await page.getByRole('option', { name: /#5/ }).first().click();
    await page.locator('#admin-grant-sku').click();
    await page.getByRole('option', { name: /现在发不了/ }).click();
    // 天数那一格**故意填着**：不许界面替服务端把它抹掉（那等于界面在裁决），
    // 但它也**不许被发出去** —— 载荷里没有 days 才是这条判据。
    await page.locator('#admin-grant-days').fill('30');
    await page.locator('#admin-grant-reason').fill('内测授权');

    await page.getByRole('button', { name: '免费升级', exact: true }).click();

    await expect.poll(() => posts.map((post) => post.url)).toEqual([
      '/api/admin/subscriptions/upgrade',
    ]);
    const body = JSON.parse(posts[0]!.body ?? '{}') as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['reason', 'sku', 'userId']);
    expect(body).toEqual({ userId: 5, sku: 'hosted-ai-monthly', reason: '内测授权' });
  });

  test('🔴 暗色主题下这一页仍然读得下去（AGENTS §5：不测暗色就交付是明令的错法）', async ({ page }) => {
    // 走**生产读路径**：`lib/theme.ts` 的 `resolveInitialTheme()` 读的就是这一枚 key，
    // 优先级是"用户已选 > 系统偏好"，所以这里种的是"用户选过 dark"，
    // 而不是 `emulateMedia` —— 后者会被那一条优先级盖掉（theme.ts 的注释
    // 逐字记着这个症状："刷新之后 `<html data-theme>` 仍是 light"）。
    await page.addInitScript(() => {
      localStorage.setItem('heyta.theme', 'dark');
    });
    await openConsole(page, 200);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.getByRole('button', { name: '订单与营收', exact: true }).click();
    await expect(page.getByTestId('admin-revenue-CNY')).toBeVisible();

    await page.screenshot({ path: `${EVIDENCE}/admin-route-console-dark.png`, fullPage: true });

    // 量标题和表格文字相对实际不透明底色的对比度。
    const contrast = (selector: string) => page.locator(selector).first().evaluate((node) => {
      function luminance(color: string) {
        const [r, g, b] = color.match(/[\d.]+/g)!.map(Number).slice(0, 3).map((value) => {
          const v = value / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return r * 0.2126 + g * 0.7152 + b * 0.0722;
      }
      let parent: Element | null = node;
      while (parent && getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)') {
        parent = parent.parentElement;
      }
      if (!parent) throw new Error('没有找到背景色');
      const fg = luminance(getComputedStyle(node).color);
      const bg = luminance(getComputedStyle(parent).backgroundColor);
      return (fg + 0.05) / (bg + 0.05);
    });
    expect(await contrast('.hta-pagehead__title')).toBeGreaterThanOrEqual(4.5);
    await page.getByRole('button', { name: '订阅与权益', exact: true }).click();
    await page.getByRole('tab', { name: '赠送与升级', exact: true }).click();
    const panel = page.getByTestId('admin-grants');
    await panel.getByRole('tab', { name: '发放记录' }).click();
    await expect(panel.locator('tbody tr')).toHaveCount(2);
    await page.screenshot({ path: `${EVIDENCE}/admin-route-grants-dark.png`, fullPage: true });
    expect(await contrast('[data-testid="admin-grants"] tbody td')).toBeGreaterThanOrEqual(4.5);
  });

  test('应用入口仍然完好：同一个 bundle 挂在 / 时照常是任务视图', async ({ page }, testInfo) => {
    await openConsole(page, 200);
    await page.getByRole('button', { name: '收起菜单' }).click();
    await page.getByRole('button', { name: '展开菜单' }).waitFor();
    await page.getByRole('link', { name: '返回应用' }).click();

    // 「返回应用」走的是构建期 base（dev 是 `/`），落回去之后任务视图在。
    await expect(page.locator('input[placeholder^="添加任务"]')).toBeVisible();
    const welcome = page.getByTestId('welcome-tour-scrim');
    await page.addLocatorHandler(welcome, async () => {
      await page.getByRole('button', { name: '跳过', exact: true }).click();
    });
    await page.screenshot({ path: testInfo.outputPath('tasks.png') });
    await expect(page.locator('.ht-sidebar > .ht-sidebar__resizer')).toBeAttached();
    await page.getByRole('tab', { name: '日历' }).click();
    const toggle = page.getByTestId('calendar-sidebar-toggle');
    if (await toggle.getAttribute('aria-pressed') === 'false') await toggle.click();
    await page.locator('#calendar-sidebar').waitFor();
    await page.screenshot({ path: testInfo.outputPath('calendar.png') });
    await expect(page.locator('#calendar-sidebar > .ht-sidebar__resizer')).toBeAttached();
  });

  /**
   * 🔴 ADR-0078 的判据：**另一张标签页占着本地库，后台页仍然打得开。**
   *
   * 改之前这一条必红：`main.tsx` 不分地址、一律先 `initOpLog()`，而 OPFS 的
   * `createSyncAccessHandle` 是排他锁 —— 第一张标签页跑着主应用，第二张
   * `/admin` 就抢不到，落成「无法初始化本地存储」的崩溃屏。
   *
   * 复现的正是产品负责人报的那个形状：应用开着 → 敲 /admin → 崩溃屏。
   * 所以第一张标签页**必须是真的主应用**（`openApp` 等到任务输入框），
   * 不是随便开一个页面。
   */
  test('🔴 另一张标签页开着主应用时，/admin 仍然打得开（ADR-0078）', async ({ page, context }) => {
    // 第一张：真主应用 —— 它启动那一刻就抢走了 OPFS 的排他锁。
    // 同意给 `accepted`：后台页要过 `useNetworkAllowed` 才显示原因块，
    // 而同意状态是**同一个 context 的 localStorage**，两张标签页必须一致。
    await openApp(page, '/', 'accepted');
    await expect(page.locator('input[placeholder^="添加任务"]')).toBeVisible();

    // 第二张：同源、同 context —— 这是产品负责人真实走的那条路。
    const admin = await context.newPage();
    await pinChineseUi(admin);
    await admin.goto('/admin');
    await decidePrivacyConsent(admin, 'accepted');
    await waitForBootSplashGone(admin);

    await expect(admin.getByTestId('admin-console')).toBeVisible();
    // 崩溃屏一句话都不许出现 —— 那正是本用例修掉的那一屏。
    await expect(admin.getByText('无法初始化本地存储')).toHaveCount(0);
    // 没塞凭据 ⇒ 后台说"尚未登录"，并且**登录界面就在场**，而不是停在"加载中"。
    await expect(admin.getByTestId('admin-console-reason')).toContainText('尚未登录');
    await expect(admin.locator('.ht-sheet__auth')).toBeVisible();

    await admin.screenshot({ path: `${EVIDENCE}/admin-route-two-tabs.png`, fullPage: true });

    /**
     * 🔴 反过来也要成立：后台页**不占**那把锁。
     *
     * 关掉主应用那张之后，再开一张主应用必须正常起来 —— 如果 `console` 分支哪天
     * 又把 `initOpLog()` 加回来，后台页就会自己攥着锁，这里会红在
     * 「无法初始化本地存储」。这一条把"摘出来的是锁、不是功能"变成读数。
     */
    await page.close();
    const appAgain = await context.newPage();
    await pinChineseUi(appAgain);
    await appAgain.goto('/');
    await decidePrivacyConsent(appAgain, 'accepted');
    await expect(appAgain.locator('input[placeholder^="添加任务"]')).toBeVisible();
  });

  /**
   * 🔴 运营者**真实**的那条路：已经登录、主应用开着、第二张标签页敲 `/admin`。
   *
   * 上一条只证到"壳能画出来（尚未登录）"。这一条把凭据与服务端读数一起塞上，
   * 证的是**内容区真的进来了** —— 导航在、概览念的是服务端给的数。
   * 两条缺一条，"后台还能用"就只算半个结论。
   */
  test('🔴 已登录的操作者：主应用开着时 /admin 直接出内容区', async ({ page, context }) => {
    await openApp(page, '/', 'accepted');
    await expect(page.locator('input[placeholder^="添加任务"]')).toBeVisible();

    const admin = await context.newPage();
    await installConsoleFixtures(admin, 200);
    await admin.goto('/admin');
    await decidePrivacyConsent(admin, 'accepted');
    await waitForBootSplashGone(admin);

    await expect(admin.getByTestId('admin-console')).toBeVisible();
    await expect(admin.getByText('无法初始化本地存储')).toHaveCount(0);

    // 分区导航按**名字**点得到（刻意不数个数：清单加一格不该把判据弄红）。
    await expect(admin.getByRole('button', { name: '概览', exact: true })).toBeVisible();
    await expect(admin.getByRole('button', { name: '退款', exact: true })).toBeVisible();
    // 内容区念的是服务端给的读数（`OVERVIEW.users.total = 8`）。
    await expect(admin.getByTestId('admin-panel')).toContainText('8');

    await admin.screenshot({ path: `${EVIDENCE}/admin-route-two-tabs-logged-in.png`, fullPage: true });
  });

  test('🔴 未登录：分区导航不画，**登录界面默认就在场**（ADR-0078 D4 + 2026-11-04 收窄）', async ({ page }) => {
    // 官方那一支（线上那台就是这个形状）要中央配置回 `mode:'oidc'` 才挂得起来。
    // 本地这台的 `/api` 是桩，不塞这一枚就落进「登录暂时不可用」那一格 ——
    // 那是另一种形状，不是本用例判的东西。
    await page.route('**/api/auth/central/config**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mode: 'oidc', loginPath: '/api/auth/oidc/start', documentVersion: 'v1' }),
      });
    });
    await pinChineseUi(page);
    await page.goto('/admin');
    await decidePrivacyConsent(page, 'accepted');
    await waitForBootSplashGone(page);

    await expect(page.getByTestId('admin-console')).toBeVisible();
    // 分区名是后台结构，非管理员看不到（ADR-0078 D4）。
    await expect(page.locator('.ht-settings__console-navItem')).toHaveCount(0);
    await expect(page.getByTestId('admin-console-reason')).toContainText('尚未登录');

    // 🔴 这一条是那次收窄的本体：同一份 AuthPanel（`features/auth` 的唯一实现）
    // **不需要先看见后台再自己找按钮**。
    await expect(page.locator('.ht-sheet__auth')).toBeVisible();
    // 而这一面写清它**替谁**要凭据（负责人 2026-11-04：加上"管理后台"几个字）。
    // 锚在中央面板的标题层，不锚整页 —— 整页那枚 h1 本来就是这几个字，锚整页会恒真。
    const panel = page.getByTestId('central-auth-panel');
    await expect(panel, '中央配置回 oidc 之后应挂官方那一支').toBeVisible();
    await expect(panel.locator('h2')).toContainText('管理后台');
    // 🔴 eyebrow 那句答的是"这次认证发去哪台服务端"，不许被品牌顶掉。
    await expect(panel).toContainText('heyta 官方服务');
    // 出路按钮此时不画 —— 它只在登录面被主动关掉之后才回来。
    await expect(page.getByTestId('admin-console-signin')).toHaveCount(0);

    await page.screenshot({ path: `${EVIDENCE}/admin-route-anonymous-signin.png`, fullPage: true });

    // 反向那一格：关掉之后必须还剩一条出路，且那条出路点开还是同一面。
    // 按 Esc 关，不锚某一支才有的关闭钮（官方地址那一支与自带端点那一支的钮不是同一枚）。
    await page.keyboard.press('Escape');
    await expect(page.locator('.ht-sheet__auth')).toHaveCount(0);
    const wayBack = page.getByTestId('admin-console-signin');
    await expect(wayBack, '关掉了不能变成没门').toBeVisible();
    await wayBack.click();
    await expect(page.locator('.ht-sheet__auth')).toBeVisible();

    await page.screenshot({ path: `${EVIDENCE}/admin-route-anonymous-signin-dismissed.png`, fullPage: true });
  });

  test('🔴 线上那台的形状（中央配置回 `mode:"local"`）：标题是「heyta 管理后台」，下面就是邮箱口令表单', async ({ page }) => {
    // 现量：`https://heyta.waytofuture.cn/api/auth/central/config` 回的是
    // `{"mode":"local","documentVersion":null}` ⇒ `centralMode` 不成立，挂的是共享表单那一支。
    // 上面那条用例判的是官方单点登录那一支（部署上另一种真实形状），两支的标题层不是同一处渲染。
    await page.route('**/api/auth/central/config**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mode: 'local', loginPath: '/api/auth/oidc/start', documentVersion: null }),
      });
    });
    await pinChineseUi(page);
    await page.goto('/admin');
    await decidePrivacyConsent(page, 'accepted');
    await waitForBootSplashGone(page);

    const dialog = page.locator('.ht-sheet__auth');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('管理后台');
    await expect(dialog).toContainText('使用你的邮箱和登录密码继续');
    await expect(dialog.locator('[data-testid="auth-form-email"]')).toBeVisible();

    await page.screenshot({ path: `${EVIDENCE}/admin-route-anonymous-signin-local.png`, fullPage: true });
  });
});

test('跨分区：慢请求失败不能污染已切回的概览', async ({ page }) => {
  await openConsole(page, 200);
  let release!: () => void;
  const delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(ADMIN + '/users?*', async (route) => {
    await delay;
    await route.fulfill({ status: 500, json: {} });
  });
  const requested = page.waitForRequest(ADMIN + '/users?*');
  await page.getByRole('button', { name: '用户与风控', exact: true }).click();
  await requested;
  await page.locator('.ht-settings__console-navItem').first().click();
  const response = page.waitForResponse(ADMIN + '/users?*');
  release();
  await (await response).finished();
  await expect(page.getByTestId('admin-overview')).toBeVisible();
  await expect(page.getByTestId('admin-error')).toHaveCount(0, { timeout: 1500 });
});

const consoleSections = {
  overview: ['overview', 'analytics', 'audit', 'export'],
  users: ['users', 'blocklist'],
  subscriptions: ['subscriptions', 'expiring', 'plans', 'grants'],
  revenue: ['revenue', 'orders', 'refunds', 'channel'],
  feedback: ['feedback', 'moderation'],
  coupons: ['coupons', 'invites', 'marketing', 'auto-discount'],
  announcements: ['announcements', 'push', 'experiment'],
  anomalies: ['anomalies', 'ratelimit', 'admin-audit'],
  'ai-gateway': ['ai-gateway'],
  holidays: ['holidays'],
} as const;
function sectionFixtures(empty: boolean): Record<string, unknown> {
  const now = Date.now();
  const list = (item: unknown) => (empty ? [] : [item]);
  const paged = (item: unknown) => ({ items: list(item), total: empty ? 0 : 1, offset: 0, limit: 50 });
  const count = empty ? 0 : 1;
  const page = { items: [], total: 0, offset: 0, limit: 50 };
  return {
    ...Object.fromEntries(
      [
        'orders',
        'blocklist',
        'subscriptions/expiring',
        'audit-logs',
        'rate-limit-hits',
        'campaigns',
        'moderation',
        'export-tasks',
        'auto-discounts',
        'push-tasks',
        'experiments',
        'retention',
        'admin-actions',
        'channel-revenue',
      ].map((path) => [path, page]),
    ),
    refunds: { refunds: [] },
    invites: { codes: page, referrals: page },
    'telemetry/funnel': {
      funnel: { registered: 0, activated: 0, paid: 0, renewed: 0 },
      topEvents: [],
      cohorts: [],
    },
    skus: GRANT_SKUS,
    'subscriptions/grants': GRANT_LOG,
    overview: empty
      ? {
          users: { total: 0, verified: 0, admins: 0, locked: 0 },
          subscriptions: { total: 0, active: 0, byStatus: [], entitledStatuses: [] },
          orders: { total: 0, byStatus: [], paidByCurrency: [] },
          coupons: { total: 0, enabled: 0, settledRedemptions: 0 },
          invites: { codes: 0, codesDisabled: 0, referrals: 0, referralsActivated: 0, referralsRewarded: 0 },
        }
      : OVERVIEW,
    users: paged({
      id: 1,
      email: 'ada@example.test',
      createdAt: now,
      verified: true,
      admin: false,
      lockedUntil: null,
      failedLoginAttempts: 0,
      storageQuotaBytes: 100000,
      storageUsedBytes: 0,
    }),
    subscriptions: paged({
      id: 27,
      userId: 1,
      email: 'ada@example.test',
      provider: 'admin-grant',
      priceId: 'hosted-monthly',
      status: 'active',
      grants: ['hosting'],
      currentPeriodEnd: now + DAY_MS,
      createdAt: now,
    }),
    revenue: empty ? { ...REVENUE, series: [] } : REVENUE,
    feedback: paged({
      id: 77,
      title: '同步延迟',
      detail: '没有看到新任务',
      user: 'ada@example.test',
      kind: 'bug',
      status: 'open',
      platform: 'web',
      appVersion: '1.4.2',
      replyNote: null,
      at: '2026-10-18',
    }),
    coupons: paged({
      id: 1,
      name: '季末优惠',
      code: 'TEST',
      enabled: true,
      percentOffBp: 1000,
      validFrom: now,
      validUntil: now + DAY_MS,
      maxRedemptions: 20,
      redemptions: 0,
    }),
    announcements: empty ? { now, announcements: [] } : ANNOUNCEMENTS,
    anomalies: {
      summary: {
        clientTotal: count,
        deadClicks: count,
        rageClicks: 0,
        jsErrors: 0,
        hotspotCount: count,
        serverTotal: 0,
        rateLimitTotal: 0,
        paymentEventTotal: 0,
      },
      hotspots: list({
        route: '/app/calendar',
        selector: 'button.save',
        kind: 'dead_click',
        count: 1,
        blockingSelector: null,
        lastSeenAt: now,
      }),
      clientEvents: [],
      serverEvents: [],
      paymentEvents: [],
      rateLimitHits: [],
    },
    'ai-gateway': {
      source: 'file',
      upstreams: list({
        id: 'u1',
        label: '本地测试',
        baseUrl: 'https://example.test',
        modelId: 'm',
        enabled: true,
        priority: 0,
        weight: 1,
        hasApiKey: true,
      }),
    },
    'holiday-adjustments': {
      version: '1.0',
      years: list({
        year: 2027,
        dayCount: 1,
        papers: [],
        note: '调休日',
        updatedAt: now,
        updatedBy: 1,
        days: [{ day: '2027-01-02', isOffDay: true }],
      }),
    },
  };
}

for (const state of ['loaded', 'empty', 'error'] as const) {
  test('后台分区状态 ' + state, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openConsole(page, 200);
    await expect(page.getByTestId('admin-overview')).toBeVisible();
    const fixtures = sectionFixtures(state === 'empty');
    let fail = state === 'error';
    await page.route(ADMIN + '/**', (route) => {
      const key = new URL(route.request().url()).pathname.slice('/api/admin/'.length);
      if (fail) return route.fulfill({ status: 500, json: {} });
      if (!(key in fixtures)) return route.fallback();
      return route.fulfill({ json: fixtures[key] });
    });
    const panel = page.getByTestId('admin-panel');
    const refresh = panel.locator('.hta-pagehead__refresh');
    const error = page.getByTestId('admin-error');
    for (const [section, tabs] of Object.entries(consoleSections)) {
      fail = state === 'error';
      const nav = page.getByTestId('admin-nav-' + section);
      const endpoint = section === 'holidays' ? 'holiday-adjustments' : section;
      const got = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/admin/' + endpoint, {
        timeout: 6000,
      });
      if (section === 'overview') await refresh.click();
      else await nav.click();
      await got;
      await expect(nav).toHaveAttribute('aria-current', 'page');
      await expect(panel).toHaveAttribute('data-tab', section);
      await expect(panel).toHaveAttribute('aria-busy', 'false');
      await expect(error).toHaveCount(fail ? 1 : 0);
      await expect(panel.locator('.hta-pagehead__title')).toHaveText((await nav.getAttribute('aria-label'))!);
      expect(errors).toEqual([]);
      await page.screenshot({ path: info.outputPath(section + '-' + state + '.png') });
      if (!fail) continue;
      fail = false;
      if (section === 'overview') await refresh.click();
      else await error.getByRole('button', { name: '重试' }).click();
      await expect(error).toHaveCount(0);
      await expect(panel).toHaveAttribute('aria-busy', 'false');
      fail = true;
      for (const [index, tab] of tabs.entries()) {
        if (!index) continue;
        await panel.locator('.hta-topbar-tabs [role=tab]').nth(index).click();
        await expect(panel).toHaveAttribute('data-tab', tab);
        await expect(error).toHaveCount(1);
        await expect(panel).toHaveAttribute('aria-busy', 'false');
        const retry = error.getByRole('button', { name: '重试' });
        await expect(retry).toBeVisible();
        fail = false;
        await retry.click();
        await expect(panel).toHaveAttribute('aria-busy', 'false');
        await expect(error).toHaveCount(0);
        await expect(panel).toHaveAttribute('data-tab', tab);
        await expect(panel.locator('.hta-topbar-tabs [aria-selected=true]')).toHaveCount(1);
        await page.screenshot({ path: info.outputPath(tab + '-retry.png') });
        fail = true;
      }
    }
    expect(errors).toEqual([]);
  });
}

test('后台用户筛选：后发请求优先，刷新保留范围', async ({ page }) => {
  await openConsole(page, 200);
  await page.getByTestId('admin-nav-users').click();
  const panel = page.getByTestId('admin-panel');
  await expect(panel).toContainText('ada@example.test');
  const queries: string[] = [];
  let release!: () => void;
  const delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(ADMIN + '/users?*', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q') ?? '';
    queries.push(q);
    if (q === 'old') await delay;
    await route.fulfill({
      json: {
        items: [
          {
            id: 3,
            email: q + '@example.test',
            verified: true,
            admin: false,
            createdAt: Date.now(),
            lockedUntil: null,
            failedLoginAttempts: 0,
            storageQuotaBytes: 10000,
            storageUsedBytes: 0,
          },
        ],
        total: 1,
        offset: 0,
        limit: 50,
      },
    });
  });
  const input = panel.getByRole('searchbox');
  for (const q of ['old', 'new']) {
    await input.fill(q);
    await input.press('Enter');
    await expect.poll(() => queries.at(-1)).toBe(q);
  }
  await expect(panel).toContainText('new@example.test');
  const stale = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'old');
  release();
  await (await stale).finished();
  await panel.locator('.hta-pagehead__refresh').click();
  await expect.poll(() => queries.length).toBe(3);
  expect(queries).toEqual(['old', 'new', 'new']);
  await expect(input).toHaveValue('new');
  await expect(panel).toContainText('new@example.test');
});

test('后台长页面切换分区后回到页头', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await openConsole(page, 200);
  await expect(page.getByTestId('admin-overview')).toBeVisible();
  const content = page.locator('.ht-settings__console-content');
  expect(await content.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  })).toBeGreaterThan(0);
  await page.getByTestId('admin-nav-revenue').click();
  await expect(page.getByTestId('admin-revenue')).toBeVisible();
  await expect(page.locator('.hta-pagehead')).toBeInViewport();
  expect(await content.evaluate((el) => el.scrollTop)).toBe(0);
});

test('信息架构 · 导出中心归属与键盘切换', async ({ page }, info) => {
  await openConsole(page, 200);
  await expect(page.getByTestId('admin-overview')).toBeVisible();
  const panel = page.getByTestId('admin-panel');
  const tabs = panel.locator('.hta-topbar-tabs [role=tab]');
  await tabs.first().press('End');
  const target = tabs.filter({ hasText: '导出中心' });
  await expect(target).toBeFocused({ timeout: 2000 });
  await expect(panel).toHaveAttribute('data-tab', 'overview');
  await page.route(ADMIN + '/export-tasks', r => r.fulfill({ json: sectionFixtures(true)['export-tasks'] }));
  await target.press('Enter');
  await expect(panel).toHaveAttribute('data-tab', 'export');
  await expect(panel.getByRole('tabpanel')).toHaveAccessibleName('导出中心');
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await page.screenshot({ path: info.outputPath('export.png') });
  await page.getByTestId('admin-nav-holidays').click();
  await expect(tabs).toHaveCount(0);
});

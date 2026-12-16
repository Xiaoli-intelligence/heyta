import { expect, test, type Page } from '@playwright/test';

// 只在显式指定隔离的本地 TEST_MODE 服务时创建临时账号。禁止误用部署地址。
const api = process.env['HEYTA_TEST_SYNC_ORIGIN'];
test('两台浏览器无需手动刷新，离线修改在重连后只上传一次', async ({ browser, baseURL }) => {
  test.skip(!api, '需要 HEYTA_TEST_SYNC_ORIGIN 和独立的本地测试库');
  if (!api || !/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(api) ||
    !baseURL || new URL(baseURL).hostname !== '127.0.0.1') throw new Error('仅限本机验收');
  const email = `auto-${Date.now()}@example.com`;
  const res = await fetch(`${api}/api/test/create-user`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'local-autosync-test' }),
  });
  expect(res.ok).toBe(true);
  const { token, userId } = await res.json() as { token: string; userId: number };
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({
    locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block',
  })));
  try {
    const [a, b] = await Promise.all(contexts.map(async context => {
      await context.route('**/*', route => {
        const { protocol, hostname } = new URL(route.request().url());
        return hostname === '127.0.0.1' || !protocol.startsWith('http') ? route.continue() : route.abort();
      });
      await context.addInitScript(data => {
        localStorage.setItem('heyta.sync.credentials', JSON.stringify(data));
        localStorage.setItem('privacy.consent', JSON.stringify({ decision: 'accepted', decidedAt: new Date().toISOString() }));
        localStorage.setItem('heyta.onboarded', '1');
      }, { baseUrl: api, token, email, accountId: String(userId) });
      const page = await context.newPage();
      await page.goto(new URL('?lang=zh-CN', baseURL).href);
      await expect(page.getByTestId('capture-input')).toBeVisible();
      return page;
    }));
    if (!a || !b) throw new Error('两台设备均须可用');
    const add = async (from: Page, to: Page, title: string, offline = false) => {
      const input = from.getByTestId('capture-input');
      const row = (p: Page) => p.getByTestId('task-list').getByText(title, { exact: true });
      if (offline) await from.context().setOffline(true);
      await input.fill(title);
      await input.press('Enter');
      await expect(row(from)).toBeVisible();
      if (offline) {
        await expect(row(to)).toHaveCount(0);
        await from.context().setOffline(false);
      }
      await expect(row(to)).toHaveCount(1, { timeout: 12_000 });
    };
    await add(a, b, '整理资料');
    await add(b, a, '确认安排');
    await add(a, b, '离线记录', true);
    await b.reload();
    await expect(b.getByTestId('task-list').locator('[data-testid^="task-item-"]')).toHaveCount(3);
    const response = await fetch(`${api}/api/sync/ops?sinceSeq=0&limit=50`, {
      headers: { authorization: 'Bearer ' + token },
    });
    expect(response.ok).toBe(true);
    const { ops } = await response.json() as { ops: Array<{ op: { entityType: string; opType: string } }> };
    expect(ops.filter(({ op }) => op.entityType === 'TASK' && op.opType === 'CRT')).toHaveLength(3);
  } finally {
    await Promise.all(contexts.map(c => c.close()));
  }
});

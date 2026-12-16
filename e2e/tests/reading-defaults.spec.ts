import { test, expect, type Page } from '@playwright/test';
import { STUB_ORIGIN } from '../ports';
import { openApp, stubLegalRecheck, stubPublicFacts, closeSettingsSheet, openReturningApp, openSettingsSheet, parkCursor, selectSettingsSection, SETTINGS_SLUGS, switchView } from './helpers';

async function capture(page: Page, name: string) {
  await parkCursor(page);
  await page.screenshot({ path: `${process.env['HEYTA_READING_SHOTS'] ?? 'test-results'}/${name}.png`, animations: 'disabled' });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), name).toBeLessThanOrEqual(1);
}

test('任务行与状态分开表达，密度保留阅读空间', async ({ page }) => {
  await page.setViewportSize({width: 1280, height: 800});
  await openReturningApp(page);
  for (const title of ['昨天 17:00 整理访谈记录 !3', '昨天 确认场地预订 !1', '今天 16:00 审阅设计稿 !2', '明天 10:00 讨论发布安排', '选出本周阅读书目', '整理项目素材']) {
    await page.getByTestId('capture-input').fill(title);
    await page.getByTestId('capture-input').press('Enter');
    await expect(page.getByTestId('capture-input')).toHaveValue('');
  }
  const overdue = page.getByTestId('task-group-overdue');
  await capture(page,'tasks');
  await expect(overdue.getByTestId('task-meta').first()).toBeVisible();
  await expect(overdue.getByTestId('task-meta').locator('svg')).toHaveCount(0);
  const row = overdue.locator('[data-testid^="task-item-"]').first();
  const title = row.locator('[data-testid^="task-title-"]');
  await expect(title).toHaveCSS('font-size','14px');
  expect((await row.boundingBox())!.height).toBe(40);
  await expect(row.getByTestId('task-priority-label')).toHaveText('高优先级');
  expect((await row.getByTestId('task-priority-label').boundingBox())!.width).toBeLessThanOrEqual(1);
  const box = await row.locator('[data-testid^="task-box-"]').boundingBox();
  expect(box?.width).toBe(16);
  expect((await title.boundingBox())!.x - box!.x - box!.width).toBeCloseTo(8,0);
  await title.click();
  await capture(page,'detail');
  await expect(page.getByTestId('task-detail-due-trigger')).toHaveCSS('color', await row.getByTestId('task-meta').getByText(/^(?:\d{4}-)?\d{2}-\d{2}/).first().evaluate(node=>getComputedStyle(node).color));
});

test('逐一检查设置分类的选中状态、字号与页面宽度', async ({ page }) => {
  await page.setViewportSize({width: 1280, height: 800});
  await openReturningApp(page);
  await openSettingsSheet(page);
  for (const name of SETTINGS_SLUGS) {
    await selectSettingsSection(page, name);
    await capture(page,'settings-'+name);
    await expect(page.locator(`button[aria-controls="settings-group-${name}"]`)).toHaveCSS('font-weight','500');
  }
});

test('主要视图可以从导航逐个到达', async ({ page }) => {
  test.setTimeout(100_000);
  await page.setViewportSize({width: 1280, height: 800});
  await openReturningApp(page);
  await page.getByRole('button', { name: '新建清单', exact: true }).click();
  await page.locator('#ht-category-create-name').fill('产品设计');
  await page.locator('#ht-category-create-name').press('Enter');
  await expect(page.getByRole('heading', {name:'产品设计',exact:true})).toBeVisible();
  await page.getByTestId('capture-input').fill('今天 15:00 讨论下周计划');
  await page.getByTestId('capture-input').press('Enter');
  await expect(page.getByTestId('capture-input')).toHaveValue('');
  await page.locator('[data-testid^="project-"][data-testid$="-row"]').filter({hasText:'产品设计'}).locator('summary').first().click();
  await page.getByTestId('sidebar-layout-priority').click();
  await expect(page.getByTestId('kanban-col-priority-0')).toBeVisible();
  await capture(page,'view-kanban');
  for (const [key,label] of Object.entries({calendar:'日历', quadrant:'四象限', habits:'习惯', timeline:'时间线',focus:'番茄钟', growth:'成长', notes:'便签', countdown:'倒数纪念日',trash:'回收站', search:'搜索'})) {
    if (key === 'trash') await switchView(page,'回收站');
    else if (await page.getByTestId('rail-view-'+key).isVisible()) await page.getByTestId('rail-view-'+key).click();
    else {
      await page.locator('.ht-rail__more button').first().click();
      await page.getByRole('menuitem',{name:label}).first().click({timeout:3000});
    }
    await capture(page,'view-'+key);
  }
});

test('已开通与下一次购买分开，切换套餐不改变已有状态', async ({ page }) => {
  const baseUrl = STUB_ORIGIN;
  await page.setViewportSize({width:1207,height:760});
  await page.addInitScript(() => localStorage.setItem('heyta.onboarded','1'));
  await openApp(page, '/', 'accepted');
  await page.addInitScript(server => {
    localStorage.setItem('heyta.sync.credentials',JSON.stringify({baseUrl:server,token:'reading-example',email:'sample@example.test'}));
  },baseUrl);
  await page.routeWebSocket(baseUrl.replace('http:', 'ws:') + '/api/sync/ws*', () => {});
  await page.route(baseUrl+'/api/**', route => route.fulfill({json:{}}));
  await stubLegalRecheck(page,baseUrl);
  await stubPublicFacts(page,baseUrl);
  await page.route(baseUrl+'/api/sync/status**', route => route.fulfill({json:{latestSeq:0}}));
  await page.route(baseUrl+'/api/sync/payload-mode**', route => route.fulfill({json:{mode:'readable'}}));
  await page.reload();
  await expect(page.getByTestId('capture-input')).toBeVisible();
  await openSettingsSheet(page);
  await selectSettingsSection(page,'subscription');
  await capture(page,'sub-active');
  const status = page.getByTestId('subscription-status');
  await expect(status).toContainText('官方托管同步已开通');
  await expect(page.getByTestId('renew-panel')).toContainText('选择续费方案');
  await page.getByTestId('renew-tier-hosted').check();
  await expect(status).toContainText('官方托管同步已开通');
  await page.setViewportSize({width:390,height:844});
  await capture(page,'sub-narrow');
  await page.route(baseUrl+'/api/sync/status**', route => route.fulfill({status:503,json:{}}));
  await page.getByTestId('subscription-refresh').click();
  await expect(status).toContainText('暂时读不到订阅状态');
  await page.route(baseUrl+'/api/sync/status**', route => route.fulfill({status:402,json:{errorCode:'SUBSCRIPTION_REQUIRED',reason:'PERIOD_ENDED',currentPeriodEnd:Date.now()-86400000}}));
  await page.getByTestId('subscription-refresh').click();
  await expect(status).toContainText('到期');
  await expect(status).not.toContainText('已开通');
});

test('深色与自定义外观在列表中生效',async ({page}) => {
  await page.setViewportSize({width:1280,height:800});
  await page.addInitScript(() => localStorage.setItem('heyta.theme','dark'));
  await openReturningApp(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  for (const task of ['昨天 17:00 发送会议纪要 !3','昨天 整理调研记录 !1','今天 16:00 确认项目进度 !2','明天 14:00 排练演示','收集本周反馈']) {
    await page.getByTestId('capture-input').fill(task);
    await page.getByTestId('capture-input').press('Enter');
    await expect(page.getByTestId('capture-input')).toHaveValue('');
  }
  await capture(page,'tasks-dark');
  await openSettingsSheet(page);
  await selectSettingsSection(page,'appearance');
  await page.getByTestId('font-scale-large').locator('..').click();
  await page.getByTestId('density-comfortable').locator('..').click();
  await capture(page,'large-settings');
  await closeSettingsSheet(page);
  await capture(page,'large-tasks');
  const row = page.locator('[data-testid^="task-item-"]').first();
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(60);
  await expect(row.locator('[data-testid^="task-title-"]')).toHaveCSS('font-size','17.5px');
  const box = await row.locator('[data-testid^="task-box-"]').boundingBox();
  const title = await row.locator('[data-testid^="task-title-"]').boundingBox();
  expect(Math.abs(box!.y + box!.height / 2 - title!.y - title!.height / 2)).toBeLessThanOrEqual(1);
});

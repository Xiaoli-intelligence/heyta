import { expect, test } from '@playwright/test';

import { waitHeadRevealed } from './head-reveal';

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth - window.innerWidth,
    body: document.body.scrollWidth - window.innerWidth,
  }));

  expect(overflow.document, '首页 document 不应横向溢出').toBeLessThanOrEqual(1);
  expect(overflow.body, '首页 body 不应横向溢出').toBeLessThanOrEqual(1);
}

test('首页在 375 与 1440 视口都保留完整产品路径且没有横向溢出', async ({ page }) => {
  for (const theme of ['light', 'dark'] as const) {
    for (const viewport of [
      { name: '375', width: 375, height: 812 },
      { name: '768', width: 768, height: 900 },
      { name: '1440', width: 1440, height: 900 },
    ]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/');
      await page.locator('.lp-hero').waitFor();
      const currentTheme = await page.locator('html').getAttribute('data-theme');
      if (currentTheme !== theme) {
        const targetLabel = theme === 'dark' ? '暗色主题' : '亮色主题';
        await page.locator(`button[aria-label*="${targetLabel}"]`).click();
      }
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await waitHeadRevealed(page);
      await page.screenshot({
        path: `landing-results/landing-home-${theme}-${viewport.name}.png`,
        fullPage: false,
      });

      await assertNoHorizontalOverflow(page);
      await expect(page.locator('.lp-hero__card')).toBeVisible();
      await expect(page.locator('#showcase')).toBeVisible();
      await expect(page.locator('#pricing')).toBeVisible();
    }
  }
});

test('首页减少动效时隐私演示直接显示设备明文与服务端密文', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const viewport of [
    { name: '375', width: 375, height: 812 },
    { name: '768', width: 768, height: 900 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');
    await page.locator('#privacy').waitFor();
    await page.locator('#privacy').scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `landing-results/landing-home-reduced-motion-${viewport.name}.png`,
      fullPage: false,
    });

    const privacy = page.locator('#privacy');
    await expect(privacy.locator('.lp-privacy__note').last()).toContainText('静态对照');
    await expect(privacy.locator('.lp-privacy__panel--server .lp-privacy__char--locked')).toHaveCount(
      await privacy.locator('.lp-privacy__text--cipher .lp-privacy__char').count(),
    );
  }
});

test('三幕故事可点选、可倒放并能直接跳到示例清单', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.locator('.lp-hero a[href="#sync"]').click();
  await expect(page.locator('.lp-sync__canvas')).toBeVisible();
  const chapters = page.locator('.lp-sync__legend button');
  for (const index of [0, 1, 2, 0]) {
    await chapters.nth(index).click();
    await expect(chapters.nth(index)).toHaveAttribute('aria-current', 'step');
    await page.screenshot({ path: `landing-results/story-${index}.png` });
    await expect(page.locator('.lp-sync__task')).toHaveAttribute('data-done', String(index === 2));
  }
  await page.locator('.lp-sync__try').click();
  await expect(page.locator('#showcase-title')).toBeInViewport();
});

test('减少动态效果时不加载 Three，英文故事保留全部三步和下载入口', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 375, height: 812 });
  const three: string[] = [];
  page.on('request', request => { if (/\/three-.*\.js/.test(request.url())) three.push(request.url()); });
  await page.goto('/en/');
  await page.locator('.lp-hero a[href="#sync"]').click();
  await page.screenshot({ path: 'landing-results/story-static.png' });
  await expect(page.locator('.lp-sync__fallback')).toBeVisible();
  await expect(page.locator('.lp-sync__legend li')).toHaveCount(3);
  await expect(page.locator('.lp-sync__canvas')).toHaveCount(0);
  await expect(page.locator('.lp-hero a[href="/en/download/"]')).toHaveCount(1);
  expect(three).toEqual([]);
  await assertNoHorizontalOverflow(page);
});

test('小屏用户能从首页直达下载和对应语言的自建指南，长命令不撑宽页面', async ({ page }) => {
  for (const [prefix, width] of [['', 390], ['/en', 320]] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(prefix + '/');
    const download = page.locator('.lp-hero a[href$="/download/"]');
    await expect(download).toBeInViewport();
    await download.click();
    await expect(page).toHaveURL(new RegExp(prefix + '/download/$'));
    const guide = page.locator('.lp-page__cta a[href$="/docs/selfhost/"]');
    await expect(guide).toBeInViewport();
    await guide.click();
    await expect(page).toHaveURL(new RegExp(prefix + '/docs/selfhost/$'));
    await page.locator('#difficulty').waitFor();
    const menu = await page.locator('.lp-docs__menu').boundingBox();
    const body = await page.locator('.lp-docs__body').boundingBox();
    expect(menu && body && menu.y + menu.height <= body.y).toBe(true);
    await page.screenshot({ path: `landing-results/setup-${width}.png` });
    await assertNoHorizontalOverflow(page);
    await expect(page.locator('#difficulty .lp-command')).toContainText('cp env.example .env');
  }
});

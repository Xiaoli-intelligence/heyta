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

    await expect(page.locator('#sync .lp-sync__legend strong')).toHaveCount(3);
    await expect(page.locator('.lp-playback')).toHaveCount(0);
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

test('故事自行推进、可暂停及双向拖动，不劫持纵向滚动', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.locator('#sync').scrollIntoViewIfNeeded();
  const stage = page.locator('.lp-sync__stage');
  const current = stage.locator('button[aria-current="step"]');
  await expect(current).toContainText('记下');
  const y = await page.evaluate(() => scrollY);
  await expect(current).toContainText('同步', { timeout: 9000 });
  await stage.getByRole('button', { name: '暂停演示' }).click();
  const position = () => stage.locator('.lp-sync__legend').evaluate(el => el.getAttribute('style'));
  const paused = await position();
  expect(paused).toBeTruthy();
  await page.waitForTimeout(350);
  expect(await position()).toBe(paused);
  const box = (await stage.locator('canvas').boundingBox())!;
  for (const direction of [-1, 1]) {
    const x = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(x, cy);
    await page.mouse.down();
    await page.mouse.move(x + direction * 116, cy, { steps: 8 });
    await page.mouse.up();
    await expect(current).toContainText(direction < 0 ? '完成' : '同步');
  }
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
  await stage.getByRole('button', { name: '播放演示' }).click();
  await expect(current).toContainText('完成', { timeout: 9000 });
  await expect(current).toContainText('记下', { timeout: 9000 });
});

test('展厅自动切换视图，手动操作后保留示例任务的勾选', async ({ page }) => {
  await page.goto('/');
  const sample = page.locator('#showcase');
  const panel = sample.locator('.mk-frame');
  await panel.scrollIntoViewIfNeeded();
  await expect(sample.locator('.lp-showcase-interactive__status')).toContainText('四象限', { timeout: 9500 });
  await panel.locator('[data-view-key="tasks"]').first().click();
  const task = panel.locator('button.mk-task__check').first();
  const original = await task.getAttribute('aria-checked');
  await task.click();
  await expect(sample.getByRole('button', { name: '播放演示' })).toBeVisible();
  const pressed = original === 'true' ? 'false' : 'true';
  await expect(task).toHaveAttribute('aria-checked', pressed);
  await panel.locator('[data-view-key="quadrant"]').first().click();
  await panel.locator('[data-view-key="tasks"]').first().click();
  await expect(task).toHaveAttribute('aria-checked', pressed);
});

test('离开故事后停在当前进度，回来续播，键盘可以逐幕回看', async ({ page }) => {
  await page.goto('/');
  const stage = page.locator('.lp-sync__stage');
  const meter = stage.locator('.lp-sync__legend');
  const position = () => meter.evaluate(el => el.style.getPropertyValue('--lp-played'));
  await page.locator('#sync').scrollIntoViewIfNeeded();
  await expect.poll(position).not.toBe('');
  // 首屏能看见下一节开头，移到定价区才会真正离开演示。
  await page.locator('#pricing').scrollIntoViewIfNeeded();
  await expect(stage).not.toBeInViewport();
  await page.waitForTimeout(250);
  const saved = await position();
  await page.waitForTimeout(350);
  expect(await position()).toBe(saved);
  await stage.scrollIntoViewIfNeeded();
  await expect.poll(position).not.toBe(saved);
  await meter.locator('button').first().click();
  await page.keyboard.press('ArrowLeft');
  await expect(meter.locator('[aria-current]')).toContainText('完成');
  await expect(stage.getByRole('button', { name: '播放演示' })).toBeVisible();
});

test('Hero 首屏自行横滑，暂停后可以反向拖动，继续播放能跨过最后一页', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const hero = page.locator('#top');
  const card = hero.locator('.lp-hero__card');
  const active = hero.locator('.lp-hero__slide[aria-hidden="false"]');
  await expect(card).toBeInViewport();
  await expect(active.locator('.mk-tasklist')).toBeVisible({ timeout: 2500 });
  await expect(active.locator('.mk-quadrant')).toBeVisible({ timeout: 6500 });
  await hero.getByRole('button', { name: '暂停演示' }).click();
  const box = (await card.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  for (const expected of ['tasks', 'timeline']) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 125, y, { steps: 8 });
    await page.mouse.up();
    await expect(active).toHaveAttribute('data-view', expected);
  }
  await page.waitForTimeout(500);
  await expect(active.locator('.mk-timeline')).toBeVisible();
  await hero.getByRole('button', { name: '播放演示' }).click();
  await expect(active.locator('.mk-tasklist')).toBeVisible({ timeout: 6500 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('快速进入视口时，同批可见性变化按最后一次决定是否播放', async ({ page }) => {
  await page.addInitScript(() => {
    const Observer = window.IntersectionObserver;
    window.IntersectionObserver = class extends Observer {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((entries, observer) => {
          const latest = entries[entries.length - 1];
          if (latest?.target.matches('.lp-hero__player, .lp-sync__stage') && latest.isIntersecting) {
            // 首次布局和滚动可能在同一帧，较早的离屏记录先到。
            const stale = {
              target: latest.target, boundingClientRect: latest.boundingClientRect,
              intersectionRect: new DOMRect(), rootBounds: latest.rootBounds,
              intersectionRatio: 0, isIntersecting: false, time: latest.time - 1,
            };
            callback([stale, ...entries], observer);
          } else callback(entries, observer);
        }, options);
      }
    };
  });
  await page.goto('/');
  for (const [area, meter] of [['#top', '.lp-hero__chapters'], ['#sync', '.lp-sync__legend']] as const) {
    await page.locator(area).scrollIntoViewIfNeeded();
    await expect(page.locator(meter)).toHaveAttribute('style', /--lp-played:/, { timeout: 5000 });
  }
});

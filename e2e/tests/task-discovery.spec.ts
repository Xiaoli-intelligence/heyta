import { expect, test } from '@playwright/test';
import { openReturningApp } from './helpers';

for (const journey of ['窄屏点选', '已完成', '折叠分组', '今天清单', '中文输入'] as const) {
  test(`搜索定位任务 · ${journey}`, async ({ page }, info) => {
    const narrow = journey === '窄屏点选';
    const title = '准备合同附件';
    await page.setViewportSize(narrow ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await openReturningApp(page);
    const composer = page.getByTestId('capture-input');
    await composer.fill(journey === '今天清单' ? '今天 ' + title : title);
    await composer.press('Enter');
    const list = page.getByTestId('task-list');
    const row = list.getByText(title, { exact: true });
    await expect(row).toBeVisible();
    if (journey === '已完成') {
      await list.getByRole('checkbox').first().click();
      await expect(row).toHaveCount(0);
    }
    if (journey === '折叠分组') {
      await page.getByTestId('task-group-undated-head-toggle').click();
      await expect(row).toHaveCount(0);
    }
    const today = page.getByTestId('nav-scope-today');
    if (journey === '今天清单') {
      await today.click();
      await expect(row).toBeVisible();
    }
    await page.keyboard.press('Meta+k');
    const input = page.getByTestId('search-panel-input');
    await input.fill(title);
    const hit = page.getByTestId('search-panel-tasks').getByText(title, { exact: true });
    await expect(hit).toBeVisible();
    if (narrow) await hit.click();
    else {
      await input.press('ArrowDown');
      if (journey === '中文输入') {
        await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
        await expect(input).toBeVisible();
      }
      await input.press('Enter');
    }
    await expect(input).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('destination.png') });
    await expect(page.getByTestId('task-detail-title')).toHaveText(title);
    if (narrow) {
      await expect(page.getByTestId('task-detail-dialog').getByTestId('task-pane')).toBeVisible();
      await page.getByTestId('task-detail-dialog-close').click();
    } else {
      await expect(page.getByTestId('detail-column').getByTestId('task-pane')).toBeVisible();
    }
    await expect(row).toBeInViewport();
    if (journey === '今天清单') await expect(page.locator('.ht-header')).toContainText('今天');
  });
}

test('今天直接添加，显式明天覆盖默认日期，跨日任务可找回', async ({ page }, info) => {
  await openReturningApp(page);
  await page.getByTestId('nav-scope-today').click();
  const composer = page.getByTestId('capture-input');
  await composer.fill('整理计划书');
  await composer.press('Enter');
  const list = page.getByTestId('task-list');
  await expect(list).toContainText('整理计划书');
  await composer.fill('明天 发送计划书');
  await composer.press('Enter');
  await expect(composer).toHaveValue('');
  await page.screenshot({ path: info.outputPath('today.png') });
  await expect(list).not.toContainText('发送计划书');
  await page.getByTestId('nav-scope-next7Days').click();
  await expect(list).toContainText('整理计划书');
  await expect(list).toContainText('发送计划书');
  await page.screenshot({ path: info.outputPath('week.png') });
});

test('搜索的键盘顺序与完成状态排序一致', async ({ page }) => {
  await openReturningApp(page);
  const composer = page.getByTestId('capture-input');
  for (const title of ['合同归档', '合同签字']) {
    await composer.fill(title);
    await composer.press('Enter');
    await expect(page.getByTestId('task-list')).toContainText(title);
  }
  await page.getByRole('checkbox', { name: '完成：合同归档' }).click();
  await expect(page.getByTestId('task-list')).not.toContainText('合同归档');
  await page.keyboard.press('Meta+k');
  const input = page.getByTestId('search-panel-input');
  await input.fill('合同');
  const rows = page.getByTestId('search-panel-tasks').locator('[data-testid^="task-item-"]');
  await expect(rows.first()).toContainText('合同签字');
  await input.press('ArrowDown');
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await input.press('Enter');
  await expect(page.getByTestId('task-pane')).toContainText('合同签字');
});

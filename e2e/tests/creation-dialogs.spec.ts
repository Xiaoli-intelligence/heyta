import { expect, test, type Page } from '@playwright/test';
import { openReturningApp } from './helpers';

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['SHOT_DIR'];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, animations: 'disabled' });
}

async function openScope(page: Page): Promise<void> {
  if (!await page.getByTestId('filter-add').isVisible()) {
    await page.getByRole('button', { name: '当前视图的范围', exact: true }).click();
  }
}

for (const width of [1208, 390]) {
  test(`新建清单与标签 · ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 700 });
    await openReturningApp(page, '/?lang=zh-CN');
    await openScope(page);
    const add = page.getByRole('button', { name: '新建清单', exact: true });
    await add.click();
    const dialog = page.getByTestId('category-create-dialog');
    const input = dialog.getByRole('textbox');
    await expect(input).toBeFocused();
    const submit = dialog.getByRole('button', { name: '创建清单' });
    await expect(submit).toBeDisabled();
    await input.fill('周末旅行');
    await dialog.getByRole('button', { name: '色槽 5', exact: true }).click();
    await shot(page, `list-${width}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '继续编辑' }).click();
    await expect(input).toHaveValue('周末旅行');
    await submit.click();
    await expect(dialog).toBeHidden();
    await openScope(page);
    await add.click();
    const parent = dialog.getByTestId('category-create-parent');
    await parent.selectOption({ label: '周末旅行' });
    await shot(page, `parent-${width}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '放弃修改' }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: '新建标签', exact: true }).click();
    await expect(input).toHaveValue('');
    await input.fill('待确认');
    await input.press('Enter');
    await expect(dialog).toBeHidden();
  });

  test(`筛选器预览、保存、长表单和返回 · ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 700 });
    await page.addInitScript(() => localStorage.setItem('heyta.theme', 'dark'));
    await openReturningApp(page, '/?lang=zh-CN');
    if (width > 390) {
      const capture = page.getByTestId('capture-input');
      await capture.fill('整理旅行清单');
      await capture.press('Enter');
      await expect(page.getByText('整理旅行清单', { exact: true }).first()).toBeVisible();
    }
    await openScope(page);
    const add = page.getByTestId('filter-add');
    const before = await add.boundingBox();
    await add.click();
    const dialog = page.getByTestId('filter-create-dialog');
    const name = dialog.getByRole('textbox');
    await expect(name).toBeFocused();
    await expect(dialog.getByRole('status')).toHaveText(width === 390 ? '匹配 0 项' : '匹配 1 项');
    await name.fill('今天要做');
    await dialog.getByTestId('filter-add-condition').click();
    await dialog.getByTestId('filter-cond-1-dim').getByRole('combobox').click();
    await page.getByRole('option', { name: '日期', exact: true }).click();
    await expect(dialog.getByRole('status')).toHaveText('匹配 0 项');
    await shot(page, `filter-${width}`);
    expect((await add.boundingBox())?.y).toBe(before?.y);
    await dialog.getByTestId('filter-save').click();
    await expect(dialog).toBeHidden();
    await expect(add).toBeFocused();
    await expect(page.getByText('今天要做', { exact: true })).toBeVisible();
    await add.click();
    await name.fill('组合条件');
    for (let i = 0; i < 14; i++) await dialog.getByTestId('filter-add-condition').click();
    await expect(dialog.getByTestId('filter-save')).toBeInViewport();
    await expect(dialog.getByTestId('filter-cond-14')).toBeInViewport();
    await shot(page, `long-${width}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '放弃修改' }).click();
    await expect(dialog).toBeHidden();
  });
}

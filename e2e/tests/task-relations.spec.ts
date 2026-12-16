import { expect, test, type Page } from '@playwright/test';
import { openReturningApp } from './helpers';

async function setup(page: Page, titles: string[]) {
  await openReturningApp(page);
  const id = (name: string) => page.getByTestId(name);
  const input = id('capture-input');
  for (const title of titles) {
    await input.fill(title);
    await input.press('Enter');
    await expect(input).toHaveValue('');
  }
  const row = (title: string) => id('task-list').getByText(title, { exact: true }).first();
  return { id, row, parent: id('task-pane').locator('[data-testid^="subtask-select-"]') };
}

test('右键添加子任务聚焦新建框，可连续添加、回到父任务并在刷新后解除父级', async ({ page }, info) => {
  const { id, row, parent } = await setup(page, ['整理资料', '准备演示']);
  await row('整理资料').click();
  await row('准备演示').click({ button: 'right' });
  await id('task-row-menu-add-subtask').click();
  await expect(id('task-detail-title')).toHaveText('准备演示');
  const input = id('task-child-title');
  await expect(input).toBeFocused();
  await input.fill('  ');
  await expect(id('task-child-create')).toBeDisabled();
  await input.fill('核对数据');
  await input.press('Enter');
  await expect(id('task-child-link')).toHaveText('核对数据');
  await expect(input).toBeFocused();
  await input.fill('校对文案');
  await id('task-child-create').click();
  await expect(id('task-child-link')).toHaveCount(2);
  await expect(parent.locator('option')).not.toContainText(['核对数据']);
  await expect(parent.locator('option')).not.toContainText(['校对文案']);
  await page.screenshot({ path: info.outputPath('children.png') });
  await id('task-child-link').filter({ hasText: '核对数据' }).click();
  await expect(id('task-detail-parent-chip')).toContainText('准备演示');
  await id('task-detail-parent-chip').click();
  await expect(id('task-detail-title')).toHaveText('准备演示');
  await row('准备演示').click({ button: 'right' });
  await id('task-row-menu-add-subtask').click();
  await expect(input).toBeFocused();
  await page.reload();
  await row('核对数据').click();
  await expect(id('task-detail-parent-chip')).toContainText('准备演示');
  await id('task-detail-subtask-trigger').click();
  await parent.selectOption('');
  await expect(id('task-detail-parent-chip')).toHaveCount(0);
  await page.reload();
  await row('核对数据').click();
  await expect(id('task-detail-title')).toHaveText('核对数据');
  await expect(id('task-detail-parent-chip')).toHaveCount(0);
});

test('关系菜单将焦点落在指定字段，追加和解除前置任务保留原文', async ({ page }) => {
  const { id, row, parent } = await setup(page, ['确认定稿', '发布文稿']);
  const openRelation = async (mode: 'parent' | 'dependency') => {
    await row('发布文稿').click({ button: 'right' });
    await id('task-action-relations').click();
    await id('task-relation-' + mode).click();
  };
  await openRelation('parent');
  await expect(parent).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(id('task-detail-subtask-trigger')).toBeFocused();
  const note = id('task-note-input');
  const initial = '保留此段\n内文提及依赖：确认定稿';
  await note.fill(initial);
  await note.blur();
  await openRelation('dependency');
  const prerequisite = id('plan-dependency-picker');
  await expect(prerequisite).toBeFocused();
  await prerequisite.selectOption({ label: '确认定稿' });
  await expect(note).toHaveValue(initial + '\n依赖：确认定稿');
  await expect(id('plan-dependency')).toContainText('先完成');
  await openRelation('dependency');
  await id('task-dependency-unlink').click();
  await expect(note).toHaveValue(initial);
  await expect(id('plan-dependency')).toHaveCount(0);
  await page.reload();
  await row('发布文稿').click();
  await expect(note).toHaveValue(initial);
});

test('窄屏详情添加子任务后 Esc 只关闭关系面板，保留原任务', async ({ page }, info) => {
  const { id, row } = await setup(page, ['整理提纲']);
  await page.setViewportSize({ width: 375, height: 740 });
  await row('整理提纲').click();
  await id('task-detail-more').click();
  await id('task-row-menu-add-subtask').click();
  await expect(id('task-child-title')).toBeFocused();
  await id('task-child-title').fill('核实背景');
  await id('task-child-create').click();
  await expect(id('task-child-link')).toHaveText('核实背景');
  await expect(id('task-detail-dialog')).toBeVisible();
  const toolbar = (await id('task-detail-toolbar').boundingBox())!;
  const dependency = (await id('plan-dependency-picker').boundingBox())!;
  expect(dependency.y + dependency.height).toBeLessThanOrEqual(toolbar.y);
  expect(await id('task-detail-dialog').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('narrow-child.png') });
  await page.keyboard.press('Escape');
  await expect(id('task-detail-popover')).toHaveCount(0);
  await expect(id('task-detail-dialog')).toBeVisible();
  await expect(id('task-detail-subtask-trigger')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(id('task-detail-dialog')).toHaveCount(0);
});

test('子任务超过层级上限时显示可读反馈，保留输入且不生成孤儿任务', async ({ page }) => {
  const { id, row } = await setup(page, ['整理产品路线']);
  await row('整理产品路线').click();
  for (const child of ['设计页面', '整理图标', '核对尺寸']) {
    await id('task-detail-subtask-trigger').click();
    await id('task-child-title').fill(child);
    await id('task-child-create').click();
    await id('task-child-link').filter({ hasText: child }).click();
    await expect(id('task-detail-title')).toHaveText(child);
  }
  await id('task-detail-subtask-trigger').click();
  await id('task-child-title').fill('不应落库');
  await id('task-child-create').click();
  await expect(id('task-detail-popover').getByRole('alert')).toContainText('三层');
  await expect(id('task-child-title')).toHaveValue('不应落库');
  await expect(id('task-child-title')).toBeFocused();
  await page.reload();
  await expect(row('整理产品路线')).toBeVisible();
  await expect(row('不应落库')).toHaveCount(0);
});

test('重命名后仍定位原前置任务，旧标题被其他任务占用时可解除原关系', async ({ page }) => {
  const { id, row } = await setup(page, ['核对', '交付']);
  async function dependencies() {
    await row('交付').click({ button: 'right' });
    await id('task-action-relations').click();
    await id('task-relation-dependency').click();
  }
  await dependencies();
  await id('plan-dependency-picker').selectOption({ label: '核对' });
  await expect(id('task-note-input')).toHaveValue('依赖：核对');
  await row('核对').click();
  await id('task-detail-title').click();
  await id('task-detail-title-input').fill('新版核对');
  await id('task-detail-title-input').press('Enter');
  await expect(row('新版核对')).toBeVisible();
  await id('capture-input').fill('核对');
  await id('capture-input').press('Enter');
  await expect(row('核对')).toBeVisible();
  await page.reload();
  await row('交付').click();
  await expect(id('plan-dependency')).toContainText('新版核对');
  await dependencies();
  await id('task-dependency-unlink').click();
  await expect(id('task-note-input')).toHaveValue('');
  await expect(id('plan-dependency')).toHaveCount(0);
});

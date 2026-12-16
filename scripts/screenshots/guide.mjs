// 只在独立的浏览器上下文里操作示例任务。每个动作都等界面显示结果再拍摄。
export async function prepareGuide(page, { guide, locale }) {
  const id = (name) => page.getByTestId(name);
  const en = locale === 'en';
  page.setDefaultTimeout(5000);
  if (['appearance', 'feature-modules', 'subscription', 'data'].includes(guide)) {
    await id('account-menu-avatar').click();
    await id('account-menu-settings').click();
    await page.locator(`button[aria-controls="settings-group-${guide}"]`).click();
    await page.locator(`#settings-group-${guide}`).waitFor();
    return;
  }
  if (guide === 'list') {
    await page.getByRole('button', { name: en ? 'Create a list' : '新建清单', exact: true }).click();
    const dialog = id('category-create-dialog');
    await dialog.getByRole('textbox').fill(en ? 'Weekend trip' : '周末旅行');
    await dialog.getByRole('button', { name: en ? 'Color slot 5' : '色槽 5', exact: true }).click();
    return;
  }
  const input = id('capture-input');
  const title = en ? 'Review the design' : '审阅设计稿';
  await input.fill(en ? 'Review the design !1' : '明天 10:00 审阅设计稿 !1');
  if (guide === 'capture') return;
  await input.press('Enter');
  const row = page.locator('[data-testid^="task-title-"]').filter({ hasText: title });
  await row.waitFor();
  await row.click();
  if (en) {
    await id('task-detail-due-trigger').click();
    const picker = id('task-detail-popover');
    await picker.getByText('Tomorrow', { exact: true }).click();
    if (await picker.isVisible()) await page.keyboard.press('Escape');
    await id('task-detail-due-trigger').filter({ hasNotText: /^Due$/ }).waitFor();
  }
  if (guide === 'filter') {
    await id('filter-add').click();
    const dialog = id('filter-create-dialog');
    await dialog.getByRole('textbox').fill(en ? 'Due tomorrow' : '明天要做');
    await id('filter-add-condition').click();
    await id('filter-cond-1-dim').getByRole('combobox').click();
    await page.getByRole('option', { name: en ? 'Date' : '日期', exact: true }).click();
    await id('filter-cond-1-value').getByRole('combobox').click();
    await page.getByRole('option', { name: en ? 'Tomorrow' : '明天', exact: true }).click();
    await dialog.getByRole('status').filter({ hasText: en ? 'Matches: 1' : '匹配 1 项' }).waitFor();
    return;
  }
  if (guide === 'calendar') {
    await id('rail-view-calendar').click();
    await page.getByText(title, { exact: false }).first().waitFor();
    return;
  }
  await id('task-priority-select').selectOption('3');
  if (guide === 'priority') return;
  await id(`task-detail-${guide}-trigger`).click();
  await id('task-detail-popover').waitFor();
}

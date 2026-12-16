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

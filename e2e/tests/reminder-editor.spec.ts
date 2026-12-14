import { expect, test } from '@playwright/test';
import { addTask, openApp, rowFor, waitForBootSplashGone } from './helpers';

test('任务详情可设置、改期、投递、推迟、关闭及移除独立提醒', async ({ page }, info) => {
  const deliveries: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1470, height: 920 });
  await page.exposeFunction('countNotification', (id: string) => deliveries.push(id));
  await page.addInitScript(() => {
    localStorage.setItem('heyta.onboarded', '1');
    const w = window as any;
    w.webkit = { messageHandlers: { heytaReminder: {
      postMessage: async ({ method, args }: { method: string; args: string[] }) => {
        if (method === 'request') localStorage.setItem('test.permission', 'granted');
        if (method === 'show') {
          await w.countNotification(args[0]);
          return true;
        }
        return localStorage.getItem('test.permission') ?? 'default';
      },
    } } };
  });
  await page.clock.install({ time: new Date(2027, 1, 5, 9, 0, 0) });
  await openApp(page, '/?lang=zh-CN');
  await page.locator('.ht-sidebar').getByText('收集箱', { exact: true }).first().click();
  const title = '整理图册';
  await addTask(page, title);
  const byId = (id: string) => page.getByTestId(id);
  const row = rowFor(page, title);
  const pane = byId('detail-column').getByTestId('task-pane');
  const open = async () => {
    await row.getByText(title, { exact: true }).first().click();
    const bell = pane.getByTestId('task-detail-reminder-trigger');
    if ((await bell.getAttribute('aria-expanded')) !== 'true') await bell.click();
  };
  await open();
  await byId('reminder-custom').click();
  const time = byId('reminder-time');
  await time.fill('2027-02-04T10:10');
  await expect(byId('reminder-save')).toBeDisabled();
  await time.fill('2027-02-05T09:05');
  await byId('reminder-save').click();
  await byId('reminder-enable').click();
  await expect(byId('reminder-enable')).toHaveCount(0);
  const edit = pane.locator('[data-testid^="reminder-edit-"]');
  await edit.click();
  await expect(time).toHaveValue('2027-02-05T09:05');
  await time.fill('2027-02-05T09:10');
  await page.screenshot({ path: info.outputPath('edit.png'), animations: 'disabled' });
  await byId('reminder-save').click();
  await expect(edit).toContainText('9:10');
  await page.clock.fastForward('06:00');
  expect(deliveries).toHaveLength(0);
  await page.clock.fastForward('05:00');
  await expect.poll(() => deliveries.length).toBe(1);
  await expect(pane.locator('[data-testid^="reminder-phase-"]')).toContainText('已');
  await edit.click();
  await time.fill('2027-02-05T09:15');
  await byId('reminder-save').click();
  await page.clock.fastForward('05:00');
  await expect.poll(() => deliveries.length).toBe(2);
  await expect(pane.locator('[data-testid^="reminder-phase-"]')).toContainText('已');
  await page.reload();
  await waitForBootSplashGone(page);
  await page.locator('.ht-sidebar').getByText('收集箱', { exact: true }).first().click();
  await open();
  await expect(edit).toContainText('9:15');
  await edit.click();
  await time.fill('2027-02-05T09:30');
  await byId('reminder-save').click();
  await pane.locator('[data-testid^="reminder-snooze-"]').click();
  await expect(edit).toContainText('9:40');
  await pane.locator('[data-testid^="reminder-dismiss-"]').click();
  await expect(pane.locator('[data-testid^="reminder-snooze-"]')).toHaveCount(0);
  await page.clock.fastForward('30:00');
  expect(deliveries).toHaveLength(2);
  await pane.locator('[data-testid^="reminder-remove-"]').click();
  await expect(edit).toHaveCount(0);
  await expect(row.locator('[data-testid^="task-reminder-badge-"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

import { expect, test } from '@playwright/test';
import { openApp, rowFor, waitForBootSplashGone, switchTheme } from './helpers';

test('默认助手接收截图，直接创建任务，只在删除前确认', async ({ page }, info) => {
  const title = '准备周一的会议';
  const other = '打印会议资料';
  const requests: string[] = [];
  const errors: string[] = [];
  let taskId = '';
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    localStorage.setItem('heyta.onboarded', '1');
    localStorage.setItem('heyta.sync.credentials', JSON.stringify({
      baseUrl: 'https://heyta.waytofuture.cn', accountId: 'assistant-test',
      email: 'assistant@example.test', token: 'fixture-only',
    }));
  });
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return route.continue();
    if (url.pathname !== '/api/ai/managed/chat') return route.fulfill({ json: {} });
    requests.push(request.postData() ?? '');
    const call = (name: string, args: object) => ({
      role: 'assistant', content: null, tool_calls: [{
        type: 'function', id: 'call-' + requests.length, function: { name, arguments: JSON.stringify(args) },
      }],
    });
    const message = taskId ? call('trash_task', { taskId }) : requests.length === 1
      ? { role: 'assistant', content: null, tool_calls: [title, other].map((name, i) => ({
        ...call('create_task', { title: name }).tool_calls[0], id: 'task-' + i,
      })) } : { role: 'assistant', content: '已创建两条任务。' };
    return route.fulfill({ json: { choices: [{ message }] } });
  });
  await openApp(page, '/', 'accepted');
  const byId = (id: string) => page.getByTestId(id);
  const send = async (text: string) => {
    await byId('ai-assistant-input').fill(text);
    await byId('ai-assistant-send-button').click();
  };
  const input = byId('ai-assistant-input');
  const composer = page.locator('.ht-ai__composer');
  const single = await input.boundingBox();
  await input.fill('帮我整理一下周一的会议安排，把需要提前准备的资料和会后要跟进的事情分开列出来。');
  await expect.poll(async () => (await input.boundingBox())!.height).toBeGreaterThan(single!.height);
  await expect(input).toBeVisible();
  await expect(composer).toHaveCSS('box-shadow', 'none');
  await expect(composer).toHaveCSS('border-top-width', '0px');
  const rect = (await composer.boundingBox())!;
  const text = (await input.boundingBox())!;
  const buttons = (await byId('ai-assistant-send-button').boundingBox())!;
  expect(text.y - rect.y).toBeGreaterThanOrEqual(12);
  expect(Math.abs((text.x - rect.x) - (rect.x + rect.width - text.x - text.width))).toBeLessThan(2);
  expect(text.y + text.height).toBeLessThan(buttons.y);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('multiline.png') });
  const screenshot = await composer.screenshot();
  await byId('chat-attach-input').setInputFiles({
    name: 'shot.png', mimeType: 'image/png',
    buffer: screenshot,
  });
  await expect(byId('chat-attach-chip')).toBeVisible();
  await expect(byId('ai-assistant').locator('.ht-ai__title')).toHaveText('小黑');
  await expect(byId('ai-assistant').locator('[data-assistant-mark="xiaohei"]')).toBeVisible();
  await expect(composer.getByTestId('chat-attach-chip')).toBeVisible();
  await expect(composer.locator('img')).toHaveAccessibleName('shot.png');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('attachment.png') });
  await send('帮我导入图上的任务');
  await expect(byId('ai-assistant-disclosure')).toBeVisible();
  await expect(byId('ai-assistant')).not.toContainText(/端点|路由|多步循环|不同步|AI 可能出错/);
  expect(requests).toHaveLength(0);
  const sentImage = await byId('ai-chat-user-attachments').locator('img').boundingBox();
  const sentText = await byId('ai-chat-user').getByText('帮我导入图上的任务').boundingBox();
  expect(Math.abs(sentImage!.x + sentImage!.width - sentText!.x - sentText!.width)).toBeLessThan(2);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('consent.png') });
  await byId('ai-assistant-disclosure-close').click();
  await expect(input).toHaveValue('帮我导入图上的任务');
  await expect(composer.getByTestId('chat-attach-chip')).toBeVisible();
  expect(requests).toHaveLength(0);
  await byId('ai-assistant-send-button').click();
  await byId('ai-assistant-send').click();
  await expect.poll(() => requests[0]).toContain('image_url');
  const row = rowFor(page, title);
  await expect(row).toBeVisible();
  await expect(rowFor(page, other)).toBeVisible();
  await expect(byId('ai-chat-assistant').last()).toContainText('已创建两条任务。');
  expect(requests[1]).not.toContain('image_url');
  taskId = (await row.getAttribute('data-testid'))!.slice('task-item-'.length);
  await expect(byId('ai-chat-confirm')).toHaveCount(0);
  await expect(byId('ai-assistant-input')).toBeEnabled();
  await page.reload();
  await waitForBootSplashGone(page);
  await expect(row).toBeVisible();
  await send('删除刚才的第一条任务');
  await expect(byId('ai-chat-proposal')).toContainText('“' + title + '”将被删除。');
  await expect(row).toBeVisible();
  await expect(byId('ai-assistant').locator('.ht-ai__avatar, .ht-ai__ai-name')).toHaveCount(0);
  await expect(byId('ai-assistant-followups')).toHaveCount(0);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('deletion.png') });
  expect(requests.at(-1)).toContain('已创建两条任务。');
  await switchTheme(page, 'dark');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('dark.png') });
  await byId('ai-chat-dismiss').click();
  await expect(byId('ai-chat-confirm')).toHaveCount(0);
  await expect(row).toBeVisible();
  await send('删除这条任务');
  await expect(byId('ai-chat-confirm')).toBeVisible();
  const before = requests.length;
  await byId('ai-chat-confirm').click();
  await expect(row).toHaveCount(0);
  await expect(rowFor(page, other)).toHaveCount(1);
  await expect(byId('ai-chat-confirmed')).toHaveCount(1);
  expect(requests).toHaveLength(before);
  await byId('ai-assistant-expand').click();
  await input.fill('帮我把今天的任务按优先级排好，把需要等别人回复的单独列出来。明早的会议提前半小时提醒我。');
  await byId('chat-attach-input').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: screenshot });
  await expect(composer.locator('img')).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: info.outputPath('expanded.png') });
  await byId('chat-attach-remove-0').click();
  await input.fill('准备周报');
  await expect.poll(async () => (await input.boundingBox())!.height).toEqual(single!.height);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('single.png') });
  expect(errors).toEqual([]);
});

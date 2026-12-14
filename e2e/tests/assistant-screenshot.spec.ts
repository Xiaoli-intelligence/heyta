import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { openApp, switchTheme, waitForBootSplashGone } from './helpers';

const path = process.env.HEYTA_SCREEN_INPUT;
const ocr = process.env.HEYTA_SCREEN_OCR;
const reply = process.env.HEYTA_SCREEN_REPLY;
const prompt = process.env.HEYTA_SCREEN_PROMPT;

async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const { currentState } = await import('/src/lib/oplog.ts');
    const data = currentState();
    const live = (bucket: Record<string, any>) => Object.values(bucket).filter(x => x.deletedAt === undefined);
    const hm = (d: number) => new Date(d).getHours() * 60 + new Date(d).getMinutes();
    const tasks = live(data.tasks);
    return {
      tasks: tasks.length, titles: tasks.map(t => t.title),
      priorities: tasks.filter(t => t.priority === 2).length,
      tagged: tasks.filter(t => t.tagIds?.length).length,
      notes: tasks.filter(t => t.note?.length).length,
      inbox: tasks.filter(t => !t.projectId).length,
      related: tasks.every(t => (!t.projectId || !!data.projects[t.projectId]) &&
        (t.tagIds ?? []).every((id: string) => !!data.tags[id])),
      folders: live(data.projects).filter(p => !!data.projects[p.parentId]).length,
      colors: live(data.tags).filter(t => /^[1-5]$/.test(t.color)).length,
      tags: live(data.tags).length, projects: live(data.projects).length,
      reminders: live(data.reminders).map(r => hm(r.triggerAt)).sort((a, b) => a - b),
      due: live(data.reminders).every(r => data.tasks[r.taskId]?.dueDate === r.triggerAt),
      events: live(data.calendarEvents).map(e => [hm(e.start), hm(e.end)]).sort((a, b) => a[0] - b[0]),
    };
  });
}

async function installScreenHost(page: Page) {
  await page.addInitScript(() => {
    const host = window as any;
    host.webkit = { messageHandlers: { heytaRecognizeText: { postMessage: host.readOriginal } } };
    localStorage.setItem('heyta.onboarded', '1');
    localStorage.setItem('heyta.sync.credentials', JSON.stringify({
      baseUrl: 'https://heyta.waytofuture.cn', accountId: 'screen-test',
      email: 'fixture@example.test', token: 'fixture-only',
    }));
  });
}

// Synthetic OCR and an anonymous DeepSeek response keep this case runnable on non-Apple CI.
test('并排日期栏单发图片，撤销后可以重发', async ({ page }) => {
  const block = (text: string, x: number, y: number) => ({ x, y, text, w: 110, h: 18 });
  const words = [
    block('今天', 40, 30), block('明日', 550, 30),
    block('☐ 复盘', 55, 90), block('09:00-10:20', 230, 90), block('☐ 预约', 570, 90),
    block('12:00 AM', 55, 160), block('整理', 220, 160),
    block('12:00 PM – 1:15 PM', 575, 150), block('碰面', 790, 150),
  ];
  await page.exposeFunction('readOriginal', () => JSON.stringify(words));
  await installScreenHost(page);
  const requests: string[] = [];
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (['localhost', '127.0.0.1'].includes(url.hostname)) return route.continue();
    if (url.pathname !== '/api/ai/managed/chat') return route.fulfill({ json: {} });
    requests.push(req.postData() ?? '');
    const content = JSON.stringify([[1, 'task', 540, 620], [2, 'task', 0, null], [3, 'task', null, null], [4, 'event', 720, 795]]);
    return route.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
  });
  await openApp(page, '/', 'accepted');
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1000;
    canvas.height = 800;
    return canvas.toDataURL().split(',')[1]!;
  });
  for (const first of [true, false]) {
    await page.getByTestId('chat-attach-input').setInputFiles({
      name: 'board.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
    });
    await expect(page.getByTestId('chat-attach-chip')).toBeVisible();
    await page.getByTestId('ai-assistant-send-button').click();
    if (first) await page.getByTestId('ai-assistant-send').click();
    await expect.poll(() => snapshot(page)).toMatchObject({ tasks: 3, events: [[720, 795]] });
    if (first) {
      await page.getByTestId('ai-assistant-undo-ai').click();
      await expect.poll(() => snapshot(page)).toMatchObject({ tasks: 0, events: [] });
    }
  }
  expect(requests).toHaveLength(2);
  expect(requests.join('')).not.toMatch(/复盘|预约|碰面|image_url/);
});

// Private source files and recorded model responses stay outside the repository.
test('原图经系统识别与匿名规划，导入后再次发送不重复', async ({ page }, info) => {
  test.skip(!path || !ocr || !reply || !prompt, '使用本地参考图、识别程序和模型回执运行');
  test.setTimeout(80000);
  const source = readFileSync(path!);
  const received: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({ width: 1540, height: 1100 });
  await page.exposeFunction('readOriginal', (content: string) => {
    const file = Buffer.from(content, 'base64');
    expect(file.equals(source)).toBe(true);
    return execFileSync(ocr!, [], { input: file, encoding: 'utf8', timeout: 30000 });
  });
  await installScreenHost(page);
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return route.continue();
    if (url.pathname !== '/api/ai/managed/chat') return route.fulfill({ json: {} });
    const body = req.postDataJSON();
    received.push(body.messages.map((m: { content: string }) => m.content).join('\n'));
    if (body.tools?.length || req.postData()?.includes('image_url')) errors.push('unexpected outbound fields');
    return route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: readFileSync(reply!, 'utf8') } }] } });
  });
  await openApp(page, '/', 'accepted');
  const byId = (id: string) => page.getByTestId(id);
  const send = async () => {
    await byId('chat-attach-input').setInputFiles(path!);
    await expect(byId('chat-attach-chip')).toBeVisible();
    await expect(byId('ai-assistant-input')).toHaveValue('');
    await byId('ai-assistant-send-button').click();
  };
  await send();
  await expect(byId('ai-assistant-disclosure')).toBeVisible();
  expect(received).toHaveLength(0);
  await byId('ai-assistant-send').click();
  const receipt = byId('ai-chat-import');
  await expect(receipt).toHaveAccessibleName(/已导入 11 条任务、2 场日程.*3 个提醒/, { timeout: 35000 });
  await expect(receipt.locator('dd')).toHaveText(['11', '2', '3']);
  await expect(receipt.getByTestId('ai-assistant-undo-ai')).toBeVisible();
  await expect(byId('ai-chat-user-attachments').locator('img')).toBeVisible();
  expect(received).toEqual([readFileSync(prompt!, 'utf8').trim()]);
  const state = await snapshot(page);
  expect({ ...state, titles: undefined }).toMatchObject({
    tasks: 11, priorities: 3, tagged: 4, notes: 1, inbox: 2, related: true, folders: 2, colors: 7, tags: 7, projects: 5,
    reminders: [960, 1005, 1200], due: true, events: [[600, 660], [960, 1020]],
  });
  expect(state.titles).toContain('No Title');
  await page.locator('.ht-sidebar').getByText('今天', { exact: true }).first().click();
  await expect(byId('task-agenda-event')).toHaveCount(2);
  await expect(page.getByTestId('task-meta').filter({ hasText: '16:45' })).toHaveCount(1);
  const actions = page.getByTestId('projects-list').locator('summary').first();
  await actions.focus();
  await actions.press('Enter');
  await expect(actions.locator('..')).toHaveAttribute('open', '');
  await actions.press('Enter');
  await actions.blur();
  // 仅在取图时替换号码，不遮蔽整段备注，也不改动任务数据。
  await page.getByText(/\d{11}/).first().evaluate(node => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      text.nodeValue = text.nodeValue?.replace(/\d{11}/g, '•••••••••••') ?? '';
    }
  });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath('today.png'), animations: 'disabled' });
  const sidebar = page.locator('nav.ht-sidebar');
  await sidebar.screenshot({ path: info.outputPath('sidebar-light.png'), animations: 'disabled' });
  const projects = byId('projects-list');
  const toggle = projects.getByRole('button', { name: /收起「/ }).first();
  const counts = sidebar.locator('.ht-nav__count, [data-testid$="-count"]');
  const rightEdges = await counts.evaluateAll(nodes => nodes.filter(n => n.textContent?.trim()).map(n => n.getBoundingClientRect().right));
  expect(rightEdges.length).toBeGreaterThan(4);
  expect(Math.max(...rightEdges) - Math.min(...rightEdges)).toBeLessThan(2);
  await toggle.click({ timeout: 3500 });
  await expect(projects.locator('[data-kind="list"]')).toHaveCount(2);
  await projects.getByRole('button', { name: /展开「/ }).first().click();
  await expect(projects.locator('[data-kind="list"]')).toHaveCount(4);
  const child = projects.locator('[role="button"]:has([data-kind="list"])').first();
  await child.click();
  await expect(child).toHaveAttribute('aria-current', 'page');
  await switchTheme(page, 'dark');
  await page.mouse.move(0, 0);
  await sidebar.screenshot({ path: info.outputPath('sidebar-dark.png'), animations: 'disabled' });
  const handle = sidebar.locator('.ht-sidebar__resizer');
  const original = (await sidebar.boundingBox())!.width;
  for (let i = 0; i < 6; i++) await handle.press('ArrowLeft');
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeLessThan(original);
  const body = sidebar.locator('.ht-sidebar__body');
  await expect.poll(() => body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await handle.blur();
  await sidebar.screenshot({ path: info.outputPath('sidebar-narrow.png'), animations: 'disabled' });
  await page.reload();
  await waitForBootSplashGone(page);
  await expect(receipt.locator('dd')).toHaveText(['11', '2', '3']);
  await expect(byId('ai-chat-user-attachments').locator('img')).toHaveCount(0);
  await send();
  await expect(byId('ai-chat-assistant').last()).toContainText('已经导入过', { timeout: 35000 });
  expect(await snapshot(page)).toEqual(state);
  expect(errors).toEqual([]);
});

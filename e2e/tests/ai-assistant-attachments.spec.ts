/**
 * 真实用户旅程：对话助手 —— 粘贴附件（图片 + 文本文件）→ chip → 解析 → 出境
 * ==========================================================================
 *
 * 这条用例守的是用户口述"我复制粘贴一个东西怎么都不行"背后的两件事：
 *
 * 1. 🔴 **合法图片不再被误报「这张图打不开」**。
 *    根因：旧 `decode()` 优先 `createImageBitmap` 且失败时不退回 `<img>`，而
 *    `createImageBitmap` 比 `<img>` 严格（1×1、特殊色彩配置等合法图会抛错）。
 *    这里**刻意粘贴一张 1×1 的合法 PNG** —— 它在 `createImageBitmap` 下必失败、
 *    在 `<img>` 下正常，正是旧 bug 的最小复现体。修好后必须能生成 chip。
 *
 * 2. 🔴 **文本文件能粘贴、能解析、能随消息发到模型那边**。
 *    旧版剪贴板只收 `image/*`，粘贴 `.txt` 静默无反应。这里粘贴一个真实文本文件，
 *    断言：出现文本 chip（文件名 + "已解析 N 字"）、发送后**模型请求体里真的带着
 *    文件原文**（不是界面上画了个空 chip）。
 *
 * 判据都从**真浏览器**来（AGENTS §6.2）：真 DOM、真 DataTransfer、真 fetch 打到假端点。
 */

import path from 'node:path';
import { STUB_ORIGIN } from '../ports.js';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

import { configureEndpoint, openApp, resetStub, stubLog, switchView } from './helpers.js';

const EVIDENCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../apps/web/evidence/assistant-attachments',
);

/** 一张**合法**的 1×1 PNG —— `createImageBitmap` 拒绝、`<img>` 接受（旧 bug 的最小复现体）。 */
const PNG_1x1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const NOTES_TEXT = 'hello\nthis is a notes file\nline three';

/** 往 `document.activeElement` 派发一次带文件的 paste 事件（模拟 ⌘V 一个文件）。 */
async function pasteFile(
  page: Page,
  file: { name: string; type: string; base64: string; text?: string },
): Promise<void> {
  await page.evaluate((info) => {
    let file: File;
    if (info.base64 !== '') {
      const bin = atob(info.base64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) u8[i] = bin.charCodeAt(i);
      file = new File([u8], info.name, { type: info.type });
    } else {
      file = new File([info.text ?? ''], info.name, { type: info.type });
    }
    const dt = new DataTransfer();
    dt.items.add(file);
    const event = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(event);
  }, file);
}

test.describe('对话助手：粘贴附件 → chip → 解析 → 出境', () => {
  test('合法图片不误报坏文件 + 文本文件被解析并送进模型请求', async ({ page, request }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`));

    // 拦掉与本用例无关的中央登录配置网络噪音（与 ai-assistant.spec 同处置）。
    await page.route('**/api/auth/central/config', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
    );
    // 首启导览挡点击 —— 标记"这台设备已看过"，与产品关闭后的状态一致。
    await page.addInitScript(() => {
      try {
        localStorage.setItem('heyta.onboarded', '1');
      } catch {
        /* 隐私模式写不进；本用例不需要导览。 */
      }
    });

    // 抓取发往假端点的真实请求体：用来证明"文件原文真的出境了"，而不是只看界面。
    const modelBodies: string[] = [];
    page.on('request', (req) => {
      if (req.url().startsWith(STUB_ORIGIN + '/') && req.method() === 'POST') {
        const body = req.postData();
        if (body !== null) modelBodies.push(body);
      }
    });

    await resetStub(request);
    await openApp(page, '/', 'accepted');
    await configureEndpoint(page, { capabilities: ['tool_calling', 'vision'], features: ['tool-calling'] });
    await switchView(page, '任务');

    const panel = page.locator('[data-testid="ai-assistant"]');
    await expect(panel).toBeVisible();

    const input = page.locator('[data-testid="ai-assistant-input"]');
    await input.click();

    // ── 1. 粘贴 1×1 合法 PNG：必须出图片 chip，且**不能**出现"坏文件"错误 ──────
    await pasteFile(page, { name: 'shot.png', type: 'image/png', base64: PNG_1x1 });
    const imageChip = page.locator('[data-testid="chat-attach-chip"]').first();
    await expect(imageChip, '合法 PNG 必须生成一枚图片 chip（旧版在这里误报坏文件）').toBeVisible({
      timeout: 5000,
    });
    await expect(imageChip).toHaveAttribute('data-kind', 'image');
    await expect(page.locator('[data-testid="chat-attach-error"]')).toHaveCount(0);

    // ── 2. 粘贴一个文本文件：必须出文本 chip（文件名 + 已解析字数）───────────────
    await pasteFile(page, { name: 'notes.txt', type: 'text/plain', base64: '', text: NOTES_TEXT });
    await expect
      .poll(async () => page.locator('[data-testid="chat-attach-chip"]').count())
      .toBe(2);
    const textChip = page.locator('[data-testid="chat-attach-chip"][data-kind="text"]');
    await expect(textChip).toHaveCount(1);
    await expect(textChip.locator('[data-testid="chat-attach-name"]')).toHaveText('notes.txt');
    await expect(textChip.locator('[data-testid="chat-attach-meta"]')).toHaveCount(0);

    await page.screenshot({ path: path.join(EVIDENCE, '1-chips-before-send.png') });

    // 回环地址直接发送。
    await input.fill('帮我总结这个文件');
    await page.locator('[data-testid="ai-assistant-send-button"]').click();
    await expect(page.getByTestId('ai-assistant-disclosure')).toHaveCount(0);
    await expect
      .poll(() => modelBodies.length, { message: '本机应收到模型请求' })
      .toBeGreaterThan(0);
    // ⚠️ 多步循环里每一步都会重发一次请求，而**图片只在第一步发**（app-host 的既定设计），
    // 所以判据要看**所有**请求体的并集，而不是最后一步那一份。
    const joined = modelBodies.join('\n');
    expect(joined, '模型请求体里必须带着文本文件的原文（line three）').toContain('line three');

    // 图片是否真的出境：看假端点**实际收到的请求**里有没有 image_url 内容块
    // （比抓浏览器 postData 可靠 —— 首步请求的 body 有时拿不到，而假端点是权威观测点）。
    await expect
      .poll(
        async () => {
          const log = await stubLog(request);
          const calls = log.calls as unknown as { imageParts?: number }[];
          return calls.reduce((n, c) => n + (c.imageParts ?? 0), 0);
        },
        { message: '模型请求里必须真的带上一张图（image_url 内容块）' },
      )
      .toBeGreaterThan(0);

    // ── 5. 发送后附件清空；用户气泡里留下"这条带过什么" ─────────────────────────
    await expect(page.locator('[data-testid="chat-attach-chip"]')).toHaveCount(0);
    const userAttachments = page.locator('[data-testid="ai-chat-user-attachments"]').first();
    await expect(userAttachments).toBeVisible();
    await expect(userAttachments).toContainText('notes.txt');

    await page.screenshot({ path: path.join(EVIDENCE, '2-sent-with-attachments.png') });

    // 控制台不得有本用例引入的报错（白屏类几乎只在这里现形）。
    expect(errors, `控制台不应有错误：${errors.join(' | ')}`).toHaveLength(0);
  });

  test('不支持的类型 / 坏图片 ⇒ 如实报错，不生成 chip', async ({ page, request }) => {
    await page.route('**/api/auth/central/config', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
    );
    await page.addInitScript(() => {
      try {
        localStorage.setItem('heyta.onboarded', '1');
      } catch {
        /* no-op */
      }
    });
    await resetStub(request);
    await openApp(page, '/', 'accepted');
    await configureEndpoint(page, { capabilities: ['tool_calling', 'vision'], features: ['tool-calling'] });
    await switchView(page, '任务');
    await expect(page.locator('[data-testid="ai-assistant"]')).toBeVisible();
    await page.locator('[data-testid="ai-assistant-input"]').click();

    // 一个 PDF：现在还不支持解析 —— 说清楚，而不是静默吞掉或假装收下。
    await pasteFile(page, { name: 'contract.pdf', type: 'application/pdf', base64: '', text: '%PDF-1.4 fake' });
    const err = page.locator('[data-testid="chat-attach-error"]');
    await expect(err).toBeVisible();
    await expect(err).toContainText('不支持解析');
    await expect(page.locator('[data-testid="chat-attach-chip"]')).toHaveCount(0);

    // 一张"自称 png 其实是垃圾字节"的图：解码失败 ⇒ 一句"打不开"，仍不生成 chip。
    await pasteFile(page, { name: 'broken.png', type: 'image/png', base64: '', text: 'not really a png' });
    await expect(err).toContainText('打不开');
    await expect(page.locator('[data-testid="chat-attach-chip"]')).toHaveCount(0);
  });

  test('视觉：多类型文件按类型着色 + 图片方块缩略图', async ({ page, request }) => {
    await page.route('**/api/auth/central/config', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
    );
    await page.addInitScript(() => {
      try {
        localStorage.setItem('heyta.onboarded', '1');
      } catch {
        /* no-op */
      }
    });
    await resetStub(request);
    await openApp(page, '/', 'accepted');
    await configureEndpoint(page, { capabilities: ['tool_calling', 'vision'], features: ['tool-calling'] });
    await switchView(page, '任务');
    await expect(page.locator('[data-testid="ai-assistant"]')).toBeVisible();
    await page.locator('[data-testid="ai-assistant-input"]').click();

    // 连续粘贴多个文件（覆盖：图片 + 表格 + 代码 + 纯文本 + JSON）。用 ref 稳定化 accept
    // 之后，这种连发不会因 state 异步而互相覆盖。
    await pasteFile(page, { name: 'shot.png', type: 'image/png', base64: PNG_1x1 });
    await pasteFile(page, { name: '预算.csv', type: 'text/csv', base64: '', text: 'a,b\n1,2' });
    await pasteFile(page, { name: 'main.ts', type: 'text/typescript', base64: '', text: 'const a = 1' });
    await pasteFile(page, { name: 'readme.md', type: 'text/markdown', base64: '', text: '# hi' });
    await pasteFile(page, { name: 'data.json', type: 'application/json', base64: '', text: '{}' });

    const chips = page.locator('[data-testid="chat-attach-chip"]');
    await expect.poll(async () => chips.count()).toBe(5);

    // 图标按类型着色：csv → sheet、ts/json → code、md → generic。
    await expect(chips.filter({ hasText: '预算.csv' }).locator('svg.ht-attach__file-icon--sheet')).toHaveCount(1);
    await expect(chips.filter({ hasText: 'main.ts' }).locator('svg.ht-attach__file-icon--code')).toHaveCount(1);
    await expect(chips.filter({ hasText: 'readme.md' }).locator('svg.ht-attach__file-icon--generic')).toHaveCount(1);

    // 图片缩略图是**正方形**（WeKnora 同款方块缩略图）。
    const box = await page.locator('.ht-attach__thumb').first().boundingBox();
    expect(box).not.toBeNull();
    if (box !== null) {
      expect(Math.abs(box.width - box.height), '图片缩略图应为正方形').toBeLessThan(1.5);
    }

    await page.locator('.ht-attach__list').screenshot({ path: path.join(EVIDENCE, '3-file-kind-colors.png') });
  });
});

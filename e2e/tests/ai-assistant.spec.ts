/**
 * 真实用户旅程：对话式助手（W12 / ADR-0045）
 * =============================================
 *
 * 这条用例补的是"jsdom 全绿但浏览器里点不动"的那一类洞（AGENTS §6.2 规定一）：
 * 面板的单测挂的是假 `fetch` 与假宿主，而这里从**空白浏览器状态**开始，
 * 全部点真界面 —— 真 DOM、真 IndexedDB、真 op-log、真 `fetch` 打到假端点。
 *
 * 本机直发、工具多步结果和设置相互独立。托管首次同意由 assistant-friction.spec.ts 验证。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

import {
  addTask,
  configureEndpoint,
  expectNoStubCall,
  openApp,
  resetStub,
  rowFor,
  expectStubCount,
  selectSettingsSection,
  switchTheme,
  switchView,
  waitForStubCalls,
} from './helpers.js';

/**
 * 证据目录用**绝对路径**，不用相对串。
 *
 * ⚠️ 第一版写的是 `'../../apps/web/evidence/assistant'`，跑完**测试是绿的、图却不在仓库里** ——
 * Playwright 的 `screenshot.path` 按它自己的根解析，那个 `../..` 落到了仓库外。
 * "用例通过但证据不存在"是最坏的一种绿：判据说拍了照，磁盘上什么都没有。
 */
const EVIDENCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../apps/web/evidence/assistant',
);

/** 抓控制台错误：白屏的根因几乎只在这里现形（§6.2 规定一第 3 条）。 */
function captureConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${String(error)}`);
  });
  return errors;
}

test.describe('对话助手：真浏览器端到端旅程', () => {
  test('本机直发 → 多步读循环 → 新会话直发 → 设置面只有披露', async ({ page, request }) => {
    const errors = captureConsole(page);
    await resetStub(request);
    /**
     * 拦掉"中央登录配置"那一发外部请求。
     *
     * ⚠️ 它是**环境噪音**：这台机器上 `heyta.waytofuture.cn` 的 CORS 头不回
     * `Access-Control-Allow-Origin`，于是末尾那句"控制台必须干净"会红 ——
     * 而红的东西与本用例测的行为无关（实测过：同一份代码，网络好时绿、断网时红）。
     * 与 `ai-assistant-stream.spec.ts` / `auth-simple-ux.spec.ts` 同一处置。
     */
    await page.route('**/api/auth/central/config', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
    );
    await openApp(page, '/', 'accepted');

    await configureEndpoint(page, {
      capabilities: ['tool_calling'],
      features: ['tool-calling'],
    });
    await switchView(page, '任务');
    await addTask(page, '写周报');

    // ══ 1. 面板在任务视图里，且**没有**权限档控件（ADR-0082）═══════════
    const panel = page.locator('[data-testid="ai-assistant"]');
    await expect(panel).toBeVisible();
    await expect(page.locator('[data-testid="ai-agent-surface"]')).toBeVisible();
    await expect(page.locator('[data-testid="ai-tool-run"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="ai-assistant-tier"]')).toHaveCount(0);
    await expect(page.getByTestId('ai-assistant-tier-select')).toHaveCount(0);
    await expect(page.locator('[data-testid="ai-assistant-disclaimer"]')).toHaveCount(0);

    // ══ 1b. 🔴 规则本机就答得出的那一句：**不弹披露**，而且一个请求都不发 ══
    //    这是"规则先跑"那条短路在真浏览器里的对应物。单测能证明接线通了，但
    //    "披露承诺了一次不会发生的出境"这种谎，只有在真浏览器里连点带看图才抓得住：
    //    界面要求用户批准"这句话要离开本机"、用户批准了、然后什么都没出去。
    await page.locator('[data-testid="ai-assistant-input"]').fill('今天有什么任务');
    await page.locator('[data-testid="ai-assistant-send-button"]').click();
    await expect(page.locator('[data-testid="ai-assistant-disclosure"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="ai-chat-assistant"]').last()).toContainText(
      '没有符合条件的内容。',
    );
    await expectNoStubCall(request);

    // 回环地址不需要远程服务授权。
    await page.getByTestId('ai-assistant-input').fill('随便说点什么吧');
    await page.getByTestId('ai-assistant-send-button').click();
    await expect(page.getByTestId('ai-assistant-disclosure')).toHaveCount(0);
    const two = await waitForStubCalls(request, 2);
    expect(two.calls[0]?.feature, '助手走的是 tool-calling 那条路由').toBe('assistant');
    expect(two.calls[0]?.hasToolResult, '第一步之前不该有工具结果').toBe(false);
    expect(two.calls[1]?.hasToolResult, '🔴 第二步必须带着工具结果回去').toBe(true);
    expect(two.calls[1]?.toolStep).toBe(1);

    const answer = page.locator('[data-testid="ai-chat-assistant"]').last();
    await expect(answer).toContainText('假端点收到 1 条工具结果');
    await expect(page.locator('[data-testid="ai-chat-trace"]').last()).toContainText('1');
    await page.screenshot({ path: `${EVIDENCE}/2-chat.png`, fullPage: true });

    // ══ 3a2. 🔴 法定显式标识（《标识办法》+ GB 45438-2025）：先截图，再断言
    //     （AGENTS §6.2 规定一：失败时也要有图）。这一句说的是"这段话是谁写的"，
    //     与来源标签（数据去了哪台机器）不是同一件事。
    await page.screenshot({ path: 'test-results/ai-explicit-label-assistant.png' });
    await expect(
      page.locator('[data-testid^="ai-chat-generated-"]').last(),
    ).toHaveText('AI 生成合成内容');

    // ══ 3b. 暗色主题（AGENTS §5「不测暗色主题就交付」是列出来的错）══════
    // 气泡的底色与描边全走 token，暗色下 `--ht-color-primary-subtle` 是半透明蓝、
    // `--ht-color-surface` 是近黑 —— 只看代码判断不了"角色还分得出来"，必须看图。
    await switchTheme(page, 'dark');
    await page.screenshot({ path: `${EVIDENCE}/2b-chat-dark.png`, fullPage: true });
    // 🔴 显式标识的底与字都在暗色下换值（primary-subtle 是半透明蓝），单独取一张。
    await page
      .locator('[data-testid^="ai-chat-generated-"]')
      .last()
      .screenshot({ path: 'test-results/ai-explicit-label-assistant-dark.png' });
    await switchTheme(page, 'light');

    // ══ 4. 同一段会话不再重复拦 ════════════════════════════════════════
    await page.locator('[data-testid="ai-assistant-input"]').fill('再说一遍');
    await page.locator('[data-testid="ai-assistant-send-button"]').click();
    await expect(page.locator('[data-testid="ai-assistant-disclosure"]')).toHaveCount(0);
    const four = await waitForStubCalls(request, 4);
    expect(four.count).toBe(4);

    // 新会话仍然直发。
    const newSession = page.getByTestId('ai-assistant-new-session');
    if (!await newSession.isVisible()) {
      const historyToggle = page.getByTestId('ai-assistant-history-toggle');
      await historyToggle.click();
      await page.getByTestId('ai-assistant-history-close').click();
      await expect(historyToggle).toBeFocused();
      await historyToggle.click();
      await page.keyboard.press('Escape');
      await expect(historyToggle).toHaveAttribute('aria-expanded', 'false');
      await historyToggle.click();
    }
    await newSession.click();
    const historyToggle = page.getByTestId('ai-assistant-history-toggle');
    await expect(historyToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('ai-assistant-input')).toBeFocused();
    await expect(page.locator('[data-testid="ai-assistant-transcript"]')).toHaveCount(0);
    await page.locator('[data-testid="ai-assistant-input"]').fill('第三句');
    await page.locator('[data-testid="ai-assistant-send-button"]').click();
    await expect(page.locator('[data-testid="ai-assistant-disclosure"]')).toHaveCount(0);

    // ══ 6. 设置里的助手那一块：只有出境披露，没有权限档（ADR-0082）══════════
    await switchView(page, '设置');
    await selectSettingsSection(page, 'ai');
    const section = page.locator('[data-testid="ai-assistant-section"]');
    await expect(section).toBeVisible();
    await expect(section.locator('[data-testid="assistant-tier-group"]')).toHaveCount(0);
    await expect(section.locator('input[name="assistant-tier"]')).toHaveCount(0);
    // 披露默认**收起**（一堵 30 个工具名的墙等于没披露），展开之后三件套齐全。
    const settingsDisclosure = section.locator('[data-testid="assistant-disclosure"]');
    await expect(settingsDisclosure).not.toHaveAttribute('open', '');
    await section.locator('[data-testid="assistant-egress-title"]').click();
    await expect(settingsDisclosure).toHaveAttribute('open', '');
    await expect(section.locator('[data-testid="assistant-egress-fields"]')).not.toBeEmpty();
    await expect(section.locator('[data-testid="assistant-tools"]')).toContainText('create_task');
    await expect(section.locator('[data-testid="assistant-limits"]')).not.toBeEmpty();
    /* 🔴 证据必须**拍到被断言的那一块**。`.ht-sheet` 自带 `overflow-y: auto`，
       而 `fullPage` 拍不进滚动容器（它扩的是文档高度，不是滚动容器的视口）——
       所以不先滚到位，这张"披露证据"里根本没有那几行，只有浮层第一屏。
       断言过 ≠ 证据里有：证据是给人看的那一张。 */
    await section.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${EVIDENCE}/3-settings-assistant-expanded.png`, fullPage: true });
    // 收起再拍一张：这是用户**打开设置页时**看到的那一屏，也是"没有权限档"的证据。
    await section.locator('[data-testid="assistant-egress-title"]').click();
    await expect(settingsDisclosure).not.toHaveAttribute('open', '');
    await section.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${EVIDENCE}/3-settings-assistant.png`, fullPage: true });

    // ══ 7. 🔴 助手与入站本机 API 是两张表（ADR-0035 / ADR-0045 §2.2）════════
    // 入站那张表在 `localApi.enabled` 之前**根本不渲染** —— 所以先把它打开。
    await page.locator('#local-api-enabled').check();
    const createTaskGrant = page.locator('input[aria-label="create_task"]');
    await expect(createTaskGrant).toBeVisible();
    // 助手不设逐工具授权，所以外部程序这张表默认仍是**全关** —— 它不会因为
    // 对话里跑过写入就跟着变。
    await expect(createTaskGrant).not.toBeChecked();
    await createTaskGrant.check();
    // 反过来：给外部程序开一个工具，助手的设置面不会多出一个开关。
    await expect(section.locator('input[name="assistant-tier"]')).toHaveCount(0);

    expect(errors, `控制台不该有错误：\n${errors.join('\n')}`).toEqual([]);
  });
});


test('小黑使用本机模型直接创建一次，刷新不重复', async ({ page, request }) => {
  await resetStub(request);
  await openApp(page, '/', 'accepted');
  await configureEndpoint(page, { capabilities: ['tool_calling'], features: ['tool-calling'] });
  await switchView(page, '任务');
  const title = '整理下一周的计划';
  await page.getByTestId('ai-assistant-input').fill(`新建任务：${title}`);
  await page.getByTestId('ai-assistant-send-button').click();
  await expect(page.getByTestId('ai-assistant-disclosure')).toHaveCount(0);
  await expect(page.getByTestId('ai-chat-assistant').last()).toBeVisible();
  await expect(page.getByTestId('ai-chat-confirm')).toHaveCount(0);
  await expect(rowFor(page, title)).toHaveCount(1);
  const calls = await waitForStubCalls(request, 1);
  await page.screenshot({ path: `${EVIDENCE}/execute-created.png` });
  await page.reload();
  await expect(rowFor(page, title)).toHaveCount(1);
  await expectStubCount(request, calls.count);
});

/**
 * 真实浏览器用户旅程的公共步骤。
 * ==================================
 *
 * 这个文件里**没有一处 mock**：所有动作都是真的点击、真的输入、真的渲染，
 * 判定"真的发出了模型请求"靠读假端点的 `GET /__requests`
 * （见 `../stub-provider.mjs` 的文件头）。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * ## 🔴 配置端点为什么走这一串点击
 *
 * 出厂配置是**四道闸全关 + 零端点 + 零路由**（见 `aiStore.ts` 的
 * `defaultAiSettings()`）。所以任何一个功能要能用，用户必须自己在
 * 设置界面里走完这串动作。这些步骤与 jsdom 版旅程
 * （`apps/web/tests/journey-ai-memory.integration.spec.tsx` 的
 * `configureAiThroughUi`）**逐字对应**，只是换成真浏览器 API。
 *
 * ## 🔴 selector 全部来自源码，不是猜的
 *
 * - 开关 / 能力 / 密钥：`apps/web/src/features/settings/AiSettings.tsx`
 * - 功能路由 chip：同上，`data-testid="feature-<feature>"` 那一行里的按钮
 * - 各功能的入口与面板：`apps/web/src/features/ai/Ai*.tsx`
 *
 * ## ⚠️ 回环端点不需要"授权数据出境"
 *
 * 假端点在 `127.0.0.1`，而 `classifyDestination()` 把回环地址判为 `none`
 * （`packages/ai/src/supply.ts`）—— 也就是"数据不出设备"，于是
 * `consent-<feature>` 那一块**根本不会渲染**。helper 里做了兼容：
 * 出现了才点。这也意味着**远端授权链路在本套件里验不到**，见测试报告。
 */

import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { installMissingProducerShims } from './shims';
import { STUB_ORIGIN } from '../ports';

/**
 * 假端点的来源。**端口只有一个所有者**（`e2e/ports.ts`）—— 这里只再导出，不再抄第二遍：
 * 抄一份字面量就意味着"换槽"要改 8 个文件，而漏改的那几处不会报错，只会连到别人那棵树（traps #358）。
 */
export { STUB_ORIGIN };

/** 填进"地址"输入框的值。OpenAI 兼容 base，provider 会拼 `/chat/completions`。 */
export const STUB_ENDPOINT = `${STUB_ORIGIN}/v1`;

/** 填进"模型"输入框的值。假端点不校验模型名，只要求非空。 */
export const STUB_MODEL = 'stub-model';

/** 能力词表（与 `AiCapability` 一致）。 */
export const CAP_STRUCTURED_OUTPUT = 'structured_output';
export const CAP_LONG_CONTEXT = 'long_context';

export interface StubCall {
  readonly feature: string;
  readonly systemHead: string;
  /**
   * 🔴 只有对话助手那条旅程用得上：**这一次请求里有没有 `role:'tool'` 的结果**。
   *
   * 它是"多步循环真的把观察回送给了模型"的浏览器级证据。界面上写着
   * "用了 1 步工具"而请求体里什么都没有 —— 只有这个字段能区分这两种情况。
   */
  readonly hasToolResult?: boolean;
  /** 这一次请求里带着几条工具结果（`role:'tool'` 的消息数）。 */
  readonly toolStep?: number;
}

export interface StubLog {
  readonly count: number;
  readonly calls: readonly StubCall[];
}

/**
 * 清零假端点的调用计数。
 *
 * 🔴 **每条用例开头都必须调** —— 计数存在假端点进程里，而那个进程
 * 整个测试运行只启动一次，所以它是**跨用例共享**的。
 */
/**
 * `/__reset` 的另一半：**要不要按 SSE 回**。
 *
 * 默认关（回整份 JSON）—— 共用这个桩的用例十几条，把所有人都换成流式
 * 会让"某条断言变化"无法归因。要测流式的用例自己声明。
 */
export async function resetStub(
  request: APIRequestContext,
  options: { readonly stream?: boolean; readonly hold?: boolean } = {},
): Promise<void> {
  const params = new URLSearchParams();
  if (options.stream === true) params.set('stream', '1');
  if (options.hold === true) params.set('hold', '1');
  const query = params.toString() === '' ? '' : `?${params.toString()}`;
  const res = await request.get(`${STUB_ORIGIN}/__reset${query}`);
  expect(res.ok(), '假端点的 /__reset 应该可用').toBe(true);
}

/** 控制假端点的响应屏障；用它等待真实请求进入飞行态，不用 sleep 猜竞态。 */
export async function setStubBarrier(
  request: APIRequestContext,
  action: 'hold' | 'release' | 'reset',
): Promise<{ readonly held: boolean; readonly pending: number }> {
  const res = await request.get(`${STUB_ORIGIN}/__barrier/${action}`);
  expect(res.ok(), `假端点的 /__barrier/${action} 应该可用`).toBe(true);
  return (await res.json()) as { readonly held: boolean; readonly pending: number };
}

export async function stubLog(request: APIRequestContext): Promise<StubLog> {
  const res = await request.get(`${STUB_ORIGIN}/__requests`);
  expect(res.ok(), '假端点的 /__requests 应该可用').toBe(true);
  return (await res.json()) as StubLog;
}

/** 轮询等到假端点累计收到 n 次调用，并返回那一刻的调用列表。 */
export async function waitForStubCalls(
  request: APIRequestContext,
  n: number,
): Promise<StubLog> {
  await expect
    .poll(async () => (await stubLog(request)).count, {
      message: `假端点应该累计收到 ${String(n)} 次调用`,
    })
    .toBe(n);
  return stubLog(request);
}

/** 断言假端点**一次调用都没收到**。用于"不该发请求"的反向旅程。 */
export async function expectNoStubCall(request: APIRequestContext): Promise<void> {
  const log = await stubLog(request);
  expect(
    log.count,
    `不应该发出任何模型请求，实际收到：${JSON.stringify(log.calls)}`,
  ).toBe(0);
}

/** 断言假端点累计收到 n 次调用（不多不少）。 */
export async function expectStubCount(
  request: APIRequestContext,
  n: number,
): Promise<void> {
  const log = await stubLog(request);
  expect(
    log.count,
    `假端点应该累计收到 ${String(n)} 次调用，实际：${JSON.stringify(log.calls)}`,
  ).toBe(n);
}

/**
 * 打开真应用，并等到输入框真的可见（白屏不算通过）。
 *
 * 🔴 先装**缺失生产者的垫片**（见 `shims.ts`）：这一支上有三个静态导入
 * 指向尚未落地的导出，一个名字不存在就整张模块图不求值 —— 症状是
 * `<body>` 全空、所有用例在"等添加任务的输入框"那一刻超时。
 * 垫片只满足"名字存在"，**一调用就抛**；生产者落地后它自动失效。
 */
/**
 * 把**全部功能模块**打开（写进设备本地偏好，`shell/modules.ts` 读它）。
 *
 * 🔴 为什么 e2e 默认走"全功能"配置：
 * 2026-09-29 加了「功能模块」开关，**番茄钟/成长/便签默认是关的、不进 DOM**。
 * 而这一套 e2e 的主线是"**每个视图都渲染得出来、且不白屏**" ——
 * 它需要所有视图都在。逐个用例去设置页点开关会把每条测试都变成交互脚本，
 * 而这里要验的是**视图本身**，不是开关。
 *
 * ⚠️ 所以「默认只有 6 个」这件事**必须由另一条专门的用例钉住**
 *（`motivation.spec.ts` 里那条"默认 rail"），否则它会在这套"全功能"配置下**永远测不到**。
 */
export async function enableAllModules(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // 存的是**显式覆盖**（见 modules.ts 的 `saveEnabledModules`）。
    window.localStorage.setItem(
      'heyta.shell.modules',
      JSON.stringify({
        quadrant: true,
        habits: true,
        timeline: true,
        focus: true,
        growth: true,
        notes: true,
        // W5 加的模块。**默认关**（`modules.ts` 的 `defaultOn: false`），而"关掉就不进 DOM"
        // 由 `motivation.spec.ts` 那条"默认 rail 只有 7 个 tab"独立钉住 —— 它不走这里。
        countdown: true,
      }),
    );
  });
}

/**
 * 首启隐私同意面板的真实出路。
 *
 * 🔴 **为什么这件事必须住在 `openApp` 里，而不是每条用例自己写一遍**：
 * 面板（`apps/web/src/features/privacy/PrivacyConsentSheet.tsx`）以 `role="presentation"`
 * 的遮罩盖住整棵 `main.ht-main`，而它的渲染条件是 `shouldAskOnFirstLaunch()`
 * = `privacyConsent.undecided()` —— Playwright 每条用例都是**全新的浏览器上下文**，
 * 于是每一轮启动都是"没问过的设备"。不做完这一步，后面**任何一次点击**都会
 * 卡在 actionability 上直到测试超时，而症状写的是
 * "`<div role="presentation">…` intercepts pointer events"，
 * 看起来像界面坏了（2026-10-02 实测：`pnpm verify:legal-links` 五条全部 120 秒红在这一句）。
 *
 * ⚠️ 这里**真点按钮**，不往 `localStorage` 塞记录：
 * 塞记录要把 `{decision, decidedAt}` 的形状抄一份到测试里，而那份抄件的唯一事实源在
 * `packages/app-host/src/privacy-consent.ts`（抄件一定会漂）；更坏的是形状一漂移，
 * 闸门按 fail-closed 判"没同意"，遮罩照旧，测试就退化成"永远在等一个不会来的点击"。
 * 点按钮只依赖 testID —— 那是界面自己的契约，`privacy-consent-zero-egress.spec.ts`
 * 也在断言它存在。
 *
 * 🔴 默认取 **`local-only`（最小承诺）**，而不是"顺手全同意"：
 * 这一套件的绝大多数判据只看本机界面，不碰网络；让共享入口默认替用户同意，
 * 等于把"我们尊重这个决定"变成"我们其实不在乎"——正是 `privacy-consent.ts`
 * 文件头列为 fail-closed 的那一侧。需要出门的旅程（假端点收调用、管理台拉数据、
 * 真服务端同步）**在自己的用例里显式传 `accepted`**，于是"这条旅程要出门"
 * 是一行写在调用点上的事实，而不是共享层里的默认值。
 *
 * ⚠️ **必须"等"它，不能"看一眼在不在"**（2026-10-02 实测）：面板是挂载之后的
 * `useEffect` 打开的，比 `goto` 的 load 事件晚。第一版这里写的是
 * `if (!(await dialog.isVisible())) return;` —— 那条**恒为假**，于是三条
 * `account-menu` 用例照旧红在 `div[role="presentation"] … intercepts pointer events`，
 * 而失败截图里面板明明白白开着。探针跑在了挂载前面（§7 元规则 1）。
 *
 * ⚠️ 代价：已经做完决定的上下文（同一浏览器里第二次 `openApp`）要等满这段
 * 超时才继续。5 秒 × 少数几条，比"面板出现得慢一点就整条套件卡死"便宜。
 */
export async function decidePrivacyConsent(
  page: Page,
  decision: 'accepted' | 'local-only' = 'local-only',
): Promise<void> {
  const dialog = page.getByTestId('privacy-consent-dialog');
  const shown = await dialog
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(() => true)
    .catch(() => false);

  if (!shown) return;
  await page
    .getByTestId(decision === 'accepted' ? 'privacy-consent-accept' : 'privacy-consent-local-only')
    .click();
  await expect(dialog, '作出决定之后，同意面板必须关掉').toHaveCount(0);
}

/**
 * 把界面钉在**中文**（写进本机的语言偏好 = 解析链的第 1 层）。
 *
 * 🔴 为什么这一句必须住在共享入口里：2026-10-01 的语言解析链把
 * "系统语言" 放进了第 3 层（`apps/web/src/lib/locale.ts`，产品拍板），于是
 * Playwright 默认的 `en-US` 浏览器语言**会决定界面语言**。而这套判据的
 * 定位符与断言全是中文（`添加任务` 的 placeholder、`登录 / 注册`、`退出登录`）。
 * 2026-10-02 实测：`account-menu.spec.ts` 三条全红，红在
 * `waiting for input[placeholder^="添加任务"]` **元素根本不存在** ——
 * 截图里应用渲染得好好的，只是整片是英文。症状长得像"界面坏了"，
 * 实际是**探针跟着浏览器语言漂**（§7 元规则 1）。
 *
 * ⚠️ 这不是"替用户伪造状态"：写 `heyta.locale` 就是产品里"用户明确选过中文"
 * 的那个状态（第 1 层，胜过 `?lang=` 与系统语言）。真正测语言协商的是
 * `language-first-launch.spec.ts`，它**不走** `openApp`。
 *
 * ⚠️ 键名是从 `locale.ts` 的 `STORAGE_KEY` 抄的（e2e 刻意不在根工作区内，
 * 引不到那个包）。抄件会漂，所以这里配了一条**会响的**判据：键一错，
 * 种子被忽略 → 界面变英文 → `openApp` 那句中文 placeholder 断言当场红，
 * 而不是让后面 20 条用例各自去猜"为什么找不到元素"。
 */
export async function pinChineseUi(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('heyta.locale', 'zh-CN');
  });
}

/**
 * 给"补签"那道读侧闸一个**不需要补签**的应答（`GET /api/account/legal-consent`）。
 *
 * 🔴 凡是往 `localStorage['heyta.sync.credentials']` 塞了 `baseUrl` + `token` 的用例
 * 都需要它，与用例的主题无关：应用一启动就会问一次（`apps/web/src/main.tsx` 把它挂在
 * `createStartupNetwork` 里，排在 `startRealtime` 之前），而这个假服务端
 * （`../stub-provider.mjs`）**只实现了 `/v1/chat/completions`**，其余路径一律 404
 * （`stub-provider.mjs:139-143`）。于是 404 会落进每条用例都挂的那句
 * 「除已登记缺失外不该有非 2xx」，把真正的失败淹掉 —— 2026-10-02 实测一次红六条
 * （取证在 `BLOCKED.md` B12 / §7 第 117 条）。
 *
 * ⚠️ 应答体是**服务端那个 handler 的字段集**（`server/src/api.ts` GET `/account/legal-consent`：
 * `needsReconfirm` / `reason` / `currentVersion` / `recordedVersion`），不是随手编的：
 * 客户端 `parseLegalConsentStatus`（`packages/app-host/src/hosted-auth.ts:963`）逐字段
 * 校验且 `reason` 必须是闭集词表里的一个，字段少一个就整条判 `malformed-response`。
 * 这份抄件刻意**只住在这里一处**（调用点按 `inbox.spec.ts` 既有的说法：
 * "塞了凭据之后它就会发，所以要给这个假服务端补上"）。
 *
 * ⚠️ 它**只答读侧**。真要验补签面板与 POST 的是 `legal-reconfirm-gate.spec.ts`，
 * 它自己装了覆盖整个 `/api` 前缀的带状态路由（后注册的会遮蔽这里）。
 */
export async function stubLegalRecheck(page: Page, origin: string = STUB_ORIGIN): Promise<void> {
  await page.route(`${origin}/api/account/legal-consent**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        needsReconfirm: false,
        reason: 'current',
        currentVersion: null,
        recordedVersion: null,
      }),
    });
  });
}

/**
 * 给"公共事实"那条通道一个**中性**的应答（`GET /api/holiday-adjustments`）。
 *
 * 🔴 与 {@link stubLegalRecheck} 完全同形，且是**同一个成因**：应用一启动就会拉一次
 * 公共事实（`apps/web/src/main.tsx:152 startPublicFacts()`，W4b 客户端那半），
 * 而假服务端只实现 `/v1/chat/completions`，其余一律 404 ⇒ 那声 404 落进每条用例都挂的
 * 「除已登记缺失外不该有非 2xx」，把真正的失败淹掉。
 * 2026-10-04 03:0x 实测：`admin-console.spec.ts` **一次红五条**，五条的报错原文
 * 逐字相同（`["/api/holiday-adjustments"]`），而其中四条与该套件的主题毫无关系。
 *
 * ⚠️ "中性"是有定义的：`years: []` 表示**部署方没下发任何一年**，
 * 按 `holidayAdjustmentYearSchema` 的粒度（一整年逐日表**整体替换**，见契约 `:266` 那张表），
 * 空数组 = 一年都不替换 ⇒ 随包节假日表照旧，日历上不该有任何肉眼可见的变化。
 * `version` 那个串不是随手编的：`server/src/holidays/holiday-adjustment-store.ts:113`
 * `holidayVersionToken()` 对空数据算出来就是 `0.0.0`（`maxUpdatedAt.yearCount.dayCount`）。
 *
 * ⚠️ 它**只答读侧、且刻意答"没有数据"**。要验"下发了数据日历会变"的是
 * `public-facts.spec.ts`，它自己装了带具体数据与 404 的路由（后注册的会遮蔽这里）。
 *
 * 🔴 "只答读侧"是**代码层的**，不是注释里的：非 GET 一律 `fallback()` 交回夹具的
 * catch-all，让"某个套件不该发的写请求"仍然按未登记计入红集 —— 把写侧也一并 fulfill
 * 掉，就等于用一条中性夹具替产品开了后门。
 */
export async function stubPublicFacts(page: Page, origin: string = STUB_ORIGIN): Promise<void> {
  await page.route(`${origin}/api/holiday-adjustments**`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: '0.0.0', years: [] }),
    });
  });
}

/**
 * 打开应用。
 *
 * @param path 打开哪个路径 —— 默认 `/`（应用根）。
 *   桌面壳的反向授权要用 `/?auth=desktop&state=…`（ADR-0039 §2.3），
 *   而那一步**必须**在应用启动时就在 URL 里，所以它是一个参数而不是"之后再点"。
 * @param consent 首启隐私闸门怎么答（见 {@link decidePrivacyConsent}）。
 *   默认 `local-only`；**这条旅程要不要出门**只有调用点知道，所以它是个参数，
 *   不是共享层里的默认值。
 *
 * ⚠️ 顺序是**先等界面、再关面板**：同意面板由挂载后的 effect 打开，
 * 反过来写会让这里等的那个元素被遮罩挡住（判据本身不受影响，
 * 但后面的点击会红成"元素点不动"而不是"面板没关"）。
 */
/**
 * 等首屏品牌帧（`#heyta-boot`）**真的从 DOM 上摘掉**。
 *
 * 🔴 由来不是设想，是 10-05 12:1x 那次重拍取证：`--all` 报的 8 枚 UISTALE 里两张
 * 逐张打开后**整片变了**（`magick compare -metric AE` = 855096/921600 ≈ 93%），
 * 画面上是一枚半透明的 `h` 品牌 mark 压在日档内容上 —— `1e5dd492` 那批首屏退场动画
 * 还在跑，而 `page.screenshot` 发生在它之前。
 * ⚠️ **产品行为没有错**（遮罩按 `animationend` + 有界兜底自己摘，见 `apps/web/src/boot-splash.ts`），
 *    错在**取证拍到了过渡帧**：§6.2 规定一要的是"用户看见的那一屏"，
 *    而一张正在淡出的遮罩既不是首屏也不是目标界面 —— 它同时污染像素判据和人的复核。
 *
 * 放在 `openApp` 末尾 ⇒ 所有走它的 spec 一起定帧。
 * `e2e/tests/boot-splash.spec.ts` 是**故意**拍品牌帧的那一枚，它不走 `openApp`，因此不受影响。
 * 品牌帧若真的摘不掉，这条等待 5s 后抛错 ⇒ 响亮失败，而不是继续拍一张被盖住的图。
 */
export async function waitForBootSplashGone(page: Page): Promise<void> {
  await page.locator('#heyta-boot').waitFor({ state: 'detached', timeout: 5000 });
}

export async function openApp(
  page: Page,
  path = '/',
  consent: 'accepted' | 'local-only' = 'local-only',
): Promise<void> {
  await enableAllModules(page);
  await pinChineseUi(page);
  await installMissingProducerShims(page);

  /*
    🔴 2026-11-16（ADR-0086）：**冷启动不再弹同意面板**，所以"点按钮作出决定"这条路
    在冷启动时不再出现。决定改成在**页面脚本执行之前**写进本机存储 ——
    记录格式与用户点按钮落盘的是同一条（`serializePrivacyConsent`）。

    这样 `openApp(page, '/', 'accepted')` 才真的意味着"这台设备已同意"，
    而不是"没弹面板所以什么都没发生"。产品路径（冷启动不弹 / 点登录才问 /
    同意后兑现）由 `privacy-consent-jit.spec.ts` 用真实点击单独钉。
  */
  await page.addInitScript((decision) => {
    try {
      if (localStorage.getItem('privacy.consent') === null) {
        localStorage.setItem(
          'privacy.consent',
          JSON.stringify({ decision, decidedAt: new Date().toISOString() }),
        );
      }
    } catch {
      /* 隐私模式下 localStorage 可能不可写；那条路上用例会在别处红，不用在这里兜。 */
    }
  }, consent);

  await page.goto(path);
  await expect(page.locator('input[placeholder^="添加任务"]')).toBeVisible();
  await decidePrivacyConsent(page, consent);
  await waitForBootSplashGone(page);
  // Hosted sign-in is now the next step after first networking consent. Generic
  // feature journeys explicitly dismiss it; auth journeys exercise the prompt
  // directly through decidePrivacyConsent instead.
  if (consent === 'accepted') {
    const auth = page.getByRole('dialog', { name: '登录 / 注册', exact: true });
    if (await auth.isVisible()) {
      await auth.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(auth).not.toBeVisible();
    }
  }
}

/** 切换顶部视图 tab。 */
/**
 * 「设置」在宽屏头像菜单和窄屏「更多」中使用同一入口标识。
 *
 * 这一条**语言中立**（只按 testID 走，不断言任何一句界面文字）：
 * 语言与主题搬进 设置 → 显示 之后（H9 第三刀），英文界面的用例也要走得到那一层，
 * 而那里没有「设置」这两个字。
 */
export async function openSettingsSheet(page: Page): Promise<void> {
  const more = page.getByTestId('compact-rail-more');
  if (await more.isVisible()) {
    if (await more.getAttribute('aria-expanded') !== 'true') await more.click();
  } else {
    await page.getByTestId('account-menu-avatar').click();
  }
  await page.getByTestId('account-menu-settings').click();
  await waitForOverlaySettled(page, 'settings-sheet');
}

/** 收掉设置浮层（走它自己的出口，不是按 Esc —— 浮层里可能有别的 Esc 消费者）。 */
export async function closeSettingsSheet(page: Page): Promise<void> {
  await page.getByTestId('settings-sheet-close').click();
  await expect(page.getByTestId('settings-sheet')).toHaveCount(0);
}

/**
 * 左栏现有分组的**后缀**（`aria-controls="settings-group-<slug>"`）。
 *
 * 🔴 这一组字与其顺序必须与 `apps/web/src/App.tsx` 的 `SETTINGS_NAV_ITEMS` 一致。
 * 之前它是就地写进下面那个联合类型里的字面量，而**没有任何判据看着它** ——
 * 2026-10-27 七组同构之后，四个 e2e 文件还在点 `settings-group-sync` /
 * `settings-group-account`，那两枚按钮已经不在左栏，症状不是报错而是
 * 「点了但没切过去」被下一条断言误报成"那一节不在"。
 * ⇒ 判据是 `scripts/check-e2e-settings-ids.mjs`（它读 `App.tsx` 现量对账，会红）。
 */
export const SETTINGS_SLUGS = [
  'profile',
  'subscription',
  'appearance',
  'notifications',
  'feature-modules',
  'smart-lists',
  'data',
  'ai',
  'integrations',
  'help',
] as const;

export type SettingsSlug = (typeof SETTINGS_SLUGS)[number];

/**
 * 旧分组名 → 现在那一组（只写**后缀**这一半；整 id 的折叠表在
 * `apps/web/src/lib/settings-deep-link.ts` 的 `LEGACY_SETTINGS_SECTIONS`）。
 *
 * 为什么要留别名而不是一次性改掉 33 处调用点：`selectSettingsSection(page,'sync')`
 * 表达的是「我要操作同步那一块」，而那一块 2026-10-27 之后住在「数据与同步」里 ——
 * **意思没变，只是组名变了**。别名让调用点继续成立；一次性改写则漏一处就是
 * 一条"点了没反应"的假绿（它不会红，只会让断言测到上一节）。
 */
const LEGACY_SETTINGS_SLUGS: Readonly<Record<string, SettingsSlug>> = {
  sync: 'data',
  account: 'profile',
  security: 'profile',
  general: 'notifications',
  features: 'ai',
  about: 'help',
};

/**
 * 在设置浮层里显式选择一个分类。
 *
 * 设置现在是「左侧分类 + 右侧内容」的 IA；打开浮层只负责打开设置，不能偷偷
 * 改变分类。调用方必须声明自己要操作哪一组，这样 `switchView('设置')`、主题
 * 切换、AI 配置不会互相污染当前分类。
 */
export async function selectSettingsSection(
  page: Page,
  section: SettingsSlug | keyof typeof LEGACY_SETTINGS_SLUGS,
): Promise<void> {
  const slug: SettingsSlug = LEGACY_SETTINGS_SLUGS[section] ?? (section as SettingsSlug);
  const button = page.locator(`button[aria-controls="settings-group-${slug}"]`);
  await expect(button, `设置分类 ${slug} 必须存在`).toHaveCount(1);
  await button.click();
  await expect(button).toHaveAttribute('aria-current', 'page');
  await expect(page.locator(`#settings-group-${slug}`)).toBeVisible();
}

/**
 * 走**真开关**切主题：设置 → 显示 里那枚（2026-10-06 之前它在页头那一排）。
 *
 * 🔴 为什么不许改成"往 localStorage 塞 `heyta.theme`"或 `emulateMedia`：
 * `calendar-cells.spec.ts` 与 `habit-month-stats.spec.ts` 各记过一次同一个假绿 ——
 * `emulateMedia({colorScheme:'dark'})` 只改 `prefers-color-scheme`，而应用一旦
 * "用户显式选过"那一档就再也不看系统偏好，于是**用例名字写着暗色、量的是亮色**。
 * 只有点真开关，`applyTheme` 与 `setTheme` 才同时改。
 *
 * 这条把"必须钉住 `html[data-theme]` 真的翻了"收在一处；起点若不是亮色，
 * 断言会当场红（而不是悄悄量到反过来的那一档）。
 *
 * ⚠️ 开关住在条件渲染的浮层里 ⇒ 必须开→点→**关**：不关的话，调用方接下来那张
 * 截图拍到的是设置浮层，不是它声称在量的那个视图。
 */
export async function switchTheme(page: Page, target: 'dark' | 'light'): Promise<void> {
  await openSettingsSheet(page);
  await selectSettingsSection(page, 'appearance');
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', target);
  await closeSettingsSheet(page);
}

/** `openSettingsSheet()` + 中文界面上"标题真的是设置"那一条。 */
export async function openSettingsView(page: Page): Promise<void> {
  await openSettingsSheet(page);
  await expect(page.locator('.ht-header__title').first()).toHaveText('设置');
}

/**
 * 等**整屏浮层的入场动画落位**再返回。
 *
 * 为什么这是判据而不是等待技巧：`.ht-sheet` 的 `background` 是
 * `color-mix(… 95%, transparent)` —— 它**故意**让下层视图透出来（IA：设置是浮层不是路由）。
 * 而入场动画 `ht-sheet-in` 把**整块**的 `opacity` 从 0 跑到 1，时长 `--ht-duration-normal`。
 * 于是"点完设置立刻截图"拍到的是**动画中途**：下层以接近同等的浓度叠上来，
 * 看起来像"文字压文字的排版事故"，而它既不是事故也不是稳态。
 * 第一轮的 `3-settings-tier.png` 就是这样拍坏的 —— 人已看图，但看的是过渡帧。
 *
 * ⚠️ 判据取的是**元素自己的动画**（不是 `document.getAnimations()`）：后者会把
 * 页面上其它在跑的动画算进来，那会让这一条永远等不完。
 * `prefers-reduced-motion` 下 `.ht-sheet { animation: none }` ⇒ 集合为空、立刻返回，
 * 所以它不是"睡 300ms"那种假等待。
 */
export async function waitForOverlaySettled(page: Page, testId: string): Promise<void> {
  const overlay = page.getByTestId(testId);
  await expect(overlay, `浮层 ${testId} 必须真的在 DOM 里`).toHaveCount(1);
  await overlay.evaluate(async (el) => {
    await Promise.all(
      el.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
    );
  });
}

/**
 * 收掉**当前开着**的整屏浮层（搜索 scrim / 设置 sheet），若没开就什么都不做。
 *
 * 判据来自 `apps/web/src/App.tsx:1553`：Esc 在**捕获阶段**监听，是浮层的真实退出口
 * （搜索 scrim 的 `onClick` 也关，但按 Esc 不依赖坐标命中，最稳）。
 * ⚠️ 只对**真的开着**的那个浮层按 —— 在普通视图里凭空发一个 Esc 会去触发
 * 别的键位处理（见上面注释里"别在普通视图里凭空发一个 Esc"）。
 */
async function dismissFullBleedOverlay(page: Page): Promise<void> {
  for (const testId of ['search-overlay-surface', 'settings-sheet']) {
    if (await page.getByTestId(testId).isVisible().catch(() => false)) {
      await page.keyboard.press('Escape');
      await expect(page.getByTestId(testId)).toHaveCount(0);
    }
  }
}

/**
 * 守卫「这一行还在列表里」，并钉住**行尾已经没有可展开的动作区**了。
 * ==================================================================
 *
 * 🔴 2026-11（行操作 UX 重设计之后）：这个函数**原来的语义已经不存在**。
 * 它以前要把每行那条 `<details class="ht-compose-actions">` 展开，好点到里面那排行内
 * 字段编辑器（备注 / 重复 / 截止 / 整理 / 提醒 / AI）—— 产品负责人那句话
 * 「把所有这种铺开式组件全都删掉，全都收拢进来」之后，编辑器的**唯一**所有者是
 * `TaskDetailCard`（宽档在详情列、窄档在点行弹出的对话框，两条落点由
 * `task-detail-entry.ts` 的 `openTaskPane` / `openNarrowTaskPane` 收口）。
 *
 * 行尾现在只剩**只读徽标**：`task-note-badge-*` / `task-subtask-badge-*` /
 * `task-chip-repeat` / `task-reminder-badge-*` / `TagChips`（`App.tsx` 的
 * `renderTaskTrailing`），一枚都不可点，**没有任何东西要"展开"**。
 * 实测（2026-11，1280×900）：行尾容器 `[data-testid^="task-trailing-"]` 里
 * `.ht-compose-actions` **0 枚**、`.ht-chip--action` **0 枚**，整行高 62px。
 *
 * ## 为什么保留函数名，而不是删掉它再把调用点全部改成面单入口
 *
 * 它原来那句"抛错"治的是一件**仍然成立**的真错误：刷新之后侧栏会把范围恢复到
 * 刚被摘掉的清单/标签上，那一行压根不在列表里（实测读数 `row-visible=0`），
 * 而下游每一个 `locator.click()` 都会把这个事实读成"60 秒超时、这个控件坏了"。
 * 所以这里保留一条守卫：**行不在 ⇒ 当场抛一句能指路的话**（绝不当成"不用展开"静默放过）。
 *
 * 反过来那一半也是守卫，不是装饰：真有人把整排行内编辑器搬回行尾
 * （`.ht-compose-actions` 重新出现），这里当场红 —— 否则红的是下游那句
 * "面单里应该有编辑器"，因果隔了两层。编辑权在哪一格是产品的裁决，
 * 这一句只负责"它没有偷偷搬回来"。
 *
 * ⚠️ 调用点**不再**指望它做任何事：要编辑字段的用例紧接着走
 * `openTaskPane` / `openNarrowTaskPane`，要删除的走 `TaskRowMenu`（右键）。
 */
export async function openRowTail(page: Page, rowLocator: Locator): Promise<void> {
  const row = rowLocator.first();
  /*
   * 🔴 先分辨"这一行不在列表里"和"这一行在、只是没东西可展开"这两件事。
   * `count()` 是快照，所以后面那句 `toBeVisible()` 才是等渲染落位的那一次等待。
   */
  if ((await rowLocator.count()) === 0) {
    throw new Error(
      '这一行根本不在列表里 —— 多数是"当前范围里没有它"（刷新后侧栏把范围切到了' +
        '刚被摘掉的清单/标签上，实测 row-visible=0）。行尾已经没有动作区要展开，' +
        '所以这不是入口深了一层，而是那一行不在。',
    );
  }
  const text = (await row.innerText().catch(() => '')).replace(/\n/g, ' ');
  await expect(row, `这一行没画出来（行文本：${text.slice(0, 60)}）`).toBeVisible();
  await expect(
    row.locator('.ht-compose-actions'),
    '行尾又长出了折叠动作区（`.ht-compose-actions`）—— 行操作 UX 重设计把整排字段编辑器' +
      '收进了 `TaskDetailCard`（「把所有这种铺开式组件全都删掉，全都收拢进来」）。' +
      '调用点现在应当走 `task-detail-entry.ts` 的面单入口；这条红了说明那件事被回退了，' +
      '而不是"这一条用例写错了"。',
  ).toHaveCount(0);
}

/**
 * 走**真路径**进回收站：侧栏底部那一行。
 *
 * 🔴 2026-11-04 滴答对齐 D2：回收站原来住 rail 下段（`role="tab"`），现在搬进了
 * **侧栏底部**（`App.tsx` 的 `SIDEBAR_TOOL_TABS` 那一组）。这一搬带来两个前置，
 * helper 必须自己处理，否则每个调用点各抄一遍就会漂：
 *   ① 侧栏只在**任务视图**渲染 ⇒ 人在别的视图时这一行不在 DOM 里，先回「任务」；
 *   ② 窄档那一列住在抽屉里（`ScopeDrawer` + `task-scope-toggle`）⇒ 先拉开抽屉。
 * ⚠️ 这两步都是**用户的操作顺序**，不是替产品补洞：真实用户也是这么走到回收站的。
 */
async function goTrashViaSidebar(page: Page): Promise<void> {
  const row = page.getByTestId('sidebar-tool-trash');
  const narrowRail = page.locator('nav.ht-compact-rail');
  if (!(await row.isVisible().catch(() => false))) {
    if (await narrowRail.count()) {
      await narrowRail.getByRole('button', { name: '任务', exact: true }).click();
      await page.getByTestId('task-scope-toggle').click();
    } else {
      await page.getByRole('tab', { name: '任务' }).click();
    }
  }
  await row.click();
}

export async function switchView(
  page: Page,
  /**
   * 🔴 **这份联合类型必须与 `apps/web/src/App.tsx` 的 `VIEW_TABS` 同步。**
   *
   * 它曾经停在 **7 个**标签（没有 `'便签'` / `'回收站'`），而 Playwright 走 esbuild
   * **只转译、不做类型检查** ⇒ 传 `'便签'` 运行时照跑、类型上却非法，
   * **没有任何东西会因此变红**。于是"新增一个视图 tab"只改了产品、没改 e2e ——
   * 直到有人真的跑 `pnpm check`（而它此前长期没人跑）。
   *
   * ⚠️ **加视图时要一起改的四处清单**（漏一处就会有静默过期）：
   *   1. `apps/web/src/App.tsx`：`VIEW_TABS` / `ViewKey`
   *      （标题**不用登记了** —— R9 把默认改成"标题跟视图走"，只有任务视图读
   *       `store.filter`。原来那张 `VIEW_TITLED_BY_TAB` 白名单就是漏登记日历造成的
   *       缺陷本身，已删）
   *   2. **这里**
   *   3. `e2e/tests/motivation.spec.ts`：`TABS` / `TITLED` / `CARD_ON` / `VIEW_ANCHOR`
   *      （`CARD_OFF` 不用改 —— 它由 `TABS` 算出来，新视图默认落进"不该有进度卡"那一侧）
   *   4. `apps/landing/src/mockup/app-shell-shape.ts`：`SHELL_VIEW_TABS`
   *      （那一处有**实时对账判据**，漏了会红 —— 前三处都不会）
   */
  label:
    | '任务'
    | '日历'
    | '四象限'
    | '习惯'
    | '时间线'
    | '番茄钟'
    | '成长'
    | '便签'
    | '倒数纪念日'
    | '搜索'
    | '回收站'
    | '设置',
): Promise<void> {
  // 「设置」不在 tablist 里（见 `openSettingsView`）。
  if (label === '设置') {
    await dismissFullBleedOverlay(page);
    await openSettingsView(page);
    return;
  }
  // 🔴 「回收站」也不在 rail 上了（2026-11-04 滴答对齐 D2，搬进侧栏底部）——
  // 它走 `goTrashViaSidebar` 那条真路径，不走下面"rail tab → 更多菜单"那两级。
  if (label === '回收站') {
    await dismissFullBleedOverlay(page);
    await goTrashViaSidebar(page);
    return;
  }
  /**
   * 🔴 切视图**前**先收掉可能盖住 rail 的整屏浮层（2026-10-01 补）。
   *
   * `bcb68354` 把搜索 scrim 从 `absolute`（只盖内容区）改成 `position: fixed; inset: 0`
   * （整屏，为修"⌘K 把页面弹回顶部"）。副作用：**rail 也在 scrim 底下**，于是
   * `motivation.spec.ts` 那两条"走一遍全部视图"的循环，一旦轮到「搜索」把浮层打开，
   * 下一次 `getByRole('tab').click()` 就命中 scrim 而不是 tab —— 症状是 Playwright
   * 卡在 "…intercepts pointer events" 直到 90s 超时，长得像"下一个视图打不开"。
   *
   * 真实用户不会这样导航：他要么点 scrim（关浮层）要么按 Esc，**再**去点别的视图。
   * 所以这里按 Esc 收掉浮层是**还原人的操作顺序**，不是绕过产品缺陷。
   * 只在这两个整屏浮层真的开着时才按 —— 别在普通视图里凭空发一个 Esc。
   */
  await dismissFullBleedOverlay(page);
  // W1（2026-10-06）：rail 收成「主段 ≤4 + 更多」后，低频目的地（时间线/番茄钟/
  // 成长/便签/倒数纪念日，模块全开时连「搜索」也在内）不在 tablist 里 ——
  // 它们住在「更多」菜单里，`role="menuitem"`。主段找不到就走菜单这条**真路径**
  // （与人的操作一致：点「更多」→ 点那一项）；点完该视图被提升进主段，
  // 之后的调用照旧命中 tab。这条收口在 helper 里，免得每个 spec 各修一遍。
  // 🔴 判定必须是**带等待的点击**而不是 `count()` 快照：page.reload() 之后应用
  // 还在启动，瞬间 count()===0 会把钉在主段的目的地（如「习惯」）误判进菜单 ——
  // 菜单里恰恰没有它 ⇒ 死等超时（habit-icon-picker I3 / habit-month R2 实测）。
  // click 的 auto-wait 覆盖启动渲染窗口；真低频目的地 5s 内等不到才走菜单。
  const tab = page.getByRole('tab', { name: label });
  try {
    await tab.click({ timeout: 5_000 });
    return;
  } catch {
    // 主段确实没有这一枚 ⇒ 走「更多」。
  }
  // 🔴 宽屏与窄屏的「更多」不是同一个东西，而且窄屏还多一段：
  // 宽屏 rail = `.ht-rail__more` 里的 `role="menuitem"`；
  // 窄屏 compact rail 的**常驻段**（`nav.ht-compact-rail` 下只有「任务」「日历」两枚）是**普通 button**，
  // 不是 `role="tab"` ⇒ 上面那次 tab 点击在窄屏必然等不到；溢出段住在 `[data-testid="compact-rail-more"]`
  // 展开的 `#compact-rail-destinations` 面板里，收起时整块 `hidden`（隐藏子树不进无障碍树）。
  // 只走宽屏那一支 ⇒ 390 档 `locator.click` 死等 180/240 秒，长得像"那个视图打不开"（r98 实测）；
  // 只认面板那一支 ⇒ 常驻段的「任务」「日历」在面板里根本没有，同样死等（r100 实测）。
  const compactRail = page.locator('nav.ht-compact-rail');
  if (await compactRail.count()) {
    const pinned = compactRail.getByRole('button', { name: label, exact: true });
    if (await pinned.count()) {
      await pinned.click();
      return;
    }
    await page.getByTestId('compact-rail-more').click();
    await page.locator('#compact-rail-destinations').getByRole('button', { name: label, exact: true }).click();
    return;
  }
  await page.locator('.ht-rail__more button').click();
  await page.getByRole('menuitem', { name: label }).click();
}

/** 通过输入框回车建一条任务（走 `CaptureComposer`，真 op-log）。 */
export async function addTask(page: Page, title: string): Promise<void> {
  const composer = page.locator('input[placeholder^="添加任务"]');
  await composer.fill(title);
  await composer.press('Enter');
  await expect(rowFor(page, title)).toBeVisible();
}

/**
 * 让**详情列有东西可画**：建一条任务并点开它。
 *
 * 🔴 2026-10-06 工单 H10 第一刀之后新增。那一栏现在承诺"没东西可画就不占位"
 * （产品负责人第 5 条：「数据侧边栏和那个侧边栏，哪有这么排版的？」），
 * 于是所有问"这一栏在不在 / 多宽 / 贴不贴边"的判据都必须跑在**有内容**的那一档。
 * 这条 helper 存在的理由就是把那一步前置**收在一处** —— 六个调用点各抄一遍
 * "建任务 + 交还焦点 + 点行"就又是一份会漂的抄件。
 *
 * ⚠️ 它只喂内容，**不改变任何判据的口径**：调用它的那条断言一个字都不动。
 * ⚠️ 点行必须走 `task-row-*`（行体）而不是 `task-item-*`（整行）：外层那棵 `View`
 *   没有 `onPress`，点它不会选中 —— 这条实测记在 `detail-pane-task.spec.ts`
 *   的 `rowItemOf` 注释里，这里不重抄理由。
 */
export async function showDetailColumnContent(page: Page, title = '详情列判据甲'): Promise<void> {
  await addTask(page, title);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await page
    .locator('[data-testid^="task-row-"]')
    .filter({ hasText: title })
    .first()
    .click();
}

/** 重新点开 `showDetailColumnContent` 建过的那条（刷新之后选中态不在了 —— 选中是视图内状态，不落盘）。 */
export async function reselectDetailColumnContent(
  page: Page,
  title = '详情列判据甲',
): Promise<void> {
  await page.locator('[data-testid^="task-row-"]').filter({ hasText: title }).first().click();
}

/**
 * 按标题找到任务行。
 *
 * ⚠️ 用**标题**而不是 taskId 定位：真浏览器里拿不到 id（也不该去拿内部状态），
 * 而"用户看得见的那一行"本来就是断言该挂的地方。
 *
 * 🔴 选择器来自共享 `TaskList` 的 testID，不再是 web 手写的 `.ht-task`
 * （那一族 CSS 已随 M3 第一刀删除）。`task-item-*` 是**整行**，包含行尾
 * 插槽（备注 / 清单标签 / 删除）—— 用 `task-row-*` 会只匹配到标题体，
 * 那些控件就不在这一行里了。
 *
 * 🔴🔴 **不能再用 `filter({ hasText: title })`**（2026-09-29 实测踩到）：
 * 行尾插槽里现在有**「子任务父级」选择器**，它的 `<option>` 会把**别的任务的
 * 标题**列出来。于是 `hasText: '修登录页错位'` 会同时命中「写周报」那一行
 * （它的 option 里就有这四个字），Playwright 判 strict mode violation ——
 * `ai-prioritize` 因此红了，而**产品是对的**（那一行确实不是它）。
 *
 * ⇒ 改用**这一行自己的完成勾选框**定位：可访问名是 `完成：<标题>` /
 * `取消完成：<标题>`（`web.shell.tasks.complete` / `uncomplete`），
 * 它只属于本行，且**不随行尾插槽增减而漂移**。
 * 两种前缀都认：已完成分组里的任务标签是「取消完成：」。
 */
export function rowFor(page: Page, title: string) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return page.locator('[data-testid^="task-item-"]').filter({
    has: page.getByRole('checkbox', { name: new RegExp(`^(?:完成|取消完成)：${escaped}$`) }),
  });
}

/** 任务行右侧的元信息区（清单归属 / 截止时间 / 优先级徽标）。 */
export function metaFor(page: Page, title: string) {
  return rowFor(page, title).locator('[data-testid="task-meta"]');
}

/**
 * 元信息区里**每一个徽章**的文字，按 DOM 顺序（一个徽章 = 一个子节点）。
 *
 * 🔴 为什么不再直接读 `metaFor(...)` 的文本：行内常驻**清单归属**之后，那一段
 * 必然是「收集箱高优先级」这样连成一串的（`gap` 是布局间距，不产生空格）。
 * 于是 `toContainText` 会因拼接而"看起来通过"，而 `not.toContainText('P')`
 * 这种旧的否定判据会因新文案里根本没有 `P` 而**永远通过** ——
 * 一条永远通过的判据比没有判据更糟。逐徽章比才回答"这一槽里到底有什么"。
 *
 * ⚠️ 它返回的是**已经取到的快照**，没有 locator 的自动重试 —— 用它做判据要包在
 * `expect.poll(...)` 里，否则"界面还没重渲染"会变成一条假红。
 */
export async function metaBadgeTexts(page: Page, title: string): Promise<string[]> {
  const texts = await metaFor(page, title)
    .locator('> *')
    .allTextContents();
  return texts.map((text) => text.trim());
}

export interface EndpointSetup {
  /** 要在该端点上勾选的能力（不勾 `long_context` 会让拆解永远没有候选）。 */
  readonly capabilities: readonly string[];
  /** 要把该端点路由给哪些功能（`capture` / `breakdown` / `prioritize` / `duration-estimate`）。 */
  readonly features: readonly string[];
  readonly endpoint?: string;
  readonly model?: string;
  readonly allowRemote?: boolean;
}

/**
 * 在**设置界面**里把 AI 端点配起来：开闸 → 加自定义端点 → 填地址/模型/密钥
 * → 声明能力 → 指定功能路由 →（远端才需要）授权。
 *
 * 🔴 顺序有讲究：先开 `#ai-enabled`，端点那一整段才会渲染出来。
 */
export async function configureEndpoint(page: Page, setup: EndpointSetup): Promise<void> {
  await switchView(page, '设置');
  await selectSettingsSection(page, 'ai');
  await expect(page.locator('[data-testid="ai-settings"]')).toBeVisible();

  // ── 闸 1、闸 2 ──────────────────────────────────────────────────────
  await page.locator('#ai-enabled').check();
  await page.locator('input[name="ai-supply-mode"]').nth(1).check();
  await expect(page.locator('#ai-allow-remote')).toBeVisible();
  if (setup.allowRemote ?? true) {
    await page.locator('#ai-allow-remote').check();
  }

  // ── 加一个空白自定义端点 ────────────────────────────────────────────
  // ⚠️ 刻意**不校验地址**（见 AiSettings 的 addCustomEndpoint 注释）：
  // 先给用户一个空输入框，而不是"点了没反应"。
  await page.locator('[data-testid="add-custom-endpoint"]').click();
  const row = page.locator('[data-testid="endpoint-custom-1"]');
  await expect(row).toBeVisible();

  await row.locator('[aria-label$="的地址"]').fill(setup.endpoint ?? STUB_ENDPOINT);
  await row.locator('[aria-label$="的模型"]').fill(setup.model ?? STUB_MODEL);

  // 密钥只进内存（本会话），必须显式点"记住"。
  // 假端点不校验密钥，但"输入框存在 + 能记住"本身就是一条要验的接线。
  await row.locator('[aria-label$="的密钥"]').fill('stub-key');
  await row.getByRole('button', { name: '记住（本次会话）' }).click();
  await expect(row.locator('[aria-label$="的密钥"]')).toHaveAttribute(
    'placeholder',
    '已在本次会话中',
  );

  // ── 能力声明（不勾就没有，见 AiSettings 文件头）──────────────────────
  // 🔴 锚 `data-testid` 而不是 `aria-label`：那行的无障碍名 11-04 起是**本地化的句子**
  //（`本机 的能力 长上下文`），而这里的 `capability` 是枚举值 —— 拿界面文案当钩子，
  // 文案一改这条 e2e 腿就选不中任何东西（且只会表现为超时）。
  for (const capability of setup.capabilities) {
    await row
      .locator(`[data-testid^="endpoint-capability-"][data-testid$="-${capability}"]`)
      .check();
  }

  // ── 逐功能路由 ──────────────────────────────────────────────────────
  for (const feature of setup.features) {
    const featureRow = page.locator(`[data-testid="feature-${feature}"]`);
    await featureRow.locator('button', { hasText: '自定义端点' }).click();

    // 回环端点目的地是 `none` → 不要求授权，这一块不会渲染。
    const consent = page.locator(`[data-testid="consent-${feature}"]`);
    if ((await consent.count()) > 0) {
      await consent.getByRole('button', { name: '授权' }).click();
    }
  }
}

/** 配好之后再把总开关关掉 —— 用来验"网络层闸门真的拦住了"。 */
export async function disableAiMasterSwitch(page: Page): Promise<void> {
  await switchView(page, '设置');
  await selectSettingsSection(page, 'ai');
  await page.locator('#ai-enabled').uncheck();
  // 关掉之后端点那段应当整体消失（界面上不残留"可用"的错觉）。
  await expect(page.locator('#ai-allow-remote')).toHaveCount(0);
}

/**
 * 截图前把鼠标挪开。
 *
 * 🔴 这条不是美化：`switchView` 用鼠标点 rail，rail 的 tooltip 会**留在下一张图上**。
 * 两次实测同一个形状：`selection-projections/03-timeline.png` 里那句"四象限"压在
 * 选中那条任务的标题上；`detail-column-slot/no-sidebar-view.png` 里它压在 rail 与
 * 内容区的交界上。断言全绿，而证据图看不清（§6.2 规定一要的是"人能看懂的那张图"）。
 *
 * ⚠️ 落点是**按视口算的右下角**，不是常数坐标：第一版写死 `(640, 40)`，
 * 而 1280 宽的顶栏在那个位置上恰好是「同步」按钮 ⇒ 图里那个按钮带着 hover 环
 * （看图时才发现的，断言同样全绿）。右下角落在详情列里 —— 那里今天没有任何控件。
 *
 * ⚠️ 它住在**单一所有者**这里而不是各 spec 抄一份：这是 `switchView` 的副作用，
 * 而 `switchView` 的调用方只会越来越多。
 */
export async function parkCursor(page: Page): Promise<void> {
  const vp = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.mouse.move(vp.width - 180, vp.height - 60);
  await page.waitForTimeout(120);
}

/**
 * 通过习惯视图自己的表单建一个习惯（真 op-log，不碰内部状态）。
 *
 * 定位用的是**界面自己声明的可访问名**（`web.habits.addLabel` = 「新习惯名称」），
 * 不是 CSS 类 —— `.ht-habit__add` 那类改名不会让判据误红，可访问名改名会是产品事件。
 * 提交走 `Enter`（那是一个真 `<form onSubmit>`，`HabitsView.tsx:268-273`）。
 */
export async function addHabit(page: Page, name: string): Promise<void> {
  /*
   * 🔴 2026-10-17 加一步（**建立前提**，不是放宽判据）：新建习惯的表单现在是**对话框**
   *（`HabitsView.tsx:255-300` 的 `ht-habit-create-dialog`，由 `data-testid="habits-add-open"`
   * 那颗「添加习惯」按钮打开），而它原先是在流里的 —— 于是 `getByLabel('新习惯名称')`
   * 在没点开时**一直等**（现量：`waiting for getByLabel('新习惯名称')` 到 60s 超时）。
   * 两种形态都兼容：输入框已经在就原样填；不在就先点开那颗入口（可访问名 `web.habits.add`）。
   */
  const input = page.getByLabel('新习惯名称');
  if ((await input.count()) === 0) {
    await page.getByTestId('habits-add-open').click();
    await expect(input, '点开「添加习惯」之后表单里应当有那个名字输入框').toHaveCount(1);
  }
  await input.fill(name);
  await input.press('Enter');
  await expect(
    page.locator('[data-testid^="habit-row-"]').filter({ hasText: name }).first(),
    `建了「${name}」但习惯列表里没有那一行`,
  ).toBeVisible();
}

/**
 * 通过便签板自己的输入框建一条便签（真 op-log）。
 *
 * 走共享 `NotesBoard` 的 testID 契约（`notes-input` / `notes-submit`，
 * `packages/ui/src/notes/NotesBoard.tsx:241-264`）—— 那是界面自己给自动化留的名字。
 */
export async function addNote(page: Page, content: string): Promise<void> {
  const input = page.getByTestId('notes-input');
  await input.fill(content);
  await input.press('Enter');
  await expect(
    page.locator('[data-testid^="note-row-"]').filter({ hasText: content }).first(),
    `建了「${content}」但便签板里没有那一张`,
  ).toBeVisible();
}

/**
 * 量一个元素的**盒子**，并把"可见却量不到"当成失败响亮报出来。
 *
 * 🔴 为什么要单独一个 helper：`toBeVisible()` 回答的是"在 DOM 里、有尺寸、没被
 *    `display:none`"，**它不回答"在不在视口内"**。第一版图标选择器五条断言全绿，
 *    而展开的那一排被排到了视口右边外面 —— 只有盒子坐标能抓这种"存在但看不见"。
 *    所以任何几何判据都必须先过这一道：拿不到 box 就红，不许按 `0` 继续算。
 */
export async function boxOf(page: Page, locator: Locator, what: string) {
  await expect(locator, `界面上找不到${what}`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${what}"可见"却量不到 boundingBox`).not.toBeNull();
  return box as { x: number; y: number; width: number; height: number };
}

/**
 * 在习惯清单里**选中**那一条（右侧窗格随之打开）。
 *
 * 🔴 这一步不是铺垫而是**前提**：web 的窗格刻意**没有回落选中**
 *    （`apps/web/tests/habits-list-pane.spec.tsx` 的 G 组钉住"没人点过时零行带
 *    `aria-current`，窗格说的是「选一条习惯」而不是第一条"）。只 `addHabit` 的话
 *    窗格里那些编辑器**根本不在 DOM 里**，而报错长这样：`locator.click` 等 90 秒超时 ——
 *    第一版的图标用例五条全部红在这里，看起来像"选择器坏了"，其实是用例没走到它。
 */
export async function selectHabit(page: Page, name: string): Promise<void> {
  await page.locator('[data-testid^="habit-row-"]').filter({ hasText: name }).first().click();
  await expect(page.getByTestId('habit-pane')).toHaveAttribute('aria-label', new RegExp(name));
}

/**
 * 量一张表单的**行节奏**：可键入控件只许有一档高度，且不低于 44。
 *
 * 出处与理由：`docs/agents/ux-principles.md` §2（Apple HIG 44pt / `--ht-size-field-height`）。
 * 🔴 为什么是"去重集合大小 == 1"而不是"每个都 ≥44"：后者会把**两档都合规**
 *    （44 与 20 并存）也算过 —— 而"两档并存"正是「添加习惯」那次的症状。
 *
 * ⚠️ 量的是 `getBoundingClientRect().height`，不是 `offsetHeight`：
 *    后者在 transform 缩放下会四舍五入到整数，而 43.6 与 44 的差别正是这条判据要看的东西。
 * ⚠️ 排除 checkbox / radio：它们的盒子是"图形"不是"字段"，高度按内容走。
 */
export async function assertFormRhythm(
  scope: Locator,
  options: { minHeight?: number; allowHeights?: number } = {},
): Promise<void> {
  const minHeight = options.minHeight ?? 43;
  const allowHeights = options.allowHeights ?? 1;
  const heights = await scope.evaluate((root) => {
    const controls = root.querySelectorAll<HTMLElement>(
      'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, textarea',
    );
    return [...controls].map((el) => el.getBoundingClientRect().height);
  });
  expect(heights.length, '量到 0 个可键入控件 —— 这条判据没在测东西').toBeGreaterThan(0);
  const distinct = [...new Set(heights.map((value) => Math.round(value * 10) / 10))];
  expect(
    distinct.length,
    `表单里出现了 ${distinct.length} 档控件高度：${distinct.join(' / ')}`,
  ).toBeLessThanOrEqual(allowHeights);
  for (const height of distinct) {
    expect(height, `控件高度 ${height}px 低于可访问下限 ${minHeight}px`).toBeGreaterThanOrEqual(
      minHeight,
    );
  }
}

/** 已走完导览的日常操作场景。首启用例仍通过 openApp 进入。 */
export async function openReturningApp(page: Page, path = '/'): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('heyta.onboarded', '1'));
  await openApp(page, path);
}

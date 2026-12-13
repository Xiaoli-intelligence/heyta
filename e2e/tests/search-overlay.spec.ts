import { expect, test, type Locator } from '@playwright/test';
import { visibleFocusRing } from './focus-ring';
import { openReturningApp } from './helpers';

/**
 * 搜索的**聚焦搜索（Spotlight）形态** —— 只有真浏览器能证的那一半
 * =================================================================
 *
 * ## 为什么这个文件存在（而 jsdom 那两组不够）
 *
 * §7 第 80 条：react-native-web 的 `TextInput` 在自己的 keydown 处理器里
 * **无条件 `stopPropagation()`**，而面板的输入框是 `autoFocus` —— 焦点常态就在里面。
 * 于是"挂在**冒泡**阶段的 Esc / ⌘K / ↑↓ / ↵"在真浏览器里**从来没被按通过**，
 * 而 jsdom 全绿（jsdom 里 `window.dispatchEvent` 直接在 window 上起事件，
 * 根本不走"输入框 → 冒泡 → window"那条被吞的路）。
 *
 * ⇒ 这里每一条都**把焦点放在输入框里**再用真按键（`page.keyboard`），
 * 证的是宿主挂**捕获阶段**才赢得上游那场拦截。jsdom 里那几条只钉接线在不在。
 *
 * ## 形态判据（2026-10-01 产品负责人改成聚焦搜索式，附 macOS 聚焦截图）
 *
 * · **贴顶**（`align-items: flex-start`），不是垂直居中 —— 居中的话结果少时
 *   卡片悬在半屏中间，与"输入法"这个用途不符；
 * · 宽度钉在 `--ht-layout-modal-max`（40rem = 640px），铺满内容区就是假浮层；
 * · **高与宽成比例**（16:9），不是"高度跟着内容伸缩"的薄片（同日追加："不仅仅是一条"）；
 * · **玻璃材质分两半**：半透明底色在共享层（`material.chrome-tint`）、背景模糊在宿主
 *   CSS（`backdrop-filter` 只在 CSS 里合法）。所以判据也是**两条** —— 只查一半
 *   就会放走另一半的回归（去掉 blur 或换回实色，卡片都还"看起来像卡片"）；
 * · **非模态**：下层任务列表仍在 DOM（替换式路由会让它消失）；
 * · 一个应用**只有一个搜索入口**：顶栏那个内联框已删，面板里也**没有 ✕**
 *  （那个位置放关闭按钮，与"这一行就是打字的地方"抢注意力），
 *   出口只有 Esc、点 scrim、⌘K 三条。
 *
 * 🔴 截图是硬性要求（AGENTS §6.2 规定一），落固定路径，人必须看。
 */

/**
 * 🔴 进应用必须带 `?lang=zh-CN`。
 *
 * 2026-10-01 语言解析链新增第 3 层 = `navigator.language`，而 Playwright 拉起来的
 * Chromium 报 `en-US` ⇒ 无头浏览器里整个界面是**英文**（`tab "Tasks"`、
 * `button "Inbox"`）。这一组的判据里有靠中文文本定位的（rail 那个「搜索」tab、
 * composer 的 placeholder），语言一翻就全红 —— 而红的是**探针**，不是产品。
 * （jsdom 那侧由 `apps/web/tests/setup.ts` 钉住 `zh-CN`，浏览器侧没有等价物。）
 *
 * `?lang=` 在链上排在系统语言**之前**（`apps/web/src/lib/locale.ts`），且首启
 * 只激活不落盘 ⇒ 它是"把语言钉住"最轻的手段，不改动任何产品代码。
 *
 * 🔴 但**光有它是跑不动这一组的**：导航必须走 `openReturningApp`，因为它还要做完
 * 首启隐私同意 —— 那一层是 `position: fixed; inset: 0` 的整屏遮罩，
 * 而这一组的每一次 `click()` 与 `keyboard.press()` 都要过它。
 */
const APP_URL = '/?lang=zh-CN';

/** 建一条任务（走收集箱上方的 composer，真回车 ⇒ 真 op）。 */
async function addTask(page: import('@playwright/test').Page, title: string): Promise<void> {
  // 🔴 用 testid 而不是 placeholder：后者是**文案**，跟着语言走。
  //    语言已经由 APP_URL 钉住，但探针不该再多绑一根会变的弦。
  const composer = page.getByTestId('capture-input');
  await composer.fill(title);
  await composer.press('Enter');
}

/**
 * 等**这两个盒子**停止位移，然后一次性返回它们的几何。
 *
 * 🔴 为什么必须先等：`.ht-search-overlay` 挂着 `ht-sheet-in`
 * （`apps/web/src/styles/app/sheets.css:123`，`from { transform: translateY(+space-2) }`），
 * 卡片自己还挂着 `ht-material-in`（同文件 `:154`，`from { transform: translateY(-space-1) }`，
 * 时长取弹簧参数）。两条的**位移方向相反、时长与相位也不同** ⇒ 动画中间帧量到的
 * `card.y - surface.y` 是"两条 transform 之差 + padding"，与 `padding-top` 这个被约束的
 * 常量不再相等（2026-10-02 主套件实测：padding-top 128 / 上隙 125.318，差 2.682 > 容差 2）。
 * 落位之后差值是 0 —— 所以这不是"把容差放宽"，是把量取时机挪到可测的时刻。
 *
 * ⚠️ 刻意**不用** `document.getAnimations()`：页面上任何一条与本题无关的动画
 * （骨架屏、番茄钟）都会把等待拖成超时，症状又像"界面坏了"。这里的可测性定义就是
 * "要量的这两个盒子不动了"，40 次还没停就响亮地失败（那说明界面真的在抖）。
 */
async function settledGeometry(card: Locator, surface: Locator): Promise<{
  box: { x: number; y: number; width: number; height: number };
  surfaceBox: { x: number; y: number; width: number; height: number };
}> {
  let prev: { y: number; sy: number } | null = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const box = await card.boundingBox();
    const surfaceBox = await surface.boundingBox();
    expect(box, '浮层卡片有几何').not.toBeNull();
    expect(surfaceBox, '浮层有几何').not.toBeNull();
    if (prev && Math.abs(box!.y - prev.y) < 0.01 && Math.abs(surfaceBox!.y - prev.sy) < 0.01) {
      return { box: box!, surfaceBox: surfaceBox! };
    }
    prev = { y: box!.y, sy: surfaceBox!.y };
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('卡片一直在位移：入场动画没落位（或界面在抖）—— 几何判据没法成立');
}

test('搜索：贴顶浮层透出下层视图 + 顶栏没有第二个框 + 面板里没有 ✕', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReturningApp(page, APP_URL);
  await addTask(page, '搜索浮层判据的锚点任务');
  await expect(page.locator('[data-testid="task-list"]'), '任务先建出来').toBeVisible();

  // ① 🔴 同屏不许有两个能打字的搜索框：顶栏那个已删（rail 按钮 / ⌘K 是唯一入口）。
  await expect(page.locator('.ht-header input'), '顶栏里不该再有输入框').toHaveCount(0);

  await page.getByRole('tab', { name: '搜索' }).click();
  const surface = page.getByTestId('search-overlay-surface');
  await expect(surface, '搜索应当作为浮层出现').toBeVisible();
  await expect(surface).toHaveAttribute('aria-modal', 'false');

  // ② 🔴 判据本体：下层任务列表仍在 DOM 里（浮层盖在上面，不是替换）。
  await expect(page.locator('[data-testid="task-list"]')).toBeAttached();

  // ③ 出口只有三条：面板里**没有**关闭按钮。
  await expect(
    surface.locator('[data-testid*="close"], [aria-label*="关闭"]'),
    '聚焦搜索形态没有 ✕ —— Esc / 点 scrim / ⌘K 才是它的三条出口',
  ).toHaveCount(0);

  const card = surface.locator('> *').first();
  // 🔴 先落位再量（理由与实测数字写在 {@link settledGeometry}）。
  const { box, surfaceBox } = await settledGeometry(card, surface);

  // ④ 宽度：不得超过 modal-max（640px + 2px 容差）。
  expect(box!.width, '卡片宽度不得超过 modal-max（铺满就是假浮层）').toBeLessThanOrEqual(642);
  // ⑤ 水平居中基准是**浮层自己**，不是 `.ht-content`。
  //    🔴 2026-10-01 契约变更（不是把阈值放宽）：浮层从 `absolute` 改成 `fixed` ——
  //    它原先嵌在内容列里，而内容列的高度 = 整个列表（量到 2365px），于是
  //    `autoFocus` 一触发，浏览器就把"卡片顶部"当成目标滚进了视野 ⇒ **⌘K 打开 = 页面跳回顶部**。
  //    改成 `fixed` 之后浮层的包含块就是视口（这也是 macOS Spotlight / Linear / Notion 的做法：
  //    聚焦搜索盖在**整屏**上，靠屏幕上方，不是靠某个栏目），基准跟着换是必然的。
  //    ⚠️ 仍**不写死** 1440 / 视口宽这类数：从浮层自己的盒推，所以换视口宽度不会假红；
  //    而把 `justify-content: center` 拿掉（flex 默认 `flex-start`）卡片会钉在左边 ⇒ 红。
  const centeredDelta = Math.abs(box!.x + box!.width / 2 - (surfaceBox!.x + surfaceBox!.width / 2));
  expect(centeredDelta, `卡片必须在浮层内水平居中（实测偏 ${centeredDelta.toFixed(1)}）`).toBeLessThanOrEqual(8);

  // ⑥ 🔴 贴顶。**三条各自独立、且都与卡片的高度无关** ——
  //    第一版把"上隙 < 卡片高"当非空洞化界，结果 `aspect-ratio` 一拿掉它就先红，
  //    比例那条判据根本没被执行到（变异验证把这件事照出来了）。
  //    🔴 基准同样从内容区换成浮层：内容列比视口高，拿它算"下隙"会把滚动条以下的
  //    空白也算进余量 —— 那样"贴顶"在页面跳回顶部时反而更容易成立。
  const topGap = box!.y - surfaceBox!.y;
  const bottomGap = surfaceBox!.y + surfaceBox!.height - (box!.y + box!.height);
  const padTop = await surface.evaluate((el) => parseFloat(getComputedStyle(el).paddingTop));
  // ⅰ 那条 padding 本身不能把卡片推离顶部（阈值从**浮层自己的高度**推，不看卡片）
  expect(
    padTop,
    `浮层的 padding-top ${padTop} 已吃掉浮层高 ${surfaceBox!.height} 的四分之一以上 —— 上面那不是余量，是悬空`,
  ).toBeLessThanOrEqual(surfaceBox!.height * 0.25);
  // ⅱ 🔴 "贴顶"的正定义：卡片上方**只由浮层那条 padding 决定**，
  //     从同一个元素的活计算样式推导，所以 `--ht-space-16` 改了它不会假红，
  //     而改回 `align-items: center` 会多出一截居中余量 ⇒ 红。
  //     ⚠️ 基准是**浮层自己的上沿**而不是 `.ht-content`：内容区带 `padding: space-6`，
  //     浮层嵌在这层 padding 里 ⇒ 拿内容区外沿对 padding-top 会恒差一个 padding
  //     （第一版栽在这里，报出 136 vs 128 这种"看起来像回归"的红）。
  const gapToOverlay = box!.y - surfaceBox!.y;
  expect(
    Math.abs(gapToOverlay - padTop),
    `卡片上方只该剩浮层那条 padding（padding-top ${padTop} / 实测上隙 ${gapToOverlay}）`,
  ).toBeLessThanOrEqual(2);
  // ⅲ 方向兜底：上隙必须明显小于下隙
  expect(topGap, `卡片必须贴顶（上隙 ${topGap} / 下隙 ${bottomGap}）`).toBeLessThan(bottomGap);

  // ⑦ 🔴 高与宽**成比例**（16:9），不是"高度由内容决定"的薄片。
  //    2026-10-01 产品负责人："不仅仅是一条" —— 空态时旧卡片只剩一条输入行高。
  //    判据从被约束的常量推导（9/16），不是抄一个量出来的数：
  //    改回 `height: auto` ⇒ 空态 ratio ≈ 0.2 ⇒ 这条红。
  const ratio = box!.height / box!.width;
  expect(ratio, `卡片高宽比应约为 16:9（实测 ${box!.height}×${box!.width} = ${ratio.toFixed(3)}）`)
    .toBeGreaterThan(0.5);
  expect(ratio, `比例过头说明它不再是"跟着宽度的面"：${ratio.toFixed(3)}`).toBeLessThan(0.66);

  /*
   * 搜索保持实色，防止下层任务穿透干扰结果；浮层**不许画可见描边**。
   *
   * 🔴 2026-10-25 改量法（两处，都是"代理过期"而不是口径改变）：
   *  ① 描边：原来量 `border-top-width === 0px`。现在卡片带着一条 **2px 但颜色透明** 的边框
   *     （`.ht-search-overlay > *` 在 `borderless-controls.css` 里被统一成
   *     `border-color: transparent !important`，宽度来自面板自身那套盒模型）。
   *     "有没有可见描边"这件事的正确读法是**颜色**，不是宽度 —— 量宽度会把"透明的 2px"
   *     读成"画了框"。所以改成 `border-top-color` 必须是透明。
   *  ② 输入框：原来是 `outline-width === 0px`（"输入框不画焦点环"）。那个口径已被
   *     2026-10-24 的无障碍决定取代（`borderless-controls.css:44-51`：所有文本输入
   *     都要有可见键盘焦点环，据 WCAG 2.4.7 / 1.4.11）⇒ 现在拿到焦点**就该有**
   *     2px 主色环。
   *     🔴 2026-11-03 第三次改（换了机制，不是改口径）：环从 `outline` 换成 `box-shadow`
   *     （WebKit 的 `outline` 不跟随 `border-radius`）。所以这里量的是共用判据
   *     `./focus-ring` 的 `visibleFocusRing()`，环宽仍必须等于全局那条 token。
   *     ⚠️ 与 `assistant-resize-ux` 同一条口径、同一处出处，两边不许各写一套。
   */
  const appearance = await card.evaluate((el) => {
    const panel = getComputedStyle(el);
    const inputEl = el.querySelector('input')!;
    const shellEl = inputEl.closest<HTMLElement>('[data-input-shell="true"]')!;
    const input = getComputedStyle(inputEl);
    const shell = getComputedStyle(shellEl);
    const ringProbe = document.createElement('span');
    ringProbe.style.cssText = 'position:absolute;visibility:hidden;color:var(--ht-color-ring)';
    document.body.appendChild(ringProbe);
    const ringColor = getComputedStyle(ringProbe).color;
    ringProbe.remove();
    return {
      bg: panel.backgroundColor,
      borderColor: panel.borderTopColor,
      borderStyle: panel.borderTopStyle,
      inner: {
        outlineStyle: input.outlineStyle,
        outlineWidth: input.outlineWidth,
        outlineColor: input.outlineColor,
        outlineOffset: input.outlineOffset,
        boxShadow: input.boxShadow,
        backgroundColor: input.backgroundColor,
        ringColor,
      },
      shell: {
        outlineStyle: shell.outlineStyle,
        outlineWidth: shell.outlineWidth,
        outlineColor: shell.outlineColor,
        outlineOffset: shell.outlineOffset,
        boxShadow: shell.boxShadow,
        backgroundColor: shell.backgroundColor,
        ringColor,
      },
    };
  });
  expect(appearance.bg).not.toBe('rgba(0, 0, 0, 0)');
  expect(appearance.bg).toMatch(/^rgb\(/);
  expect(
    appearance.borderColor,
    '浮层画了可见描边（判颜色不判宽度：透明边框不算描边）',
  ).toBe('rgba(0, 0, 0, 0)');
  expect(
    visibleFocusRing(appearance.inner),
    `内层搜索输入不应再自画直角框：读数 ${JSON.stringify(appearance.inner)}`,
  ).toBeNull();
  const ring = visibleFocusRing(appearance.shell);
  expect(ring, `外层搜索输入壳的键盘焦点环不见了：读数 ${JSON.stringify(appearance.shell)}`).not.toBeNull();
  expect(ring!.widthPx, '外层搜索输入壳焦点环宽度不足').toBeGreaterThanOrEqual(1);

  await page.screenshot({ path: 'test-results/search-spotlight-empty.png', fullPage: false });

  // ⑨ 有结果的样子（截图给人看，判据不靠它）。
  await page.keyboard.type('锚点');
  await expect(
    surface.locator('[data-testid="search-panel-tasks"] [data-testid^="task-item-"]'),
    '打字后面板里应当出现命中的任务',
  ).toHaveCount(1);
  await page.screenshot({ path: 'test-results/search-spotlight-results.png', fullPage: false });

  // ⑩ 🔴 Esc **从输入框里**按 —— §7 第 80 条那个被上游吞掉的按键。
  await page.keyboard.press('Escape');
  await expect(surface, '焦点在输入框里时 Esc 必须能关掉浮层').toHaveCount(0);
  await expect(page.locator('[data-testid="task-list"]'), 'Esc 后回到下层视图').toBeVisible();
});

/**
 * 🔴 键盘全流程，焦点**始终**在面板输入框里（宿主挂捕获阶段才可能全部成立）。
 *
 * 为什么要 31 条任务：↵ 打开任务后宿主会把**列表里**那一行滚进视野
 *（2026-09-30 之前它只 `setView('tasks')` 就把 id 丢了，症状是"点了没反应"）。
 * 库里只有一两条时那行本来就在屏幕上，"滚没滚"这条判据永远成立 ——
 * 那正是"一条永远通过的判据比没有判据更糟"。所以先把目标行挤到屏幕外。
 */
test('🔴 真键盘：⌘K 开 → 输入 → ↓ 高亮并滚进视野 → ↵ 打开并把列表里那行滚进来 → ⌘K 关', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReturningApp(page, APP_URL);

  for (let i = 0; i < 30; i += 1) await addTask(page, `填充任务 ${i + 1}`);
  await addTask(page, '搜索滚动锚点 甲');
  await addTask(page, '搜索滚动锚点 乙');

  // ① ⌘K 不移动鼠标也能开（此刻焦点在顶栏 composer 上，浮层的输入框 autoFocus 会接管）。
  await page.keyboard.press('Meta+k');
  const surface = page.getByTestId('search-overlay-surface');
  await expect(surface, '⌘K 必须能打开搜索').toBeVisible();

  // ② 🔴 前提确实成立：焦点**真的**在面板输入框里。不先验这条，后面所有按键
  //    都可能是在测"焦点在别处"的另一条路（§7 元规则 2：判据要断言自己的前提）。
  await expect(
    page.getByTestId('search-panel-input'),
    '面板输入框必须自动拿到焦点，否则这套键盘判据测的不是 §7 第 80 条那条路',
  ).toBeFocused();

  await page.keyboard.type('搜索滚动锚点');
  const rows = surface.locator('[data-testid="search-panel-tasks"] [data-testid^="task-item-"]');
  // 两条命中：第一条 = 列表里的第 31 行（在屏幕外），第二条用来做"高亮 vs 没高亮"的对照。
  await expect(rows, '两条命中都该在面板里').toHaveCount(2);

  // ③ ↵ 在**没有光标**时什么都不做（光标还在输入框里 = 想接着打字）。
  await page.keyboard.press('Enter');
  await expect(surface, '光标在输入框里时回车不该关掉浮层').toBeVisible();

  // ④ ↓ 一次：光标落到第一条。高亮只有底色（`TaskRow.active`），所以判据是
  //    "第一条与第二条底色不一样"，而不是去比 token 的 rgb 字面量。
  await page.keyboard.press('ArrowDown');
  const bgOf = (index: number) =>
    rows.nth(index).evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await expect.poll(async () => (await bgOf(0)) !== (await bgOf(1))).toBe(true);
  const firstBg = await bgOf(0);
  const secondBg = await bgOf(1);
  expect(firstBg, `↓ 之后第一条必须有高亮底色：${firstBg} vs ${secondBg}`).not.toBe(secondBg);
  await page.screenshot({ path: 'test-results/search-spotlight-cursor.png', fullPage: false });

  // ⑤ 🔴 目标行此刻在**下面那一屏**的屏幕外（31 条任务，视口 900px）。
  //    ⚠️ 必须把面板子树排除掉：浮层是非模态的，面板里那条与列表里那条
  //    **共用同一个** `data-testid="task-item-<id>"`，裸定位器会撞 strict mode，
  //    更糟的是"命中面板那条"会让这条判据量错对象。
  const targetId = (await rows.first().getAttribute('data-testid'))!.replace('task-item-', '');
  const listRow = page.locator(
    `xpath=//*[@data-testid="task-item-${targetId}"][not(ancestor::*[@data-testid="search-panel"])]`,
  );
  await expect(listRow, '列表里应当有那一行（切到「全部」之前它在筛选外）').toHaveCount(1);
  const before = await listRow.boundingBox();
  expect(before, '列表里那一行有几何').not.toBeNull();
  expect(before!.y > 900 || before!.y < 0, `前提：目标行本来在视口外（y=${before!.y}）`).toBe(true);

  // ⑥ ↵ 打开：浮层关掉 + 列表里那一行被滚进视野。
  await page.keyboard.press('Enter');
  await expect(surface, '↵ 应当打开高亮那条并关掉浮层').toHaveCount(0);
  await expect(
    page.locator(`[data-testid="task-item-${targetId}"]`),
    '↵ 之后列表里那一行必须真的在屏幕上（"点了没反应"的反面）',
  ).toBeInViewport();

  // ⑦ ⌘K 再开：此刻浮层已关、焦点回到列表 —— 证明它**不挂在 `view === 'search'` 上**，
  //    任何一屏都能按（关掉后焦点归位的断言在 `app-mount.spec.tsx` 那组）。
  await page.keyboard.press('Meta+k');
  await expect(surface, '⌘K 也能再打开').toBeVisible();
  await expect(page.getByTestId('search-panel-input')).toBeFocused();
  await page.keyboard.press('Meta+k');
  await expect(surface, '⌘K 关（与 Esc 同一个出口）').toHaveCount(0);
  // ⑧ 开/关浮层都不许把页面滚走。🔴 探针量出来的因果链不是"焦点"：浮层挂在一根
  //    **和列表一样高**的内容列里（当时 docScrollHeight 2365），写成 `position: absolute`
  //    时卡片钉在**文档顶部**而不在看见的那一屏，输入框的 `autoFocus` 于是把整页
  //    滚回 0（打开前 scrollY=1465 → 打开后 0）。改成 `fixed` 后这一条才成立。
  //    ⚠️ 那三个数是工单 H11 **之前**的现场读数，留着是为了说清 `fixed` 是哪一条回归的解药；
  //    10-06 之后外壳钉死（文档恒等于一屏、滚动挂在 `.ht-content`），`fixed` 仍然是对的
  //    —— 它钉的是视口，而"祖先带 transform/filter 会把它降级"这条判据不受参照系影响。
  await expect(
    page.locator(`[data-testid="task-item-${targetId}"]`),
    '⌘K 关掉之后，刚打开的那一行必须**还**在屏幕上',
  ).toBeInViewport();
  await page.screenshot({ path: 'test-results/search-spotlight-after.png', fullPage: false });
});

/**
 * 🔴 焦点归位：关掉浮层后焦点要回到**打开它的那个控件**。
 *
 * 这条在真浏览器里此前**从来没成立过**，而 jsdom 那组没有覆盖它：
 * 记录触发器的那个 effect 跑在面板 `autoFocus` **之后**，读到的 `activeElement`
 * 是浮层自己的输入框 —— 它随浮层一起卸载，于是"还回去"落在一个不存在的节点上，
 * 实测 `document.activeElement` 停在 `BODY`（下一次 Tab 从页首重新数）。
 *
 * 判据故意把 composer 挤到**屏幕外**：composer 住在列表上方，页面滚下去之后，
 * 裸 `focus()` 会把它滚回视野 ⇒ 这一条同时钉住"还焦点"和"还焦点不许顺手滚页"。
 */
test('关掉搜索后焦点回到开它的那个框，且不许把页面滚回顶部', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReturningApp(page, APP_URL);
  const composer = page.getByTestId('capture-input');
  for (let i = 0; i < 30; i += 1) await addTask(page, `焦点归位 ${i + 1}`);
  // 🔴 真点一下 composer 再滚：探针实测**提交之后焦点不在 composer 上**
  //（Enter 交完就交出去了），拿那条当"触发器"会测到 null → 兜底，量不到这一支。
  await composer.click();
  // 🔴 工单 H11 之后外壳不滚（文档恒等于一屏），`window.scrollTo` 是一条**空操作**，
  //    下面那条"composer 已在屏幕外"的前提会当场红。滚动宿主换成了 `.ht-content`，
  //    量的还是同一件事（把触发器挤到可视区之外），参照系换了个名字。
  const hostScrolled = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.ht-content');
    if (!el) return -1;
    el.scrollTop = 1200;
    return Math.round(el.scrollTop);
  });
  expect(
    hostScrolled,
    '把 `.ht-content` 的 scrollTop 推到 1200 之后读数仍是 ' +
      String(hostScrolled) +
      ' ⇒ 内容列不是滚动宿主（H11 那条裁决变了），下面几条前提全部失去基准',
  ).toBeGreaterThan(0);
  await page.waitForTimeout(150);
  await expect(composer, '前提：触发器就是 composer').toBeFocused();
  await expect(
    composer,
    '前提：composer 已经在屏幕外（否则"不许滚页"这条永远通过）',
  ).not.toBeInViewport();

  await page.keyboard.press('Meta+k');
  const surface = page.getByTestId('search-overlay-surface');
  await expect(surface, '⌘K 打开').toBeVisible();
  await expect(
    composer,
    '开着浮层时页面不许跳回顶部（`fixed` 的判据）',
  ).not.toBeInViewport();

  await page.keyboard.press('Escape');
  await expect(surface, 'Esc 关掉').toHaveCount(0);
  await expect(composer, '焦点必须回到开它的那个框，而不是丢在 BODY 上').toBeFocused();
  await expect(
    composer,
    '还焦点不许顺手把页面滚回去（`focus({ preventScroll })` 的判据）',
  ).not.toBeInViewport();
});

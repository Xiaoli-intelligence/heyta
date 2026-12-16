/**
 * 日历捕获的真浏览器验收（R11 批五）
 * ===================================
 *
 * DOM 那一层（`apps/web/tests/calendar-capture.spec.tsx`）钉的是数据形状；
 * 这一层钉的是**用户真的看得见**：点页头那个 `+`、敲字、回车，
 * 任务条出现在**他刚指着的那一格**里。
 *
 * 🔴 为什么这条必须走真浏览器而不是 jsdom：
 *   "落进那一格"要同时穿过 输入 → `parseCapture` → op-log → IndexedDB →
 *   reducer → 重渲染 → `groupTasksByDueDate` → 格子。
 *   jsdom 里断"store 里有这条"只证明前半段（§7 元规则：探针够不着的那一段
 *   在输出上长得和"它坏了"一模一样）。
 */

import { expect, test, type Page } from '@playwright/test';

import { openReturningApp, switchTheme, switchView } from './helpers';

const APP_ZH = '/?lang=zh-CN';
const BOARD = '[data-testid="calendar-board"]';
const MONTH_CARD = '[data-testid="calendar-board-month-card"]';
/**
 * 证据落在**受版本控制**的目录里（`e2e/test-results/` 每趟会被清掉）。
 * 🔴 两条用例同一个口径：原来只有第 1 条拍、且拍进 `test-results/` 再由人复制，
 *    于是"这条主张只有 DOM 断言撑着"（§4.05 记的那枚缺口）。走 `test-results` 那形状还有个硬约束：
 *    重拍装置只把**目标目录里已存在同名文件**的产物拷回去，一枚**新增**的图永远拷不进去 ——
 *    就地写才是这里能用的形状（`calendar-day` / `profile-panel` 那几枚 spec 早就这么写）。
 */
const SHOT = (name: string): string => `../apps/web/evidence/calendar-capture/${name}.png`;

async function gotoCalendar(page: Page): Promise<void> {
  // 🔴 2026-10-25：改走 `switchView`（helpers 里那一处收口）。窄档（≤768px）的 rail 是
  // `nav.ht-compact-rail` 下的**普通 button**，那里没有 `role="tab"` ⇒ 直接点 tab 会在
  // 窄屏那一刻死等到 60 秒超时（"日期底部与窄屏"这条就是这么红的）。
  // 这一处收口已经把四条真路径都写好了：宽档 tab / 宽档「更多」/ 塌缩档常驻 button / 塌缩档面板。
  await switchView(page, '日历');
  await expect(page.locator(BOARD)).toBeVisible();
  await expect(page.locator(MONTH_CARD)).toBeVisible();
}

test('🔴 点 `+` → 输入一句话 → 任务条出现在**刚指着的那一格**里', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.setViewportSize({ width: 1280, height: 900 });
  await openReturningApp(page, APP_ZH);
  await gotoCalendar(page);

  // ── 选**明天**那一格（不是今天，否则"落在选中那格"与"落在今天"分不出来）──
  const target = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate(),
    ).padStart(2, '0')}`;
  });
  // ── 页头那个 `+`，然后输入框必须**说出落点** ──────────────────────
  await page.getByRole('button', { name: '往选中那天加一条' }).click();
  // 选中日期本身会打开编辑器；上面的 `+` 测的是同一个入口，避免重复切换将它关闭。
  await page.locator(`[data-testid="calendar-cell-${target}"]`).click();
  const [ty, tm, td] = target.split('-').map(Number);
  /*
   * 🔴 这一句原来写的是 `getByText('10月')` —— 一句**绝对月份**，它只在"跑这一趟时
   * 日历正好停在 2026 年 10 月"时成立。2026-11-04 那一趟的首个错误就是它：
   * `Locator: getByText('10月').first()` / `Error: element(s) not found`
   * （日历画的是 11 月）—— 它测的其实是"今天是几月"，不是这一条用例主张的任何事。
   *
   * 本义是"点中的那一格真的把编辑器**锚到了那一天**"。编辑器自己就把这件事说出来了：
   * `CalendarCapturePopover` 的根节点是 `role="dialog"`，`aria-label` 就是落点日期
   * （`dayTitle`，`{month}月{day}日 星期{weekday}`）。所以判据改钉那个名字 ——
   * 比原来的月份字面量更严：月份只能说明"日历翻在那一页"，日期才说明"锚的是那一格"。
   */
  const popover = page.locator('[data-testid="calendar-capture"]');
  await expect(popover).toBeVisible();
  await expect(
    popover,
    `编辑器锚到的不是点中的那一天（${target}）`,
  ).toHaveAttribute('aria-label', new RegExp(`^${String(tm)}月${String(td)}日`, 'u'));
  const input = page.locator('[data-testid="capture-input"]');
  await expect(input).toBeVisible();
  const placeholder = (await input.getAttribute('placeholder')) ?? '';
  expect(
    placeholder,
    `输入框没说清这条会落在哪一天（实测 placeholder=「${placeholder}」）`,
  ).toContain(`${String(tm)}月${String(td)}日`);
  void ty;

  const STAMP = `捕获-${Date.now().toString().slice(-6)}`;
  await input.fill(STAMP);
  await page.keyboard.press('Enter');

  // ── 真落库、真渲染：那一格里画出了这条任务条 ─────────────────────
  const cell = page.locator(`[data-testid="calendar-cell-${target}"]`);
  await expect(cell.locator('[data-testid$="-bar-title"]')).toHaveText([STAMP]);
  // 🔴 这里**不写**"别的格子里没有它"那种断言：选中的就是目标格，
  //    任何"未选中格子数为 0"的写法都恒真（§7 元规则 2）。
  //    "没跑偏到今天"由第二条用例从反面钉：锚点是明天、输入是后天 ⇒ 落在后天。

  await page.screenshot({ path: SHOT('calendar-capture'), fullPage: false });
  expect(errors, `控制台报错：${errors.join(' | ')}`).toEqual([]);
});

test('🔴 输入里写了「明天」时以**输入**为准：在 3 号那一格里写「后天」，落在 5 号', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openReturningApp(page, APP_ZH);
  await gotoCalendar(page);

  const [dayAfter, dayAfter2] = await page.evaluate(() => {
    const fmt = (offset: number): string => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate(),
      ).padStart(2, '0')}`;
    };
    return [fmt(1), fmt(2)];
  });

  // 先打开编辑器，再选中"明天"那一格 —— 锚点就是它。
  await page.getByRole('button', { name: '往选中那天加一条' }).click();
  await page.locator(`[data-testid="calendar-cell-${dayAfter}"]`).click();

  const STAMP = `覆盖-${Date.now().toString().slice(-6)}`;
  await page.locator('[data-testid="capture-input"]').fill(`后天 ${STAMP}`);
  await page.keyboard.press('Enter');

  // 落在**后天**那一格，而不是锚点那一格。
  await expect(
    page.locator(`[data-testid="calendar-cell-${dayAfter2}"] [data-testid$="-bar-title"]`),
  ).toHaveText([STAMP]);
  await expect(
    page.locator(`[data-testid="calendar-cell-${dayAfter}"] [data-testid$="-bar-title"]`),
  ).toHaveCount(0);
  // 🔴 这张是**这一条主张唯一的界面证据**：上面两个断言只说明"数据落对了格子"，
  //    而"用户看得见它落在 5 号那一格、3 号那一格是空的"必须有一张图（§6.2 规定一）。
  //    原来整个 spec 只有第 1 条拍 ⇒ 这条一直只有 DOM 撑着（§4.05 登记的那枚缺口）。
  await page.screenshot({ path: SHOT('calendar-capture-input-wins'), fullPage: false });
});

test('🔴 日期底部与窄屏：编辑器不越出视口，并留下四端视觉证据', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await openReturningApp(page, APP_ZH);
  await gotoCalendar(page);

  const viewLabel = page.getByTestId('calendar-view-dropdown-trigger').locator('span').last();
  await expect(viewLabel).toHaveText('月');
  expect(await viewLabel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  const openBottomCapture = async (): Promise<void> => {
    // 网格 DOM 顺序是日期顺序，最后一格能稳定覆盖“锚点靠近底部”的形状。
    const bottomCell = page.locator('[data-testid^="calendar-cell-"]').last();
    await bottomCell.click();
    // 点击日期会按产品语义直接打开一次；关闭后再用页头 `+` 重新打开，
    // 这样测到的是相同日期锚点，而不是让浮层遮住待点击的底部格子。
    await expect(page.locator('[data-testid="calendar-capture"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="calendar-capture"]')).toHaveCount(0);
    await page.getByRole('button', { name: '往选中那天加一条' }).click();
    await expect(page.locator('[data-testid="calendar-capture"]')).toBeVisible();
  };

  const assertInsideViewport = async (): Promise<void> => {
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const rect = await page.locator('[data-testid="calendar-capture"]').boundingBox();
    expect(rect, '日期编辑器没有真实几何尺寸').not.toBeNull();
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.y).toBeGreaterThanOrEqual(0);
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(rect!.y + rect!.height).toBeLessThanOrEqual(viewport.height + 1);
  };

  await openBottomCapture();
  await assertInsideViewport();
  await page.screenshot({ path: SHOT('calendar-capture-375-light'), fullPage: false });

  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="calendar-capture"]')).toHaveCount(0);
  await switchTheme(page, 'dark');
  await openBottomCapture();
  await assertInsideViewport();
  await page.screenshot({ path: SHOT('calendar-capture-375-dark'), fullPage: false });

  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openBottomCapture();
  await assertInsideViewport();
  await page.screenshot({ path: SHOT('calendar-capture-1440-dark'), fullPage: false });

  await page.keyboard.press('Escape');
  await switchTheme(page, 'light');
  await openBottomCapture();
  await assertInsideViewport();
  await page.screenshot({ path: SHOT('calendar-capture-1440-light'), fullPage: false });
});

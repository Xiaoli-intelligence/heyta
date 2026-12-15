/** 从侧栏访问时间线，再返回原日历档位。 */
import { expect, test, type Page } from '@playwright/test';

import { openReturningApp, switchView } from './helpers';

const APP_ZH = '/?lang=zh-CN';
const BOARD = '[data-testid="calendar-board"]';
const TIMELINE = '[data-testid="timeline-view"]';
const VIEW_SELECT = '[data-testid="calendar-view-select"]';

function watchConsole(page: Page): string[] {
  const lines: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') lines.push(`[console.error] ${msg.text()}`);
  });
  page.on('pageerror', (err) => lines.push(`[pageerror] ${err.message}`));
  return lines;
}

async function gotoCalendar(page: Page): Promise<void> {
  await page.getByRole('tab', { name: '日历' }).click();
  await expect(page.locator(BOARD)).toBeVisible();
}

/**
 * 在**任务页**播一条带截止的任务（走真实输入框 ⇒ 真 op 落库）。
 *
 * 🔴 必须在进日历**之前**做：捕获输入框住在任务页，进了日历就没有它了
 * （`calendar-week.spec.ts` 里那条顺序约束抄过来的）。
 * ⚠️ 更正（2026-10-03，R14 之后）：原文「刻意不写时刻（`明天16:00` 那种）：
 *   `parseCapture` 只认日历日，实测 `明天16:00 X` 的标题是「16:00 X」」已经过时 ——
 *   `16:00` 现在会被解析成时刻并从标题里带走。
 *   这一条**仍然**只用不带时刻的写法，但理由换了：这里判的是"档位换过去之后
 *   排得出东西"，标题要逐字等于我写的才钉得住；时刻的判据在
 *   `calendar-day.spec.ts`（挂在同一小时）与 `apps/web/tests/due-date-edit.spec.tsx`
 *   （写进 op 的那一分钟），不在这一条里混。
 * 为什么要播一条：空时间线的证据只到"这一屏换掉了"，
 * 而"换过去之后**排得出东西**"才是这一档存在的理由（§6.2 规定一）。
 */
async function seedDatedTask(page: Page, stamp: string): Promise<void> {
  const composer = page.locator('input[placeholder^="添加任务"]');
  await composer.fill(`明天 家族档-${stamp}`);
  await composer.press('Enter');
  await expect(
    page.getByRole('checkbox', { name: `完成：家族档-${stamp}` }),
  ).toBeVisible();
}

test('🔴 侧栏选「时间线」⇒ 这一屏真的换成时间线，而 rail 回得来', async ({ page }) => {
  const errors = watchConsole(page);
  const stamp = Date.now().toString().slice(-6);
  await page.setViewportSize({ width: 1280, height: 900 });
  await openReturningApp(page, APP_ZH);
  await seedDatedTask(page, stamp);
  await gotoCalendar(page);

  await expect(page.locator(VIEW_SELECT + ' option[value="timeline"]')).toHaveCount(0);
  await switchView(page, '时间线');
  await expect(page.locator(TIMELINE)).toBeVisible();
  // 🔴 月历**整块换掉**，不是叠在下面：两屏同时挂在 DOM 里意味着
  //    内容区没按视图分叉，那"切过去"只是盖了一层。
  await expect(page.locator(BOARD)).toHaveCount(0);
  // 切过去之后**排得出东西**（不是只换了个空壳）。
  await expect(page.locator('[data-testid^="timeline-point-"]').first()).toBeVisible();
  // 页头标题跟着走（R9 那一类"标题是上一个视图的残留"在这里会现形）。
  await expect(page.locator('.ht-header__title')).toHaveText('时间线');
  // 🔴 截图前把指针从 rail 上挪开，并**等那个淡出走完**：rail 的名字气泡
  //    （`.ht-rail__label`，`position: fixed` + `opacity` 过渡）正好落在内容区
  //    左上，会盖住时间线第一行的日期。实测第一版没等 ⇒ 气泡半透明地压在图上。
  //    ⚠️ 它 `pointer-events: none`，挡不住点击，所以不是功能缺陷 —— 但证据图要能读。
  await page.mouse.move(900, 600);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/calendar-family-timeline.png', fullPage: false });

  await gotoCalendar(page);
  await expect(page.locator(BOARD)).toBeVisible();
  expect(await page.locator(VIEW_SELECT).inputValue(), '回来时档位被那次跳转改掉了').toBe('month');
  expect(errors, `控制台报错：${errors.join(' | ')}`).toEqual([]);
});

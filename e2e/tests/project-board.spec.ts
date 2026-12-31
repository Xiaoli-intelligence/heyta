import { expect, test } from '@playwright/test';
import { openReturningApp } from './helpers';

test.use({ hasTouch: true, viewport: { width: 1440, height: 900 } });
for (const mode of ['鼠标', '触摸', '侧栏'] as const) {
  test('跨清单移动 · ' + mode, async ({ page }, info) => {
    await openReturningApp(page);
    const input = page.getByTestId('capture-input');
    await input.fill('归档会议纪要');
    await input.press('Enter');
    await expect(page.getByTestId('task-list')).toContainText('归档会议纪要');
    await page.getByRole('button', { name: '新建清单', exact: true }).click();
    const dialog = page.getByTestId('category-create-dialog');
    await dialog.locator('#ht-category-create-name').fill('进行中');
    await dialog.getByRole('button', { name: '创建清单', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    if (mode === '侧栏') {
      await page
        .getByRole('button', { name: /^收集箱/ })
        .first()
        .click();
      const target = page
        .locator('[data-testid^="project-"][data-testid$="-row"]')
        .filter({ hasText: '进行中' })
        .first();
      const item = page
        .locator('[data-testid^="task-draggable-"]')
        .filter({ hasText: '归档会议纪要' })
        .first();
      await expect(item).toBeVisible({ timeout: 4000 });
      await item.dragTo(target);
      // 整行中央可能是「移入文件夹」，必须进入目标清单后再断言。
      await target.getByRole('button', { name: '进行中', exact: true }).click();
      await expect(page.getByRole('heading', { name: '进行中', exact: true })).toBeVisible();
      await expect(page.getByTestId('task-list')).toContainText('归档会议纪要');
    } else {
      await page.getByRole('button', { name: /^收集箱/ }).first().click();
      await page.getByTestId('sidebar-inbox-options').click();
      await page.getByTestId('sidebar-layout-project').click();
      const from = page.getByTestId('kanban-col-inbox');
      const to = page.locator('[data-testid^="kanban-col-"]').filter({ hasText: '进行中' }).first();
      const handle = from.locator('[data-testid^=kanban-drag-]').first();
      await expect(handle).toBeVisible();
      await expect(to).toBeVisible();
      const start = (await handle.boundingBox())!,
        end = (await to.boundingBox())!;
      const x = start.x + start.width / 2,
        y = start.y + start.height / 2;
      const dx = end.x + end.width / 2,
        dy = end.y + end.height / 2;
      if (mode === '鼠标') {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(dx, dy, { steps: 20 });
        await page.mouse.up();
      } else {
        const client = await page.context().newCDPSession(page);
        const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', a: number, b: number) =>
          client.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: type === 'touchEnd' ? [] : [{ x: a, y: b }],
          });
        await send('touchStart', x, y);
        await send('touchMove', x + 15, y);
        await send('touchMove', dx, dy);
        await send('touchEnd', dx, dy);
      }
      await expect(to).toContainText('归档会议纪要');
      await expect(from).not.toContainText('归档会议纪要');
    }
    await page.screenshot({ path: info.outputPath('moved.png') });
    await page.reload();
    if (mode === '侧栏') {
      await page.getByTestId('sidebar-inbox-options').click();
      await page.getByTestId('sidebar-layout-project').click();
    }
    const destination = page.getByRole('region', { name: '进行中 1', exact: true });
    await expect(destination).toContainText('归档会议纪要');
    await expect(page.getByTestId('kanban-col-inbox')).not.toContainText('归档会议纪要');
    await page.screenshot({ path: info.outputPath('reloaded.png') });
  });
}

test('任务页切换布局保留当前清单，列内添加后可调优先级并撤销', async ({ page }) => {
  await openReturningApp(page);
  const id = (key: string) => page.getByTestId(key);
  await page.getByRole('button', { name: '新建清单', exact: true }).click();
  await page.locator('#ht-category-create-name').fill('选题');
  await page.locator('#ht-category-create-name').press('Enter');
  await expect(page.getByRole('heading', { name: '选题', exact: true })).toBeVisible();
  const menu = page.locator('[data-testid^="project-"][data-testid$="-row"]').filter({ hasText: '选题' }).locator('summary').first();
  await menu.press('Enter');
  await id('sidebar-layout-priority').press('Escape');
  await expect(menu).toBeFocused();
  await expect(id('sidebar-layout-priority')).toBeHidden();
  await menu.click();
  await expect(id('sidebar-layout-project')).toHaveCount(0);
  await id('sidebar-layout-priority').click();
  await id('kanban-add-priority-0').click();
  await page.locator('#board-name').fill('列出提纲');
  await id('board-save').click();
  const from = id('kanban-col-priority-0');
  await expect(from).toContainText('列出提纲');
  await from.locator('[data-testid^=kanban-drag-]').press('Enter');
  await page.locator('.ht-row__board-choices button').first().click();
  await expect(id('kanban-col-priority-3')).toContainText('列出提纲');
  await id('board-undo-action').click();
  await expect(from).toContainText('列出提纲');
  await menu.click();
  await id('sidebar-layout-list').click();
  await expect(id('task-list')).toContainText('列出提纲');
  await expect(page.getByRole('heading', { name: '选题', exact: true })).toBeVisible();
});

test('窄屏侧栏切换布局后收起，刷新后可从原处返回列表', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReturningApp(page);
  const id = (key: string) => page.getByTestId(key);
  await id('task-scope-toggle').click();
  await id('sidebar-inbox-options').click();
  await id('sidebar-layout-priority').click();
  await expect(id('sidebar-inbox-options')).toBeHidden();
  await expect(id('kanban-col-priority-3')).toBeVisible();
  await page.reload();
  await expect(id('kanban-col-priority-3')).toBeVisible();
  await id('task-scope-toggle').click();
  await id('sidebar-inbox-options').click();
  await expect(id('sidebar-layout-priority')).toHaveAttribute('aria-pressed', 'true');
  await id('sidebar-layout-list').click();
  await expect(id('capture-input')).toBeVisible();
});

test('看板整张卡片响应悬停与选中，切换时不留白边也不挤动文字', async ({page}) => {
  await openReturningApp(page);
  const input = page.getByTestId('capture-input');
  await input.fill('核对下周安排');
  await input.press('Enter');
  await page.getByTestId('sidebar-inbox-options').click();
  await page.getByTestId('sidebar-layout-priority').click();
  const card = page.locator('.ht-row__board-card').filter({hasText: '核对下周安排'});
  const row = card.locator('[data-testid^="task-item-"]');
  await expect(row).toBeVisible();
  const rect = await card.boundingBox();
  const initial = await row.evaluate(el => getComputedStyle(el).backgroundColor);
  await row.hover({position: {x: 20, y: 1}});
  await expect.poll(() => row.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(initial);
  const fullCard = async () => {
    // 详情窗格打开时列宽会变，行必须始终贴合当下卡片的四边。
    const current = await card.boundingBox();
    expect(current?.height).toBe(rect?.height);
    expect(await row.boundingBox()).toEqual(current);
    await expect(row).toHaveCSS('padding-block-start', '0px');
    await expect(row).toHaveCSS('padding-block-end', '0px');
    await expect(row).toHaveCSS('border-radius', '0px');
  };
  await fullCard();
  await row.locator('[data-testid^="task-row-"]').click();
  await page.mouse.move(0, 0);
  await expect(row).toHaveAttribute('aria-current', 'true');
  await fullCard();
  const surface = await card.evaluate(el => getComputedStyle(el).backgroundColor);
  const canvas = await page.locator('.ht-content').filter({has: card}).first().evaluate(el => getComputedStyle(el).backgroundColor);
  expect(surface).not.toBe(canvas);
  await expect(row).toHaveCSS('background-color', surface);
  const ring = () => card.evaluate(el => {
    const frame = getComputedStyle(el, '::after');
    return [frame.borderStyle, frame.borderColor, frame.pointerEvents];
  });
  const color = await card.evaluate(el => getComputedStyle(el).getPropertyValue('--ht-color-ring').trim());
  expect(color).toBeTruthy();
  const selected = await ring();
  expect(selected[0]).toBe('solid');
  expect(selected[1]).not.toBe(surface);
  expect(selected[2]).toBe('none');
  await row.hover();
  await expect(row).toHaveCSS('background-color', surface);
  expect(await ring()).toEqual(selected);
});

test('新建清单遇到重名，侧栏切换为抽屉再展开仍保留输入和焦点', async ({ page }) => {
  await openReturningApp(page);
  const create = page.getByRole('button', { name: '新建清单', exact: true });
  const dialog = page.getByTestId('category-create-dialog');
  const name = dialog.locator('#ht-category-create-name');
  await create.click();
  await name.fill('交付复核');
  await name.press('Enter');
  await expect(dialog).toHaveCount(0);
  await create.click();
  await name.fill('交付复核');
  await name.press('Enter');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  for (const width of [390, 820, 320, 1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator('.ht-scope-drawer[open]')).toHaveCount(width <= 768 ? 1 : 0);
    await expect(name).toBeVisible();
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('交付复核');
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    const targets = dialog.locator('.ht-category-colors__palette button');
    await expect(targets.first()).toBeVisible();
    expect(await targets.evaluateAll(items => items.every(item =>
      item.clientWidth >= 44 && item.clientHeight >= 44))).toBe(true);
  }
  await name.fill('下周复核');
  await name.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('task-scope-toggle')).toBeFocused();
  await expect(page.getByRole('heading', { name: '下周复核', exact: true })).toBeVisible();
});

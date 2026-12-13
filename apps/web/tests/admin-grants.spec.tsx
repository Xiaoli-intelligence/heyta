/**
 * 「发放」那一格的判据（后台侧，ADR-0076）。
 * ==========================================
 *
 * 风险不在"能不能点"，在**界面会不会替服务端说一句它不知道的话**。五条各自的形状：
 *
 *   1. 🔴 **收回是两步**：第一次点一个请求都不发。它会让一个人立刻失去一项
 *      他现在能用的能力 —— 与公告下架、退款批准同一档（危险但可逆的那一级）。
 *   2. 🔴 **交付不了的那一档留在下拉里**，只多一个后缀。把它从列表里删掉 =
 *      把"现在发不了"说成"这一档不存在"，而那一格是**这一刻**的实例状态。
 *   3. 🔴 **天数上界念的是服务端随响应给的那个数**（这里故意用一个界面上
 *      绝对写不出来的 `1234`）。写死一份的话，下一次改上界就是两处不同步。
 *   4. 🔴 **三个动作打三条不同的端点**，而「免费升级」的请求体里**没有天数** ——
 *      那一条是"它一天都不加"这件事在界面上的唯一可见证明。
 *   5. 🔴 被 409 拒时说出**服务端给的那枚码对应的句子**，且**不清空表单**：
 *      运营改一格再点的应该是他刚填的那几格；把表单洗掉会让他忘了自己填过谁。
 *
 * ⚠️ 与 `admin-panel.spec.tsx` 同一告诫：这些不是安全判据。授权由服务端
 * `requireAdmin` 承担，三道闸门由 `server/tests/admin-subscription-grant.spec.ts` 钉。
 * 这一组只钉"界面说的话是不是服务端说的那句"。
 *
 * 变异验证（四臂）：把收回改成一步 ⇒ 第 1 条红；把不可交付的档位 `filter` 掉 ⇒ 第 2 条红；
 * 把 hint 里的 `{max}` 换成写死的 3650 ⇒ 第 3 条红；让 upgrade 复用 grant 那条端点 ⇒ 第 4 条红。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@heyta/i18n';

import { validGrantDays } from '../src/features/admin/sections/GrantComposer.js';
import { AdminPanel } from '../src/features/admin/AdminPanel.js';
import { __resetAdminForTests, useAdminStore } from '../src/features/admin/store.js';
import { useSyncStore } from '../src/features/sync/store.js';

// jsdom 缺这几个 DOM 方法，而 Radix Select 的指针交互会用到它们。补空实现即可 ——
// 只影响「用户详情抽屉」那一档没有隐藏原生 <select> 的下拉（见 setField('档位')）。
const domProto = globalThis.Element.prototype as unknown as Record<string, unknown>;
if (typeof domProto.hasPointerCapture !== 'function') domProto.hasPointerCapture = (): boolean => false;
if (typeof domProto.setPointerCapture !== 'function') domProto.setPointerCapture = (): void => {};
if (typeof domProto.releasePointerCapture !== 'function') domProto.releasePointerCapture = (): void => {};
if (typeof domProto.scrollIntoView !== 'function') domProto.scrollIntoView = (): void => {};
// Radix Select 的浮层（Popper）用 ResizeObserver 定位；jsdom 没有它，补一个空实现，
// 否则 `RS.Content` 挂载即抛错、`[role="option"]` 永远不出现。
if (typeof (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver !== 'function') {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;

interface Call {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}

const OVERVIEW = {
  users: { total: 3, verified: 3, admins: 1, locked: 0 },
  subscriptions: { total: 1, active: 1, entitledStatuses: ['active'], byStatus: [] },
  orders: { total: 0, byStatus: [], paidByCurrency: [] },
  coupons: { total: 0, enabled: 0, settledRedemptions: 0 },
  invites: { codes: 0, codesDisabled: 0, referrals: 0, referralsActivated: 0, referralsRewarded: 0 },
};

const NOW = Date.now();
const DAY = 86_400_000;

/**
 * 🔴 一份**故意把上界改成非默认值**的档位投影。
 *
 * `1234` 不是随手挑的：它是一个人在界面上**永远写不出来**的数（真实上界是 3650）。
 * 如果哪一天 hint 里那个数被写死成 3650，这一条就会红 —— 而那正是本文件头第 3 条要防的。
 */
const SKUS_BODY = {
  skus: [
    { priceId: 'hosted-monthly', grants: ['hosting'], sellable: true },
    { priceId: 'hosted-ai-monthly', grants: ['hosting', 'ai', 'automation'], sellable: false },
  ],
  grantDaysMax: 1234,
};

const GRANT_ROWS_BODY = {
  items: [
    {
      id: 3,
      userId: 5,
      actorUserId: 1,
      action: 'grant',
      sku: 'hosted-ai-monthly',
      days: 30,
      grants: ['hosting', 'ai', 'automation'],
      beforePeriodEnd: null,
      afterPeriodEnd: NOW + 30 * DAY,
      reason: '内测授权',
      createdAt: NOW,
    },
    {
      id: 2,
      userId: 7,
      actorUserId: 1,
      action: 'revoke',
      sku: null,
      days: null,
      grants: [],
      beforePeriodEnd: NOW + 3 * DAY,
      afterPeriodEnd: NOW,
      reason: '内测结束',
      createdAt: NOW - 1000,
    },
  ],
  total: 2,
  limit: 50,
  offset: 0,
};

function stubFetch(responder: (call: Call) => { status: number; body: unknown }): Call[] {
  const calls: Call[] = [];
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const call: Call = {
      url,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
    };
    calls.push(call);
    const { status, body } = responder(call);
    return Promise.resolve({
      status,
      ok: status >= 200 && status < 300,
      json: () => Promise.resolve(body),
    } as unknown as Response);
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

let GRANT_ROWS: unknown = GRANT_ROWS_BODY;
let GRANT_POST = { status: 200, body: { ok: true, subscription: {}, audit: {} } } as {
  status: number;
  body: unknown;
};

const okAll = (call: Call): { status: number; body: unknown } => {
  if (call.method !== 'GET') return GRANT_POST;
  if (call.url.includes('/skus')) return { status: 200, body: SKUS_BODY };
  // ⚠️ 判序是刻意的：`/subscriptions/grants` 里也含 `/subscriptions`，
  // 先判后者会让发放记录那一页拿到订阅列表，于是这一组测的是一个不存在的响应形状。
  if (call.url.includes('/subscriptions/grants')) return { status: 200, body: GRANT_ROWS };
  if (call.url.includes('/overview')) return { status: 200, body: OVERVIEW };
  return { status: 200, body: { items: [], total: 0, limit: 50, offset: 0 } };
};

async function renderPanel(): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <I18nProvider locale="zh-CN">
        <AdminPanel />
      </I18nProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return container;
}

async function clickTab(label: string): Promise<void> {
  const el = container;
  if (el === undefined) throw new Error('先渲染');
  const tab = [...el.querySelectorAll('[role="tab"]')].find((node) => node.textContent === label);
  if (tab === undefined) throw new Error(`没有这个 tab：${label}`);
  await act(async () => {
    (tab as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** 按可见文字找一个按钮。 */
function buttonBy(label: string): HTMLButtonElement | undefined {  const el = container;
  if (el === undefined) throw new Error('先渲染');
  return [...el.querySelectorAll('button')].find(
    (node) => (node.textContent ?? '').trim() === label,
  ) as HTMLButtonElement | undefined;
}

async function clickButton(label: string): Promise<void> {
  const button = buttonBy(label);
  if (button === undefined) throw new Error(`没有这个按钮：${label}`);
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/**
 * 按**包含**找一个可点元素并点它。
 *
 * 用户列表那一行的文字除了邮箱还带着徽标与注册时间，`buttonBy` 那种逐字相等
 * 的找法在它身上永远找不到 —— 而"永远找不到"在这里会被读成"这一行没有入口"。
 *
 * 🔴 迁移后用户列表是 hta `DataTable`：行是 `<tr class="hta-table__row">`（点行触发
 *    `onRowClick` 打开详情），不再是 `<button>`。所以这里先找按钮、找不到再退到表格行。
 */
async function clickButtonContaining(needle: string): Promise<void> {
  const el = container;
  if (el === undefined) throw new Error('先渲染');
  const button = [...el.querySelectorAll('button')].find(
    (node) => (node.textContent ?? '').includes(needle),
  ) as HTMLButtonElement | undefined;
  if (button !== undefined) {
    await act(async () => {
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return;
  }
  const row = [...el.querySelectorAll<HTMLTableRowElement>('[data-testid="admin-users"] tbody tr')].find(
    (node) => (node.textContent ?? '').includes(needle),
  );
  if (row === undefined) throw new Error(`没有含这段文字的可点行：${needle}`);
  await act(async () => {
    row.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/**
 * 填一个字段。
 *
 * 重构后的「发放」表单换了三处控件形态（`GrantsSection.tsx` / `GrantComposer.tsx`）：
 *   · 「账号编号」不再是手抄编号输入框，而是统一用户选择器 `UserPicker`（`#admin-grant-user`，
 *     输入编号后回车选定 —— 见 `UserPicker` 的 `pickNumeric`）；
 *   · 「档位」是 hta `Select`（Radix Select）。它在表单内会渲染一枚隐藏的原生 `<select>`
 *     （Radix `SelectBubbleInput`），value 即 `priceId`；改它并派发 `change` 即可更新 state；
 *   · 「天数」「理由」是 `FormField` 产出的 `#admin-grant-days` / `#admin-grant-reason`。
 */
async function setField(label: string, value: string): Promise<void> {
  const el = container;
  if (el === undefined) throw new Error('先渲染');

  if (label === '账号编号') {
    const input = el.querySelector<HTMLInputElement>('#admin-grant-user');
    if (input === null) throw new Error('没有用户选择器');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return;
  }

  if (label === '档位') {
    // 主「发放」格：Select 在 `<form>` 内，Radix 会渲染隐藏原生 `<select>`（value=priceId），
    // 直接改它最快、最稳。
    const sel = el.querySelector<HTMLSelectElement>('select');
    if (sel !== null) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, value);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      return;
    }

    // 用户详情抽屉里的 `GrantComposer`：那枚 Select **不在** `<form>` 内，Radix 因此
    // 不渲染隐藏原生 `<select>`，只能真正驱动 Radix 下拉：
    //   ① 等 `GrantComposer` 挂载时的 `loadGrantBoard()`（拉 /skus）落地；
    //   ② 触发 trigger 的 pointerdown 打开下拉（内容渲染到 document.body 的 portal）；
    //   ③ 按 `grantBoard.skus` 的顺序取目标 priceId 对应的第 idx 个 option 并点选。
    await act(async () => {
      for (let i = 0; i < 50 && (useAdminStore.getState().grantBoard?.skus?.length ?? 0) === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });
    const trigger = el.querySelector<HTMLButtonElement>('#admin-grant-sku');
    if (trigger === null) throw new Error('没有档位下拉');
    // Radix Select 的 Trigger 在这个 jsdom 环境里靠 mousedown→mouseup→click 打开
    // （单发 pointerdown 不会开，实测过）；打开后选项渲染到 body 的 portal。
    await act(async () => {
      trigger.focus?.();
      trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      trigger.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const skus = useAdminStore.getState().grantBoard?.skus ?? [];
    const idx = skus.findIndex((sku) => sku.priceId === value);
    if (idx < 0) throw new Error(`档位列表里没有 ${value}`);
    const option = document.querySelectorAll<HTMLElement>('[role="option"]')[idx];
    if (option === undefined) throw new Error('没有档位下拉选项');
    await act(async () => {
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      option.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      option.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    return;
  }

  const id = label === '天数' ? 'admin-grant-days' : label === '理由' ? 'admin-grant-reason' : null;
  if (id === null) throw new Error(`没有这个字段：${label}`);
  const input = el.querySelector<HTMLInputElement>(`#${id}`);
  if (input === null) throw new Error(`没有这个字段：${label}`);
  await act(async () => {
    // 🔴 React 用 value tracker 去重：直接写 `.value` 会被它当成"没变过"而**吞掉**，
    // 症状不是报错，是提交的载荷永远是空的。必须走原型上的原生 setter，再派发 input。
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const posts = (calls: Call[]): Call[] => calls.filter((call) => call.method === 'POST');

/** 按标签读回一个字段的当前值（对齐重构后的控件形态）。 */
function fieldValue(label: string): string {
  const el = container;
  if (el === undefined) throw new Error('先渲染');
  if (label === '账号编号') {
    // 选定后 `UserPicker` 收成一张摘要卡（不再有编号输入框），"是谁"就是 store 里的 grantTarget。
    return useAdminStore.getState().grantTarget;
  }
  if (label === '档位') {
    // 下拉清空后 Radix 的 trigger 显示占位词（`web.admin.grant.skuPick` = 「选一档」）。
    return el.querySelector('#admin-grant-sku')?.textContent ?? '';
  }
  const id = label === '天数' ? 'admin-grant-days' : label === '理由' ? 'admin-grant-reason' : null;
  if (id === null) throw new Error(`没有这个字段：${label}`);
  const input = el.querySelector<HTMLInputElement>(`#${id}`);
  if (input === null) throw new Error(`没有这个字段：${label}`);
  return input.value;
}

beforeEach(() => {
  vi.clearAllMocks();
  GRANT_ROWS = GRANT_ROWS_BODY;
  GRANT_POST = { status: 200, body: { ok: true, subscription: {}, audit: {} } };
  __resetAdminForTests();
  useSyncStore.setState({ baseUrl: 'https://example.test', token: 'tok' });
});

afterEach(() => {
  root?.unmount();
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe('打开「发放」那一格', () => {
  it('tab 没点开之前，一个 `/skus` 请求都不发', async () => {
    const calls = stubFetch(okAll);
    await renderPanel();

    expect(calls.some((call) => call.url.includes('/skus'))).toBe(false);
    expect(calls.some((call) => call.url.includes('/subscriptions/grants'))).toBe(false);
  });

  it('点开时档位与发放记录**各读一次**（同一次进格子，两把 GET 并发）', async () => {
    const calls = stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');

    expect(calls.filter((call) => call.url.includes('/skus'))).toHaveLength(1);
    expect(calls.filter((call) => call.url.includes('/subscriptions/grants'))).toHaveLength(1);
  });
});

describe('🔴 档位下拉里那一枚不可交付的档', () => {
  it('它**留在列表里**，并带一句"现在发不了"', async () => {
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');

    const el = container as HTMLDivElement;
    // 重构后档位是 hta `Select`（Radix），但表单内会渲染一枚隐藏的原生 `<select>`，
    // 其 option 的 value 就是 `priceId`、文本是给运营看的档位名。按 value 精确取。
    const options = [...el.querySelectorAll('select option')].map((node) => ({
      value: node.getAttribute('value'),
      text: node.textContent ?? '',
    }));
    const ai = options.find((option) => option.value === 'hosted-ai-monthly');

    expect(ai).toBeDefined();
    expect(ai!.text).toContain('现在发不了');
    // 能发的那一档**不该**带这个后缀 —— 否则这句就等于没说什么。
    const payable = options.find((option) => option.value === 'hosted-monthly');
    expect(payable).toBeDefined();
    expect(payable!.text).not.toContain('现在发不了');
  });
});

describe('🔴 天数上界是服务端给的数', () => {
  it('store 从响应里读入 `grantDaysMax`（上界来自服务端，不是界面写死的）', async () => {
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');

    // 重构后发放页不再渲染「最多 N 天」这行提示（原 `admin-grants-daysHint` 已移除），
    // 但服务端随 `/skus` 给的 `grantDaysMax` 仍会被 store 原样收进 `grantBoard.daysMax`
    // （见 store.ts::loadGrantBoard）。这里改钉这条数据通路：故意给一个界面写不出来的
    // `1234`，若哪天被写死成默认 3650，这一条就红 —— 与旧判据同一红线。
    expect(useAdminStore.getState().grantBoard?.daysMax).toBe(1234);
    expect(useAdminStore.getState().grantBoard?.daysMax).not.toBe(3650);
  });
});

describe('三个动作各打各的端点', () => {
  it('「赠送订阅」发 /grant，载荷四个键（没有 `grants`）', async () => {
    const calls = stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '5');
    await setField('档位', 'hosted-ai-monthly');
    await setField('天数', '30');
    await setField('理由', '内测授权');

    await clickButton('赠送订阅');

    const sent = posts(calls).at(-1) as Call;
    expect(sent.url).toBe('https://example.test/api/admin/subscriptions/grant');
    expect(sent.body).toEqual({ userId: 5, sku: 'hosted-ai-monthly', days: 30, reason: '内测授权' });
  });

  it('🔴「免费升级」发 /upgrade，而且请求体里**没有 days**', async () => {
    const calls = stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '5');
    await setField('档位', 'hosted-ai-monthly');
    // 天数那一格**填着** —— "升级不加天数"这件事必须由服务端那一条判据兜住，
    // 所以界面不许在这里替它把 days 抹掉（抹掉=界面在裁决），也**不许把它发出去**。
    await setField('天数', '30');
    await setField('理由', '内测授权');

    await clickButton('免费升级');

    const sent = posts(calls).at(-1) as Call;
    expect(sent.url).toBe('https://example.test/api/admin/subscriptions/upgrade');
    expect(Object.keys(sent.body as Record<string, unknown>)).not.toContain('days');
  });

  it('动作成功后**重新读回**档位与记录，而不是把返回的那一行本地拼进去', async () => {
    const calls = stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    const readsBefore = calls.filter((call) => call.url.includes('/subscriptions/grants')).length;

    await setField('账号编号', '5');
    await setField('档位', 'hosted-monthly');
    await setField('天数', '7');
    await setField('理由', '续一周');
    await clickButton('赠送订阅');

    expect(
      calls.filter((call) => call.url.includes('/subscriptions/grants')).length,
    ).toBe(readsBefore + 1);
  });

  it('成功之后**这一笔**清空，而「是谁」留着（回执说的是这一个动作）', async () => {
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '5');
    await setField('档位', 'hosted-monthly');
    await setField('天数', '7');
    await setField('理由', '续一周');
    await clickButton('赠送订阅');

    const el = container as HTMLDivElement;
    expect(
      (el.querySelector('[data-testid="admin-grants-notice"]')?.textContent ?? '').trim(),
    ).toBe('已发放：这个账号的赠送周期往后延了。');
    // 🔴 「是谁」**故意不清**：一次给同一个人发两档是常态，而这一格还是从「用户」
    //    那一格搬过来的（`openGrantForUser`）—— 发一次就洗掉，那个搬运入口只生效一次。
    expect(fieldValue('账号编号')).toBe('5');
    // 这一笔必须回到"新一笔的初值"：档位清空（Back to「选一档」占位）、天数回到默认 30
    // （GrantsSection.tsx::submit 成功后 setForm({ ...EMPTY_GRANT_FORM, daysText: '30' })，
    // 不再是空串）、理由清空。理由留着最坏：下一笔会带上上一笔的审计理由。
    expect(fieldValue('档位')).toBe('选一档');
    expect(fieldValue('天数')).toBe('30');
    expect(fieldValue('理由')).toBe('');
  });

  it('收回成功的回执不许念成"已发放"（三句话是三个人工动作）', async () => {
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '5');
    await setField('理由', '内测结束');
    await clickButton('收回发放');
    await clickButton('收回会让这个账号立刻失去赠送那一份能力（已经付费的不动）。确认吗？');

    expect(
      (container as HTMLDivElement).querySelector('[data-testid="admin-grants-notice"]')?.textContent,
    ).toContain('已收回');
  });
});

describe('🔴 收回是两步', () => {
  it('第一次点「收回发放」一个请求都不发，只出确认', async () => {
    const calls = stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '5');
    await setField('理由', '内测结束');

    await clickButton('收回发放');

    expect(posts(calls)).toHaveLength(0);
    expect(buttonBy('收回会让这个账号立刻失去赠送那一份能力（已经付费的不动）。确认吗？')).toBeDefined();
  });

  it('点「关闭」回到一步状态，仍然一个请求都没发', async () => {
    const calls = stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '5');
    await setField('理由', '内测结束');

    await clickButton('收回发放');
    // 重构后收回确认的取消键文案是「取消」（GrantsSection.tsx 用
    // `web.admin.aiGateway.deleteCancel`＝「取消」），不是旧的「关闭」。
    await clickButton('取消');

    expect(posts(calls)).toHaveLength(0);
    expect(buttonBy('收回发放')).toBeDefined();
  });

  it('确认之后才打 /revoke，载荷只有 userId 与 reason', async () => {
    const calls = stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '5');
    await setField('理由', '内测结束');

    await clickButton('收回发放');
    await clickButton('收回会让这个账号立刻失去赠送那一份能力（已经付费的不动）。确认吗？');

    const sent = posts(calls).at(-1) as Call;
    expect(sent.url).toBe('https://example.test/api/admin/subscriptions/revoke');
    expect(sent.body).toEqual({ userId: 5, reason: '内测结束' });
  });
});

describe('🔴 被 409 拒的时候', () => {
  it('说出服务端那枚码对应的那句话，而且**不清空表单**', async () => {
    GRANT_POST = {
      status: 409,
      body: { code: 'sku_not_deliverable', reason: 'SKU_NOT_DELIVERABLE', sku: 'hosted-ai-monthly' },
    };
    const calls = stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '5');
    await setField('档位', 'hosted-ai-monthly');
    await setField('天数', '30');
    await setField('理由', '内测授权');

    await clickButton('赠送订阅');

    const notice = (container as HTMLDivElement).querySelector(
      '[data-testid="admin-grants-notice"]',
    )?.textContent;
    expect(notice).toContain('服务端拒了这一次');
    expect(notice).toContain('这一档现在交付不了');
    // 表单留着：运营改的应该是他刚填的那几格，而不是从头再填一遍账号编号。
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    // 重构后账号一经选定就收成摘要卡（没有编号输入框了），"谁"落在 store.grantTarget；
    // 表单未清空 ⇒ 账号仍是 5、摘要卡仍在。
    expect(useAdminStore.getState().grantTarget).toBe('5');
    expect(
      (container as HTMLDivElement).querySelector('[data-testid="admin-grant-user-selected"]')
        ?.textContent,
    ).toContain('#5');
  });

  it('🔴 409 但服务端**没给码** ⇒ 界面只说"状态冲突"，不替它编一个原因', async () => {
    GRANT_POST = { status: 409, body: { code: 'no_active_grant' } };
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '9');
    await setField('理由', '内测结束');

    await clickButton('收回发放');
    await clickButton('收回会让这个账号立刻失去赠送那一份能力（已经付费的不动）。确认吗？');

    const notice = (container as HTMLDivElement).querySelector(
      '[data-testid="admin-grants-notice"]',
    )?.textContent;
    expect(notice).toBe('这一条当前的状态不允许这个动作，具体原因见下方提示。');
  });

  it('词表外的码（服务端给了一句没登记过的码）⇒ 同样不许编原因', async () => {
    GRANT_POST = { status: 409, body: { code: 'x', reason: 'SOMETHING_NEW' } };
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await setField('账号编号', '9');
    await setField('理由', '内测结束');

    await clickButton('收回发放');
    await clickButton('收回会让这个账号立刻失去赠送那一份能力（已经付费的不动）。确认吗？');

    const notice = (container as HTMLDivElement).querySelector(
      '[data-testid="admin-grants-notice"]',
    )?.textContent;
    // `no_active_grant` 那一句里含"没有有效的发放行"。这一条断的是它**不该**出现。
    expect(notice).not.toContain('没有有效的发放行');
  });
});

describe('发放记录那一页', () => {
  it('🔴 每一行念出**理由与操作者**（少了这两样，它就退化成一条状态流水）', async () => {
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    // 重构后「发放记录」是「发放」页内的子页（GrantsSection.tsx view='history'），
    // 默认落在写面「给一个账号发放」。看记录要先切过去。
    await clickTab('发放记录');

    const text = (container as HTMLDivElement).querySelector('[data-testid="admin-grants-rows"]')
      ?.textContent;
    expect(text).toContain('内测授权');
    expect(text).toContain('操作者 #1');
    expect(text).toContain('赠送');
    expect(text).toContain('收回');
  });

  it('收回那一行**不显示档位**，而是说"不带档位"（那一档由它自己那条记录说）', async () => {
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await clickTab('发放记录');

    const rows = [...(container as HTMLDivElement).querySelectorAll('[data-testid="admin-grants-rows"] tbody tr')];
    const revokeRow = rows.find((node) => node.textContent?.includes('内测结束'));
    expect(revokeRow?.textContent).toContain('不带档位');
  });

  it('一条记录都没有 ⇒ 走共享空态，不是一句"加载失败"', async () => {
    GRANT_ROWS = { items: [], total: 0, limit: 50, offset: 0 };
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await clickTab('发放记录');

    const el = container as HTMLDivElement;
    expect(el.textContent).toContain('还没有过任何一条发放记录。');
  });

  it('500 ⇒ 界面说"服务端出错了"，不清空已有的行假装列表是空的', async () => {
    const calls = stubFetch((call) =>
      call.url.includes('/skus') || call.url.includes('/subscriptions/grants')
        ? { status: 500, body: {} }
        : okAll(call),
    );
    await renderPanel();
    await clickTab('赠送与升级');

    const el = container as HTMLDivElement;
    expect(el.textContent).toContain('服务端出错了');
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  });
});

/**
 * 🔴 发放记录**会长过一页**，而这一格是这一条线里唯一"看历史"的地方。
 *
 * 没有翻页的症状不是报错，是"看起来只有 50 条"：运营会以为一个人只被动过一次，
 * 而他要查的恰恰是第 51 条那一次。页坐标一律用**服务端回显的那一份** ——
 * 界面自己数 `items.length` 当总数的话，第二页永远点不动（这一条就是这么红的）。
 */
describe('🔴 发放记录的翻页', () => {
  /** 一个"库里已经有 120 条"的响应形状，第一页只回 50 条里的两行。 */
  const pageOf = (offset: number): unknown => ({
    ...GRANT_ROWS_BODY,
    total: 120,
    offset,
  });

  it('下一页打的是 `offset=50`，而且只多打这一把 GET（档位不重读）', async () => {
    GRANT_ROWS = pageOf(0);
    const calls = stubFetch((call) => {
      if (call.url.includes('/subscriptions/grants')) {
        const offset = Number(new URL(call.url).searchParams.get('offset') ?? '0');
        return { status: 200, body: pageOf(offset) };
      }
      return okAll(call);
    });
    await renderPanel();
    await clickTab('赠送与升级');
    await clickTab('发放记录');
    const before = calls.length;

    await clickButton('下一页');

    const gets = calls.slice(before).filter((call) => call.method === 'GET');
    expect(gets).toHaveLength(1);
    expect(gets[0]?.url).toContain('offset=50');
  });

  it('翻页控件念的是**服务端给的 total**（不是这一页的行数）', async () => {
    GRANT_ROWS = pageOf(0);
    stubFetch((call) =>
      call.url.includes('/subscriptions/grants') ? { status: 200, body: pageOf(0) } : okAll(call),
    );
    await renderPanel();
    await clickTab('赠送与升级');
    await clickTab('发放记录');

    // 这一页只有 2 行。按行数算总数的话「下一页」会是 disabled，而库里还有 118 条。
    const next = buttonBy('下一页');
    expect(next).toBeDefined();
    expect(next?.hasAttribute('disabled')).toBe(false);
  });

  it('只有一页时「下一页」禁用，而不是消失', async () => {
    GRANT_ROWS = GRANT_ROWS_BODY;
    stubFetch(okAll);
    await renderPanel();
    await clickTab('赠送与升级');
    await clickTab('发放记录');

    expect(buttonBy('下一页')?.hasAttribute('disabled')).toBe(true);
    expect(buttonBy('上一页')?.hasAttribute('disabled')).toBe(true);
  });

  it('发放动作之后**停在服务端那一页**，不被弹回第一页', async () => {
    GRANT_ROWS = pageOf(50);
    const calls = stubFetch((call) => {
      if (call.url.includes('/subscriptions/grants')) {
        return { status: 200, body: pageOf(Number(new URL(call.url).searchParams.get('offset') ?? '0')) };
      }
      if (call.method !== 'GET') return { status: 200, body: { ok: true, subscription: {}, audit: {} } };
      return okAll(call);
    });
    await renderPanel();
    await clickTab('赠送与升级');
    await clickTab('发放记录');
    await clickButton('下一页');
    const before = calls.length;

    // 翻到第二页后切回写面去发一笔；动作成功后重读记录仍应停在 offset=50 这一页。
    await clickTab('给一个账号发放');
    await setField('账号编号', '5');
    await setField('档位', 'hosted-monthly');
    await setField('天数', '7');
    await setField('理由', '续一周');
    await clickButton('赠送订阅');

    const reread = calls.slice(before).filter((call) => call.url.includes('/subscriptions/grants'));
    expect(reread.at(-1)?.url).toContain('offset=50');
  });
});

/**
 * 🔴 「用户」那一格搜到人之后，不该还要运营抄一遍账号编号。
 *
 * 搬运只搬「是谁」。档位/天数/理由留空 —— 把上一笔的理由带进这一笔，
 * 那条审计记录说的就不是这一次动作为什么做了。
 */
describe('🔴 用户详情里直接赠送（不跳页、不填编号）', () => {
  const USER_ROW = {
    id: 5,
    email: 'someone@example.test',
    isVerified: true,
    isAdmin: false,
    locked: false,
    lockedUntil: null,
    createdAt: NOW,
    storageUsedBytes: 1024,
    storageQuotaBytes: 2048,
  };

  const userResponder = (call: Call): { status: number; body: unknown } => {
    // 判序：`/users/5` 里也含 `/users`。
    if (call.url.includes('/users/5')) {
      return {
        status: 200,
        body: {
          user: { ...USER_ROW, failedLoginAttempts: 0, tokenVersion: 1, termsAcceptedAt: null, termsDocumentVersion: null },
          counts: { passkeys: 0, operations: 0, notifications: 0 },
          subscriptions: [],
          entitlements: [],
          orders: [],
          devices: [],
        },
      };
    }
    if (call.url.includes('/users')) {
      return { status: 200, body: { items: [USER_ROW], total: 1, limit: 50, offset: 0 } };
    }
    return okAll(call);
  };

  it('在用户详情抽屉里填档位/天数/理由并点「赠送订阅」⇒ 打 /grant，userId 就是这个人', async () => {
    const calls = stubFetch(userResponder);
    await renderPanel();
    await clickTab('用户');
    await clickButtonContaining('someone@example.test');

    // 抽屉是开着的，而且**没跳走**：还在用户格，发放格没渲染。
    expect((container as HTMLDivElement).querySelector('[data-testid="admin-user-detail"]')).not.toBeNull();
    expect((container as HTMLDivElement).querySelector('[data-testid="admin-grants"]')).toBeNull();

    const openGift = (container as HTMLDivElement).querySelector<HTMLButtonElement>('[data-testid="admin-user-detail"] button');
    await act(async () => { openGift?.click(); });
    expect(fieldValue('天数')).toBe('30');
    await setField('档位', 'hosted-monthly');
    await setField('天数', '7');
    await setField('理由', '内测授权');
    const submit = (container as HTMLDivElement).querySelector<HTMLButtonElement>('[data-testid="admin-subscription-gift"] .hta-sheet__footer .hta-toolbar__group:last-child button');
    await act(async () => { submit?.click(); });

    const sent = posts(calls).at(-1) as Call;
    expect(sent.url).toBe('https://example.test/api/admin/subscriptions/grant');
    expect(sent.body).toEqual({ userId: 5, sku: 'hosted-monthly', days: 7, reason: '内测授权' });
  });
});

describe('赠送天数', () => {
  it.each(['', ' ', '3 0', '0', '-1', '1.5', '1e2', '0x10', '1235'])('拒绝 %j', (value) => {
    expect(validGrantDays(value, 1234)).toBe(false);
  });
  it.each(['1', '7', '30', '90', '180', '365', '1234'])('接受 %j', (value) => {
    expect(validGrantDays(value, 1234)).toBe(true);
  });
});

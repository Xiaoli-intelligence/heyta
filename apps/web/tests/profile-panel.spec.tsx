/**
 * 设置页的「个人信息」（R10）：昵称与头像的增删改查判据
 * ====================================================
 *
 * 被测的是**这条链**：界面输入 → `@heyta/app-host` 的窄函数 → `fetch` →
 * 一个**有状态**的假服务端 → 重新挂载后读回来。
 *
 * ## 🔴 为什么假服务端必须有状态
 *
 * 本仓库认"真的存下来了"的最低门槛是 **§8.4 第 5 条：改完刷新还在**。
 * 一个只回 `200 {}` 的桩能让"值只活在组件 state 里"这种缺陷完全通过 ——
 * 而那正是这个功能唯一的失败形态（用户改了昵称，下次开机又是邮箱）。
 * 所以这里的 `state` 是一个真的对象，`PUT` 写它、`GET` 读它，
 * 断言一律在 **`root.unmount()` + 重新 `render`** 之后做。
 *
 * ## 变异（做过的，每条都精确报红）
 *
 * | 拿掉什么 | 红的是哪条 |
 * |---|---|
 * | 保存后不写回 state（桩只回 200） | 「刷新还在」 |
 * | `updateAccountDisplayName` 里 `null → ''` 的分支 | 「清除」那条：请求体变成空串、被契约拒 |
 * | 超长时的本地 guard | 「超长不发请求」 |
 * | `signedIn` 的短路 | 「未登录零请求」 |
 * | 口令缺失时那段陈述句 | 「没有口令时说清原因，不说你没有头像」 |
 *
 * ## ⚠️ 这个文件**没有**覆盖到的两件事（别把它当成全覆盖）
 *
 * 1. **`avatar-encode.ts` 的压缩**（canvas 裁方、边长、字节上限）——
 *    jsdom 的 `<canvas>` 没有 2D 上下文，`new Image()` 也不会真的解码。
 *    所以下面用 `vi.mock` 把这一层换掉，**测的是接线不是算法**。
 *    它自己的判据只能是真浏览器（§6.2 规定一），登记在
 *    `docs/plans/ui-review-fill-zh-timeline.md` §8.7 的"取证"那一行。
 * 2. **服务端真的接受/拒绝**（Bearer 归属、密文形状、`bodyLimit`、
 *    登录响应的白名单投影）—— 那是 `server/tests/account-profile*.spec.ts` 的活。
 */
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@heyta/i18n';
import { HOSTED_AUTH_PATHS } from '@heyta/app-host';

// 🔴 路径**必须**用 app-host 那枚常量（它自带 `/api` 前缀）。本文件第一版按
// `ACCOUNT_PROFILE_PATHS` 手拼出 `/account/profile` ⇒ 桩一路 404，
// 而症状是"昵称读不出来"，看起来完全像组件的 bug。
// 这条教训就是它自己的判据：路径只有一个来源，**测试也不许另拼一份**。
const PROFILE = HOSTED_AUTH_PATHS.accountProfile;
const AVATAR = HOSTED_AUTH_PATHS.accountAvatar;

// 🔴 必须在 import 组件之前 mock 掉平台层（见文件头"没覆盖到的第一件事"）。
// 它返回的是**固定的** payload，所以断言"上传发出去的东西"其实是断言接线。
// ⚠️ 必须用 `vi.hoisted`：`vi.mock` 的工厂会被提升到模块最前面，
//    直接引用外面的 `let` 会得到 "Cannot access before initialization"。
const ENCODED = { contentType: 'image/png', dataBase64: 'iVBORw0KGgo=' } as const;
const encoder = vi.hoisted(() => ({ fail: null as null | 'bad-type' | 'too-big' | 'undecodable' }));
vi.mock('../src/features/settings/avatar-encode.js', () => ({
  loadAvatarImage: async () =>
    encoder.fail === null
      ? { ok: true, image: { contentType: 'image/png', dataBase64: 'iVBORw0KGgo=' } }
      : { ok: false, error: encoder.fail },
}));

import { ProfilePanel } from '../src/features/settings/ProfilePanel.js';
import { useSyncStore } from '../src/features/sync/store.js';

const SERVER = 'https://sync.example.test';
const TOKEN = 'token-from-login';

/** 有状态的假服务端。它就是"刷新之后还在不在"的那个"在"。 */
const state: {
  displayName: string | null;
  avatarHash: string | null;
  avatar: { contentType: string; dataBase64: string } | null;
} = {
  displayName: null,
  avatarHash: null,
  avatar: null,
};
let calls: { method: string; path: string; body: unknown }[] = [];
/** 让 `PUT /account/profile` 回 500 —— 「保存失败时说什么」那条判据的开关。 */
let putProfileFails = false;
/** 让 `GET /account/profile` 回 500 —— 「读失败说的是哪一句」那条判据的开关。 */
let getProfileFails = false;
/**
 * 让服务端有一份**口令解不开**的头像。
 *
 * 🔴 这是 R15b 那条最贵的判据的夹具：以前界面把"解不开"渲染成"没有头像"，
 * 于是用户点「换一张」就把自己原来那张**覆盖掉**了。数据没丢，图丢了，
 * 而服务端全程都只回 2xx —— 没有任何一层会报错。
 */
/** 让 `GET account/avatar` 回 500 —— 「读失败时说哪一句」那条判据的开关。 */
let avatarReadFails = false;
let holdProfileGets = false;
let heldProfileGets: Array<(response: Response) => void> = [];

let container: HTMLDivElement;
let root: Root;

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

/**
 * 等到条件成立（最多 ~200 个宏任务），等不到就带着**它到底在等什么**报错。
 *
 * 🔴 为什么不用 `await flush(); await flush();`：上传那条链有 **≥3 个**异步边界
 *   （读文件 → 加密 → PUT），"固定刷 N 次"只在机器空的时候刚好够用。
 *   实测（2026-10-03）：本机 load average 59 时单跑 2/2 过、全量跑必红，
 *   而红的文件每次还可能不是同一个 —— 那是**探针在猜时长**的形状，
 *   不是产品行为漂了。轮询把"等多久"从猜测变成条件，断言一个字都没松。
 */
const waitUntil = async (label: string, done: () => boolean): Promise<void> => {
  for (let i = 0; i < 200; i += 1) {
    if (done()) return;
    await flush();
  }
  throw new Error(
    `等待「${label}」超时（200 个宏任务）\n当前出站请求：${JSON.stringify(
      calls.map((c) => `${c.method} ${c.path}`),
    )}`,
  );
};

/** 挂载 / 重新挂载。**重新挂载就是"刷新"**：组件 state 全丢，只剩这个假服务端。 */
const mount = async (): Promise<void> => {
  await act(async () => {
    root.render(
      <StrictMode>
        <I18nProvider locale="zh-CN">
          <ProfilePanel />
        </I18nProvider>
      </StrictMode>,
    );
  });
  await flush();
};

const find = <T extends HTMLElement>(testId: string): T | null =>
  container.querySelector<T>(`[data-testid="${testId}"]`);

const text = (testId: string): string => find<HTMLElement>(testId)?.textContent ?? '';

const setInput = async (input: HTMLInputElement, value: string): Promise<void> => {
  await act(async () => {
    // React 的受控 input 只认**原生 setter** 写进去的值：直接赋值 `value`
    // 会被它的 value tracker 当成"没有变化"而吞掉 onChange。
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const click = async (el: HTMLElement | null): Promise<void> => {
  expect(el, '判据要点的那个控件不在 DOM 里').not.toBeNull();
  await act(async () => {
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
};

beforeEach(() => {
  localStorage.clear();
  state.displayName = null;
  state.avatarHash = null;
  state.avatar = null;
  calls = [];
  encoder.fail = null;
  putProfileFails = false;
  getProfileFails = false;
  avatarReadFails = false;
  holdProfileGets = false;
  heldProfileGets = [];

  useSyncStore.setState({
    baseUrl: SERVER,
    token: TOKEN,
    email: 'you@example.test',
    status: { kind: 'idle' },
    syncNow: async () => ({ kind: 'idle' as const }),
    startRealtime: () => undefined,
  });

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const path = new URL(url).pathname;
      const method = String(init?.method ?? 'GET').toUpperCase();
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, path, body });
      const profile = () => Response.json({ displayName: state.displayName, avatarHash: state.avatarHash });
      if (path === PROFILE && method === 'GET') {
        if (holdProfileGets) {
          return await new Promise<Response>((resolve) => {
            heldProfileGets.push(resolve);
          });
        }
        if (getProfileFails) {
          return Response.json({ error: 'boom', code: 'server-error' }, { status: 500 });
        }
        return profile();
      }
      if (path === PROFILE && method === 'PUT') {
        if (putProfileFails) {
          return Response.json({ error: 'boom', code: 'server-error' }, { status: 500 });
        }
        state.displayName = (body as { displayName: string | null }).displayName;
        return profile();
      }
      if (path === AVATAR && method === 'PUT') {
        const image = body as { contentType: string; dataBase64: string };
        state.avatar = image;
        state.avatarHash = 'hash-of-' + image.dataBase64.slice(0, 8);
        return profile();
      }
      if (path === AVATAR && method === 'GET') {
        if (avatarReadFails) {
          return Response.json({ error: 'boom', code: 'server-error' }, { status: 500 });
        }
        if (state.avatar === null) {
          return Response.json({ error: 'No avatar.', code: 'avatar-absent' }, { status: 404 });
        }
        return Response.json({ ...state.avatar, avatarHash: state.avatarHash });
      }
      if (path === AVATAR && method === 'DELETE') {
        state.avatar = null;
        state.avatarHash = null;
        return profile();
      }
      return Response.json({ error: 'not found' }, { status: 404 });
    }),
  );

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

describe('个人信息面板（R10）', () => {
  it('未登录时零请求、零未处理异常（短路既挡门也挡崩）', async () => {
    useSyncStore.setState({ token: undefined, baseUrl: '' });
    const errors: unknown[] = [];
    const onError = (e: unknown): void => {
      errors.push(e);
    };
    process.on('unhandledRejection', onError);
    try {
      await mount();
      expect(calls, '未登录却发了请求').toEqual([]);

      expect(find<HTMLInputElement>('profile-nickname-input')).toBeNull();
      await click(find<HTMLElement>('profile-signin-required-action'));
      expect(useSyncStore.getState().signInOpen).toBe(true);
      expect(calls, '没有令牌也要发请求 = 拿 401 当作用户反馈').toEqual([]);
    } finally {
      process.off('unhandledRejection', onError);
    }
    // 🔴 这一半才是让"短路"这条变异**会红**的原因。
    // 只断言"零请求"的话，拿掉短路也还是零请求 —— 因为 `token.trim()` 在
    // app-to-host 之前先抛了 `TypeError`，请求同样没出去（这条臂第一轮就活了下来，
    // 实测）。而"点设置页就抛一个没人看的异常"是真缺陷：它会让界面永远停在空值，
    // 而控制台之外没有任何人知道。
    // ⚠️ "不发请求"这条规则**本体**住在 app-host，判据在
    // `packages/app-host/tests/hosted-account-profile.spec.ts`（那里能红）。
    expect(errors, `未登录时抛出 ${errors.length} 个未处理异常`).toEqual([]);
  });

  it('挂载时读到当前昵称（不是空框）', async () => {
    state.displayName = '小鹿';
    await mount();
    expect(text('profile-nickname-edit')).toContain('小鹿');
  });

  it('浏览时只显示资料行，取消编辑保留原值并归还焦点', async () => {
    state.displayName = '小鹿';
    await mount();
    expect(find('profile-nickname-input')).toBeNull();
    expect(find('email-change-form')).toBeNull();
    expect(find('profile-panel')!.querySelector('[data-testid$="-trigger"]')).toBeNull();
    await click(find('profile-nickname-edit'));
    const input = find<HTMLInputElement>('profile-nickname-input')!;
    expect(document.activeElement).toBe(input);
    await setInput(input, '临时');
    await click(find('profile-nickname-cancel'));
    expect(document.activeElement).toBe(find('profile-nickname-edit'));
    expect(text('profile-nickname-edit')).toContain('小鹿');
    expect(state.displayName).toBe('小鹿');
  });

  /**
   * 🔴 同一个地址在同一张卡片里只出现一次。
   *
   * 此前「邮箱」行显示一次，「更换登录邮箱 → 当前邮箱」再显示一次 ——
   * 两个同值字段挨着，用户要逐字比对才敢确认它们不是两个不同的地址。
   * 现在当前地址只由「邮箱」那一行承载。
   */
  it('登录邮箱只显示一次（换邮箱块不再回显当前地址）', async () => {
    await mount();
    const panel = find<HTMLElement>('profile-panel')!;
    const occurrences = (panel.textContent ?? '').split('you@example.test').length - 1;
    expect(occurrences, `同一张卡片里出现了 ${occurrences} 次同一个邮箱`).toBe(1);
  });

  it('凭据更换后，旧的 StrictMode 读取响应不能覆盖当前账号', async () => {
    holdProfileGets = true;
    await mount();
    const firstGeneration = heldProfileGets.splice(0);
    expect(firstGeneration.length).toBeGreaterThanOrEqual(2);

    await act(async () => {
      useSyncStore.setState({ token: 'token-new', password: 'password-new' });
    });
    await waitUntil('新凭据的资料请求', () => heldProfileGets.length >= 1);
    const secondGeneration = heldProfileGets.splice(0);

    for (const resolve of secondGeneration) {
      resolve(Response.json({ displayName: '新账号', avatarHash: null }));
    }
    await waitUntil('新账号资料显示', () =>
      text('profile-nickname-edit').includes('新账号'),
    );

    for (const resolve of firstGeneration) {
      resolve(Response.json({ displayName: '旧账号', avatarHash: null }));
    }
    await flush();
    expect(text('profile-nickname-edit')).toContain('新账号');
  });

  it('改昵称 → 保存 → **重新挂载后还在**（真的存进服务端，不是组件 state）', async () => {
    await mount();
    await click(find('profile-nickname-edit'));
    await setInput(find<HTMLInputElement>('profile-nickname-input')!, '小鹿鹿');
    await click(find<HTMLElement>('profile-nickname-save'));
    expect(text('profile-nickname-notice')).toContain('已保存');

    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    await mount();
    expect(text('profile-nickname-edit')).toContain('小鹿鹿');
    expect(state.displayName).toBe('小鹿鹿');
  });

  it('清空昵称发的是 `null`（清除），不是空串，并且重挂后回到占位符', async () => {
    state.displayName = '小鹿';
    await mount();
    await click(find('profile-nickname-edit'));
    await setInput(find<HTMLInputElement>('profile-nickname-input')!, '');
    await click(find<HTMLElement>('profile-nickname-save'));

    const put = calls.find((c) => c.method === 'PUT' && c.path === PROFILE);
    expect(put?.body).toEqual({ displayName: null });
    expect(text('profile-nickname-notice')).toContain('已清除');
    expect(state.displayName).toBeNull();

    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    await mount();
    await click(find('profile-nickname-edit'));
    const input = find<HTMLInputElement>('profile-nickname-input')!;
    expect(input.value).toBe('');
    expect(input.getAttribute('placeholder')).toContain('邮箱');
  });

  it('昵称只填空白 ⇒ 与留空同义（发 `null` 清除），**永不**发出空串', async () => {
    // 区分点不在界面上"用户打了几个空格"，而在**线上形状**：
    // 契约里 `''` 是无效输入（400），`null` 才是"清除"。
    // UI 把两者收敛成一个：trim 后为空 ⇒ `null`。所以这条判据钉的是
    // "请求体里绝不会出现 displayName: ''"，而不是"不发请求"。
    state.displayName = '小鹿';
    await mount();
    await click(find('profile-nickname-edit'));
    await setInput(find<HTMLInputElement>('profile-nickname-input')!, '   ');
    await click(find<HTMLElement>('profile-nickname-save'));
    const put = calls.find((c) => c.method === 'PUT' && c.path === PROFILE);
    expect(put?.body).toEqual({ displayName: null });
    expect(state.displayName).toBeNull();
  });

  it('超过 32 个码点 ⇒ 当场说清，并且不发请求', async () => {
    await mount();
    await click(find('profile-nickname-edit'));
    await setInput(find<HTMLInputElement>('profile-nickname-input')!, '一'.repeat(33));
    expect(text('profile-nickname-toolong')).toContain('32');
    await click(find<HTMLElement>('profile-nickname-save'));
    expect(calls.filter((c) => c.method === 'PUT')).toEqual([]);
  });

  it('🔴 昵称保存失败时说的是**昵称**那句，界面上不出现「头像」二字', async () => {
    // 这一条原本是**没有**的，而它本该拦住的缺陷真的存在过：`saveNickname` 的失败
    // 分支复用了 `avatar.failed`（『头像没有传上去，请稍后再试。』）。
    // 昵称没存上时界面在讲另一件事 —— 用户会去找刚刚没传成功的头像。
    // 变异：把那一句改回 `avatar.failed` ⇒ 本条精确报红（`not.toContain('头像')`）。
    await mount();
    await waitUntil('昵称读回', () => find('profile-nickname-edit') !== null);
    putProfileFails = true;
    await click(find('profile-nickname-edit'));
    await setInput(find<HTMLInputElement>('profile-nickname-input')!, '改不掉的昵称');
    await click(find<HTMLElement>('profile-nickname-save'));
    await waitUntil('失败提示出现', () => text('profile-nickname-notice').length > 0);

    const notice = text('profile-nickname-notice');
    expect(notice, `失败提示应当讲昵称，实际是「${notice}」`).toContain('昵称');
    expect(notice, `失败提示里出现了「头像」= 界面在说另一件事：「${notice}」`).not.toContain('头像');
    // 🔴 失败**不写库**：假服务端里仍然是旧的 null。
    expect(state.displayName).toBeNull();
  });

  it('32 个 emoji（每个两个 UTF-16 单元）不算超长 —— 钉住"按码点数"这条口径', async () => {
    await mount();
    await click(find('profile-nickname-edit'));
    await setInput(find<HTMLInputElement>('profile-nickname-input')!, '👍'.repeat(32));
    expect(find<HTMLElement>('profile-nickname-toolong')).toBeNull();
    await click(find<HTMLElement>('profile-nickname-save'));
    const put = calls.find((c) => c.method === 'PUT');
    expect(put, 'emoji 昵称被误判成超长 ⇒ 计数用的是 .length').toBeTruthy();
  });

  it('🔴 没有口令 / vault 未解锁也能换头像：出站就是明文载荷，预览立刻出现', async () => {
    // ADR-0079：头像是基础资料，不适用端到端加密。这条判据与旧版**方向相反** ——
    // 以前这里断言"出站是解不开的密文"，现在断言"出站就是明文，且不需要任何钥匙"。
    useSyncStore.setState({ password: undefined });
    await mount();
    expect(find<HTMLElement>('profile-avatar-img')).toBeNull();

    const fileInput = find<HTMLInputElement>('profile-avatar-file')!;
    await act(async () => {
      Object.defineProperty(fileInput, 'files', {
        value: [new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' })],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitUntil('头像 PUT 出站', () =>
      calls.some((c) => c.method === 'PUT' && c.path === AVATAR),
    );

    const put = calls.find((c) => c.method === 'PUT' && c.path === AVATAR);
    expect(put, '换了头像却没有出站 PUT').toBeTruthy();
    expect(put?.body, '头像上传必须带明文载荷（服务端要校验格式与大小）').toEqual({
      contentType: 'image/png',
      dataBase64: ENCODED.dataBase64,
    });
    expect(find<HTMLElement>('profile-avatar-img')).not.toBeNull();
    expect(text('profile-avatar-need-password'), '还在显示解锁提示').toBe('');
    expect(find<HTMLElement>('profile-avatar-unlock')).toBeNull();
  });

  it('移除头像 ⇒ 发 DELETE、预览消失、服务端不再返回 hash', async () => {
    await mount();
    const fileInput = find<HTMLInputElement>('profile-avatar-file')!;
    await act(async () => {
      Object.defineProperty(fileInput, 'files', {
        value: [new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' })],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitUntil('头像 PUT 落定（服务端记下 hash）', () => state.avatarHash !== null);
    expect(state.avatarHash).not.toBeNull();

    await click(find('profile-avatar-change'));
    await click(find<HTMLElement>('profile-avatar-remove'));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
    expect(state.avatarHash).toBeNull();
    expect(find<HTMLElement>('profile-avatar-img')).toBeNull();
  });

  it('🔴 本机没有口令、账号还是 vault 模式：头像仍然读得到，界面不出现任何解锁提示', async () => {
    // 这条是旧缺陷（登录态账号永远换不了头像）的**反向回归**：
    // 现在不再有"钥匙"这一层，`password` 与 vault 解锁状态都不参与头像读写。
    useSyncStore.setState({ password: undefined, accountId: 'acct-1' });
    state.avatarHash = 'some-existing-hash';
    state.avatar = { contentType: 'image/png', dataBase64: ENCODED.dataBase64 };
    await mount();
    await waitUntil('头像取回', () => find<HTMLElement>('profile-avatar-img') !== null);
    expect(text('profile-avatar-need-password')).toBe('');
    expect(find<HTMLElement>('profile-avatar-unlock')).toBeNull();
    expect(
      calls.some((c) => c.method === 'GET' && c.path === AVATAR),
      '头像确实去取了（不是被界面跳过）',
    ).toBe(true);
  });

  it('点「换一张」把系统文件框弹出来（隐藏的原生 input 必须仍在 DOM 里）', async () => {
    await mount();
    const fileInput = find<HTMLInputElement>('profile-avatar-file');
    expect(fileInput, '文件输入不在 DOM 里 ⇒ 「换一张」点了没东西').not.toBeNull();
    const clickSpy = vi.spyOn(fileInput!, 'click').mockImplementation(() => undefined);
    await click(find<HTMLElement>('profile-avatar-change'));
    expect(clickSpy).toHaveBeenCalledOnce();
  });

  it('🔴 资料**读取**失败说的是"没读到"，界面上不出现「头像」二字', async () => {
    // 这一条本该在 R10 就有。原先的分支写的是 `nameNotice = avatar.failed`
    //（『头像没有传上去，请稍后再试。』），于是一次 GET 失败后，界面在昵称下面
    // 宣布了一件**从没发生过**的上传失败。R15b 接移动端时读到了它。
    // 变异：把 `loadFailed` 改回 `avatar.failed` ⇒ 本条精确报红。
    getProfileFails = true;
    await mount();
    await waitUntil('读取失败提示出现', () => text('profile-load-notice').length > 0);
    const notice = text('profile-load-notice');
    expect(notice).toContain('没有读到');
    expect(notice, `读失败提示里出现了「头像」：「${notice}」`).not.toContain('头像');
    // 正向对照：这句话是 i18n 的那一枚，不是空壳元素。
    expect(find<HTMLElement>('profile-nickname-notice')).toBeNull();
  });

  it('🔴 上传成功说的是**头像**那句，不是"昵称已保存"', async () => {
    // web 原来的成功分支复用了 `nickname.saved`。换完照片看到一句关于昵称的话，
    // 与 R15a 钉住的那族是同一个错，只是它长在成功支上、没人去点它。
    await mount();
    const fileInput = find<HTMLInputElement>('profile-avatar-file')!;
    await act(async () => {
      Object.defineProperty(fileInput, 'files', {
        value: [new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' })],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitUntil('头像 PUT 落定', () => state.avatarHash !== null);
    const notice = text('profile-avatar-notice');
    expect(notice).toContain('头像');
    expect(notice, `成功提示讲的是别的事：「${notice}」`).not.toContain('昵称');
    // 正向对照：预览真的出现了（成功句不是唯一可观察结果）。
    expect(find<HTMLElement>('profile-avatar-img')).not.toBeNull();
  });

  it('取图失败只说"暂时读不到"，服务端 hash 原样保留，不催用户做任何事', async () => {
    // 明文之后不再有"口令不对"这一档；读失败只有一种：这次往返没成。
    avatarReadFails = true;
    state.avatarHash = 'someone-elses-avatar';
    await mount();
    await waitUntil('读侧提示出现', () => text('profile-avatar-read-notice').length > 0);
    const notice = text('profile-avatar-read-notice');
    expect(notice).toContain('暂时读不到头像');
    expect(notice, `读失败里还在提口令/解锁：「${notice}」`).not.toContain('口令');
    expect(find<HTMLElement>('profile-avatar-img')).toBeNull();
    // 🔴 承重的那一条：**没有**因为这一次读失败就把服务端那枚 hash 抹掉。
    expect(state.avatarHash).toBe('someone-elses-avatar');
    expect(calls.some((c) => c.method === 'GET' && c.path === AVATAR)).toBe(true);
  });
});

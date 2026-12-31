/**
 * AI 设置面板 + 本地存储
 * =========================
 *
 * 🔴 本文件最重要的两条断言，都是**"坏掉时用户看不到症状"**的那一类：
 *
 *   1. **出厂状态三道闸全关** —— 如果默认变成"开"，
 *      用户会在完全没同意的情况下开始把任务发给某个端点。
 *   2. **API key 绝不进 `localStorage`** —— `localStorage` 会被任何同源脚本读到。
 *      写进去的那一刻没有任何症状，直到某天 XSS 把密钥带走。
 *
 * 第 2 条只能在这一层测：`packages/ai` 的 `SecretStore` 是个端口，
 * "Web 壳实现成内存"这个决定只有在这里才看得见。
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AI_ENDPOINT_PRESETS } from '@heyta/ai';
import { I18nProvider } from '@heyta/i18n';

import { AI_SETTINGS_STORAGE_KEY, defaultAiSettings, loadAiSettings, saveAiSettings, createSessionSecretStore, type PersistedAiSettings } from '../src/features/settings/aiStore.js';

const { AiSettings, capabilityGaps } = await import('../src/features/settings/AiSettings.js');

/** 有没有汉字。用于「英文界面里不许露中文」这一类断言。 */
const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF]/;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function render(props: Parameters<typeof AiSettings>[0]): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<AiSettings {...props} />);
  });
  return container;
}

/**
 * 指定语言渲染。
 *
 * ⚠️ 默认那份 `render()` **刻意不套 Provider** —— 它走的是 i18n context 的默认语言，
 * 而"没有 Provider 也能渲染"是崩溃屏的契约（见 `error-screen.spec.tsx`）。
 * 要验英文界面就用这个，别去改那份。
 */
function renderEn(props: Parameters<typeof AiSettings>[0]): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <I18nProvider locale="en">
        <AiSettings {...props} />
      </I18nProvider>,
    );
  });
  return container;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = undefined;
  container = undefined;
});

/** 点击一个元素。 */
function click(el: Element | null | undefined): void {
  act(() => {
    (el as HTMLElement | null)?.click();
  });
}

/** 勾选/取消一个 checkbox。 */
function toggle(el: Element | null | undefined): void {
  act(() => {
    (el as HTMLInputElement | null)?.click();
  });
}

// ─────────────────────────────────────────────────────────────────────────

describe('默认值 —— 三道闸全关', () => {
  it('🔴 出厂设置：AI 关、不允许远程、本机 API 关', () => {
    const d = defaultAiSettings();
    expect(d.routing.enabled).toBe(false);
    expect(d.routing.allowRemote).toBe(false);
    expect(d.localApi.enabled).toBe(false);
  });

  it('🔴 出厂不预置任何功能路由（避免"打开总开关后功能悄悄跑起来"）', () => {
    expect(Object.keys(defaultAiSettings().routing.routes)).toHaveLength(0);
    expect(defaultAiSettings().routing.endpoints).toHaveLength(0);
  });

  it('出厂没有任何出境授权', () => {
    expect(defaultAiSettings().consents).toHaveLength(0);
  });

  it('🔴 默认绑定地址永远是回环', () => {
    expect(defaultAiSettings().localApi.bindAddress).toBe('127.0.0.1');
  });
});

// ── 记忆总开关（ADR-0014）──────────────────────────────────────────────
//
// 🔴 这一组守的是**第四道闸**。它和前三道的区别是：
// 前三道管"数据能不能出去"，这道管"AI 认不认识你"。
// 关掉它 AI 照常工作 —— 所以"关了但没生效"是**没有症状**的，
// 只能靠测试钉住。

describe('记忆总开关', () => {
  it('🔴 出厂默认关闭（第四道闸也是关的）', () => {
    expect(defaultAiSettings().memoryEnabled).toBe(false);
  });

  it('🔴 存成字符串 "true" 不算开 —— 只认真布尔', () => {
    localStorage.setItem(
      AI_SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...defaultAiSettings(), memoryEnabled: 'true' }),
    );
    expect(loadAiSettings().memoryEnabled).toBe(false);
  });

  it('🔴 字段缺失（旧版本存的配置）→ 关闭，而不是 undefined 漏出去', () => {
    const legacy = { ...defaultAiSettings() } as Record<string, unknown>;
    delete legacy.memoryEnabled;
    localStorage.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(legacy));
    expect(loadAiSettings().memoryEnabled).toBe(false);
  });

  it('数字 1 / null / 对象 都不算开', () => {
    for (const bogus of [1, null, {}, [], 'yes']) {
      localStorage.setItem(
        AI_SETTINGS_STORAGE_KEY,
        JSON.stringify({ ...defaultAiSettings(), memoryEnabled: bogus }),
      );
      expect(loadAiSettings().memoryEnabled).toBe(false);
    }
  });

  it('真的存了 true 才开', () => {
    localStorage.setItem(
      AI_SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...defaultAiSettings(), memoryEnabled: true }),
    );
    expect(loadAiSettings().memoryEnabled).toBe(true);
  });

  it('🔴 界面上的开关存在，且**不依赖 AI 总开关**就能看到', () => {
    const c = render({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    const box = c.querySelector('#ai-memory-enabled');
    expect(box).not.toBeNull();
  });

  it('托管服务不显示自配端点、路由和额外远程开关', () => {
    const base = defaultAiSettings();
    const el = render({ initial: { ...base, routing: { ...base.routing, enabled: true, mode: 'managed' } }, secrets: createSessionSecretStore() });
    expect(el.querySelector('#ai-enabled')).toBeTruthy();
    expect(el.querySelector('#ai-allow-remote')).toBeNull();
    expect(el.querySelector('[data-testid="remote-warning"]')).toBeNull();
    expect(el.textContent).not.toContain('添加端点');
  });

  /**
   * 🔴 出厂预设必须**逐个**有词条。
   *
   * 为什么需要这条：预设的名字与前置条件来自 `packages/ai`（跨包中文），
   * 壳里按 `id` 取词条、未知 id 回退 —— 而门禁看不见这条路径
   * （渲染的是变量 `preset.label`，不是字面量）。所以"跨包新增一个预设、
   * 壳里忘了加词条"这件事只会在界面上悄悄露出中文，没有任何检查会红。
   *
   * 修法是让这条路径**可失败**：枚举 `AI_ENDPOINT_PRESETS`，逐个查英文界面。
   * 任何人往 `packages/ai` 加第三个预设，这条测试当场变红。
   */
  it('🔴 每一个出厂预设在英文界面下都没有中文（跨包新增预设会当场变红）', () => {
    const el = renderEn({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    toggle(el.querySelector('#ai-enabled'));
    for (const preset of AI_ENDPOINT_PRESETS) {
      const button = el.querySelector(`[data-testid="add-preset-${preset.id}"]`);
      expect(button, `预设 ${preset.id} 没有渲染出来`).toBeTruthy();
      // 按钮文字
      const text = button?.textContent ?? '';
      expect(text.length).toBeGreaterThan(0);
      expect(CJK.test(text), `预设 ${preset.id} 的英文按钮里出现中文：${text}`).toBe(false);
      // 前置条件只作为 title 出现
      const title = button?.getAttribute('title') ?? '';
      expect(CJK.test(title), `预设 ${preset.id} 的前置条件里出现中文：${title}`).toBe(false);
      // 回退分支会把裸 id 显示出来 —— 那也是"没翻译"，所以一并拦掉。
      expect(text, `预设 ${preset.id} 退回了 id（说明缺词条）`).not.toContain(preset.id);
    }
  });

  it('添加本机预设后，端点被标为"数据不出设备"且不需要授权', () => {
    const el = render({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    toggle(el.querySelector('#ai-enabled'));
    click(el.querySelector('[data-testid="add-preset-ollama"]'));
    const item = el.querySelector('[data-testid="endpoint-ollama"]');
    expect(item).toBeTruthy();
    expect(item?.textContent).toContain('数据不出设备');
  });

  /**
   * 🔴 这条钉的是一个"能力有单测、但零生产调用点"的洞。
   *
   * 密钥输入框的渲染条件是 `endpoint.keyRef !== undefined`，路由层取值
   * 也由它开关。而 `addCustomEndpoint` 曾经**不设 `keyRef`** ——
   * 于是界面上永远不出现密钥输入框，请求永远不带 `authorization` 头，
   * 「自己接入 AI」对有鉴权的服务商完全走不通。
   *
   * 它为什么一直没被发现：本文件其它用例**自己造了带 `keyRef` 的配置**，
   * 于是密钥 UI 一直是绿的。只有"点真界面加一个端点、看有没有输入框"
   * 才能发现 —— 这正是真实用户旅程测试抓出来的。
   */
  it('🔴 新加的自定义端点**必须能输密钥**（否则它无法鉴权）', () => {
    const el = render({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    toggle(el.querySelector('#ai-enabled'));
    click(el.querySelector('[data-testid="add-custom-endpoint"]'));
    const item = el.querySelector('[data-testid="endpoint-custom-1"]');
    expect(item, '端点行应该出现').toBeTruthy();
    expect(
      item?.querySelector('[aria-label$="的密钥"]'),
      '没有密钥输入框 → 这个端点根本没法鉴权',
    ).toBeTruthy();
    expect(
      [...(item?.querySelectorAll('button') ?? [])].some((b) =>
        b.textContent?.includes('记住'),
      ),
      '应该有"记住（本次会话）"按钮',
    ).toBe(true);
  });

  it('🔴 keyRef 进 localStorage、密钥本身不进（引用与值分离）', () => {
    const el = render({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    toggle(el.querySelector('#ai-enabled'));
    click(el.querySelector('[data-testid="add-custom-endpoint"]'));

    const raw = localStorage.getItem(AI_SETTINGS_STORAGE_KEY) ?? '';
    expect(raw, 'keyRef 要落盘（否则刷新后密钥对不上端点）').toContain('keyRef');
    expect(raw, '端点配置里不能出现密钥字面量').not.toContain('sk-');
  });

  it('🔴 加进来的自定义端点**能改**（否则加进来就是死路）', () => {
    const el = render({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    toggle(el.querySelector('#ai-enabled'));
    click(el.querySelector('[data-testid="add-custom-endpoint"]'));
    const item = el.querySelector('[data-testid="endpoint-custom-1"]');
    expect(item).toBeTruthy();
    // 地址、模型、名称都必须可编辑 —— 预设只是起点
    expect(item?.querySelector('[aria-label$="的地址"]')).toBeTruthy();
    expect(item?.querySelector('[aria-label$="的模型"]')).toBeTruthy();
    expect(item?.querySelector('[aria-label$="的名称"]')).toBeTruthy();
  });

  it('🔴 不合法的地址**留在列表里并就地提示**，而且被排除出路由', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      { id: 'bad', label: '明文远端', endpoint: 'http://api.example.com/v1', model: 'm' },
      { id: 'broken', label: '半成品', endpoint: 'https://', model: 'm' },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });

    // 明文远端：必须就地说明"必须是 https"
    const bad = el.querySelector('[data-testid="endpoint-invalid-bad"]');
    expect(bad?.textContent).toContain('https');

    // 半成品：必须说"无法解析"
    const broken = el.querySelector('[data-testid="endpoint-invalid-broken"]');
    expect(broken?.textContent).toContain('无法解析');

    // 两者都还在列表里（用户能改），但都不算合法端点
    expect(el.querySelector('[data-testid="endpoint-bad"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="endpoint-broken"]')).toBeTruthy();
  });

  it('🔴 远端端点旁的标签说明"数据会离开设备"', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.allowRemote = true;
    s.routing.endpoints = [
      { id: 'r', label: '云端', endpoint: 'https://api.example.com/v1', model: 'm' },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    const item = el.querySelector('[data-testid="endpoint-r"]');
    expect(item?.textContent).toContain('数据会离开设备');
  });

  it('本机 API 打开后才出现 token 输入与逐工具开关', () => {
    const el = render({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    toggle(el.querySelector('#local-api-enabled'));
    expect(el.querySelector('[aria-label="本机 API 访问 token"]')).toBeTruthy();
    // 逐工具开关：至少要能看到几个工具
    expect(el.querySelector('[aria-label="list_tasks"]')).toBeTruthy();
    expect(el.querySelector('[aria-label="create_task"]')).toBeTruthy();
  });

  it('🔴 本机 API 开着但没 token → 显示错误，且说明防的是本机其他程序', () => {
    const el = render({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    toggle(el.querySelector('#local-api-enabled'));
    const err = el.querySelector('[data-testid="local-api-error"]');
    expect(err).toBeTruthy();
    expect(err?.textContent).toContain('任何程序');
  });

  it('🔴 逐工具开关默认全部未勾选', () => {
    const s = defaultAiSettings();
    s.localApi = { ...s.localApi, enabled: true, token: 'tok' };
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    const boxes = el.querySelectorAll<HTMLInputElement>('.ht-settings__tool input[type="checkbox"]');
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) {
      expect(box.checked).toBe(false);
    }
  });

  it('🔴 密钥输入框旁必须说明"关掉页面就没了"', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.mode = 'own';
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    const notice = el.querySelector('[data-testid="key-notice"]');
    expect(notice?.textContent).toContain('标签页');
    expect(notice?.textContent).toContain('重新输入');
  });

  it('恢复默认会把一切关回去（第一步只把代价说出来，第二步才清）', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.allowRemote = true;
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    click(el.querySelector('[data-testid="reset-ai-settings"]'));
    click(document.querySelector('[data-testid="reset-ai-confirm-submit"]'));
    const enabled = el.querySelector('#ai-enabled') as HTMLInputElement;
    expect(enabled.checked).toBe(false);
  });

  /**
   * 🔴 这条钉的是「§8.2 第 11 条」那条在案缺陷本身：原来一击即生效。
   *
   * 判据必须同时看两头：
   * · 界面上**出现了**代价清单（否则"第一步"只是把按钮挪了个位置）；
   * · 状态与 `localStorage` **一个字都没变**（否则第一步已经在清东西）。
   * 只断言前者会放过"第一步就把设置改了、然后照常显示清单"那种写法。
   */
  it('🔴 第一下只把会丢的东西列出来，什么都不清', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.allowRemote = true;
    s.memoryEnabled = true;
    const el = render({ initial: s, secrets: createSessionSecretStore() });

    click(el.querySelector('[data-testid="reset-ai-settings"]'));

    const confirm = document.querySelector('[data-testid="reset-ai-confirm"]');
    expect(confirm, '第一下必须把确认面打开').toBeTruthy();
    // 说清代价要说得出**名字**：一句"确定要重置吗"等于什么都没说
    const items = Array.from(confirm?.querySelectorAll('li') ?? []);
    expect(items.length, '要逐条列出会丢的东西').toBeGreaterThanOrEqual(5);
    const listed = items.map((li) => li.textContent ?? '').join(' ');
    for (const word of ['端点', '路由', '出境', '密钥', '开关']) {
      expect(listed, `代价清单里要点名「${word}」`).toContain(word);
    }
    // 破坏性动作要看得出是破坏性的（不是和常规项同分量的 ghost）
    const submit = confirm?.querySelector('[data-testid="reset-ai-confirm-submit"]');
    expect(submit?.className).toContain('ht-btn--danger');

    // 🔴 而这一刻**什么都还没清**：界面仍是开着的状态，
    // `localStorage` 里那一份逐字没动（不是"读回来等于默认值"——
    // 默认值本身也是关的，那样这条断言在"第一下就清了"的坏实现下照样绿）。
    const persisted = localStorage.getItem(AI_SETTINGS_STORAGE_KEY);
    expect((el.querySelector('#ai-enabled') as HTMLInputElement).checked).toBe(true);
    expect((el.querySelector('#ai-memory-enabled') as HTMLInputElement).checked).toBe(true);
    expect(localStorage.getItem(AI_SETTINGS_STORAGE_KEY)).toBe(persisted);
  });

  it('🔴 取消之后设置原样还在，并且确认面收回去', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.memoryEnabled = true;
    const el = render({ initial: s, secrets: createSessionSecretStore() });

    click(el.querySelector('[data-testid="reset-ai-settings"]'));
    const persisted = localStorage.getItem(AI_SETTINGS_STORAGE_KEY);
    click(document.querySelector('[data-testid="reset-ai-confirm-cancel"]'));

    expect(document.querySelector('[data-testid="reset-ai-confirm"]'), '取消要把确认面收掉').toBeNull();
    expect((el.querySelector('#ai-enabled') as HTMLInputElement).checked).toBe(true);
    expect(localStorage.getItem(AI_SETTINGS_STORAGE_KEY)).toBe(persisted);
  });

  it('恢复默认单独一区，点击后才进入危险确认面', () => {
    const el = render({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    const zone = el.querySelector('[data-testid="reset-ai-zone"]');
    expect(zone, '重置要占一个自己的区块，不混在常规操作里').toBeTruthy();
    expect(el.querySelector('[data-testid="reset-ai-settings"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="reset-ai-confirm"]'), '没点第一下就不该有确认面').toBeNull();
  });
});

describe('🔴 重置那一格按 alert 档走（§P2 那格未判定的裁决，2026-10-29）', () => {
  it('🔴 重置确认按 alert 档走：模态层 + 初始焦点在安全侧 + 背景不关 + Esc 等价取消', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    const persisted = localStorage.getItem(AI_SETTINGS_STORAGE_KEY);

    click(el.querySelector('[data-testid="reset-ai-settings"]'));

    const dialog = document.querySelector('[data-testid="reset-ai-confirm"]');
    expect(dialog, '确认层没画出来').not.toBeNull();
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-modal'), '这一格是模态表态，不是就地一行').toBe('true');
    const labelledBy = dialog?.getAttribute('aria-labelledby');
    expect(labelledBy, '模态层没有可及的名字').not.toBeNull();
    expect((document.querySelector(`#${labelledBy}`)?.textContent ?? '').trim(), '标题是空的').not.toBe('');
    expect(
      document.activeElement,
      '初始焦点必须在安全侧那枚「取消」上（回车的第一下应当是"不清"）',
    ).toBe(document.querySelector('[data-testid="reset-ai-confirm-cancel"]'));

    // ① 点背景不关（表里 scrim = deny），而且这一刻仍然什么都没清。
    const scrim = document.querySelector('[data-testid="reset-ai-confirm-scrim"]');
    expect(scrim, '这一层没有遮罩 ⇒ 背景通道无从判').not.toBeNull();
    act(() => {
      scrim?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(document.querySelector('[data-testid="reset-ai-confirm"]'), '点背景把危险确认关掉了').not.toBeNull();

    // ② Esc = 取消（安全侧那一个动作）：层收回去，设置一个字都不动。
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-testid="reset-ai-confirm"]'), 'Esc 应当等价于取消').toBeNull();
    expect((el.querySelector('#ai-enabled') as HTMLInputElement).checked).toBe(true);
    expect(localStorage.getItem(AI_SETTINGS_STORAGE_KEY), '取消那一下不许清任何东西').toBe(persisted);
  });
});

describe('🔴🔴 能力声明 —— 界面必须能声明，否则功能永远没有路', () => {
  it('🔴 每个端点都有四项能力勾选', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      { id: 'e1', label: '本机', endpoint: 'http://localhost:11434/v1', model: 'm' },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    for (const cap of ['structured_output', 'long_context', 'vision', 'tool_calling']) {
      expect(el.querySelector(`[data-testid="endpoint-capability-e1-${cap}"]`), cap).toBeTruthy();
    }
  });

  it('🔴 能力勾选的无障碍名是**给人听的词**，不是裸枚举值', () => {
    // 这条钉的是"为什么那行 `aria-label` 从 `long_context` 换成了本地化标签"：
    // 读屏用户念到的是下划线开头的枚举值，而界面上写的是「长上下文」。
    // 判据锚在**形状**（非空 / 不含裸 id / 四条互不相同），所以以后改文案它不会挡路，
    // 而"把枚举值塞回无障碍名"这类回退会红。
    const caps = ['structured_output', 'long_context', 'vision', 'tool_calling'];
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      { id: 'e1', label: '本机', endpoint: 'http://localhost:11434/v1', model: 'm' },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    const names = caps.map((cap) => {
      const input = el.querySelector<HTMLInputElement>(`[data-testid="endpoint-capability-e1-${cap}"]`);
      expect(input, `${cap} 的勾选框没画出来`).not.toBeNull();
      const name = input!.getAttribute('aria-label') ?? '';
      expect(name, `${cap} 没有无障碍名`).not.toBe('');
      expect(name.includes(cap), `${cap} 的无障碍名里出现了裸枚举值`).toBe(false);
      return name;
    });
    expect(new Set(names).size, '四条能力的无障碍名撞成同一个').toBe(caps.length);
  });

  it('🔴 端点 id 未知时的「前缀 + 能力后缀」选择器唯一命中（替两条跑不了的腿验）', () => {
    // 依赖这两条写法的是 `tests/journey-ai-memory.integration.spec.tsx`
    // （要 `HEYTA_AI_LIVE_CONFIG` + 真模型，平时整条被 skip）与
    // `e2e/tests/helpers.ts`（要起浏览器）。它们都拿不到运行时生成的端点 id，
    // 只能按「`endpoint-capability-` 前缀 + `-<capability>` 后缀」选 ——
    // 那条腿平时不跑，所以这里用**会跑的**这一条把同一个选择器形状钉住：
    // 两个端点、每行内恰好一枚、全局枚数等于端点数（不多不少 = 没有别的件撞这个形状）。
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      { id: 'custom-1', label: '本机', endpoint: 'http://localhost:11434/v1', model: 'm' },
      { id: 'custom-2', label: '远端', endpoint: 'https://example.test/v1', model: 'm' },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    for (const cap of ['structured_output', 'long_context', 'vision', 'tool_calling']) {
      const all = el.querySelectorAll(`[data-testid^="endpoint-capability-"][data-testid$="-${cap}"]`);
      expect(all.length, `${cap}：全局命中数不等于端点数`).toBe(2);
      for (const id of ['custom-1', 'custom-2']) {
        const row = el.querySelector(`[data-testid="endpoint-${id}"]`);
        expect(row, `端点行 endpoint-${id} 没画出来`).not.toBeNull();
        expect(
          row!.querySelectorAll(`[data-testid^="endpoint-capability-"][data-testid$="-${cap}"]`).length,
          `${cap}：端点 ${id} 那一行里不是恰好一枚`,
        ).toBe(1);
      }
    }
  });

  it('🔴 未声明的端点，能力勾选**默认全不勾**（保守失败，不是乐观假设）', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      { id: 'e1', label: '本机', endpoint: 'http://localhost:11434/v1', model: 'm' },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    const boxes = el.querySelectorAll<HTMLInputElement>('.ht-settings__caps input[type="checkbox"]');
    expect(boxes.length).toBe(4);
    for (const b of boxes) expect(b.checked).toBe(false);
  });

  it('🔴 勾上 long_context 后提示里说明它影响"拆解任务"', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      { id: 'e1', label: '本机', endpoint: 'http://localhost:11434/v1', model: 'm' },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    const label = el.querySelector('[data-testid="endpoint-capability-e1-long_context"]')?.closest('label');
    expect(label?.textContent).toContain('拆解任务');
  });

  it('🔴 勾选后的能力真的进了配置（不是只改了个 checkbox）', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      { id: 'e1', label: '本机', endpoint: 'http://localhost:11434/v1', model: 'm' },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    toggle(el.querySelector('[data-testid="endpoint-capability-e1-long_context"]'));
    const saved = loadAiSettings();
    // 存储里必须出现 long_context —— 否则"界面能勾、实际没用"
    expect(saved.routing.endpoints[0]?.capabilities).toContain('long_context');
  });

  it('取消勾选后能力从配置里移除', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      {
        id: 'e1',
        label: '本机',
        endpoint: 'http://localhost:11434/v1',
        model: 'm',
        capabilities: ['structured_output', 'long_context'],
      },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    toggle(el.querySelector('[data-testid="endpoint-capability-e1-long_context"]'));
    const saved = loadAiSettings();
    expect(saved.routing.endpoints[0]?.capabilities).not.toContain('long_context');
    expect(saved.routing.endpoints[0]?.capabilities).toContain('structured_output');
  });

  it('🔴 已声明的能力会被渲染成已勾选', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      {
        id: 'e1',
        label: '本机',
        endpoint: 'http://localhost:11434/v1',
        model: 'm',
        capabilities: ['structured_output', 'long_context'],
      },
    ];
    const el = render({ initial: s, secrets: createSessionSecretStore() });
    expect(
      (el.querySelector('[data-testid="endpoint-capability-e1-long_context"]') as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (el.querySelector('[data-testid="endpoint-capability-e1-vision"]') as HTMLInputElement).checked,
    ).toBe(false);
  });
});

describe('🔴🔴 密钥绝不进 localStorage（本文件最重要的一条）', () => {
  it('通过界面设置的密钥不会被写入存储', () => {
    const secrets = createSessionSecretStore();
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      {
        id: 'remote',
        label: '云端',
        endpoint: 'https://api.example.com/v1',
        model: 'm',
        keyRef: 'remote-key',
      },
    ];
    const el = render({ initial: s, secrets });

    const input = el.querySelector<HTMLInputElement>('[aria-label="云端 的密钥"]');
    expect(input).toBeTruthy();
    act(() => {
      // React 受控输入：用原生 setter 触发 onChange
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(input, 'sk-super-secret');
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // 点"记住（本次会话）"
    const remember = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('记住'),
    );
    click(remember);

    // 密钥进了内存
    expect(secrets.knownRefs()).toEqual(['remote-key']);

    // 🔴 但**没有**进 localStorage —— 这是整条纪律的核心
    const all = JSON.stringify(localStorage);
    expect(all).not.toContain('sk-super-secret');
    expect(all).not.toContain('super-secret');
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      const value = key === null ? '' : localStorage.getItem(key) ?? '';
      expect(value).not.toContain('sk-super-secret');
    }
  });

  it('存储形状里没有 key 字段（类型层面也没有）', () => {
    const s = defaultAiSettings();
    s.routing.enabled = true;
    s.routing.endpoints = [
      { id: 'r', label: 'x', endpoint: 'https://api.example.com/v1', model: 'm', keyRef: 'ref' },
    ];
    saveAiSettings(s);
    const raw = localStorage.getItem(AI_SETTINGS_STORAGE_KEY) ?? '';
    // 存的是 keyRef（引用名），不是密钥本身
    expect(raw).toContain('keyRef');
    expect(raw).not.toContain('apiKey');
    expect(raw).not.toContain('"secret"');
  });
});

// ─────────────────────────────────────────────────────────────────────────

describe('🔴🔴 能力缺口：能配、但配了也跑不起来', () => {
  /** 一个端点 + 一条到「工具调用（Agent）」的路由，但**没声明工具调用能力**。 */
  function withToolCallingRoute(capabilities: readonly string[]) {
    const base = defaultAiSettings();
    return {
      ...base,
      routing: {
        enabled: true,
        allowRemote: false,
        endpoints: [
          {
            id: 'e1',
            label: '本机端点',
            endpoint: 'http://localhost:11434/v1',
            model: 'm',
            capabilities: capabilities as never,
          },
        ],
        routes: { 'tool-calling': [{ endpointId: 'e1' }] },
      },
    };
  }

  it('🔴🔴 端点没声明工具调用能力 → 界面**必须**说出来', () => {
    const el = render({ initial: withToolCallingRoute(['structured_output']), secrets: createSessionSecretStore() });
    const warn = el.querySelector('[data-testid="cap-gap-tool-calling"]');
    expect(warn).toBeTruthy();
    // 要说清"缺什么"，不是只说"配置有问题"
    expect(warn?.textContent).toContain('工具调用');
    expect(warn?.textContent).toContain('本机端点');
  });

  it('🔴 声明齐了 → 不出现提示', () => {
    const el = render({
      initial: withToolCallingRoute(['structured_output', 'tool_calling']),
      secrets: createSessionSecretStore(),
    });
    expect(el.querySelector('[data-testid="cap-gap-tool-calling"]')).toBeNull();
  });

  it('🔴🔴 一键补上：点了之后能力真的存进设置里', () => {
    const el = render({ initial: withToolCallingRoute(['structured_output']), secrets: createSessionSecretStore() });
    click(el.querySelector('[data-testid="cap-fix-tool-calling"]'));

    const saved = loadAiSettings();
    expect(saved.routing.endpoints[0]?.capabilities).toContain('tool_calling');
    // 🔴 原有的能力不能被顶掉
    expect(saved.routing.endpoints[0]?.capabilities).toContain('structured_output');
  });

  it('🔴 补上之后提示消失（不是一直挂着）', () => {
    const el = render({ initial: withToolCallingRoute(['structured_output']), secrets: createSessionSecretStore() });
    expect(el.querySelector('[data-testid="cap-gap-tool-calling"]')).toBeTruthy();
    click(el.querySelector('[data-testid="cap-fix-tool-calling"]'));
    expect(el.querySelector('[data-testid="cap-gap-tool-calling"]')).toBeNull();
  });

  it('🔴 功能没配端点时**不**报能力缺口（那是另一回事）', () => {
    const base = defaultAiSettings();
    const settings = {
      ...base,
      routing: {
        enabled: true,
        allowRemote: false,
        endpoints: [
          { id: 'e1', label: 'A', endpoint: 'http://localhost:11434/v1', model: 'm', capabilities: ['structured_output'] as never },
        ],
        routes: {},
      },
    };
    const el = render({ initial: settings, secrets: createSessionSecretStore() });
    expect(el.querySelector('[data-testid="cap-gap-tool-calling"]')).toBeNull();
  });

  it('🔴 路由里有多个端点时，只要**一个**能满足就不提示', () => {
    const base = defaultAiSettings();
    const settings = {
      ...base,
      routing: {
        enabled: true,
        allowRemote: false,
        endpoints: [
          { id: 'weak', label: '弱端点', endpoint: 'http://localhost:11434/v1', model: 'm', capabilities: ['structured_output'] as never },
          { id: 'strong', label: '强端点', endpoint: 'http://localhost:1234/v1', model: 'm2', capabilities: ['structured_output', 'tool_calling'] as never },
        ],
        routes: { 'tool-calling': [{ endpointId: 'weak' }, { endpointId: 'strong' }] },
      },
    };
    const el = render({ initial: settings, secrets: createSessionSecretStore() });
    expect(el.querySelector('[data-testid="cap-gap-tool-calling"]')).toBeNull();
  });
});

describe('capabilityGaps（纯函数）', () => {
  it('没配路由 → undefined', () => {
    const base = defaultAiSettings();
    expect(capabilityGaps('breakdown', base.routing)).toBeUndefined();
  });

  it('🔴 breakdown 需要 long_context，缺了就算出来', () => {
    const routing = {
      enabled: true,
      allowRemote: false,
      endpoints: [
        { id: 'e1', label: 'A', endpoint: 'http://localhost:11434/v1', model: 'm', capabilities: ['structured_output'] as never },
      ],
      routes: { breakdown: [{ endpointId: 'e1' }] },
    };
    const gaps = capabilityGaps('breakdown', routing);
    expect(gaps?.[0]?.missing).toEqual(['long_context']);
  });

  it('🔴 capture 只需 structured_output —— 什么都不缺', () => {
    const routing = {
      enabled: true,
      allowRemote: false,
      endpoints: [
        { id: 'e1', label: 'A', endpoint: 'http://localhost:11434/v1', model: 'm', capabilities: ['structured_output'] as never },
      ],
      routes: { prioritize: [{ endpointId: 'e1' }] },
    };
    expect(capabilityGaps('prioritize', routing)?.[0]?.missing).toEqual([]);
  });

  it('端点不存在时跳过（不留一条假的缺口）', () => {
    const routing = {
      enabled: true,
      allowRemote: false,
      endpoints: [],
      routes: { breakdown: [{ endpointId: 'ghost' }] },
    };
    expect(capabilityGaps('breakdown', routing)).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────

describe('🔴🔴 熔断的端点必须在设置里看得出来', () => {
  /** 一个有端点、且落盘了熔断状态的设置。 */
  function withHealth(circuitOpenUntil: number, endpointId = 'e1') {
    const base = defaultAiSettings();
    return {
      ...base,
      routing: {
        ...base.routing,
        // 🔴 必须打开总开关，否则端点区根本不渲染（见本文件前面的用例）
        enabled: true,
        endpoints: [
          { ...(base.routing.endpoints[0] ?? {
            id: endpointId, label: '本机端点', endpoint: 'http://localhost:11434/v1', model: 'm',
          }) },
        ],
      },
      health: {
        version: 1,
        entries: [{ endpointId, consecutiveFailures: 3, circuitOpenUntil }],
      },
    };
  }

  it('🔴🔴 跳闸中的端点要显示出来（否则界面和实际不一致）', () => {
    const el = render({
      initial: withHealth(Date.now() + 60_000),
      secrets: createSessionSecretStore(),
    });
    const warn = el.querySelector('[data-testid="endpoint-unhealthy-e1"]');
    expect(warn).toBeTruthy();
    // 🔴 要说人话：不是哪个端点失败了，而是"多久之后会再试"
    expect(warn?.textContent).toContain('暂时停止使用');
    expect(warn?.textContent).toContain('秒后重试');
  });

  it('🔴 过期的跳闸**不该**继续显示（否则用户以为还坏着）', () => {
    const el = render({
      initial: withHealth(Date.now() - 60_000),
      secrets: createSessionSecretStore(),
    });
    expect(el.querySelector('[data-testid="endpoint-unhealthy-e1"]')).toBeNull();
  });

  it('🔴 没有健康数据时不显示任何警告（不制造噪音）', () => {
    const el = render({
      initial: defaultAiSettings(),
      secrets: createSessionSecretStore(),
    });
    expect(el.querySelector('[data-testid="endpoint-unhealthy-e1"]')).toBeNull();
  });

  it('🔴 坏快照不该让设置面板崩掉', () => {
    const base = defaultAiSettings();
    const el = render({
      initial: { ...base, health: { version: 999, entries: 'garbage' } as never },
      secrets: createSessionSecretStore(),
    });
    // 面板仍然渲染出来
    expect(el.querySelector('[data-testid="ai-settings"]')).toBeTruthy();
  });

  it('🔴🔴 英文界面下健康状态也是英文（原来是包里的中文硬编码）', () => {
    // 这条钉的是"门禁扫不到的那类通道"：设置页原来直接渲染
    // `describeEndpointHealth()` 的返回值 —— 那是 packages/ai 里的中文，
    // 门禁看不见（它查字面量，这里渲染的是函数返回值）。
    const until = Date.now() + 60_000;
    const el = renderEn({
      initial: withHealth(until),
      secrets: createSessionSecretStore(),
    });
    const text = el.querySelector('[data-testid="endpoint-unhealthy-e1"]')?.textContent ?? '';
    expect(text).toContain('Temporarily stopped');
    expect(text).toContain('retrying in');
    // 一个汉字都不许有
    expect(text).not.toMatch(/[\u3400-\u4DBF\u4E00-\u9FFF]/);
    // 原始时间戳同样不该出现（那对用户没有意义）
    expect(text).not.toContain(String(until));
  });

  it('🔴 文案里不出现原始时间戳（那对用户没有意义）', () => {
    const until = Date.now() + 60_000;
    const el = render({
      initial: withHealth(until),
      secrets: createSessionSecretStore(),
    });
    const text = el.querySelector('[data-testid="endpoint-unhealthy-e1"]')?.textContent ?? '';
    expect(text).not.toContain(String(until));
  });
});

// ─────────────────────────────────────────────────────────────────────────

describe('🔴🔴 本机 API 面板必须说清"配在哪里才生效"', () => {
  function withLocalApi() {
    const base = defaultAiSettings();
    return { ...base, localApi: { ...base.localApi, enabled: true, token: 'abcdefghijklmnop' } };
  }

  it('🔴🔴 明确写出真正生效的是配置文件，不是这里', () => {
    const el = render({ initial: withLocalApi(), secrets: createSessionSecretStore() });
    const note = el.querySelector('[data-testid="local-api-source-note"]');
    expect(note).toBeTruthy();
    // 必须给出**具体路径**，不能只说"配置文件"
    expect(note?.textContent).toContain('~/.heyta/local-api.json');
    // 必须给出**可执行的命令**
    expect(note?.textContent).toContain('local-api init');
  });

  it('🔴 明说两边不会自动同步（否则用户以为配了就生效）', () => {
    const el = render({ initial: withLocalApi(), secrets: createSessionSecretStore() });
    expect(el.querySelector('[data-testid="local-api-source-note"]')?.textContent).toContain(
      '不会自动同步',
    );
  });

  it('🔴 总开关关着时也要能看到（这不是"高级选项"，是必要说明）', () => {
    const base = defaultAiSettings();
    const el = render({ initial: base, secrets: createSessionSecretStore() });
    // 本机 API 区块的开关在 AI 总开关关闭时依然可见（既有设计），说明也应在
    expect(el.querySelector('[data-testid="local-api-source-note"]')).toBeTruthy();
  });
});

// ─────────────────────────────────────────────────────────────────────────

describe('🔴🔴 出境授权绑定目的地 —— 删掉旧端点后旧授权不许复活', () => {
  /**
   * 一个远端端点 + 一条到「AI 拆解」的路由 + 一条**已经给过的**授权。
   *
   * 这是真实会发生的历史：用户配了一台远端端点、点了同意，后来把端点删了。
   */
  function withGrantedRemote() {
    const base = defaultAiSettings();
    return {
      ...base,
      routing: {
        enabled: true,
        allowRemote: true,
        endpoints: [
          { id: 'r1', label: '旧云端', endpoint: 'https://old.example.com/v1', model: 'm' },
        ],
        routes: { 'tool-calling': [{ endpointId: 'r1' }] },
      },
      // 用户此前已为「拆解 → 远端」点过同意
      consents: [
        { feature: 'tool-calling' as const, destination: 'user-endpoint' as const, grantedAt: 1 },
      ],
    };
  }

  /**
   * 🔴 这条钉的是"能力实现了、有单测、但零生产调用点"的同一个洞：
   * `retainValidConsents()`（`packages/ai/src/egress.ts`）写好了、测过了，
   * 但 `AiSettings` 从不调它，而是自己写了一套更弱的逻辑 ——
   * 结果删掉旧端点后旧授权留在存储里，再配一个新端点时旧授权复活，
   * **用户没同意过的组合被放行**。
   */
  it('🔴🔴 删掉旧的远端端点、再配一个新的：旧授权不再放行，必须重新征求同意', () => {
    const el = render({ initial: withGrantedRemote(), secrets: createSessionSecretStore() });

    // 前提：旧授权此刻仍然有效（否则下面验不出"复活"）
    expect(el.querySelector('[data-testid="granted-tool-calling"]')).toBeTruthy();

    // ① 删掉旧的远端端点 —— 旧授权必须随它一起失效，而不是留在存储里等复活
    const oldItem = el.querySelector('[data-testid="endpoint-r1"]');
    expect(oldItem, '旧端点行应该渲染出来').toBeTruthy();
    click(oldItem?.querySelector('button'));

    const afterDelete = loadAiSettings().consents.filter((c) => c.feature === 'tool-calling');
    expect(afterDelete, '删端点必须清掉绑定它的旧授权（陈旧的种子）').toEqual([]);

    // ② 配一个新的远端端点，并把它接到同一个功能上
    click(el.querySelector('[data-testid="add-custom-endpoint"]'));
    const fresh = el.querySelector('[data-testid="endpoint-custom-1"]');
    expect(fresh, '新端点行应该出现').toBeTruthy();
    const url = fresh?.querySelector<HTMLInputElement>('[aria-label$="的地址"]');
    expect(url, '新端点要有地址输入框').toBeTruthy();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(url, 'https://new.example.com/v1');
      url?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const chip = el.querySelector<HTMLButtonElement>(
      '[data-testid="feature-tool-calling"] .ht-settings__chips button',
    );
    expect(chip, '新端点的路由按钮应该出现').toBeTruthy();
    click(chip);

    // ③ 新端点会把明文送出设备，而用户从没为新端点同意过 —— 必须重新问
    expect(
      el.querySelector('[data-testid="consent-tool-calling"]'),
      '旧授权复活了：新端点被"我没同意过的组合"放行',
    ).toBeTruthy();
    expect(el.querySelector('[data-testid="granted-tool-calling"]')).toBeNull();
  });
});

describe('🔴🔴 必须说清"我们只提供两种供给方式中的哪一种"', () => {
  function enabled() {
    const base = defaultAiSettings();
    return { ...base, routing: { ...base.routing, enabled: true } };
  }

  /*
   * ⚠️ 2026-10-24 晚：这一段从**常驻段落**搬进了「端点」标题旁边那枚问号
   * （产品负责人：「严禁说明文字出现……只允许一个圈里一个问号」）。
   * 判据跟着搬 —— 断言从 `managed-ai-note` 改读气泡正文 `tip-managed-ai`，
   * 要求的东西一条没少：说过什么、不许说什么、有没有粗体。
   * 🔴 气泡正文**常驻 DOM**（`aria-describedby` 指向隐藏内容），所以"没打开"也能测到。
   */
  /*
   * 🔴🔴 2026-11-09：这条判据**反转**了。它原来断言气泡里写着「暂不在这里开放」，
   * 前提是"这一版界面还没挂上那个开关"。那个前提已经不成立 ——
   * 同一屏有了「这些请求发给谁」的两个单选（`data-testid="ai-supply-mode"`，
   * 托管档可点、无 `disabled`），端点列表在托管档下还会显示 `withManagedEndpoint()`
   * 合成的那一条。于是「这里点不动」本身成了假话（J2 §1.2 第四类靶子）。
   *
   * 现在这条判据钉的是**相反方向**：气泡里**不许**再出现那两句，
   * 而托管档**确实可选**（行为断言在下面单独一条）。
   */
  it('🔴🔴 托管档已可选 ⇒ 气泡不许再说「暂不在这里开放 / 点不动」', () => {
    const el = render({ initial: enabled(), secrets: createSessionSecretStore() });
    const note = el.querySelector('[data-testid="tip-managed-ai"]');
    expect(note).toBeTruthy();
    expect(note?.textContent).not.toContain('暂不在这里开放');
    expect(note?.textContent).not.toContain('点不动');
    // ADR-0054 之后服务端那一半已落地，"仍在开发中"是把做完的事说成没做完的假话。
    expect(note?.textContent).not.toContain('仍在开发');
  });

  it('🔴🔴 明说托管模式**不是端到端加密**（ADR-0006 的核心结论）', () => {
    const el = render({ initial: enabled(), secrets: createSessionSecretStore() });
    const text = el.querySelector('[data-testid="tip-managed-ai"]')?.textContent ?? '';
    // 这句不能省：托管 AI 是这个 E2EE 产品里唯一"必须解开才能用"的口子
    expect(text).toContain('明文到达');
    expect(text).toContain('不是');
    expect(text).toContain('端到端加密');
  });

  it('🔴 不能再说"我们没有提供托管 AI"（那会变成对用户的错误承诺）', () => {
    const el = render({ initial: enabled(), secrets: createSessionSecretStore() });
    const text = el.querySelector('[data-testid="tip-managed-ai"]')?.textContent ?? '';
    expect(text).not.toContain('没有');
  });

  it('🔴🔴 不能出现字面量星号（JSX 里 ** 不会变粗体）', () => {
    const el = render({ initial: enabled(), secrets: createSessionSecretStore() });
    const text = el.querySelector('[data-testid="tip-managed-ai"]')?.textContent ?? '';
    expect(text).not.toContain('**');
    // 而且确实用了 <strong>（搬进气泡时类型从 string 放宽到 ReactNode，就是为了保住这个）
    expect(el.querySelector('[data-testid="tip-managed-ai"] strong')).toBeTruthy();
  });

  it('🔴 托管档在同屏**可选**（"这里点不动"已经不成立）', () => {
    let latest: PersistedAiSettings | undefined;
    const base = enabled();
    // 先落在自备档，这样点「托管」一定会触发一次 change（已选中的 radio 点了不触发）。
    const el = render({
      initial: { ...base, routing: { ...base.routing, mode: 'own' } },
      secrets: createSessionSecretStore(),
      onChange: (next) => {
        latest = next;
      },
    });
    const radios = Array.from(el.querySelectorAll<HTMLInputElement>('input[name="ai-supply-mode"]'));
    expect(radios).toHaveLength(2);
    const managed = radios.find((radio) => radio.closest('label')?.textContent?.includes('托管') === true);
    expect(managed).toBeTruthy();
    // 🔴 这两条钉的是"这一版界面点不动"已成假话：单选在、且没被禁用。
    expect(managed?.disabled).toBe(false);
    click(managed);
    expect(latest?.routing.mode).toBe('managed');
  });

  it('🔴🔴 尝试顺序 = **端点列表顺序**，不是点选先后（气泡里那句写着"靠前的先试"）', () => {
    let latest: PersistedAiSettings | undefined;
    const base = defaultAiSettings();
    const el = render({
      initial: {
        ...base,
        routing: {
          ...base.routing,
          enabled: true,
          allowRemote: true,
          endpoints: [
            { id: 'aaa', label: 'A', endpoint: 'http://127.0.0.1:11434', model: 'm' },
            { id: 'bbb', label: 'B', endpoint: 'http://127.0.0.1:11435', model: 'm' },
          ],
        },
      },
      secrets: createSessionSecretStore(),
      onChange: (next) => {
        latest = next;
      },
    });
    const chipsOf = () => el.querySelectorAll<HTMLButtonElement>('[data-testid="feature-tool-calling"] button');
    expect(chipsOf()).toHaveLength(2);

    // 先点**靠后**的那个端点 —— 若不做归一，routes 会变成 [B, A]，与列表顺序相反。
    click(chipsOf()[1]);
    expect(latest?.routing.routes['tool-calling']?.map((t) => t.endpointId)).toEqual(['bbb']);

    click(chipsOf()[0]);
    expect(latest?.routing.routes['tool-calling']?.map((t) => t.endpointId)).toEqual(['aaa', 'bbb']);
  });

  it('🔴 AI 总开关关着时不显示（那是"还没启用"，不是"缺功能"）', () => {
    // 「端点」那一节在 AI 关着时整节不渲染 ⇒ 那枚问号也不存在。
    const el = render({ initial: defaultAiSettings(), secrets: createSessionSecretStore() });
    expect(el.querySelector('[data-testid="tip-managed-ai"]')).toBeNull();
  });
});

/**
 * 供给模式开关：`own`（我自己配的端点）/ `managed`（落定托管）。
 *
 * 🔴 这一组钉的是"开关**真的存在**"以及它的**两种副作用**：
 * 1. 选托管会回传 `routing.mode = 'managed'` —— 少了这一步就是"选了不生效"，
 *    而界面**不会**有任何异常表现（`mode` 缺省等于自备档）；
 * 2. 托管档的端点来自**同步服务器**，所以没配服务器时要在**这里**就说清下一步去哪。
 *    否则用户按下 AI 只会拿到一句"AI 不可用"，而他能做的其实是去「同步」填地址。
 */
describe('AI 供给模式开关（我自己的端点 / 落定托管）', () => {
  const enabledSettings = (mode?: 'own' | 'managed') => {
    const base = defaultAiSettings();
    return {
      ...base,
      routing: { ...base.routing, enabled: true, ...(mode === undefined ? {} : { mode }) },
    };
  };

  /**
   * 🔴 2026-10-24 改的**产品默认值**：没写过 `mode` 时默认「落定托管」。
   *
   * 产品负责人的原话：「我们现在主要是卖中央托管的……怎么搞成自托管是主叙事了呀？」
   * 原来默认是「我自己配置的端点」—— 那等于把我们卖的那一档写成第二选项。
   * 安全侧不变：发不发出去仍由「允许远程端点」那道闸裁决（关着就不发）。
   */
  it('默认（没写过 mode）⇒「落定托管」选中，且它排在第一位', () => {
    const c = render({ initial: enabledSettings(), secrets: createSessionSecretStore() });

    const group = c.querySelector('[data-testid="ai-supply-mode"]');
    expect(group).not.toBeNull();
    const checked = group!.querySelector('input[type="radio"]:checked');
    expect(checked?.closest('label')?.textContent).toContain('落定托管');
    // 顺序也是产品结论：托管在前。反过来就等于把自托管当主叙事。
    const first = group!.querySelector('input[type="radio"]')?.closest('label')?.textContent ?? '';
    expect(first).toContain('落定托管');
  });

  it('🔴 选「落定托管」⇒ 回传 `routing.mode = managed`（否则选了不生效）', () => {
    const seen: (string | undefined)[] = [];
    // 从「我自己的端点」起步 —— 托管现在**已是默认值**，从默认值点它不会再触发 onChange
    // （那个"点了没反应"是正确行为，但也让这条断言什么都没测到）。
    const c = render({
      initial: enabledSettings('own'),
      secrets: createSessionSecretStore(),
      managedServerReady: true,
      onChange: (next) => seen.push(next.routing.mode),
    });

    const radios = [
      ...c.querySelectorAll('[data-testid="ai-supply-mode"] input[type="radio"]'),
    ];
    const managed = radios.find((r) =>
      r.closest('label')?.textContent?.includes('落定托管'),
    );
    expect(managed).toBeTruthy();
    act(() => {
      (managed as HTMLInputElement).click();
    });

    expect(seen.at(-1)).toBe('managed');
  });

  it('🔴 选了托管但**没有可用的同步服务器** ⇒ 当场说清下一步（不是等按下 AI 才失败）', () => {
    const c = render({
      initial: enabledSettings('managed'),
      secrets: createSessionSecretStore(),
      managedServerReady: false,
    });

    const gate = c.querySelector('[data-testid="ai-supply-managed-pending-gate"]');
    expect(gate?.querySelector('button')?.textContent).toContain('登录');
    expect(gate?.querySelectorAll('button')).toHaveLength(1);
    expect(c.querySelector('[data-testid="ai-card-gates"] .ht-settings__tip-trigger')).toBeNull();
    expect(c.querySelector('[data-testid="ai-card-gates"] details')?.textContent).toContain('本机');
  });

  it('有服务器时那条提示**不**出现（别把正常状态也说成缺东西）', () => {
    const c = render({
      initial: enabledSettings('managed'),
      secrets: createSessionSecretStore(),
      managedServerReady: true,
    });

    expect(c.querySelector('[data-testid="ai-supply-managed-pending"]')).toBeNull();
  });
});

/**
 * 「本周期已用 X / 300」—— **法务 §5.3 承诺的那个读数**。
 *
 * 🔴 这一组钉的是**三种状态不许被混成一种**：
 * `ok + entitled` / `ok + !entitled` / `unavailable`。
 * 把第二、三种渲染成「已用 0 / 300」就是在说反话 —— 前者是"没有这一期"，
 * 后者是"读不到"，而它们的修复动作与"还没开始用"完全不同。
 */
describe('托管档的用量读数（已用 X / limit）', () => {
  const enabledSettings = (mode?: 'own' | 'managed') => {
    const base = defaultAiSettings();
    return {
      ...base,
      routing: { ...base.routing, enabled: true, ...(mode === undefined ? {} : { mode }) },
    };
  };
  const usageProps = { baseUrl: 'https://heyta.waytofuture.cn', getToken: async () => 'T' };
  const stubFetch = (body: unknown, status = 200) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
  };
  /** 等组件里那次 `await fetchManagedAiUsage(...)` 落地。 */
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('🔴 有权益 ⇒ 报出「已用 X / limit」（这就是承诺的那句话）', async () => {
    stubFetch({ used: 7, limit: 300, periodAnchor: 1, entitled: true });
    const c = render({
      initial: enabledSettings('managed'),
      secrets: createSessionSecretStore(),
      managedUsage: usageProps,
    });
    await flush();

    const el = c.querySelector('[data-testid="ai-managed-usage"]');
    expect(el?.getAttribute('data-usage-state')).toBe('entitled');
    expect(el?.textContent).toContain('7');
    expect(el?.textContent).toContain('300');
  });

  it('🔴 没权益 ⇒ 说"没有权益"，**不许**渲染成「已用 0 / 300」', async () => {
    stubFetch({ used: 0, limit: 300, periodAnchor: null, entitled: false });
    const c = render({
      initial: enabledSettings('managed'),
      secrets: createSessionSecretStore(),
      managedUsage: usageProps,
    });
    await flush();

    const el = c.querySelector('[data-testid="ai-managed-usage"]');
    expect(el?.getAttribute('data-usage-state')).toBe('not-entitled');
    expect(el?.textContent).toContain('没有托管 AI 权益');
    expect(el?.textContent).not.toContain('300');
  });

  it('🔴 读不到 ⇒ 如实说"读不到"，**不许**拿 0 顶上', async () => {
    stubFetch({ error: 'nope' }, 503);
    const c = render({
      initial: enabledSettings('managed'),
      secrets: createSessionSecretStore(),
      managedUsage: usageProps,
    });
    await flush();

    const el = c.querySelector('[data-testid="ai-managed-usage"]');
    expect(el?.getAttribute('data-usage-state')).toBe('unavailable');
    expect(el?.textContent).toContain('读不到用量');
  });

  it('🔴 自备档 ⇒ **一个请求都不发**（本地优先：打开设置页不该顺手问我们的服务器）', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const c = render({
      initial: enabledSettings('own'),
      secrets: createSessionSecretStore(),
      managedUsage: usageProps,
    });
    await flush();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="ai-managed-usage"]')).toBeNull();
  });
});

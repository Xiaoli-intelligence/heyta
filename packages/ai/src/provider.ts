/**
 * AI provider 端口
 * ==================
 *
 * ADR-0005 §3.2 与 ADR-0006 §3.2 的实现：**一个端口，多种后端**。
 * "自备端点"与"heyta 托管"在**这一层是同一个实现** ——
 * 差别只在 `baseUrl`、`apiKey` 和（由此推导的）出境目的地。
 * 这是刻意的：**如果两种模式各写一个 provider，它们一定会漂移**，
 * 而漂移在这条路径上的后果是"隐私披露与实际行为不一致"。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 这个端口**只能产出建议，不能产生 op**
 *
 * ADR-0005 §3.1：**AI 是输入法，不是业务逻辑。** 它坐在 `dispatch()` **之上**，
 * 只负责把"人话"变成"候选字段"。真正写库必须由用户确认后、
 * 走 `packages/app-host` 的动作层、经 `dispatch()` 完成。
 *
 * 因此本文件的返回类型是 `AiSuggestion`，**它没有任何形状能变成 op**：
 *   - 没有 `OpType`、没有 `entityId`、没有向量时钟
 *   - `fields` 里只有**候选值**，没有"已应用"的语义
 *
 * 这不是靠约定，是靠**类型上做不到**。项目负责人不需要记得"AI 不要直接写库"，
 * 因为这里根本没有能写库的东西。对照 AGENTS.md §3.4：op-log 是唯一写入口。
 * ─────────────────────────────────────────────────────────────────────────
 *
 * ## 依赖策略：**零厂商 SDK**
 *
 * 只用 OpenAI 兼容的 `/chat/completions` HTTP 契约（这已是事实标准：
 * Ollama / LM Studio / vLLM / llama.cpp / 各家中转都实现它）。
 * 理由见 `scripts/check-layering.mjs` 的 `no-vendor-ai-sdk-in-apps`：
 * 厂商 SDK 会把 provider 选择与凭据位置硬编码，而那两样必须能由用户切换。
 * **本包零运行时依赖。**
 */

import {
  assertEnableable,
  classifyDestination,
  type AiSupplyMode,
  type EgressDestination,
} from './supply.js';
import {
  authorizeEgress,
  buildDisclosure,
  isPrivacyConsentBlocked,
  type AiFeature,
  type EgressConsent,
  type EgressDisclosure,
} from './egress.js';
import {
  buildChatRequestBody,
  buildManagedChatRequestBody,
  chatCompletionsUrl,
  chatRequestHeaders,
  isEmptyModelResponse,
  managedChatUrl,
  type ChatMessage,
} from './wire.js';
import type { ImageMediaType } from './image-limits.js';
/**
 * ⚠️ 只取类型：`routing.ts` 在运行时 import 本文件（`invokeRouted` 吃 `AiInvocation`），
 * 这里反向取值会成环。`import type` 在编译后被整行抹掉，所以这一行不产生环。
 */
import type { AiCapability } from './routing.js';

/**
 * 一个可供模型调用的工具（**中性描述**，与厂商无关）。
 *
 * 🔴 **本包不认识任何业务工具。** 调用方（`packages/app-host`）把
 * `@heyta/local-api` 的工具目录映射成这个形状递进来；`packages/ai` 只负责
 * 把它序列化成 OpenAI 兼容的 `tools` 数组。
 *
 * 为什么不让 `packages/ai` 直接 import `@heyta/local-api`：
 * 那会把**出站**（我们发数据给模型）与**入站**（别的程序拉我们的数据）
 * 两套信任模型并在一个包里 —— 正是 ADR-0011 §2 明令禁止的那件事。
 * 所以边界是**数据**（描述符），不是**依赖**。
 */
export interface AiToolDescriptor {
  /** 工具名。与工具目录里的名字**逐字相同** —— 调用方靠它对回目录。 */
  name: string;
  /** 给模型看的说明。 */
  description: string;
  /** 参数 schema（JSON Schema 子集）。原样进请求的 `parameters`。 */
  parameters: Readonly<Record<string, unknown>>;
}

/**
 * 模型返回的一次工具调用。
 *
 * ⚠️ `arguments` **保持模型给的原始字符串**，本包不 `JSON.parse`：
 * 解析失败要由调用方**显式**处理（回问而不是猜），
 * 而在本包里 try/catch 会把"模型给了坏 JSON"变成一句笼统的失败。
 * 与 `AiSuggestion.text` 同一条纪律：**本包不解析业务格式**。
 */
export interface AiToolCall {
  /** 模型给的调用 id。回灌工具结果时要用它配对。 */
  id: string;
  name: string;
  /** `arguments` 的原文（通常是 JSON 字符串）。**未解析**。 */
  arguments: string;
}

/** 一次调用的输入。 */
export interface AiInvocation {
  feature: AiFeature;
  /** 系统提示。由调用方（`packages/app-host` 之上的功能层）提供。 */
  system: string;
  /** 用户内容 —— **这里装的就是要出境的数据**。 */
  user: string;
  /** 本次实际送出的字段名，用于披露。**不能省略**，它就是披露的依据。 */
  fields: readonly string[];
  /**
   * 这次调用允许模型调用的工具。省略 = 不带 `tools` 字段（与从前逐字相同）。
   *
   * 🔴 这些工具的**名字与说明会进入请求体**，所以它们**也是出境数据**：
   * 调用方的 `fields` 里必须把 `tools` 这一项写进去（有测试钉住）。
   * 一个工具名本身就可能泄露能力范围（对照 `mcp.ts` 里"未授权即不可见"的立场）。
   */
  tools?: readonly AiToolDescriptor[];
  /** 工具选择控制；省略=不带该字段(旧行为)，默认语义 `auto`。不是出境数据。 */
  toolChoice?: import('./wire').WireToolChoice;
  /** 结构化输出约束（非工具任务）；省略=不带该字段(旧行为)。 */
  responseFormat?: import('./wire').WireResponseFormat;
  /**
   * 多轮消息。**给了它，它就是这次出境的唯一事实源** —— `system` / `user`
   * 仍然要写（类型上必填、五个既有调用点都在写），但请求体里发的是这个数组。
   *
   * 🔴 为什么两者会同时存在而不是改成 union：对话式助手要把
   * 「系统提示 + 历史 + 这一句 + 若干工具观察结果」发出去，而那**恰好**是
   * `messages`；`system` / `user` 是它的第 0 条与最后一条，
   * 由调用方**从同一个数组派生**（`packages/app-host` 的 `assistantMessages()`），
   * 所以两个字段不可能互相矛盾 —— 派生而不是手抄，这是本仓库对"两份事实源"的标准解法。
   *
   * ⚠️ 省略时请求体与从前**逐字相同**（既有四个面板 + 工具调用零影响，有测试钉住）。
   */
  messages?: readonly ChatMessage[];
  /**
   * 这次要一并发出的图片（**已经归一化过**的）。
   *
   * 语义是"挂到**最后一条 user 消息**上"，不是"另起一轮" —— 图是用户那句话的一部分。
   *
   * 🔴 给了它，`fields` 里**必须**含 `'images'`：`fields` 是给用户看的出境清单，
   * 漏了它就是对用户撒谎。这条由 `wire.ts` 的 `buildChatRequestBody()` 在组装请求体时
   * **断言**，不是靠调用方自觉 —— 两个地方各写一半的错误拦不住 code review。
   *
   * ⚠️ 预算见 `image-limits.ts`：单张 40 KB（二进制）/ 一次 2 张 / 总额 80 KB。
   * 超预算的图不会被截断，而是**在请求体存在之前**就抛错。
   */
  images?: readonly AiImagePart[];
  /**
   * 本次请求**额外**要求的能力，叠加在功能本身的要求之上。
   *
   * 为什么不是给图片单开一个 `AiFeature`：`AiFeature` 是对外契约 ——
   * 设置界面按它逐条渲染授权与路由，加一个成员就是给三端界面加一格配置。
   * 而"这次带了图"是**一次请求的属性**，不是一种新功能：同一个"捕获"，
   * 带图时要求端点声明 `vision`，不带图时不要求。
   *
   * 于是 `vision` 这个能力终于有了真实消费者（`routing.ts` 里那句"没有任何功能
   * 要求它"的警告到此为止），而功能词表一个成员都没动。
   */
  requires?: readonly AiCapability[];
}

/**
 * 一张待发出的图片。
 *
 * ⚠️ 只有 **base64**，没有 `File` / 路径 / URL：出境层不认识宿主文件系统，
 * 也不该认识（那会让 `packages/ai` 依赖平台 API）。归一化与编码在壳里做，
 * 到这里只剩"要发的字节"。
 */
export interface AiImagePart {
  readonly mediaType: ImageMediaType;
  /** Canonical base64，**不带** `data:` 前缀（前缀由线格式那一层拼）。 */
  readonly base64: string;
  /** 诊断用的展示名。🔴 **不进请求体** —— 文件名常常比图更敏感（"客户报价单.png"）。 */
  readonly name?: string;
}

/**
 * 建议。**不是 op，也不能变成 op。**
 */
export interface AiSuggestion {
  /** 功能。 */
  feature: AiFeature;
  /** 模型返回的自由文本。**由调用方负责解析** —— 本包不解析，因为它不该懂业务格式。 */
  text: string;
  /** 本次调用的出境目的地，供 UI 标注"这条建议来自云端"。 */
  destination: EgressDestination;
  /**
   * 模型要求调用的工具（若有）。
   *
   * 🔴 有它**不等于**要执行：写工具一律只能变成"待确认提案"（ADR-0035）。
   * 本包只负责把模型的原话递出来。
   */
  toolCalls?: readonly AiToolCall[];
}

/** 调用失败的原因。**分类是为了让 UI 能给出不同的处理**。 */
export type AiFailureReason =
  | 'not-configured'
  | 'egress-not-authorized'
  | 'network'
  | 'http-error'
  | 'empty-response'
  /**
   * 该功能没有配置任何可用端点（或全部被排除）。
   *
   * 与 `not-configured` 的区别：`not-configured` 是"AI 整体没开"，
   * 这个是"AI 开着，但这个功能没有路走" —— 两者的修复动作不同。
   */
  | 'no-route'
  /**
   * 🔴 **首选端点失败，而备用端点在隐私边界之外（需要新的出境授权）。**
   *
   * 这是本设计相对通用 AI 网关的**核心差异**：通用网关会直接换端点重试，
   * 但"换到一台会看到明文的机器上"不是高可用问题，是**隐私问题**。
   * 所以 heyta 在这里**停下来问用户**，而不是自己决定。
   * 见 `routing.ts` 顶部说明与 ADR-0010。
   */
  | 'fallback-needs-consent'
  /**
   * 🔴 **设备级联网同意**还没给，这一发在本机的 `fetch` 门口就被拦下了 ——
   * 一个字节都没出去。
   *
   * 与 `egress-not-authorized` 的区别不是措辞，是**修复动作**：
   * 那个去「逐功能授权」，这个去「重新选择联网同意」。而它和 `network`
   * 的区别更硬：端点没坏、地址没错、重试也没用，
   * 把它报成 `network` 会把用户支去排查一个没坏的东西
   * （并且按 `countsAsEndpointFailure` 那张表，还会给端点记一笔不该记的锅）。
   */
  | 'consent-not-granted';

export interface AiFailure {
  ok: false;
  reason: AiFailureReason;
  message: string;
  /** HTTP 错误时的状态码。 */
  status?: number;
  /**
   * 这次**实际打到的**端点 URL（多端点路由下"配置里的第一个"会说错）。
   *
   * ⚠️ 它**不是出境数据** —— 失败对象从来不离开本机。它存在的唯一理由是让
   * `diagnoseNetworkFailure()` 能区分"连不上"与"来源被回环端点拒了"，
   * 而那件事**只能**由知道具体打了哪个端点的那一层判断。
   * 见 [ADR-0045](../../../docs/adr/0045-conversational-assistant-split-authorization-from-catalog.md) §4。
   */
  endpointUrl?: string;
  /**
   * 服务端**稳定码**（`{"code":"AI_QUOTA_EXCEEDED", …}` 里那个 UPPER_SNAKE）。
   *
   * 🔴 为什么需要它：托管档把"没订阅"（`402 SUBSCRIPTION_REQUIRED`）与
   * "这一周期的额度用完了"（`409 AI_QUOTA_EXCEEDED`）**分成了两个码**，
   * 而这两件事对用户的**修复动作完全相反**（去买 / 等下一周期）。
   * 可在失败词表里它们都落进 `http-error`（配一个状态码）——
   * 界面于是只能说一句"端点返回了 402"，指不出该做什么。
   *
   * ⚠️ 它**是数据不是文案**：`packages/ai` 不替界面决定怎么措辞，
   * 只把这个码原样带出去，由壳按它取词条。取不到就是 `undefined`，**绝不编一个**。
   */
  serverCode?: string;
}

export type AiResult = { ok: true; suggestion: AiSuggestion } | AiFailure;

/**
 * provider 端口。**只有一个方法，且它返回建议。**
 *
 * ⚠️ 未来若加"流式"，要新开一个方法而不是给这个方法加参数 ——
 * 流式会让"先拿到一部分、再决定要不要继续"成为可能，
 * 而那与"先授权、再出境"的顺序冲突。见 `describeEgressOrder`。
 */
export interface AiProvider {
  readonly mode: AiSupplyMode;
  readonly destination: EgressDestination;
  /** 未配置时为空。UI 用它显示"当前接的是哪个端点"。 */
  readonly endpointLabel: string | undefined;
  invoke(invocation: AiInvocation, consents: readonly EgressConsent[]): Promise<AiResult>;
}

/** 注入依赖。**`fetchImpl` 可注入是为了测试能离线跑**（不需要真模型）。 */
export interface ProviderDeps {
  fetchImpl?: typeof fetch;
  /** 超时（ms）。默认 30 秒 —— 任务管理的交互等不了更久。 */
  timeoutMs?: number;
  /**
   * 托管档的**宿主通道**：同步服务器的基址 + 一枚可用的访问令牌。
   *
   * 🔴 为什么是端口注入、而不是让 `packages/ai` 去读配置：
   * 令牌与服务器地址都归**宿主**（同步会话那一层），这个包刻意不知道它们。
   * 宿主在这里给出一份"**此刻**可用的托管通道" —— 每次调用现取，
   * 因为令牌会轮换、服务器地址会随登录状态变。
   *
   * 拿不到（返回 `undefined`）时 `invoke` **响亮失败**（`not-configured`），
   * **绝不**回退到自备端点那条路 —— "你以为是托管、实际发给了别处"是最坏的一种分叉。
   *
   * ⚠️ 只在 `mode === 'managed'` 时被读；自备档不碰它。
   */
  managedTransport?: () => Promise<{ readonly baseUrl: string; readonly token: string } | undefined>;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/** 关闭态的 provider：任何调用都明确失败，**不静默返回空建议**。 */
function createDisabledProvider(): AiProvider {
  return {
    mode: 'off',
    destination: 'none',
    endpointLabel: undefined,
    invoke: () =>
      Promise.resolve({
        ok: false,
        reason: 'not-configured',
        message: 'AI 暂时不可用。',
      }),
  };
}

/** 配置。 */
export interface AiProviderConfig {
  mode: AiSupplyMode;
  /** `mode === 'own'` 时必填。指向 OpenAI 兼容的 base，例如 `http://localhost:11434/v1`。 */
  endpoint?: string;
  /** 凭据。⚠️ 存放位置由**壳**决定 —— 必须进系统钥匙串，不能进被同步的存储（ADR-0005 §3.2.1）。 */
  apiKey?: string;
  /** 模型名。 */
  model?: string;
}

/**
 * 组装 provider。
 *
 * 🔴 **它是 provider 端口的"单端点 / 本地 / 测试与历史"执行路径，
 * 不是生产的出境执行点。**
 *
 * 生产（`apps/web` / `apps/node-host` / `apps/mobile`）的出境执行点是
 * `routing.ts` 的 `invokeRouted()` —— 只有它带多端点候选、能力过滤、
 * 回退不跨隐私边界与熔断。本函数**不读 `AiRoutingConfig`**，只有
 * `baseUrl` + 一个 key。
 *
 * 依赖本函数的地方只有三处，都不在生产路径上：本包自己的测试、
 * `apps/web/tests/ai-failure-copy.spec.tsx`（一条文案测试，`apps/**` 属于别的模块
 * 且不许改），以及 `scripts/verify-ai-live.mjs`（活体验证脚本）。
 * 因此**不能删**；也正因如此，它是一个"两套实现"的存量问题：
 * `docs/reference/ai-architecture.md` 把本函数写成生产的执行点，那是**文档漂移**
 * （已登记在交付报告里）。**新增出境功能请接 `invokeRouted`，不要接这里。**
 *
 * 🔴 `assertEnableable` 在**工厂里**就调用，而不是等第一次 `invoke` ——
 * 这样"托管模式因保留策略未定而不许启用"会在**配置那一刻**就失败，
 * 而不是在用户已经打了字、准备提交时才弹错。
 * 对照本项目的一条既有教训：**错误发生得越晚，越像"无缘无故"**。
 */
export function createProvider(config: AiProviderConfig, deps: ProviderDeps = {}): AiProvider {
  if (config.mode === 'off') return createDisabledProvider();

  assertEnableable(config);

  const destination = classifyDestination(config);
  const doFetch = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    mode: config.mode,
    destination,
    endpointLabel: config.endpoint,

    async invoke(invocation, consents) {
      // ── 0. 🔴 发送前的**目的地复算**（ADR-0056 §3.3 的第二点）─────────────
      //
      // 为什么这里要再算一遍（工厂里已经 `assertEnableable` + `classifyDestination` 了）：
      // `config` 是被**引用**捕获的，`invoke` 读的是当下的 `config.endpoint`。
      // 任何在构造之后改写它的路径（导入 / 同步 / 手工改存储）都会让
      // "已披露、已授权的那份目的地"与实际发送目的地**分叉**。最坏的一种分叉是
      // `localhost` 被改成远端：免授权的目的地是 `none`，于是下面第 1 步的闸门
      // **根本不会索要授权**，而明文已经要去远端了。
      // 这条纪律不是新发明：`routing.ts` 的 `attemptOnce()` 早就在发送点重查了一次
      // （"Enforcement has to sit on the path that actually sends the request"）。
      //
      // ⚠️ 托管白名单在这里**不是第二个分支**，而是这一次复算的传递结果：
      // `classifyDestination` 对 `managed` 就是调 `isDomesticManagedEndpoint`，
      // 所以"端点不再是境内白名单上的那一家"必然让目的地离开 `heyta-cloud`、
      // 于是被这一条拒掉。**刻意不给它单独写一支 if**。
      // 🔴 这里原来的理由是假的，得记住它假过：它写的是"`managed` 在工厂里就被
      //   保留策略挡住，构造不出 provider，所以那支 if 写不出可达用例"。
      //   2026-10-05 闸门拆掉（ADR-0054）之后托管 provider **构造得出来**，那句话
      //   当场过期，而这条纪律当时**一条用例都没有**。现在有了：
      //   `managed-allowlist.spec.ts` 第 ⑤ 段（构造完把端点换成境外 / 换成回环，
      //   两条都必须零请求）。把"测不到"当成"不需要测"，就是判据空洞的产生方式。
      // 想再核对它有没有牙：把 `classifyDestination` 的 managed 那一支改回
      // 无条件 `heyta-cloud`，`managed-allowlist.spec.ts` 与门禁 8e 都会红。
      const currentDestination = classifyDestination(config);
      if (currentDestination !== destination) {
        return {
          ok: false,
          reason: 'http-error',
          message:
            config.mode === 'managed'
              ? `托管端点不再落在境内白名单上（出境目的地从「${destination}」变成「${currentDestination}」），这次**一个请求都不发**。`
              : `端点地址在 provider 构造之后被改动过：出境目的地从「${destination}」变成「${currentDestination}」。` +
                '已披露与已授权的是前一份，所以这次**一个请求都不发**。',
          ...(config.endpoint === undefined ? {} : { endpointUrl: config.endpoint }),
        };
      }

      // ── 1. 出境闸门。**必须在任何网络动作之前。** ──────────────────────
      const decision = authorizeEgress(
        { feature: invocation.feature, destination, fields: invocation.fields },
        consents,
      );
      if (!decision.allowed) {
        // 把披露一并带回：只说"未授权"而不说"授权后什么会被发出去"，
        // 等于逼用户盲签。
        const d = decision.disclosure;
        return {
          ok: false,
          reason: 'egress-not-authorized',
          message:
            `该功能需要你先批准内容离开本机。\n` +
            `发送内容：${d.fields.join('、') || '（无）'}\n` +
            `${d.destinationText}\n保留：${d.retentionText}`,
        };
      }

      // ── 2. 组装请求。只发 disclosed 的字段，且**没有额外字段**。 ────────
      // 注意这里没有把整个 task 对象序列化进去 —— 出境的数据面
      // 必须**恰好等于**披露出去的那几个字段，不多一个。
      // 🔴 线格式只有一个组装点：`wire.ts`。这里以前自己拼了一遍，
      // 并且用注释要求"与 `invokeRouted()` 保持同一形状" —— 用注释要求两边一致
      // 就是没有要求。工单 W7 把两份删成一份，判据见 `packages/ai/tests/wire.spec.ts`
      // （两条路打出去的字节必须逐字相同）。
      //
      // 🔴 **托管档走的是另一份契约**：打到的是我们自己的服务端代理
      // （`/api/ai/managed/chat`），请求体是 `{ feature, messages }` ——
      // **没有 `model`**（模型由服务端配置决定，ADR-0021「换模型就是改价」），
      // **也没有 `tools`**（见下）。
      let requestUrl: string;
      let requestHeaders: Record<string, string>;
      let requestBody: unknown;

      if (config.mode === 'managed') {
        // 托管档**不提供工具调用** —— 这是产品口径（¥12 那档不含对话式助手），
        // 与 `MANAGED_CAPABILITIES` 不声明 `tool_calling`、以及法务 `ai-and-transfer` §5
        // 三处说同一件事。
        //
        // ⚠️ 机制别写错：真正让带工具的请求发不出去的**不是**"服务端不转发 `tools`"
        // （`managed-proxy.routes.ts:170-178`、`:427-437` 照原样转发，那句早就不是事实），
        // 而是**路由层**把托管端点以 `capability-missing` 排除掉（`managed-routing.ts`），
        // 所以生产路径（`invokeRouted`）在发请求之前就停在 `no-route`。
        // 这一段是那条历史 / 测试路径上的同一判断，保留它是为了让两条路给出同样的失败形状 ——
        // 而不是让其中一条悄悄把 `tools` 丢掉、拿回一段"假装调用过工具"的纯文本。
        if (invocation.tools !== undefined && invocation.tools.length > 0) {
          return {
            ok: false,
            reason: 'no-route',
            message:
              '托管这一档不带工具调用，请求没有发出去 —— 不是你的配置坏了。' +
              '要用工具，请在设置里改选"使用自己的 AI 端点"。',
          };
        }

        const transport = await (deps.managedTransport?.() ?? Promise.resolve(undefined));
        if (transport === undefined) {
          return {
            ok: false,
            reason: 'not-configured',
            message:
              '托管 AI 现在走不了：这台设备还没有可用的托管通道（未登录，或这台服务器没有开通托管 AI）。',
          };
        }

        requestUrl = managedChatUrl(transport.baseUrl);
        requestHeaders = {
          'content-type': 'application/json',
          authorization: `Bearer ${transport.token}`,
        };
        requestBody = buildManagedChatRequestBody(invocation.feature, invocation);
      } else {
        requestUrl = chatCompletionsUrl(config.endpoint ?? '');
        requestHeaders = chatRequestHeaders(config.apiKey, config.endpoint);
        requestBody = buildChatRequestBody(config.model ?? 'default', invocation);
      }

      // ── 3. 网络。超时用 AbortController，**不能只靠 fetch 的默认行为**。 ─
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);

      try {
        const res = await doFetch(requestUrl, {
          method: 'POST',
          headers: requestHeaders,
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });

        if (!res.ok) {
          // 🔴 托管档的 `402 SUBSCRIPTION_REQUIRED` / `409 AI_QUOTA_EXCEEDED`
          // 都落在 `http-error` 这一档里，只靠状态码界面分不清"去买"与"等下一周期"。
          // 把服务端的稳定码一并带出去（取不到就是 undefined）。
          const serverCode = await readServerCode(res);
          return {
            ok: false,
            reason: 'http-error',
            status: res.status,
            ...(serverCode === undefined ? {} : { serverCode }),
            message: `端点返回 ${String(res.status)}。检查端点地址、模型名与凭据。`,
          };
        }

        const json: unknown = await res.json();
        const toolCalls = extractToolCalls(json);
        const text = extractContent(json);
        // 有工具调用时 `content` 可以为空（模型"只调工具、不说话"）。
        if (isEmptyModelResponse({ text, toolCalls })) {
          return {
            ok: false,
            reason: 'empty-response',
            message: '端点返回了空内容。可能是模型名不对，或该端点不支持 OpenAI 兼容格式。',
          };
        }

        return {
          ok: true,
          suggestion: {
            feature: invocation.feature,
            text: text ?? '',
            destination,
            ...(toolCalls === undefined ? {} : { toolCalls }),
          },
        };
      } catch (error) {
        if (isPrivacyConsentBlocked(error)) {
          return {
            ok: false,
            reason: 'consent-not-granted',
            message: error.message,
          };
        }
        const aborted = error instanceof Error && error.name === 'AbortError';
        return {
          ok: false,
          reason: 'network',
          message: aborted
            ? `请求超过 ${String(timeoutMs)} 毫秒未返回。端点在跑吗？`
            : `无法连接端点：${error instanceof Error ? error.message : String(error)}`,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * 从 OpenAI 兼容响应里取正文。
 *
 * ⚠️ **不信任响应形状**：端点是用户提供的，它可能是 Ollama、一个中转、
 * 或者一个返回 200 + 空 JSON 的反向代理。全部按 `unknown` 处理再逐层收窄，
 * 拿不到就返回 `undefined`，由调用方当成 `empty-response`。
 *
 * 这是本项目有测试钉住的一条：**不要用类型断言去相信外部输入**。
 * 对照 AGENTS.md §7 #14：`as SomeInterface & {...}` 会让编译器彻底静音。
 */
/**
 * 从**失败响应体**里取服务端的稳定码（`{"code":"AI_QUOTA_EXCEEDED", …}`）。
 *
 * 与 `extractContent` 同一条纪律：**不信任响应形状**（服务端可能没配、
 * 可能回 HTML、可能是别人冒充的代理）。拿不到就是 `undefined`，**绝不编一个**。
 *
 * ⚠️ 只认**非空字符串**：服务端把 `code` 写成 `null` / `{}` / `' '` 都不算数 ——
 * 一个空串进了界面会命中一张取不到词条的表，而那看起来像"未知错误"，
 * 比 `undefined`（壳知道"服务端没给码"）更难查。
 */
export function extractServerCode(json: unknown): string | undefined {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return undefined;
  const code = (json as { code?: unknown }).code;
  return typeof code === 'string' && code.trim() !== '' ? code : undefined;
}

/**
 * 从一次 HTTP 失败响应里读那个码。**永不抛**：读不出来就当没有。
 *
 * ⚠️ 它会**消费 response 的 body**。只许在"这次响应已经确定不用了"的路径上调用
 * （即 `!res.ok` 那几支）—— 在成功路径上调它会把正文吃掉。
 */
export async function readServerCode(response: Response): Promise<string | undefined> {
  try {
    return extractServerCode(await response.json());
  } catch {
    return undefined;
  }
}

export function extractContent(json: unknown): string | undefined {
  if (typeof json !== 'object' || json === null) return undefined;
  const choices = (json as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const first: unknown = choices[0];
  if (typeof first !== 'object' || first === null) return undefined;
  const message = (first as { message?: unknown }).message;
  if (typeof message !== 'object' || message === null) return undefined;
  const content = (message as { content?: unknown }).content;
  return typeof content === 'string' ? content : undefined;
}

/**
 * 从 OpenAI 兼容响应里取工具调用。
 *
 * 与 `extractContent` 同一条纪律：**不信任响应形状**。
 * 解析规则是"逐层收窄 + 坏项丢弃"：
 * - 没有 `tool_calls` → 返回 `undefined`（**不是空数组** —— 这两者含义不同：
 *   前者是"模型没要求调工具"，后者会诱导调用方以为"要求了但列表为空"）
 * - 数组里某一项缺 `name` → **丢这一项**，不因此丢掉整份响应
 * - `arguments` 不是字符串 → 按空串处理（调用方解析空串会失败并回问，不猜）
 *
 * ⚠️ `arguments` **不做 JSON.parse**：坏 JSON 要由调用方显式处理成"回问用户"，
 * 而不是在这里变成一句笼统的失败（见 `AiToolCall` 的注释）。
 */
export function extractToolCalls(json: unknown): readonly AiToolCall[] | undefined {
  if (typeof json !== 'object' || json === null) return undefined;
  const choices = (json as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const first: unknown = choices[0];
  if (typeof first !== 'object' || first === null) return undefined;
  const message = (first as { message?: unknown }).message;
  if (typeof message !== 'object' || message === null) return undefined;
  const raw = (message as { tool_calls?: unknown }).tool_calls;
  if (!Array.isArray(raw)) return undefined;

  const calls: AiToolCall[] = [];
  raw.forEach((entry, index) => {
    if (typeof entry !== 'object' || entry === null) return;
    const fn = (entry as { function?: unknown }).function;
    if (typeof fn !== 'object' || fn === null) return;
    const name = (fn as { name?: unknown }).name;
    if (typeof name !== 'string' || name === '') return;
    const args = (fn as { arguments?: unknown }).arguments;
    const id = (entry as { id?: unknown }).id;
    calls.push({
      // 模型没给 id 时**造一个稳定的**（`call_<index>`）：回灌结果要能配对。
      id: typeof id === 'string' && id !== '' ? id : `call_${String(index)}`,
      name,
      arguments: typeof args === 'string' ? args : '',
    });
  });

  return calls.length === 0 ? undefined : calls;
}

/**
 * 出境顺序的说明（给 UI 与文档共用，避免两处各写一份措辞）。
 *
 * 🔴 **"先授权、再出境、再显示结果"这个顺序不能被"边发边显示"替代。**
 * 流式输出看起来更流畅，但它意味着**在你决定要不要之前，数据已经在路上了**。
 * 所以加流式之前必须先回答"怎么在第一个字节发出前完成授权"。
 *
 * ## 那个问题已经在 2026-10-21 回答过了（流式落地时补的这一段）
 *
 * 答案不是"在每一帧之前再问一次"，而是：**heyta 的授权本来就在第一个字节之前**。
 * 对话式助手的披露是**一次性的**（`planAssistantEgress()` 在循环开始前算完，
 * 用户点头才进循环），`invokeRouted()` 的出境闸门在**网络动作之前**逐候选判。
 * `stream: true` 改的是**响应**到达的形状 —— 请求一个字节都没有因此提前发出去。
 *
 * 所以这条说明**没有变**：先展示 → 确认 → 再发 → 再显示。
 * 变的只是"再显示"那一步从"一次性出现"变成"逐字出现"。
 * 流式实现在 `routing.ts`（`RoutedDeps.onDelta`）与 `stream.ts`（SSE 解析）。
 *
 * ⚠️ **当前零调用点（连测试都没有）**：它的消费者是**文档** ——
 * `docs/reference/ai-architecture.md` 直接引用了这个常量的取值。
 * 保留它是为了让那条顺序约束有一个**代码里的锚点**，而不是只活在文档的一段话里；
 * 删掉它会让文档引用悬空。壳要展示这条说明时，应当 import 它而不是另抄一份。
 */
export const EGRESS_ORDER_NOTE =
  '顺序：先展示会发送哪些字段 → 用户确认 → 才发请求 → 再显示结果。' +
  '不允许先发再问。';

/**
 * 便捷：拿到披露而不发起调用。UI 在"开启前"用这个。
 *
 * ⚠️ **当前零生产调用点**：壳实际直接调 `buildDisclosure()`
 * （四个 AI 面板各自组装，需要中英双语词条 —— 见
 * `apps/web/src/features/ai/AiCapture.tsx` 等）。
 *
 * 保留的理由：它是"只预览、不发送"这条能力的**端口级表达**，且关闭态的
 * 披露形状由 `tests/disclosure-shape.spec.ts` 钉住（该文件正是为这个函数写的）。
 * 与 `describeRouteIntent()` 同形：**在壳愿意收掉自己那份组装逻辑之前保留**，
 * 不要让它长成第三份实现。
 */
export function previewDisclosure(
  config: AiProviderConfig,
  request: { feature: AiFeature; fields: readonly string[] },
): EgressDisclosure {
  if (config.mode === 'off') {
    // 关闭态 = 没有出境，所以披露就是"本地 / 不适用"。
    //
    // 🔴 这里以前返回 `destinationText: ''` —— 一个**空的披露文本**。
    // 它有两个毛病：界面拿到只会渲染空白；而且它和结构化结论**不可能同时成立**
    // （空字符串没法自证是哪一种目的地）。现在两条路径都走 `buildDisclosure`，
    // 同一个目的地永远得到同一份披露。
    //
    // ⚠️ 返回类型以前是**推断**出来的（两个分支形状不同），所以少一个字段
    // 编译器不会报错 —— 现在显式标注 `EgressDisclosure`，由类型兜住。
    return buildDisclosure({ feature: request.feature, destination: 'none', fields: request.fields });
  }
  assertEnableable(config);
  const destination = classifyDestination(config);
  return buildDisclosure({ feature: request.feature, destination, fields: request.fields });
}
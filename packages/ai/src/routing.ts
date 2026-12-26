/**
 * AI 配置路由
 * =============
 *
 * ADR-0010 的实现。这一层回答一个具体问题：
 *
 *   **"这次调用，到底该发给哪个端点？发不出去怎么办？"**
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴🔴 本文件与通用 AI 网关（CC Switch / LiteLLM / one-api 等）的**根本区别**
 *
 * 通用网关遇到失败就**换下一个端点重试**，这没错 —— 对它来说端点只是供应商。
 * 但对 heyta 来说，**端点还带着隐私等级**：有的是本机（明文没出设备），
 * 有的是远端（明文出了设备）。
 *
 * 所以有一条通用网关不会有的规则：
 *
 *   **回退不得跨越隐私边界。**
 *
 * 具体说：候选链是 `[本地 Ollama, 云端]`，本地挂了 —— **不许**悄悄发给云端。
 * 那不是"高可用"，那是**在用户没同意的情况下把数据送出去**。
 * 通用网关做这件事是对的，因为它没有"本机"这个概念。
 *
 * 本文件用 `fallback-needs-consent` 这个**独立的失败原因**把它钉住，
 * 并有测试断言：**这种情况下一次网络请求都不发**。
 * ─────────────────────────────────────────────────────────────────────────
 *
 * ## 三道闸，缺一不可（照抄 Joplin 的双开关 + 本项目的出境授权）
 *
 * | 顺序 | 闸 | 关掉时的含义 |
 * |---|---|---|
 * | 1 | `enabled`（总开关） | 整个 AI 关掉 |
 * | 2 | `allowRemote`（允许远程） | 只用本机端点，远端端点**不进入候选** |
 * | 3 | 出境授权 `(功能, 目的地)` | 这一个功能、这一个目的地，用户还没同意 |
 *
 * ⚠️ 第 2 道与第 3 道**不是重复**：
 *   - 第 2 道是"我根本不想用云"（粗粒度、一次设定、长期有效）
 *   - 第 3 道是"这个功能可以发，但那个功能不行"（细粒度、按功能、可撤销）
 * 合并成一道就会丢掉其中一个语义。
 *
 * ## 依赖策略
 *
 * 与 `provider.ts` 一致：**零运行时依赖、零厂商 SDK**，只用 OpenAI 兼容 HTTP。
 * 密钥**只通过 `SecretStore` 端口取**，本文件从不持有密钥字面量 ——
 * 这样"密钥必须进系统钥匙串"就成了一条**类型上做得到、做错很别扭**的事。
 */

import {
  classifyDestination,
  describeDestination,
  type AiSupplyMode,
  type EgressDestination,
} from './supply.js';
import {
  authorizeEgress,
  isPrivacyConsentBlocked,
  type AiFeature,
  type EgressConsent,
} from './egress.js';
import {
  buildChatRequestBody,
  buildManagedChatRequestBody,
  chatCompletionsUrl,
  chatRequestHeaders,
  isEmptyModelResponse,
  managedChatUrl,
  sameHost,
} from './wire.js';
import {
  extractContent,
  extractToolCalls,
  readServerCode,
  type AiFailure,
  type AiInvocation,
  type AiResult,
  type AiSuggestion,
  type AiToolCall,
} from './provider.js';
import {
  SSE_DONE,
  createCompletionAccumulator,
  splitSseFrames,
  sseData,
  type StreamDelta,
} from './stream.js';

// ─────────────────────────────────────────────────────────────────────────
// 配置
// ─────────────────────────────────────────────────────────────────────────

/**
 * 一个端点。
 *
 * 🔴 注意这里**没有 `apiKey` 字段**，只有 `keyRef`。
 * 密钥本身由 `SecretStore` 端口提供（壳实现：系统钥匙串）。
 * 这是刻意的：**配置文件会被同步/导出/贴进 issue**，而钥匙串里的不会。
 * 对照 ADR-0005 §3.2.1 与 Obsidian Copilot 的做法
 * （"Keys are stored in this device's Obsidian Keychain, not in the vault's data.json"）。
 */
export interface AiEndpointConfig {
  /** 稳定标识。健康记录、钥匙串引用、路由表都指它 —— **改了等于换了端点**。 */
  id: string;
  /** 展示名，给用户看。 */
  label: string;
  /** OpenAI 兼容 base（例如 `http://localhost:11434/v1`）。 */
  endpoint: string;
  /** 默认模型。路由目标可以覆盖它。 */
  model: string;
  /**
   * 该端点**显式声明**支持的能力。
   *
   * 🔴 **不做任何推断。** 这是从 SSOS 的经验里学来的反面教训：
   * 它有一个 `VISION_PROVIDERS` 集合，按 provider 名猜谁支持视觉 ——
   * 那种写法**随模型改名即失效**，而且失效时是静默的
   * （猜测结果看起来永远合理）。
   *
   * ⚠️ `undefined` 的含义是**"只声明了基线能力"**，不是"支持一切"：
   * 默认只当作支持 `structured_output`（OpenAI 兼容的 chat 总可以被要求输出 JSON）。
   * `vision` / `tool_calling` / `long_context` **必须显式写出来**。
   * 这样"没配"= 保守，而不是"没配"= 放开。
   */
  capabilities?: readonly AiCapability[];
  /** 钥匙串引用。本机端点（Ollama）通常不需要。 */
  keyRef?: string;
  /**
   * 单独禁用某个端点，不必把它从配置里删掉。
   *
   * 🔴 **当前生产代码没有写入者**：设置界面的"停用"开关尚未接入（属于界面层）。
   * 但它是**真实生效的能力**，不是预留字段 —— `resolveRoute` 会真的跳过它，
   * 并给出 `endpoint-disabled` 这条排除原因，`explainNoCandidate` 也已为它
   * 写了专属文案（"这是你主动停用的，不是故障"）。
   *
   * **不要删**：删掉它同时撤掉一个安全能力（"先别用这个端点，但别丢配置"）
   * 与一条已经能说给用户听的话。缺的只是**写入口**，不是语义。
   */
  disabled?: boolean;
}

/**
 * 能力词表。
 *
 * 调用方说的是**能力**，不是"哪个模型" —— 这样换模型不需要改调用点。
 * 移植自 SSOS 的三层词表（task → workload → capability），
 * 但只保留 heyta 真正需要的四项。
 *
 * ⚠️ **`vision` 当前没有任何功能要求它**：`DEFAULT_FEATURE_CAPABILITIES` 用到了
 * `structured_output` / `long_context` / `tool_calling`（后者由 `'tool-calling'` 功能要求），
 * 所以用户勾上 `vision` 仍然不会有任何实际效果（界面里"哪些功能需要它"那一栏是空的）。
 *
 * 🔴 **`vision` 是保留项，不是待删项**：`AiCapability` 是**对外契约**，设置界面正在
 * 消费全部四个成员（`apps/web/src/features/settings/AiSettings.tsx` 的
 * `CAPABILITY_ORDER` 与 `Readonly<Record<AiCapability, string>>` 都要求每个成员存在）。
 * 收敛词表必须先改界面，而那属于界面层。**在界面不再声明它们之前，不要删。**
 *
 * ✅ `tool_calling` 已于 2026-09-28 被 `'tool-calling'` 功能真正消费
 * （见 `DEFAULT_FEATURE_CAPABILITIES` 与 [ADR-0035](../../../docs/adr/0035-ai-tool-calling-reuses-local-api.md)）。
 */
export type AiCapability =
  | 'structured_output'
  | 'vision'
  | 'long_context'
  | 'tool_calling';

/**
 * 能力在界面上的呈现顺序。**唯一事实源**：web 壳与移动壳共用这一份，谁都不许再抄一遍。
 *
 * 为什么从 `apps/web` 提到这里：移动侧此前**压根没有能力这一格**，于是用户在手机上建出来的
 * 端点永远只拿基线 `structured_output` ⇒ `tool-calling`（要 `tool_calling`）与 `breakdown`
 * （要 `long_context`）在手机上结构上不可用，而界面只表现为"发送按钮一直灰着"
 * （排除原因 `capability-missing` 从不递给人）。顺序表抄两处，下次就是"只有一处补了新能力"。
 */
export const CAPABILITY_ORDER: readonly AiCapability[] = [
  'structured_output',
  'long_context',
  'vision',
  'tool_calling',
];

/**
 * 每个功能**至少**需要哪些能力。
 *
 * 与 SSOS 的 `requiredCapabilities` 同构：用 `every()` 做单表达式过滤，
 * 而不是散在各处的 if。
 */
export const DEFAULT_FEATURE_CAPABILITIES: Readonly<
  Record<AiFeature, readonly AiCapability[]>
> = {
  breakdown: ['structured_output', 'long_context'],
  prioritize: ['structured_output'],
  'duration-estimate': ['structured_output'],
  // 🔴 这一条是 `tool_calling` 能力**第一个真实消费者** ——
  // 在此之前它只是词表里的一个成员，勾上没有任何效果（见 `AiCapability` 注释）。
  'tool-calling': ['tool_calling'],
  'inbound-automation': ['structured_output'],
};

/** 端点未声明能力时的默认值 —— 只有基线，不含视觉/工具/长上下文。 */
const BASELINE_CAPABILITIES: readonly AiCapability[] = ['structured_output'];

/** 路由目标：某个端点 + 可选的模型覆盖。 */
export interface AiRouteTarget {
  endpointId: string;
  /**
   * 覆盖端点的默认模型 —— 同一个端点给不同功能配不同模型是常见需求。
   *
   * ⚠️ **当前生产代码没有写入者**：路由构建器只写 `endpointId`。
   * "读"这一半是通的 —— `resolveRoute` 已经实现 `target.model ?? endpointConfig.model`，
   * 并有测试钉住（`路由目标可以覆盖端点的默认模型`）。
   * 缺的是"写"：这属于**产品决策**（要不要让用户按功能选模型、界面怎么放），
   * 决策未定之前不补生产者。**不要删字段** —— 删掉会让一条已实现且有测试的
   * 读路径变成死代码，也是能力倒退。
   */
  model?: string;
}

/**
 * 完整配置。
 *
 * ⚠️ `routes` 里的 key 是 `AiFeature`。**没配的功能就是不提供**，
 * 而不是"回退到默认模型" —— 后者会让一个没打算启用 AI 的功能悄悄跑起来。
 */
export interface AiRoutingConfig {
  /**
   * 供给模式 —— [ADR-0056](../../../docs/adr/0056-endpoint-address-class-and-domestic-managed-allowlist.md)
   * §5 第 1 条点名要求补的那一格（原文：「`AiRoutingConfig` 没有 `mode` 字段…**下一单必须处理的事**」）。
   *
   * 🔴 **为什么它必须在这里**：候选的目的地是
   * `classifyDestination({ mode, endpoint })` 推出来的，而解析候选时过去把它
   * **写死成 `'own'`** ⇒ 自家那台托管端点（`heyta.waytofuture.cn`，在境内白名单上、
   * `jurisdiction: 'cn'`）会被推成 `user-endpoint`，于是披露那句
   * 「该端点由你提供、heyta 不参与」**是一句假话** ——
   * 而明文实际上到了我们的服务器（ADR-0006 §3 的例外正是为它写的）。
   *
   * 🔴 **它声明意图，不决定事实**：`classifyDestination` 对 `'managed'` 仍然要查端点
   * 落不落在境内白名单上。端点一旦离开白名单，目的地照样回到 `user-endpoint`，
   * **不会撒谎说"数据在我们手里"**。所以这个字段**放宽不了任何授权** ——
   * 它只让"我们知道的真话"能说出口。
   *
   * 缺省（不写）等价于 `'own'`，与引入本字段之前的行为逐字相同。
   *
   * 🔴🔴 **`'off'` 被**类型上**排除，这不是洁癖，是堵一个会静默拆掉出境闸门的洞**：
   * `classifyDestination({ mode: 'off' })` 对**任何**端点都返回 `'none'`，
   * 而路由里 `'none'` 表示"本机目的地、免授权" —— 于是 `resolveRoute` 的第 2 道闸
   * （`destination !== 'none' && !allowRemote` ⇒ 排除）**整条失效**，
   * `authorizeEgress` 也不再索要同意。**用户会以为一切照旧，而闸门已经不在了。**
   *
   * "AI 关掉"这件事由 `enabled: false` 表达（它在解析候选**之前**就返回 `not-configured`），
   * 不需要、也不允许第二个"关"的写法。`AiSupplyMode` 的 `'off'` 仍然有效 ——
   * 那是 `AiProviderConfig`（单端点/历史路径）与 `assertEnableable` 的词。
   */
  mode?: Exclude<AiSupplyMode, 'off'>;
  /** 第 1 道闸：总开关。**默认必须是 false。** */
  enabled: boolean;
  /** 第 2 道闸：允许远程。**默认必须是 false**（照抄 Joplin 的 `Allow remote AI providers`）。 */
  allowRemote: boolean;
  endpoints: readonly AiEndpointConfig[];
  /** 功能 → 有序候选链。顺序即回退顺序。 */
  routes: Partial<Record<AiFeature, readonly AiRouteTarget[]>>;
}

/** 超时与重试策略。 */
export interface AiRoutingPolicy {
  /**
   * **跨端点**的总尝试上限。
   *
   * ⚠️ 它是"尝试次数"不是"端点数"：同一个端点不会重复试两次
   * （同一个端点立刻重试几乎必然再失败，只会让用户多等一个超时）。
   */
  maxAttempts: number;
  /** 单次请求超时（ms）。 */
  timeoutMs: number;
  /** 连续失败多少次后**跳闸**（跳闸 = 冷却期内不再尝试这个端点）。 */
  circuitFailureThreshold: number;
  /** 跳闸后的冷却时长（ms）。 */
  circuitCooldownMs: number;
}

/**
 * ⚠️ 默认值**刻意偏保守**。理由：这是任务管理，不是批处理。
 * 用户盯着一个输入框等结果，超过十几秒就已经算"坏了"。
 *
 * 对照真实网关的取值（本机 CC Switch 的 `proxy_config`：`max_retries=6`、
 * `non_streaming_timeout=600s`、`circuit_failure_threshold=4~8`、冷却 60~90s）：
 * 那些数字是给**无人值守的长任务**用的，直接搬过来会让用户在输入框前站 10 分钟。
 */
export const DEFAULT_ROUTING_POLICY: AiRoutingPolicy = {
  maxAttempts: 2,
  timeoutMs: 30_000,
  circuitFailureThreshold: 3,
  circuitCooldownMs: 60_000,
};

// ─────────────────────────────────────────────────────────────────────────
// 密钥端口
// ─────────────────────────────────────────────────────────────────────────

/**
 * 密钥读取端口。
 *
 * 壳负责实现：原生端用系统钥匙串，Web 端**没有钥匙串** ——
 * 所以 Web 端只能实现成"内存中、会话级"，并在 UI 上说明"关掉页面就没了"。
 * 这是 ADR-0005 §3.2.2 的结论（Web 上的 BYOK 架构上就不牢），
 * 本文件不替它遮掩。
 */
export interface SecretStore {
  get(keyRef: string): Promise<string | undefined>;
}

/** 没有密钥的 store。给本机端点（不需要密钥）与测试用。 */
export const EMPTY_SECRET_STORE: SecretStore = {
  get: () => Promise.resolve(undefined),
};

// ─────────────────────────────────────────────────────────────────────────
// 健康与熔断
// ─────────────────────────────────────────────────────────────────────────

/** 一个端点的健康状态。**可持久化**（但它是本机偏好，不进 op-log）。 */
export interface EndpointHealth {
  endpointId: string;
  consecutiveFailures: number;
  /** 跳闸到这个时刻为止（epoch ms）。`undefined` = 未跳闸。 */
  circuitOpenUntil?: number;
  lastError?: string;
  lastSuccessAt?: number;
}

/** 全部端点健康状态。 */
export type HealthMap = Readonly<Record<string, EndpointHealth>>;

export const EMPTY_HEALTH: HealthMap = {};

/** 这个端点现在能不能用（未跳闸）。 */
export function isAvailable(health: EndpointHealth | undefined, now: number): boolean {
  if (health?.circuitOpenUntil === undefined) return true;
  return now >= health.circuitOpenUntil;
}

/**
 * 根据一次调用结果更新健康状态。
 *
 * 🔴 **只有"端点自己的问题"才计入失败。** 这条必须写清楚，
 * 否则会出现最难查的一类 bug：**把自己的错误记到端点头上，于是好好的端点被跳闸**。
 *
 * | 结果 | 是否计入 | 理由 |
 * |---|---|---|
 * | `network` / `http-error` / `empty-response` | ✅ 计入 | 端点确实没给出可用结果 |
 * | `egress-not-authorized` | ❌ **不计入** | 是**我们没获授权**，与端点无关 |
 * | `consent-not-granted` | ❌ **不计入** | 设备级同意闸在 `fetch` 门口就拦了，端点**一次都没被访问** |
 * | `not-configured` | ❌ 不计入 | 配置问题 |
 * | `fallback-needs-consent` | ❌ **不计入** | 同上，而且它是**回退被隐私拦住**，端点本身是好的 |
 *
 * 「跳闸」的判据是**连续**失败：一次成功立刻清零。
 */
export function recordOutcome(
  health: HealthMap,
  endpointId: string,
  outcome: { ok: true } | { ok: false; reason: AiFailure['reason'] },
  policy: AiRoutingPolicy,
  now: number,
): HealthMap {
  const previous = health[endpointId] ?? { endpointId, consecutiveFailures: 0 };

  if (outcome.ok) {
    return {
      ...health,
      [endpointId]: {
        endpointId,
        consecutiveFailures: 0,
        lastSuccessAt: now,
      },
    };
  }

  // 不是端点的错 → 原样保留（连 consecutiveFailures 都不动）
  if (!countsAsEndpointFailure(outcome.reason)) return health;

  const consecutiveFailures = previous.consecutiveFailures + 1;
  const shouldTrip = consecutiveFailures >= policy.circuitFailureThreshold;
  return {
    ...health,
    [endpointId]: {
      endpointId,
      consecutiveFailures,
      ...(shouldTrip ? { circuitOpenUntil: now + policy.circuitCooldownMs } : {}),
      ...(previous.lastSuccessAt === undefined ? {} : { lastSuccessAt: previous.lastSuccessAt }),
      lastError: outcome.reason,
    },
  };
}

/** 这个失败原因算不算"端点的错"。导出是为了让测试能直接钉住这张表。 */
export function countsAsEndpointFailure(reason: AiFailure['reason']): boolean {
  switch (reason) {
    case 'network':
    case 'http-error':
    case 'empty-response':
      return true;
    case 'not-configured':
    case 'egress-not-authorized':
    case 'fallback-needs-consent':
    case 'consent-not-granted':
    case 'no-route':
      return false;
  }
}

/**
 * 失败是否值得**换下一个端点**。
 *
 * 与 `countsAsEndpointFailure` 是**两个不同的问题**，不要合并：
 *   - "要不要记它一笔" → 端点的锅吗
 *   - "要不要换下一个" → 换个端点有可能成功吗
 *
 * 例：`http-error 401`（凭据错）**要换下一个**（另一个端点的凭据可能是对的），
 * 但它**也是端点的锅**（这个端点的凭据确实错了）。
 * 而 `http-error 400`（请求格式错）**不该换**：我们发的东西就是错的，
 * 换谁都会 400，只会把同一个错误重放一遍、让排查更难。
 */
export function shouldTryNextEndpoint(failure: AiFailure): boolean {
  switch (failure.reason) {
    case 'network':
    case 'empty-response':
      return true;
    case 'http-error': {
      const status = failure.status;
      if (status === undefined) return true;
      // 400 / 422：请求本身有问题，换端点也一样
      if (status === 400 || status === 422) return false;
      // 401/402/403/404/429/5xx：都可能是这个端点特有的
      //  401/403 凭据、402 余额、404 模型名、429 限流、5xx 上游故障
      return true;
    }
    // 🔴 这三个**必须**是 false：
    //  - 没授权 → 换下一个端点不是"重试"，是**换一个目的地偷发**
    //  - 回退被隐私拦住 → 正是我们要停下来问用户的那一刻
    //  - 设备级同意没给 → 换哪个端点都出不去，偷换等于绕过那道闸
    case 'egress-not-authorized':
    case 'fallback-needs-consent':
    case 'consent-not-granted':
      return false;
    case 'not-configured':
    case 'no-route':
      return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────
// 端点 URL 校验
// ─────────────────────────────────────────────────────────────────────────

export type EndpointUrlVerdict =
  | { ok: true; destination: EgressDestination }
  | { ok: false; reason: 'unparseable' | 'bad-scheme' | 'credentials-in-url' | 'plaintext-remote'; message: string };

/**
 * 校验端点 URL。
 *
 * 移植自 SSOS 的一条**最有价值的做法**：它的 `isAllowedAIBaseUrl` 要求 https、
 * 拒 userinfo/query/hash、按 IP 段拒私有地址，并且——
 * 🔴 **在"写入"和"发送"两个点都执行**。它自己的注释说得最好：
 *
 * > "Enforcement has to sit on the path that actually sends the request,
 * >  not only on the path that stores it."
 *
 * 也就是：**只在保存时校验是不够的**，因为配置可能来自导入、同步、
 * 或一个绕过保存路径的写入。请求真正发出的那一刻必须再查一次。
 * 本文件两处都调它（`resolveRoute` 与 `attemptOnce`）。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 但规则**必须反向改一条**：SSOS **拒绝 localhost**，而 heyta **必须允许它**。
 *
 * SSOS 是服务端产品，端点必然是公网服务，所以"拒私有地址"对它是对的
 * （那条规则防的是 SSRF：让服务器去访问内网）。
 * heyta 是**本地优先**的：`http://localhost:11434/v1`（Ollama）
 * 正是我们**最想支持**的那种端点 —— 明文根本没出设备。
 * 照抄 SSOS 会把最主要的使用场景拒掉。
 *
 * 所以本函数的规则是**按目的地分岔**的：
 *
 * | 端点 | 明文 HTTP | HTTPS |
 * |---|---|---|
 * | 回环（本机） | ✅ **允许** | ✅ 允许 |
 * | 远端 | ❌ **拒绝** | ✅ 允许 |
 *
 * 最后一条不是洁癖：**远端明文 HTTP 意味着用户的提示内容会以明文经过网络**，
 * 而 heyta 的同步通道是端到端加密的 —— 在 AI 这条路上退化成明文 HTTP
 * 会让整个产品的隐私承诺自相矛盾。要发到远端就必须是 https。
 */
export function validateEndpointUrl(
  raw: string,
  /**
   * ⚠️ 缺省 `{ mode: 'own' }` —— **与引入这个参数之前的行为逐字相同**，
   * 所以设置页那几处单参调用点不需要改。
   * 🔴 路由解析与发送点复算必须传**配置里的那一个 mode**（见 `AiRoutingConfig.mode`）。
   */
  options: { readonly mode?: AiSupplyMode } = {},
): EndpointUrlVerdict {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return {
      ok: false,
      reason: 'unparseable',
      message: `端点地址无法解析：${raw}`,
    };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'bad-scheme',
      message: `端点必须是 http 或 https，当前是 ${url.protocol}`,
    };
  }

  // URL 里带凭据会把密钥写进配置、日志、以及任何打印这个 URL 的地方。
  if (url.username !== '' || url.password !== '') {
    return {
      ok: false,
      reason: 'credentials-in-url',
      message: '端点地址里不要写用户名/密码，请用独立的凭据字段。',
    };
  }

  // 🔴 `mode` 由调用方给，缺省 `'own'`（= 引入这个参数之前的行为）。
  // 解析候选与发送点复算都从 `AiRoutingConfig.mode` 取，见 `AiRoutingConfig.mode` 的注释：
  // 写死 `'own'` 会把自家托管端点说成"用户自己的端点"，而那就是一句假披露。
  const destination = classifyDestination({ mode: options.mode ?? 'own', endpoint: raw });

  if (url.protocol === 'http:' && destination !== 'none') {
    return {
      ok: false,
      reason: 'plaintext-remote',
      message:
        '远端端点必须是 https。' +
        '用明文 http 发到远端，意味着你的任务内容会以明文经过网络 —— ' +
        '这与 heyta 的端到端加密承诺冲突。' +
        '（本机端点不受此限制：http://localhost:11434/v1 是允许的。）',
    };
  }

  return { ok: true, destination };
}

/** 该端点声明支持的能力。未声明 → 只有基线能力（**保守方向**）。 */
export function endpointCapabilities(endpoint: AiEndpointConfig): readonly AiCapability[] {
  return endpoint.capabilities ?? BASELINE_CAPABILITIES;
}

// ─────────────────────────────────────────────────────────────────────────
// 候选解析
// ─────────────────────────────────────────────────────────────────────────

/** 一个已解析、待尝试的候选。 */
export interface ResolvedCandidate {
  target: AiRouteTarget;
  endpointConfig: AiEndpointConfig;
  /** 由端点推导的目的地。**不是从配置里读的**（见 `supply.ts` 的 `classifyDestination`）。 */
  destination: EgressDestination;
  model: string;
}

/** 候选被排除的原因。**必须能解释给用户听**，不能只是"没试"。 */
export type CandidateExclusionReason =
  | 'endpoint-missing'
  | 'endpoint-disabled'
  | 'remote-not-allowed'
  | 'circuit-open'
  | 'capability-missing'
  | 'endpoint-url-rejected';

export interface CandidateExclusion {
  target: AiRouteTarget;
  reason: CandidateExclusionReason;
}

export interface RouteResolution {
  /** 有序候选（会被尝试的顺序）。 */
  candidates: readonly ResolvedCandidate[];
  /** 被排除的候选和原因。UI 用它解释"为什么只试了一个"。 */
  excluded: readonly CandidateExclusion[];
  /** 该功能压根没配路由。 */
  unconfigured: boolean;
}

/**
 * 解析某个功能的有序候选链。
 *
 * 它会**过滤掉**三类候选（而不是让它们在里面失败）：
 *   1. 端点不存在 / 被单独禁用
 *   2. 远端端点但 `allowRemote === false`
 *   3. 端点已跳闸（还在冷却）
 *
 * ⚠️ 第 2 类**不是**"授权失败"，是"用户不想用云" ——
 * 所以它被排除在候选之外、不产生授权询问。这个区别很重要：
 * **不想用云的人不该被反复弹"要不要授权云"。**
 */

/**
 * 路由配置的供给模式 —— **白名单，只认 `'managed'`，其余一律 `'own'`**。
 *
 * 🔴 为什么要有这个函数（而不是直接 `config.mode ?? 'own'`）：
 * 类型上 `AiRoutingConfig.mode` 已经排除了 `'off'`，但配置可能来自
 * **持久化 JSON / 导入 / 手工改文件** —— 那些路径里没有类型系统。
 * 而 `'off'` 在**路由**里是危险值：`classifyDestination({ mode: 'off' })`
 * 对**任何**端点都返回 `'none'`，而 `'none'` = 本机目的地、**免授权** ⇒
 * 第 2 道闸（`destination !== 'none'` 那一条）与出境授权**整条失效**，
 * 而用户看不出任何变化。
 *
 * 所以这里把"不是 `'managed'`"的一切都归到 `'own'`：
 * **只可能更严，不可能更松。**（`enabled: false` 才是"关掉 AI"的表达。）
 */
function routingMode(config: AiRoutingConfig): AiSupplyMode {
  return config.mode === 'managed' ? 'managed' : 'own';
}

/**
 * 把每个功能的**候选链按端点列表顺序归一**。
 *
 * ## 为什么必须有这一步（2026-11-09）
 *
 * 界面里"功能 × 端点"是一排勾选（`toggleRoute`）：点谁就 `[...current, 谁]`，
 * 也就是**按点击先后**排。而端点列表按 `config.endpoints` 的顺序渲染，
 * `resolveRoute` 又严格按 `routes[feature]` 的顺序尝试。
 * 于是"先点靠后的端点"会让**尝试顺序与用户看到的列表顺序相反** ——
 * 而设置页那枚说明气泡写的是「列表顺序就是尝试顺序（靠前的先试）」。
 *
 * 两条出路：把说明改成"按点选先后"（要求用户记住点击历史，违反 J3），
 * 或者让数据服从那句承诺。选后者：**顺序只有一处定义 —— 端点列表**。
 *
 * ## 边界
 * · **稳定排序**：秩相同（端点列表里没有这个 id，例如端点已被删但 routes 还留着）
 *   的按原相对次序排在末尾，不丢、不吞。
 * · 纯函数、不改入参：返回新对象，`routes` 里每条链也是新数组。
 * · 幂等：已经归一的配置再归一是同一个形状（判据用它做幂等断言）。
 */
export function normalizeRouteOrder(config: AiRoutingConfig): AiRoutingConfig {
  const rank = new Map(config.endpoints.map((endpoint, index) => [endpoint.id, index]));
  const routes: Partial<Record<AiFeature, readonly AiRouteTarget[]>> = {};
  for (const [feature, targets] of Object.entries(config.routes) as [
    AiFeature,
    readonly AiRouteTarget[] | undefined,
  ][]) {
    if (targets === undefined) continue;
    routes[feature] = targets
      .map((target, index) => ({ target, index, rank: rank.get(target.endpointId) }))
      .sort((a, b) => {
        // 没有秩的排最后；两个都没有秩时按原序（稳定，不依赖 sort 实现）。
        if (a.rank === undefined && b.rank === undefined) return a.index - b.index;
        if (a.rank === undefined) return 1;
        if (b.rank === undefined) return -1;
        return a.rank - b.rank || a.index - b.index;
      })
      .map((entry) => entry.target);
  }
  return { ...config, routes };
}

export function resolveRoute(
  config: AiRoutingConfig,
  feature: AiFeature,
  options: {
    health?: HealthMap;
    now: number;
    /**
     * 本次调用的**额外**能力要求，叠加在功能本身的要求之上（取并集）。
     *
     * 用它的是"这次带了图"：同一个 `capture`，带图要端点声明 `vision`，不带图不要。
     * 见 `provider.ts` 的 `AiInvocation.requires` —— 那里写了为什么不新开一个 `AiFeature`。
     *
     * ⚠️ 重复项由 `Set` 去掉：`requires: ['structured_output']` 不该让"缺一个能力"
     * 这条排除原因变成两条。
     */
    requires?: readonly AiCapability[];
  },
): RouteResolution {
  const byId = new Map(config.endpoints.map((e) => [e.id, e]));
  const health = options.health ?? EMPTY_HEALTH;
  const targets = config.routes[feature];

  if (targets === undefined || targets.length === 0) {
    return { candidates: [], excluded: [], unconfigured: true };
  }

  const required = [
    ...new Set([...requiredCapabilities(feature), ...(options.requires ?? [])]),
  ];
  const candidates: ResolvedCandidate[] = [];
  const excluded: CandidateExclusion[] = [];

  for (const target of targets) {
    const endpointConfig = byId.get(target.endpointId);
    if (endpointConfig === undefined) {
      excluded.push({ target, reason: 'endpoint-missing' });
      continue;
    }
    if (endpointConfig.disabled === true) {
      excluded.push({ target, reason: 'endpoint-disabled' });
      continue;
    }

    // ① URL 校验（第一次：解析候选时）
    // 🔴 带上 `config.mode` —— 这一处过去写死 `'own'`，于是自家托管端点被推成
    // `user-endpoint`、披露里那句"该端点由你提供"是假的（ADR-0056 §5 第 1 条）。
    const verdict = validateEndpointUrl(endpointConfig.endpoint, { mode: routingMode(config) });
    if (!verdict.ok) {
      excluded.push({ target, reason: 'endpoint-url-rejected' });
      continue;
    }
    const destination = verdict.destination;

    // ② 第 2 道闸：不允许远程时，远端端点直接不进入候选。
    if (destination !== 'none' && !config.allowRemote) {
      excluded.push({ target, reason: 'remote-not-allowed' });
      continue;
    }

    // ③ 能力过滤（单表达式，与 SSOS 的 requiredCapabilities.every 同构）
    const declared = endpointCapabilities(endpointConfig);
    if (!required.every((cap) => declared.includes(cap))) {
      excluded.push({ target, reason: 'capability-missing' });
      continue;
    }

    // ④ 熔断
    if (!isAvailable(health[endpointConfig.id], options.now)) {
      excluded.push({ target, reason: 'circuit-open' });
      continue;
    }

    candidates.push({
      target,
      endpointConfig,
      destination,
      model: target.model ?? endpointConfig.model,
    });
  }

  return { candidates, excluded, unconfigured: false };
}

/**
 * 某个功能需要哪些能力。
 *
 * 抽成函数是留一个覆盖点：将来若要按用户设置调（例如"允许用视觉模型做拆解"），
 * 只改这里，不用改路由主体。
 */
export function requiredCapabilities(feature: AiFeature): readonly AiCapability[] {
  return DEFAULT_FEATURE_CAPABILITIES[feature];
}

// ─────────────────────────────────────────────────────────────────────────
// 路由调用
// ─────────────────────────────────────────────────────────────────────────

export interface RoutedDeps {
  secretStore?: SecretStore;
  fetchImpl?: typeof fetch;
  /**
   * 托管档的**宿主通道**（基址 + 一枚可用令牌）。形状与 `ProviderDeps.managedTransport` 一致。
   *
   * 🔴 只在 `config.mode === 'managed'` 时被读；拿不到就**响亮失败**（`not-configured`），
   * **绝不回退**到"照 OpenAI 契约打 `candidate.endpoint`" ——
   * 那条路会把请求发到一个不是我们代理的地方，而披露还写着 `heyta-cloud`。
   */
  managedTransport?: () => Promise<{ readonly baseUrl: string; readonly token: string } | undefined>;
  /** 时钟。**注入是为了测试能确定性地验证跳闸与冷却**（AGENTS.md §7 #25）。 */
  now?: () => number;
  /**
   * 要求**流式**：给了它，请求带 `stream: true`，响应按 SSE 逐帧解析，
   * 每到一个片段就回调一次，最终仍然返回一份与非流式**同形**的 `AiResult`。
   *
   * 🔴 它**不是**第二个发送点，也不改回退策略（ADR-0010 那条"流式与非流式的回退
   * 策略不许不对称"）：仍然走下面同一个候选循环、同一道出境闸门、同一个
   * `shouldTryNextEndpoint()`。唯一的增量是一条**物理**规则 ——
   * **已经吐出去字节之后禁止换端点**（见 `invokeRouted` 里 `partial` 那一段）：
   * 那会把前半句重复一遍，而用户看到的是"模型结巴了"。
   *
   * ⚠️ 没给回调 ⇒ 走原来的非流式路径，请求体逐字不变。宿主不支持流式
   * （例如 React Native 的 `fetch` 没有可读 body）时**不要**传它。
   */
  onDelta?: (delta: StreamDelta) => void;
  /**
   * 起始健康状态。
   *
   * ⚠️ 它也可以走 `invokeRouted` 的返回值链（上一次的 `health` 传回来），
   * 这里是给"从磁盘恢复的历史健康状态"用的 —— 冷却要跨会话才有意义，
   * 否则重启一次就把熔断忘了，等于没有熔断。
   */
  healthSeed?: HealthMap;
}

/** 一次路由调用的可观察账本 —— UI 与测试都读它。 */
export interface RouteAttempt {
  endpointId: string;
  destination: EgressDestination;
  model: string;
  ok: boolean;
  reason?: AiFailure['reason'];
  status?: number;
}

export interface RoutedOutcome {
  result: AiResult;
  /** 按发生顺序记录的尝试。 */
  attempts: readonly RouteAttempt[];
  /** 更新后的健康状态。**调用方负责持久化**（它是本机偏好，不进 op-log）。 */
  health: HealthMap;
  /** 候选解析结果（含被排除项），供 UI 解释。 */
  resolution: RouteResolution;
}

/**
 * 路由调用：**唯一对外入口**。
 *
 * 流程：
 *   1. 总开关 → 关了就明确失败
 *   2. 解析候选（含两道静默过滤：不允许远程、已跳闸）
 *   3. 逐候选：**先过出境闸门**，再发请求
 *   4. 失败了看 `shouldTryNextEndpoint` 决定要不要继续
 *
 * 🔴 第 3 步的顺序是硬性的：**授权检查必须在网络动作之前**。
 * 每个候选**各自**过一次闸门，因为每个候选的目的地可能不同 ——
 * 这正是"回退不得跨越隐私边界"的实现方式。
 */
export async function invokeRouted(
  config: AiRoutingConfig,
  invocation: AiInvocation,
  consents: readonly EgressConsent[],
  policy: AiRoutingPolicy = DEFAULT_ROUTING_POLICY,
  deps: RoutedDeps = {},
): Promise<RoutedOutcome> {
  const now = deps.now ?? Date.now;
  const secretStore = deps.secretStore ?? EMPTY_SECRET_STORE;
  const doFetch = deps.fetchImpl ?? globalThis.fetch;

  /**
   * 🔴 **只有读得了流的宿主才要流**（要了却读不了 = 请求了一半、拿不回来）。
   *
   * 判据是 `TextDecoder`：它缺席的运行时（Hermes）连解码 SSE 都做不到。
   * 这一层不负责猜宿主能力，只负责"没有能力就退回非流式" ——
   * 退化方向必须是**能出结果**，而不是"接上流然后卡住"。
   */
  const onDelta = typeof TextDecoder === 'function' ? deps.onDelta : undefined;

  let health = deps.healthSeed ?? EMPTY_HEALTH;

  const resolution = resolveRoute(config, invocation.feature, {
    health,
    now: now(),
    ...(invocation.requires === undefined ? {} : { requires: invocation.requires }),
  });

  // ── 第 1 道闸 ────────────────────────────────────────────────────────
  if (!config.enabled) {
    return {
      result: {
        ok: false,
        reason: 'not-configured',
        message: 'AI 暂时不可用。',
      },
      attempts: [],
      health,
      resolution,
    };
  }

  if (resolution.unconfigured) {
    return {
      result: {
        ok: false,
        reason: 'no-route',
        message: `此功能暂时不可用。`,
      },
      attempts: [],
      health,
      resolution,
    };
  }

  if (resolution.candidates.length === 0) {
    return {
      result: {
        ok: false,
        reason: 'no-route',
        message: explainNoCandidate(resolution),
      },
      attempts: [],
      health,
      resolution,
    };
  }

  const attempts: RouteAttempt[] = [];
  let lastFailure: AiFailure | undefined;
  /** 见过"被隐私拦住的回退"就记下来 —— 它要和普通失败区分开报给用户。 */
  let blockedByConsent: { destination: EgressDestination; disclosureText: string } | undefined;

  const limit = Math.min(policy.maxAttempts, resolution.candidates.length);

  for (let index = 0; index < limit; index += 1) {
    const candidate = resolution.candidates[index];
    if (candidate === undefined) break;

    // ── 第 3 道闸：出境授权。**必须在网络之前。** ────────────────────
    const decision = authorizeEgress(
      { feature: invocation.feature, destination: candidate.destination, fields: invocation.fields },
      consents,
    );
    if (!decision.allowed) {
      const isFirst = index === 0;
      if (isFirst) {
        // 首选就没授权 → 就是"需要授权"，照常报
        const d = decision.disclosure;
        return {
          result: {
            ok: false,
            reason: 'egress-not-authorized',
            message:
              `该功能需要你先批准内容离开本机。\n发送内容：${d.fields.join('、') || '（无）'}\n` +
              `${d.destinationText}\n保留：${d.retentionText}`,
          },
          attempts,
          health,
          resolution,
        };
      }

      // 🔴🔴 这是本文件存在的理由：**首选失败后，回退目标在隐私边界之外。**
      // 不许发，也不许"静默跳过当作没这回事" —— 要明确告诉用户
      // "本地的都挂了，接下来那个要出设备，你得先同意"。
      blockedByConsent = {
        destination: candidate.destination,
        disclosureText: decision.disclosure.destinationText,
      };
      break;
    }

    // ── 网络 ─────────────────────────────────────────────────────────
    const apiKey = candidate.endpointConfig.keyRef === undefined
      ? undefined
      : await secretStore.get(candidate.endpointConfig.keyRef);

    const attempt = await attemptOnce(
      candidate,
      apiKey,
      invocation,
      doFetch,
      policy.timeoutMs,
      routingMode(config),
      deps.managedTransport,
      onDelta,
    );

    if (!attempt.ok) {
      // 🔴 `partial` 是**包内**标记（"已经有片段出去了"），不是给界面的字段：
      // 解构掉，别让它顺着 `AiResult` 漏到 UI —— 那会让"失败原因"多出一个
      // 界面不认识、词条表也没有的键。
      const { partial, ...failure } = attempt;
      attempts.push({
        endpointId: candidate.endpointConfig.id,
        destination: candidate.destination,
        model: candidate.model,
        ok: false,
        reason: failure.reason,
        ...(failure.status === undefined ? {} : { status: failure.status }),
      });
      health = recordOutcome(health, candidate.endpointConfig.id, { ok: false, reason: failure.reason }, policy, now());
      lastFailure = failure;

      // 🔴 **已经吐出去字节之后禁止换端点。**
      //
      // 这是流式唯一的回退差异，而且它不是"策略不同"，是**物理**不同：
      // 前半句已经画在屏幕上了，换一个模型接着写会把上下文接错、把前半句
      // 重复一遍。ADR-0010 那条"流式与非流式的回退策略不许不对称"针对的是
      // "同一件事两套语义"；这里仍然只有一条语义：
      // **只在"一个字节都没发出去"时回退** —— 非流式路径上它退化成原来的行为
      // （非流式的字节是拿到完整回包之后才有的，所以永远满足这个条件）。
      //
      // ⚠️ 代价说清：流式中途断掉时这一次调用就是失败，用户得重发。界面上
      // 此时**屏幕上已经有半句回答**，所以 `partial` 让调用方知道
      // "别把这次当成完全没发生"。
      if (partial === true) break;
      if (!shouldTryNextEndpoint(failure)) break;
      continue;
    }

    attempts.push({
      endpointId: candidate.endpointConfig.id,
      destination: candidate.destination,
      model: candidate.model,
      ok: true,
    });
    health = recordOutcome(health, candidate.endpointConfig.id, { ok: true }, policy, now());

    return {
      result: {
        ok: true,
        suggestion: {
          feature: invocation.feature,
          text: attempt.text,
          destination: candidate.destination,
          ...(attempt.toolCalls === undefined ? {} : { toolCalls: attempt.toolCalls }),
        },
      },
      attempts,
      health,
      resolution,
    };
  }

  // ── 收尾：优先报"被隐私拦住"，因为它需要用户做一个决定 ──────────────
  if (blockedByConsent !== undefined) {
    const tried = attempts.filter((a) => !a.ok).map((a) => a.endpointId).join('、');
    return {
      result: {
        ok: false,
        reason: 'fallback-needs-consent',
        message:
          `首选端点（${tried === '' ? '无' : tried}）没有给出结果。\n` +
          `下一个备用端点在**你的设备之外** —— ${blockedByConsent.disclosureText}\n` +
          `heyta 不会替你决定，所以停在这里。要让它作为备用，请在设置里授权这个功能。`,
      },
      attempts,
      health,
      resolution,
    };
  }

  return {
    result: lastFailure ?? {
      ok: false,
      reason: 'no-route',
      message: '没有可用的端点。',
    },
    attempts,
    health,
    resolution,
  };
}

/** 单次尝试。抽出来是为了让上面的循环保持可读。 */
async function attemptOnce(
  candidate: ResolvedCandidate,
  apiKey: string | undefined,
  // ⚠️ `feature` 与 `messages` 是**托管档要的**：服务端契约是 `{feature, messages}`，
  // 而不是 OpenAI 的 `{model, messages}`。自备档用不到它们，但传进来是同一份 `AiInvocation`。
  invocation: Pick<AiInvocation, 'feature' | 'system' | 'user' | 'tools' | 'messages'>,
  doFetch: typeof fetch,
  timeoutMs: number,
  /**
   * 供给模式。**必须与 `resolveRoute` 用的是同一个值** ——
   * 发送点的目的地复算若与解析时候分叉，就会出现
   * "披露按 A 说、发送点按 B 判"，而 ADR-0056 §3.3 那条纪律针对的正是这个分叉。
   */
  mode: AiSupplyMode,
  /** 托管档的宿主通道。只在 `mode === 'managed'` 时被读；见 `RoutedDeps.managedTransport`。 */
  managedTransport?: () => Promise<{ readonly baseUrl: string; readonly token: string } | undefined>,
  /**
   * 流式回调。给了它 ⇒ 请求带 `stream: true`，响应按 SSE 解析并逐片段回调。
   *
   * ⚠️ 失败时多带一个 `partial` 标记：`true` = **已经有片段回调出去过了**，
   * 所以调用方（`invokeRouted`）不许再换端点重试 —— 那会把前半句重画一遍。
   */
  onDelta?: (delta: StreamDelta) => void,
): Promise<
  | { ok: true; text: string; toolCalls?: readonly AiToolCall[] }
  | (AiFailure & { readonly partial?: true })
> {
  // 🔴🔴 第二次 URL 校验 —— **在真正要发的那一刻**。
  //
  // 移植自 SSOS 最有价值的一条工程实践（原文见 `validateEndpointUrl` 注释）：
  // "Enforcement has to sit on the path that actually sends the request,
  //  not only on the path that stores it."
  //
  // 为什么这里要再查一遍（`resolveRoute` 已经查过了）：
  // 配置可能来自**导入 / 同步 / 迁移 / 手工改文件**，任何一条路径都可能
  // 绕过保存时的校验。而这里是**唯一的实际发送点** ——
  // 把控制放在这里，就等于"无论配置从哪来，出去的东西都得先过这一关"。
  //
  // ⚠️ 这不是重复代码，是**纵深防御**。删掉它，校验就退化成"只防君子"。
  // 🔴 与解析候选那一次**用同一个 mode**（含缺省）：两次的目的地判定一旦分叉，
  // 就成了"披露按 A 说、发送点按 B 判"。
  const verdict = validateEndpointUrl(candidate.endpointConfig.endpoint, { mode });
  if (!verdict.ok) {
    return {
      ok: false,
      reason: 'http-error',
      message: `端点「${candidate.endpointConfig.label}」被拒绝：${verdict.message}`,
    };
  }

  // ── 托管档：另一份契约 + 一条主机一致性守卫 ─────────────────────────────
  //
  // 🔴 **为什么要有"主机必须相等"那一条**：披露说 `heyta-cloud` 是**按
  // `candidate.endpointConfig.endpoint` 推出来的**，而请求实际会打到
  // `transport.baseUrl`。两者若不等于同一台主机，就成了
  // **"披露按 A 说、字节发到 B"** —— 那比"没有披露"更坏，因为用户以为自己知道。
  // 宿主给错基址（配置串了、登录到了另一台实例）时，这里**一个请求都不发**。
  let requestUrl: string;
  let requestHeaders: Record<string, string>;
  let requestBody: unknown;

  if (mode === 'managed') {
    const transport = await (managedTransport?.() ?? Promise.resolve(undefined));
    if (transport === undefined) {
      return {
        ok: false,
        reason: 'not-configured',
        message:
          '托管 AI 现在走不了：这台设备还没有可用的托管通道（未登录，或这台服务器没有开通托管 AI）。',
      };
    }
    // 🔴 守卫：宿主给的基址必须与**已被披露、已过白名单的那个端点**同一台主机。
    if (!sameHost(candidate.endpointConfig.endpoint, transport.baseUrl)) {
      return {
        ok: false,
        reason: 'http-error',
        message:
          '托管通道的地址与这次披露的端点不是同一台主机，因此**一个请求都不发**：' +
          `披露的是「${candidate.endpointConfig.endpoint}」，通道给的是「${transport.baseUrl}」。`,
      };
    }
    requestUrl = managedChatUrl(transport.baseUrl);
    requestHeaders = {
      'content-type': 'application/json',
      authorization: `Bearer ${transport.token}`,
    };
    requestBody = buildManagedChatRequestBody(
      invocation.feature,
      invocation,
      onDelta === undefined ? undefined : { stream: true },
    );
  } else {
    requestUrl = chatCompletionsUrl(candidate.endpointConfig.endpoint);
    requestHeaders = chatRequestHeaders(apiKey, candidate.endpointConfig.endpoint);
    // 🔴 数据面**恰好**是披露出去的那几项，没有别的字段；线格式与
    // `createProvider()` 共用同一个组装点（`wire.ts`，工单 W7）——
    // 以前两边各拼一遍、互相用注释要求一致，那是没有要求。
    // ⚠️ `stream` 是**传输开关**，不是出境数据（理由见 `wire.ts` 的 `ChatRequestOptions`）。
    requestBody = buildChatRequestBody(
      candidate.model,
      invocation,
      onDelta === undefined ? undefined : { stream: true },
    );
  }

  const controller = new AbortController();
  /**
   * 超时计时器。**流式与非流式的语义不同，而且这个不同是对的**：
   *   · 非流式：`timeoutMs` 是**整次请求**的预算（回包是一次性来的）；
   *   · 流式：每收到一片就**重置**，于是它量的是**沉默多久算死**。
   *     整次预算会误杀"说得很慢但一直在说"的长回答 —— 那正是
   *     SSOS 用 180s **不活动**预算而不是整轮预算换来的那条结论
   *     （`apps/client/src/lib/agent-stream.ts` 的 `DEFAULT_AGENT_STREAM_TIMEOUT_MS` 注释）。
   */
  let timer: ReturnType<typeof setTimeout> | undefined;
  const armTimeout = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
  };
  armTimeout();

  /** 已经**交给调用方**的片段数。它决定"失败后还能不能换端点"（见 `invokeRouted`）。 */
  let emitted = 0;
  const emit = (delta: StreamDelta): void => {
    if (onDelta === undefined) return;
    emitted += 1;
    onDelta(delta);
  };

  try {
    const res = await doFetch(requestUrl, {
      method: 'POST',
      headers: requestHeaders,
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    if (!res.ok) {
      // 🔴 与 `createProvider` 同一处置：托管档的 `402` / `409` 也落在 `http-error`，
      // 而"没订阅"与"额度用尽"的修复动作相反 —— 把服务端稳定码一并带出去。
      const serverCode = await readServerCode(res);
      return {
        ok: false,
        reason: 'http-error',
        status: res.status,
        ...(serverCode === undefined ? {} : { serverCode }),
        message: `端点「${candidate.endpointConfig.label}」返回 ${String(res.status)}。`,
      };
    }

    // ── 要了流式、端点也真回了 SSE ⇒ 逐帧读 ─────────────────────────────
    //
    // ⚠️ 判据里带 content-type 而不是"要过就一定是流"：有些兼容层会**忽略**
    // `stream: true` 直接回一整份 JSON。那种情况下按 SSE 解析会得到零帧、
    // 判成空响应 —— 用户看到的是"端点返回了空内容"，而真正发生的是
    // "这个端点不支持流式"。所以这里退回下面的 JSON 路径，只是这一次没有
    // 逐字出现（不影响结果）。
    if (onDelta !== undefined && isEventStream(res)) {
      const streamed = await readEventStream(res, emit, armTimeout, candidate.endpointConfig.label, timeoutMs);
      if (!streamed.ok) {
        return { ...streamed.failure, ...(emitted > 0 ? { partial: true as const } : {}) };
      }
      // 组装完之后与非流式**同一份形状**，所以空响应判据仍然只有一份实现。
      if (isEmptyModelResponse({ text: streamed.text, toolCalls: streamed.toolCalls })) {
        return {
          ok: false,
          reason: 'empty-response',
          message: `端点「${candidate.endpointConfig.label}」返回了空内容。`,
        };
      }
      return {
        ok: true,
        text: streamed.text,
        ...(streamed.toolCalls === undefined ? {} : { toolCalls: streamed.toolCalls }),
      };
    }

    const json: unknown = await res.json();
    const toolCalls = extractToolCalls(json);
    const text = extractContent(json);
    // 🔴 有工具调用时，`content` 允许为空 —— 模型可以"只调工具、不说话"。
    // 反过来（既没文本也没工具调用）才是真的空响应。
    if (isEmptyModelResponse({ text, toolCalls })) {
      return {
        ok: false,
        reason: 'empty-response',
        message: `端点「${candidate.endpointConfig.label}」返回了空内容。`,
      };
    }
    return {
      ok: true,
      text: text ?? '',
      ...(toolCalls === undefined ? {} : { toolCalls }),
    };
  } catch (error) {
    // 🔴 设备级同意闸的拒绝**不是**网络故障：一个字节都没出去，端点没被访问过。
    // 归成 `network` 会让界面说"检查网络"，还会给端点记一笔熔断锅
    // （见 `countsAsEndpointFailure` 那张表 —— 它本来就写着这类不算端点的错）。
    if (isPrivacyConsentBlocked(error)) {
      return {
        ok: false,
        reason: 'consent-not-granted',
        endpointUrl: candidate.endpointConfig.endpoint,
        message: error.message,
      };
    }
    const aborted = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      reason: 'network',
      // 🔴 带上**这次真正打到的**那个端点：`diagnoseNetworkFailure()` 要靠它判
      // "回环端点 + 非回环宿主来源"这一档。多端点路由下用"配置里的第一个"会说错。
      endpointUrl: candidate.endpointConfig.endpoint,
      message: aborted
        ? `端点「${candidate.endpointConfig.label}」超过 ${String(timeoutMs)} 毫秒未返回。`
        : `无法连接端点「${candidate.endpointConfig.label}」：${
            error instanceof Error ? error.message : String(error)
          }`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 这个响应能不能按 SSE 读。
 *
 * 🔴 判的是**三件事**，一件都不能省：
 *   1. `content-type` 里真有 `text/event-stream` —— 有些兼容层忽略 `stream: true`
 *      直接回整份 JSON，那种响应按 SSE 读会得到零帧（症状是"端点返回了空内容"）；
 *   2. 宿主有 `TextDecoder`（Hermes 上就没有，见 `sync-core/web-crypto.ts` 文件头）；
 *   3. 响应真有可读 body（React Native 的 `fetch` 这一项常常是 `null`）。
 *
 * ⚠️ 任何一条不满足都**不是错误**：退回非流式读取即可。用户得到的是一份
 * 完整回答，只是没有逐字出现 —— 这比"报错说这个端点不支持流式"诚实得多，
 * 因为产品层面发生的事就是"这次没有逐字"。
 */
interface StreamCapableResponse {
  readonly body: ReadableStream<Uint8Array> | null;
  readonly headers: { get(name: string): string | null };
}

function isEventStream(res: StreamCapableResponse): boolean {
  if (typeof TextDecoder !== 'function') return false;
  if (res.body === null || res.body === undefined) return false;
  const headers = res.headers;
  if (typeof headers?.get !== 'function') return false;
  return (headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream');
}

/** 一次流式读取的结果：成功时与 `extractContent` + `extractToolCalls` 同形。 */
type StreamReadResult =
  | {
      readonly ok: true;
      readonly text: string;
      readonly toolCalls: readonly AiToolCall[] | undefined;
    }
  | { readonly ok: false; readonly failure: AiFailure };

/**
 * 逐帧读完一段 SSE，边读边把片段交出去。
 *
 * 🔴 三件必须做对的事（每一件都有对应的失败症状）：
 *   · **保留半帧**（`splitSseFrames`）：一帧跨两个网络分片是常态，
 *     直接 `JSON.parse` 会把正常流打断；
 *   · **坏帧跳过而不是整段失败**：一帧解析不出来只该丢这一帧，
 *     否则一个 keep-alive 的空帧就能把整轮回答打死；
 *   · **`[DONE]` 是结束哨兵**：它不是 JSON，但它出现之后上游不会再发东西。
 *
 * ⚠️ 中途断开**不是**"空响应"：那会把"网断了"说成"模型没说话"，
 * 而两者的下一步动作完全相反（重试 vs 换个问法）。所以归 `network`，
 * 并把"已经有片段出去了"这件事留给调用方（`partial`）。
 */
async function readEventStream(
  res: StreamCapableResponse,
  emit: (delta: StreamDelta) => void,
  rearm: () => void,
  label: string,
  timeoutMs: number,
): Promise<StreamReadResult> {
  const body = res.body;
  if (body === null) {
    return {
      ok: false,
      failure: {
        ok: false,
        reason: 'empty-response',
        message: `端点「${label}」开了流式却没有响应体。`,
      },
    };
  }

  const accumulator = createCompletionAccumulator();
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  const drain = (frames: readonly string[]): void => {
    for (const frame of frames) {
      const data = sseData(frame);
      if (data === undefined) continue;
      if (data === SSE_DONE) {
        finished = true;
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        continue;
      }
      for (const delta of accumulator.accept(payload)) emit(delta);
    }
  };

  try {
    while (!finished) {
      const chunk = await reader.read();
      if (chunk.done) break;
      // 每收到一片就重置超时 ⇒ 这个预算量的是**沉默**，不是整轮时长。
      rearm();
      buffer += decoder.decode(chunk.value, { stream: true });
      const split = splitSseFrames(buffer);
      buffer = split.rest;
      drain(split.frames);
    }
    if (!finished && buffer !== '') {
      // 有些端点不发收尾的空行；把尾巴当成最后一帧，别丢掉最后几个字。
      buffer += decoder.decode();
      drain(splitSseFrames(`${buffer}\n\n`).frames);
    }
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      failure: {
        ok: false,
        reason: 'network',
        message: aborted
          ? `端点「${label}」的流中断了：超过 ${String(timeoutMs)} 毫秒没有再收到任何内容。`
          : `端点「${label}」的流中断了：${error instanceof Error ? error.message : String(error)}`,
      },
    };
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  const toolCalls = accumulator.toolCalls;
  return {
    ok: true,
    text: accumulator.text,
    toolCalls: toolCalls.length === 0 ? undefined : toolCalls,
  };
}

/** 把"一个候选都没有"翻译成用户能看懂的一句话。 */
function explainNoCandidate(resolution: RouteResolution): string {
  const reasons = resolution.excluded.map((e) => e.reason);
  if (reasons.includes('remote-not-allowed') && reasons.length === 1) {
    return (
      '该功能的端点全部在你的设备之外，而你没有允许远程端点。\n' +
      '这不是故障：heyta 默认只用本机端点。要使用云端，请在设置里打开"允许远程端点"。'
    );
  }
  if (reasons.includes('circuit-open')) {
    return '端点连续失败已暂时停用（熔断冷却中）。稍后会自动恢复。';
  }
  if (reasons.includes('endpoint-url-rejected')) {
    return (
      '端点地址没通过校验。常见原因：远端端点用了明文 http（必须是 https）、' +
      '地址里带了用户名密码、或地址写错了。'
    );
  }
  if (reasons.includes('capability-missing')) {
    return (
      '没有端点声明支持该功能需要的能力。' +
      '能力和模型不同，它必须由端点在设置里**显式声明** —— ' +
      'heyta 不按模型名去猜（猜错的代价是静默失败）。'
    );
  }
  if (reasons.includes('endpoint-missing')) {
    return '路由指向了一个不存在的端点 —— 配置可能已损坏。';
  }
  // ⚠️ 放在最后一条**具体**分支（兜底句之前）：这样所有输入里，
  // 只有"排除原因里真的出现了 endpoint-disabled"才会走到这里 ——
  // 其它组合的既有文案一个字都不变。
  if (reasons.includes('endpoint-disabled')) {
    return (
      '这个功能的端点被停用了 —— 这是你（或当前配置）主动做的选择，不是故障，' +
      '也没有东西坏掉。要重新使用，请在设置里把该端点重新打开；' +
      'heyta 不会自动把它改回来。'
    );
  }
  return '没有可用的端点。检查设置里的端点与路由。';
}

/**
 * 给 UI 用：这个功能现在"会走到哪里"。
 *
 * ⚠️ 它只做**静态**推导（不含健康状态），所以是"配置意图"而不是"实际会怎样"。
 * 名称上区分开，免得 UI 拿它当实时状态显示。
 *
 * 🔴 **当前零生产调用点。** 壳真正走的是
 * `apps/web/src/features/ai/route-explanation.ts` 的 `resolveFeatureRoute()` ——
 * 它需要中英双语词条，还要把 `resolution.excluded` 翻成人话，所以自己在
 * `resolveRoute()` 之上包了一层。也就是说本函数与它**是同一件事的两套实现**，
 * 而 `docs/reference/ai-architecture.md` 仍把本函数描述成界面入口（文档漂移，
 * 已登记在交付报告里）。
 *
 * 保留的理由：`resolveRoute()` → "这个功能会走到哪"的静态推导是端口自身的能力，
 * 且本函数只有一条 3 行的实现、行为已由测试钉住（`describeRouteIntent —— 静态意图`）。
 * 若将来壳要收掉 `route-explanation.ts` 的重复部分，这里是现成的入口。
 * **要接线时请让它取代那份重复实现，而不是并成第三份。**
 */
export function describeRouteIntent(
  config: AiRoutingConfig,
  feature: AiFeature,
): { destination: EgressDestination; labels: readonly string[] } {
  const resolution = resolveRoute(config, feature, { now: 0 });
  const labels = resolution.candidates.map((c) => `${c.endpointConfig.label}（${c.model}）`);
  const first = resolution.candidates[0];
  return {
    destination: first?.destination ?? 'none',
    labels,
  };
}

/** 目的地的人类可读说明 —— 转发 `supply.ts` 的实现，避免两处措辞漂移。 */
export { describeDestination };

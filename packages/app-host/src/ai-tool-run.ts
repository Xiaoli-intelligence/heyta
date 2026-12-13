/**
 * AI 工具执行（单步）
 * ====================
 *
 * 把 `ai-tool-selection.ts` 选出来的工具**执行一步**。它是"AI 调工具"这条链的
 * 最后一环，也是最需要写清边界的一环。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴🔴 全案最重要的一条：**工具解析本身永远不会直接执行写入**
 *
 * 本文件里真正的 `host.submit` 只出现在最终提交函数里。
 * `runSelectedTool()` 对写工具的唯一动作是
 * 用 `toWriteIntent()` 造一个**提案**（`LocalApiWriteIntent`）然后返回 ——
 * 它和 op 之间还隔着执行档的风险判断，或用户看见、改过、点确认这一步。
 *
 * 这是 ADR-0005 §3.1 在工具层的落地：**AI 先产出封闭写意图，写入必须过
 * app-host 的最终提交闸门。** 高风险意图还必须保留用户确认。
 *
 * ⚠️ `ai-tool-run.spec.ts` 有一条测试**数 `submit` 被调了几次**：
 * 跑完所有只读与提案路径后必须是 **0**。不是看返回值，是数调用 ——
 * 一个"报告说没写、其实写了"的实现，只看返回值抓不到。
 * ─────────────────────────────────────────────────────────────────────────
 *
 * ## 🔴 两个闸，与 MCP 侧**逐条对齐**
 *
 * 工具权限只有一份（`localApi.grants`），但**两个调用方各自都要关两次**：
 *
 * | | 候选过滤（"看不看得见"） | 执行前复查（"调不调得动"） |
 * |---|---|---|
 * | MCP / 本机 API | `listMcpTools()` | `authorizeToolCall()` |
 * | **本模块** | `resolveToolSelection()` 里按 grants 过滤 | `runSelectedTool()` 里的 `isToolGranted()` |
 *
 * ⚠️ 这一行**以前写的是 `runAiTool()`，那是错的**（不是笔误，是一张会说谎的对照表）：
 * `isToolGranted()` 一直住在 `runSelectedTool()` 里，而 `runAiTool()` 只是
 * "规则选择 + 执行"的薄壳且零生产调用点。表指向一个不含该判断的函数，
 * 后果是"我以为复查在 A 里，改 A 就改了两个闸" —— 而真正承重的那扇门在 B。
 * 同一个模块里的另一张表（`ai-tool-call.ts` 头部）当时是对的，
 * 说明这不是"没人知道"，是**抄件一定会漂**。2026-10-03 删掉薄壳并把表改对。
 *
 * 两次不是冗余：候选可能在**选择之后、执行之前**被用户撤销授权，
 * 而这里是进程内调用、没有会话可依赖。只有一条规则：**fail-closed**。
 *
 * ## 🔴 与 MCP 侧共用同一份执行语义
 *
 * 读写两条路都直接调 `@heyta/local-api` 的导出件（`runReadTool` /
 * `toWriteIntent`），**不在这里重新实现投影、参数校验或字段映射**。
 * 于是"同一个工具在两个入口有两种行为"这件事不可能发生 ——
 * 受保护条目的投影、`get_task` 找不到时的返回形状，两边逐字相同。
 */

import {
  findTool,
  isToolGranted,
  runReadTool,
  toWriteIntent,
  type LocalApiConfig,
  type LocalApiHost,
  type LocalApiWriteIntent,
  type LocalApiWriteResult,
} from '@heyta/local-api';

import {
  type ToolArgs,
  type ToolCandidate,
  type ToolSelection,
  type ToolSelectionNoneReason,
  type ToolSelectionRule,
} from './ai-tool-selection.js';
import { recordAiRunWrite } from './ai-run-ledger.js';
import { clampDurationMinutes } from './ai-duration.js';

/**
 * 一条**待确认的**写入提案。
 *
 * 🔴 它**不是 op**，也变不成 op：`intent` 是封闭的三种动作，
 * 交给 op-log 解释的唯一地方是 `@heyta/app-host` 的 `local-api-host`。
 * 界面拿它渲染"将要发生什么"，用户确认后才 `confirmAiToolProposal()`。
 */
export interface AiToolProposal {
  ruleId: string;
  tool: string;
  /** 人话摘要所需的结构化字段。措辞由壳按词条渲染，本层不拼中文句子。 */
  intent: LocalApiWriteIntent;
}

/** 执行档自动落地前必须保留确认的破坏性动作。 */
export function aiToolProposalRequiresConfirmation(proposal: AiToolProposal): boolean {
  const risk = (findTool(proposal.tool) ?? findTool(proposal.intent.action.replaceAll('-', '_')))?.risk;
  if (risk === 'destructive-irreversible') return true;
  if (risk === 'destructive-reversible') {
    return proposal.intent.action !== 'move-task' && proposal.intent.action !== 'move-tasks';
  }

  switch (proposal.intent.action) {
    // 记忆会进入之后每一轮 system prompt —— 写错一条不是一次答错，
    // 而是之后每一轮都带着错前提。必须确认，不由 AI 自动落库。
    case 'remove-attachment':
    case 'remember-memory':
      return true;
    // 笔记/日程是**覆盖式**更新（可能抹掉用户原文），保留确认。
    case 'update-note':
    case 'update-event':
      return true;
    // 评论（COMMENT）：写入落在**共享清单**、对协作成员可见，一律确认 ——
    // 用户按下确认前必须看见将要发出去的那句话。
    case 'add-task-comment':
    case 'delete-task-comment':
      return true;
    default:
      // 其余一律低风险自动执行（含全部 TASK 动作；含测试里 tool 用动作名、查不到 pack 的情形）。
      return false;
  }
}

type AutoExecutionRecord = {
  readonly fingerprint: string;
  readonly result: Promise<LocalApiWriteResult>;
};

const autoExecutionRecords = new WeakMap<object, Map<string, AutoExecutionRecord>>();
type AiToolConfirmationRecord = { readonly result: Promise<LocalApiWriteResult> };
const confirmationRecords = new WeakMap<object, WeakMap<object, AiToolConfirmationRecord>>();

/** 授权必须在最终提交前读取；不能把提案生成时的 grants 快照当成确认时授权。 */
export interface AiToolAuthorization {
  readonly getGrants: () => LocalApiConfig['grants'];
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * 让提案里展示的值与最终动作使用同一份规范化结果。
 *
 * local-api 只负责校验输入形状，真正的估时范围属于 app-host 的产品语义。
 * 在提案边界先规范化，确认卡就不会展示一个随后被 action 夹掉的数字；action
 * 仍保留自己的防御性夹取，避免绕过提案的其它宿主调用方写入越界值。
 */
function normalizeWriteIntent(intent: LocalApiWriteIntent): LocalApiWriteIntent {
  if (intent.action !== 'set-task-estimate') return intent;
  return { ...intent, minutes: clampDurationMinutes(intent.minutes) };
}

/**
 * 执行档的低风险自动写入收口。相同执行标识在当前宿主生命周期内只提交一次，
 * 避免 UI 重放生成重复 op；它不是跨进程或跨设备的持久幂等协议。
 * 不同用户发送必须使用不同标识，即使 intent 相同也仍是两次真实意图。
 */
export async function executeAiToolProposal(
  host: LocalApiHost,
  proposal: AiToolProposal,
  executionId: string,
  authorization: AiToolAuthorization,
): Promise<LocalApiWriteResult> {
  if (aiToolProposalRequiresConfirmation(proposal)) {
    return { ok: false, reason: 'invalid', message: '这项改动需要先确认。' };
  }
  const id = executionId.trim();
  if (id === '') return { ok: false, reason: 'invalid', message: '执行标识不能为空。' };

  const fingerprint = stableJson(proposal.intent);
  let records = autoExecutionRecords.get(host);
  if (records === undefined) {
    records = new Map();
    autoExecutionRecords.set(host, records);
  }
  const existing = records.get(id);
  if (existing !== undefined) {
    if (existing.fingerprint !== fingerprint) {
      return { ok: false, reason: 'invalid', message: '同一执行标识对应了不同的改动。' };
    }
    return existing.result;
  }

  // 低风险自动执行与显式确认共享同一个最终提交闸门；所有写入仍只有一条
  // app-host → op-log 路径，静态门禁也可以穷举这个写入口。
  const result = confirmAiToolProposal(host, proposal, authorization);
  records.set(id, { fingerprint, result });
  // 记入"这次 AI 发送写了什么"的运行账（供回执与后续按 run 回滚）。
  // 只在**真正落库成功**后记；失败不记（失败本来就没写）。
  void result.then((write) => {
    if (write.ok) recordAiRunWrite(host, id, proposal);
  });
  const executionRecords = records;
  void result.then((write) => {
    if (!write.ok && executionRecords.get(id)?.result === result) executionRecords.delete(id);
  }, () => {
    if (executionRecords.get(id)?.result === result) executionRecords.delete(id);
  });
  if (records.size > 128) {
    const oldest = records.keys().next().value;
    if (typeof oldest === 'string') records.delete(oldest);
  }
  return result;
}

export type AiToolRunOutcome =
  /** 只读工具执行成功。`data` 已按 Bear 范式投影过。 */
  | { kind: 'observation'; ruleId: string; tool: string; data: unknown }
  /** 写工具只产出提案；由执行档或确认动作决定是否提交。 */
  | { kind: 'executed'; proposal: AiToolProposal; result: LocalApiWriteResult }
  | { kind: 'proposal'; proposal: AiToolProposal }
  | { kind: 'ambiguous'; candidates: readonly ToolCandidate[] }
  | { kind: 'none'; reason: ToolSelectionNoneReason }
  /** 用户没授权这个工具。**执行前复查**抓到的。 */
  | { kind: 'denied'; tool: string; message: string }
  | {
      kind: 'failed';
      tool: string;
      reason: 'unknown-tool' | 'invalid-args' | 'not-readable' | 'write-failed';
      message: string;
    };

export interface AiToolRunnerDeps {
  /** 工具宿主。复用 `createLocalApiHost()`（壳侧），这里是进程内端口。 */
  readonly host: LocalApiHost;
  /** 已授权的工具范围。**就是 AI 设置里那份 `localApi.grants`**。 */
  readonly grants: LocalApiConfig['grants'];
  /** 最终执行前读取当前授权；省略时仅兼容旧的静态测试调用方。 */
  readonly getGrants?: () => LocalApiConfig['grants'];
  /** 规则集。默认只读（见 `ai-tool-selection.ts`）。 */
  readonly rules?: readonly ToolSelectionRule[];
  /** 时间源。默认 `Date.now`。 */
  readonly now?: () => number;
}

/**
 * 执行一个**已经选好的**工具。
 *
 * 🔴 单独导出有两个理由，都不是洁癖：
 *
 * 1. **P2 的模型路径会直接产出选择结果**（模型给出 `tool` + `args`），
 *    而不是走规则 —— 那时它调的就是本函数，不必伪造一句自然语言去骗规则。
 *    （已经落地：`ai-tool-call.ts` 的模型分支就是这么调的。）
 * 2. 它让"选择"与"执行"可以**分别**被测试：`no-match` / `ambiguous`
 *    是选择的问题，`not-readable` / `invalid-args` 是执行的问题。
 *
 * ⚠️ 它接受的正是 `resolveToolSelection()` 的返回 —— 调用方**不该**手搓一个
 * 选择结果绕过规则的目录过滤。P2 的模型路径必须先过一个"工具在不在目录里 +
 * 有没有授权"的校验，那个校验函数与 `resolveToolSelection` 共用（见 P2 计划）。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 这里**故意没有**"text → 执行一步"的便利前门。
 *
 * 原来有一个 `runAiTool()`（六行：`resolveToolSelection` 再转调本函数）。
 * 它**零生产调用点** —— 界面走 `requestToolCall`（模型前门）与
 * `resolveToolSelection`（规则前门）那两条，而 `requestToolCall` 的规则分支
 * **本来就做着同一件事**。于是产品里有两个名字指向同一条组合，
 * 测试却只认那个没人用的 —— 这是 AGENTS §3.5 那条教训的形状：
 * **"抽出了共享实现"不等于"重复被消除了"，收尾动作是删掉旧的那份。**
 * 2026-10-03 删除（工单 W7），8 处测试调用改成本地组合，断言一条没动。
 * ⚠️ 不要再加回来：需要"text → 执行"就调 `requestToolCall`，它是唯一的前门。
 * ─────────────────────────────────────────────────────────────────────────
 */
export async function runSelectedTool(
  selection: ToolSelection,
  deps: AiToolRunnerDeps,
): Promise<AiToolRunOutcome> {
  switch (selection.kind) {
    case 'none':
      return { kind: 'none', reason: selection.reason };
    case 'ambiguous':
      return { kind: 'ambiguous', candidates: selection.candidates };
    case 'tool':
      break;
  }

  const { ruleId, tool, args } = selection;

  const spec = findTool(tool);
  // `resolveToolSelection` 已经按目录过滤过，正常到不了这里；
  // 但 `runSelectedTool` 是导出的，直接调用方可能传入目录外的工具 → 不猜，明确失败。
  if (spec === undefined) {
    return { kind: 'failed', tool, reason: 'unknown-tool', message: `没有名为「${tool}」的工具。` };
  }

  // 🔴 执行前复查：选择到执行之间用户可能撤销了授权。
  const currentGrants = deps.getGrants?.() ?? deps.grants;
  if (!isToolGranted(currentGrants, tool)) {
    return {
      kind: 'denied',
      tool,
      message: `工具「${tool}」没有被授权。本机工具默认全部关闭，需要在设置里逐个打开。`,
    };
  }

  if (spec.kind === 'read') {
    const read = await runReadTool(deps.host, tool, args);
    if (!read.ok) {
      // `not-a-read-tool` 在 `kind === 'read'` 分支里不可能出现 → 归到 invalid-args。
      const reason = read.kind === 'not-readable' ? 'not-readable' : 'invalid-args';
      return { kind: 'failed', tool, reason, message: read.message };
    }
    return { kind: 'observation', ruleId, tool, data: read.payload };
  }

  const write = toWriteIntent(tool, args);
  if (!write.ok) {
    return { kind: 'failed', tool, reason: 'invalid-args', message: write.message };
  }
  return {
    kind: 'proposal',
    proposal: { ruleId, tool, intent: normalizeWriteIntent(write.intent) },
  };
}

/**
 * 把提案提交到宿主的最终写入闸门。
 *
 * 🔴 这是本模块**唯一**调用 `host.submit` 的地方，也是所有 AI 写入进入 op-log
 * 的唯一执行点。显式确认会调用它；执行档的低风险动作也会复用它，差别只在于
 * 高风险提案必须先经过用户确认。
 * ⚠️ `check:ai-tools` 静态钉住"`RUN_FILE` 里 `.submit(` 恰好 1 次且在本函数内"，
 * 所以这里不是靠注释守着的。
 */
export async function confirmAiToolProposal(
  host: LocalApiHost,
  proposal: AiToolProposal,
  authorization: AiToolAuthorization,
): Promise<LocalApiWriteResult> {
  let proposals = confirmationRecords.get(host);
  if (proposals === undefined) {
    proposals = new WeakMap();
    confirmationRecords.set(host, proposals);
  }
  const existing = proposals.get(proposal);
  if (existing !== undefined) return existing.result;

  const result = (async (): Promise<LocalApiWriteResult> => {
    if (!isToolGranted(authorization.getGrants(), proposal.tool)) {
      return {
        ok: false,
        reason: 'rejected',
        message: `工具「${proposal.tool}」的授权已撤销。`,
      };
    }
    return host.submit(proposal.intent);
  })();
  proposals.set(proposal, { result });
  void result.then((write) => {
    if (!write.ok) proposals?.delete(proposal);
  }, () => proposals?.delete(proposal));
  return result;
}

/** 类型再导出，省得调用方两处 import。 */
export type { ToolArgs, ToolCandidate, ToolSelectionNoneReason, ToolSelectionRule };

/* 工具在当前账号的宿主上运行，只有危险操作返回确认卡。 */
import {
  createAutoWriteLocalToolTransport,
  runAiTurnWithUndo,
  undoLastAiTurn,
  type AppHost,
  type CloudAgentTurnResult,
  type TurnUndoBindings,
} from '@heyta/app-host';
import type { AiRoutingConfig, EgressConsent } from '@heyta/ai';
import type { LocalApiHost, LocalApiConfig } from '@heyta/local-api';

/**
 * 移动端撤销绑定。绑定到传入 `host` 的引擎实例；若撤销时 `host` 已被替换（换库/重登），
 * 如实返回 `stale-engine`，绝不把旧 seq 作用到新引擎上。
 */
export function mobileUndoBindings(host: AppHost): TurnUndoBindings {
  const engine = host.engine;
  return {
    getSeq: () => engine.currentLocalSeq(),
    undoSince: async (seq: number) => {
      if (host.engine !== engine) return { status: 'stale-engine' };
      return engine.undoSince(seq);
    },
  };
}

export interface MobileCloudTurnDeps {
  readonly toolHost: LocalApiHost;
  readonly isCurrent: () => boolean;
  readonly history?: readonly import('@heyta/app-host').AssistantMessage[];
  readonly images?: readonly import('@heyta/ai').AiImagePart[];
  readonly routing: AiRoutingConfig;
  readonly routed: import('@heyta/ai').RoutedDeps;
  readonly consents: readonly EgressConsent[];
  readonly grants: LocalApiConfig['grants'];
  readonly runId?: string;
  /** 流式工具调用增量（id/name）。 */
  readonly onToolCall?: (call: { readonly id: string; readonly name: string }) => void;
}

export interface MobileCloudTurnResult {
  readonly turn: CloudAgentTurnResult;
  readonly seqBefore: number;
  readonly runId: string;
  /** 中途抛错时的错误信息（turn 为空、seqBefore 仍可用于撤销已写部分）。 */
  readonly error?: string;
}

export async function runMobileCloudTurn(
  host: AppHost,
  userText: string,
  deps: MobileCloudTurnDeps,
): Promise<MobileCloudTurnResult> {
  const transport = createAutoWriteLocalToolTransport({
    host: deps.toolHost,
    grants: deps.grants,
    getGrants: () => deps.isCurrent() ? deps.grants : {},
  });
  const result = await runAiTurnWithUndo(userText, {
    routing: deps.routing,
    isCurrent: deps.isCurrent,
    ...(deps.images?.length ? { images: deps.images } : {}),
    ...(deps.history?.length ? { history: deps.history } : {}),
    routed: deps.routed,
    consents: deps.consents,
    transport,
    grants: deps.grants,
    undo: mobileUndoBindings(host),
    // 周报/年终总结走 Harness 工具（零入口）。
    getReportState: () => host.getState(),
    // 只读工具（list_/get_/search_/find_/read_）可并行；写仍串行（最佳实践：并行读、串行写）。
    parallelSafe: (name: string) => /^(list|get|search|find|read)_/.test(name),
    ...(deps.runId === undefined ? {} : { runId: deps.runId }),
    ...(deps.onToolCall === undefined ? {} : { onToolCall: deps.onToolCall }),
  });
  return {
    turn: result.turn,
    seqBefore: result.seqBefore,
    runId: result.runId,
    ...(result.error === undefined ? {} : { error: result.error }),
  };
}

export async function undoMobileCloudTurn(host: AppHost, seqBefore: number): Promise<unknown> {
  return undoLastAiTurn({ undo: mobileUndoBindings(host) }, seqBefore);
}

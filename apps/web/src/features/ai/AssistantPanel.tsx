import { AssistantIcon } from './AssistantIcon.js';
import { MarkdownMessage } from './MarkdownMessage.js';
import { Button } from '../../components/hta/index.js';
import { useAttachment } from './Attachment.js';
import { FileKindIcon } from './FileKindIcon.js';
import { composeModelText, type Attachment, type TextAttachment } from './attachments.js';
import { MentionChips, MentionPicker } from './MentionPicker.js';
import './mention.css';
import { ICON_SIZE } from '@heyta/design-system';
// Account-scoped assistant. Approval lives with the selected service, never in chat history.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  Undo2,
  CalendarDays,
  ListChecks,
  Bell,
  Braces,
  Check,
  ChevronDown,
  Clock,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  ArrowUp,
  Square,
  X,
} from 'lucide-react';

import { useI18n, type I18nValue, type MessageKey } from '@heyta/i18n';

import {
  activeMention,
  applyMention,
  findMentions,
  isLive,
  mentionCandidates,
  mentionLookupFor,
  mentionSegments,
  toLocalDate,
  type MentionTaskCandidate,
  type MentionTaskLike,
} from '@heyta/domain';
import {
  fromHealthSnapshot,
  type AiFailureReason,
  type AiHealthSnapshot,
  type AiRoutingConfig,
  type EgressConsent,
  type HealthMap,
  type SecretStore,
} from '@heyta/ai';
import {
  EMPTY_LIVE,
  assistantAccess,
  importScreenshot,
  screenshotIntent,
  assistantChange,
  type AssistantAccess,
  assistantNeedsEgressDisclosure,
  assistantGrants,
  confirmAiToolProposal,
  reduceAssistantLive,
  hasAppliedWrite,
  requestAssistantTurn,
  type AssistantFailureReason,
  type AssistantMessage,
  type AssistantStep,
  type AssistantTurnEvent,
  type LiveRow,
  type LiveTurn,
} from '@heyta/app-host';
import { startAssistantJournal, type AssistantJournal, type AssistantDataCard } from '@heyta/app-host';
import { canReadScreen, readScreen } from './screen-reader.js';
import { emitEngineChange, requireEngine } from '../../lib/oplog.js';
import { webManagedTransport } from './managed-transport.js';
import { createWebJournalTransport } from './server-journal.js';
import type { LocalApiHost } from '@heyta/local-api';

import {
  AiGeneratedLabel,
  applyScrollIntent,
  EmptyState,
  HeytaUiProvider,
  shouldFollowOnContentChange,
  StreamCaret,
  useHeytaUiTheme,
  useStreamReveal,
} from '@heyta/ui';
import { assistantFailureCopy } from './ai-failure-copy.js';
import { runWebCloudTurn } from './cloud-harness.js';
import { useAiSettingsNavigation } from './ai-settings-navigation.js';
import { FailureSettingsAction } from './RouteUnavailable.js';
import { LIST_SEPARATOR } from './locale-punctuation.js';
import { type SettingsTarget } from './route-explanation.js';
import { intentText } from './AiToolRun.js';
import { createAiToolHost, useTaskStore } from '../tasks/store.js';
import {
  clearAssistantHistory,
  assistantSessionStorage,
  type HistoryStorage,
  loadAssistantHistory,
  saveAssistantHistory,
} from './assistant-history.js';
import type { ChatAttachment, ChatItem, WithoutId } from './assistant-transcript.js';
import { currentAccount, usePanelEphemeral, usePanelSession } from './panel-ephemeral.js';

export interface AssistantPanelProps {
  routing: AiRoutingConfig;
  consents: readonly EgressConsent[];
  onConsent?: (consents: readonly EgressConsent[]) => void;
  onSignIn?: () => void;
  /** 覆盖面打开时由父级提供；桌面常驻右栏不传，因此不显示关闭动作。 */
  onClose?: () => void;
  /** 将当前 Chatbot 切换到宿主提供的专注工作区；状态仍由父级持有。 */
  expanded?: boolean;
  /** 专注工作区切换回调；未提供时不渲染展开入口。 */
  onToggleExpanded?: () => void;
  secrets: SecretStore;
  healthSnapshot?: AiHealthSnapshot;
  onHealth?: (health: HealthMap) => void;
  /** 工具宿主。默认 `createAiToolHost()`；可注入**只为测试**。 */
  host?: LocalApiHost;
  /** 本机记忆总开关；关闭时工具宿主不得读取偏好来源。 */
  memoryEnabled?: boolean;
  /** 从用户自己的话里规则推断记忆（M9）。推断落 pending，默认关。 */
  autoExtractMemories?: boolean;
  /** 估时工具需要的最小偏好提示，由外壳按当前语言与授权派生。 */
  getDurationPreferenceHints?: () => readonly { id: string; text: string }[];
  /** 本机执行工具，日常操作可撤销，危险操作返回确认卡。 */
  useCloudHarness?: boolean;
  /** 网络实现。可注入**只为测试**（与五个既有面板同一约定）。 */
  fetchImpl?: typeof fetch;
  /** 「去设置」的导航。注入缝，只为测试。 */
  onOpenSettings?: ((target: SettingsTarget) => void) | undefined;
  /**
   * 会话历史的落盘位置。默认浏览器 `localStorage`。
   *
   * 注入它是为了能测两件只在失败时才看得出来的事：隐私模式下访问本身抛、
   * 配额满时写失败。两者都不许把面板带崩。
   */
  historyStorage?: HistoryStorage | null;
  /**
   * 是否给流式回答播**逐字揭示**动效。默认 `true`；注入**只为测试**。
   *
   * 🔴 为什么要做成 prop 而不是自动判环境：
   * 本文件的组件测试断言的是**数据契约** —— "流到某一刻屏上的文本等于已到达的
   * 文本"（见 `tests/ai-assistant-panel.spec.tsx` 的
   * 「工具行在跑的时候就出现；文本逐字进同一个气泡」）。若揭示引擎在那些用例里
   * 自动播放，断言就会去考"动画播到第几帧"，把数据契约测成时序契约 ——
   * 那是把测试变脆，不是把功能测严。
   *
   * 引擎本身的行为由 `packages/ui/tests/ai-reveal.spec.ts` 用**假时钟**单独测穿
   * （推进、追赶、代际重置、降级各一条），所以关掉这里的播放**不减少任何判据**。
   *
   * ⚠️ 真实用户路径上它恒为 `true`；e2e（`check:ai-e2e`）走的是真实浏览器，
   * 那里动效照常播放 —— 想验证动效本身，判据在 e2e 或 `ai-reveal.spec.ts`。
   */
  revealStream?: boolean;
}

/** 界面上的一条消息（类型定义在 `assistant-transcript.ts`，落盘层共用它）。 */

/** 活会话由 Provider 拥有；页面重挂载只能换视图，不能更换请求的结果接收者。 */
type AssistantPhase = 'idle' | 'disclose' | 'running';

/**
 * `LiveRow` / `LiveTurn` / `EMPTY_LIVE` / `reduceAssistantLive` 现在住在
 * `@heyta/app-host` 的 `assistant-live.ts` —— 移动端接流式时也要同一个函数，
 * 而业务语义只许有一份（`AGENTS.md` §3.5）。签名与行为逐字未变。
 */

interface AssistantEphemeralShape {
  draft: string;
  pending: string | undefined;
  attachments: readonly Attachment[];
  /** 最近一批图片只在当前会话的内存中预览，记录只持有元数据。 */
  previews: WeakMap<ChatAttachment, string>;
  approved?: readonly EgressConsent[];
  phase: AssistantPhase;
  confirmationErrors: Readonly<Record<number, string>>;
  items: readonly ChatItem[];
  /** 这一轮进行中的过程（流式）。`undefined` = 没有在跑的一轮。 */
  live: LiveTurn | undefined;
  disclosed: boolean;
  /** 同步闸门跟会话一起保存，旧请求和新挂载的面板必须看到同一份。 */
  controls: {
    phase: AssistantPhase;
    epoch: number;
    nextId: number;
    confirming: boolean;
  };
}


/** 空态建议芯片的键（与移动端 `SUGGESTIONS` 同序）：点一下把整句**填进输入框**，不直接发送。 */
const SUGGESTION_KEYS = ['today', 'capture', 'summary', 'plan'] as const;
export function AssistantPanel(props: AssistantPanelProps): React.JSX.Element {
  const session = usePanelSession();
  return <AssistantSessionPanel key={session.generation} {...props} account={session.account} />;
}

function AssistantSessionPanel(props: AssistantPanelProps & { account: string | null }): React.JSX.Element {
  const { t, locale } = useI18n();
  /**
   * 挂载时从本机读一次。
   *
   * 🔴 读的是**磁盘**而不是状态，所以它只能在初始化时发生一次：
   * 放进 render 体里会让每次重渲染都多读一遍，而这条会话的"身份"
   * （属于哪个账号）必须在整段会话里固定 —— 中途换账号还继续显示，
   * 就绕过了 `assistant-history.ts` 文件头第 3 条那道绑定。
   */
  const [session] = useState(() => {
    const account = props.account;
    const storage = assistantSessionStorage(account, props.historyStorage);
    return { account, storage, history: loadAssistantHistory(account, storage) };
  });
  const [initialSession] = useState<AssistantEphemeralShape>(() => ({
    draft: '',
    pending: undefined,
    attachments: [],
    previews: new WeakMap(),
    phase: 'idle',
    confirmationErrors: {},
    items: session.history?.items ?? [],
    live: undefined,
    disclosed: session.history?.disclosed ?? false,
    controls: {
      phase: 'idle', epoch: 0, nextId: session.history?.items.length ?? 0,
      confirming: false,
    },
  }));
  const ephemeral = usePanelEphemeral('assistant', session.account, initialSession);
  const { draft, phase, confirmationErrors, items, live, disclosed, controls } = ephemeral.value;

  /**
   * 流式逐字揭示（见 `packages/ui/src/ai/reveal.ts` 的文件头）。
   *
   * 🔴 三条边界，每一条都有理由：
   *
   * 1. **数据层不动**：`live.text` 仍是"到达即完整"的那个值，历史、测试、
   *    可访问性都以它为准。这里只算**该显示什么**。
   * 2. **`reducedMotion` 时整体关闭**：减少动效的用户要的是"内容照常出现、
   *    只是别动"，不是"内容慢慢挤出来"。关掉后 hook 立即返回完整文本。
   *    ⚠️ 这个值来自 `useHeytaUiTheme()`，而 web 的根 Provider 原先**恒为 false**
   *    （理由写在 `App.tsx` 的 `resolveHeytaUiTheme` 那里）—— 2026-11-10 起
   *    根上按 `prefers-reduced-motion` 真实订阅，CSS 媒体查询管不到 JS 动画，
   *    所以这一条不是可选项。
   * 3. **`props.revealStream`**：测试关掉它，理由见 props 定义处的注释。
   *
   * ⚠️ hook 必须**无条件调用**（React 规则），所以 `enabled` 是算出来传进去的，
   * 不是 `if (…) useStreamReveal(…)`。
   */
  const { reducedMotion, tokens } = useHeytaUiTheme();
  const revealedText = useStreamReveal(live?.text ?? '', {
    enabled: (props.revealStream ?? true) && !reducedMotion,
  });

  const setItems = (next: readonly ChatItem[] | ((previous: readonly ChatItem[]) => readonly ChatItem[])): void => {
    ephemeral.write(session.account, (previous) => ({
      items: typeof next === 'function' ? next(previous.items) : next,
    }));
  };
  const setDisclosed = (value: boolean): void => ephemeral.write(session.account, { disclosed: value });
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyToggleRef = useRef<HTMLButtonElement>(null);
  const historyCloseRef = useRef<HTMLButtonElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  /** 本轮开始时刻：phase running→idle 时算出耗时，写进本轮最后一条回答。 */
  const turnStartRef = useRef<number | null>(null);
  useEffect(() => {
    if (phase === 'running') {
      if (turnStartRef.current === null) turnStartRef.current = performance.now();
      return;
    }
    if (phase === 'idle' && turnStartRef.current !== null) {
      const ms = Math.round(performance.now() - turnStartRef.current);
      turnStartRef.current = null;
      setItems((previous) => {
        for (let index = previous.length - 1; index >= 0; index -= 1) {
          const entry = previous[index];
          if (entry !== undefined && entry.role === 'assistant' && entry.durationMs === undefined) {
            const next = previous.slice();
            next[index] = { ...entry, durationMs: ms };
            return next;
          }
        }
        return previous;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  /** 本轮的中断句柄：「停止」按钮 abort 它，app-host 循环在步骤边界消费。 */
  const abortRef = useRef<AbortController | null>(null);
  /** 服务端 run/session 的会话 id（托管档持久化；本地/自备端点不用）。 */
  const journalSessionRef = useRef<string | undefined>(undefined);
  /**
   * 是否跟随最新内容（流式期间自动滚到底）。
   *
   * 🔴 它**不是** `useState`：跟随状态每收到一个 scroll 事件就要读一次，
   * 而绝大多数事件不改变它（用户在同一位置反复滚）。用 `useState` 会让
   * 每次 scroll 都可能触发一次重渲染，而重渲染又会改变依赖数组、
   * 让下面的滚动 effect 重跑 —— 那正是"滚动时卡顿"的经典成因。
   *
   * 用 ref 存状态、只在**真的变化**时（`changed`）才同步到 state 触发滚动。
   */
  const followRef = useRef(true);
  useEffect(() => {
    const conversation = conversationRef.current;
    if (conversation === null) return;

    /**
     * 🔴 用户滚动 → 更新跟随状态。
     *
     * 判据在 `@heyta/ui` 的 `applyScrollIntent`（纯函数、两端共用、有独立测试）：
     * 用户滚到离底部 24px 以内 ⇒ 恢复跟随；明确滚上去 ⇒ 停止跟随。
     * 这条挡的是"用户往上翻历史时被流式内容拽回底部"。
     */
    const onScroll = (): void => {
      const decision = applyScrollIntent(followRef.current, {
        offset: conversation.scrollTop,
        contentHeight: conversation.scrollHeight,
        viewportHeight: conversation.clientHeight,
      });
      followRef.current = decision.follow;
    };
    conversation.addEventListener('scroll', onScroll, { passive: true });

    const disclosure = phase === 'disclose'
      ? conversation.querySelector<HTMLElement>('[data-testid="ai-assistant-disclosure"]')
      : null;
    // Begin a consent request at its heading, rather than clipping the heading
    // and close control by jumping to the bottom of a tall disclosure.
    const revealLatest = (): void => {
      if (conversation.clientHeight === 0) return;
      conversation.scrollTop = disclosure === null
        ? conversation.scrollHeight
        : conversation.scrollTop + disclosure.getBoundingClientRect().top - conversation.getBoundingClientRect().top;
    };
    /**
     * 🔴 只在"该跟随"时滚。
     *
     * 披露块是**强制的**（必须让用户看到才知道要发什么），所以即使他刚滚上去
     * 也照样对齐 —— 那是流程要求，不是内容更新。
     * 其余情况一律看 `followRef.current`。
     */
    if (disclosure !== null || shouldFollowOnContentChange(followRef.current)) {
      revealLatest();
    }
    disclosure?.querySelector<HTMLButtonElement>('[data-testid="ai-assistant-disclosure-close"]')?.focus({ preventScroll: true });
    // Settings temporarily hide this surface. Re-establish the disclosure's
    // position when it becomes measurable again, including after a resize.
    //
    // ⚠️ 这里**不能**用 `if (disclosure === null) return;` 提前返回 ——
    // 上面挂了 scroll 监听，提前返回会让它永远摘不掉（每渲染一次多挂一个）。
    // 下面这段用 `observer` 可空 + 统一的清理函数收口。
    let observer: ResizeObserver | null = null;
    if (disclosure !== null && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(revealLatest);
      observer.observe(conversation);
    }
    return () => {
      conversation.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
    /**
     * 🔴 依赖数组里有 `live?.text` 与 `revealedText`，这是**流式跟随**的关键。
     *
     * 改之前这里是 `[items.length, phase]` —— 两者都只在"一轮开始/结束"时变，
     * 于是**流式期间新到的字一个都不会触发滚动**：回答长过一屏之后，
     * 用户只能眼看着文字在屏幕外继续生成（实测缺口，见
     * `docs/research/ai-chat-motion-source-study.md` §1.6）。
     *
     * 用 `revealedText` 而不是只用 `live?.text`：前者每个揭示帧都在变，
     * 于是滚动能跟着**显示出来的内容**走，而不是等整段到达才跳一次。
     * 两者都列是因为降级路径（揭示关闭）下只有 `live?.text` 会变。
     */
  }, [items.length, phase, live?.text, revealedText]);
  useEffect(() => {
    if (historyOpen) historyCloseRef.current?.focus();
  }, [historyOpen]);
  function closeHistory(): void {
    setHistoryOpen(false);
    historyToggleRef.current?.focus();
  }
  /**
   * 等披露确认后才要发出去的那句。
   *
   * ⚠️ 不复用 `draft`：用户在披露块上按"发送"之前可能又编辑了输入框，
   * 那一句与"他看到披露时的那一句"就不是同一句了。
   */
  const { pending } = ephemeral.value;
  /**
   * 三个 setter 全部写进 Provider（函数名沿用改造前的 `setXxx`，让 diff 只落在"住哪儿"）。
   *
   * ⚠️ `send()` 一次连写三个（清草稿、记 pending、置阶段），靠的是 `write()` 里的
   * **函数式** updater：同一拍里三次调用逐次基于前一次的结果，不会互相覆盖。
   * 把 `write` 改成读闭包里的当前值就会只留最后一条 —— 这条不是假想，
   * `send()` 的"草稿清空但披露没弹出来"就是它的症状。
   */
  const setDraft = (value: string): void => ephemeral.write(session.account, { draft: value });
  const setPhase = (value: AssistantPhase): void => {
    controls.phase = value;
    ephemeral.write(session.account, { phase: value });
  };
  const setPending = (value: string | undefined): void =>
    ephemeral.write(session.account, { pending: value });
  const setConfirmationErrors = (value: Readonly<Record<number, string>>): void =>
    ephemeral.write(session.account, { confirmationErrors: value });

  const host = useMemo(
    () => props.host ?? createAiToolHost({
      memoryEnabled: props.memoryEnabled,
      getDurationPreferenceHints: props.getDurationPreferenceHints,
    }),
    [props.getDurationPreferenceHints, props.host, props.memoryEnabled],
  );
  const settingsNavigation = useAiSettingsNavigation();
  const onOpenSettings = props.onOpenSettings ?? settingsNavigation;

  /**
   * 🔴 披露要跟着**这一轮有没有图**走：带图时不写 `images`，用户就会以为只发文字。
   * 它在这里算而不是发送时算，因为披露必须在任何一次请求之前成立。
   */
  /**
   * 附件（图片 + 文本文件）。**只活在这个面板的内存里**：不进 op-log、不同步、
   * 不落会话历史（只落"这一轮带了哪些附件的名字/大小"，见 `ChatAttachment`）。
   * 与捕获那条同一条纪律（ADR-0005「AI 是输入法」—— 输入法不存你打的字）。
   */
  const { attachments } = ephemeral.value;
  const setAttachments = (value: readonly Attachment[]): void => ephemeral.write(session.account, { attachments: value });
  const [issue, setIssue] = useState<AssistantAccess['kind']>();
  /** 图片走多模态；文本文件随消息并进 prompt。两者在这里分一次流，供发送与披露共用。 */
  const images = useMemo(
    () => attachments.filter((item): item is Extract<Attachment, { kind: 'image' }> => item.kind === 'image'),
    [attachments],
  );
  const textFiles = useMemo(
    () => attachments.filter((item): item is TextAttachment => item.kind === 'text'),
    [attachments],
  );
  const [harnessUndo, setHarnessUndo] = useState<(() => Promise<unknown>) | null>(null);
  /** 流式阶段是否已开始准备工具调用（Harness 模式）——用于等待文案。 */
  const [harnessPreparing, setHarnessPreparing] = useState(false);

  /**
   * 附件：图标进输入框内部左下角，chip 带落在字段上方（图片缩略图 / 文件 chip 同一条带）。
   * `pasteScope` 用对话根，别抢任务列与搜索框的粘贴。
   */
  const attach = useAttachment({
    attachments,
    onChange: setAttachments,
    disabled: phase !== 'idle',
    pasteScope: '[data-heyta-chat-root]',
    testIdPrefix: 'chat-attach',
  });

  // ── `@` 提及 ────────────────────────────────────────────────────────────
  //
  // 三条纪律都在 `@heyta/domain` 的 `mentions.ts` 里：文本是事实源、芯片是投影、
  // 键盘与解析共用同一套语法。这里只负责"把光标位置和选中项接上"。
  const entities = useTaskStore((state) => state.entities);
  /**
   * 陈述记忆（`USER_MEMORY`）。注入与披露用同一份列表、同一个开关 ——
   * 「说了会发」与「真的发了」必须由同一个判断派生。
   */
  const memoryItems = Object.values(entities.userMemories);
  /**
   * 披露按**开关**算，不按「当前有没有条目」算。
   *
   * 反过来的话会有一个真实的窃听空子：用户看过一次不含记忆的披露并点了同意，
   * 之后又说了一句「记住…」——下一轮就带着记忆出境，而用户从没同意过这一项。
   */
  const [caret, setCaret] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  /** 按过 Esc 之后，直到下一次输入才重新弹候选。 */
  const [mentionClosed, setMentionClosed] = useState(false);

  const mentionTasks = useMemo<readonly MentionTaskLike[]>(() => {
    const projects = entities.projects;
    return Object.values(entities.tasks)
      .filter((task) => isLive(task))
      .map((task) => ({
        id: task.id,
        title: task.title,
        // 🔴 `Task.dueDate` 是 epoch ms，而 `MentionTaskLike` 要的是 `YYYY-MM-DD`：
        // 消歧后缀要**给用户看**（"开会（08-15）"），不是给程序看的数字。
        ...(task.dueDate === undefined ? {} : { dueDate: toLocalDate(task.dueDate) }),
        ...(task.projectId === undefined
          ? {}
          : { projectTitle: projects[task.projectId]?.name ?? '' }),
      }));
  }, [entities]);

  const lookupMention = useMemo(() => mentionLookupFor(mentionTasks), [mentionTasks]);
  const mentionSegmentsOfDraft = useMemo(
    () => mentionSegments(draft, findMentions(draft)),
    [draft],
  );
  const active = mentionClosed ? undefined : activeMention(draft, caret);
  const mentionList =
    active === undefined ? [] : mentionCandidates(mentionTasks, active.query);

  function pickMention(candidate: MentionTaskCandidate): void {
    if (active === undefined) return;
    const next = applyMention(draft, active, candidate.label);
    if (next === undefined) return;
    setDraft(next.text);
    setCaret(next.caret);
    setMentionClosed(true);
    // 光标跟着插入位置走 —— 否则用户选中之后要继续打字，光标会跳回末尾。
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (el === null) return;
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  }
  const health = fromHealthSnapshot(props.healthSnapshot ?? {}, Date.now());
  const screen = attachments.length === 1 && images[0] && canReadScreen(images[0]) &&
    screenshotIntent(phase === 'disclose' ? pending ?? '' : draft) ? images[0] : undefined;
  const access = assistantAccess({
    routing: props.routing,
    consents: props.onConsent === undefined ? ephemeral.value.approved ?? props.consents : props.consents,
    account: session.account,
    hasImages: images.length > 0 && !screen,
    health,
  });

  const history: readonly AssistantMessage[] = items
    .filter((x) => x.role === 'user' || x.role === 'assistant')
    .map((x) => ({ role: x.role as 'user' | 'assistant', text: x.text }));
  const firstUserMessage = items.find((item) => item.role === 'user');
  const sessionLabel = firstUserMessage?.text.trim() || t('web.ai.chat.history.current');
  // The phase lives above this panel's mount point. During a responsive move
  // the panel can remount before its optimistic message is restored; keep the
  // conversation surface mounted so disclosure/waiting remains visible.
  const hasConversation = items.length > 0 || phase !== 'idle';

  const undoButton = harnessUndo !== null && phase === 'idle' ? (
    <button
      type="button"
      className="ht-ai__undo"
      aria-label={t('web.ai.chat.undoAiTurn')}
      data-testid="ai-assistant-undo-ai"
      onClick={() => {
        void (async () => {
          const undo = harnessUndo;
          try {
            const outcome = (await undo()) as { status?: string };
            // 只有真正 applied 才报“已撤销”；stale/partial/empty 如实说明，绝不谎报。
            const ok = outcome?.status === 'applied';
            setHarnessUndo(() => ok ? null : harnessUndo);
            append({ role: 'assistant', text: ok ? t('web.ai.chat.undoAiTurnDone') : t('web.ai.chat.undoAiTurn') + '：' + (outcome?.status ?? 'failed'), steps: [], stoppedAt: undefined });
          } catch (error: unknown) {
            append({ role: 'assistant', text: `出错：${error instanceof Error ? error.message : '撤销失败'}`, steps: [], stoppedAt: undefined });
          }
        })();
      }}
    >
      <Undo2 size={ICON_SIZE.xs} aria-hidden="true" />{t('web.ai.chat.undo')}
    </button>
  ) : null;


  // 🔴 每一段可见的会话变化都要落一次本机盘；空会话则**删掉**那份记录。
  // 为什么在这儿写而不是在 `append` 里写：`append` 有两处会改状态却不改历史
  // （提案被确认、用户点忽略），漏一处就是"存的那份与看见的那份不一样"。
  useEffect(() => {
    if (!ephemeral.isCurrent() || currentAccount() !== session.account) return;
    if (items.length === 0) {
      clearAssistantHistory(session.storage);
      return;
    }
    saveAssistantHistory(
      { items, disclosed, account: session.account },
      session.storage,
    );
  }, [items, disclosed, session.storage, session.account]);

  /** 追加一条并返回它（`id` 由 ref 递增，不用数组长度 —— 长度会在同批两次追加时撞号）。 */
  function append(item: WithoutId<ChatItem>): void {
    const id = ++controls.nextId;
    setItems((previous) => [...previous, { ...item, id } as ChatItem]);
  }

  async function turn(text: string, consents: readonly EgressConsent[], local = false): Promise<void> {
    setHarnessUndo(null);
    const epoch = controls.epoch;
    if (!ephemeral.isCurrent() || epoch !== controls.epoch) return;
    // 把"随附文件的文本"并进这一轮真正发给模型的那一段（界面气泡只显示用户敲的字）。
    const outgoing = composeModelText(text, textFiles);
    void useTaskStore.getState().captureMemories(text, props.autoExtractMemories === true).catch(() => undefined);
    // 附件只属于这一条消息：在这里（真正开跑的那一刻）清空，避免下一句悄悄再带一次。
    // ⚠️ 清空放在 turn 而不是 send：走披露流程时 turn 要等用户确认后才跑，
    //    放早了会让"确认后发出"丢失图/文件；在披露阶段取消时附件也应当保留。
    setAttachments([]);
    /** 本轮真进了 prompt 的记忆；宿主在拼 system 时回调。 */
    const usedMemory: { id: string; kind: string; text: string }[] = [];
    setPhase('running');
    const prior = phase === 'disclose' ? history.slice(0, -1) : history;
    if (!local && props.useCloudHarness === true) {
      const controller = new AbortController();
      abortRef.current = controller;
      const isCurrent = () => ephemeral.isCurrent() && epoch === controls.epoch && currentAccount() === session.account;
      controller.signal.addEventListener('abort', () => {
        if (!isCurrent()) return;
        controls.epoch += 1;
        setPhase('idle');
        setHarnessPreparing(false);
        ephemeral.write(session.account, { live: undefined });
        append({ role: 'assistant', text: t('web.ai.chat.stoppedByUser'), steps: [], stoppedAt: undefined });
      }, { once: true });
      setHarnessPreparing(false);
      ephemeral.write(session.account, { live: EMPTY_LIVE });
      const routed = { secretStore: props.secrets, managedTransport: webManagedTransport, healthSeed: health,
        ...(props.fetchImpl === undefined ? {} : { fetchImpl: props.fetchImpl }) };
      if (screen) {
        const day = Date.now();
        const engine = requireEngine();
        const active = () => isCurrent() && engine === requireEngine();
        let handled = true;
        try {
          const input = await readScreen(screen);
          if (!active()) return;
          const result = await importScreenshot(input, engine, { routing: props.routing, consents, deps: routed }, active, day);
          if (!active()) return;
          if (result === undefined && text === '') {
            // A non-list picture keeps the general image conversation path.
            handled = false;
          } else {
            if (!result || result === 'incomplete') throw new Error('Incomplete screenshot');
            emitEngineChange();
            setHarnessUndo(() => result.opIds.length ? async () => {
              if (requireEngine() !== engine) return { status: 'stale-engine' };
              const outcome = await engine.undoOperations(result.opIds);
              emitEngineChange();
              return outcome;
            } : null);
            const receipt = result.opIds.length === 0 ? t('web.ai.chat.screenDuplicate')
              : t('web.ai.chat.screenImported', { tasks: result.tasks, meetings: result.meetings, reminders: result.reminders }) +
                (result.truncated ? t('web.ai.chat.screenClipped') : '');
            const { tasks, meetings, reminders, truncated } = result;
            append({ role: 'assistant', text: receipt, steps: [], stoppedAt: undefined,
              ...(result.opIds.length ? { imported: { tasks, meetings, reminders, truncated } } : {}) });
            return;
          }
        } catch {
          if (isCurrent()) {
            setAttachments(attachments);
            setDraft(text);
            append({ role: 'assistant', text: t('web.ai.chat.screenFailed'), steps: [], stoppedAt: undefined });
          }
          return;
        } finally {
          if (handled && isCurrent()) {
            abortRef.current = null;
            setPhase('idle');
            ephemeral.write(session.account, { live: undefined });
          }
        }
      }
      // 托管档：把本轮挂成服务端 run（best-effort —— journal 失败不影响 AI 本身）。
      let journal: AssistantJournal | undefined;
      try {
        const transport = props.routing.mode === 'managed' ? createWebJournalTransport() : undefined;
        if (transport !== undefined) {
          journal = await startAssistantJournal(
            transport,
            journalSessionRef.current === undefined ? {} : { sessionId: journalSessionRef.current },
          );
          journalSessionRef.current = journal.sessionId;
        }
      } catch {
        journal = undefined;
      }
      const journalRecord = (type: string, payload?: unknown): void => {
        void journal?.record(type, payload).catch(() => undefined);
      };
      try {
        const res = await runWebCloudTurn(outgoing, {
          isCurrent,
          routing: props.routing,
          history: prior,
          images,
          consents,
          routed,
          grants: assistantGrants(),
          onToolCall: () => {
            journalRecord('tool', {});
            if (ephemeral.isCurrent() && epoch === controls.epoch) setHarnessPreparing(true);
          },
          onTextDelta: (delta) => {
            journalRecord('text', { delta });
            if (!ephemeral.isCurrent() || epoch !== controls.epoch) return;
            ephemeral.write(session.account, {
              live: reduceAssistantLive(ephemeral.value.live, { type: 'text', delta }),
            });
          },
          memory: { enabled: props.memoryEnabled === true, items: memoryItems },
          onMemoryUsed: (items) => {
            usedMemory.splice(
              0,
              usedMemory.length,
              ...items.map((m) => ({ id: m.id, kind: m.kind, text: m.text })),
            );
          },
        });
        if (!isCurrent()) {
          void journal?.finish('failed', 'turn-cancelled').catch(() => undefined);
          return;
        }
        setPhase('idle');
        setHarnessPreparing(false);
        ephemeral.write(session.account, { live: undefined });
        if (res.error !== undefined) {
          void journal?.finish('failed', res.error).catch(() => undefined);
          setHarnessUndo(() => res.undo ?? null);
          append({ role: 'assistant', text: t('web.ai.chat.unavailable'), steps: [], stoppedAt: undefined });
          return;
        }
        const wrote = hasAppliedWrite(res.turn.steps);
        setHarnessUndo(() => wrote ? (res.undo ?? null) : null);
        void journal?.finish('completed').catch(() => undefined);
        if (res.turn.proposal !== undefined) {
          append({ role: 'proposal', text: '', proposal: res.turn.proposal, confirmed: undefined });
          return;
        }
        if (usedMemory.length > 0) append({ role: 'memory', items: [...usedMemory] });
        append({ role: 'assistant', text: res.turn.text || (wrote ? t('web.ai.tools.confirmedOk') : ''), steps: [], stoppedAt: undefined });
      } catch (error: unknown) {
        void journal
          ?.finish('failed', error instanceof Error ? error.message : 'cloud-turn-failed')
          .catch(() => undefined);
        if (!ephemeral.isCurrent() || epoch !== controls.epoch) return;
        setPhase('idle');
        setHarnessPreparing(false);
        ephemeral.write(session.account, { live: undefined });
        append({ role: 'assistant', text: t('web.ai.chat.unavailable'), steps: [], stoppedAt: undefined });
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
      return;
    }
    // 🔴 这一行是**流式的开关**：`onEvent` 给了，app-host 才会在请求里带 `stream`
    // 并逐片回调。省略它 = 回到"整段回来再显示"（移动端就是这样）。
    ephemeral.write(session.account, { live: EMPTY_LIVE });
    // 本轮的中断句柄：面板「停止」按钮 abort 它；循环在步骤边界消费（见 app-host 注释）。
    const controller = new AbortController();
    abortRef.current = controller;
    const outcome = await requestAssistantTurn(
      {
        text: outgoing,
        // ⚠️ 图只在**第一步**发（循环里每步都会重建 messages，见 app-host 的注释）。
        ...(images.length === 0
          ? {}
          : { images: images.map((image) => ({ mediaType: image.mediaType, base64: image.base64 })) }),
      },
      {
        routing: props.routing,
        consents,
        host,
        getGrants: () =>
          ephemeral.isCurrent() && epoch === controls.epoch && currentAccount() === session.account
            ? assistantGrants()
            : {},
        localize: (key, vars) => t(key as MessageKey, vars),
        executionId: `web:${session.account}:${String(controls.nextId)}`,
        history: prior,
        // 记忆：开关与条目都由壳给，宿主只负责渲染成 prompt 与算披露。
        memory: { enabled: props.memoryEnabled === true, items: memoryItems },
        onMemoryUsed: (items) => {
          usedMemory.splice(
            0,
            usedMemory.length,
            ...items.map((m) => ({ id: m.id, kind: m.kind, text: m.text })),
          );
        },
        // ⚠️ 事件与结果走**同一道闸门**：跨过「新会话」或换了账号之后到的片段
        // 一个都不许画出来（它属于上一段对话，而界面上已经是另一段）。
        onEvent: (event) => {
          if (!ephemeral.isCurrent() || epoch !== controls.epoch || currentAccount() !== session.account) return;
          ephemeral.write(session.account, (previous) => ({
            live: reduceAssistantLive(previous.live, event),
          }));
        },
        signal: controller.signal,
        routed: {
          secretStore: props.secrets,
          healthSeed: health,
          managedTransport: webManagedTransport,
          ...(props.fetchImpl === undefined ? {} : { fetchImpl: props.fetchImpl }),
        },
      },
    );
    abortRef.current = null;
    // 请求可能跨过了「新会话」才回包；它不能结束新会话的运行态，
    // 也不能把旧回答追加到新会话。
    if (!ephemeral.isCurrent() || epoch !== controls.epoch || currentAccount() !== session.account) return;
    // 🔴 熔断状态回写：失败那一次通常正是计数器刚 +1 的时候。
    if (outcome.health !== undefined && props.onHealth !== undefined) props.onHealth(outcome.health);
    setPhase('idle');
    // 这一轮的过程行收进 `items` 里的最终形状（assistant 的 `steps`）之后，
    // 进行中那一份就必须消失 —— 两份同时留着会让同一行在屏幕上出现两次。
    ephemeral.write(session.account, { live: undefined });

    if (!outcome.ok) {
      append({
        role: 'error',
        reason: outcome.reason,
        message: outcome.message,
        cause: outcome.cause,
        endpointUrl: outcome.endpointUrl,
        serverCode: outcome.serverCode,
        outsideFields: outcome.outsideFields,
      });
      return;
    }
    if (outcome.kind === 'proposal') {
      append({ role: 'proposal', text: outcome.text, proposal: outcome.proposal, confirmed: undefined });
      return;
    }
    if (outcome.kind === 'cancelled') {
      // 用户按了「停止」：明确告诉他停在这里，已经发生的步骤照常保留（不谎报"没跑过"）。
      append({ role: 'assistant', text: t('web.ai.chat.stoppedByUser'), steps: outcome.steps, stoppedAt: undefined });
      return;
    }
    if (usedMemory.length > 0) {
      append({ role: 'memory', items: [...usedMemory] });
    }
    append({
      role: 'assistant',
      text: outcome.text,
      steps: outcome.steps,
      stoppedAt: outcome.kind === 'stopped' ? outcome.limit : undefined,
      ...('cards' in outcome && outcome.cards !== undefined ? { cards: outcome.cards } : {}),
    });
  }

  function send(): void {
    // 发送按钮的 disabled 只覆盖真实点击；Enter 和同一轮的重复事件也必须
    // 经过同一阶段闸门。披露阶段同样不能再追加第二条待发送消息。
    if (controls.phase !== 'idle') return;
    const text = draft.trim();
    // 🔴 只有附件、没有字是**合法的一次提问**（"这张截图/这个文件是什么"）。
    // 原来这里 `if (text === '') return;` 会把那条路整条掐掉。
    if (text === '' && attachments.length === 0) return;
    const local = attachments.length === 0 && !assistantNeedsEgressDisclosure(text);
    if (!local && access.kind !== 'ready' && access.kind !== 'consent') {
      setIssue(access.kind);
      return;
    }
    setIssue(undefined);
    const previews = new WeakMap<ChatAttachment, string>();
    const metadata = attachments.map((item): ChatAttachment => {
      const file = { kind: item.kind, name: item.name, bytes: item.bytes };
      if (item.kind === 'image') previews.set(file, `data:${item.mediaType};base64,${item.base64}`);
      return file;
    });
    if (images.length) ephemeral.write(session.account, { previews });
    append({ role: 'user', text, ...(metadata.length ? { attachments: metadata } : {}) });
    setDraft('');
    if (local) {
      void turn(text, [], true);
    } else if (access.kind === 'ready') {
      void turn(text, access.consents);
    } else if (access.kind === 'consent') {
      setPending(text);
      setPhase('disclose');
    }
  }

  function cancelDisclosure(): void {
    if (controls.phase !== 'disclose') return;
    setDraft(pending ?? '');
    setItems((previous) => previous.slice(0, -1));
    setPending(undefined);
    setPhase('idle');
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  function confirmDisclosure(): void {
    if (controls.phase !== 'disclose' || pending === undefined || access.kind !== 'consent') return;
    if (currentAccount() !== session.account) return;
    if (props.onConsent) props.onConsent(access.consents);
    else ephemeral.write(session.account, { approved: access.consents });
    setDisclosed(true);
    setPending(undefined);
    void turn(pending, access.consents);
  }

  async function confirm(item: ChatItem & { role: 'proposal' }): Promise<void> {
    if (controls.confirming || controls.phase !== 'idle' || item.expired || item.confirmed) return;
    controls.confirming = true;
    const epoch = controls.epoch;
    try {
      const result = await confirmAiToolProposal(host, item.proposal, {
        getGrants: () =>
          ephemeral.isCurrent() && epoch === controls.epoch && currentAccount() === session.account
            ? assistantGrants() : {},
      });
      if (!ephemeral.isCurrent() || epoch !== controls.epoch || currentAccount() !== session.account) return;
      if (result.ok) {
        setItems((previous) => previous.map((x) => (x === item ? { ...x, confirmed: result } : x)));
        const next = { ...confirmationErrors };
        delete next[item.id];
        setConfirmationErrors(next);
      } else {
        setConfirmationErrors({ ...confirmationErrors, [item.id]: result.message });
      }
    } finally {
      controls.confirming = false;
    }
  }

  function newSession(): void {
    // `requestAssistantTurn` 没有贯穿整个 app-host 管道的取消协议；运行中切走
    // 只会隐藏旧结果，不能阻止低风险写入落库。因此必须等这一轮结束后再开新会话。
    if (controls.phase === 'running') return;
    controls.epoch += 1;
    setHistoryOpen(false);
    requestAnimationFrame(() => composerRef.current?.focus());
    setItems([]);
    ephemeral.write(session.account, { previews: new WeakMap() });
    setConfirmationErrors({});
    setHarnessUndo(null);
    setDisclosed(false);
    setAttachments([]);
    setIssue(undefined);
    setPending(undefined);
    setPhase('idle');
    // ⚠️ 这里**不**再单独调 `clearAssistantHistory`：`setItems([])` 之后
    // 那个落盘 effect 就会删（判据是 `items.length === 0`）。
    // 原来这里多写了一次，变异验证把它照出来了：摘掉那次调用 ⇒ 0 红。
    // 留着它的代价不是行为差异，是"下一个读代码的人以为删盘有两条路，
    // 于是要改语义时只改一处"。
  }

  const HeadingTag = props.expanded === true ? 'h1' : 'h2';

  /** A 原型底栏的「@」：在光标处插入一个 @，随即触发提及候选。 */
  function insertMention(): void {
    const el = composerRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    setDraft(`${draft.slice(0, start)}@${draft.slice(end)}`);
    setMentionClosed(false);
    setMentionIndex(0);
    setCaret(start + 1);
    requestAnimationFrame(() => {
      const box = composerRef.current;
      box?.focus();
      box?.setSelectionRange(start + 1, start + 1);
    });
  }

  // 侧栏拖宽、切到整页、取消授权恢复草稿时都重新按实际换行测高。
  useLayoutEffect(() => {
    const input = composerRef.current;
    if (!input) return;
    let width = input.clientWidth;
    const fit = () => {
      const scroll = input.scrollTop;
      input.style.height = 'auto';
      input.style.height = input.scrollHeight + 'px';
      input.scrollTop = scroll;
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (width === input.clientWidth) return;
      width = input.clientWidth;
      fit();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [draft, hasConversation, phase]);

  const composer = (
    /*
      🔴 `data-heyta-chat-root` 是**粘贴归属判据**（见 `ImageAttach` 的 `pasteScope`）：
      文档级 paste 监听靠它区分"在对话输入框里粘贴"与"在搜索框里粘贴"。
      没有它，贴图会在别处把用户的图片吃掉。
    */
    <div className="ht-ai__attach-stack" data-heyta-chat-root="">
      {issue !== undefined && issue === access.kind && (
        <div className="ht-ai__actions" role="status" data-testid="ai-assistant-no-target">
          {issue === 'sign-in' ? (
            <Button tone="primary" onClick={props.onSignIn}>{t('common.auth.form.signIn')}</Button>
          ) : (
            <span>{t(issue === 'image-unavailable' ? 'web.ai.chat.imageUnavailable'
              : issue === 'disabled' ? 'web.ai.chat.disabled' : 'web.ai.chat.unavailable')}</span>
          )}
        </div>
      )}
      <MentionPicker
        candidates={mentionList}
        activeIndex={mentionIndex}
        onPick={pickMention}
        onHover={setMentionIndex}
      />
      <div className="ht-ai__composer">
        {attach.strip}
        <MentionChips segments={mentionSegmentsOfDraft} resolve={lookupMention} />
        <textarea
          ref={composerRef}
          className="ht-ai__input"
          aria-label={t('web.ai.chat.inputAria')}
          placeholder={t('web.ai.chat.placeholder')}
          value={draft}
          rows={1}
          data-testid="ai-assistant-input"
          onChange={(e) => {
            setIssue(undefined);
            setDraft(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setMentionClosed(false);
            setMentionIndex(0);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={(e) => {
            /**
             * 🔴 候选打开时，方向键 / Enter / Esc 属于**候选**，不属于输入框。
             * 这一层不与 `MentionPicker` 分工：键盘判断只能有一处，
             * 拆到两个组件的直接后果是"按 Enter 既选中候选又发送了消息"。
             */
            if (e.nativeEvent.isComposing) return;
            if (mentionList.length > 0) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setMentionIndex((index) => (index + 1) % mentionList.length);
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setMentionIndex((index) => (index - 1 + mentionList.length) % mentionList.length);
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                const candidate = mentionList[mentionIndex];
                if (candidate !== undefined) pickMention(candidate);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setMentionClosed(true);
                return;
              }
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="ht-ai__toolbar">
          <span className="ht-ai__composer-action">{attach.picker}</span>
          <button
            type="button"
            className="ht-ai__composer-mention"
            data-testid="ai-assistant-mention"
            aria-label={t('web.ai.chat.mentionAria')}
            title={t('web.ai.chat.mentionAria')}
            onClick={insertMention}
          >
            <AtSign size={ICON_SIZE.sm} aria-hidden="true" />
          </button>
          {phase !== 'running' && (
            <Button
              tone="primary"
              className="ht-ai__send-button"
              aria-label={t('web.ai.chat.send')}
              data-testid="ai-assistant-send-button"
              onClick={send}
              disabled={draft.trim() === '' && attachments.length === 0}
            >
              <ArrowUp size={ICON_SIZE.md} aria-hidden="true" />
              <span className="sr-only">{t('web.ai.chat.send')}</span>
            </Button>
          )}
          {phase === 'running' && (
            <Button
              tone="secondary"
              className="ht-ai__send-button"
              aria-label={t('web.ai.chat.stop')}
              data-testid="ai-assistant-stop"
              onClick={() => abortRef.current?.abort()}
            >
              <Square size={ICON_SIZE.xs} fill="currentColor" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    // 🔴 块级面板用 `.ht-ai-panel`（`.ht-ai` 是行内小件的 `inline-flex`，
    //    误用过一次：标题/说明/输入行被摆成一行）。
    <section className="ht-ai-panel" data-testid="ai-assistant" data-history-open={historyOpen ? 'true' : undefined}>
      <div className="ht-ai__workspace" onKeyDown={(event) => {
        if (event.key === 'Escape' && historyOpen) {
          event.stopPropagation();
          closeHistory();
        }
      }}>
        <aside id="ai-assistant-history" className="ht-ai__history" data-testid="ai-assistant-history" aria-label={t('web.ai.chat.history.title')}>
          <div className="ht-ai__history-head">
            <span className="ht-ai__history-title ht-type-caption">{t('web.ai.chat.history.title')}</span>
            <Button
              tone="ghost"
              className="ht-ai__history-new"
              data-testid="ai-assistant-new-session"
              onClick={newSession}
              disabled={phase === 'running'}
            >
              {t('web.ai.chat.newSession')}
            </Button>
            <Button
              ref={historyCloseRef}
              tone="ghost"
              className="ht-ai__history-close"
              aria-label={t('web.ai.chat.history.close')}
              data-testid="ai-assistant-history-close"
              onClick={closeHistory}
            >
              <X size={ICON_SIZE.xs} aria-hidden="true" />
            </Button>
          </div>
          <div className="ht-ai__history-group">
            <span className="ht-ai__history-group-label ht-type-caption">{t('web.ai.chat.history.today')}</span>
            {items.length > 0 ? (
              <button type="button" className="ht-ai__history-item ht-ai__history-item--active" aria-current="page" onClick={closeHistory}>
                <span>{sessionLabel}</span>
              </button>
            ) : (
              /*
                收编进**那一个**空态实现（`check-empty-state` 的断言 C / 判据 3）。
                🔴 用 `line` 档而不是 `section`：这一行住在 `caption` 的分组标签
                下面，而 `section` 的标题是 `row-title` + `foreground` —— 占位行
                比分组标签还重就是层级倒置。原来那行手写的 `<p>` 正是这种"每个
                视图各自回答一次 hint 要不要画"的形状（`EmptyState.tsx` 文件头
                记的就是这一类事故）。
              */
              <HeytaUiProvider>
                <EmptyState size="line" title={t('web.ai.chat.history.empty')} />
              </HeytaUiProvider>
            )}
          </div>
        </aside>

        <div className="ht-ai__main">
          <header className="ht-ai__header">
            <div className="ht-ai__heading">
              <AssistantIcon size={ICON_SIZE.sm} aria-hidden="true" />
              <HeadingTag className="ht-ai__title ht-type-section-title">{t('web.ai.chat.title')}</HeadingTag>
            </div>
            <div className="ht-ai__header-actions">
              <Button
                tone="ghost"
                className="ht-ai__history-toggle"
                aria-expanded={historyOpen}
                aria-controls="ai-assistant-history"
                data-testid="ai-assistant-history-toggle"
                ref={historyToggleRef}
                onClick={() => setHistoryOpen((open) => !open)}
              >
                {historyOpen ? t('web.ai.chat.history.close') : t('web.ai.chat.history.open')}
              </Button>
              {props.onToggleExpanded !== undefined && (
                <Button
                  tone="ghost"
                  className="ht-ai__expand"
                  aria-label={props.expanded === true ? t('web.ai.chat.collapse') : t('web.ai.chat.expand')}
                  aria-expanded={props.expanded === true}
                  data-testid="ai-assistant-expand"
                  onClick={props.onToggleExpanded}
                >
                  {props.expanded === true ? (
                    <Minimize2 size={ICON_SIZE.xs} aria-hidden="true" />
                  ) : (
                    <Maximize2 size={ICON_SIZE.xs} aria-hidden="true" />
                  )}
                </Button>
              )}
              {props.onClose !== undefined && (
                <Button
                  tone="ghost"
                  aria-label={t('web.ai.action.close')}
                  data-testid="ai-assistant-close"
                  onClick={props.onClose}
                >
                  <X size={ICON_SIZE.xs} aria-hidden="true" />
                </Button>
              )}
            </div>
          </header>
      <div className={`ht-ai__chat-body ${!hasConversation ? 'ht-ai__chat-body--welcome' : ''}`}>
      {!hasConversation && <div className="ht-ai__welcome" data-testid="ai-assistant-welcome">
        {/* 空态呼吁：一句行动号召 + 几枚建议芯片（点一下把整句填进输入框）。
            文案/样式都走既有 i18n 与 `.ht-ai__greeting`/`.ht-ai__suggestion`，不新增裸值。 */}
        <div className="ht-ai__greeting" data-testid="ai-assistant-greeting">
          <p className="ht-ai__greeting-title">{t('web.ai.chat.welcome.title')}</p>
        </div>
        <div className="ht-ai__suggestions" data-testid="ai-assistant-suggestions">
          {SUGGESTION_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              className="ht-ai__suggestion"
              data-testid={`ai-assistant-suggestion-${key}`}
              onClick={() => {
                setDraft(t(`web.ai.chat.suggestion.${key}` as MessageKey));
                requestAnimationFrame(() => composerRef.current?.focus());
              }}
            >
              {t(`web.ai.chat.suggestion.${key}.label` as MessageKey)}
            </button>
          ))}
        </div>
        {composer}
      </div>}

      {hasConversation && <div ref={conversationRef} className="ht-ai__conversation" data-testid="ai-assistant-conversation">
        <ul
          className="ht-ai__items ht-ai__items--chat"
          data-testid="ai-assistant-transcript"
        >
          {items.map((item, index) => {
            // 同一轮对话里，助手正文紧跟着待确认提案卡时，只在末尾收口处挂一次法定标识，
            // 避免连续两块各自铺一条「AI 生成合成内容」把界面打碎。
            const undo = index === items.length - 1 ? undoButton : null;
            const suppressMiddleLabel = item.role === 'assistant' && items[index + 1]?.role === 'proposal';
            return (
            <li
              key={item.id}
              // 🔴 `--user` / `--assistant` 是"谁说的"的唯一视觉承载（见
              //    `ai-panels.css` 里那一段）。漏掉修饰类 = 界面回到
              //    "一列输出"，而断言不会红 —— 所以它钉在面板 spec 里。
              className={`ht-ai__item ht-ai__item--${item.role}`}
              data-testid={`ai-chat-${item.role}`}
            >
              {item.role === 'user' && (
                <>
                  <div className="ht-ai__user-msg">
                    {item.attachments !== undefined && item.attachments.length > 0 && (
                      <ul className="ht-ai__user-attachments" data-testid="ai-chat-user-attachments">
                        {item.attachments.map((attachment, attachmentIndex) => (
                          <li
                            key={`${attachment.kind}-${attachment.name}-${String(attachmentIndex)}`}
                            className="ht-ai__user-attachment"
                            data-kind={attachment.kind}
                          >
                            {ephemeral.value.previews.has(attachment) ? (
                              <img className="ht-ai__sent-image" src={ephemeral.value.previews.get(attachment)}
                                alt={t('web.ai.attach.imageName')} />
                            ) : (
                              <>
                                {attachment.kind === 'image' ? <ImageIcon size={ICON_SIZE.sm} aria-hidden="true" />
                                  : <FileKindIcon name={attachment.name} />}
                                <span className="ht-ai__user-attachment-name" title={attachment.name}>
                                  {attachment.kind === 'image' ? t('web.ai.attach.imageName') : attachment.name}
                                </span>
                              </>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {item.text !== '' && <span>{item.text}</span>}
                  </div>
                </>
              )}

              {item.role === 'assistant' && (
                <>
                  <div className="ht-ai__msg-body">
                    {/*
                      🔴 过程在答案**上面**：先说"我做了什么"，再说"结论是什么"。
                      反过来（答案在上、过程在下）会让那几行读起来像脚注，
                      而它们恰恰是用户判断"这个结论可不可信"的依据。
                    */}
                    <ChatSteps steps={item.steps} durationMs={item.durationMs} t={t} locale={locale} />
                    {item.imported ? (
                      <section className="ht-ai__receipt" data-testid="ai-chat-import" aria-label={item.text}>
                        <div className="ht-ai__receipt-head">
                          <Check size={ICON_SIZE.sm} aria-hidden="true" />
                          <strong>{t('web.ai.chat.importDone')}</strong>
                          {undo}
                        </div>
                        <dl>
                          {([
                            ['task', ListChecks, item.imported.tasks],
                            ['event', CalendarDays, item.imported.meetings],
                            ['reminder', Bell, item.imported.reminders],
                          ] as const).map(([kind, Icon, count]) => count > 0 && (
                            <div key={kind}>
                              <dt><Icon size={ICON_SIZE.sm} aria-hidden="true" />{t(`web.ai.toolNoun.${kind}`)}</dt>
                              <dd>{count}</dd>
                            </div>
                          ))}
                        </dl>
                        {item.imported.truncated && <p>{t('web.ai.chat.screenClipped')}</p>}
                      </section>
                    ) : (
                      <MarkdownMessage
                        text={item.text}
                        className="ht-ai__assistant-text"
                        testId="ai-chat-assistant-text"
                      />
                    )}
                    {item.cards !== undefined && item.cards.length > 0 && (
                      <div className="ht-ai__cards" data-testid="ai-chat-cards">
                        {item.cards.map((card, cardIndex) => (
                          <ResultCard key={`${card.tool}-${String(cardIndex)}`} card={card} />
                        ))}
                      </div>
                    )}
                    {!suppressMiddleLabel && (
                      <div className="ht-ai__message-meta">
                        <AiGeneratedLabel
                          label={t('common.ai.generatedLabel')}
                          testID={`ai-chat-generated-${String(item.id)}`}
                        />
                        {!item.imported && undo}
                      </div>
                    )}
                    {item.stoppedAt !== undefined && (
                      <p className="ht-ai__note" data-testid="ai-chat-stopped">
                        {t('web.ai.chat.stoppedLead')}
                        {item.stoppedAt}
                      </p>
                    )}
                  </div>
                </>
              )}

              {item.role === 'memory' && (
                <details className="ht-ai__memory" data-testid="ai-chat-memory">
                  <summary>{t('web.ai.chat.memory', { n: item.items.length })}</summary>
                  <ul>
                    {item.items.map((m) => (
                      <li key={m.id}>{m.text}</li>
                    ))}
                  </ul>
                </details>
              )}

              {item.role === 'proposal' && (
                <>
                  <ProposalCard
                    item={item}
                    onConfirm={() => confirm(item)}
                    onDismiss={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                    confirmationError={confirmationErrors[item.id]}
                    change={assistantChange(item.proposal, entities)}
                    disabled={phase !== 'idle'}
                  />
                  {/* 🔴 标识在提案卡**下方**：备案材料写的是"七类 AI 产出文本的下方"，
                      2026-10-21 自核时发现这一处原来在上面（材料没错，代码错了）。 */}
                  <div className="ht-ai__message-meta">
                    <AiGeneratedLabel
                      label={t('common.ai.generatedLabel')}
                      testID={`ai-chat-generated-${String(item.id)}`}
                    />
                    {undo}
                  </div>
                </>
              )}

              {item.role === 'error' && (
                <ChatFailure
                  reason={item.reason}
                  message={item.message}
                  cause={item.cause}
                  endpointUrl={item.endpointUrl}
                  serverCode={item.serverCode}
                  outsideFields={item.outsideFields}
                  onOpenSettings={onOpenSettings}
                />
              )}
            </li>
            );
          })}
          {/*
            🔴 进行中的那一轮**是列表的最后一个 item**，不是"另一个区块"：
            它在屏幕上必须与最终那条回答占同一个位置，否则一轮结束时
            会先"跳走"再"出现"，而用户刚读完的正是被跳走的那段。
          */}
          {live !== undefined && (
            <li
              className="ht-ai__item ht-ai__item--assistant"
              data-testid="ai-chat-live"
              aria-live="polite"
            >
              <div className="ht-ai__msg-body">
              {(live.reasoning !== '' || live.rows.length > 0) && (
                <LiveTraceGroup reasoning={live.reasoning} rows={live.rows} t={t} />
              )}
              {/*
                🔴 显示的是 `revealedText`（逐字揭示的进度），**判断**用的是
                `live.text`（已到达的内容）。两者分开是刻意的：

                  · 显示要慢 —— 那是动效；
                  · 判断要快 —— "该不该挂法定标识"不该等动画追上。

                ⚠️ 但标识本身必须等**至少有一个字画出来**才挂：一个只有
                "AI 生成合成内容"悬浮在空气泡里的瞬间，比晚 30ms 挂上更难看。
                所以条件是 `revealedText !== ''`，而不是 `live.text !== ''`。
                代价说清楚：从流开始到第一个字画出（最长 ~5ms，
                见 `REVEAL_DEFAULTS.maxCharIntervalMs`）这一瞬，屏上是空的 ——
                那与"还没开始回话"在视觉上无从区分，也正是 `ai-assistant-waiting`
                那一行还在的原因（它的条件用的是 `live.text`）。
              */}
              {revealedText !== '' && (
                <>
                  <MarkdownMessage text={revealedText} testId="ai-chat-live-text" />
                  {/*
                    🔴 光标只在**流还没结束**时出现。
                    结束了还留着会让用户以为还在生成 —— 那比没有光标更糟。

                    ⚠️ 判据用 `live.text`（已到达的内容与目标是否相等）而不是
                    `revealedText`：揭示才追平的那一瞬内容其实早到了，
                    此时该收的是"还在生成"这个**事实**，不是"动画演完了"。
                    两者在正常速度下只差几十毫秒，但语义必须选对。

                    字号传 `font-size.sm`（14）—— 与 `.ht-ai__panel` 的
                    `font-size: var(--ht-font-size-sm)` 同档，
                    两边必须一致，否则光标会比它旁边的字高或矮。
                  */}
                  {live !== undefined && revealedText !== live.text && (
                    <StreamCaret
                      testID="ai-chat-caret"
                      fontSize={tokens['font-size.sm']}
                    />
                  )}
                  {/*
                    🔴 法定标识在**流式的每一刻**都要在：这段字是模型生成的，
                    而"它生成完了没有"不是用户能判断的事。只在收尾才挂上，
                    等于在最先被看到的那几秒里让一段合成文本长得像用户自己写的。
                  */}
                  <AiGeneratedLabel
                    label={t('common.ai.generatedLabel')}
                    testID="ai-chat-generated-live"
                  />
                </>
              )}
              </div>
            </li>
          )}
        </ul>

      {phase === 'disclose' && (
        <section className="ht-ai__approval" role="dialog" aria-label={t('web.ai.chat.disclosureHeading')} data-testid="ai-assistant-disclosure">
          <p>{access.kind === 'consent'
            ? t('web.ai.chat.disclosureLead', { service: access.label })
            : t('web.ai.chat.unavailable')}</p>
          <div className="ht-ai__actions">
            <Button tone="ghost" data-testid="ai-assistant-disclosure-close" onClick={cancelDisclosure}>
              {t('web.ai.action.cancel')}
            </Button>
            {access.kind === 'consent' && (
              <Button tone="primary" data-testid="ai-assistant-send" onClick={confirmDisclosure}>
                {t('web.ai.chat.agree')}
              </Button>
            )}
          </div>
        </section>
      )}

      {/* ⚠️ 这个 testid 是给判据用的，不是装饰：`ai-assistant-remount.spec.tsx`
          要靠它区分"请求还在飞"与"阶段被重挂载归零"—— 发送键在两种情况下都是禁用的
          （草稿已被清空），所以拿它当判据会一条都测不出来。 */}
      {phase === 'running' && (live === undefined || live.text === '') && (
        <p className="ht-ai__note" data-testid="ai-assistant-waiting">
          {harnessPreparing ? t('web.ai.chat.preparingTool') : t('web.ai.loading.waiting')}
          {/*
            🔴 三个点是**装饰**，所以整块标 `aria-hidden`。

            理由："有没有在动"对看得见的用户是"它还活着吗"的唯一线索
            （一行静止文字与一行卡死文字在屏上完全一样），但读屏用户拿不到
            这个线索、也不需要它 —— 对他们来说那几个点是三个没有名字的空元素，
            念出来只会是噪音。文案本身（"正在等待…"）才是给读屏的信息。

            ⚠️ 因此 `.ht-ai__typing` 的 `<i>` **不承载任何语义**：
            没有内容、没有 testid、不参与断言。判据挂在文案那一行
            （`ai-assistant-waiting`，已有测试在用）。
          */}
          {!harnessPreparing && (
            <span className="ht-ai__typing" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
        </p>
      )}

      </div>}

      {hasConversation && phase !== 'disclose' && composer}
      </div>

        </div>
      </div>
    </section>
  );
}

/** 一步（跑完的或正在跑的）在界面上那一行的形状。 */
function toTraceRow(step: AssistantStep): LiveRow {
  return {
    tool: step.tool,
    kind: step.kind,
    ok: step.ok,
    ...(step.note === undefined ? {} : { note: step.note }),
  };
}

/**
 * 一行过程。**动词由状态决定，而不是由工具名决定** ——
 * 这样界面永远说得出"这一步现在是什么状态"，而不是等它结束才知道。
 */
function traceVerb(row: LiveRow, t: I18nValue['t']): string {
  if (row.ok === undefined) {
    return t(row.kind === 'write' ? 'web.ai.chat.step.preparing' : 'web.ai.chat.step.reading');
  }
  if (!row.ok) {
    return t(row.kind === 'write' ? 'web.ai.chat.step.writeFailed' : 'web.ai.chat.step.readFailed');
  }
  return t(row.kind === 'write' ? 'web.ai.chat.step.written' : 'web.ai.chat.step.read');
}

/**
 * 「一行 + 一个可展开的正文」的**开合行为**（`ReasoningRow` 与 `TraceRows` 共用）。
 *
 * ── 为什么抽出来，而不是第二份手抄（2026-11-10）
 *
 * 本仓有**实测事故**记在案：`packages/ui/src/ai/model.ts` 的文件头写着
 * 「同一个组件被抄 5 份，其中第 5 份漂移了 —— 漏了回退链与 E2EE 警告，
 * **而没有任何测试会红**」。这里的开合行为恰好是那种"抄第二份时最容易漏一条"的东西：
 * 它由**四个**必须同时在位的细节组成（`open` 常驻、`preventDefault`、
 * `aria-expanded`、键盘的 Enter/Space），漏掉任何一个都不会有测试变红，
 * 而症状是"点了没反应"或"读屏读不出展开状态"。
 *
 * 🔴 但**只共享行为，不共享 class**：两处的语义与归属不同（思考行是**一个**展开器，
 * 步骤行是**列表里的一行**、且存在"没有 note 就完全不套 `<details>`"的第三态）。
 * 套同一套 class 会让改一处的视觉必然波及另一处 —— 所以 class 由调用方传进来。
 *
 * ── 键盘：`Enter` 与 `Space` **不一样**（逐帧实测，与 `d4160864` 的说法不同）
 *
 * Chromium 156 实测，`<summary>` 上的真实按键事件序列（已核对 `document.activeElement`
 * 与事件 `target`，排除"焦点没进去"的假阴性）：
 *
 * | 按键 | 实测事件序列 |
 * |---|---|
 * | `Enter` | `keydown:Enter@summary → keyup:Enter` —— 🔴 **没有 click** |
 * | `Space` | `keydown:Space@summary → keyup:Space → click@summary` |
 *
 * ⇒ `d4160864` 注释里"Enter 与 Space 都会合成一次 click"对 **Space 成立、对 Enter 不成立**。
 * 只挂 `onClick` 会让**键盘 Enter 完全失去开合能力**（鼠标、触摸、读屏、Space 都还在，
 * 所以这个缺口很不容易被手工发现）。因此这里**显式补 `Enter` 的 `keydown` 分支**。
 *
 * ⚠️ `Space` 只走 `click` 那一支（不额外处理 `keydown`）：否则一次 Space 会开合两次、
 * 视觉上等于没动 —— 这是"补键盘"时最容易引入的回归。
 */
function useRowCollapse(initialCollapsed = true): {
  /** true = 视觉收起。 */
  collapsed: boolean;
  /** 切换折叠状态。 */
  toggle: () => void;
  /** 挂到 `summary` 的 `onClick`。 */
  onSummaryClick: (event: React.MouseEvent<HTMLElement>) => void;
  /** 挂到 `summary` 的 `onKeyDown`（只补 Enter，见上面那张实测表）。 */
  onSummaryKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
} {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const toggle = useCallback(() => {
    setCollapsed((prev) => !prev);
  }, []);
  return {
    collapsed,
    toggle,
    onSummaryClick: (event) => {
      // 拦掉原生开合（它会**同步**把子树移出渲染，收起就没有可插值的端点）。
      event.preventDefault();
      toggle();
    },
    onSummaryKeyDown: (event) => {
      // 🔴 只处理 Enter：Space 已经由浏览器合成 `click` 走上去了。
      if (event.key !== 'Enter') return;
      event.preventDefault();
      toggle();
    },
  };
}

/**
 * 过程开关里的一段：一行一步，**默认收起**。
 *
 * 🔴 收起的理由不是"省地方"，是**默认视图要说的是"我在做什么"，不是"我读了什么"**：
 * 展开的内容是工具层给的原文（可能很长、可能是英文），它属于"要看的时候再看"。
 *
 * ⚠️ 没有 `note` 的行**不套 `<details>`**：一个点了什么都看不到的展开器
 * 比没有更糟（用户会以为界面坏了）。
 *
 * ── 高度动画（2026-11-10，与 `ReasoningRow` 同一套做法）
 *
 * `grid-template-rows: 0fr → 1fr`，由布局引擎每帧算真实高度 ⇒
 * 不写死 `max-height`、不需要 JS 测高。逐帧实测见 `ai-panels.css`
 * `.ht-ai__trace-collapse` 上面那段。
 *
 * 🔴 这里额外多一个理由：**流式期间 `note` 是整行被替换的**。
 * `reduceAssistantLive` 的 `tool-finished` 换掉同名那一行的对象，而下标不变 ⇒
 * React 按 `key={tool#index}` 复用同一个 DOM 节点。若用 JS 测高（`scrollHeight`
 * 注入 `max-height`），一次替换就落进"量完到下一帧之间内容变了"的窗口。
 * 实测「已展开的行 + note 整段替换」：高度 `17px → 238px`、
 * `scrollHeight === clientHeight`（不裁字）、class 不变（不自己弹回）。
 *
 * ⚠️ 状态放在**每行自己的组件**里（不是 `TraceRows` 里的一份）：一份状态会让
 * 点任意一行时**所有行一起开合**。
 */
/** 过程时间线上的单个工具步骤节点。 */
/** 工具 id → 对象名词的文案 key（过程行去掉 `list_tasks` 这类内部名，显示人话对象）。 */
function toolNounKey(tool: string): MessageKey {
  const id = tool.toLowerCase();
  if (id.includes('subtask')) return 'web.ai.toolNoun.subtask';
  if (id.includes('assignee')) return 'web.ai.toolNoun.assignee';
  if (id.includes('estimate')) return 'web.ai.toolNoun.estimate';
  if (id.includes('task')) return 'web.ai.toolNoun.task';
  if (id.includes('project')) return 'web.ai.toolNoun.project';
  if (id.includes('tag')) return 'web.ai.toolNoun.tag';
  if (id.includes('event')) return 'web.ai.toolNoun.event';
  if (id.includes('habit')) return 'web.ai.toolNoun.habit';
  if (id.includes('note')) return 'web.ai.toolNoun.note';
  if (id.includes('reminder')) return 'web.ai.toolNoun.reminder';
  if (id.includes('focus')) return 'web.ai.toolNoun.focus';
  if (id.includes('comment')) return 'web.ai.toolNoun.comment';
  if (id.includes('attachment')) return 'web.ai.toolNoun.attachment';
  if (id.includes('skill')) return 'web.ai.toolNoun.skill';
  if (id.includes('memory')) return 'web.ai.toolNoun.memory';
  return 'web.ai.toolNoun.generic';
}

function TraceRow(props: { row: LiveRow; t: I18nValue['t'] }): React.JSX.Element {
  const { row, t } = props;
  // 读成功/进行中 → 「已读取任务」；失败或写 → 只保留动词（不硬拼名词，免得「读取失败任务」）。
  const verb = traceVerb(row, t);
  const label =
    row.kind === 'read' && row.ok !== false ? `${verb}${t(toolNounKey(row.tool))}` : verb;
  const { collapsed, toggle } = useRowCollapse();

  const icon =
    row.ok === false ? (
      <AlertTriangle size={ICON_SIZE.xs} className="ht-ai__node-icon ht-ai__node-icon--warn" />
    ) : (
      <Braces size={ICON_SIZE.xs} className="ht-ai__node-icon" />
    );

  return (
    <>
      <span className="ht-ai__node-rail" aria-hidden="true">
        {icon}
      </span>
      <div className="ht-ai__node-body">
        <p className="ht-ai__step-line" data-testid={`ai-chat-step-${row.tool}`} title={row.tool}>
          {label}
        </p>
        {row.note !== undefined && (
          <>
            <div
              className={
                collapsed
                  ? 'ht-ai__trace-collapse'
                  : 'ht-ai__trace-collapse ht-ai__trace-collapse--open'
              }
            >
              <p className="ht-ai__note ht-ai__step-note">{row.note}</p>
            </div>
            <button
              type="button"
              className="ht-ai__more-pill"
              aria-expanded={!collapsed}
              onClick={toggle}
            >
              {t(collapsed ? 'web.ai.chat.viewMore' : 'web.ai.chat.collapseDetail')}
            </button>
          </>
        )}
      </div>
    </>
  );
}

function TraceRows(props: {
  rows: readonly LiveRow[];
  t: I18nValue['t'];
  live?: boolean;
}): React.JSX.Element | null {
  const { t } = props;
  if (props.rows.length === 0) return null;
  return (
    <ul
      className="ht-ai__steps"
      data-testid={props.live === true ? 'ai-chat-live-steps' : 'ai-chat-steps'}
    >
      {props.rows.map((row, index) => (
        <li key={`${row.tool}#${String(index)}`} className="ht-ai__step ht-ai__timeline-node">
          <TraceRow row={row} t={t} />
        </li>
      ))}
    </ul>
  );
}

/**
 * 思考那一行：**与答案分开**，而且默认只露第一行。
 *
 * 模型想什么不是答案：把它和正文混在一起，用户会把推测当成结论读。
 * 展开能看全，收起时那半句足够判断"它有没有在瞎想"。
 *
 * ── 展开/收起的高度动画（2026-11-10）
 *
 * 🔴 高度由**布局引擎实测**，不写死 `max-height`。
 * 判据：`docs/research/ai-chat-motion-source-study.md` §3.3 —— antd/x 的
 * `initCollapseMotion` 用 `node.scrollHeight` 注入真实高度，全仓零处写死
 * `max-height`。两条路拿到的是同一件事（真实高度、无魔数），这里选 CSS 的那条：
 *
 *   · `0fr → 1fr` 每帧由布局引擎算 ⇒ 不需要 JS 测高、不需要 resize/ResizeObserver
 *     重测，也没有"量完到下一帧之间内容变了导致高度算错"的那个窗口
 *     （思考文本是**流式追加**的，那个窗口在这里是常态而不是边界情况）；
 *   · `grid-template-rows` 是 2017 年起的广泛可用特性，而 Vite 默认
 *     `build.target` 是 `chrome107/safari16`，恰好**够不到**原生那条路
 *     （`::details-content` + `interpolate-size` + `allow-discrete`：
 *     Chrome 131 / Safari 18.4，Baseline 2025）。
 *
 * 🔴 为什么必须自己接管开合（不能只靠 CSS 的 `[open]`）—— 全部逐帧实测
 *
 *   最直觉的写法 `details[open] > .c { grid-template-rows: 1fr }` 实测
 *   **只有展开会动、收起是瞬跳**（Chromium 143，纯 DOM 两臂对照）：
 *
 *     · 靠 `[open]` 触发：收起帧 `72 72 72 72 … 72`，终值仍是 72 ❌
 *     · 靠元素自己的 class 触发：收起帧 `72 68 64 60 … 0` ✅
 *
 *   原因：`[open]` 一摘掉，UA 样式就**同步**把整棵子树移出渲染
 *   （这正是原生方案要 `content-visibility … allow-discrete` 的原因，
 *   而它够不到我们的 `chrome107/safari16` 目标）。
 *   子树不参与布局 ⇒ 没有可插值的端点 ⇒ 过渡被整个跳过。
 *   补充实测：即使在 `toggle` 回调里**同步**加 class（那一刻量到子树还在、
 *   高度仍是 72），后续帧也照样纹丝不动 —— 说明 UA 在派发 `toggle` 前
 *   就已经把子树判出渲染了，来不及救。
 *
 *   ⇒ 所以 `<details>` 常驻 `open`，由我们自己接管开合。
 *
 * 🔴 接管点选在 `summary` 的 `click`，**不是** `toggle`：实测（Chromium 143）
 *   一次点击会派发**两发** `toggle`（`open:true` 然后 `open:false`），
 *   而且"收起态"与"浏览器内部的 open"永远对不上，靠 `toggle` 推断用户意图
 *   会出现"点一次之后每次都当成展开"的死结（试过 4 种闸门写法，全部卡住）。
 *
 *   `preventDefault()` 掉 `summary` 的 click 就干净了，而且**键盘不丢**：
 *   实测 `Enter` 与 `Space` 在 `summary` 上都会合成一次 `click`
 *   （事件序列 `keydown:Enter → click`、`keydown:" " → click`）⇒
 *   一个 `onClick` 同时覆盖鼠标、触摸、键盘与读屏激活。
 *
 * 🔴 代价与补偿（说清楚，不藏）：
 *   · 因为不再真的切换 `open`，读屏靠 `open` 判断的展开状态会失真 ⇒
 *     显式挂 `aria-expanded={!collapsed}` 把它补回来。
 *   · `summary` 在无障碍树里本来就是 button 角色（不是靠 `open` 才有语义），
 *     所以"这是一个可展开的控件"这一点没有丢。
 *   · 缺 JS 时：`open` 常驻 ⇒ 正文直接可见（最差退回"不折叠"，
 *     而不是"点不开"），比改动前更不容易坏。
 *
 * 结构上只加了一层 `.ht-ai__step-collapse` 包住正文：
 *   · 那层 wrapper 是纯布局容器（`<div>`，无 tabindex、无 role、无事件），
 *     不进无障碍树、不参与 tab 顺序；
 *   · 🔴 原来那个 `<p class="ht-ai__note">` 仍在这层里、仍是唯一的文本节点，
 *     所以 `data-testid="ai-chat-reasoning"` 的文本内容断言一字不变。
 */
/** 思考过程节点：与工具步骤共用一条竖线时间线，长文本默认裁 3 行渐隐并附带「查看更多」。 */
function ReasoningRow(props: { text: string; t: I18nValue['t'] }): React.JSX.Element {
  const { collapsed, toggle } = useRowCollapse();
  const showToggle = props.text.includes('\n') || props.text.length > 96;
  return (
    <div
      className="ht-ai__timeline-node ht-ai__timeline-node--reasoning"
      data-testid="ai-chat-reasoning"
    >
      <span className="ht-ai__node-rail" aria-hidden="true">
        <Clock size={ICON_SIZE.xs} className="ht-ai__node-icon" />
      </span>
      <div className="ht-ai__node-body">
        <p
          className={
            showToggle && collapsed
              ? 'ht-ai__reasoning-text ht-ai__reasoning-text--clamped'
              : 'ht-ai__reasoning-text'
          }
        >
          {props.text}
        </p>
        {showToggle && (
          <button
            type="button"
            className="ht-ai__more-pill"
            aria-expanded={!collapsed}
            onClick={toggle}
          >
            {props.t(collapsed ? 'web.ai.chat.viewMore' : 'web.ai.chat.collapseDetail')}
          </button>
        )}
      </div>
    </div>
  );
}

/** 流式过程组：默认展开 `调用工具中 ⌄`，实时展示思考与工具调用竖线时间线。 */
function LiveTraceGroup(props: {
  reasoning: string;
  rows: readonly LiveRow[];
  t: I18nValue['t'];
}): React.JSX.Element {
  const { reasoning, rows, t } = props;
  const { collapsed, onSummaryClick, onSummaryKeyDown } = useRowCollapse(false);
  return (
    <details className="ht-ai__trace-group" open>
      <summary
        className="ht-ai__trace-trigger"
        data-testid="ai-chat-live-trace"
        aria-expanded={!collapsed}
        onClick={onSummaryClick}
        onKeyDown={onSummaryKeyDown}
      >
        <span>
          {rows.length > 0 ? t('web.ai.chat.callingTools') : t('web.ai.chat.thinking')}
        </span>
        <ChevronDown
          size={ICON_SIZE.xs}
          className={
            collapsed ? 'ht-ai__trace-chevron' : 'ht-ai__trace-chevron ht-ai__trace-chevron--open'
          }
          aria-hidden="true"
        />
      </summary>
      <div
        className={
          collapsed ? 'ht-ai__trace-collapse' : 'ht-ai__trace-collapse ht-ai__trace-collapse--open'
        }
      >
        <div className="ht-ai__trace-details">
          <div className="ht-ai__timeline">
            {reasoning !== '' && <ReasoningRow text={reasoning} t={t} />}
            <TraceRows rows={rows} t={t} live />
          </div>
        </div>
      </div>
    </details>
  );
}

/**
 * 完成后收敛的过程折叠区：无边框轻文字触发器（`用了 N 步工具 ⌄`），展开呈竖线时间线。
 */
/** 优先级的文案 key —— 复用提案卡同一套词条，不新增第二份。 */
const CARD_PRIORITY_KEY: Readonly<Record<'high' | 'medium' | 'low', MessageKey>> = {
  high: 'web.ai.prioritize.priority.high',
  medium: 'web.ai.prioritize.priority.medium',
  low: 'web.ai.prioritize.priority.low',
};

/** `YYYY-MM-DD` → `MM/DD`（与 WeKnora 结果卡同形）；认不出的形状原样返回。 */
function formatDue(raw: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  return m === null ? raw : `${String(Number(m[2]))}/${String(Number(m[3]))}`;
}

/**
 * 读结果的结构化卡片：勾选 / 标题 / 优先级 / 截止日，对齐 WeKnora 的结果卡表格。
 *
 * 只画**结果里真有**的字段：没有 subtitle 这一档（本地任务不含「清单·状态」），
 * 没有「← 旧日期」（结果卡是只读投影，不知道顺延前的值）——缺就留白，不补假数据。
 */
function ResultCard(props: { card: AssistantDataCard }): React.JSX.Element {
  const { t } = useI18n();
  const { card } = props;
  return (
    <div className="ht-ai__result-card" data-testid="ai-chat-card">
      <div className="ht-ai__result-head">
        <span className="ht-ai__result-head-title">
          <Check size={ICON_SIZE.xs} aria-hidden="true" />
          {t('web.ai.card.resultCount', { n: card.count })}
        </span>
      </div>
      <ul className="ht-ai__result-list">
        {card.items.map((row, index) => (
          <li className="ht-ai__result-row" key={`${card.tool}#${String(index)}`}>
            <span
              className={
                row.done === true
                  ? 'ht-ai__result-check ht-ai__result-check--done'
                  : 'ht-ai__result-check'
              }
              aria-hidden="true"
            >
              {row.done === true && <Check size={ICON_SIZE.xs} />}
            </span>
            <span className="ht-ai__result-title">{row.primary}</span>
            {row.priority !== undefined && (
              <span className={`ht-ai__result-prio ht-ai__result-prio--${row.priority}`}>
                {t(CARD_PRIORITY_KEY[row.priority])}
              </span>
            )}
            {row.due !== undefined && <span className="ht-ai__result-due">{formatDue(row.due)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChatSteps(props: {
  steps: readonly AssistantStep[];
  durationMs?: number;
  t: I18nValue['t'];
  locale: I18nValue['locale'];
}): React.JSX.Element | null {
  const { t, locale } = props;
  const { collapsed, onSummaryClick, onSummaryKeyDown } = useRowCollapse();

  // 🔴 没有步骤就**什么都不画**：一行「没有调用工具」既是假组件，
  // 又把"这轮没做事"伪装成一条过程信息。判据是 `steps.length === 0`。
  if (props.steps.length === 0) return null;

  const failed = props.steps.filter((s) => !s.ok).length;
  return (
    <details className="ht-ai__trace-group" open>
      <summary
        className={
          failed > 0
            ? 'ht-ai__trace-trigger ht-ai__trace-trigger--warn'
            : 'ht-ai__trace-trigger'
        }
        data-testid="ai-chat-trace"
        aria-expanded={!collapsed}
        onClick={onSummaryClick}
        onKeyDown={onSummaryKeyDown}
      >
        {failed > 0 && (
          <AlertTriangle
            size={ICON_SIZE.xs}
            className="ht-ai__trace-trigger-icon"
            aria-hidden="true"
          />
        )}
        <span>
          {t('web.ai.chat.trace', { n: props.steps.length })}
          {props.durationMs !== undefined
            ? ` · ${t('web.ai.chat.traceDuration', { s: (props.durationMs / 1000).toFixed(1) })}`
            : ''}
          {failed > 0 ? ` · ${props.steps.map((s) => s.tool).join(LIST_SEPARATOR[locale])}` : ''}
        </span>
        <ChevronDown
          size={ICON_SIZE.xs}
          className={
            collapsed ? 'ht-ai__trace-chevron' : 'ht-ai__trace-chevron ht-ai__trace-chevron--open'
          }
          aria-hidden="true"
        />
      </summary>
      <div
        className={
          collapsed ? 'ht-ai__trace-collapse' : 'ht-ai__trace-collapse ht-ai__trace-collapse--open'
        }
      >
        <div className="ht-ai__trace-details">
          <div className="ht-ai__timeline">
            <TraceRows rows={props.steps.map(toTraceRow)} t={t} />
          </div>
        </div>
      </div>
    </details>
  );
}

function ProposalCard(props: {
  item: ChatItem & { role: 'proposal' };
  onConfirm: () => Promise<void>;
  onDismiss: () => void;
  disabled: boolean;
  confirmationError?: string;
  change: ReturnType<typeof assistantChange>;
}): React.JSX.Element {
  const { t, locale } = useI18n();
  const { item, change } = props;
  const title = change ? t(`web.ai.change.${change.action}`) : intentText(item.proposal.intent, t, locale);
  const [submitting, setSubmitting] = useState(false);
  const busy = props.disabled || submitting;
  const cardClass =
    item.expired === true
      ? 'ht-ai__proposal ht-ai__proposal--expired'
      : item.confirmed !== undefined
        ? 'ht-ai__proposal ht-ai__proposal--settled'
        : 'ht-ai__proposal';

  return (
    <div className={cardClass}>
      <strong className="ht-ai__proposal-title">{title}</strong>
      {change?.subjects.map((subject, index) => (
        <p key={index} className="ht-ai__proposal-subject">
          {!subject ? t('web.ai.change.missing') : change.action === 'trash-task' && !item.confirmed && !item.expired
            ? t('web.ai.change.deleted', { title: subject }) : subject}
        </p>
      ))}
      {change && 'at' in change && change.at !== undefined && <p>{new Date(change.at).toLocaleString(locale)}</p>}
      {item.expired === true ? (
        // 🔴 恢复出来的未确认提案：卡片留着（对话断在这儿要看得懂为什么），
        // 但**没有确认按钮** —— 一次隔着页面重载的确认，用户已经看不见它的依据了。
        <p className="ht-ai__proposal-expired" data-testid="ai-chat-expired">
          {t('web.ai.chat.expiredProposal')}
        </p>
      ) : item.confirmed === undefined ? (
        <>
        {props.confirmationError !== undefined && (
          <p className="ht-ai__done" data-testid="ai-chat-confirmation-error">
            {props.confirmationError}
          </p>
        )}
        <div className="ht-ai__actions ht-ai__proposal-actions">
          <Button tone="secondary" disabled={busy} data-testid="ai-chat-dismiss" onClick={props.onDismiss}>
            {t('web.ai.action.cancel')}
          </Button>
          <Button tone="primary" disabled={busy} data-testid="ai-chat-confirm" onClick={() => {
            setSubmitting(true);
            void props.onConfirm().finally(() => setSubmitting(false));
          }}>
            {t('web.ai.change.confirm')}
          </Button>
        </div>
        </>
      ) : (
        <p className="ht-ai__done" data-testid="ai-chat-confirmed">
          {item.confirmed.ok
            ? t('web.ai.tools.confirmedOk')
            : t('web.ai.tools.confirmedFail', { message: item.confirmed.message })}
        </p>
      )}
    </div>
  );
}

function ChatFailure(props: {
  reason: AssistantFailureReason;
  message: string;
  cause: AiFailureReason | undefined;
  endpointUrl: string | undefined;
  /** 服务端稳定码（见 `AiFailureContext.serverCode`）—— 402 与 409 靠它分开说话。 */
  serverCode: string | undefined;
  outsideFields: readonly string[] | undefined;
  onOpenSettings?: ((target: SettingsTarget) => void) | undefined;
}): React.JSX.Element {
  const { t, locale } = useI18n();
  const failure = assistantFailureCopy(props.reason, props.message, {
    cause: props.cause,
    endpointUrl: props.endpointUrl,
    serverCode: props.serverCode,
  });
  return (
    <>
      <p className="ht-ai__row ht-ai__row--warn">
        <AlertTriangle size={ICON_SIZE.xs} aria-hidden="true" />
        <span data-testid="ai-chat-failure-message">{t(failure.key)}</span>
      </p>
      {/* 🔴 越界字段名**只有**在这里出现 —— 它是"哪一项数据没被批准过"的唯一证据，
          而那句话在包里是动态拼的，进不了词条。 */}
      {props.outsideFields !== undefined && props.outsideFields.length > 0 && (
        <p className="ht-ai__note" data-testid="ai-chat-outside-fields">
          {props.outsideFields.join(LIST_SEPARATOR[locale])}
        </p>
      )}
      {failure.showDetail && failure.detail !== '' && (
        <details data-testid="ai-chat-failure-message-detail">
          <summary>{t('web.ai.failure.details')}</summary>
          <p>{failure.detail}</p>
        </details>
      )}
      <FailureSettingsAction
        settingsTarget={failure.settingsTarget}
        originHint={failure.originHint}
        onOpenSettings={props.onOpenSettings}
        testId="ai-chat-failure-settings"
      />
    </>
  );
}

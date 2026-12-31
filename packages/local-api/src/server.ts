/**
 * 本地 API —— 协议处理
 * ======================
 *
 * 把 `tools.ts`（契约）、`mcp.ts`（定义）接成一个**可调用的处理器**。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 它是**与传输无关**的：收一个 `JsonRpcRequest`，回一个 `JsonRpcResponse`。
 *    不碰 socket、不碰 stdio、不碰 HTTP。
 *
 * 为什么这样分（ADR-0003）："怎么收字节"是平台差异（桌面用本地 HTTP、
 * 将来可能用 stdio 或别的），而"这次调用允不允许、该回什么"是**产品语义**。
 * 后者只写一遍。
 *
 * 于是壳那边永远只剩这十几行：
 * ```ts
 * const handle = createLocalApiHandler({ host, getConfig });
 * // HTTP 壳
 * http.createServer((req, res) => { ... handle(parse(req.body), req.headers['x-heyta-token']) ... })
 * ```
 * ─────────────────────────────────────────────────────────────────────────
 *
 * ## 🔴 本文件**不读数据库、不写状态**
 *
 * 所有数据访问都经 `LocalApiHost` 端口。这不是洁癖，是因为：
 * - 读：本包零依赖，不能连 SQLite
 * - 写：**必须经壳接到真的 `dispatch()`**（ADR-0011 §3.5）——
 *   本包如果自己写，就绕过了向量时钟、幂等、冲突检测
 *
 * 有测试断言：**写操作只通过 `host.submit` 发生**（注入一个会记账的假 host）。
 */

import {
  authorizeToolCall,
  findTool,
  type LocalApiConfig,
  type LocalApiEventItem,
  type LocalApiItem,
  type LocalApiWriteIntent,
  type LocalApiWriteResult,
} from './tools.js';
import { LOCAL_API_TOOLS, packForTool } from './tools/registry.js';
import {
  JSON_RPC_ERRORS,
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  listMcpTools,
  type JsonRpcError,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from './mcp.js';

// ─────────────────────────────────────────────────────────────────────────
// 宿主端口
// ─────────────────────────────────────────────────────────────────────────

/** 清单/项目。与 `LocalApiItem` 不同，它没有"可读性"问题（名字不是敏感正文）。 */
export interface LocalApiProject {
  id: string;
  name: string;
  taskCount: number;
}

/**
 * 清单内分组（SECTION，ADR-0091）。
 *
 * 与 `LocalApiProject` 同一类：**名字不是敏感正文**，所以没有 `readable` 这一层。
 * 字段刻意少：`id` / `projectId` / `name` / `order` / `taskCount`。
 * `deletedAt` 等四态字段不进工具出境面（存活分组才列）。
 */
export interface LocalApiSection {
  id: string;
  projectId: string;
  name: string;
  /** 排序键；老数据可能没有（此时不出现）。 */
  order?: number;
  /** 该分组内的任务数（宿主按领域归组算）。 */
  taskCount: number;
}

/**
 * 习惯定义。与 `LocalApiProject` 同一类：**名字不是敏感正文**，所以没有
 * `readable` 这一层（受保护的是任务的备注正文，不是"某人有个习惯叫 X"）。
 *
 * ⚠️ 只有这四个字段。`Habit` 上还有 `frequency` / `color` / `icon` /
 * `backfillDays`（`packages/domain/src/entities.ts`），它们**刻意不出现**：
 * 白名单重建（同 `projectForTool` 的纪律）—— 新字段默认不暴露。
 * 📤 这里的每一个键都必须在 `tools/habit.ts` 的 `egressFields` 里有一行，
 * 判据是 `tests/tool-egress-fields.spec.ts`。
 */
export interface LocalApiHabit {
  id: string;
  name: string;
  /** 打卡目标的数值（如 8 杯水）。省略 = 纯打卡型（界面上按"做过一次"算）。 */
  target?: number;
  /** 目标单位，如「杯」「页」「分钟」。 */
  unit?: string;
  /** 达成口径：`atLeast` / `atMost` / `exactly`（取值由宿主验，不认识的直接拒）。 */
  goalType?: string;
}

/**
 * 标签。只有 `id` 与 `name`：`Tag.color` **在界面上没有任何写入路径**
 * （全仓落在 `TAG` 上的 op 只有 Create 与 Delete），所以它也不该出现在读出来的一行里 ——
 * 暴露一个永远为空的字段，等于给将来的"顺手填上"留门。
 */
export interface LocalApiTag {
  id: string;
  name: string;
}

/**
 * 一条陈述记忆（USER_MEMORY）的**读面**。
 *
 * 只给 `active` 条目（pending 推断永不进模型，见 `docs/plans/preference-memory.md`）；
 * `id` 让模型能说"哪一条"，`kind` 让它知道这是身份还是偏好。
 */
export interface LocalApiMemory {
  id: string;
  kind: 'profile' | 'preference' | 'fact' | 'task';
  text: string;
}

/**
 * 一条附件的列表行（ATTACHMENT）。
 *
 * 🔴 **只有元数据，没有字节**：这条通道上刻意没有 `GET`（读字节需要一个能用它的界面，
 * 见 `attachment-http.ts` 的 `ATTACHMENT_ROUTES` 那一段）。所以这里能读到的就是
 * "有这么一个文件、叫什么、多大、挂在哪个任务上"—— 与 `LocalApiNoteRow` 同一档：
 * 列表给目录信息，正文/字节逐条另取（而附件此刻根本没有"另取"）。
 *
 * ⚠️ 字段名 `mime` 而不是实体里的 `mimeType`：出境的词表要说出"这是什么类型"，
 * 由宿主侧 `attachmentToItem` 单点换算（同 `dueDate`/`priority` 的投影纪律）。
 */
export interface LocalApiAttachment {
  id: string;
  fileName: string;
  /** MIME 类型；缺 = 未知（对应实体的 `mimeType?`）。 */
  mime?: string;
  /** 字节数（服务端测到的那个数）；缺 = 未知。 */
  sizeBytes?: number;
  /** 归属的任务 id。 */
  taskId: string;
}

/**
 * 便签的**列表行**：刻意**没有正文**。
 *
 * 🔴 这不是"忘了给"，是 `list_tasks` / `get_task` 那条已经立好的分工：
 * 列表给目录信息，正文逐条取。便签的正文是它**唯一**的自由文本，
 * 一次列几十张等于把几十条正文一起送出去，而用户按"我同意"时看到的
 * 只是"会送出便签正文"这一句 —— 逐条取让每一次正文出境都对应一次明确的请求。
 * 正文在 {@link LocalApiNote} 那一档。
 */
export interface LocalApiNoteRow {
  id: string;
  /** 归属清单；`null` = 未归属（与实体一致：界面上"未归属"是一个真的分组，不是缺省值）。 */
  projectId: string | null;
  isPinnedToToday: boolean;
  updatedAt: number;
}

/** 单条便签 = 列表行的全部字段 **加** 正文。 */
export interface LocalApiNote extends LocalApiNoteRow {
  content: string;
}

/**
 * 一条任务评论的**读面**（COMMENT，ADR-0062）。
 *
 * 字段与 `@heyta/domain` 的 `Comment` 逐字一致（`id` / `taskId` / `authorUserId` /
 * `body` / `createdAt`）—— 本包零运行时依赖，看不见领域实体，所以这里手抄一份**读协议**。
 * `createdAt` 由 reducer 从 op 时间戳派生；本层只做透传，不产生时刻。
 *
 * 🔴 评论只在**共享清单**里存在（个人清单没有评论）。所以能读出这个形状，
 * 就代表宿主**确实持有 share 会话** —— 没有共享会话的宿主不会实现 `listTaskComments`。
 */
export interface LocalApiComment {
  id: string;
  taskId: string;
  authorUserId: string;
  body: string;
  createdAt: number;
}

/**
 * 一条保存筛选（FILTER）的**读面**。
 *
 * 字段与 `@heyta/domain` 的 `Filter` 对齐（`id` / `name` / `rule` / `color` / `order`），
 * 但本包零运行时依赖、看不见领域实体，所以手抄一份**读协议**。
 *
 * ⚠️ `rule` 是**结构化判别联合 JSON**（`FilterRule`），这里只按不透明 JSON 透传：
 * 解释规则形状的只有 `@heyta/domain` 的 `filter-rule.ts` 一处（写侧校验 / 读侧编译）。
 */
export interface LocalApiFilter {
  id: string;
  name: string;
  /** 结构化规则（`FilterRule` 的 JSON 形状）。本层不解释它。 */
  rule: unknown;
  /** 色槽 1–8；缺 = 无色槽。 */
  color?: number;
  /** 侧栏排序键；缺 = 排在有 order 的之后。 */
  order?: number;
}

/**
 * 一次打卡（HABIT_LOG）。`note` 那个字段**不出**：`checkIn` 从来不写它，
 * 而把一条永远为空的自由文本放进白名单，等于放一条将来的出境通道。
 */
export interface LocalApiHabitLog {
  habitId: string;
  /** 本地日历日 `YYYY-MM-DD`（与实体里存的那个串逐字相同）。 */
  date: string;
  /** 这一次打卡的数值。界面上按"目标 vs 实际"判达成，所以它不是可有可无的。 */
  value?: number;
}

/**
 * 一段专注记录。字段名与 `FocusSession` **逐字一致**（`plannedMs` / `actualMs` 是毫秒）：
 * 读出来的是已经落盘的记录，改名就是造第二个词表。
 *
 * ⚠️ 写的那一侧用的是**分钟**（`log_focus` 的 `plannedMinutes`）—— 那不是不一致，
 * 是两件事：读要忠实于实体，写要能让模型算对。换算只发生在
 * `packages/app-host/src/local-api-host.ts` 的一处。
 */
export interface LocalApiFocusSession {
  kind: string;
  taskId?: string;
  plannedMs: number;
  actualMs?: number;
  completed?: boolean;
  startedAt?: number;
}

/**
 * 给任务估时助手的专用上下文。
 *
 * 这是一个窄的、只读的协议形状，不把 `Task` 或领域层偏好类型带进
 * local-api。正文、历史与偏好都由 app-host 按自己的隐私判定组装；
 * `readable: false` 时它们必须缺席。
 */
export interface LocalApiTaskEstimateContext {
  taskId: string;
  title: string;
  readable: boolean;
  body?: string;
  currentMinutes?: number;
  history?: readonly { plannedMs: number; actualMs: number }[];
  preferences?: readonly { id: string; text: string }[];
}

/**
 * 一条提醒。四个时间戳只出 `triggerAt` 与一个**派生的** `phase`：
 * `firedAt` / `snoozedUntil` / `dismissedAt` 是"这条提醒走到哪一步"的三个原始证据，
 * 而领域层已经把三者合成了一个封闭词表（`ReminderPhase`）。
 * 让工具自己拼那三个字段 = 在出境面上重做一遍领域判定（两份口径早晚漂）。
 */
export interface LocalApiReminder {
  id: string;
  taskId: string;
  triggerAt: number;
  /** `scheduled` / `snoozed` / `due` / `fired` / `dismissed`（由宿主用领域层函数算）。 */
  phase: string;
}

/**
 * `list_tasks` 的查询条件（日期已经过 `readListTasksDueArgs` 校验）。
 *
 * ⚠️ 三个日期参数是 `YYYY-MM-DD` 的**日历日字符串**，不是时刻 —— 本包刻意不产生时刻：
 * "这一天在本机是哪一个时刻"只允许有一处回答（`packages/domain/src/date.ts`
 * 与宿主侧的 `fromLocalDateString`），否则同一句"今天"会在两层算成两个日子。
 */
export interface ListTasksQuery {
  projectId?: string;
  completed?: boolean;
  limit?: number;
  /** 截止日正好是这一天。与 `dueFrom` / `dueTo` **互斥**。 */
  dueOn?: string;
  /** 范围起点（**含**这一天），与 `dueTo` **成对**出现。 */
  dueFrom?: string;
  /** 范围终点（**含**这一天），与 `dueFrom` **成对**出现。 */
  dueTo?: string;
}

/**
 * `list_events` 的查询条件（W10）。
 *
 * ⚠️ 刻意**只有** `limit`，没有日期筛选：倒数日的"哪一天"有三种口径
 * （锚点日 / 下一次发生日 / 农历换算后的公历日），而这三段的判断
 * 全在 `packages/domain/src/events.ts` 一处。协议层要是接受 `dueOn` 之类的参数，
 * 就等于在这里长出**第二套**"下一次是哪天" —— 那正是 AGENTS §3.5 记着两次学费的形状。
 * 要按日期筛，现在的做法是列出来让调用方读 `nextOccurrence` 字段。
 */
export interface ListEventsQuery {
  limit?: number;
}

/**
 * 宿主端口 —— 由壳实现。
 *
 * 🔴 `submit` 的注释里写着它必须是 `dispatch()`，但**类型上无法强制**。
 * 能强制的是**形状**（`LocalApiWriteIntent` 是一个封闭联合，成员只有一个工具的
 * 参数能表达得出一件事），以及**没有别的写入口**（本文件只调 `host.submit`，绝不自己写）。
 *
 * 剩下那一半靠门禁：`check:layering` 应该拦下 `apps/*` 里绕过
 * `LocalApiWritePort` 直接构造 op 的代码（见 ADR-0011 §5 的待办）。
 */
export interface LocalApiHost {
  /**
   * 列任务。**壳负责按 `readable` 标注每条能不能读正文。**
   *
   * 🔴🔴 **过滤必须发生在 `limit` 之前** —— 这条顺序是契约的一部分，
   * 不是实现细节：先截断再筛，"今天的任务"只要排在第 N 条之后就查不到，
   * 而返回的是一个**空列表**（不是错误）。那与"把全量前 N 条当成今天的任务"
   * 是同一个 bug 的两副面孔：都在给用户一个**看起来像答案**的东西。
   *
   * ⚠️ 顺序只能由**实现**负责（截断发生在实现里，本包看不见也补不回来），
   * 所以写在这里，让每一个实现者第一眼就看到它。
   */
  listTasks(args: ListTasksQuery): Promise<readonly LocalApiItem[]>;
  /** 取单条任务。取不到返回 `undefined`（不是抛错）。 */
  getTask(taskId: string): Promise<LocalApiItem | undefined>;
  /**
   * 取任务估时专用上下文。宿主可以不接这条能力；工具会返回明确的能力错误。
   * 与 `getTask` 分开是刻意的：估时上下文有独立的历史/记忆出境闸门。
   */
  getTaskEstimateContext?: (taskId: string) => Promise<LocalApiTaskEstimateContext | undefined>;
  /** 列清单。 */
  listProjects(): Promise<readonly LocalApiProject[]>;
  /**
   * 列某条清单下的分组（SECTION，ADR-0091）。
   *
   * ⚠️ **可选成员**：与 `listAttachments?` 同一条理由 —— 本机所有真实宿主都经
   * `createLocalApiHost()`（它恒提供这个方法），把它做成必填会把几十处测试假宿主
   * 一起逼着改，而那些假宿主根本不驱动分组工具。工具包对"没接"的宿主明确报一句
   * 能力缺失（不静默返回空列表），所以"这个宿主忘了接"仍会响亮失败。
   */
  listSections?(projectId: string): Promise<readonly LocalApiSection[]>;
  /**
   * 列习惯（**定义**，不含打卡记录）。
   *
   * 🔴 它是必填成员，不是可选的：`tools/habit.ts` 的 `list_habits` 只能经它读，
   * 而**每一个实现 `LocalApiHost` 的宿主都必须表态**（真壳走
   * `createLocalApiHost()`，测试假宿主必须写出一条真的列表）。
   * 可选成员会让"这个宿主忘了接"落到运行时，而症状是"AI 说它没有这个能力" ——
   * 那正是能力清单这一整套生成物要消灭的那类谎话。
   */
  listHabits(): Promise<readonly LocalApiHabit[]>;
  /**
   * 列标签（TAG）。
   *
   * 🔴 与 `listHabits` 同样的立场：**必填成员**。可选成员会让"这个宿主忘了接"
   * 落到运行时，而症状是"AI 说它没有这个能力" —— 正是能力清单要消灭的那类谎话。
   */
  listTags(): Promise<readonly LocalApiTag[]>;
  /**
   * 列保存筛选（FILTER，ADR-0092）。
   *
   * 🔴 与 `listHabits` / `listTags` 同一立场：**必填成员**（每个宿主必须表态）。
   * 顺序由宿主问领域层（`aliveFilters`：order → name → id），本层不重新排序。
   */
  listFilters(): Promise<readonly LocalApiFilter[]>;
  /**
   * 列陈述记忆（active）。
   *
   * ⚠️ **可选成员**：与 `listSections?` 同一条理由 —— 现有大量假宿主不驱动记忆工具，
   * 做成必填会把它们一起逼改。工具包对"没接"的宿主明确报一句读不到（不静默返回空列表）。
   */
  listMemories?(): Promise<readonly LocalApiMemory[]>;

  /** 列便签的**列表行**（不含正文，理由见 {@link LocalApiNoteRow}）。 */
  listNotes(limit: number): Promise<readonly LocalApiNoteRow[]>;
  /** 取单条便签（含正文）。取不到返回 `undefined`（不是抛错，同 `getTask`）。 */
  getNote(noteId: string): Promise<LocalApiNote | undefined>;
  /**
   * 列某条任务下的评论线程（COMMENT，ADR-0062）。
   *
   * 🔴 **可选成员，而这是刻意的**：评论只存在于**共享清单**，而"这个宿主有没有
   * share 会话"是一个真实存在的产品状态（CLI / MCP / agent-cloud 无登录态）。
   * 选了必填，所有无登录宿主都得写一个假实现（返回空），于是"没有共享会话"和
   * "这条任务确实没有评论"变成同一句话 —— 那正是本仓库最不允许的那类谎话。
   * 所以：**有 share 会话的壳才注入它**（经 `LocalApiHostOptions.commentActions`），
   * 没有就不实现；`list_task_comments` 在缺这条方法时回一句诚实的
   * "本宿主没有共享会话"，而不是一个看起来正常的空列表。
   *
   * ⚠️ 与 `getTaskEstimateContext?` 不同：那条是可选能力，这条是**有/无共享会话**。
   * 两者的缺席都不该被读成"数据是空的"。
   */
  listTaskComments?: (taskId: string, limit: number) => Promise<readonly LocalApiComment[]>;
  /** 列打卡记录（HABIT_LOG），按时间从早到晚；`habitId` 省略 = 全部习惯。 */
  listHabitLogs(habitId: string | undefined, limit: number): Promise<readonly LocalApiHabitLog[]>;
  /** 列专注记录（FOCUS_SESSION），按开始时间从早到晚。 */
  listFocusSessions(limit: number): Promise<readonly LocalApiFocusSession[]>;
  /** 列提醒（REMINDER）；`taskId` 省略 = 全部任务的提醒。 */
  listReminders(taskId: string | undefined): Promise<readonly LocalApiReminder[]>;
  /**
   * 列倒数日 / 纪念日（EVENT，W10）。**同样由壳逐条标注 `readable`。**
   *
   * 🔴 与 `listHabits` / `listTags` 同一立场：**必填成员**（2026-10-03 合流时把
   * 批次二的“可选 + hostDoesNotSupport”改成必填，与 W11“每个宿主必须表态”对齐；
   * 可选成员会让“这个宿主忘了接”落到运行时，症状是“AI 说它没有这个能力”）。
   * 顺序、集合成员、正文判定全部由宿主问领域层；`limit` 与 `listTasks`
   * 同一条纪律：**先筛后截**。
   */
  listEvents(args: { limit?: number }): Promise<readonly LocalApiEventItem[]>;
  /** 取单个倒数日。取不到返回 `undefined`（不是抛错，同 `getTask`）。 */
  getEvent(eventId: string): Promise<LocalApiEventItem | undefined>;
  /**
   * 列某条任务下的附件（ATTACHMENT，软删的不进，`createdAt` 升序）。
   *
   * ⚠️ **可选成员**：附件读只需要 `ActionContext`，而本机所有宿主都经
   * `createLocalApiHost()`（它恒提供这个方法）；把它做成必填会把几十处**测试假宿主**
   * 的字面量一起逼着改，而那些假宿主根本不驱动附件工具。工具包对"没接"的宿主
   * 明确报一句能力缺失（不静默返回空列表），所以"这个宿主忘了接"仍会响亮失败。
   */
  listAttachments?(taskId: string): Promise<readonly LocalApiAttachment[]>;
  /**
   * 🔴 **必须是 `dispatch()`。**
   *
   * 壳在这一层把 `LocalApiWriteIntent` 翻译成真正的 op 并交给 op-log。
   * 本包不解释 intent，只传递 —— 所以"解释 op 的地方"永远只有一处。
   */
  submit(intent: LocalApiWriteIntent): Promise<LocalApiWriteResult>;
}

export interface LocalApiHandlerDeps {
  host: LocalApiHost;
  /**
   * 取当前配置。
   *
   * 🔴 用**函数**而不是值：用户随时可能在设置里改授权，
   * 而处理器是长活的。传值的话改了要重启服务才生效 ——
   * 那会让"撤销授权"变成一件不可靠的事。
   */
  getConfig: () => LocalApiConfig;
  /** 时钟，注入以便测试确定性地断言授权时间。 */
  now?: () => number;
}

/** 处理器签名。**传输层只依赖它。** */
export type LocalApiHandler = (
  request: JsonRpcRequest,
  presentedToken: string | undefined,
) => Promise<JsonRpcResponse | undefined>;

// ─────────────────────────────────────────────────────────────────────────
// 处理器
// ─────────────────────────────────────────────────────────────────────────

const METHOD_NOT_FOUND: JsonRpcError = {
  code: JSON_RPC_ERRORS.methodNotFound,
  message: '没有这个方法。',
};

export function createLocalApiHandler(deps: LocalApiHandlerDeps): LocalApiHandler {
  const { host, getConfig } = deps;

  return async function handle(request, presentedToken) {
    // 🔴🔴 **没有 `id` 就是通知（notification），必须不回复。**
    //
    // JSON-RPC 2.0 明确规定通知**不得**有响应。而 MCP 客户端在 `initialize`
    // 之后**立刻**会发 `notifications/initialized` —— 如果这里回一条
    // `-32601 Method not found`，真实的客户端会认为服务端行为不合法。
    //
    // ⚠️ 这是"自己发给自己"的测试**永远测不出来**的那类问题：
    // 我自己的测试只发了有 id 的请求，所以一直是绿的。
    if (request.id === undefined) {
      return undefined;
    }

    const id = request.id;

    // 🔴 先验身份，再看方法名。
    // 顺序与 `authorizeToolCall` 内部一致，理由也一样：
    // 反过来的话，没带 token 的调用方可以靠"方法不存在"与"工具未授权"
    // 的不同响应把能力面枚举出来。
    const guard = authorizeSession(getConfig(), presentedToken);
    if (guard !== undefined) {
      return { jsonrpc: '2.0', id, error: guard };
    }

    switch (request.method) {
      case 'initialize':
        return { jsonrpc: '2.0', id, result: initializeResult(getConfig()) };

      case 'tools/list':
        // 🔴 只列已授权的工具 —— 未授权的对客户端**完全不可见**
        return { jsonrpc: '2.0', id, result: { tools: listMcpTools(getConfig()) } };

      case 'tools/call':
        return { jsonrpc: '2.0', id, ...(await callTool(deps, request.params, presentedToken)) };

      default:
        return { jsonrpc: '2.0', id, error: METHOD_NOT_FOUND };
    }
  };
}

/**
 * 会话级闸门：总开关 + token。
 *
 * 返回 `undefined` 表示放行。
 *
 * ⚠️ 它**不检查具体工具的授权** —— 那是 `tools/call` 内部的事。
 * 因为 `tools/list` 不需要"某个工具的授权"，它需要的是"会话本身合法"。
 */
function authorizeSession(
  config: LocalApiConfig,
  presentedToken: string | undefined,
): JsonRpcError | undefined {
  // 复用 authorizeToolCall 的会话部分：用一个一定存在的工具名去问，
  // 只关心它给出的"会话级"错误。
  // ⚠️ 这里刻意**不**直接写一遍 token 比较 —— 会话规则只有一处实现。
  const probe = authorizeToolCall(config, '__session_probe__', presentedToken);
  if (probe.allowed) return undefined;

  switch (probe.reason) {
    case 'api-disabled':
    case 'token-missing':
      return { code: JSON_RPC_ERRORS.invalidRequest, message: '本机 API 未启用。' };
    case 'token-mismatch':
      return { code: JSON_RPC_ERRORS.invalidRequest, message: '访问 token 不正确。' };
    // 会话是合法的，只是探测用的工具名不存在 —— 说明闸门通过了
    case 'tool-unknown':
    case 'tool-not-granted':
      return undefined;
  }
}

/** `initialize` 的返回。MCP 客户端靠它判断服务端能力。 */
function initializeResult(config: LocalApiConfig): unknown {
  return {
    protocolVersion: MCP_PROTOCOL_VERSION,
    serverInfo: { name: MCP_SERVER_NAME, version: '0.0.0' },
    capabilities: { tools: { listChanged: false } },
    instructions:
      '落定任务管理器。默认只开放少数工具，且受保护的任务只能看到标题、读不到内容。' +
      (config.grants === undefined || Object.keys(config.grants).length === 0
        ? '当前没有任何工具被授权。'
        : ''),
  };
}

// ─────────────────────────────────────────────────────────────────────────
// tools/call
// ─────────────────────────────────────────────────────────────────────────

async function callTool(
  deps: LocalApiHandlerDeps,
  params: unknown,
  presentedToken: string | undefined,
): Promise<{ result: unknown } | { error: JsonRpcError }> {
  const { host, getConfig } = deps;

  if (typeof params !== 'object' || params === null) {
    return { error: { code: JSON_RPC_ERRORS.invalidParams, message: 'tools/call 需要一个对象参数。' } };
  }
  const p = params as { name?: unknown; arguments?: unknown };
  if (typeof p.name !== 'string') {
    return { error: { code: JSON_RPC_ERRORS.invalidParams, message: '缺少工具名。' } };
  }

  const verdict = authorizeToolCall(getConfig(), p.name, presentedToken);
  if (!verdict.allowed) {
    // 未授权与不存在给出**同一种**错误（见 mcp.ts 的说明）
    return { error: toolDenial(verdict.reason) };
  }

  return executeTool(host, p.name, p.arguments);
}

function toolDenial(reason: string): JsonRpcError {
  switch (reason) {
    case 'api-disabled':
    case 'token-missing':
    case 'token-mismatch':
      return { code: JSON_RPC_ERRORS.invalidRequest, message: '本机 API 未启用或 token 不正确。' };
    default:
      return METHOD_NOT_FOUND;
  }
}

/**
 * 把参数收成一个普通对象。
 *
 * 非对象（`null` / 字符串 / 数组）一律当作"没有参数"，
 * 于是缺必填字段会在下面各自的分支里被拒 —— **不猜**。
 */
function asRecord(args: unknown): Record<string, unknown> {
  return typeof args === 'object' && args !== null && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
}

/**
 * 只读工具的执行结果（**已投影**，还没包成协议形状）。
 *
 * 🔴 与 `executeTool` 分开，是为了让**第二个调用方**（heyta 自己的 AI）复用
 * 同一份语义。AI 那条路径在进程内、不走 JSON-RPC，但它必须和 MCP 侧
 * 得到**逐字相同**的受保护条目处理 —— 否则同一份保护在两个入口有两种行为。
 */
export type ToolReadOutcome =
  | { ok: true; payload: unknown }
  | {
      ok: false;
      kind: 'invalid-args' | 'not-readable' | 'not-a-read-tool' | 'tool-not-implemented';
      message: string;
    };

/**
 * 执行一个**只读**工具：查目录 → 找到认领它的 pack → 委托。
 *
 * 三条不容商量的规则（列表逐条投影 / 单条明确拒绝 / 参数不成立就报错）**住在 pack 里**
 * （`tools/task.ts`、`tools/project.ts`），本函数只负责三种"没进 pack"的返回：
 *
 * | 情况 | 返回 |
 * |---|---|
 * | 目录里没有这个名字（含未知工具名） | `not-a-read-tool` —— 与"它存在但是写工具"给出**同一种**错误，否则能枚举目录 |
 * | 目录里有它，但它是写工具 | 同上 |
 * | 目录里有它、是读工具，可 pack 却没写这个分支 | 🔴 `tool-not-implemented` —— **注册不齐**，不是用户参数错 |
 *
 * ⚠️ `get_task` 找不到时**不是错误**，而是一个带 `error` 字段的正常结果 ——
 * 这是既有行为，测试钉着它（在 pack 里）。别顺手改成 `ok: false`。
 */
export async function runReadTool(
  host: LocalApiHost,
  name: string,
  args: unknown,
): Promise<ToolReadOutcome> {
  const tool = findTool(name);
  if (tool === undefined || tool.kind !== 'read') {
    return { ok: false, kind: 'not-a-read-tool', message: `「${name}」不是只读工具。` };
  }

  const pack = packForTool(name);
  if (pack === undefined) return toolNotImplemented(name);

  const outcome = await pack.runRead(host, name, asRecord(args));
  return outcome ?? toolNotImplemented(name);
}

/**
 * 🔴 目录里有这个工具、按 `kind` 该由 pack 处理，但没有任何 pack 交出结果。
 *
 * 为什么必须有这一条而不是让它落到 `not-a-read-tool`：目录**就是从 pack 生成的**，
 * 所以走到这里意味着"条目登记了、分支没写"（或者聚合的形状变了）。
 * 把它报成"不是只读工具"是在**撒谎** —— 用户与模型都会去查一个根本没问题的地方，
 * 而这正是本仓库反复付学费的那类失效（界面在说谎）。
 */
function toolNotImplemented(name: string): ToolReadOutcome {
  return {
    ok: false,
    kind: 'tool-not-implemented',
    message: `工具「${name}」在目录里，但没有任何实体工具包处理它 —— 注册不齐，是落定的缺陷，不是你的参数错。`,
  };
}

/**
 * 宿主没有实现这一段能力时的回答。
 *
 * 🔴 单独成一个函数，是为了让**两个**入口（内置 AI 与 MCP）说的是同一句话 ——
 * 两个前端一份判断（不变量 19）。
 * ⚠️ `kind` 取 `invalid-args` 而不是新造一档：新增一档会牵动
 * `ai-tool-run.ts` 的失败映射与 `apps/web` 的失败文案表，而那两处不在本工单范围内
 * （W10 的验收明确要求 `ai-tool-run.ts` 零改动）。真正的信息在 `message` 里。
 */
function hostDoesNotSupport(name: string): ToolReadOutcome {
  return {
    ok: false,
    kind: 'invalid-args',
    message:
      `这个宿主没有接倒数日（${name} 需要宿主实现对应的读方法），` +
      '所以一个字节都没有读到 —— 不是"你没有倒数日"。',
  };
}

/**
 * 工具参数 → 写入意图。**纯函数，不碰 host，因此不可能改数据。**
 *
 * 🔴 抽出来是这次改动的核心：写工具现在有两个下场，而两者必须用**同一份**
 * 参数解释（不变量 19）：
 *
 * | 调用方 | 拿到 intent 之后 |
 * |---|---|
 * | MCP / 本机 API | 立刻 `host.submit(intent)` |
 * | **heyta 自己的 AI** | **不 submit** —— 包成"提案"交给用户确认；确认后才 `submit` |
 *
 * 如果这条映射被抄成两份，"同一个 `create_task` 调用在两条路径上建出不同字段
 * 的任务"就会发生，而且**不会报错** —— 正是本仓库反复栽过的那类漂移。
 */
export type ToolWriteIntentOutcome =
  | { ok: true; intent: LocalApiWriteIntent }
  | { ok: false; message: string };

/** 见 {@link runReadTool} —— 同一张目录、同一个 pack，只是走写的那一侧。 */
export function toWriteIntent(name: string, args: unknown): ToolWriteIntentOutcome {
  const tool = findTool(name);
  if (tool === undefined || tool.kind !== 'write') {
    return { ok: false, message: `「${name}」不是会改数据的工具。` };
  }

  const pack = packForTool(name);
  const outcome = pack?.toIntent(name, asRecord(args));
  if (outcome !== undefined) return outcome;

  // 与 `toolNotImplemented()` 同一件事，但 `ToolWriteIntentOutcome` 没有 `kind`
  // （它的形状是既有的，两个调用方都只读 `ok` / `message` / `intent`）——
  // 所以"注册不齐"这条信息只能进消息文本。
  return {
    ok: false,
    message: `工具「${name}」在目录里，但没有任何实体工具包处理它的写入 —— 注册不齐，是落定的缺陷，不是你的参数错。`,
  };
}

/**
 * 执行一个已授权的工具（MCP / 本机 API 路径）。
 *
 * 🔴 三条不容商量的规则在这里落地：
 *
 * 1. **读列表时逐条投影** —— 见 `runReadTool`
 * 2. **读单条时明确拒绝** —— 见 `runReadTool`
 * 3. **写只走 `host.submit`** —— 本函数是**唯一**调 `submit` 的地方
 *
 * 本函数只是把上面两个导出件拼起来；**语义都在它们里面**，
 * 所以第二个调用方（AI）用同样的两个件，行为必然一致。
 */
async function executeTool(
  host: LocalApiHost,
  name: string,
  args: unknown,
): Promise<{ result: unknown } | { error: JsonRpcError }> {
  const tool = findTool(name);
  if (tool === undefined) return { error: METHOD_NOT_FOUND };

  if (tool.kind === 'read') {
    const read = await runReadTool(host, name, args);
    if (!read.ok) {
      const code =
        read.kind === 'invalid-args' ? JSON_RPC_ERRORS.invalidParams : JSON_RPC_ERRORS.invalidRequest;
      return { error: { code, message: read.message } };
    }
    return { result: toolText(read.payload) };
  }

  const write = toWriteIntent(name, args);
  if (!write.ok) {
    return { error: { code: JSON_RPC_ERRORS.invalidParams, message: write.message } };
  }
  return writeResult(await host.submit(write.intent));
}

/** 把结果包成 MCP 的 `content` 形状。 */
function toolText(payload: unknown): unknown {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

/** 写入结果 → MCP 结果。失败也走 `content`（因为它是"工具执行结果失败"，不是协议错误）。 */
function writeResult(result: LocalApiWriteResult): { result: unknown } {
  if (result.ok) {
    // 附件写动作（rename / remove）：回的是**附件 id**（而不是冒充 `taskId`），
    // 移除还会带一句"字节到底回收了没有"——`false` 是实话（只发了 op，字节留给
    // 服务端孤儿扫描），不是失败。`rename-attachment` 不带 `bytesReleased`（它不碰字节）。
    if (result.attachmentId !== undefined) {
      return {
        result: toolText({
          ok: true,
          attachmentId: result.attachmentId,
          ...(result.bytesReleased === undefined ? {} : { bytesReleased: result.bytesReleased }),
        }),
      };
    }
    // 🔴 **不能把清单/习惯的 id 回成 `{taskId}`** —— 那等于对模型与外部程序说
    // "刚建了一条任务"，而它建的是一条清单。`entityType` 在时出
    // `entityId` + `entityType`（同一条纪律：给调用方的字段名必须说出它是什么）。
    // ⚠️ `taskId` 作为必填字段留在类型里是既有形状（三个宿主与既有判据都按它读），
    // 所以这里的分支**不是**"换个字段名"，而是"别说谎"。
    const payload =
      result.entityType === undefined
        ? {
            ok: true,
            taskId: result.taskId,
            // 批量才多这一个字段：单条写入的出协议**逐字节不变**，
            // 否则外部程序会因为一次与实现无关的形状变化而跟着改。
            ...(result.taskIds === undefined ? {} : { taskIds: result.taskIds }),
          }
        : { ok: true, entityId: result.entityId ?? result.taskId, entityType: result.entityType };
    return { result: toolText(payload) };
  }
  const payload = toolText({ ok: false, reason: result.reason, message: result.message }) as {
    content: readonly { type: string; text: string }[];
  };
  return { result: { content: payload.content, isError: true } };
}

/** 供壳与测试用：这份处理器认哪些方法。 */
export const LOCAL_API_METHODS = ['initialize', 'tools/list', 'tools/call'] as const;

/** 工具名清单（转发），壳用它做启动自检。 */
export { LOCAL_API_TOOLS };

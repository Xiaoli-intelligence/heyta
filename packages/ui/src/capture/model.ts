/**
 * 快速捕捉（共享模型）
 * ======================
 *
 * M3 第八刀（capture）的**判断层**：识别结果 → 一行行"芯片"该长什么样、
 * 哪一条能取消 / 哪一条只能标"未采用"、用户点了一下之后忽略清单怎么变、
 * 以及**提交时给 Task 的字段怎么换算**。组件里因此没有分支，
 * 不需要靠快照测试兜（与 `quadrant/model.ts` / `habits/model.ts` 同一约定）。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 解析本身一条都不在这里重写
 *
 * 「什么算日期」「什么算优先级」「同一字段出现两次谁生效」全部来自
 * `@heyta/domain` 的 `parseCapture`（含它文件头那条不变量：**每一个被移除的
 * 片段都对应一条 `applied: true` 的记录**）。这里只做四件**展示 / 交互**的事：
 *
 *   1. 把 `CaptureParse.matches` 投影成一组稳定的"芯片"（判定
 *      `ignore` / `restore` / `unused` 三态之一）；
 *   2. 决定"标题去掉识别片段后为空就不许提交"（交互决策，不是数据决策）；
 *   3. 忽略清单的**增删语义**（按 `field + raw`，**不按下标** —— 下标会随
 *      用户继续打字而失效）；
 *   4. 提交前把本地日期换算成 `Task.dueDate` 约定的 epoch ms。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 本文件**不 import `react-native`，也不 import `@heyta/i18n`**
 *
 * 前者：`packages/ui/vitest.config.ts` 跑在 **node** 环境，`react-native`
 * 是 Flow 源码，node 解析不了它。后者：i18n 包自己带过一份 React，
 * 四端会同时中招（见 `TaskList.tsx` 文件头）。文案一律由宿主注入 ——
 * 需要词条的地方只导出**key**（见 {@link CapturePriorityLabelKey}），
 * 与 `sync/model.ts` 的 `SyncFailureMessageKey` 同一个先例。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 没装进共享层的（逐条写清：证据 + 影响 + 最小一步）
 *
 * 1. **"还剩几天"的措辞**（`web.capture.*` 之外的 `remainingText` /
 *    `dateWithRemaining`）留在各端。天数由本文件算（`captureChipRemainingDays`
 *    → `@heyta/domain#diffDays`），但**说法**与括号正字法属于各端 i18n
 *    （`packages/i18n` 依赖不了，而 `apps/mobile` 的措辞本来就是同构而不是同一份）。
 *    · 影响：同一天数在两端可以写成两句不同的话 —— 这正是
 *      `apps/web/src/lib/due-display.ts` 文件头承认的既有取舍，本轮不动。
 *    · 最小一步：把 `web.due.*` 的措辞搬进共享层？不行 —— 那要先解决
 *      "共享层不能 import i18n"。正确的一步是在 i18n 包加一个**纯函数**
 *      入口（不带 React），四端共取。这要动 `packages/i18n`（别人的地盘）。
 *
 * 2. **提交到 op-log 的那一步**（`addTask`）留在宿主。判据是 AGENTS.md §3.5：
 *    "这段代码里有没有任何一行在决定业务上该怎么做？" 本文件只产出
 *    `{ title, dueDate?, priority? }` 这个**纯数据**，写库由宿主的 action 层做。
 *
 * 3. **AI 一句话捕获面板**（`AiCapture`）**不在捕获框这条路上了**（2026-11）。
 *    它整体搬进了右侧助手（`AssistantPanel`），连同"捕获框里的贴图入口"。
 *    共享层原来为此留过一个 `renderAssistant` 插槽 —— 已随搬家一并删除：
 *    两端都不再往捕获框里挂 AI，留着插槽就是留一条没人走的路。
 *    · 影响：捕获框只剩确定性解析（这是产品裁决，不是能力缺口）。
 *    · 想看它的落点：`apps/web/src/features/ai/AssistantPanel.tsx` 的
 *      `captureTarget` 那一段。
 *
 * 4. **输入框的交互降级**：web 迁移前用 `.ht-input` 的 CSS（`:hover` /
 *    `:focus-visible` 换边框色），共享层是 RN `TextInput`，RN 没有 hover。
 *    · 影响：web 捕获输入框不再有悬停变色（焦点态仍在，靠平台默认）。
 *      这是"RN 原语换 DOM"的必然落差，与计划 §「已知会卡住的地方」最后一行同一类。
 *    · 最小一步：在组件里用 `onFocus`/`onBlur` 状态表达焦点，需要产品先定"焦点环怎么画"。
 */

import {
  Priority,
  diffDays,
  dueDateToEpoch,
  localDateTimeToEpoch,
  interpretCapture,
  today,
  type CaptureExclusion,
  type CaptureField,
  type CaptureMatch,
  type CaptureParse,
  type LocalDate,
  type LocalTime,
} from '@heyta/domain';

/* ========================================================================
 * 一、识别结果 → 芯片
 * ====================================================================== */

/**
 * 一条芯片上那个按钮的语义。三态**互斥且穷尽**（对应 `CaptureMatch` 的两个布尔）。
 *
 *   · `ignore`  —— 这条**生效中**（已从标题移除），点它 = 改成不生效
 *   · `restore` —— 用户之前忽略了它，点它 = 重新纳入解析
 *   · `unused`  —— 同字段已有更早的一条被采纳，**它还在标题里**，没有按钮
 */
export type CaptureChipAction = 'ignore' | 'restore' | 'unused';

/** 一条渲染就绪的芯片。**判断全在上面那个类型里**，组件只负责摆。 */
export interface CaptureChip {
  /**
   * 稳定的 React key。
   *
   * 用 `field + start + raw` 而不是数组下标：输入一变就会重排，
   * 下标会让 React 复用错的那一个（表现为输入时芯片内容闪错）。
   */
  readonly key: string;
  /** 匹配到的原文片段，**原样**（用户打的是什么就显示什么）。 */
  readonly raw: string;
  readonly field: CaptureField;
  /** 领域层给的人类可读解析结果（例如 `2026-09-26`）。 */
  readonly display: string;
  /** 领域层解析出的截止日期。**`applied: false` 的匹配也可能带值**（实测
   *  `@heyta/domain#parseCapture` 对每个解析成功的匹配都填 `dueDate`，
   *  与 `CaptureMatch.dueDate` 的注释"且被采纳时存在"不符 —— 那是注释漂移，
   *  已如实登记在本刀汇报里）。 */
  readonly dueDate?: LocalDate;
  /** 领域层解析出的优先级。同 {@link CaptureChip.dueDate}：未被采纳也可能带值。 */
  readonly priority?: Priority;
  /**
   * 领域层解析出的**时刻**（`HH:MM`）。同上面两个：未被采纳也可能带值。
   * 没有它就没有"这一条是时刻"的判据 —— 芯片只能靠 `field` 认，
   * 而宿主迟早会去比 `dueDate`/`priority`（那就是漏了一类字段的开始）。
   */
  readonly dueTime?: LocalTime;
  /** 这一条该显示哪种操作。 */
  readonly action: CaptureChipAction;
}

/** `CaptureMatch` 的两个布尔 → 穷尽的三态。**唯一的一处判定。** */
export function captureChipAction(match: CaptureMatch): CaptureChipAction {
  if (match.rejected) return 'restore';
  if (match.applied) return 'ignore';
  return 'unused';
}

/** 芯片 key。抽成函数是为了让"key 怎么来的"与测试里的期望同源。 */
export function captureChipKey(match: CaptureMatch): string {
  return `${match.field}-${String(match.start)}-${match.raw}`;
}

/**
 * 解析结果 → 芯片列表。**顺序就是领域层给的 `matches` 顺序**（按 `start` 升序）,
 * 这里不重排：芯片的左右顺序必须与用户在输入里看到的从左到右一致。
 */
export function toCaptureChips(parsed: CaptureParse): CaptureChip[] {
  return parsed.matches.map((match) => ({
    key: captureChipKey(match),
    raw: match.raw,
    field: match.field,
    display: match.display,
    ...(match.dueDate !== undefined ? { dueDate: match.dueDate } : {}),
    ...(match.dueTime !== undefined ? { dueTime: match.dueTime } : {}),
    ...(match.priority !== undefined ? { priority: match.priority } : {}),
    action: captureChipAction(match),
  }));
}

/**
 * 时刻芯片该念什么 —— **归一化后的 `HH:MM` 本身**，不是任何措辞。
 *
 * 🔴 为什么这条判定必须在共享层：宿主注入的 `valueLabel` 只有两类分支
 * （有 `dueDate` → 日期 + 剩余天数，否则 → 优先级）。时刻芯片落进那个
 * `else` 会被念成**「不设置」**（`capturePriorityLabelKey(undefined)` 的返回值）——
 * 芯片在说谎，而类型完全合法、界面看着正常。与日历档位"加一档不改进去
 * 年会念成日"是同一个形状，所以这里给的是一个**必答的口子**，
 * 两端各自 `if (timeLabel !== undefined) return timeLabel`。
 *
 * 非时刻的芯片返回 `undefined`（宿主继续走自己那两条）。
 */
export function captureChipTimeLabel(chip: CaptureChip): string | undefined {
  return chip.field === 'dueTime' ? chip.display : undefined;
}

/* ========================================================================
 * 二、草稿 / 忽略清单
 * ====================================================================== */

/** 调 `@heyta/domain` 的 `parseCapture`，把"时间源"显式化（不读墙上时钟）。 */
export function parseCaptureDraft(
  input: string,
  exclude: readonly CaptureExclusion[],
  now?: number,
): CaptureParse {
  return interpretCapture(input, exclude, now).parsed;
}

/**
 * 去掉识别片段之后的标题**非空**才算一个任务。只输入"明天"不算。
 *
 * 🔴 这是**交互**决策（见 `CaptureParse.title` 的注释），所以它在这里，
 * 而不是在领域层：领域层对空标题不抛错（它的调用方是程序而不是人）。
 */
export function captureCanSubmit(parsed: CaptureParse): boolean {
  return parsed.title.trim() !== '';
}

/**
 * 输入框变了 → 旧的忽略清单可能已经指向不存在的文字，必须清掉。
 *
 * 为什么是"整个清掉"而不是"过滤掉失效项"：`exclude` 按 `field + raw` 匹配，
 * 而"某段 raw 还在不在输入里"要再跑一次正则才能知道 —— 那等于把解析
 * 跑第二遍，且与领域层的规则永远可能差一点。清掉是**保守且可解释**的：
 * 用户改字之后重新识别一次，最坏是多看见一条已经不会误报的识别。
 */
export function shouldResetCaptureIgnore(exclusions: readonly CaptureExclusion[]): boolean {
  return exclusions.length > 0;
}

/**
 * 点一条芯片上的按钮 → 新的忽略清单。
 *
 * 🔴 **按 `field + raw` 比对，不按下标**（`@heyta/domain#CaptureOptions.exclude`
 * 的文件头写了理由）。所以同一个输入里两处相同的"明天"会被一起忽略 ——
 * 这个代价可接受，而且它是**可见的**（两处都会变成"已忽略"）。
 */
export function toggleCaptureIgnore(
  exclusions: readonly CaptureExclusion[],
  chip: CaptureChip,
): CaptureExclusion[] {
  if (chip.action === 'restore') {
    return exclusions.filter((e) => !(e.field === chip.field && e.raw === chip.raw));
  }
  return [...exclusions, { field: chip.field, raw: chip.raw }];
}

/* ========================================================================
 * 二·五、手工覆盖 —— 日期胶囊的"用户点了面板"那一档
 * ====================================================================== */

/**
 * 用户在胶囊面板里**点出来**的截止值。
 *
 * 🔴 它**成对存**（日期 + 时刻一起），不是两个独立可空字段：没有日期就没有
 * "几点"可言（领域层那条 `dueTimeNeedsDate` 是同一个事实的另一面），
 * 而"只有时刻没有日期"这个状态在界面上无法解释、在数据上无法落库。
 * 面板每次写入都从 {@link captureDue} 的当前值出发改一格，所以成对是自然结果。
 *
 * 🔴 `boundTo` 是**被消费的那段文字的签名**（{@link captureFragmentSignature}）。
 * 覆盖只在签名仍然相等时有效 —— 这条不是偷懒，是不变量的推论：
 * 一段被从标题里拿掉的文字**必须**对得上胶囊里的值，否则就是"删了字却没交代"。
 * 用户重打了日期短语 ⇒ 签名变 ⇒ 覆盖作废 ⇒ 打字产出的解析值接管（计划 §3.4 第 4 条）。
 * ⚠️ 对称的代价，登记成决策而不是事故：**把那段日期文字删掉，手工选的日期也一起消失**
 * —— 此刻没有任何被消费的文字要交代，而留一条"来源看不见"的日期更难解释。
 */
export interface CaptureOverride {
  readonly date: LocalDate;
  readonly time: LocalTime | undefined;
  readonly boundTo: string;
}

/** 胶囊此刻读到的值**是从哪来的**。宿主据此措辞，门禁据此判"有没有第三处来源"。 */
export type CaptureDueSource = 'override' | 'parsed' | 'anchor' | 'none';

export interface CaptureDue {
  readonly date: LocalDate | undefined;
  readonly time: LocalTime | undefined;
  readonly source: CaptureDueSource;
}

/**
 * 被消费的日期/时刻片段签名。
 *
 * 只数 `applied && !rejected` 的两类字段：优先级不参与（胶囊只说截止），
 * 未采纳的那条也不参与（它还在标题里，没有东西被拿走）。
 * 用 `field@start:raw` 而不是只 `raw`：同一段字在输入里挪了位置，
 * 用户重打的意义就是"我改主意了"，签名必须跟着变。
 */
export function captureFragmentSignature(parsed: CaptureParse): string {
  return parsed.matches
    .filter((match) => (match.field === 'dueDate' || match.field === 'dueTime') && match.applied && !match.rejected)
    .map((match) => `${match.field}@${String(match.start)}:${match.raw}`)
    .join('|');
}

/** 覆盖还绑不绑得住当前那段文字。 */
export function captureOverrideValid(
  override: CaptureOverride | undefined,
  signature: string,
): override is CaptureOverride {
  return override !== undefined && override.boundTo === signature;
}

/** 面板写入一格：成对写，签名当场钉住。 */
export function makeCaptureOverride(
  date: LocalDate,
  time: LocalTime | undefined,
  signature: string,
): CaptureOverride {
  return { date, time, boundTo: signature };
}

/**
 * 胶囊此刻该读到什么。**优先级只有一处定义**：
 * 仍然有效的覆盖 → 打字解析出来的 → 宿主锚点 → 没有。
 *
 * 🔴 锚点排在解析之后、且**只有前两者都没值**时才出现 —— 与
 * {@link toCaptureSubmitPlan} 原来那条"输入赢、锚点兜底"逐字同序。
 * 两处各写一份顺序，就会得到"胶囊念着 8 号、建出来是明天"。
 */
export function captureDue(
  parsed: CaptureParse,
  override: CaptureOverride | undefined,
  anchor?: LocalDate,
  anchorTime?: LocalTime,
): CaptureDue {
  const signature = captureFragmentSignature(parsed);
  if (captureOverrideValid(override, signature)) {
    return { date: override.date, time: override.time, source: 'override' };
  }
  if (parsed.starts) return { date: undefined, time: undefined, source: 'none' };
  if (parsed.dueDate !== undefined) {
    return { date: parsed.dueDate, time: parsed.dueTime, source: 'parsed' };
  }
  if (anchor !== undefined) return { date: anchor, time: anchorTime, source: 'anchor' };
  return { date: undefined, time: undefined, source: 'none' };
}

/**
 * 面板里的`清除`：覆盖清空，**并且把被消费的那段文字送回标题**。
 *
 * 🔴 少了后半句就是本仓最忌讳的那件事 —— 字被吞了，而界面上没有任何东西说它被吞了。
 * 复用既有的忽略清单（`field + raw`），**不新建第二套"未消费"状态**：
 * 与点掉一枚识别项的取消按钮是同一条路，只是这里一次把日期与时刻都放开。
 * 已经登记过的不重复追加（同 raw 追加两次会让恢复变成两击）。
 */
export function clearCaptureDue(
  parsed: CaptureParse,
  exclusions: readonly CaptureExclusion[],
): { override: undefined; exclusions: CaptureExclusion[] } {
  const next = [...exclusions];
  for (const match of parsed.matches) {
    if ((match.field !== 'dueDate' && match.field !== 'dueTime') || !match.applied || match.rejected) continue;
    if (next.some((e) => e.field === match.field && e.raw === match.raw)) continue;
    next.push({ field: match.field, raw: match.raw });
  }
  return { override: undefined, exclusions: next };
}

/**
 * 框下方那一行**还该出现哪些识别项**。
 *
 * 🔴 规则只有一句：**胶囊已经说出来的那条，不许在行里说第二遍。**
 * 截止类目（日期 / 时刻）里处于"生效中"的那条由日期胶囊承担，于是
 * 「今天下午八点交周报」这一整句在界面上只剩输入行 + 一枚胶囊 —— 那正是
 * 产品负责人第四次点名要的形状。
 *
 * 但那一行不许整条删掉，理由**只有一条**：优先级条除了这里没有别的地方在说它
 * （胶囊只管截止）。`unused`（同字段第二条）与 `restore`（用户已忽略）那两档
 * 面板那一组**也**在渲染，所以它们在这一行里是重复，不是承重墙 ——
 * 别把"这一行还留着它们"读成"删不掉"：这是第一版犯过的过度陈述，
 * 现量与由此改判的那条决策在
 * `docs/plans/capture-ticktick-alignment-2026-11.md` §9.10 / §9.13。
 * 彻底删掉这一行的前置是输入框就地高亮（同计划 §3.5），不在本单范围内。
 */
export function captureRowChips(parsed: CaptureParse): CaptureChip[] {
  return toCaptureChips(parsed).filter((chip) => {
    const isDue = chip.field === 'dueDate' || chip.field === 'dueTime';
    return !(isDue && chip.action === 'ignore');
  });
}

/**
 * 胶囊该说几种话之一。**判断在这里，措辞在宿主**（与 {@link CaptureChip} 同一分工）。
 *
 * ⚠️ `empty` 那一档宿主**必须返回空串**并由组件只画图标 —— 写「未设置」是本仓
 * 明令禁止的审计腔（`docs/agents/ux-principles.md`），而画一条灰字提示会让
 * "没选日期"与"选了但看不见"在截图上不可分辨。
 */
export type CaptureCapsuleKind = 'day-time' | 'day' | 'empty';

export function captureCapsuleKind(due: CaptureDue): CaptureCapsuleKind {
  if (due.date === undefined) return 'empty';
  return due.time === undefined ? 'day' : 'day-time';
}

/**
 * 胶囊那一格**该说相对词还是说日期**。
 *
 * 🔴 这条分档是产品语义，不是措辞，所以它住在这里而不是各端宿主里：
 * 「还剩 5 天」回答了"还有几天"，却省掉了**哪一天** —— 而"猜错了哪一天"是这个字段
 * 唯一致命的错法（`capture.ts` 文件头与时刻芯片那条注释说的是同一件事）。
 * 近三天（含逾期）相对词更有用，更远就必须落到日期上。
 *
 * ⚠️ 2026-11-04 由 e2e 用例抓到：日历落点里点「下周一」，胶囊念的是「还剩 5 天」。
 */
export function captureCapsuleShowsWord(days: number): boolean {
  return days <= 2;
}

/* ========================================================================
 * 三、提交计划（本地日期 → Task 约定）
 * ====================================================================== */

/**
 * 交给宿主 action 层的**纯数据**。⚠️ 不是 op，也不是 `Task`。
 *
 * `dueDate` 是 epoch ms（本地零点），与 `Task.dueDate` 同一个约定；
 * 换算在共享层做完，宿主不再各写一次（两处换算 = 两套时区语义）。
 */
export interface CaptureSubmitPlan {
  readonly title: string;
  /**
   * 补充说明（可选）。
   *
   * 🔴 原始期限和用户补充说明共用备注，只有用户补充说明需要 `descriptionInput` —— 这一行是**挑着给的**：
   * 移动端的新建面板是"一屏只干一件事"的弹层，多一行不挤；
   * web 的捕获条内联在列表顶部，多一行会把整个列表往下推。
   * 两端形状不同是**载体的差别**，不是两个产品。
   */
  readonly description?: string;
  readonly dueDate?: number;
  readonly priority?: Priority;
  /**
   * 这条任务落进**哪一份清单**。省略 = 收集箱。
   *
   * 🔴 它是"用户选出来的数据"，不是宿主自己判断的业务结论：谁都没选的时候
   * 这里就是空，宿主**不许**拿"当前侧栏选中的那一行"之类的界面状态替用户补上
   * （那等于悄悄改变一条任务的落点）。选择器在 `CaptureComposer` 的 `projectPicker`。
   */
  readonly projectId?: string;
  /**
   * 「时间段」的起点（epoch ms，本地零点 + 起点时刻）。
   *
   * 明确开始时间可独立写入。面板选择时间段时，{@link withCaptureRange}
   * 同时写入起点和时长，覆盖输入框推导的起点。见 ADR-0043。
   */
  readonly startDate?: number;
  /**
   * 「时间段」的时长（分钟）。见 {@link startDate}：与它成对。
   */
  readonly durationMinutes?: number;
  /**
   * 重复**预设**（S6）。派生 `repeatRule + repeatDtstart` 在 app-host 的 `create()`
   * （锚点=截止日/今天，与 `setRepeat` 同源）。可选：不选 = 不重复，逐字节不变。
   *
   * ⚠️ 共享层不 import app-host，故这里就地声明同一字面集（与 app-host 的 `RepeatPresetId`
   * 逐字一致）；两端宿主把它原样交给 `addTask({ repeatPreset })`。
   */
  readonly repeatPreset?: CaptureRepeatPreset;
  /**
   * 标签 id 列表（③）。创建时随**同一条** Create op 落到 `Task.tagIds`。
   * 空/未选 = 不带这个键（省略与显式空同一条约定）。校验（去重 + 存在性）在 app-host 的 `create()`。
   */
  readonly tagIds?: readonly string[];
  /**
   * 提醒（S6）：相对**截止时间**的提前量（ms）。需有 `dueDate`，否则无效
   * （app-host 的 `create()` 会先校验）。创建时由 app-host 在任务 Create op 之后补一条
   * Reminder op（提醒是独立实体，两条 op）。
   */
  readonly reminderOffsetMs?: number;
}

/** 重复预设（S6）。与 app-host 的 `RepeatPresetId` 同一字面集。 */
export type CaptureRepeatPreset = 'daily' | 'weekly' | 'weekdays' | 'monthly' | 'yearly';

/**
 * 把选中的清单并进一份已经算好的计划。
 *
 * `null` / `undefined` / 空串都写成**不带这个字段**，而不是带一个 `undefined` ——
 * 与 `toCaptureSubmitPlan` 对 `dueDate` 的约定同一条（省略与显式空在动作层
 * 是两种语义，见 `NewTaskFields`）。
 */
export function withCaptureProject(
  plan: CaptureSubmitPlan,
  projectId: string | null | undefined,
): CaptureSubmitPlan {
  return projectId === null || projectId === undefined || projectId === ''
    ? plan
    : { ...plan, projectId };
}

/**
 * 一段「时间段」：起点（epoch ms）+ 时长（分钟）。二者**同比出现**。
 *
 * 时长下限取 5 分钟、上限 480 分钟（8h），与 `actions.ts#setSchedule` 的夹取同一口径，
 * 免得面板给一个 0 或负数再被下游静默夹掉 —— "界面说的"与"落库的"必须同一份数。
 */
export interface CaptureRange {
  readonly startDate: number;
  readonly durationMinutes: number;
}

/** 面板/宿主能给出的时间段边界（与 `Task.startDate + durationMinutes` 一致）。 */
export const CAPTURE_RANGE_MIN_MINUTES = 5;
export const CAPTURE_RANGE_MAX_MINUTES = 480;

/**
 * 把用户选的「时间段」并进一份已经算好的计划。
 *
 * 🔴 规则与 {@link withCaptureProject} 同款：**不合法就原样返回**，绝不写半截字段。
 *   · 没有 range（`undefined`）= 用户没选时间段 ⇒ 计划逐字节不变；
 *   · 时长落到 `[5, 480]` 之外 ⇒ 视为非法输入、整段忽略（宁可少一段，也不要一个被下游
 *     悄悄夹过的数 —— 那会让"界面写 600 分钟、落库成了 480"这类错位无从复现）。
 *
 * ⚠️ 一次写入**两个字段**：`startDate` 与 `durationMinutes` 必须同生同灭，
 * 否则 `Task` 那边会得到"只有时长、没有起点"或反之的半截状态。
 */
export function withCaptureRange(
  plan: CaptureSubmitPlan,
  range: CaptureRange | undefined,
): CaptureSubmitPlan {
  if (range === undefined) return plan;
  const { startDate, durationMinutes } = range;
  if (!Number.isFinite(startDate)) return plan;
  if (
    !Number.isFinite(durationMinutes) ||
    durationMinutes < CAPTURE_RANGE_MIN_MINUTES ||
    durationMinutes > CAPTURE_RANGE_MAX_MINUTES
  ) {
    return plan;
  }
  return { ...plan, startDate, durationMinutes };
}

/**
 * 把用户选的**重复预设**并进计划（S6）。`undefined` = 不重复 ⇒ 计划逐字节不变。
 * 预设到 `repeatRule + repeatDtstart` 的派生在 app-host 的 `create()`（锚点语义与 `setRepeat` 同源）。
 */
export function withCaptureRepeatPreset(
  plan: CaptureSubmitPlan,
  preset: CaptureRepeatPreset | undefined,
): CaptureSubmitPlan {
  return preset === undefined ? plan : { ...plan, repeatPreset: preset };
}

/**
 * 把用户选的**标签**并进计划（③）。`undefined` / 空数组 ⇒ 计划逐字节不变（不带 `tagIds`）。
 * 去重在这里先做一次（与 `setTags` 的口径一致：点两次同一个标签不该写 `[a, a]`）；
 * 存在性校验在 app-host 的 `create()`（那里才拿得到标签表）。
 */
export function withCaptureTags(
  plan: CaptureSubmitPlan,
  tagIds: readonly string[] | undefined,
): CaptureSubmitPlan {
  if (tagIds === undefined) return plan;
  const unique = [...new Set(tagIds)];
  return unique.length === 0 ? plan : { ...plan, tagIds: unique };
}

/**
 * 把用户选的**提醒提前量**并进计划（S6）。`undefined` ⇒ 逐字节不变。
 * 提醒是独立 `Reminder` 实体 ⇒ 创建时是「任务 Create op + 提醒 Create op」两条（见 app-host `create()`）。
 */
export function withCaptureReminder(
  plan: CaptureSubmitPlan,
  offsetMs: number | undefined,
): CaptureSubmitPlan {
  return offsetMs === undefined ? plan : { ...plan, reminderOffsetMs: offsetMs };
}

/** 选择器里的一行（`id` = 清单 id；收集箱由 `labels.inbox` 单独画，不是一条 option）。 */
export interface CaptureProjectOption {
  readonly id: string;
  readonly name: string;
}

/**
 * 「这条新建落进哪一份清单」那一行的**受控**形状。
 *
 * 🔴 选择状态住在宿主，共享层只画与回传：这样任务面板与便签板能用同一份行、
 * 而"默认落点是什么"由宿主一次说清（`destinationId = null` 就是收集箱，
 * 共享层不猜、也不替用户补上"当前选中的那一行"）。
 * ⚠️ 这枚字段**刻意不叫 `selectedId`**：那个词在本仓指"列表里当前选中的那一行"，
 * 由 `check:selection-single-source` 按名字登记成面/递送层；这一格是**表单里的落点**，
 * 不是列表选中，借那个名字会被判成"多了一处没人要求它说话的选中面"。
 */
export interface CaptureProjectPicker {
  readonly options: readonly CaptureProjectOption[];
  readonly destinationId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly labels: {
    /** 这一组控件的名字（例如「新建落进哪一份清单」）。 */
    readonly title: string;
    /** 收集箱那一枚的可见文案。 */
    readonly inbox: string;
    /** 此刻的落点是一句**整句**：选中了某份清单。 */
    readonly current: (name: string) => string;
    /** 此刻的落点是一句**整句**：没选 = 收集箱。 */
    readonly currentInbox: string;
    /** 一枚芯片的无障碍名（**一整句**，不用前缀拼裸名）。 */
    readonly optionAria: (name: string) => string;
    /** 收集箱那枚的无障碍名。 */
    readonly inboxAria: string;
  };
}

/**
 * 此刻生效的那一枚落点（含名字）。`undefined` = 收集箱。
 *
 * 🔴 提交与那一行的标题**共用这一枚查询**：选中 id 已不在册时（面板开着的时候
 * 另一台设备把那份清单删了）它一并回退成收集箱。两处各写一份判法，就会出现
 * 界面念着"新建落进「X」"、东西却建进了收集箱。
 */
export function captureSelectedProject(
  picker: CaptureProjectPicker | undefined,
): CaptureProjectOption | undefined {
  if (picker === undefined) return undefined;
  return picker.options.find((option) => option.id === picker.destinationId);
}

/**
 * 规则解析的提交计划。标题为空 → `undefined`（调用方据此禁用按钮 / 不提交）。
 *
 * `dueDate` 走 `@heyta/domain#dueDateToEpoch`（本地日历日 → 本地零点）；
 * 没解析出截止时间就**不带这个字段**，而不是带一个 `undefined`。
 *
 * 🔴 `anchor`（R11 批五："在选中的那一格上直接说一句话"）的优先级是刻意的：
 *   **输入里写出来的日期赢，锚点只是兜底**。反过来（锚点赢）会得到
 *   "在日历上选了 8 号，于是'明天'永远说不进去" —— 那等于把这一格
 *   变成了一个吞掉日期语义的开关。所以顺序是
 *   `覆盖 → 解析出的 → 锚点 → 不带这个字段`（{@link captureDue} 是唯一一处定义）。
 *
 * ⚠️ `override` 是**可选第三参**，不是新的必传项：所有既有调用方（含日历锚点、
 * 移动端面板）不传它时行为与改动前逐字相同。
 */
export function toCaptureSubmitPlan(
  parsed: CaptureParse,
  anchor?: LocalDate,
  override?: CaptureOverride,
  anchorTime?: LocalTime,
): CaptureSubmitPlan | undefined {
  if (!captureCanSubmit(parsed)) return undefined;
  const due = captureDue(parsed, override, anchor, anchorTime);
  return {
    title: parsed.title,
    ...(parsed.starts && due.source !== 'override'
      ? { startDate: dueDateToEpoch(parsed.starts.date, parsed.starts.time) } : {}),
    ...(due.source === 'parsed' && parsed.deadlineText ? { description: parsed.deadlineText } : {}),
    /*
     * 时刻与日期**成对**来自同一次 {@link captureDue} 解析，所以这里不需要
     * 再判"锚点补的日期能不能配解析出的时刻"——`captureDue` 在 `source === 'anchor'`
     * 那一档只取 `anchorTime`（未传时为 `undefined`）。（写成三元判断会是给一条不存在的分支上锁。）
     */
    ...(due.date !== undefined ? { dueDate: dueDateToEpoch(due.date, due.time) } : {}),
    ...(parsed.priority !== undefined ? { priority: parsed.priority } : {}),
  };
}

/** AI 面板确认后交给宿主的字段（与 `AiCapture` 的 `onApply` 同形）。 */
export interface CaptureAiFields {
  readonly title: string;
  /** 本地日期时间串（`YYYY-MM-DD` 或 `YYYY-MM-DDTHH:mm:ss`）。**未做时区转换。** */
  readonly dueDate?: string | undefined;
  readonly priority?: Priority | undefined;
}

/**
 * AI 字段 → 提交计划。
 *
 * 🔴 与规则那条走**同一张 `CaptureSubmitPlan`**，所以"AI 建的任务"和
 * "回车建的任务"在数据上没有任何区别（AI 没有旁路）。
 *
 * ⚠️ 换算失败（模型给了不存在的日期）**当作没给** —— 宁可少一个截止时间，
 * 也不要一个静默错位的日期。`localDateTimeToEpoch` 对非法输入返回 `undefined`。
 *
 * ⚠️ 这里**不**判空标题：迁移前的 `applyCapture` 也没有判（`AiCapture`
 * 自己先 `if (title === '') return`）。加一条新判断属于产品改动，不在这两刀范围。
 */
export function toAiCaptureSubmitPlan(fields: CaptureAiFields): CaptureSubmitPlan {
  const due = fields.dueDate === undefined ? undefined : localDateTimeToEpoch(fields.dueDate);
  return {
    title: fields.title,
    ...(due !== undefined ? { dueDate: due } : {}),
    ...(fields.priority !== undefined ? { priority: fields.priority } : {}),
  };
}

/* ========================================================================
 * 四、交给宿主的"读法"
 * ====================================================================== */

/**
 * 日期芯片的剩余天数（`今天` 为 0，明天为 1，逾期为负）。
 *
 * 🔴 天数由**这里**算（`@heyta/domain#diffDays` + `today`），宿主只负责
 * 把它说成当前语言。迁移前这一步写在 web 组件里 —— 那就是"同一个日期
 * 在两端可以差一天"的种子（移动端真的踩过，见
 * `apps/web/src/lib/due-display.ts` 文件头）。没有 `dueDate` 的芯片返回 `undefined`。
 */
export function captureChipRemainingDays(
  chip: CaptureChip,
  now: number,
): number | undefined {
  if (chip.dueDate === undefined) return undefined;
  return diffDays(today(now), chip.dueDate);
}

/**
 * 优先级 → 词条 key。
 *
 * ⚠️ 这几条是 **`web.capture.*`** 前缀，而移动端也要用它 —— 与第七刀
 * （habits）"复用 `web.habits.*`，零新增同义键"同一个处置：加键要动
 * `packages/i18n`，那是另一条 lane 的地盘。
 */
export type CapturePriorityLabelKey =
  | 'web.capture.priority.high'
  | 'web.capture.priority.medium'
  | 'web.capture.priority.low'
  | 'web.capture.priority.none';

const CAPTURE_PRIORITY_LABEL_KEY: Record<Priority, CapturePriorityLabelKey> = {
  [Priority.High]: 'web.capture.priority.high',
  [Priority.Medium]: 'web.capture.priority.medium',
  [Priority.Low]: 'web.capture.priority.low',
  [Priority.None]: 'web.capture.priority.none',
};

/** 优先级 → 该优先级的词条 key。`undefined` 按 `None` 处理（迁移前的口径）。 */
export function capturePriorityLabelKey(priority: Priority | undefined): CapturePriorityLabelKey {
  return CAPTURE_PRIORITY_LABEL_KEY[priority ?? Priority.None];
}

/**
 * 面板外壳的标题该说什么。
 *
 * 🔴 这条判断**不许住在壳里**（AGENTS §3.5：`apps/*` 里任何一行"决定业务上该怎么做"
 * 都是提取得不够）。移动端那一层是模态：壳起来后输入行既被盖住也不在可及性树里，
 * 标题是"正在给哪句话设截止"唯一的出口；而"没打字就别塞一句话进标题"是判断，
 * 不是措辞 —— 措辞由宿主给（`staticTitle` / `withDraft` 两个都是它自己的词条）。
 *
 * 空格算"没打字"：`"   "` 拼进标题会得到一对空引号，读屏念出来是"给「」选截止日期"。
 */
export function captureDuePanelTitle(
  labels: { readonly staticTitle: string; readonly withDraft: (draft: string) => string },
  subject: string,
): string {
  const trimmed = subject.trim();
  return trimmed === '' ? labels.staticTitle : labels.withDraft(trimmed);
}

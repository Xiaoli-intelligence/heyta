/**
 * 「提醒」这一字段的三件产物
 * ==========================
 *
 * 形状与 `features/tasks/NoteEditor.tsx` / `TaskOrganizer.tsx` / `SubtaskPicker.tsx` 同族：
 * **`<details>` + `<summary>` chip**，有提醒时 chip 常驻（显示条数），
 * 展开才是真正的操作面板。§8.145 把它拆成三件事，各自落在不同地方：
 *
 *   | 产物 | 落在哪 | 是什么 |
 *   |---|---|---|
 *   | `ReminderField` | 详情列（`TaskDetailCard`）**和**行尾那颗 chip 的浮层里 | 编辑本体 |
 *   | `ReminderBadge` | 行尾（详情列画着的时候） | 只读条数，零条不占位 |
 *   | `ReminderPanel` | 行尾（详情列没画的时候） | 入口 chip + 玻璃浮层 + 本体 |
 *
 * 🔴 列表本身（一行提醒是什么状态、能对它做什么、按钮给哪几档提前量）
 * 全部由 `@heyta/ui` 的 `ReminderList` 渲染 —— 与 mobile 是**同一份实现**。
 * 本文件只做四件事：
 *
 *   1. 从 `useReminderStore` 取这一条任务的提醒；
 *   2. 把 `ReminderListLabels` 填成中文/英文（共享层不 import i18n）；
 *   3. 把六个回调接到动作层，并把动作抛出的错误显示出来；
 *   4. **额外渲染"日级以上"的长档位那一排**（W9 ①，见 `LongOffsetTiers`）——
 *      它没并进共享组件，因为共享组件那 6 档与两端的 key 数组是下标契约。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 绝对时刻入口为什么是"正好 1 小时"
 *
 * 没有截止时间的任务算不出相对提前量，共享层只渲染 `labels.absolute`
 * 一个按钮。它的文案 key 是 `reminder.absolute.1h`（「1 小时后提醒」），
 * 所以宿主**必须**用 `now + 1h` 建提醒 —— 文案与默认值分居两处，
 * 键名里的 `1h` 是唯一能把它们绑在一起的地方。写别的时长就是
 * "按钮说 1 小时、实际建 3 天"那类静默错位。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 错误必须显示
 *
 * 动作层对"任务没有截止时间"（`createReminderBeforeDue`）与
 * "超过每任务上限"（`MAX_REMINDERS_PER_TASK`）都是**抛错**。
 * store 把它接进 `error`，这里渲染出来 —— 否则用户点第六个预设得到的
 * 是一个点了没反应的按钮，而没有任何地方会告诉他为什么。
 */

import { useMemo, useState } from 'react';
import { useI18n, type I18nValue, type Locale } from '@heyta/i18n';
import { loadNotificationDefaults } from './notification-defaults-pref.js';
import { suggestedReminderTime, localDateTimeToEpoch, reminderRejection, toLocalDate, type Task } from '@heyta/domain';
import { Button } from '../../components/hta/index.js';
import { ReminderNotifyPanel } from './ReminderNotifyPanel.js';
import './reminder-time.css';
import { HeytaUiProvider, ReminderList, type ReminderListLabels } from '@heyta/ui';
import { Bell } from 'lucide-react';

import { useTaskStore } from '../tasks/store.js';
import { useReminderStore } from './store.js';
import { REMINDER_LONG_TIER_LABEL_KEY, reminderLongTiers } from './reminder-tiers.js';

/** chip 图标尺寸。**不许在 JSX 里散落字面量。** */
const CHIP_ICON_SIZE = 12;

/** 「1 小时后提醒」的那一小时。改它就必须同时改 `reminder.absolute.1h` 的文案。 */
const ABSOLUTE_LEAD_MS = 60 * 60 * 1000;

/**
 * 提前量预设文案的 key，**顺序必须与 `REMINDER_OFFSET_PRESETS_MS` 完全一致**。
 *
 * 🔴 共享组件按**下标**取文案（`labels.offsets[i]` ↔ `offsetPresets()[i]`）。
 * 这里与领域层的数组对不上时，界面会画出"提前 30 分钟"的按钮、
 * 点下去建的却是"提前 1 天"的提醒 —— 那种错**没有任何类型或渲染断言能抓到**，
 * 所以 `apps/web/tests/reminders-panel.spec.tsx` 用
 * `REMINDER_OFFSET_PRESETS_MS.length` 把这条对应关系钉死。
 *
 * ⚠️ 这一份只覆盖**短档位**。日级以上的那一组在
 * `reminder-tiers.ts`（`web.reminder.offset.*`，由本文件的 `LongOffsetTiers`
 * 渲染）—— 它没并进这里，因为并进 `REMINDER_OFFSET_PRESETS_MS` 会同时改到
 * 移动端的下标契约，而移动端没有那几条词条。
 */
export const REMINDER_OFFSET_KEYS = [
  'reminder.offset.0',
  'reminder.offset.5m',
  'reminder.offset.15m',
  'reminder.offset.30m',
  'reminder.offset.1h',
  'reminder.offset.1d',
] as const;

/**
 * 触发时刻 → 人读的字符串。
 *
 * 与 `TrashView.formatDeletedAt` 同一条理由：写死 `'zh-CN'` 会让英文界面
 * 用中文习惯排日期 —— 这是最容易被漏掉的一类"看不见的文案"。
 */
export function formatReminderWhen(at: number, locale: Locale): string {
  return new Date(at).toLocaleString(locale, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** 构造共享 `ReminderList` 的全部文案。字段名与 `ReminderListLabels` 逐项对应，漏了编译不过。 */
export function reminderListLabels(t: I18nValue['t'], locale: Locale): ReminderListLabels {
  const when = (at: number): string => formatReminderWhen(at, locale);
  return {
    title: t('reminder.title'),
    empty: '',
    add: t('reminder.add'),
    // 🔴 顺序 = `REMINDER_OFFSET_PRESETS_MS` 的顺序（见上）。
    offsets: REMINDER_OFFSET_KEYS.map((key) => t(key)),
    snooze: t('reminder.snooze'),
    dismiss: t('reminder.dismiss'),
    remove: t('reminder.remove'),
    noDueDate: t('reminder.hint.noDueDate'),
    absolute: t('reminder.absolute.1h'),
    phase: {
      scheduled: t('reminder.phase.scheduled'),
      snoozed: t('reminder.phase.snoozed'),
      due: t('reminder.phase.due'),
      fired: t('reminder.phase.fired'),
      dismissed: t('reminder.phase.dismissed'),
    },
    // 无障碍名依赖**那一条的时刻**，所以是函数而不是句子。
    a11yRemove: (at) => t('reminder.a11y.remove', { when: when(at) }),
    a11ySnooze: (at) => t('reminder.a11y.snooze', { when: when(at) }),
    a11yDismiss: (at) => t('reminder.a11y.dismiss', { when: when(at) }),
    a11yList: (title) => t('reminder.a11y.list', { title }),
  };
}

/** 空数组必须**引用稳定**：每次渲染给一个新 `[]` 会让下游 memo 白跑。 */
const NO_REMINDERS: readonly never[] = [];

/**
 * 提醒的**编辑本体**（不含展开机关与浮层外壳）。
 *
 * 🔴 为什么单独导出：与备注（`NoteField`，§8.138）、重复（`RepeatField`，§8.141）、
 * 子任务（`SubtaskField`，§8.144）同一形状 —— 这一栏有两个落点（详情列 / 行尾那颗 chip 的
 * `<details>`），两处要的是**同一份语义**：同一份 `labels` 构造（含"顺序必须等于预设数组"那条契约）、
 * 同一个"正好 1 小时"的绝对时刻、同一份错误显示。抄两遍就是 AGENTS §3.5 那两条事故形状。
 *
 * ⚠️ 玻璃外壳（`.ht-compose-panel ht-material`）**留在行尾那一支**，不跟着本体进栏 ——
 * 一栏里出现 `position: absolute` 的浮层面板，用户读到的是"这一格里漂着一块不属于这格的板子"
 * （§8.141 的 R4 就是钉这一档的臂）。
 */
export function ReminderField({ task }: { task: Task }): React.JSX.Element {
  const { t, locale } = useI18n();
  // ⚠️ 取整个 `byTask` 对象，**不要**在 selector 里现算数组：
  // zustand v5 用 `useSyncExternalStore`，selector 每次返回新引用会被判成
  // "快照一直在变" → `Maximum update depth exceeded`（`App.tsx` 记过同类崩溃）。
  const [editor, setEditor] = useState<{ taskId: string; id?: string; value: string }>();
  const [saving, setSaving] = useState(false);
  const editing = editor?.taskId === task.id ? editor : undefined;
  const openTime = (at: number, id?: string) => {
    const d = new Date(at);
    const time = [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
    setEditor({ taskId: task.id, ...(id ? { id } : {}), value: toLocalDate(at) + 'T' + time });
  };
  const byTask = useReminderStore((s) => s.byTask);
  const error = useReminderStore((s) => s.error);
  const addBeforeDue = useReminderStore((s) => s.addBeforeDue);
  const addAbsolute = useReminderStore((s) => s.addAbsolute);
  const snooze = useReminderStore((s) => s.snooze);
  const dismiss = useReminderStore((s) => s.dismiss);
  const remove = useReminderStore((s) => s.remove);
  /**
   * 「现在」取任务 store 的 `now`（每 60s 推进会重渲染），**不读 `Date.now()`**：
   * 同一次渲染里不同提醒跨过触发点会让相位显示不一致，而且没法稳定断言。
   */
  const now = useTaskStore((s) => s.now);

  const reminders = byTask[task.id] ?? NO_REMINDERS;
  const labels = useMemo(() => reminderListLabels(t, locale), [t, locale]);
  const failure = error?.taskId === task.id ? error.message : undefined;
  const message = failure === 'reminder-time-in-use' ? t('web.reminder.conflict') : failure;
  const selected = editing && localDateTimeToEpoch(editing.value);
  const invalid = editing && (selected === undefined || selected <= now || reminderRejection(selected, now) !== undefined);
  const save = async () => {
    if (!editing || saving || selected === undefined || invalid) return;
    setSaving(true);
    try {
      if (editing.id) await useReminderStore.getState().reschedule(editing.id, selected);
      else await addAbsolute(task.id, selected);
      if (!useReminderStore.getState().error) setEditor(undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    /**
     * 🔴 `HeytaUiProvider` 必须包在**这一处**。
     *
     * 面板虽然是 `TaskList` 的 `renderTrailing` 渲染出来的（那棵树已经在
     * Provider 之内），但 `ReminderList` 会 `useHeytaUiTheme()`，而
     * `check:ui-provider` 的静态扫描**看不穿 render prop** —— 不在这里补一层，
     * 门禁会把它报成"落在 Provider 子树之外"（与 NotesView 同一条纪律）。
     */
    <HeytaUiProvider>
      <ReminderList
        customAction={editing ? null : (
          <Button tone="ghost" size="sm" data-testid="reminder-custom" onClick={() => openTime(suggestedReminderTime(task.dueDate, Date.now(), loadNotificationDefaults()))}>
            {t('web.reminder.custom')}
          </Button>
        )}
        reminders={reminders}
        now={now}
        hasDueDate={task.dueDate !== undefined}
        editTime={{
          label: when => t('web.reminder.editTime', { when }),
          open: (id, at) => openTime(at, id),
        }}
        onAdd={(offsetMs) => {
          void addBeforeDue(task.id, offsetMs);
        }}
        // 🔴 正好 1 小时 —— 与 `reminder.absolute.1h` 的文案是同一个契约（见文件头）。
        onAddAbsolute={() => {
          void addAbsolute(task.id, Date.now() + ABSOLUTE_LEAD_MS);
        }}
        // 传的是**提醒自己的 id**，不是 taskId（共享层与动作层的契约）。
        onSnooze={(entityId) => {
          void snooze(entityId);
        }}
        onDismiss={(entityId) => {
          void dismiss(entityId);
        }}
        onRemove={(entityId) => {
          void remove(entityId);
        }}
        labels={labels}
        formatWhen={(at) => formatReminderWhen(at, locale)}
        testID={`reminder-list-${task.id}`}
      />

      {/*
        日级以上的长档位（W9 ①）。共享的 `ReminderList` 只渲染
        `REMINDER_OFFSET_PRESETS_MS` 那 6 档（下标契约，移动端共用），
        所以"提前 2 天 / 3 天 / 1 周 / 30 天"是 web 自己这一排。
        没有截止时间时整组不渲染（相对提前量没有参照物，点了必然抛错）。

        🔴 它跟着**编辑本体**走，不留在行尾那一支：这一栏有两个落点，
        少搬一处就是"栏里能选到 30 天、行尾选不到"，而两处理应说同一句话。
      */}
      <LongOffsetTiers taskId={task.id} hasDueDate={task.dueDate !== undefined} />

      {editing ? (
        <div className="ht-detail__reminder-time">
          <input
            type="datetime-local"
            data-testid="reminder-time"
            aria-label={t('web.reminder.time')}
            value={editing.value}
            disabled={saving}
            onChange={event => setEditor({ ...editing, value: event.target.value })}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                if (event.key === 'Enter') void save();
                else setEditor(undefined);
              }
            }}
          />
          <Button tone="ghost" size="sm" disabled={saving} onClick={() => setEditor(undefined)}>
            {t('web.reminder.cancel')}
          </Button>
          <Button tone="primary" size="sm" disabled={saving || invalid} data-testid="reminder-save" onClick={() => void save()}>
            {t('web.reminder.save')}
          </Button>
          {invalid && <span role="alert">{t('web.reminder.invalidTime')}</span>}
        </div>
      ) : null}
      {reminders.length > 0 && <ReminderNotifyPanel compact />}
      {message !== undefined && !invalid && (
        <p className="ht-settings__hint" role="alert">
          {message}
        </p>
      )}
    </HeytaUiProvider>
  );
}

/**
 * 行尾那枚**只读徽标** —— 编辑本体搬进栏里之后，列表还要能看出"这一条挂了几条提醒"。
 *
 * 🔴 刻意不是第二份编辑器：没有 `<details>`、没有 `ReminderList`、没有按钮。
 * ⚠️ 没挂提醒时**不占位**（拍板 #8 的 `record` 档）：原来那颗 chip 在零提醒时显示的是
 * 「提醒」二字 = 入口，而入口现在住在栏里的区块头 —— 把它留在行上就是一份"两处都能开始编辑"。
 */
export function ReminderBadge({ task }: { task: Task }): React.JSX.Element | null {
  // 返回的是**数字**而不是数组：selector 给新引用会被 zustand 判成"快照一直变"（上面那条崩溃）。
  const count = useReminderStore((s) => s.byTask[task.id]?.length ?? 0);
  if (count === 0) return null;
  return (
    <span className="ht-chip ht-chip--on" data-testid={`task-reminder-badge-${task.id}`}>
      <Bell size={CHIP_ICON_SIZE} aria-hidden="true" />
      <span>{String(count)}</span>
    </span>
  );
}

/**
 * 行尾那一颗**提醒 chip**：详情列没在画的时候，编辑本体就住在这它的 `<details>` + 玻璃面板里。
 *
 * ⚠️ 与 `NoteEditor` / `TaskRepeat` / `SubtaskPicker` 同一条：由 `App.tsx` 的
 * `taskPaneInColumn` **条件挂载**，栏里画着的时候这里整个不渲染。
 */
export function ReminderPanel({ task }: { task: Task }): React.JSX.Element {
  const { t } = useI18n();
  const byTask = useReminderStore((s) => s.byTask);
  const reminders = byTask[task.id] ?? NO_REMINDERS;

  return (
    <details className="ht-compose--popover">
      {/*
        有提醒时常驻一个**实心** chip 并显示条数 —— 扫一眼列表就知道
        哪些任务挂了提醒、各挂了几条。没有提醒时退成一个低调的入口。
        ⚠️ 无障碍名带上任务标题：读屏用户在一长串列表里听到二十个「提醒」
        无从分辨要展开哪一个。
      */}
      <summary
        className={reminders.length > 0 ? 'ht-chip ht-chip--action ht-chip--on' : 'ht-chip ht-chip--action'}
        aria-label={t('reminder.a11y.list', { title: task.title })}
      >
        <Bell size={CHIP_ICON_SIZE} aria-hidden="true" />
        <span>{reminders.length > 0 ? String(reminders.length) : t('reminder.title')}</span>
      </summary>

      {/* 玻璃外壳属于行尾这一支（"这一格在哪儿画"的细节）；本体自带 `HeytaUiProvider`。 */}
      <div className="ht-compose-panel ht-material">
        <ReminderField task={task} />
      </div>
    </details>
  );
}

/**
 * 「更早」那一排（W9 ①）。
 *
 * 为什么**不**并进上面共享 `ReminderList` 的那一排：那一排的数字来自
 * `REMINDER_OFFSET_PRESETS_MS`，与两端各自手抄的 key 数组是**下标契约**，
 * 而移动端还没有这几档的词条（`offsetMessageKey` 的 `default` 会抛）。
 * ⇒ 长档位是**另一个数组**、由 web 自己渲染，共享层与移动端一字未动。
 *
 * 三条约束：
 *  1. **没有截止时间时整组不渲染** —— 与共享层砍掉「截止时」那一档同一条理由：
 *     没有参照物的相对提前点下去必然让 `createReminderBeforeDue` 抛错，
 *     那不是一个"少一个按钮"，是"多一个必然失败的按钮"。
 *  2. **只走 `addBeforeDue`**（同一个 op 构造、同一个动作层），这里零判断。
 *  3. **零新样式**：容器用既有的 `.ht-settings__chips`（flex-wrap + gap），
 *     按钮用既有的 `.ht-chip`（与头像菜单/语言切换同一对），词条走 i18n。
 *     `check:row-single-source` 的 `ht-*` 族基线与 `check:l4` 的内联基线
 *     因此都不受影响。
 */
function LongOffsetTiers({
  taskId,
  hasDueDate,
}: {
  taskId: string;
  hasDueDate: boolean;
}): React.JSX.Element | null {
  const { t } = useI18n();
  const addBeforeDue = useReminderStore((s) => s.addBeforeDue);
  if (!hasDueDate) return null;
  const tiers = reminderLongTiers((key) => t(key));
  return (
    <div data-testid="reminder-long-offsets">
      <p className="ht-settings__hint">{t(REMINDER_LONG_TIER_LABEL_KEY)}</p>
      <div
        className="ht-settings__chips"
        role="group"
        aria-label={t(REMINDER_LONG_TIER_LABEL_KEY)}
      >
        {tiers.map((tier, index) => (
          <button
            key={tier.offsetMs}
            type="button"
            className="ht-chip ht-chip--action"
            data-testid={`reminder-long-add-${String(index)}`}
            onClick={() => {
              void addBeforeDue(taskId, tier.offsetMs);
            }}
          >
            {tier.label}
          </button>
        ))}
      </div>
    </div>
  );
}

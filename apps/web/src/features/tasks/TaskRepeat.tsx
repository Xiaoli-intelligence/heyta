/**
 * 任务行上的「重复」控件（B2-3 的 Web 入口 + 自定义 RRULE）
 * ==========================================================
 *
 * 🔴 **这个文件补的是 Web 端的一个真实空洞。**
 *
 * 在此之前，「重复」在仓库里的状态是**两端不一致**的：`Task.repeatRule` /
 * `repeatDtstart` 有字段、`TaskActions.setRepeat` 有动作、`repeatPresets` 有
 * 产品语义（"每周"到底是哪一天、"工作日"包含哪几天），移动端的任务详情里
 * 也早就能设 —— 而 **Web 端一个入口都没有**。也就是说：同一个用户在手机上
 * 设的重复，到 Web 上连"看得见"都做不到，更别说改。
 *
 * 这一刀补两件事：
 *   1. **Web 入口**：不重复 / 每天 / 每周 / 工作日 / 每月（与移动端同一套预设，
 *      规则串由 `@heyta/app-host` 的 `repeatPresetRule()` 构造）；
 *   2. **自定义 RRULE**：一个文本输入 + 校验。这是移动端也**还没有**的一半 ——
 *      "每两周""每月最后一个工作日"这类规则只能靠它。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 四个刻意的决定
 *
 * 1. **当前规则常驻可见（chip），编辑控件收进 `<details>`** —— 与 `TaskOrganizer`
 *    同一条理由：扫一眼列表要能看出哪些任务是重复的。
 * 2. **不是预设的规则必须显示出来**（例如另一台设备设的"每两周"）。否则面板看
 *    上去像"这条任务不重复"，而用户一点「每天」就把那条规则悄悄换掉了。
 * 3. **校验在调用前做，错误就地显示**。`setRepeat` 对非法规则会**抛**，
 *    但我们不该让用户靠一次失败来发现"这个串不合法"。
 * 4. **原始 RRULE 输入收进「高级」（W6，审计 §4.6）**：默认只显示预设与当前
 *    规则（预设那一组单选里「自定义：{rule}」那一项就是规则描述），
 *    自定义 RRULE 的文本框放进一枚**默认折叠**的 `<details>`（summary「高级」）。
 *    "每两周""每月最后一个工作日"这类规则是**少数人**的进阶能力，让它常驻
 *    等于把一串 `FREQ=WEEKLY;INTERVAL=2;BYDAY=MO` 摆在大多数用户眼前。
 *    展开后的校验行为与收进之前**逐字不变**（同一只输入框、同一枚应用按钮、
 *    同一条就地报错）。
 *    ⚠️ 这枚 `<details>` 属于**编辑本体**而不是行尾浮层外壳：`RepeatField` 的
 *    两个落点（行尾浮层 `TaskRepeat` 与栏里那一格 `TaskDetailCard`）**一致生效** ——
 *    刻意不做"行尾展开、栏里常驻"的分叉，两处同一只控件折叠态不同，
 *    用户会把"这边找不到输入框"读成"功能丢了"。
 *
 * 🔴 本文件里**没有一行业务逻辑**：预设有哪几个、锚点怎么钉、非法规则怎么判、
 * 缺截止日时要不要顺手补一个 —— 全在 `@heyta/app-host` / `@heyta/domain`。
 * 这里只做两件事：把用户想要的那条规则算出来，然后交给 store。
 */

import { useState } from 'react';

import { REPEAT_PRESET_IDS, repeatPresetRule, type RepeatPresetId } from '@heyta/app-host';
import { cssVar } from '@heyta/design-system';

import { FormField } from '../../lib/form/FormField.js';
import { isValidRecurrenceRule, toLocalDate, type Task } from '@heyta/domain';
import { useI18n, type MessageKey } from '@heyta/i18n';
import { Repeat } from 'lucide-react';

/** chip 与图标尺寸。**不许在 JSX 里散落字面量。** */
const CHIP_ICON_SIZE = 12;
const TRIGGER_ICON_SIZE = 14;

/** 预设 → 词条。**穷举**：加一个预设却忘了加词条会编译失败。 */
const PRESET_LABEL_KEYS: Record<RepeatPresetId, MessageKey> = {
  daily: 'web.repeat.daily',
  weekly: 'web.repeat.weekly',
  weekdays: 'web.repeat.weekdays',
  monthly: 'web.repeat.monthly',
  yearly: 'web.repeat.yearly',
};

/**
 * 「完成后顺延」那一行的排版。模块级常量，不是 JSX 里的 `style={{…}}` 字面量
 * （后者会被 `scripts/check-l4-no-style.mjs` 的棘轮计进数，而本文件已经欠着一枚）。
 */
const afterCompletionRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: cssVar('space.2'),
  fontSize: cssVar('font-size.sm'),
};

const afterCompletionHintStyle: React.CSSProperties = {
  display: 'block',
  fontSize: cssVar('font-size.xs'),
  color: cssVar('color.foreground-muted'),
};

/** 自定义输入的两种失败。用**结构化枚举**而不是文案，文案由词条表给。 */
type CustomError = 'empty' | 'invalid';

const CUSTOM_ERROR_KEYS: Record<CustomError, MessageKey> = {
  empty: 'web.repeat.error.empty',
  invalid: 'web.repeat.error.invalid',
};

/**
 * 锚点必须与 `TaskActions.setRepeat` 将要钉的**同一个日期**
 * （`dueDate ? toLocalDate(dueDate) : today`）—— 否则「每周」会选中锚点
 * 所在那一周的另一天，用户看到的日期和他点的那一项对不上。
 *
 * 🔴 徽标与编辑本体**共用这一份判定**：分成两份就是两套裁决标准 ——
 * 症状是"chip 显示「每天」而面板里单选停在「不重复」"，两边都没报错。
 */
function repeatView(task: Task, now: number): {
  anchor: string;
  current: string | undefined;
  activePreset: RepeatPresetId | undefined;
  customRule: string | undefined;
} {
  const anchor = toLocalDate(task.dueDate ?? now);
  const current = task.repeatRule;
  const activePreset =
    current === undefined
      ? undefined
      : REPEAT_PRESET_IDS.find((id) => repeatPresetRule(id, anchor) === current);
  /** 不属于任何预设的规则（另一台设备设的，或用户自定义的）。 */
  return { anchor, current, activePreset, customRule: current !== undefined && activePreset === undefined ? current : undefined };
}

const chipStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: cssVar('space.1'),
  padding: `${cssVar('space.1')} ${cssVar('space.2')}`,
  borderRadius: cssVar('radius.full'),
  fontSize: cssVar('font-size.xs'),
  color: cssVar('color.foreground-muted'),
  whiteSpace: 'nowrap',
};

/*
 * 「高级」折叠区（W6，审计 §4.6）的两枚样式 —— 模块级常量而不是 JSX 里的
 * `style={{…}}` 字面量：后者会被 `scripts/check-l4-no-style.mjs` 计进棘轮。
 * summary **保留**浏览器自带的展开三角：这是行内折叠机关（不是行尾那颗
 * 纯图标 chip 触发器），三角本身就是"这里能展开"的提示，藏掉它就要另画一个。
 */
const advancedSummaryStyle: React.CSSProperties = {
  cursor: 'pointer',
  fontSize: cssVar('font-size.xs'),
  color: cssVar('color.foreground-muted'),
};

const advancedBodyStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: cssVar('space.2'),
  marginTop: cssVar('space.1'),
};

/**
 * 行尾那枚**只读**徽标（`record` 档：没设重复就整个不出现）。
 *
 * 🔴 工单 §8.141 起它也是"栏里那一格拿着编辑器时，列表侧剩下的唯一痕迹"——
 * 与 `NoteBadge` 同一条不变量：同一字段任何时刻只有一个编辑器所有者，
 * 但"扫一眼要能看出哪些任务是重复的"这一档不能因为搬进栏里就丢掉。
 * 不属于任何预设的规则显示原串（它本来就是用户或另一台设备输入的）。
 */
export function RepeatChip({ task, now }: { task: Task; now: number }): React.JSX.Element | null {
  const { t } = useI18n();
  const { current, activePreset } = repeatView(task, now);
  const chipText =
    current === undefined
      ? undefined
      : activePreset !== undefined
        ? t(PRESET_LABEL_KEYS[activePreset])
        : t('web.repeat.customChip', { rule: current });
  if (chipText === undefined) return null;
  return (
    <span style={chipStyle} data-testid="task-chip-repeat">
      <Repeat size={CHIP_ICON_SIZE} aria-hidden="true" />
      {chipText}
    </span>
  );
}

/**
 * 「重复」的**编辑本体**：预设单选 + 自定义 RRULE + 就地校验。
 *
 * 🔴 一份实现、两个落点：行尾那颗 chip 展开的浮层（`TaskRepeat`）与栏里那一格
 * （`TaskDetailCard`）。浮层的玻璃面板外壳**不在这里** —— 它是"在哪儿画"的细节，
 * 不是字段本体；把它留在调用方，栏里那一格才不会拿到一枚 `position: absolute` 的浮层。
 */
export function RepeatField({
  task,
  onSetRepeat,
  onSetAfterCompletion,
  now,
}: {
  task: Task;
  /** 传 `undefined` 表示取消重复。 */
  onSetRepeat: (rule: string | undefined) => void;
  /**
   * 开 / 关「完成后顺延」（契约见 `TaskActions.setRepeatAfterCompletion`）。
   *
   * 🔴 必传而不是可选：这一格与"换节奏"是**两个意图、两个 op**（§3.4），
   * 可选参数会让某个落点悄悄漏掉它 —— 漏掉的症状是"界面画了勾，勾了什么也没发生"。
   */
  onSetAfterCompletion: (on: boolean) => void;
  /** 用于算锚点（`dueDate` 缺省时按"今天"算）。 */
  now: number;
}): React.JSX.Element {
  const { t } = useI18n();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<CustomError | undefined>(undefined);

  const { anchor, current, activePreset, customRule } = repeatView(task, now);

  /** 应用自定义 RRULE。**先校验再调用** —— 不靠一次失败来告诉用户串不合法。 */
  const applyCustom = (): void => {
    const rule = draft.trim();
    if (rule === '') {
      setError('empty');
      return;
    }
    if (!isValidRecurrenceRule(rule)) {
      setError('invalid');
      return;
    }
    setError(undefined);
    onSetRepeat(rule);
    setDraft('');
  };

  return (
    <>
  <fieldset
        style={{
          margin: 0,
          padding: 0,
          border: 'none',
          display: 'flex',
          flexDirection: 'column',
          // 同 `TaskOrganizer` 那一族：一行 = 一枚**独立**的单选，用的是控件↔控件的节奏。
          // 实测这一列 6 行之间原本只有 4px；仓内其余单选/复选组一律 space.2 起。
          gap: cssVar('space.2'),
        }}
      >
        <legend
          style={{
            padding: 0,
            // `legend` 不是 flex item，上面那个 gap 管不到它 ⇒ 不写就是 0px 贴住第一行。
            marginBottom: cssVar('space.1'),
            fontSize: cssVar('font-size.xs'),
            color: cssVar('color.foreground-muted'),
          }}
        >
          {t('web.repeat.legend')}
        </legend>

        {/*
          🔴 单选的 `name` **必须带上任务 id**：不带的话，同一页里所有
          任务行的单选会变成**同一组** —— 点第二条任务的「每天」会把
          第一条任务的选中态取消掉，而数据其实没变（纯视觉的假象）。
        */}
        {(() => {
          const groupName = `repeat-${task.id}`;
          const option = (
            value: string,
            label: string,
            checked: boolean,
            onPick: () => void,
          ): React.JSX.Element => (
            <label
              key={value}
              style={{ display: 'flex', alignItems: 'center', gap: cssVar('space.2') }}
            >
              <input
                type="radio"
                name={groupName}
                checked={checked}
                aria-label={t('web.repeat.optionAria', { label, title: task.title })}
                onChange={onPick}
              />
              {label}
            </label>
          );

          return (
            <>
              {option(t('web.repeat.none'), t('web.repeat.none'), current === undefined, () => {
                onSetRepeat(undefined);
              })}
              {REPEAT_PRESET_IDS.map((id) => {
                const label = t(PRESET_LABEL_KEYS[id]);
                return option(label, label, activePreset === id, () => {
                  const rule = repeatPresetRule(id, anchor);
                  // 锚点非法时 `repeatPresetRule` 返回 undefined。
                  // **什么都不做**而不是发一条垃圾规则：一条 `BYDAY=undefined`
                  // 能通过 `isValidRecurrenceRule`（FREQ 还在），但一次都不命中。
                  if (rule === undefined) return;
                  onSetRepeat(rule);
                });
              })}
              {/* 不是预设的规则必须显示出来，否则面板看上去像"不重复"。 */}
              {customRule !== undefined &&
                option(
                  t('web.repeat.customChip', { rule: customRule }),
                  t('web.repeat.customChip', { rule: customRule }),
                  true,
                  () => {
                    onSetRepeat(undefined);
                  },
                )}
            </>
          );
        })()}
      </fieldset>

      {/* ── 自定义 RRULE（收进「高级」，W6 / 审计 §4.6）──────────────────
          🔴 默认**折叠**：预设单选（含「自定义：{rule}」那一项）常驻可见，
          原始 RRULE 文本框只有展开后才出现。展开后的校验/应用/报错与收进之前
          逐字同一条路 —— 这里只挪了**住址**，没动**行为**。
          这枚 `<details>` 不带 `open` 属性 = 默认收起；`data-testid` 供判据
          钉"默认不可见、展开后可见"这一档。 */}
      {/*
        「完成后顺延」只在**已经有规则**时出现：没有规则就没有"下一次"，
        画出来是一枚按下去不会有任何变化的勾（同 `B3 标签` 那格定的规矩）。
      */}
      {current === undefined ? null : (
        <label
          data-testid="task-repeat-after-completion-row"
          style={afterCompletionRowStyle}
          htmlFor="task-repeat-after-completion"
        >
          <input
            id="task-repeat-after-completion"
            type="checkbox"
            data-testid="task-repeat-after-completion"
            checked={task.repeatAfterCompletion === true}
            onChange={(event) => {
              onSetAfterCompletion(event.target.checked);
            }}
          />
          <span>
            {t('web.repeat.afterCompletion')}
            <span style={afterCompletionHintStyle}>{t('web.repeat.afterCompletionHint')}</span>
          </span>
        </label>
      )}

      <details data-testid="task-repeat-advanced">
        <summary style={advancedSummaryStyle}>{t('web.tasks.detail.advanced')}</summary>
        <div style={advancedBodyStyle}>
          <FormField
            id="task-repeat-custom-input"
            label={t('web.repeat.customLabel')}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                value={draft}
                placeholder={t('web.repeat.customPlaceholder')}
                aria-label={t('web.repeat.customAria', { title: task.title })}
                data-testid="task-repeat-custom-input"
                onChange={(event) => {
                  setDraft(event.target.value);
                  // 用户一开始改输入就把上一次的报错清掉 —— 让错误信息跟着输入走。
                  setError(undefined);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    applyCustom();
                  }
                }}
              />
            )}
          </FormField>
          <div style={{ display: 'flex', alignItems: 'center', gap: cssVar('space.2') }}>
            <button type="button" data-testid="task-repeat-custom-apply" onClick={applyCustom}>
              {t('web.repeat.apply')}
            </button>
            {error !== undefined && (
              <span
                role="alert"
                data-testid="task-repeat-error"
                style={{ fontSize: cssVar('font-size.xs'), color: cssVar('color.danger') }}
              >
                {t(CUSTOM_ERROR_KEYS[error])}
              </span>
            )}
          </div>
        </div>
      </details>
    </>
  );
}

/**
 * 行尾那一整块：只读徽标 + `<details>` 触发的玻璃浮层。
 *
 * 🔴 浮层外壳（`.ht-material` + `position: absolute`）**只活在这里** ——
 * 它是"这一格在哪儿画"的细节。栏里那一格直接挂 `RepeatField`，
 * 拿到的是同一片控件而不是一枚贴着行右侧的浮层。
 */
export function TaskRepeat({
  task,
  onSetRepeat,
  onSetAfterCompletion,
  now,
}: {
  task: Task;
  onSetRepeat: (rule: string | undefined) => void;
  onSetAfterCompletion: (on: boolean) => void;
  now: number;
}): React.JSX.Element {
  const { t } = useI18n();
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: cssVar('space.2'),
        position: 'relative',
      }}
    >
      <RepeatChip task={task} now={now} />

      <details>
        {/* 无障碍名带上任务标题：一长串列表里听到二十个「重复」无从分辨。 */}
        <summary
          aria-label={t('web.repeat.summary', { title: task.title })}
          data-testid="task-repeat-summary"
        >
          <Repeat size={TRIGGER_ICON_SIZE} aria-hidden="true" />
        </summary>

        <div
          className="ht-material"
          style={{
            position: 'absolute',
            zIndex: cssVar('z.popover'),
            insetInlineEnd: 0,
            marginBlockStart: cssVar('space.2'),
            padding: cssVar('space.3'),
            display: 'flex',
            flexDirection: 'column',
            gap: cssVar('space.3'),
            borderRadius: cssVar('radius.lg'),
            boxShadow: cssVar('shadow.lg'),
          }}
        >
          <RepeatField
            task={task}
            onSetRepeat={onSetRepeat}
            onSetAfterCompletion={onSetAfterCompletion}
            now={now}
          />
        </div>
      </details>
    </span>
  );
}

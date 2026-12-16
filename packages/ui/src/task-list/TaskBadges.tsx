/** 任务行按需展示归属、日期、重要标记、子任务和重复信息。
 * 日期按时效着色。优先级已由行首勾选框表达，读屏保留本地化名称。
 * 独立的「重要」旗标仍由任务自身决定。
 */
import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Flag, Folder, ListChecks, Repeat } from 'lucide';
import { HeytaIcon, type HeytaIconData } from '../icon/Icon.js';
import { useHeytaText, useHeytaTokens } from '../theme.js';

const GLYPHS = {
  /** 旗标（`important`）。 */
  flag: Flag,
  /** 子任务进度（`done/total`）的字形。 */
  subtasks: ListChecks,
  repeat: Repeat,
  list: Folder,
} satisfies Record<string, HeytaIconData>;

export interface TaskBadgesProps {
  /** 截止：已本地化的文案，以及是否逾期。逾期由共享层决定用危险色。 */
  readonly due?: { readonly text: string; readonly overdue: boolean; readonly today?: boolean } | null;
  /** 优先级：已本地化的文案 + 颜色（色槽由业务决定，见文件头注释）。 */
  readonly priority?: { readonly text: string; readonly color: string } | null;
  /** 旗标：任务被标记为"重要"（`Task.important`）。为真时画一枚旗标。 */
  readonly flag?: boolean;
  /** 子任务进度：`done`/`total`。`total===0` 或省略时不画（提醒事项的"2/5"）。 */
  readonly subtasks?: { readonly done: number; readonly total: number } | null;
  /** 重复：已本地化的句子。 */
  readonly repeat?: string | null;
  /**
   * 清单归属：**已解析好的清单名**。
   *
   * 🔴 为什么放在本行**最前面**：参照图（滴答清单）行右那段是
   * 「收集箱 · 昨天」—— 归属在截止之前。归属是"这条在哪"，截止是"这条什么时候"，
   * 扫列表时先定位再定时。
   *
   * ⚠️ **不在这里判断"有没有归属"**（那是 `@heyta/ui` 的 `listNameFor` 的责任：
   * 收集箱给"收集箱"这个词、悬空 id 与空名字给 `null`）。这里只认"给了就画" ——
   * 把判断塞进渲染层，就会出现第二个"什么算有归属"。
   */
  readonly list?: string | null;
  /** 日期被分组省略时作为文字兜底，日期存在时补充读屏状态。 */
  readonly overdueLabel?: string;
  readonly iconLabel?: string;
  readonly testID?: string;
}

export function TaskBadges({
  due,
  priority,
  flag = false,
  subtasks,
  repeat,
  list,
  overdueLabel,
  iconLabel,
  testID,
}: TaskBadgesProps): React.JSX.Element | null {
  const tokens = useHeytaTokens();
  const text = useHeytaText();

  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          flexShrink: 1,
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          flexDirection: 'row',
          alignItems: 'center',
          gap: tokens['space.2'],
        },
        item: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: tokens['space.1'] },
      }),
    [tokens],
  );

  const hasDue = due !== null && due !== undefined;
  const hasPriority = priority !== null && priority !== undefined;
  const hasFlag = flag === true;
  const hasSubtasks = subtasks !== null && subtasks !== undefined && subtasks.total > 0;
  const hasRepeat = repeat !== null && repeat !== undefined && repeat !== '';
  const hasList = list !== null && list !== undefined && list !== '';

  // 一个都没有时**返回 null**，而不是渲染一个空的 View。
  // 空 View 也会占掉 `gap` 的间距，让没有徽章的行看起来比有徽章的行矮一截。
  if (!hasDue && !hasPriority && !hasFlag && !hasSubtasks && !hasRepeat && !hasList) return null;

  const dueColor = due?.overdue ? tokens['color.danger']
    : due?.today ? tokens['color.primary'] : tokens['color.foreground-muted'];
  const dueText = due?.text || overdueLabel;

  return (
    <View style={styles.row} testID={testID}>
      {hasList ? (
        <View style={styles.item}>
          <HeytaIcon data={GLYPHS.list} size={tokens['icon.sm']} color={tokens['color.foreground-subtle']} />
          <Text
            style={[text['row-meta'], { color: tokens['color.foreground-muted'] }]}
            numberOfLines={1}
          >
            {list}
          </Text>
        </View>
      ) : null}

      {hasDue && dueText ? (
        <View style={styles.item}>
          <Text
            accessibilityLabel={due.overdue && due.text && overdueLabel ? `${overdueLabel} ${due.text}` : undefined}
            style={[text['row-meta'], { color: dueColor }]}
          >
            {dueText}
          </Text>
        </View>
      ) : null}

      {/* 优先级由勾选框描边表达。读屏保留完整档位名称，不占视觉布局。 */}
      {hasPriority ? (
        <View style={{ position: 'absolute', overflow: 'hidden', width: tokens['border-width.thin'], height: tokens['border-width.thin'] }}
          testID="task-priority-label">
          <Text style={[text['row-meta'], { color: priority.color }]}>{priority.text}</Text>
        </View>
      ) : null}

      {hasFlag ? (
        <View style={styles.item} testID="task-badge-flag">
          <HeytaIcon
            data={GLYPHS.flag}
            size={tokens['icon.sm']}
            color={tokens['color.primary']}
            {...(iconLabel !== undefined ? { label: iconLabel } : {})}
          />
        </View>
      ) : null}

      {hasSubtasks ? (
        <View style={styles.item} testID="task-badge-subtasks">
          <HeytaIcon
            data={GLYPHS.subtasks}
            size={tokens['icon.sm']}
            color={tokens['color.foreground-subtle']}
          />
          <Text style={[text['row-meta'], { color: tokens['color.foreground-muted'] }]}>
            {`${subtasks.done}/${subtasks.total}`}
          </Text>
        </View>
      ) : null}

      {hasRepeat ? (
        <View style={styles.item}>
          <HeytaIcon
            data={GLYPHS.repeat}
            size={tokens['icon.sm']}
            color={tokens['color.foreground-subtle']}
          />
          <Text style={[text['row-meta'], { color: tokens['color.foreground-muted'] }]}>
            {repeat}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

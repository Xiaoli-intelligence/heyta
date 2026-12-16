import { useMemo } from 'react';
import { CalendarDays, CalendarOff, Check, ChevronRight, Clock, Copy, Flag, FolderInput, GitBranch, Tag, Timer } from 'lucide-react';
import { dueLocalDateOf, type Task } from '@heyta/domain';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { canApplySlot, createTaskPlanner, snapshotSchedule } from '@heyta/app-host';
import { priorityChoices, taskContext, taskPanels, type TaskPanel } from '@heyta/ui';
import { useTaskStore } from './store.js';
import { useSyncStore } from '../sync/store.js';
import { dueOnDay, taskFieldActions } from './task-field-actions.js';

export const panelLabels = {
  due: 'web.rowMenu.pickDate', move: 'web.rowMenu.moveTo', tags: 'web.rowMenu.tags', relations: 'web.relations.label',
} as const;
const icons = { move: FolderInput, tags: Tag, relations: GitBranch };
export type RunMenuAction = (action: () => Promise<void | boolean> | void) => void;

export function TaskQuickActions({ task, run, show, onCopy, onFocus, onSchedule }: {
  task: Task;
  run: RunMenuAction;
  show: (field: TaskPanel, trigger: HTMLElement) => void;
  onCopy?: () => Promise<void>;
  onFocus?: () => Promise<boolean>;
  onSchedule: (start: number, minutes: number) => Promise<void>;
}) {
  const { t, locale } = useI18n();
  const { now, entities } = useTaskStore();
  const account = useSyncStore(s => s.accountId);
  const ctx = taskContext(task, now);
  const actions = taskFieldActions(task.id);
  const suggestion = useMemo(() => {
    const result = createTaskPlanner(entities, now, account).inspect(task);
    if (result.current && !result.late && !result.conflicts.length) return;
    const slot = result.slots[0];
    if (!slot) return;
    const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const date = new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' });
    return { slot, label: date.format(slot.start) + ' ' + time.format(slot.start) + '–' + time.format(slot.end) };
  }, [entities, now, task, account, locale]);
  const item = { type: 'button', role: 'menuitem', tabIndex: -1 } as const;
  const icon = { size: ICON_SIZE.sm, 'aria-hidden': true } as const;
  const line = 'ht-row-menu__item';
  return <>
    <div className="ht-row-menu__quick" role="group" aria-label={t('web.due.trigger')}>
      <span aria-hidden="true">{t('web.due.trigger')}</span>
      {ctx.dates.map(({ key, date }) => (
        <button {...item} key={key} data-testid={'task-action-' + key} data-current={ctx.due === date}
          onClick={() => run(() => actions.setDue(...dueOnDay(task, date)))}>
          {key === 'today' ? t('web.plan.today') : key === 'tomorrow' ? t('web.plan.tomorrow') : t('web.rowMenu.nextWeek')}
        </button>
      ))}
      <button {...item} title={t(panelLabels.due)} aria-label={t(panelLabels.due)} aria-haspopup="dialog"
        data-testid="task-action-due" onClick={e => show('due', e.currentTarget)}><CalendarDays {...icon} /></button>
      {dueLocalDateOf(task) && <button {...item} title={t('web.rowMenu.removeDate')} aria-label={t('web.rowMenu.removeDate')}
        data-testid="task-action-clear-due" onClick={() => run(() => actions.setDue(undefined))}><CalendarOff {...icon} /></button>}
    </div>
    <div className="ht-row-menu__quick" role="group" aria-label={t('web.rowMenu.priority')}>
      <span aria-hidden="true">{t('web.rowMenu.priority')}</span>
      {priorityChoices.map(([priority, key]) => (
        <button {...item} key={key} role="menuitemradio" aria-checked={ctx.priority === priority}
          data-testid={'task-action-priority-' + key} data-current={ctx.priority === priority} data-rank={key}
          onClick={() => run(() => actions.pickPriority(priority))}>
          <Flag {...icon} fill={priority ? 'currentColor' : 'none'} />{t(`web.ai.prioritize.priority.${key}`)}
        </button>
      ))}
    </div>
    {suggestion && <button {...item} className={line + ' ht-row-menu__slot'} data-testid="task-action-schedule"
      onClick={() => run(async () => {
        const { slot } = suggestion;
        if (account !== useSyncStore.getState().accountId ||
          !canApplySlot(useTaskStore.getState().entities, Date.now(), task.id, snapshotSchedule(task), slot, account))
          throw new Error('stale_slot');
        await onSchedule(slot.start, slot.minutes);
      })}><Clock {...icon} /><span>{suggestion.label}</span><Check {...icon} />{t('web.plan.accept')}</button>}
    <div className="ht-row-menu__sep" role="separator" />
    {taskPanels.map(field => {
      const Icon = icons[field];
      return <button {...item} key={field} className={line} aria-haspopup="dialog" data-testid={'task-action-' + field}
        onClick={e => show(field, e.currentTarget)}>
        <Icon {...icon} /><span>{t(panelLabels[field])}</span><ChevronRight {...icon} />
      </button>;
    })}
    {ctx.active && onFocus && <button {...item} className={line} data-testid="task-action-focus"
      onClick={() => run(onFocus)}><Timer {...icon} />{t('web.rowMenu.focus')}</button>}
    {onCopy && <button {...item} className={line} data-testid="task-action-copy"
      onClick={() => run(onCopy)}><Copy {...icon} />{t('web.rowMenu.copy')}</button>}
  </>;
}

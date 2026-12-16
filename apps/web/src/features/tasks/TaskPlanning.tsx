import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CalendarClock, ChevronDown, ChevronRight, Clock, Paperclip, TriangleAlert } from 'lucide-react';
import { addDays, formatCompactDate, toLocalDate, type Task } from '@heyta/domain';
import {
  canApplySlot, createTaskPlanner, noteWithoutDependency, scheduleMatches, snapshotSchedule,
  type ScheduleSnapshot, type TaskSlot,
} from '@heyta/app-host';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { Button, Select } from '../../components/hta/index.js';
import { FormField } from '../../lib/form/FormField.js';
import { selection } from '../../lib/selection.js';
import { useSyncStore } from '../sync/store.js';
import { useTaskStore } from './store.js';
import './task-planning.css';

type DayPlan = ReturnType<ReturnType<typeof createTaskPlanner>['next']>;

export type PlanPreview = { id: string; slot?: TaskSlot };
export const PlanPreviewContext = createContext<(preview?: PlanPreview) => void>(() => {});

function useTimeLabel(now: number) {
  const { t, locale } = useI18n();
  const clock = useMemo(() => new Intl.DateTimeFormat(locale, {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }), [locale]);
  const today = toLocalDate(now);
  const day = (ms: number) => toLocalDate(ms) === today ? t('web.plan.today')
    : toLocalDate(ms) === addDays(today, 1) ? t('web.plan.tomorrow') : formatCompactDate(ms, now);
  return ({ start, end }: { start: number; end: number }) => [
    day(start), clock.format(start) + '–' + (toLocalDate(start) === toLocalDate(end) ? '' : day(end) + ' ') + clock.format(end),
  ].join(' ');
}

/** 复用任务详情，建议本身不会触发写入。 */
export function DaySuggestions({ plan, now, onOpen, today, preview }: {
  preview?: PlanPreview;
  plan: DayPlan; now: number; onOpen: (id: string) => void; today: boolean;
}) {
  const { t } = useI18n();
  const label = useTimeLabel(now);
  const { pick, stepText, active, conflict, todaySchedule } = plan;
  const previewing = pick && !active && preview?.id === pick.task.id;
  const row = (item: { task: Task; slot: TaskSlot }, title: string, issue = false, subtitle?: string) => (
    <button key={item.task.id} className="ht-content__plan-row" type="button"
      data-testid={issue ? 'plan-conflict' : item === pick ? 'plan-next' : 'plan-booked'}
      onClick={() => onOpen(item.task.id)}>
      <span className="ht-content__plan-kind" data-conflict={issue || undefined}>
        {issue ? <TriangleAlert size={ICON_SIZE.sm} aria-hidden="true" /> : <CalendarClock size={ICON_SIZE.sm} aria-hidden="true" />}
        {title}
      </span>
      <span className="ht-content__plan-title">
        <span>{item.task.title}</span>
        {subtitle && <small>{subtitle}</small>}
      </span>
      <span className="ht-content__plan-time">{item === pick && previewing
        ? preview.slot ? label(preview.slot) : t('web.plan.slot')
        : label(item.slot)}<ChevronRight size={ICON_SIZE.sm} aria-hidden="true" /></span>
    </button>
  );
  const booked = todaySchedule.map(s => row(s, t('web.plan.planned')));
  return <>
    {conflict && row(conflict, t('web.plan.conflict'), true)}
    {pick && row(pick, active ? t('web.plan.active') : t('web.plan.next'), false,
      stepText ?? (pick.reason === 'due' ? t('web.plan.due') : pick.reason === 'priority' ? t('web.plan.priority') : undefined))}
    {today && (booked.length > 2 ? <details className="ht-content__plans">
      <summary>{t('web.plan.more', { n: booked.length })}</summary>{booked}
    </details> : booked)}
  </>;
}

export function DependencyPicker({ task, close, noteReady }: {
  task: Task; close: () => void; noteReady: boolean;
}) {
  const { t, locale } = useI18n();
  const { entities, now } = useTaskStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const writing = useRef(false);
  const select = useRef<HTMLSelectElement>(null);
  const planner = useMemo(() => createTaskPlanner(entities, now), [entities, now]);
  const candidates = useMemo(() => planner.prerequisiteOptions(task), [planner, task]);
  const dependencies = useMemo(() => planner.context(task).deps, [planner, task]);
  async function change(action: 'add' | 'remove', value: string) {
    if (!value || writing.current) return;
    const store = useTaskStore.getState();
    const current = store.entities.tasks[task.id];
    if (!noteReady || !current || current.note !== task.note) {
      setError(t('web.relations.noteChanged'));
      return;
    }
    const fail = t(action === 'add' ? 'web.plan.dependencyFailed' : 'web.relations.unlinkFailed');
    const note = action === 'add'
      ? createTaskPlanner(store.entities, store.now).noteWithDependency(current, value, locale.startsWith('en'))
      : noteWithoutDependency(current, value);
    if (note === null || (action === 'add' && !note)) { setError(fail); return; }
    writing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await store.setNote(task.id, note);
      if (!select.current?.isConnected) return;
      if (action === 'add') close();
      else requestAnimationFrame(() => select.current?.focus());
    } catch {
      setError(fail);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  return <>
    <FormField id="task-dependency-picker" label={t('web.plan.dependency')} error={error}>
      {field => <div className="ht-input-field__select">
        <select {...field} ref={select} value="" disabled={busy || !noteReady || !candidates.length} data-testid="plan-dependency-picker"
          onChange={event => void change('add', event.currentTarget.value)}>
          <option value="">{t(candidates.length ? 'web.plan.addDependency' : 'web.relations.noDependency')}</option>
          {candidates.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        <ChevronDown size={ICON_SIZE.xs} aria-hidden="true" />
      </div>}
    </FormField>
    {dependencies.map(({ title }) => <div className="ht-detail-relations__dependency" key={title}>
      <span>{title}</span>
      <Button tone="ghost" size="sm" disabled={busy || !noteReady} data-testid="task-dependency-unlink"
        aria-label={t('web.relations.removeDependency', { title })} onClick={() => void change('remove', title)}>
        {t('web.relations.unlink')}
      </Button>
    </div>)}
  </>;
}

export function TaskPlanning({ task }: { task: Task }) {
  const { t } = useI18n();
  const { entities, now } = useTaskStore();
  const account = useSyncStore(s => s.accountId);
  const planner = useMemo(() => createTaskPlanner(entities, now, account), [entities, now, account]);
  const [minutes, setMinutes] = useState<number>();
  const [selected, setSelected] = useState<number>();
  const info = useMemo(() => planner.inspect(task, minutes), [planner, task, minutes]);
  const context = useMemo(() => planner.context(task), [planner, task]);
  const label = useTimeLabel(now);
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<'stale' | 'failed'>();
  const [undo, setUndo] = useState<{ before: ScheduleSnapshot; after: ScheduleSnapshot }>();
  const slot = info.slots.find(s => s.start === selected) ?? info.slots[0];
  const showPreview = useContext(PlanPreviewContext);
  const draft = !info.current && !info.blocked.length && (minutes !== undefined || selected !== undefined);
  useEffect(() => {
    if (!draft) return;
    showPreview({ id: task.id, slot });
    return () => showPreview();
  }, [draft, task.id, slot, showPreview]);
  const hasIssue = info.conflicts.length > 0 || info.late;
  const count = context.notes.length + context.events.length + context.linked.length + context.files.length;

  async function write(proposal?: TaskSlot) {
    if (locked.current) return;
    const store = useTaskStore.getState();
    const latest = store.entities.tasks[task.id];
    const before = snapshotSchedule(task);
    const valid = latest && account === useSyncStore.getState().accountId && (proposal
      ? canApplySlot(store.entities, Date.now(), task.id, before, proposal, account)
      : undo && scheduleMatches(latest, undo.after) &&
        createTaskPlanner(store.entities, Date.now(), account).inspect(latest).eligible);
    if (!valid) {
      store.refreshNow();
      setError('stale');
      return;
    }
    const change = proposal ? { startDate: proposal.start, durationMinutes: proposal.minutes } : undo?.before;
    if (!change) return;
    locked.current = true;
    setPending(true);
    setError(undefined);
    try {
      await store.setSchedule(task.id, change);
      setUndo(proposal ? { before, after: change } : undefined);
      setMinutes(undefined);
      setSelected(undefined);
      store.refreshNow();
    } catch {
      setError('failed');
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  const options = <>
    <div className="ht-detail-plan__line">
      <Clock size={ICON_SIZE.sm} aria-hidden="true" />
      {t('web.plan.suggest')}
      {slot && <Button tone="ghost" size="sm" disabled={pending} data-testid="plan-accept"
        className="ht-detail-plan__apply" leadingIcon={<Check size={ICON_SIZE.sm} aria-hidden="true" />}
        onClick={() => void write(slot)}>
        {info.current ? t('web.plan.move') : t('web.plan.accept')}
      </Button>}
    </div>
    <div className="ht-detail-plan__options">
      <Select hideLabel label={t('web.plan.duration')} testID="plan-duration" disabled={pending}
        value={String(info.minutes)}
        onChange={value => { setMinutes(Number(value)); setSelected(undefined); setError(undefined); }}
        options={info.choices.map(n => ({ value: String(n), label: t('web.plan.minutes', { n }) }))} />
      {slot && <Select hideLabel label={t('web.plan.slot')} testID="plan-slot" disabled={pending}
        value={String(slot.start)} onChange={value => { setSelected(Number(value)); setError(undefined); }}
        options={info.slots.map(s => ({ value: String(s.start), label: label(s) }))} />}
    </div>
    {!slot && <span className="ht-type-caption" data-testid="plan-unavailable">
      {info.expired ? t('web.plan.expired') : info.hasDeadline ? t('web.plan.full') : t('web.plan.noRoom')}
    </span>}
  </>;

  if (!info.eligible && !count && context.deps.length === 0) return null;
  return <section className="ht-detail-plan" data-testid="task-planning">
    {info.eligible && info.current && <div className="ht-detail-plan__line">
      <CalendarClock size={ICON_SIZE.sm} aria-hidden="true" />
      <span data-testid="plan-current">{label(info.current)}</span>
      {undo && scheduleMatches(task, undo.after) &&
        <Button tone="ghost" size="sm" disabled={pending} data-testid="plan-undo" onClick={() => void write()}>
          {t('web.plan.undo')}
        </Button>}
    </div>}
    {info.eligible && hasIssue && <div className="ht-detail-plan__warning" data-testid="plan-warning">
      {info.conflicts.map(c => <div key={c.taskId ?? c.eventId}>
        {t('web.plan.overlap', { name: c.title || t('web.plan.occupied') })}
      </div>)}
      {info.late && <div>{t('web.plan.late')}</div>}
    </div>}
    {context.deps.map(d => <div key={d.title} data-testid="plan-dependency">
      {d.task ? <button type="button" className="ht-detail-plan__link"
        onClick={() => selection.select('task', d.task!.id)}>
        {t(d.done ? 'web.plan.ready' : 'web.plan.blocked', { title: d.title })}
      </button> : t('web.plan.unknown', { title: d.title })}
    </div>)}
    {info.eligible && !info.blocked.length && (info.current && !hasIssue
      ? <details key={info.current.start}><summary>{t('web.plan.review')}</summary>{options}</details>
      : options)}
    {error && <span role="alert">{t(error === 'stale' ? 'web.plan.stale' : 'web.plan.failed')}</span>}
    {count > 0 && <details data-testid="plan-context">
      <summary>{t('web.plan.related', { n: count })}</summary>
      {context.events.map(e => <p key={e.eventId}><b>{t('web.plan.event')}</b>{e.title}<br />{label(e)}</p>)}
      {context.notes.map(note => <p key={note.id}><b>{t('web.plan.note')}</b>{note.text}</p>)}
      {context.linked.map(item => <p key={item.task.id}>
        <b>{t(item.task.completedAt === undefined ? 'web.plan.task' : 'web.plan.history')}</b>
        <button type="button" className="ht-detail-plan__link" onClick={() => selection.select('task', item.task.id)}>
          {item.task.title}
        </button>
        {item.preview && <><br />{item.preview}</>}
      </p>)}
      {context.files.map(file => <p key={file.id}>
        <Paperclip size={ICON_SIZE.sm} aria-hidden="true" /><b>{t('web.plan.file')}</b>
        <button type="button" className="ht-detail-plan__link" onClick={() => selection.select('task', file.taskId)}>
          {file.fileName}
        </button>
        <br />{entities.tasks[file.taskId]?.title}
      </p>)}
    </details>}
  </section>;
}

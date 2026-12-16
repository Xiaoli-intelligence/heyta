import { useMemo, useRef, useState } from 'react';
import { MAX_DURATION_MINUTES, MIN_DURATION_MINUTES, classifyQuadrant, quadrantDefaults, toLocalDate, type Quadrant } from '@heyta/domain';
import { boardDestination, type TaskBoardColumn } from '@heyta/ui';
import { canApplySlot, createTaskPlanner, snapshotSchedule, type ScheduleSnapshot, type TaskSlot } from '@heyta/app-host';
import { useSyncStore } from '../sync/store.js';
import { useI18n } from '@heyta/i18n';
import { Button } from '../../components/hta/index.js';
import { WebModalShell } from '../../lib/dialog/WebModalShell.js';
import { FormField } from '../../lib/form/FormField.js';
import { useDirtyDismissGuard } from '../../lib/form/useDirtyDismissGuard.js';
import { useTaskStore } from './store.js';
import '../../lib/dialog/creation-dialog.css';

type Draft =
  | { kind: 'kanban'; column: TaskBoardColumn; projectId?: string }
  | { kind: 'quadrant'; quadrant: Quadrant; name: (q: Quadrant) => string }
  | { kind: 'rename'; name: string; save: (name: string) => void }
  | { kind: 'timeline'; at: number; task?: { id: string; title: string } };

function dateInput(ms: number | undefined) {
  if (ms === undefined) return '';
  const date = new Date(ms);
  return toLocalDate(ms) + 'T' + [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
}

/** Shared by matrix creation, timeline creation and scheduling a floating task. */
export function BoardEditor({ draft, close }: { draft: Draft; close: () => void }) {
  const { t } = useI18n();
  const now = useTaskStore((state) => state.now);
  const initialName = draft.kind === 'rename' ? draft.name : '';
  const [defaults] = useState(() => draft.kind === 'quadrant' ? quadrantDefaults(draft.quadrant, now) : undefined);
  const initialDate = dateInput(draft.kind === 'timeline' ? draft.at : defaults?.dueDate);
  const [name, setName] = useState(initialName);
  const [date, setDate] = useState(initialDate);
  const [duration, setDuration] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const task = draft.kind === 'timeline' ? draft.task : undefined;
  const entities = useTaskStore(state => task ? state.entities : undefined);
  const account = useSyncStore(state => state.accountId);
  const [suggested, setSuggested] = useState<{ slot: TaskSlot; before: ScheduleSnapshot }>();
  const [stale, setStale] = useState(false);
  const proposal = useMemo(() => {
    const item = task && entities?.tasks[task.id];
    if (!entities || !item) return undefined;
    const slot = createTaskPlanner(entities, now, account).inspect(item, duration ? Number(duration) : undefined).slots[0];
    return slot && { slot, before: snapshotSchedule(item) };
  }, [entities, now, task, duration, account]);
  const { requestDismiss, guard } = useDirtyDismissGuard({
    overlay: 'modal-dirty-form',
    isDirty: () => name !== initialName || date !== initialDate || duration !== '',
    onDismiss: close,
  });
  const at = new Date(date).getTime();
  const fields = { important: defaults?.important, ...(Number.isFinite(at) ? { dueDate: at } : {}) };
  const heading = draft.kind === 'kanban' ? t('web.kanban.to', { name: draft.column.title })
    : draft.kind === 'quadrant'
    ? t('web.quadrant.destination', { name: draft.name(classifyQuadrant({
        id: '', title: name, createdAt: now, updatedAt: now, ...fields,
      }, { now })) })
    : draft.kind === 'rename' ? t('web.quadrant.edit') : task?.title ?? t('web.board.createTask');

  async function save() {
    if (saving.current || (!task && !name.trim())) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const store = useTaskStore.getState();
      if (draft.kind === 'rename') draft.save(name.trim());
      else if (draft.kind === 'kanban') {
        const destination = boardDestination(draft.column);
        await store.addTask(name.trim(), {
          ...(destination.priority !== undefined ? { priority: destination.priority, projectId: draft.projectId } : {}),
          ...(destination.projectId !== undefined ? { projectId: destination.projectId } : {}),
          ...(Number.isFinite(at) ? { dueDate: at } : {}),
        });
      }
      else if (draft.kind === 'quadrant') await store.addTask(name.trim(), fields);
      else {
        const schedule = { startDate: at, ...(duration ? { durationMinutes: Number(duration) } : {}) };
        if (task && suggested && !canApplySlot(store.entities, Date.now(), task.id, suggested.before,
          suggested.slot, useSyncStore.getState().accountId)) {
          store.refreshNow();
          setStale(true);
          return;
        }
        if (task) await store.setSchedule(task.id, schedule);
        else await store.addTask(name.trim(), schedule);
      }
      close();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }

  return (
    <WebModalShell portalToBody policy="modal-dirty-form" testId="board-editor"
      labelledBy="board-editor-heading" initialFocusRef={input} busy={busy}
      overlayClass="ht-create" dialogClass="ht-create__panel ht-create__panel--expanded"
      onCancel={close} onDismissAttempt={requestDismiss} overlayChildren={guard}>
      <header className="ht-create__header">
        <h2 className="ht-type-section-title" id="board-editor-heading" aria-live="polite">{heading}</h2>
      </header>
      <form className="ht-create__form" onSubmit={(e) => { e.preventDefault(); void save(); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault(); }}>
        <div className="ht-create__body">
          {!task && <FormField id="board-name" required label={draft.kind === 'rename' ? t('web.quadrant.name') : t('web.board.taskTitle')}>
            {(field) => <input {...field} ref={input} value={name} autoComplete="off"
              maxLength={draft.kind === 'rename' ? 24 : undefined} onChange={(e) => setName(e.target.value)} />}
          </FormField>}
          {draft.kind !== 'rename' && <FormField id="board-date" required={draft.kind === 'timeline'}
            label={draft.kind === 'timeline' ? t('web.ai.inbound.field.startDate') : t('web.due.trigger')}>
            {(field) => <input {...field} ref={task ? input : undefined} type="datetime-local"
              value={date} onChange={(e) => { setSuggested(undefined); setStale(false); setDate(e.target.value); }} />}
          </FormField>}
          {draft.kind === 'timeline' && <FormField id="board-duration" label={t('web.board.duration')}>
            {(field) => <input {...field} type="number" step="1" min={MIN_DURATION_MINUTES} max={MAX_DURATION_MINUTES} value={duration} onChange={(e) => { setSuggested(undefined); setStale(false); setDuration(e.target.value); }} />}
          </FormField>}
          {proposal && <Button type="button" tone="ghost" data-testid="board-use-slot" disabled={busy}
            onClick={() => {
              setSuggested(proposal);
              setDate(dateInput(proposal.slot.start));
              setDuration(String(proposal.slot.minutes));
              setStale(false);
            }}>
            {t('web.plan.use')} · {dateInput(proposal.slot.start).replace('T', ' ')}
          </Button>}
          {stale && <p role="alert">{t('web.plan.stale')}</p>}
          {failed && <p role="alert">{t('web.board.failed')}</p>}
        </div>
        <footer className="ht-create__footer">
          <div className="ht-create__actions">
            <Button tone="ghost" disabled={busy} onClick={() => requestDismiss('escape')}>{t('mobile.common.cancel')}</Button>
            <Button type="submit" tone="primary" loading={busy} disabled={!task && !name.trim()} data-testid="board-save">
              {draft.kind === 'rename' || task ? t('web.calendar.capture.save') : t('mobile.common.add')}
            </Button>
          </div>
        </footer>
      </form>
    </WebModalShell>
  );
}

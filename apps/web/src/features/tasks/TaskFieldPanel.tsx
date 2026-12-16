import { useRef, useState } from 'react';
import type { Task } from '@heyta/domain';
import { useI18n } from '@heyta/i18n';
import { ICON_SIZE } from '@heyta/design-system';
import { Check, Folder, Inbox } from 'lucide-react';

import { Button } from '../../components/hta/index.js';
import { DueField } from './DueEditor.js';
import { useTaskStore } from './store.js';
import { taskFieldActions } from './task-field-actions.js';
import { TagPickerField, useProjectMoveModel } from './TaskOrganizer.js';

type FieldProps = {
  task: Task;
  field: 'tags' | 'move' | 'due';
  onDone: () => void;
};

/** 父菜单负责定位、返回和焦点。更换任务或面板时清除上一个对象的草稿。 */
export function TaskFieldPanel(props: FieldProps) {
  const { task, field } = props;
  const revision = field === 'due' ? [task.dueDate, task.dueDateLocal] : [];
  return <FieldContent key={[task.id, field, ...revision].join(':')} {...props} />;
}

function FieldContent({ task, field, onDone }: FieldProps) {
  const { t } = useI18n();
  const now = useTaskStore(state => state.now);
  const actions = taskFieldActions(task.id);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const writing = useRef(false);
  const [draft, setDraft] = useState<Pick<Task, 'dueDate' | 'dueDateLocal'>>({
    dueDate: task.dueDate, dueDateLocal: task.dueDateLocal,
  });
  const dirty = draft.dueDate !== task.dueDate || draft.dueDateLocal !== task.dueDateLocal;

  async function save(write: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await write();
      onDone();
    } catch {
      setFailed(true);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return <div className="ht-task-field" data-testid={`task-field-${field}`} aria-busy={busy}>
    {field === 'tags' && <TagPickerField task={task} onSetTags={actions.setTagIds} />}
    {field === 'move' && <MoveChoices task={task} busy={busy} onChoose={id => {
      if (id === task.projectId) onDone();
      else void save(() => actions.move(id));
    }} />}
    {field === 'due' && <>
      <DueField task={{ ...task, ...draft }} now={now} onSetDueDate={(dueDate, dueDateLocal) => {
        if (!writing.current) {
          setFailed(false);
          setDraft({ dueDate, dueDateLocal });
        }
      }} />
      <Button type="button" tone="ghost" size="sm" className="ht-task-field__confirm"
        data-testid="task-field-confirm-due" disabled={!dirty || busy}
        leadingIcon={<Check size={ICON_SIZE.sm} aria-hidden="true" />}
        onClick={() => void save(() => actions.setDue(draft.dueDate, draft.dueDateLocal))}>
        {t('web.organize.confirmDue')}
      </Button>
    </>}
    {failed && <p className="ht-task-field__error" role="alert">{t('web.organize.saveFailed')}</p>}
  </div>;
}

function MoveChoices({ task, busy, onChoose }: {
  task: Task;
  busy: boolean;
  onChoose: (projectId: string | undefined) => void;
}) {
  const { t } = useI18n();
  const { options, inboxBlocked, moveUnavailable } = useProjectMoveModel(task);
  const destinations = [{ id: undefined, label: t('web.organize.inbox'), blocked: inboxBlocked }, ...options];
  const blocked = destinations.some(destination => destination.blocked);
  return <>
    {blocked && <p className="ht-type-caption" role="status">
      {t(moveUnavailable ? 'web.organize.moveBlockedShared' : 'web.organize.sharedDestination')}
    </p>}
    {!options.length && !task.projectId && <p className="ht-type-caption" role="status">
      {t('web.organize.noDestinations')}
    </p>}
    {destinations.map(({ id, label, blocked: disabled }) => {
      const Icon = id ? Folder : Inbox;
      const current = task.projectId === id;
      return <button key={id ?? 'inbox'} type="button" className="ht-task-field__choice"
        data-testid={`task-move-${id ?? 'inbox'}`} aria-current={current} disabled={busy || disabled}
        onClick={() => onChoose(id)}>
        <Icon size={ICON_SIZE.sm} aria-hidden="true" />
        <span>{label}</span>
        {current && <Check size={ICON_SIZE.sm} aria-hidden="true" />}
      </button>;
    })}
  </>;
}

import React, { useState } from 'react';
import { prepareTaskRule, priorityChoices, priorityRule } from '@heyta/app-host';
import { Priority, type Task } from '@heyta/domain';
import { useI18n } from '@heyta/i18n';
import { RecordFields, RecordTable } from './RecordSurface.js';
import { recordSource, type InputField } from './recordEngine.js';
import { Button, Select } from '../../components/hta/index.js';

export function TaskPriorityRule({ rows, current, write, done, fail, children }: {
  children: (toggle: React.ReactNode) => React.ReactNode;
  rows: Task[];
  current: () => Task[];
  write: (entries: {id: string; priority: Priority}[]) => Promise<void>;
  done: () => void;
  fail: (message: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const labels = {
    [Priority.High]: t('mobile.priority.high'), [Priority.Medium]: t('mobile.priority.medium'),
    [Priority.Low]: t('mobile.priority.low'), [Priority.None]: t('mobile.priority.none'),
  };
  const options = priorityChoices.map(value => ({value: String(value), label: labels[value]}));
  const plan = to === '' ? null : prepareTaskRule(rows, priorityRule(Number(to), from ? Number(from) : undefined));
  const fields: InputField[] = [
    {key:'from', kind:'select', label:t('web.records.from'), options:[{value:'any',label:t('web.records.any')},...options]},
    {key:'to', kind:'select', label:t('web.records.to'), options},
  ];
  const changed = new Set(plan?.changes.map(change => change.id));
  const preview = rows.filter(row => changed.has(row.id));
  async function apply() {
    if (!plan || busy) return;
    setBusy(true);
    try {
      // 选中行和预览必须一致，批量操作仍交给原有操作日志。
      const source = recordSource<void, Task[], never, { priority: Priority }>({
        list: async () => current(),
        update: changes => write(changes.map(({id,patch}) => ({id,priority:patch.priority}))),
      });
      const versions = new Map(plan.changes.map(change => [change.id,change.version]));
      await plan.apply(await source.list(), entries => source.update(entries.map(({id,priority}) =>
        ({id, version:versions.get(id) ?? '', patch:{priority}}))));
      done();
    } catch (error) {
      fail(error instanceof Error && error.message === 'STALE_RECORD_PLAN'
        ? t('web.records.stale') : t('web.organize.saveFailed'));
    } finally { setBusy(false); }
  }
  const toggle = (
    <Button tone="ghost" data-testid="task-rule" disabled={!rows.length || busy}
      aria-expanded={open} onClick={() => setOpen(!open)}>{t('web.records.priority')}</Button>
  );
  return <>
    {children(toggle)}
    {open && <div className="pk-record-editor" data-testid="task-rule-editor">
      <RecordFields fields={fields} select={field => (
        <Select key={field.key} label={field.label} disabled={busy} testID={`task-rule-${field.key}`}
          value={field.key === 'from' ? from || 'any' : to}
          placeholder={t('web.records.priority')}
          onChange={field.key === 'from' ? value => setFrom(value === 'any' ? '' : value) : setTo}
          options={[...(field.options ?? [])]} />
      )} />
      <Button tone="primary" data-testid="task-rule-apply" disabled={busy || !plan?.changes.length}
        onClick={() => void apply()}>{t('web.records.apply', {count:plan?.changes.length ?? 0})}</Button>
    </div>}
    {open && preview.length > 0 && <details className="pk-preview">
      <summary>{t('web.records.preview')}</summary>
      <RecordTable rows={preview} label={t('web.records.preview')} columns={[
        { key:'title', label:t('web.records.task'), cell:row => row.title },
        { key:'from', label:t('web.records.from'), cell:row => labels[row.priority ?? Priority.None] },
        { key:'to', label:t('web.records.to'), cell:() => labels[Number(to) as Priority] },
      ]} />
    </details>}
  </>;
}

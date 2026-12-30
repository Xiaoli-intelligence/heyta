import React, { useState } from 'react';
import { prepareTaskRule, priorityChoices, priorityRule } from '@heyta/app-host';
import { Priority, type Task } from '@heyta/domain';
import { useI18n } from '@heyta/i18n';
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
  async function apply() {
    if (!plan || busy) return;
    setBusy(true);
    try {
      await plan.apply(current(), write);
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
      <Select label={t('web.records.from')} value={from || 'any'} disabled={busy}
        onChange={value => setFrom(value === 'any' ? '' : value)}
        options={[{value:'any', label:t('web.records.any')}, ...options]} testID="task-rule-from" />
      <Select label={t('web.records.to')} value={to} disabled={busy} placeholder={t('web.records.priority')}
        onChange={setTo} options={options} testID="task-rule-to" />
      <Button tone="primary" data-testid="task-rule-apply" disabled={busy || !plan?.changes.length}
        onClick={() => void apply()}>{t('web.records.apply', {count:plan?.changes.length ?? 0})}</Button>
    </div>}
  </>;
}

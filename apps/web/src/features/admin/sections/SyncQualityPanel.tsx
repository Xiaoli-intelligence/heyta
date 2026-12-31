import { useState } from 'react';
import type { AdminAnomaliesView } from '@heyta/app-host';
import { useI18n } from '@heyta/i18n/provider';
import { Select } from '../../../components/hta/index.js';

type Report = NonNullable<AdminAnomaliesView['syncQuality']>;
const ratio = (n: number, total: number) => total > 0 ? (100 * n / total).toFixed(1) + '%' : '—';
const duration = (n: number | null) => n === null ? '—' : n.toLocaleString() + ' ms';

export function SyncQualityPanel({ report }: { report: Report }) {
  const { t } = useI18n();
  const [selected, select] = useState('all');
  const modes = {
    readable: t('web.admin.quality.readable'),
    vault: t('web.admin.quality.vault'),
    password: t('web.admin.quality.password'),
  };
  const options = report.groups.map(group => ({
    value: JSON.stringify([group.platform, group.appVersion, group.mode]),
    label: [group.platform, group.appVersion ?? '—', modes[group.mode]].join(' · '),
    group,
  }));
  const active = options.find(item => item.value === selected);
  const stats = active?.group ?? report.total;
  const rows = [
    ['p50', duration(stats.p50)], ['p95', duration(stats.p95)], ['p99', duration(stats.p99)],
    [t('web.admin.quality.within'), ratio(stats.within, stats.arrived + stats.missing)],
    [t('web.admin.quality.arrived'), stats.arrived],
    [t('web.admin.quality.missing'), stats.missing],
    [t('web.admin.quality.pending'), stats.pending],
    [t('web.admin.quality.unknown'), stats.unknown],
  ] as const;
  const transport = [
    [t('web.admin.quality.online'), stats.online, stats.pulses],
    [t('web.admin.quality.retryShare'), stats.retrySessions, stats.sessions],
    [t('web.admin.quality.retry'), stats.reconnected, stats.retries],
    [t('web.admin.quality.recovered'), stats.recovered, stats.withoutHint],
  ] as const;
  return (
    <section className="ht-settings__admin-detail hta-quality" data-testid="admin-sync-quality">
      <h4 className="ht-settings__admin-h5">{t('web.admin.quality.title')}</h4>
      <Select id="admin-quality-group" label={t('web.admin.quality.group')} onChange={select}
        value={active?.value ?? 'all'} testID="admin-quality-group"
        options={[{ value: 'all', label: t('web.admin.quality.all') }, ...options]} />
      {report.truncated && <p role="status">{t('web.admin.quality.limit')}</p>}
      <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <dl>{transport.map(([label, n, total]) => (
        <div key={label}><dt>{label}</dt><dd>{ratio(n, total)} <small>{n} / {total}</small></dd></div>
      ))}</dl>
      <details>
        <summary>{t('web.admin.quality.description')}</summary>
        <p>{t('web.admin.quality.help')}</p>
        <p>{t('web.admin.quality.helpTransport')}</p>
      </details>
    </section>
  );
}

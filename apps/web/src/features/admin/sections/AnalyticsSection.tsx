import type { AdminRetentionItem } from '@heyta/app-host';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import { Activity, Bot, CalendarDays, CalendarRange, UserPlus, Users, type LucideIcon } from 'lucide-react';

import { DataTable, ListState, type DataTableColumn } from '../../../components/hta/index.js';
import type { AdminStoreState } from '../store.js';

function KpiCard(props: {
  labelKey: MessageKey;
  value: number;
  icon: LucideIcon;
  color: string;
  testID: string;
}): React.JSX.Element {
  const { t } = useI18n();
  const Icon = props.icon;
  return (
    <div className="hta-kpi-card" data-testid={props.testID}>
      <div className="hta-kpi-card__head">
        <span>{t(props.labelKey)}</span>
        <Icon size={ICON_SIZE.sm} color={props.color} aria-hidden="true" />
      </div>
      <span className="hta-kpi-card__value tabular-nums">{props.value}</span>
    </div>
  );
}

/**
 * 数据分析看板。
 *
 * KPI 全部来自 `GET /api/admin/overview` 的 `activity` / `aiUsage30d`；
 * 留存队列只在服务端真给了行时出现，不再画一张永远为空的死表。
 */
export function AnalyticsSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const overview = store.overview;
  const activity = overview?.activity;
  const aiUsage = overview?.aiUsage30d;
  const rows: readonly AdminRetentionItem[] = store.retention?.items ?? [];

  const overviewError =
    overview === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const columns: readonly DataTableColumn<AdminRetentionItem>[] = [
    { key: 'cohort', header: t('web.admin.analytics.col.cohort'), render: (row) => row.cohort },
    {
      key: 'd1',
      header: t('web.admin.analytics.col.d1'),
      align: 'end',
      render: (row) => (row.d1 === null ? '' : `${String(row.d1)}%`),
    },
    {
      key: 'd7',
      header: t('web.admin.analytics.col.d7'),
      align: 'end',
      render: (row) => (row.d7 === null ? '' : `${String(row.d7)}%`),
    },
    {
      key: 'd30',
      header: t('web.admin.analytics.col.d30'),
      align: 'end',
      render: (row) => (row.d30 === null ? '' : `${String(row.d30)}%`),
    },
  ];

  const retentionError =
    store.retention === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  return (
    <ListState
      loading={overview === null && store.errorKey === null}
      error={overviewError}
      onRetry={() => {
        void store.loadOverview();
      }}
      testID="admin-analytics"
    >
      <section className="hta-kpi-section">
        <div className="hta-kpi-grid">
          <KpiCard
            labelKey="web.admin.overview.kpi.dau"
            value={activity?.dau ?? 0}
            icon={Activity}
            color="var(--ht-color-primary)"
            testID="admin-analytics-dau"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.wau"
            value={activity?.wau ?? 0}
            icon={CalendarDays}
            color="var(--ht-color-info)"
            testID="admin-analytics-wau"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.mau"
            value={activity?.mau ?? 0}
            icon={CalendarRange}
            color="var(--ht-color-info)"
            testID="admin-analytics-mau"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.newUsers7d"
            value={activity?.newUsers7d ?? 0}
            icon={UserPlus}
            color="var(--ht-color-success)"
            testID="admin-analytics-new-7d"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.newUsers30d"
            value={activity?.newUsers30d ?? 0}
            icon={Users}
            color="var(--ht-color-success)"
            testID="admin-analytics-new-30d"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.aiRequests30d"
            value={aiUsage?.requests ?? 0}
            icon={Bot}
            color="var(--ht-color-primary)"
            testID="admin-analytics-ai-requests"
          />
        </div>
      </section>

      {rows.length === 0 ? null : (
        <DataTable<AdminRetentionItem>
          title={t('web.admin.analytics.retention')}
          rows={rows}
          columns={columns}
          rowKey={(row) => String(row.id)}
          loading={store.retention === null && store.errorKey === null}
          error={retentionError}
          onRetry={() => {
            void store.loadRetention();
          }}
          emptyTitle={t('web.admin.list.none')}
          testID="admin-retention"
        />
      )}
    </ListState>
  );
}

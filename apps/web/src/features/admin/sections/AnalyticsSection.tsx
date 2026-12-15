import { useState } from 'react';

import { formatTime } from './shared.js';
import { PRODUCT_EVENTS, type ProductEvent, type AdminRetentionItem, type AdminTopEventItem } from '@heyta/app-host';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import {
  Activity,
  Bot,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  CreditCard,
  RefreshCw,
  Repeat,
  UserCheck,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';

import {
  Button,
  Select,
  DataTable,
  InlineFeedback,
  ListState,
  MetricGrid,
  StatCard,
  type DataTableColumn,
} from '../../../components/hta/index.js';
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
 * KPI 来自 `GET /api/admin/overview` 的 `activity` / `aiUsage30d`；
 * 转化漏斗与高频遥测事件来自 `GET /api/admin/telemetry/funnel`；
 * 留存队列支持通过 `POST /api/admin/retention/recompute` 实时重算。
 */
export function AnalyticsSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [category, setCategory] = useState('all');
  const [recomputing, setRecomputing] = useState(false);
  const [recomputeRequested, setRecomputeRequested] = useState(false);

  const overview = store.overview;
  const activity = overview?.activity;
  const aiUsage = overview?.aiUsage30d;
  const telemetryFunnel = store.telemetryFunnel;
  const funnel = telemetryFunnel?.funnel;
  const topEvents: readonly AdminTopEventItem[] = telemetryFunnel?.topEvents ?? [];
  const rows: readonly AdminRetentionItem[] =
    store.retention?.items ?? telemetryFunnel?.cohorts ?? [];

  const overviewError =
    overview === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const funnelError =
    telemetryFunnel === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const retentionError =
    store.retention === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const categories = [...new Set(Object.values(PRODUCT_EVENTS)), 'other'] as const;
  const knownEvent = (name: string): name is ProductEvent => Object.hasOwn(PRODUCT_EVENTS, name);
  const categoryOf = (name: string) => knownEvent(name) ? PRODUCT_EVENTS[name] : 'other';
  // 低频事件也要能查触发规则。没进入服务端榜单的项目没有读数，不能补成 0。
  const recorded = new Set(topEvents.map(row => row.eventName));
  const events = [
    ...topEvents,
    ...Object.keys(PRODUCT_EVENTS).filter(name => !recorded.has(name)).map(eventName => ({ eventName, count: null })),
  ].filter(row => category === 'all' || categoryOf(row.eventName) === category);
  type EventRow = Omit<AdminTopEventItem, 'count'> & { count: number | null };
  const eventColumns: readonly DataTableColumn<EventRow>[] = [
    {
      key: 'trigger',
      header: t('web.admin.events.trigger'),
      render: row => knownEvent(row.eventName) ? t(`web.admin.events.${row.eventName}`) : '—',
    },
    {
      key: 'eventName',
      header: t('web.admin.analytics.funnel.col.event'),
      render: (row) => row.eventName,
    },
    {
      key: 'category',
      header: t('web.admin.events.type'),
      render: row => t(`web.admin.events.${categoryOf(row.eventName)}`),
    },
    {
      key: 'latest',
      header: t('web.admin.events.latest'),
      render: row => formatTime(row.lastReceivedAt ?? null),
    },
    {
      key: 'count',
      header: t('web.admin.analytics.funnel.col.count'),
      align: 'end',
      render: (row) => row.count === null ? '—' : String(row.count),
    },
  ];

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

  const handleRecompute = async (): Promise<void> => {
    if (recomputing || store.pending.retentionRecompute) return;
    setRecomputing(true);
    setRecomputeRequested(true);
    try {
      await store.recomputeRetention();
    } finally {
      setRecomputing(false);
    }
  };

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
            labelKey="web.admin.analytics.newUsers"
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

      <section className="hta-group" data-testid="admin-analytics-funnel">
        <h3 className="hta-group__title ht-type-row-title">{t('web.admin.analytics.funnel.title')}</h3>
        <MetricGrid testID="admin-analytics-funnel-grid">
          <StatCard
            label={t('web.admin.analytics.funnel.register')}
            value={funnel?.registered ?? 0}
            icon={<UserPlus size={ICON_SIZE.sm} />}
            testID="admin-analytics-funnel-register"
          />
          <StatCard
            label={t('web.admin.analytics.funnel.activate')}
            value={funnel?.activated ?? 0}
            icon={<UserCheck size={ICON_SIZE.sm} />}
            testID="admin-analytics-funnel-activate"
          />
          <StatCard
            label={t('web.admin.analytics.funnel.paid')}
            value={funnel?.paid ?? 0}
            icon={<CreditCard size={ICON_SIZE.sm} />}
            tone="success"
            testID="admin-analytics-funnel-paid"
          />
          <StatCard
            label={t('web.admin.analytics.funnel.renew')}
            value={funnel?.renewed ?? 0}
            icon={<Repeat size={ICON_SIZE.sm} />}
            tone="success"
            testID="admin-analytics-funnel-renew"
          />
        </MetricGrid>
      </section>

      <div className="hta-group">
        <div className="hta-toolbar">
          <Select id="admin-events-filter" label={t('web.admin.events.filter')} layout="inline"
            value={category} onChange={setCategory} options={[
              { value: 'all', label: t('web.admin.events.all') },
              ...categories.map(value => ({ value, label: t(`web.admin.events.${value}`) })),
            ]} />
        </div>
        <DataTable<EventRow>
          title={t('web.admin.analytics.funnel.eventsTitle')}
          rows={events}
          columns={eventColumns}
          rowKey={(row) => row.eventName}
          loading={telemetryFunnel === null && store.errorKey === null}
          error={funnelError}
          onRetry={() => {
            void store.loadTelemetryFunnel();
          }}
          emptyTitle={t('web.admin.list.none')}
          testID="admin-analytics-events"
        />
      </div>

      <div className="hta-group">
        <div className="hta-toolbar">
          <h3 className="hta-group__title ht-type-row-title">{t('web.admin.analytics.retention')}</h3>
          <div className="hta-toolbar__actions">
            <Button
              tone="secondary"
              size="sm"
              loading={recomputing || store.pending.retentionRecompute}
              leadingIcon={<RefreshCw size={ICON_SIZE.xs} aria-hidden="true" />}
              data-testid="admin-retention-recompute"
              onClick={() => {
                void handleRecompute();
              }}
            >
              {t('web.admin.analytics.recomputeRetention')}
            </Button>
          </div>
        </div>
        {recomputeRequested && store.feedback !== null && (
          <InlineFeedback tone={store.feedback.tone} testID="admin-retention-recompute-done">
            {store.feedback.tone === 'success' ? (
              <>
                <CheckCircle2 size={ICON_SIZE.xs} aria-hidden="true" />
                <span>{t('web.admin.analytics.recomputeDone')}</span>
              </>
            ) : (
              <span>{t(store.feedback.message as MessageKey)}</span>
            )}
          </InlineFeedback>
        )}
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
      </div>
    </ListState>
  );
}

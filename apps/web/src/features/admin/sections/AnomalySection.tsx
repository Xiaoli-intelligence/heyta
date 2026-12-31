import { SyncQualityPanel } from './SyncQualityPanel.js';
import type {
  AdminAnomalyHotspot,
  AdminClientAnomalyItem,
  AdminPaymentEventItem,
  AdminServerAnomalyItem,
} from '@heyta/app-host';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import {
  Activity,
  AlertTriangle,
  Bug,
  MousePointerClick,
  ServerCrash,
  ShieldAlert,
} from 'lucide-react';

import {
  Badge,
  DataTable,
  ListState,
  MetricGrid,
  StatCard,
  type BadgeTone,
  type DataTableColumn,
} from '../../../components/hta/index.js';
import type { AdminStoreState } from '../store.js';
import { formatTime } from './shared.js';

const ANOMALY_KIND_KEYS: Readonly<Record<string, MessageKey>> = {
  dead_click: 'web.admin.anomalies.kind.dead_click',
  rage_click: 'web.admin.anomalies.kind.rage_click',
  js_error: 'web.admin.anomalies.kind.js_error',
  unhandled_rejection: 'web.admin.anomalies.kind.unhandled_rejection',
  boot_whitescreen: 'web.admin.anomalies.kind.boot_whitescreen',
  sync_error: 'web.admin.anomalies.kind.sync_error',
  api_error: 'web.admin.anomalies.kind.api_error',
  http_5xx: 'web.admin.anomalies.kind.http_5xx',
  sync_rejected: 'web.admin.anomalies.kind.sync_rejected',
  ai_gateway_fail: 'web.admin.anomalies.kind.ai_gateway_fail',
  payment_webhook_fail: 'web.admin.anomalies.kind.payment_webhook_fail',
};

function anomalyKindLabel(kind: string, t: (key: MessageKey) => string): string {
  const key = ANOMALY_KIND_KEYS[kind];
  return key === undefined ? kind : t(key);
}

function anomalyKindTone(kind: string): BadgeTone {
  if (kind === 'rage_click' || kind === 'js_error' || kind === 'boot_whitescreen' || kind === 'http_5xx') {
    return 'danger';
  }
  if (kind === 'dead_click' || kind === 'unhandled_rejection' || kind === 'payment_webhook_fail') {
    return 'warning';
  }
  return 'neutral';
}

/**
 * 异常与热点监控面板。
 * 数据来自 `GET /api/admin/anomalies`，涵盖死点/狂点热点、客户端/服务端异常及支付回调日志。
 */
export function AnomalySection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const anomalies = store.anomalies;
  const summary = anomalies?.summary;

  const listError =
    anomalies === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const hotspotColumns: readonly DataTableColumn<AdminAnomalyHotspot>[] = [
    {
      key: 'route',
      header: t('web.admin.anomalies.hotspots.col.route'),
      render: (r) => r.route,
    },
    {
      key: 'selector',
      header: t('web.admin.anomalies.hotspots.col.selector'),
      render: (r) => r.selector,
    },
    {
      key: 'kind',
      header: t('web.admin.anomalies.hotspots.col.kind'),
      render: (r) => (
        <Badge tone={anomalyKindTone(r.kind)}>{anomalyKindLabel(r.kind, t)}</Badge>
      ),
    },
    {
      key: 'count',
      header: t('web.admin.anomalies.hotspots.col.count'),
      align: 'end',
      render: (r) => String(r.count),
    },
    {
      key: 'blocking',
      header: t('web.admin.anomalies.hotspots.col.blocking'),
      render: (r) => r.blockingSelector ?? '—',
    },
    {
      key: 'lastSeen',
      header: t('web.admin.anomalies.hotspots.col.lastSeen'),
      render: (r) => formatTime(r.lastSeenAt),
    },
  ];

  const clientColumns: readonly DataTableColumn<AdminClientAnomalyItem>[] = [
    {
      key: 'kind',
      header: t('web.admin.anomalies.client.col.kind'),
      render: (r) => (
        <Badge tone={anomalyKindTone(r.kind)}>{anomalyKindLabel(r.kind, t)}</Badge>
      ),
    },
    {
      key: 'platform',
      header: t('web.admin.anomalies.client.col.platform'),
      render: (r) => r.platform,
    },
    {
      key: 'version',
      header: t('web.admin.events.version'),
      render: (r) => r.appVersion ?? '—',
    },
    {
      key: 'code',
      header: t('web.admin.events.code'),
      render: (r) => r.errorCode ?? '—',
    },
    {
      key: 'route',
      header: t('web.admin.anomalies.client.col.route'),
      render: (r) => r.route ?? '—',
    },
    {
      key: 'selector',
      header: t('web.admin.anomalies.client.col.selector'),
      render: (r) => r.selector ?? '—',
    },
    {
      key: 'message',
      header: t('web.admin.anomalies.client.col.message'),
      render: (r) => r.message,
    },
    {
      key: 'at',
      header: t('web.admin.anomalies.client.col.at'),
      render: (r) => formatTime(r.occurredAt),
    },
  ];

  const serverColumns: readonly DataTableColumn<AdminServerAnomalyItem>[] = [
    {
      key: 'kind',
      header: t('web.admin.anomalies.server.col.kind'),
      render: (r) => (
        <Badge tone={anomalyKindTone(r.kind)}>{anomalyKindLabel(r.kind, t)}</Badge>
      ),
    },
    {
      key: 'route',
      header: t('web.admin.anomalies.server.col.route'),
      render: (r) => r.route,
    },
    {
      key: 'statusCode',
      header: t('web.admin.anomalies.server.col.status'),
      align: 'end',
      render: (r) => (
        <Badge tone={r.statusCode >= 500 ? 'danger' : 'warning'}>{String(r.statusCode)}</Badge>
      ),
    },
    {
      key: 'errorCode',
      header: t('web.admin.anomalies.server.col.code'),
      render: (r) => r.errorCode ?? '—',
    },
    {
      key: 'message',
      header: t('web.admin.anomalies.server.col.message'),
      render: (r) => r.message,
    },
    {
      key: 'at',
      header: t('web.admin.anomalies.server.col.at'),
      render: (r) => formatTime(r.occurredAt),
    },
  ];

  const paymentColumns: readonly DataTableColumn<AdminPaymentEventItem>[] = [
    {
      key: 'provider',
      header: t('web.admin.anomalies.payment.col.provider'),
      render: (r) => r.provider,
    },
    {
      key: 'providerEventId',
      header: t('web.admin.anomalies.payment.col.eventId'),
      render: (r) => r.providerEventId,
    },
    {
      key: 'eventType',
      header: t('web.admin.anomalies.payment.col.type'),
      render: (r) => r.eventType ?? '—',
    },
    {
      key: 'receivedAt',
      header: t('web.admin.anomalies.payment.col.receivedAt'),
      render: (r) => formatTime(r.receivedAt),
    },
    {
      key: 'processedAt',
      header: t('web.admin.anomalies.payment.col.processedAt'),
      render: (r) => formatTime(r.processedAt),
    },
  ];

  return (
    <ListState
      loading={anomalies === null && store.errorKey === null}
      error={listError}
      onRetry={() => {
        void store.loadAnomalies();
      }}
      testID="admin-anomalies"
    >
      <div className="hta-group">
        {anomalies?.syncQuality && <SyncQualityPanel report={anomalies.syncQuality} />}
        <MetricGrid testID="admin-anomalies-summary">
          <StatCard
            label={t('web.admin.anomalies.summary.clientTotal')}
            value={summary?.clientTotal ?? 0}
            icon={<Activity size={ICON_SIZE.sm} />}
            testID="admin-anomalies-client-total"
          />
          <StatCard
            label={t('web.admin.anomalies.summary.deadClicks')}
            value={summary?.deadClicks ?? 0}
            icon={<MousePointerClick size={ICON_SIZE.sm} />}
            tone={(summary?.deadClicks ?? 0) > 0 ? 'warning' : 'default'}
            testID="admin-anomalies-dead-clicks"
          />
          <StatCard
            label={t('web.admin.anomalies.summary.rageClicks')}
            value={summary?.rageClicks ?? 0}
            icon={<AlertTriangle size={ICON_SIZE.sm} />}
            tone={(summary?.rageClicks ?? 0) > 0 ? 'danger' : 'default'}
            testID="admin-anomalies-rage-clicks"
          />
          <StatCard
            label={t('web.admin.anomalies.summary.jsErrors')}
            value={summary?.jsErrors ?? 0}
            icon={<Bug size={ICON_SIZE.sm} />}
            tone={(summary?.jsErrors ?? 0) > 0 ? 'danger' : 'default'}
            testID="admin-anomalies-js-errors"
          />
          <StatCard
            label={t('web.admin.anomalies.summary.serverTotal')}
            value={summary?.serverTotal ?? 0}
            icon={<ServerCrash size={ICON_SIZE.sm} />}
            tone={(summary?.serverTotal ?? 0) > 0 ? 'danger' : 'default'}
            testID="admin-anomalies-server-total"
          />
          <StatCard
            label={t('web.admin.anomalies.summary.rateLimitTotal')}
            value={summary?.rateLimitTotal ?? 0}
            icon={<ShieldAlert size={ICON_SIZE.sm} />}
            tone={(summary?.rateLimitTotal ?? 0) > 0 ? 'warning' : 'default'}
            testID="admin-anomalies-ratelimit-total"
          />
        </MetricGrid>
      </div>

      <div className="hta-group">
        <DataTable<AdminAnomalyHotspot>
          title={t('web.admin.anomalies.hotspots.title')}
          rows={anomalies?.hotspots ?? []}
          columns={hotspotColumns}
          rowKey={(r) => `${r.route}:${r.selector}:${r.kind}`}
          emptyTitle={t('web.admin.list.none')}
          testID="admin-anomalies-hotspots"
        />
      </div>

      <div className="hta-group">
        <DataTable<AdminClientAnomalyItem>
          title={t('web.admin.anomalies.client.title')}
          rows={anomalies?.clientEvents ?? []}
          columns={clientColumns}
          rowKey={(r) => String(r.id)}
          emptyTitle={t('web.admin.list.none')}
          testID="admin-anomalies-client"
        />
      </div>

      <div className="hta-group">
        <DataTable<AdminServerAnomalyItem>
          title={t('web.admin.anomalies.server.title')}
          rows={anomalies?.serverEvents ?? []}
          columns={serverColumns}
          rowKey={(r) => String(r.id)}
          emptyTitle={t('web.admin.list.none')}
          testID="admin-anomalies-server"
        />
      </div>

      <div className="hta-group">
        <DataTable<AdminPaymentEventItem>
          title={t('web.admin.anomalies.payment.title')}
          rows={anomalies?.paymentEvents ?? []}
          columns={paymentColumns}
          rowKey={(r) => String(r.id)}
          emptyTitle={t('web.admin.list.none')}
          testID="admin-anomalies-payment"
        />
      </div>
    </ListState>
  );
}

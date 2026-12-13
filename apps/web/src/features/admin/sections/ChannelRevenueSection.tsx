import type { AdminChannelRevenueItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import { DataTable, type DataTableColumn } from '../../../components/hta/index.js';
import { providerLabelKey, type AdminStoreState } from '../store.js';
import { formatMoney } from './shared.js';

/**
 * 渠道营收报表（商业化）。
 * 数据来自 `GET /api/admin/channel-revenue`，按支付渠道 / 地区 / 币种聚合。
 */
export function ChannelRevenueSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const channelRevenue = store.channelRevenue;
  const rows: readonly AdminChannelRevenueItem[] = channelRevenue?.items ?? [];
  const firstLoad = channelRevenue === null && store.errorKey === null;
  const listError =
    channelRevenue === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const columns: readonly DataTableColumn<AdminChannelRevenueItem>[] = [
    {
      key: 'provider',
      header: t('web.admin.channel.col.channel'),
      render: (r) => {
        const key = providerLabelKey(r.provider);
        return key === null ? r.provider : t(key);
      },
    },
    {
      key: 'region',
      header: t('web.admin.channel.col.region'),
      render: (r) => r.region,
    },
    {
      key: 'currency',
      header: t('web.admin.channel.col.currency'),
      render: (r) => r.currency,
    },
    {
      key: 'orders',
      header: t('web.admin.channel.col.orders'),
      align: 'end',
      render: (r) => String(r.orders),
    },
    {
      key: 'revenue',
      header: t('web.admin.channel.col.revenue'),
      align: 'end',
      render: (r) => formatMoney(r.revenueMinor, r.currency),
    },
  ];

  return (
    <div data-testid="admin-channel">
      <DataTable<AdminChannelRevenueItem>
        title={t('web.admin.channel.list')}
        rows={rows}
        columns={columns}
        rowKey={(row) => row.id}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadChannelRevenue();
        }}
        emptyTitle={t('web.admin.list.none')}
        testID="admin-channel-table"
      />
    </div>
  );
}

import type { AdminGrantSku } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import { Badge, DataTable, type DataTableColumn } from '../../../components/hta/index.js';
import { skuLabel } from '../formatters.js';
import { capabilityLabelKey, type AdminStoreState } from '../store.js';

export function PlansSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const plans = store.plansSkus;
  const firstLoad = plans === null && store.errorKey === null;
  const listError =
    plans === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const columns: readonly DataTableColumn<AdminGrantSku>[] = [
    {
      key: 'sku',
      header: t('web.admin.plans.col.sku'),
      render: (r) => (
        <div className="hta-picker-selected__body">
          <span className="hta-picker-selected__email">{skuLabel(r.priceId, t)}</span>
          <span className="hta-picker-list__id">{r.priceId}</span>
        </div>
      ),
    },
    {
      key: 'grants',
      header: t('web.admin.plans.col.grants'),
      render: (r) =>
        r.grants.length > 0 ? (
          <div className="hta-day-presets">
            {r.grants.map((grant) => {
              const key = capabilityLabelKey(grant);
              return (
                <Badge key={grant} tone="info">
                  {key === null ? grant : t(key)}
                </Badge>
              );
            })}
          </div>
        ) : (
          '—'
        ),
    },
    {
      key: 'sellable',
      header: t('web.admin.plans.col.sellable'),
      render: (r) => (
        <Badge tone={r.sellable ? 'success' : 'neutral'}>
          {t(r.sellable ? 'web.admin.plans.status.sellable' : 'web.admin.plans.status.unsellable')}
        </Badge>
      ),
    },
  ];

  return (
    <div data-testid="admin-plans">
      <DataTable<AdminGrantSku>
        title={t('web.admin.plans.list')}
        rows={plans?.skus ?? []}
        columns={columns}
        rowKey={(row) => row.priceId}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadPlans();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

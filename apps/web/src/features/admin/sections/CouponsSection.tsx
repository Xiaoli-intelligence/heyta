import type { AdminCouponRow } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import { Badge, DataTable, type DataTableColumn } from '../../../components/hta/index.js';

import { ADMIN_PAGE_SIZE, type AdminStoreState } from '../store.js';

import { Pager, formatMoney, formatTime } from './shared.js';

function formatDiscount(coupon: AdminCouponRow): string {
  if (coupon.percentOffBp !== null) return `${String(coupon.percentOffBp / 100)}%`;
  if (coupon.amountOffMinor !== null) return formatMoney(coupon.amountOffMinor, coupon.currency);
  return '—';
}

export function CouponsSection({
  store,
}: {
  store: AdminStoreState;
}): React.JSX.Element {
  const { t } = useI18n();
  const coupons = store.coupons;
  const firstLoad = coupons === null && store.errorKey === null;
  const listError =
    coupons === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const columns: readonly DataTableColumn<AdminCouponRow>[] = [
    {
      key: 'item',
      header: t('web.admin.table.item'),
      render: (coupon) => (
        <div className="hta-picker-selected__body">
          <span className="hta-picker-selected__email">{coupon.name}</span>
          {coupon.code !== null && (
            <span className="hta-picker-list__id">{coupon.code}</span>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: t('web.admin.table.status'),
      render: (coupon) => (
        <Badge tone={coupon.enabled ? 'success' : 'neutral'}>
          {coupon.enabled ? t('web.admin.overview.coupons.enabled') : t('web.admin.coupon.disabled')}
        </Badge>
      ),
    },
    {
      key: 'discount',
      header: t('web.admin.coupon.discount'),
      render: (coupon) => formatDiscount(coupon),
    },
    {
      key: 'validity',
      header: t('web.admin.coupon.validity'),
      render: (coupon) => `${formatTime(coupon.validFrom)} – ${formatTime(coupon.validUntil)}`,
    },
    {
      key: 'redemptions',
      header: t('web.admin.overview.coupons.used'),
      render: (coupon) =>
        coupon.maxRedemptions === null
          ? String(coupon.redemptions)
          : `${String(coupon.redemptions)} / ${String(coupon.maxRedemptions)}`,
    },
  ];

  return (
    <div data-testid="admin-coupons">
      <DataTable
        columns={columns}
        rows={coupons?.items ?? []}
        rowKey={(coupon) => coupon.id}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadCoupons(coupons?.offset ?? 0);
        }}
        emptyTitle={t('web.admin.list.none')}
        footer={
          coupons === null ? null : (
            <Pager
              total={coupons.total}
              offset={coupons.offset}
              onPrev={() => {
                void store.loadCoupons(Math.max(0, coupons.offset - ADMIN_PAGE_SIZE));
              }}
              onNext={() => {
                void store.loadCoupons(coupons.offset + ADMIN_PAGE_SIZE);
              }}
            />
          )
        }
      />
    </div>
  );
}

import { useEffect, useState } from 'react';

import type { AdminOrderRow } from '@heyta/app-host';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import { Search } from 'lucide-react';

import {
  Badge,
  Button,
  DataTable,
  Select,
  type DataTableColumn,
  type SelectOption,
} from '../../../components/hta/index.js';

import { formatMinorAmount, orderStatusInfo } from '../formatters.js';
import { ADMIN_PAGE_SIZE, type AdminStoreState } from '../store.js';

import { Pager, formatTime } from './shared.js';

/** 订单状态筛选：只列运营真会用到的那几档，值就是服务端存的码。 */
const ORDER_STATUS_VALUES = ['paid', 'pending', 'failed', 'refunded', 'canceled'] as const;

/**
 * 订单（只读台账）。
 *
 * 搜索与状态筛选都交给服务端（`GET /api/admin/orders` 的 `q` / `status`）：
 * `q` 在服务端同时匹配订单号、用户编号与邮箱，界面不再自己过滤一页数据。
 */
export function OrdersSection({
  store,
}: {
  store: AdminStoreState;
}): React.JSX.Element | null {
  const { t } = useI18n();
  const orders = store.orders;
  const applied = store.ordersFilter;
  const [query, setQuery] = useState(applied.q);
  const [status, setStatus] = useState(applied.status);

  useEffect(() => {
    setQuery(applied.q);
    setStatus(applied.status);
  }, [applied.q, applied.status]);

  const firstLoad = orders === null && store.errorKey === null;
  const listError =
    orders === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const statusOptions: readonly SelectOption[] = [
    { value: '', label: t('web.admin.filter.statusAll') },
    ...ORDER_STATUS_VALUES.map((value) => {
      const info = orderStatusInfo(value);
      return {
        value,
        label: info.labelKey === null ? info.fallback : t(info.labelKey),
      };
    }),
  ];

  const columns: readonly DataTableColumn<AdminOrderRow>[] = [
    {
      key: 'outTradeNo',
      header: t('web.admin.refund.form.orderId'),
      render: (order) => order.outTradeNo,
    },
    {
      key: 'amount',
      header: t('web.admin.table.amount'),
      render: (order) =>
        `${formatMinorAmount(order.originalAmountMinor, order.currency)} → ${formatMinorAmount(
          order.finalAmountMinor,
          order.currency,
        )}`,
    },
    {
      key: 'status',
      header: t('web.admin.table.status'),
      render: (order) => {
        const info = orderStatusInfo(order.status);
        return (
          <Badge tone={info.tone}>
            {info.labelKey === null ? info.fallback : t(info.labelKey)}
          </Badge>
        );
      },
    },
    {
      key: 'paidAt',
      header: t('web.admin.order.paidAt'),
      render: (order) => formatTime(order.paidAt),
    },
    {
      key: 'userId',
      header: t('web.admin.table.owner'),
      render: (order) => t('web.admin.refund.user').replace('{user}', String(order.userId)),
    },
    {
      key: 'refund',
      header: '',
      render: (order) => (
        <Button
          size="sm"
          tone="ghost"
          onClick={() => {
            store.setRefundPrefillOrderId(String(order.id));
            store.setActiveTab('refunds');
          }}
        >
          {t('web.admin.order.goRefund')}
        </Button>
      ),
    },
  ];

  return (
    <>
      <form
        className="hta-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          void store.loadOrders(0, { q: query.trim(), status });
        }}
      >
        <div className="hta-toolbar__filters">
          <div className="hta-searchbar">
            <Search size={ICON_SIZE.xs} aria-hidden="true" className="hta-searchbar__icon" />
            <input
              id="admin-order-search"
              className="hta-searchbar__input"
              type="search"
              value={query}
              placeholder={t('web.admin.filter.searchPlaceholder')}
              aria-label={t('web.admin.filter.searchPlaceholder')}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
          </div>
          <Select
            id="admin-order-status"
            label={t('web.admin.table.status')}
            layout="inline"
            value={status}
            options={statusOptions}
            onChange={setStatus}
          />
        </div>
        <div className="hta-toolbar__actions">
          <Button type="submit" tone="primary" size="sm">
            {t('web.admin.query')}
          </Button>
          <Button
            type="button"
            tone="secondary"
            size="sm"
            onClick={() => {
              setQuery('');
              setStatus('');
              void store.loadOrders(0, { q: '', status: '' });
            }}
          >
            {t('web.admin.reset')}
          </Button>
        </div>
      </form>

      <DataTable
        columns={columns}
        rows={orders?.items ?? []}
        rowKey={(order) => String(order.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadOrders(orders?.offset ?? 0, applied);
        }}
        emptyTitle={t('web.admin.list.none')}
        caption={t('web.admin.tab.orders')}
        testID="admin-orders"
        footer={
          orders === null ? null : (
            <Pager
              total={orders.total}
              offset={orders.offset}
              onPrev={() => {
                void store.loadOrders(Math.max(0, orders.offset - ADMIN_PAGE_SIZE), applied);
              }}
              onNext={() => {
                void store.loadOrders(orders.offset + ADMIN_PAGE_SIZE, applied);
              }}
            />
          )
        }
      />
    </>
  );
}

import { useState } from 'react';

import type { AdminExpiringItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import { Badge, Button, DataTable, type DataTableColumn } from '../../../components/hta/index.js';
import { skuLabel } from '../formatters.js';
import type { AdminStoreState } from '../store.js';

import { GiftSubscriptionSheet } from './GrantComposer.js';

export function ExpiringSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [giftQuery, setGiftQuery] = useState<string | null>(null);

  const expiring = store.expiring;
  const firstLoad = expiring === null && store.errorKey === null;
  const listError =
    expiring === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const columns: readonly DataTableColumn<AdminExpiringItem>[] = [
    { key: 'user', header: t('web.admin.expiring.col.user'), render: (r) => r.user },
    {
      key: 'plan',
      header: t('web.admin.expiring.col.plan'),
      render: (r) => skuLabel(r.plan, t),
    },
    { key: 'expiresAt', header: t('web.admin.expiring.col.expiresAt'), render: (r) => r.expiresAt },
    {
      key: 'daysLeft',
      header: t('web.admin.expiring.col.daysLeft'),
      render: (r) => (
        <Badge tone={r.daysLeft <= 7 ? 'danger' : 'warning'}>
          {`${String(r.daysLeft)} ${t('web.admin.grant.daysUnit')}`}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: t('web.admin.table.action'),
      render: (r) => (
        <Button
          type="button"
          tone="secondary"
          onClick={() => setGiftQuery(r.user)}
        >
          {t('web.admin.subscriptions.give')}
        </Button>
      ),
    },
  ];

  return (
    <div data-testid="admin-expiring">
      <DataTable<AdminExpiringItem>
        title={t('web.admin.expiring.list')}
        rows={expiring?.items ?? []}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadExpiring();
        }}
        emptyTitle={t('web.admin.list.none')}
      />

      <GiftSubscriptionSheet
        store={store}
        open={giftQuery !== null}
        initialQuery={giftQuery ?? ''}
        onClose={() => setGiftQuery(null)}
        onDone={() => {
          void store.loadExpiring();
        }}
      />
    </div>
  );
}

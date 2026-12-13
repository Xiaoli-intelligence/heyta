import type { AdminBlocklistItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import { Button, DataTable, type DataTableColumn } from '../../../components/hta/index.js';
import { blocklistReasonKey } from '../formatters.js';
import type { AdminStoreState } from '../store.js';

/**
 * 黑名单（用户：当前锁定 / 多次失败登录）。真实数据来自 GET /api/admin/blocklist。
 */
export function BlocklistSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const blocklist = store.blocklist;
  const rows: readonly AdminBlocklistItem[] = blocklist?.items ?? [];

  const firstLoad = blocklist === null && store.errorKey === null;
  const listError =
    blocklist === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const columns: readonly DataTableColumn<AdminBlocklistItem>[] = [
    { key: 'user', header: t('web.admin.blocklist.col.user'), render: (r) => r.user },
    {
      key: 'reason',
      header: t('web.admin.blocklist.col.reason'),
      render: (r) => {
        const key = blocklistReasonKey(r.reason);
        return key === null ? r.reason : t(key);
      },
    },
    { key: 'at', header: t('web.admin.blocklist.col.at'), render: (r) => r.at },
    {
      key: 'unlock',
      header: '',
      render: (row) => (
        <Button
          size="sm"
          tone="secondary"
          disabled={store.pending.userUnlock}
          loading={store.pending.userUnlock}
          onClick={() => {
            void store.unlockUser(row.id, { openDetail: false }).then(() => store.loadBlocklist());
          }}
        >
          {t('web.admin.blocklist.unlock')}
        </Button>
      ),
    },
  ];

  return (
    <div data-testid="admin-blocklist">
      <DataTable<AdminBlocklistItem>
        title={t('web.admin.blocklist.list')}
        rows={rows}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadBlocklist();
        }}
        emptyTitle={t('web.admin.list.none')}
        testID="admin-blocklist-table"
      />
    </div>
  );
}

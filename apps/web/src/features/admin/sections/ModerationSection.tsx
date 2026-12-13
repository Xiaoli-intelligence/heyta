import { useState } from 'react';

import type { AdminModerationItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import {
  Badge,
  Button,
  DataTable,
  Tabs,
  type BadgeTone,
  type DataTableColumn,
} from '../../../components/hta/index.js';
import type { AdminStoreState } from '../store.js';

const STATUS_TONE: Readonly<Record<string, BadgeTone>> = {
  approved: 'success',
  pending: 'warning',
  rejected: 'danger',
};

/**
 * 内容审核队列。
 * 数据来自 `GET /api/admin/moderation`，审核裁决走 `POST /api/admin/moderation/:id/decide`。
 */
export function ModerationSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [filter, setFilter] = useState<string>('all');
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [busyRows, setBusyRows] = useState<Record<number, boolean>>({});

  const moderation = store.moderation;
  const rows: readonly AdminModerationItem[] = moderation?.items ?? [];
  const visible = filter === 'all' ? rows : rows.filter((r) => r.status === filter);
  const firstLoad = moderation === null && store.errorKey === null;
  const listError =
    moderation === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const handleDecide = async (
    row: AdminModerationItem,
    status: 'approved' | 'rejected',
  ): Promise<void> => {
    if (busyRows[row.id] === true) return;
    setBusyRows((prev) => ({ ...prev, [row.id]: true }));
    try {
      const reason = (reasons[row.id] ?? '').trim();
      const outcome: unknown = await store.decideModeration(
        row.id,
        status,
        reason === '' ? undefined : reason,
      );
      if (outcome !== false && reason !== '') {
        setReasons((prev) => {
          const next = { ...prev };
          delete next[row.id];
          return next;
        });
      }
    } finally {
      setBusyRows((prev) => ({ ...prev, [row.id]: false }));
    }
  };

  const columns: readonly DataTableColumn<AdminModerationItem>[] = [
    { key: 'item', header: t('web.admin.moderation.col.item'), render: (r) => r.item },
    { key: 'author', header: t('web.admin.moderation.col.author'), render: (r) => r.author },
    { key: 'kind', header: t('web.admin.moderation.col.kind'), render: (r) => r.kind },
    {
      key: 'status',
      header: t('web.admin.moderation.col.status'),
      render: (r) => (
        <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>
          {t(`web.admin.moderation.status.${r.status}` as MessageKey)}
        </Badge>
      ),
    },
    { key: 'at', header: t('web.admin.moderation.col.at'), render: (r) => r.at },
    {
      key: 'actions',
      header: t('web.admin.moderation.col.action'),
      render: (r) => {
        const busy = busyRows[r.id] === true;
        return (
          <div className="ht-settings__admin-actions">
            <input
              className="ht-input"
              type="text"
              data-testid={`admin-moderation-reason-${String(r.id)}`}
              value={reasons[r.id] ?? ''}
              placeholder={t('web.admin.table.reason')}
              aria-label={t('web.admin.table.reason')}
              onChange={(event) => {
                const value = event.target.value;
                setReasons((prev) => ({ ...prev, [r.id]: value }));
              }}
            />
            {r.status !== 'approved' && (
              <Button
                size="sm"
                tone="secondary"
                disabled={busy}
                data-testid={`admin-moderation-approve-${String(r.id)}`}
                onClick={() => {
                  void handleDecide(r, 'approved');
                }}
              >
                {t('web.admin.moderation.action.approve')}
              </Button>
            )}
            {r.status !== 'rejected' && (
              <Button
                size="sm"
                tone="danger"
                disabled={busy}
                data-testid={`admin-moderation-reject-${String(r.id)}`}
                onClick={() => {
                  void handleDecide(r, 'rejected');
                }}
              >
                {t('web.admin.moderation.action.reject')}
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const statusTabs = [
    { key: 'all', label: t('web.admin.moderation.filter.all') },
    { key: 'pending', label: t('web.admin.moderation.status.pending') },
    { key: 'approved', label: t('web.admin.moderation.status.approved') },
    { key: 'rejected', label: t('web.admin.moderation.status.rejected') },
  ];

  return (
    <div data-testid="admin-moderation">
      <Tabs
        tabs={statusTabs}
        value={filter}
        onChange={setFilter}
        label={t('web.admin.moderation.filter.label')}
      />
      <DataTable<AdminModerationItem>
        title={t('web.admin.moderation.list')}
        rows={visible}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadModeration();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

import type { AdminAuditActionItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import { Badge, DataTable, type DataTableColumn } from '../../../components/hta/index.js';
import type { AdminStoreState } from '../store.js';
import { formatTime } from './shared.js';

function formatAuditTarget(row: AdminAuditActionItem): string {
  if (row.targetUserId !== null && row.resourceId !== null) {
    return `#${String(row.targetUserId)} · ${row.resourceId}`;
  }
  if (row.targetUserId !== null) return `#${String(row.targetUserId)}`;
  if (row.resourceId !== null) return row.resourceId;
  return '—';
}

/**
 * 管理员写操作持久化审计日志。
 * 数据来自 `GET /api/admin/admin-actions`。
 */
export function AdminAuditSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const auditActions = store.adminAuditActions;
  const rows: readonly AdminAuditActionItem[] = auditActions?.items ?? [];
  const firstLoad = auditActions === null && store.errorKey === null;
  const listError =
    auditActions === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const columns: readonly DataTableColumn<AdminAuditActionItem>[] = [
    {
      key: 'createdAt',
      header: t('web.admin.adminAudit.col.at'),
      render: (r) => formatTime(r.createdAt),
    },
    {
      key: 'actorUserId',
      header: t('web.admin.adminAudit.col.actor'),
      render: (r) => `#${String(r.actorUserId)}`,
    },
    {
      key: 'action',
      header: t('web.admin.adminAudit.col.action'),
      render: (r) => <Badge tone="neutral">{r.action}</Badge>,
    },
    {
      key: 'resource',
      header: t('web.admin.adminAudit.col.resource'),
      render: (r) => r.resource,
    },
    {
      key: 'target',
      header: t('web.admin.adminAudit.col.target'),
      render: (r) => formatAuditTarget(r),
    },
    {
      key: 'reason',
      header: t('web.admin.adminAudit.col.reason'),
      render: (r) => r.reason ?? '—',
    },
  ];

  return (
    <div data-testid="admin-audit-actions">
      <DataTable<AdminAuditActionItem>
        title={t('web.admin.adminAudit.title')}
        rows={rows}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadAdminAuditActions();
        }}
        emptyTitle={t('web.admin.list.none')}
        testID="admin-audit-actions-table"
      />
    </div>
  );
}

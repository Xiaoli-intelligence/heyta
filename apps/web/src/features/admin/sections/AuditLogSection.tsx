import type { AdminAuditLogItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import { DataTable, type DataTableColumn } from '../../../components/hta/DataTable.js';
import { auditActionLabel, auditTargetLabel } from '../formatters.js';
import type { AdminStoreState } from '../store.js';

export function AuditLogSection({ store }: { store: AdminStoreState }) {
  const { t } = useI18n();
  const auditLogs = store.auditLogs;
  const rows: readonly AdminAuditLogItem[] = auditLogs?.items ?? [];
  const firstLoad = auditLogs === null && store.errorKey === null;
  const listError =
    auditLogs === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const columns: readonly DataTableColumn<AdminAuditLogItem>[] = [
    { key: 'at', header: t('web.admin.audit.col.at'), render: (r) => r.at },
    { key: 'actor', header: t('web.admin.audit.col.actor'), render: (r) => r.actor },
    { key: 'action', header: t('web.admin.audit.col.action'), render: (r) => auditActionLabel(r.action) },
    { key: 'target', header: t('web.admin.audit.col.target'), render: (r) => auditTargetLabel(r.target) },
  ];

  return (
    <div data-testid="admin-audit">
      <DataTable<AdminAuditLogItem>
        title={t('web.admin.audit.list')}
        rows={rows}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadAuditLogs();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

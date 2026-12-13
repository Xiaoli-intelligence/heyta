import { useState } from 'react';

import type { AdminExportItem } from '@heyta/app-host';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import { Download } from 'lucide-react';

import {
  Badge,
  Button,
  DataTable,
  Select,
  type BadgeTone,
  type DataTableColumn,
  type SelectOption,
} from '../../../components/hta/index.js';
import { FormField } from '../../../lib/form/FormField.js';
import { downloadTextFile } from '../../settings/export-download.js';
import type { AdminStoreState } from '../store.js';

type ExportKind = 'users' | 'orders' | 'anomalies' | 'audit' | 'feedback';

const EXPORT_KINDS: readonly ExportKind[] = ['users', 'orders', 'anomalies', 'audit', 'feedback'];

const KIND_KEYS: Readonly<Record<ExportKind, MessageKey>> = {
  users: 'web.admin.export.kind.users',
  orders: 'web.admin.export.kind.orders',
  anomalies: 'web.admin.export.kind.anomalies',
  audit: 'web.admin.export.kind.audit',
  feedback: 'web.admin.export.kind.feedback',
};

const TONE: Readonly<Record<string, BadgeTone>> = {
  done: 'success',
  pending: 'warning',
  failed: 'danger',
};

function isExportKind(value: string): value is ExportKind {
  return (EXPORT_KINDS as readonly string[]).includes(value);
}

/**
 * 脱敏数据导出中心。
 * 列表来自 `GET /api/admin/export-tasks`，发起导出走 `POST /api/admin/export-tasks`，下载走 `GET /api/admin/export-tasks/:id/download`。
 */
export function ExportSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [kind, setKind] = useState<ExportKind>('users');
  const [scope, setScope] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyRows, setBusyRows] = useState<Record<number, boolean>>({});

  const exportTasks = store.exportTasks;
  const rows: readonly AdminExportItem[] = exportTasks?.items ?? [];
  const firstLoad = exportTasks === null && store.errorKey === null;
  const listError =
    exportTasks === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const kindOptions: readonly SelectOption[] = EXPORT_KINDS.map((k) => ({
    value: k,
    label: t(KIND_KEYS[k]),
  }));

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const trimmedScope = scope.trim();
      const outcome: unknown = await store.createExportTask({
        kind,
        ...(trimmedScope !== '' ? { scope: trimmedScope } : {}),
      });
      if (outcome !== false) {
        setScope('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownload = async (row: AdminExportItem): Promise<void> => {
    if (busyRows[row.id] === true) return;
    setBusyRows((prev) => ({ ...prev, [row.id]: true }));
    try {
      const csv = await store.downloadExportCsv(row.id);
      if (typeof csv === 'string') {
        const safeKind = row.kind.replace(/[^a-z0-9_-]/gi, '');
        const fileName = `heyta-${safeKind === '' ? 'export' : safeKind}-${String(row.id)}.csv`;
        downloadTextFile(fileName, csv, 'text/csv;charset=utf-8');
      }
    } finally {
      setBusyRows((prev) => ({ ...prev, [row.id]: false }));
    }
  };

  const columns: readonly DataTableColumn<AdminExportItem>[] = [
    {
      key: 'kind',
      header: t('web.admin.export.col.kind'),
      render: (r) => (isExportKind(r.kind) ? t(KIND_KEYS[r.kind]) : r.kind),
    },
    { key: 'scope', header: t('web.admin.export.col.scope'), render: (r) => r.scope },
    {
      key: 'status',
      header: t('web.admin.export.col.status'),
      render: (r) => (
        <Badge tone={TONE[r.status] ?? 'neutral'}>
          {t(`web.admin.export.status.${r.status}` as MessageKey)}
        </Badge>
      ),
    },
    { key: 'at', header: t('web.admin.export.col.at'), render: (r) => r.at },
    {
      key: 'actions',
      header: t('web.admin.table.action'),
      render: (r) =>
        r.status !== 'done' ? null : (
          <Button
            size="sm"
            tone="secondary"
            loading={busyRows[r.id] === true}
            leadingIcon={<Download size={ICON_SIZE.xs} aria-hidden="true" />}
            data-testid={`admin-export-download-${String(r.id)}`}
            onClick={() => {
              void handleDownload(r);
            }}
          >
            {t('web.admin.export.action.download')}
          </Button>
        ),
    },
  ];

  return (
    <div data-testid="admin-export">
      <form
        className="ht-settings__admin-detail"
        data-testid="admin-export-form"
        onSubmit={(event) => {
          void handleCreate(event);
        }}
      >
        <h4 className="ht-settings__admin-h5">{t('web.admin.export.create')}</h4>
        <div className="hta-gw-fields">
          <Select
            id="admin-export-kind"
            label={t('web.admin.export.field.kind')}
            value={kind}
            options={kindOptions}
            onChange={(value) => {
              if (isExportKind(value)) setKind(value);
            }}
            testID="admin-export-kind"
          />
          <FormField id="admin-export-scope" label={t('web.admin.export.field.scope')}>
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-export-scope"
                value={scope}
                onChange={(event) => {
                  setScope(event.target.value);
                }}
              />
            )}
          </FormField>
        </div>
        <div className="ht-settings__admin-actions">
          <Button
            type="submit"
            tone="primary"
            loading={submitting}
            data-testid="admin-export-submit"
          >
            {t('web.admin.export.createBtn')}
          </Button>
        </div>
      </form>

      <DataTable<AdminExportItem>
        title={t('web.admin.export.list')}
        rows={rows}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadExportTasks();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

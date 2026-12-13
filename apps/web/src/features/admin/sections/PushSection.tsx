import { useState } from 'react';

import type { AdminPushItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import {
  Badge,
  Button,
  DataTable,
  type DataTableColumn,
} from '../../../components/hta/index.js';
import { FormField } from '../../../lib/form/FormField.js';
import type { AdminStoreState } from '../store.js';

/**
 * 触达与推送任务。
 * 列表来自 `GET /api/admin/push-tasks`，新建走 `POST /api/admin/push-tasks`，发送走 `POST /api/admin/push-tasks/:id/send`。
 */
export function PushSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [target, setTarget] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyRows, setBusyRows] = useState<Record<number, boolean>>({});

  const pushTasks = store.pushTasks;
  const rows: readonly AdminPushItem[] = pushTasks?.items ?? [];
  const firstLoad = pushTasks === null && store.errorKey === null;
  const listError =
    pushTasks === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const trimmedTarget = target.trim();
      const outcome: unknown = await store.createPushTask({
        title: title.trim(),
        ...(trimmedTarget !== '' ? { target: trimmedTarget } : {}),
      });
      if (outcome !== false) {
        setTitle('');
        setTarget('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSend = async (id: number): Promise<void> => {
    if (busyRows[id] === true) return;
    setBusyRows((prev) => ({ ...prev, [id]: true }));
    try {
      await store.sendPushTask(id);
    } finally {
      setBusyRows((prev) => ({ ...prev, [id]: false }));
    }
  };

  const columns: readonly DataTableColumn<AdminPushItem>[] = [
    { key: 'title', header: t('web.admin.push.col.title'), render: (r) => r.title },
    { key: 'target', header: t('web.admin.push.col.target'), render: (r) => r.target },
    {
      key: 'status',
      header: t('web.admin.push.col.status'),
      render: (r) => (
        <Badge tone={r.status === 'sent' ? 'success' : 'neutral'}>
          {t(`web.admin.push.status.${r.status}` as MessageKey)}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: t('web.admin.table.action'),
      render: (r) =>
        r.status === 'sent' ? null : (
          <Button
            size="sm"
            tone="secondary"
            disabled={busyRows[r.id] === true}
            data-testid={`admin-push-send-${String(r.id)}`}
            onClick={() => {
              void handleSend(r.id);
            }}
          >
            {t('web.admin.push.action.send')}
          </Button>
        ),
    },
  ];

  return (
    <div data-testid="admin-push">
      <form
        className="ht-settings__admin-detail"
        data-testid="admin-push-form"
        onSubmit={(event) => {
          void handleCreate(event);
        }}
      >
        <h4 className="ht-settings__admin-h5">{t('web.admin.push.create')}</h4>
        <div className="hta-gw-fields">
          <FormField id="admin-push-title" label={t('web.admin.push.field.title')} required>
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-push-title"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                }}
              />
            )}
          </FormField>
          <FormField id="admin-push-target" label={t('web.admin.push.field.target')}>
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                placeholder={t('web.admin.push.target.all')}
                data-testid="admin-push-target"
                value={target}
                onChange={(event) => {
                  setTarget(event.target.value);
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
            disabled={title.trim() === ''}
            data-testid="admin-push-submit"
          >
            {t('web.admin.push.send')}
          </Button>
        </div>
      </form>

      <DataTable<AdminPushItem>
        title={t('web.admin.push.list')}
        rows={rows}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadPushTasks();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

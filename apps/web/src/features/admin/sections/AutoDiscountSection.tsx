import { useState } from 'react';

import type { AdminAutoDiscountItem } from '@heyta/app-host';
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
 * 自动折扣规则。
 * 列表来自 `GET /api/admin/auto-discounts`，新建走 `POST /api/admin/auto-discounts`，启停走 `PATCH /api/admin/auto-discounts/:id`。
 */
export function AutoDiscountSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [condition, setCondition] = useState('');
  const [off, setOff] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyRows, setBusyRows] = useState<Record<number, boolean>>({});

  const autoDiscounts = store.autoDiscounts;
  const rows: readonly AdminAutoDiscountItem[] = autoDiscounts?.items ?? [];
  const firstLoad = autoDiscounts === null && store.errorKey === null;
  const listError =
    autoDiscounts === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const outcome: unknown = await store.createAutoDiscount({
        name: name.trim(),
        condition: condition.trim(),
        off: off.trim(),
        active: true,
      });
      if (outcome !== false) {
        setName('');
        setCondition('');
        setOff('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (id: number, active: boolean): Promise<void> => {
    if (busyRows[id] === true) return;
    setBusyRows((prev) => ({ ...prev, [id]: true }));
    try {
      await store.updateAutoDiscount(id, active);
    } finally {
      setBusyRows((prev) => ({ ...prev, [id]: false }));
    }
  };

  const columns: readonly DataTableColumn<AdminAutoDiscountItem>[] = [
    { key: 'name', header: t('web.admin.autodiscount.col.name'), render: (r) => r.name },
    { key: 'condition', header: t('web.admin.autodiscount.col.condition'), render: (r) => r.condition },
    { key: 'off', header: t('web.admin.autodiscount.col.off'), render: (r) => r.off },
    {
      key: 'active',
      header: t('web.admin.autodiscount.col.status'),
      render: (r) => (
        <Badge tone={r.active ? 'success' : 'neutral'}>
          {t(r.active ? 'web.admin.autodiscount.status.on' : 'web.admin.autodiscount.status.off')}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: t('web.admin.table.action'),
      render: (r) => (
        <Button
          size="sm"
          tone={r.active ? 'ghost' : 'secondary'}
          disabled={busyRows[r.id] === true}
          data-testid={`admin-autodiscount-toggle-${String(r.id)}`}
          onClick={() => {
            void handleToggle(r.id, !r.active);
          }}
        >
          {t(r.active ? 'web.admin.autodiscount.action.disable' : 'web.admin.autodiscount.action.enable')}
        </Button>
      ),
    },
  ];

  const canSubmit = name.trim() !== '' && condition.trim() !== '' && off.trim() !== '';

  return (
    <div data-testid="admin-autodiscount">
      <form
        className="ht-settings__admin-detail"
        data-testid="admin-autodiscount-form"
        onSubmit={(event) => {
          void handleCreate(event);
        }}
      >
        <h4 className="ht-settings__admin-h5">{t('web.admin.autodiscount.create')}</h4>
        <div className="hta-gw-fields">
          <FormField id="admin-autodiscount-name" label={t('web.admin.autodiscount.field.name')} required>
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-autodiscount-name"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
            )}
          </FormField>
          <FormField
            id="admin-autodiscount-condition"
            label={t('web.admin.autodiscount.field.condition')}
            required
          >
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-autodiscount-condition"
                value={condition}
                onChange={(event) => {
                  setCondition(event.target.value);
                }}
              />
            )}
          </FormField>
          <FormField id="admin-autodiscount-off" label={t('web.admin.autodiscount.field.off')} required>
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-autodiscount-off"
                value={off}
                onChange={(event) => {
                  setOff(event.target.value);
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
            disabled={!canSubmit}
            data-testid="admin-autodiscount-submit"
          >
            {t('web.admin.autodiscount.createBtn')}
          </Button>
        </div>
      </form>

      <DataTable<AdminAutoDiscountItem>
        title={t('web.admin.autodiscount.list')}
        rows={rows}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadAutoDiscounts();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

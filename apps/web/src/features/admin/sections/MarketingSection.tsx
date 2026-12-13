import { useState } from 'react';

import type { AdminCampaignItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import {
  Badge,
  Button,
  DataTable,
  Select,
  Tabs,
  type BadgeTone,
  type DataTableColumn,
  type SelectOption,
} from '../../../components/hta/index.js';
import { FormField } from '../../../lib/form/FormField.js';
import type { AdminStoreState } from '../store.js';

const STATUS_TONE: Readonly<Record<string, BadgeTone>> = {
  active: 'success',
  draft: 'warning',
  ended: 'neutral',
};

const CAMPAIGN_TYPE_KEYS: Readonly<Record<string, MessageKey>> = {
  fullReduction: 'web.admin.marketing.type.fullReduction',
  firstOrder: 'web.admin.marketing.type.firstOrder',
  winback: 'web.admin.marketing.type.winback',
  referral: 'web.admin.marketing.type.referral',
};

/**
 * 营销活动。
 * 列表来自 `GET /api/admin/campaigns`，新建走 `POST /api/admin/campaigns`，状态切换走 `PATCH /api/admin/campaigns/:id`。
 */
export function MarketingSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [filter, setFilter] = useState<string>('all');
  const [name, setName] = useState('');
  const [type, setType] = useState('fullReduction');
  const [discount, setDiscount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyRows, setBusyRows] = useState<Record<number, boolean>>({});

  const campaigns = store.campaigns;
  const rows: readonly AdminCampaignItem[] = campaigns?.items ?? [];
  const visible = filter === 'all' ? rows : rows.filter((r) => r.status === filter);
  const firstLoad = campaigns === null && store.errorKey === null;
  const listError =
    campaigns === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const typeOptions: readonly SelectOption[] = [
    { value: 'fullReduction', label: t('web.admin.marketing.type.fullReduction') },
    { value: 'firstOrder', label: t('web.admin.marketing.type.firstOrder') },
    { value: 'winback', label: t('web.admin.marketing.type.winback') },
    { value: 'referral', label: t('web.admin.marketing.type.referral') },
  ];

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const trimmedDiscount = discount.trim();
      const outcome: unknown = await store.createCampaign({
        name: name.trim(),
        type,
        status: 'draft',
        ...(trimmedDiscount !== '' ? { discount: trimmedDiscount } : {}),
      });
      if (outcome !== false) {
        setName('');
        setDiscount('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (
    id: number,
    status: 'draft' | 'active' | 'ended',
  ): Promise<void> => {
    if (busyRows[id] === true) return;
    setBusyRows((prev) => ({ ...prev, [id]: true }));
    try {
      await store.updateCampaign(id, status);
    } finally {
      setBusyRows((prev) => ({ ...prev, [id]: false }));
    }
  };

  const columns: readonly DataTableColumn<AdminCampaignItem>[] = [
    { key: 'name', header: t('web.admin.marketing.col.name'), render: (r) => r.name },
    {
      key: 'type',
      header: t('web.admin.marketing.col.type'),
      render: (r) => {
        const key = CAMPAIGN_TYPE_KEYS[r.type];
        return key === undefined ? r.type : t(key);
      },
    },
    { key: 'discount', header: t('web.admin.marketing.col.discount'), render: (r) => r.discount },
    {
      key: 'status',
      header: t('web.admin.marketing.col.status'),
      render: (r) => (
        <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>
          {t(`web.admin.marketing.status.${r.status}` as MessageKey)}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: t('web.admin.table.action'),
      render: (r) => {
        const busy = busyRows[r.id] === true;
        return (
          <div className="ht-settings__admin-actions">
            {r.status !== 'active' && (
              <Button
                size="sm"
                tone="secondary"
                disabled={busy}
                data-testid={`admin-marketing-activate-${String(r.id)}`}
                onClick={() => {
                  void handleStatusChange(r.id, 'active');
                }}
              >
                {t('web.admin.marketing.action.activate')}
              </Button>
            )}
            {r.status !== 'ended' && (
              <Button
                size="sm"
                tone="ghost"
                disabled={busy}
                data-testid={`admin-marketing-end-${String(r.id)}`}
                onClick={() => {
                  void handleStatusChange(r.id, 'ended');
                }}
              >
                {t('web.admin.marketing.action.end')}
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const statusTabs = [
    { key: 'all', label: t('web.admin.marketing.filter.all') },
    { key: 'active', label: t('web.admin.marketing.status.active') },
    { key: 'draft', label: t('web.admin.marketing.status.draft') },
    { key: 'ended', label: t('web.admin.marketing.status.ended') },
  ];

  return (
    <div data-testid="admin-marketing">
      <form
        className="ht-settings__admin-detail"
        data-testid="admin-marketing-form"
        onSubmit={(event) => {
          void handleCreate(event);
        }}
      >
        <h4 className="ht-settings__admin-h5">{t('web.admin.marketing.create')}</h4>
        <div className="hta-gw-fields">
          <FormField id="admin-marketing-name" label={t('web.admin.marketing.field.name')} required>
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-marketing-name"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
            )}
          </FormField>
          <Select
            id="admin-marketing-type"
            label={t('web.admin.marketing.field.type')}
            value={type}
            options={typeOptions}
            onChange={setType}
            testID="admin-marketing-type"
          />
          <FormField id="admin-marketing-discount" label={t('web.admin.marketing.field.discount')}>
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-marketing-discount"
                value={discount}
                onChange={(event) => {
                  setDiscount(event.target.value);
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
            disabled={name.trim() === ''}
            data-testid="admin-marketing-submit"
          >
            {t('web.admin.marketing.createBtn')}
          </Button>
        </div>
      </form>

      <Tabs
        tabs={statusTabs}
        value={filter}
        onChange={setFilter}
        label={t('web.admin.marketing.filter.label')}
      />
      <DataTable<AdminCampaignItem>
        title={t('web.admin.marketing.list')}
        rows={visible}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadCampaigns();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

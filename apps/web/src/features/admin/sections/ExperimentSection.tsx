import { useState } from 'react';

import type { AdminExperimentItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import {
  Badge,
  Button,
  DataTable,
  type BadgeTone,
  type DataTableColumn,
} from '../../../components/hta/index.js';
import { FormField } from '../../../lib/form/FormField.js';
import type { AdminStoreState } from '../store.js';

const STATUS_TONE: Readonly<Record<string, BadgeTone>> = {
  running: 'success',
  paused: 'warning',
  completed: 'info',
  draft: 'neutral',
  done: 'neutral',
};

/**
 * A/B 对照实验。
 * 列表来自 `GET /api/admin/experiments`，新建走 `POST /api/admin/experiments`，状态/提升更新走 `PATCH /api/admin/experiments/:id`。
 */
export function ExperimentSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [hypothesis, setHypothesis] = useState('');
  const [lift, setLift] = useState('');
  const [liftDrafts, setLiftDrafts] = useState<Record<number, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [busyRows, setBusyRows] = useState<Record<number, boolean>>({});

  const experiments = store.experiments;
  const rows: readonly AdminExperimentItem[] = experiments?.items ?? [];
  const firstLoad = experiments === null && store.errorKey === null;
  const listError =
    experiments === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const trimmedLift = lift.trim();
      const outcome: unknown = await store.createExperiment({
        name: name.trim(),
        hypothesis: hypothesis.trim(),
        status: 'draft',
        ...(trimmedLift !== '' ? { lift: trimmedLift } : {}),
      });
      if (outcome !== false) {
        setName('');
        setHypothesis('');
        setLift('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdate = async (
    row: AdminExperimentItem,
    patch: { status?: string; lift?: string },
  ): Promise<void> => {
    if (busyRows[row.id] === true) return;
    setBusyRows((prev) => ({ ...prev, [row.id]: true }));
    try {
      const draftLift = (liftDrafts[row.id] ?? '').trim();
      const payload = {
        ...patch,
        ...(patch.lift === undefined && draftLift !== '' ? { lift: draftLift } : {}),
      };
      const outcome: unknown = await store.updateExperiment(row.id, payload);
      if (outcome !== false && draftLift !== '') {
        setLiftDrafts((prev) => {
          const next = { ...prev };
          delete next[row.id];
          return next;
        });
      }
    } finally {
      setBusyRows((prev) => ({ ...prev, [row.id]: false }));
    }
  };

  const columns: readonly DataTableColumn<AdminExperimentItem>[] = [
    { key: 'name', header: t('web.admin.experiment.col.name'), render: (r) => r.name },
    { key: 'hypothesis', header: t('web.admin.experiment.col.hypothesis'), render: (r) => r.hypothesis },
    {
      key: 'status',
      header: t('web.admin.experiment.col.status'),
      render: (r) => (
        <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>
          {t(`web.admin.experiment.status.${r.status}` as MessageKey)}
        </Badge>
      ),
    },
    { key: 'lift', header: t('web.admin.experiment.col.lift'), render: (r) => r.lift },
    {
      key: 'actions',
      header: t('web.admin.table.action'),
      render: (r) => {
        const busy = busyRows[r.id] === true;
        const finished = r.status === 'completed' || r.status === 'done';
        if (finished) return null;
        return (
          <div className="ht-settings__admin-actions">
            <input
              className="ht-input"
              type="text"
              data-testid={`admin-experiment-lift-${String(r.id)}`}
              value={liftDrafts[r.id] ?? ''}
              placeholder={t('web.admin.experiment.field.lift')}
              aria-label={t('web.admin.experiment.field.lift')}
              onChange={(event) => {
                const value = event.target.value;
                setLiftDrafts((prev) => ({ ...prev, [r.id]: value }));
              }}
            />
            {(r.status === 'draft' || r.status === 'paused') && (
              <Button
                size="sm"
                tone="secondary"
                disabled={busy}
                data-testid={`admin-experiment-start-${String(r.id)}`}
                onClick={() => {
                  void handleUpdate(r, { status: 'running' });
                }}
              >
                {t('web.admin.experiment.action.start')}
              </Button>
            )}
            {r.status === 'running' && (
              <>
                <Button
                  size="sm"
                  tone="ghost"
                  disabled={busy}
                  data-testid={`admin-experiment-pause-${String(r.id)}`}
                  onClick={() => {
                    void handleUpdate(r, { status: 'paused' });
                  }}
                >
                  {t('web.admin.experiment.action.pause')}
                </Button>
                <Button
                  size="sm"
                  tone="secondary"
                  disabled={busy}
                  data-testid={`admin-experiment-complete-${String(r.id)}`}
                  onClick={() => {
                    void handleUpdate(r, { status: 'completed' });
                  }}
                >
                  {t('web.admin.experiment.action.complete')}
                </Button>
              </>
            )}
          </div>
        );
      },
    },
  ];

  const canSubmit = name.trim() !== '' && hypothesis.trim() !== '';

  return (
    <div data-testid="admin-experiment">
      <form
        className="ht-settings__admin-detail"
        data-testid="admin-experiment-form"
        onSubmit={(event) => {
          void handleCreate(event);
        }}
      >
        <h4 className="ht-settings__admin-h5">{t('web.admin.experiment.create')}</h4>
        <div className="hta-gw-fields">
          <FormField id="admin-experiment-name" label={t('web.admin.experiment.field.name')} required>
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-experiment-name"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
            )}
          </FormField>
          <FormField
            id="admin-experiment-hypothesis"
            label={t('web.admin.experiment.field.hypothesis')}
            required
          >
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-experiment-hypothesis"
                value={hypothesis}
                onChange={(event) => {
                  setHypothesis(event.target.value);
                }}
              />
            )}
          </FormField>
          <FormField id="admin-experiment-lift" label={t('web.admin.experiment.field.lift')}>
            {(fieldProps) => (
              <input
                {...fieldProps}
                className="ht-input"
                type="text"
                data-testid="admin-experiment-lift"
                value={lift}
                onChange={(event) => {
                  setLift(event.target.value);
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
            data-testid="admin-experiment-submit"
          >
            {t('web.admin.experiment.createBtn')}
          </Button>
        </div>
      </form>

      <DataTable<AdminExperimentItem>
        title={t('web.admin.experiment.list')}
        rows={rows}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadExperiments();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

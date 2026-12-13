import { useEffect, useState } from 'react';

import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import type { AdminGrantRow } from '@heyta/app-host';

import {
  Badge,
  Button,
  DataTable,
  FilterBar,
  InlineFeedback,
  type BadgeTone,
  type DataTableColumn,
} from '../../../components/hta/index.js';
import { FormField } from '../../../lib/form/FormField.js';
import { MenuItem, MenuSection } from '../../../lib/menu/AnchoredMenu.js';

import { skuLabel } from '../formatters.js';
import {
  ADMIN_PAGE_SIZE,
  EMPTY_GRANT_FORM,
  grantCodeKey,
  type AdminStoreState,
  type GrantFormInput,
} from '../store.js';

import { Pager, formatTime } from './shared.js';
import { GrantFields, UserPicker, validGrantDays } from './GrantComposer.js';

function grantActionInfo(action: string): { labelKey: MessageKey; tone: BadgeTone } {
  switch (action) {
    case 'grant':
      return { labelKey: 'web.admin.grant.actionGrant', tone: 'success' };
    case 'upgrade':
      return { labelKey: 'web.admin.grant.actionUpgrade', tone: 'info' };
    case 'extend':
      return { labelKey: 'web.admin.grant.actionExtend', tone: 'info' };
    case 'revoke':
      return { labelKey: 'web.admin.grant.actionRevoke', tone: 'danger' };
    default:
      return { labelKey: 'web.admin.grant.action.grant', tone: 'neutral' };
  }
}

export function GrantsSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [form, setForm] = useState<GrantFormInput>({ ...EMPTY_GRANT_FORM, daysText: '30' });
  const [pendingRevoke, setPendingRevoke] = useState(false);
  const [filterDraft, setFilterDraft] = useState(
    store.grantHistoryUserId === null ? '' : String(store.grantHistoryUserId),
  );
  const [filterApplied, setFilterApplied] = useState(
    store.grantHistoryUserId === null ? '' : String(store.grantHistoryUserId),
  );

  useEffect(() => {
    store.clearFeedback();
  }, [store.clearFeedback]);

  const board = store.grantBoard;
  const history = store.grantHistory;
  const [view, setView] = useState<'compose' | 'history'>('compose');
  const feedback = store.feedback;
  const codeKey = store.grantCode === null ? null : grantCodeKey(store.grantCode);

  const firstLoad = history === null && store.errorKey === null;
  const listError =
    history === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const targetUserId = Number(store.grantTarget.trim());
  const hasTarget = Number.isInteger(targetUserId) && targetUserId > 0;
  const daysValid = validGrantDays(form.daysText, board?.daysMax);

  const canGrant = hasTarget && daysValid && form.sku !== '' && form.reasonText.trim() !== ''
    && !store.pending.grant && !store.pending.upgrade && !store.pending.revoke;

  const submit = (action: 'grant' | 'upgrade' | 'revoke'): void => {
    if (action === 'grant' && !canGrant) return;
    void (async () => {
      const run =
        action === 'grant'
          ? store.grantSubscription(form)
          : action === 'upgrade'
            ? store.upgradeGrant(form)
            : store.revokeGrant(form);
      const ok = await run;
      if (ok) {
        setForm({ ...EMPTY_GRANT_FORM, daysText: '30' });
        setPendingRevoke(false);
      }
    })();
  };

  const applyUserFilter = (): void => {
    const trimmed = filterDraft.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    const nextUserId =
      parsed !== null && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
    setFilterApplied(nextUserId === null ? '' : String(nextUserId));
    void store.loadGrantHistory(0, nextUserId);
  };

  const resetUserFilter = (): void => {
    setFilterDraft('');
    setFilterApplied('');
    void store.loadGrantHistory(0, null);
  };

  const columns: readonly DataTableColumn<AdminGrantRow>[] = [
    {
      key: 'action',
      header: t('web.admin.table.action'),
      render: (row) => {
        const info = grantActionInfo(row.action);
        return <Badge tone={info.tone}>{t(info.labelKey)}</Badge>;
      },
    },
    {
      key: 'user',
      header: t('web.admin.grant.user'),
      render: (row) => t('web.admin.grant.rowUser', { userId: String(row.userId) }),
    },
    {
      key: 'sku',
      header: t('web.admin.grant.sku'),
      render: (row) =>
        row.sku === null
          ? t('web.admin.grant.rowNoSku')
          : `${skuLabel(row.sku, t)}${row.days === null ? '' : ` · ${t('web.admin.grant.rowDays', { days: String(row.days) })}`}`,
    },
    {
      key: 'createdAt',
      header: t('web.admin.table.created'),
      render: (row) => formatTime(row.createdAt),
    },
    {
      key: 'afterPeriodEnd',
      header: t('web.admin.table.expires'),
      render: (row) =>
        row.afterPeriodEnd === null
          ? '—'
          : t('web.admin.grant.rowUntil', { time: formatTime(row.afterPeriodEnd) }),
    },
    {
      key: 'reason',
      header: t('web.admin.table.reason'),
      render: (row) => row.reason,
    },
    {
      key: 'actor',
      header: t('web.admin.table.actor'),
      render: (row) => t('web.admin.grant.rowActor', { actor: String(row.actorUserId) }),
    },
  ];

  return (
    <div data-testid="admin-grants" className="hta-sheet-form">
      <div className="hta-subtabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'compose'}
          className={`hta-subtab${view === 'compose' ? ' hta-subtab--active' : ''}`}
          onClick={() => setView('compose')}
        >
          {t('web.admin.grant.compose')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'history'}
          className={`hta-subtab${view === 'history' ? ' hta-subtab--active' : ''}`}
          onClick={() => setView('history')}
        >
          {t('web.admin.grant.history')}
        </button>
      </div>

      {view === 'compose' && (
        <form
          className="hta-panel-card"
          onSubmit={(event) => {
            event.preventDefault();
            submit('grant');
          }}
        >
          <UserPicker
            store={store}
            id="admin-grant-user"
            value={store.grantTarget}
            onChange={store.setGrantTarget}
            layout="stacked"
          />

          <GrantFields store={store} form={form} setForm={setForm} />

          <div className="ht-settings__admin-actions">
            <Button
              type="submit"
              tone="primary"
              disabled={!canGrant}
              loading={store.pending.grant}
            >
              {t('web.admin.grant.publish')}
            </Button>
            <Button
              type="button"
              tone="secondary"
              disabled={!hasTarget || store.pending.upgrade}
              loading={store.pending.upgrade}
              onClick={() => submit('upgrade')}
            >
              {t('web.admin.grant.upgrade')}
            </Button>
            {pendingRevoke ? (
              <>
                <Button
                  type="button"
                  tone="danger"
                  commit
                  disabled={!hasTarget || store.pending.revoke}
                  loading={store.pending.revoke}
                  onClick={() => submit('revoke')}
                >
                  {t('web.admin.grant.revokeConfirm')}
                </Button>
                <Button type="button" tone="secondary" onClick={() => setPendingRevoke(false)}>
                  {t('web.admin.aiGateway.deleteCancel')}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                tone="danger"
                disabled={!hasTarget || store.pending.revoke}
                onClick={() => setPendingRevoke(true)}
              >
                {t('web.admin.grant.revoke')}
              </Button>
            )}
          </div>

          {feedback !== null && (
            <InlineFeedback tone={feedback.tone} testID="admin-grants-notice">
              {t(feedback.message as MessageKey) + (codeKey !== null ? ` ${t(codeKey)}` : '')}
            </InlineFeedback>
          )}
        </form>
      )}

      {view === 'history' && (
        <>
          <div className="hta-toolbar">
            <div className="hta-toolbar__filters">
              <FilterBar
                label={t('web.admin.refund.filter')}
                activeCount={filterApplied === '' ? 0 : 1}
                testID="admin-grants-filter"
              >
                <MenuSection>{t('web.admin.grant.user')}</MenuSection>
                <FormField id="admin-grants-filter-user" label={t('web.admin.grant.user')} layout="inline">
                  {(field) => (
                    <input
                      {...field}
                      type="text"
                      inputMode="numeric"
                      value={filterDraft}
                      onChange={(event) => setFilterDraft(event.target.value)}
                      onKeyDown={(event) => event.stopPropagation()}
                    />
                  )}
                </FormField>
                <MenuItem onSelect={applyUserFilter} testID="admin-grants-filter-apply">
                  {t('web.admin.filter.apply')}
                </MenuItem>
              </FilterBar>
              {filterApplied !== '' && (
                <Button type="button" tone="ghost" onClick={resetUserFilter}>
                  {t('web.admin.filter.reset')}
                </Button>
              )}
            </div>
          </div>

          <DataTable<AdminGrantRow>
            columns={columns}
            rows={history ?? []}
            rowKey={(row) => String(row.id)}
            loading={firstLoad}
            error={listError}
            onRetry={() => {
              void store.loadGrantHistory(store.grantHistoryOffset, store.grantHistoryUserId);
            }}
            emptyTitle={t('web.admin.grant.noneFound')}
            caption={t('web.admin.grant.history')}
            testID="admin-grants-rows"
            footer={
              history === null ? null : (
                <Pager
                  total={store.grantHistoryTotal}
                  offset={store.grantHistoryOffset}
                  onPrev={() => {
                    void store.loadGrantHistory(
                      Math.max(0, store.grantHistoryOffset - ADMIN_PAGE_SIZE),
                      store.grantHistoryUserId,
                    );
                  }}
                  onNext={() => {
                    void store.loadGrantHistory(
                      store.grantHistoryOffset + ADMIN_PAGE_SIZE,
                      store.grantHistoryUserId,
                    );
                  }}
                />
              )
            }
          />
        </>
      )}
    </div>
  );
}

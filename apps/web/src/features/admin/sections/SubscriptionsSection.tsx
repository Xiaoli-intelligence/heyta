import { useMemo, useState } from 'react';

import { ICON_SIZE } from '@heyta/design-system';
import type { AdminSubscriptionRow } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import { Gift, Search } from 'lucide-react';

import {
  Badge,
  Button,
  DataTable,
  InlineFeedback,
  Select,
  SideSheet,
  type DataTableColumn,
  type SelectOption,
} from '../../../components/hta/index.js';
import { FormField } from '../../../lib/form/FormField.js';

import { formatExpectedExpiry, skuLabel, subscriptionStatusInfo } from '../formatters.js';
import {
  ADMIN_PAGE_SIZE,
  capabilityLabelKey,
  grantCodeKey,
  providerLabelKey,
  type AdminStoreState,
} from '../store.js';

import { Pager, formatTime } from './shared.js';
import { DayPresets, GiftSubscriptionSheet, buildSkuOptions, validGrantDays } from './GrantComposer.js';

function grantsLabel(grants: readonly string[], t: (key: MessageKey) => string): string {
  if (grants.length === 0) return '—';
  return grants
    .map((grant) => {
      const key = capabilityLabelKey(grant);
      return key === null ? grant : t(key);
    })
    .join(' · ');
}

export function SubscriptionsSection({
  store,
}: {
  store: AdminStoreState;
}): React.JSX.Element {
  const { t } = useI18n();
  const [giftOpen, setGiftOpen] = useState(false);
  const [detailRow, setDetailRow] = useState<AdminSubscriptionRow | null>(null);

  const [queryText, setQueryText] = useState(store.subscriptionsFilter.q);
  const [statusFilter, setStatusFilter] = useState(store.subscriptionsFilter.status);
  const [providerFilter, setProviderFilter] = useState(store.subscriptionsFilter.provider);

  // 订阅详情抽屉内的延期 / 改档 / 收回表单态
  const [extendDays, setExtendDays] = useState('30');
  const [extendReason, setExtendReason] = useState('');
  const [upgradeSku, setUpgradeSku] = useState('');
  const [pendingRevoke, setPendingRevoke] = useState(false);

  const openDetail = (row: AdminSubscriptionRow): void => {
    store.clearFeedback();
    setExtendDays('30');
    setExtendReason('');
    setUpgradeSku(row.priceId ?? '');
    setPendingRevoke(false);
    setDetailRow(row);
    if (row.provider === 'admin-grant' && store.grantBoard === null) void store.loadGrantBoard();
  };

  const subscriptions = store.subscriptions;
  const firstLoad = subscriptions === null && store.errorKey === null;
  const listError =
    subscriptions === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const skuOptions = useMemo(
    () => buildSkuOptions(store.grantBoard?.skus, t, t('web.admin.grant.skuUnsellable')),
    [store.grantBoard, t],
  );

  const statusOptions: readonly SelectOption[] = [
    { value: '__all__', label: t('web.admin.filter.statusAll') },
    { value: 'active', label: t('web.admin.status.subscription.active') },
    { value: 'trialing', label: t('web.admin.status.subscription.trialing') },
    { value: 'past_due', label: t('web.admin.status.subscription.past_due') },
    { value: 'canceled', label: t('web.admin.status.subscription.canceled') },
    { value: 'expired', label: t('web.admin.status.subscription.expired') },
    { value: 'revoked', label: t('web.admin.status.subscription.revoked') },
  ];

  const providerOptions: readonly SelectOption[] = [
    { value: '__all__', label: t('web.admin.filter.providerAll') },
    { value: 'admin-grant', label: t('web.admin.provider.adminGrant') },
    { value: 'invite', label: t('web.admin.provider.invite') },
    { value: 'wechat', label: t('web.admin.provider.wechat') },
    { value: 'paycenter', label: t('web.admin.provider.paycenter') },
  ];

  const applyFilters = (next?: { q?: string; status?: string; provider?: string }): void => {
    const q = next?.q ?? queryText;
    const status = next?.status ?? statusFilter;
    const provider = next?.provider ?? providerFilter;
    void store.loadSubscriptions(0, { q: q.trim(), status, provider });
  };

  const resetFilters = (): void => {
    setQueryText('');
    setStatusFilter('');
    setProviderFilter('');
    void store.loadSubscriptions(0, { q: '', status: '', provider: '' });
  };

  const hasFilter = queryText.trim() !== '' || statusFilter !== '' || providerFilter !== '';

  const columns: readonly DataTableColumn<AdminSubscriptionRow>[] = [
    {
      key: 'email',
      header: t('web.admin.table.owner'),
      opensRow: true,
      render: (row) => row.email,
    },
    {
      key: 'userId',
      header: t('web.admin.grant.user'),
      render: (row) => `#${String(row.userId)}`,
    },
    {
      key: 'provider',
      header: t('web.admin.table.provider'),
      render: (row) => {
        const key = providerLabelKey(row.provider);
        return key === null ? (row.provider ?? '—') : t(key);
      },
    },
    {
      key: 'priceId',
      header: t('web.admin.table.tier'),
      render: (row) => skuLabel(row.priceId, t),
    },
    {
      key: 'grants',
      header: t('web.admin.subscription.grants'),
      render: (row) => grantsLabel(row.grants, t),
    },
    {
      key: 'status',
      header: t('web.admin.table.status'),
      render: (row) => {
        const info = subscriptionStatusInfo(row.status);
        return (
          <Badge tone={info.tone}>
            {info.labelKey === null ? info.fallback : t(info.labelKey)}
          </Badge>
        );
      },
    },
    {
      key: 'currentPeriodEnd',
      header: t('web.admin.table.expires'),
      render: (row) => formatTime(row.currentPeriodEnd),
    },
    {
      key: 'createdAt',
      header: t('web.admin.table.created'),
      render: (row) => formatTime(row.createdAt),
    },
  ];

  const isAdminGrantRow = detailRow?.provider === 'admin-grant';
  const extendDaysNum = Number(extendDays);
  const extendDaysValid = validGrantDays(extendDays, store.grantBoard?.daysMax);
  const reasonTrimmed = extendReason.trim();
  const detailBusy = store.pending.extend || store.pending.upgrade || store.pending.revoke;
  const codeKey = store.grantCode === null ? null : grantCodeKey(store.grantCode);

  const reloadCurrentPage = (): void => {
    void store.loadSubscriptions(subscriptions?.offset ?? 0);
  };

  return (
    <>
      <div className="hta-toolbar">
        <form
          className="hta-toolbar__filters"
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
        >
          <div className="hta-searchbar">
            <Search size={ICON_SIZE.xs} aria-hidden="true" className="hta-searchbar__icon" />
            <input
              className="hta-searchbar__input"
              type="search"
              placeholder={t('web.admin.grant.userPlaceholder')}
              aria-label={t('web.admin.grant.userPlaceholder')}
              value={queryText}
              onChange={(event) => setQueryText(event.target.value)}
            />
          </div>
          <Select
            id="admin-subs-filter-status"
            label={t('web.admin.table.status')}
            layout="inline"
            value={statusFilter === '' ? '__all__' : statusFilter}
            options={statusOptions}
            onChange={(val) => {
              const next = val === '__all__' ? '' : val;
              setStatusFilter(next);
              applyFilters({ status: next });
            }}
          />
          <Select
            id="admin-subs-filter-provider"
            label={t('web.admin.table.provider')}
            layout="inline"
            value={providerFilter === '' ? '__all__' : providerFilter}
            options={providerOptions}
            onChange={(val) => {
              const next = val === '__all__' ? '' : val;
              setProviderFilter(next);
              applyFilters({ provider: next });
            }}
          />
          {hasFilter && (
            <Button type="button" tone="ghost" onClick={resetFilters}>
              {t('web.admin.filter.reset')}
            </Button>
          )}
        </form>

        <div className="hta-toolbar__actions">
          <Button
            tone="primary"
            data-testid="admin-subscriptions-gift"
            onClick={() => {
              store.clearFeedback();
              setGiftOpen(true);
            }}
          >
            <Gift size={ICON_SIZE.xs} aria-hidden="true" />
            <span>{t('web.admin.subscriptions.give')}</span>
          </Button>
        </div>
      </div>

      {!giftOpen && detailRow === null && store.feedback?.tone === 'success' && (
        <InlineFeedback tone="success" testID="admin-subscriptions-notice">
          {t(store.feedback.message as MessageKey)}
        </InlineFeedback>
      )}
      <div data-testid="admin-subscriptions">
        <DataTable
          columns={columns}
          rows={subscriptions?.items ?? []}
          rowKey={(row) => String(row.id)}
          loading={firstLoad}
          error={listError}
          onRetry={reloadCurrentPage}
          onRowClick={openDetail}
          emptyTitle={t('web.admin.list.none')}
          caption={t('web.admin.tab.subscriptions')}
          footer={
            subscriptions === null ? null : (
              <Pager
                total={subscriptions.total}
                offset={subscriptions.offset}
                onPrev={() => {
                  void store.loadSubscriptions(Math.max(0, subscriptions.offset - ADMIN_PAGE_SIZE));
                }}
                onNext={() => {
                  void store.loadSubscriptions(subscriptions.offset + ADMIN_PAGE_SIZE);
                }}
              />
            )
          }
        />
      </div>

      <GiftSubscriptionSheet
        store={store}
        open={giftOpen}
        onClose={() => setGiftOpen(false)}
        onDone={reloadCurrentPage}
      />

      {detailRow !== null && (
        <SideSheet
          testId="admin-subscription-detail"
          labelledBy="admin-subscription-detail-title"
          title={t('web.admin.grant.detailTitle')}
          busy={detailBusy}
          onCancel={() => {
            if (!detailBusy) setDetailRow(null);
          }}
          footer={
            <div className="hta-sheet-form">
              {store.feedback !== null && (
                <InlineFeedback tone={store.feedback.tone} testID="admin-subscription-detail-notice">
                  {t(store.feedback.message as MessageKey) +
                    (codeKey !== null ? ` ${t(codeKey)}` : '')}
                </InlineFeedback>
              )}
              <div className="ht-settings__admin-actions">
                {isAdminGrantRow && (
                  <>
                    <Button
                      type="button"
                      tone="primary"
                      disabled={!extendDaysValid || reasonTrimmed === '' || detailBusy}
                      loading={store.pending.extend}
                      onClick={() => {
                        void (async () => {
                          const ok = await store.extendSubscription(detailRow.id, {
                            days: extendDaysNum,
                            reason: reasonTrimmed,
                          });
                          if (ok) {
                            setDetailRow(null);
                          }
                        })();
                      }}
                    >
                      {t('web.admin.grant.extendAction')}
                    </Button>

                    <Button
                      type="button"
                      tone="secondary"
                      disabled={upgradeSku === '' || upgradeSku === detailRow.priceId || reasonTrimmed === '' || detailBusy}
                      loading={store.pending.upgrade}
                      onClick={() => {
                        void (async () => {
                          const ok = await store.upgradeGrant(
                            { sku: upgradeSku, daysText: extendDays, reasonText: reasonTrimmed },
                            detailRow.userId,
                          );
                          if (ok) {
                            reloadCurrentPage();
                            setDetailRow(null);
                          }
                        })();
                      }}
                    >
                      {t('web.admin.grant.upgrade')}
                    </Button>

                    {pendingRevoke ? (
                      <>
                        <Button
                          type="button"
                          tone="danger"
                          commit
                          disabled={reasonTrimmed === '' || detailBusy}
                          loading={store.pending.revoke}
                          onClick={() => {
                            void (async () => {
                              const ok = await store.revokeGrant(
                                { sku: upgradeSku, daysText: extendDays, reasonText: reasonTrimmed },
                                detailRow.userId,
                              );
                              if (ok) {
                                reloadCurrentPage();
                                setDetailRow(null);
                              }
                            })();
                          }}
                        >
                          {t('web.admin.grant.revokeConfirm')}
                        </Button>
                        <Button
                          type="button"
                          tone="secondary"
                          disabled={detailBusy}
                          onClick={() => setPendingRevoke(false)}
                        >
                          {t('web.admin.aiGateway.deleteCancel')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        tone="danger"
                        disabled={detailBusy}
                        onClick={() => setPendingRevoke(true)}
                      >
                        {t('web.admin.grant.revoke')}
                      </Button>
                    )}
                  </>
                )}
                <Button
                  tone="secondary"
                  disabled={detailBusy}
                  onClick={() => setDetailRow(null)}
                >
                  {t('web.admin.close')}
                </Button>
              </div>
            </div>
          }
        >
          <div className="hta-sheet-form">
            <dl className="hta-detail-meta">
              <div>
                <dt>{t('web.admin.table.owner')}</dt>
                <dd>{detailRow.email}</dd>
              </div>
              <div>
                <dt>{t('web.admin.grant.user')}</dt>
                <dd>#{String(detailRow.userId)}</dd>
              </div>
              <div>
                <dt>{t('web.admin.table.provider')}</dt>
                <dd>
                  {(() => {
                    const key = providerLabelKey(detailRow.provider);
                    return key === null ? (detailRow.provider ?? '—') : t(key);
                  })()}
                </dd>
              </div>
              <div>
                <dt>{t('web.admin.table.tier')}</dt>
                <dd>{skuLabel(detailRow.priceId, t)}</dd>
              </div>
              <div>
                <dt>{t('web.admin.table.status')}</dt>
                <dd>
                  {(() => {
                    const info = subscriptionStatusInfo(detailRow.status);
                    return (
                      <Badge tone={info.tone}>
                        {info.labelKey === null ? info.fallback : t(info.labelKey)}
                      </Badge>
                    );
                  })()}
                </dd>
              </div>
              <div>
                <dt>{t('web.admin.table.expires')}</dt>
                <dd>{formatTime(detailRow.currentPeriodEnd)}</dd>
              </div>
            </dl>

            {isAdminGrantRow ? (
              <>
                <FormField id="admin-sub-detail-days" label={t('web.admin.grant.days')}>
                  {(field) => (
                    <div className="hta-sheet-form">
                      <DayPresets value={extendDays} onPick={setExtendDays} />
                      <input
                        {...field}
                        className="ht-input"
                        type="text"
                        inputMode="numeric"
                        value={extendDays}
                        onChange={(event) => setExtendDays(event.target.value)}
                      />
                    </div>
                  )}
                </FormField>

                {extendDays !== '' && !extendDaysValid && store.grantBoard && (
                  <InlineFeedback tone="error">
                    {t('web.admin.grant.invalidDays', { max: String(store.grantBoard.daysMax) })}
                  </InlineFeedback>
                )}
                {extendDaysValid && (
                  <div className="hta-sheet-form__preview">
                    <span>{t('web.admin.grant.expectedExpiry')}</span>
                    <strong>
                      {formatExpectedExpiry(
                        extendDaysNum,
                        Math.max(detailRow.currentPeriodEnd ?? 0, Date.now()),
                      )}
                    </strong>
                  </div>
                )}

                <Select
                  id="admin-sub-detail-sku"
                  label={t('web.admin.grant.sku')}
                  value={upgradeSku}
                  onChange={setUpgradeSku}
                  options={skuOptions}
                  placeholder={t('web.admin.grant.skuPick')}
                />

                <FormField id="admin-sub-detail-reason" label={t('web.admin.grant.reason')}>
                  {(field) => (
                    <input
                      {...field}
                      className="ht-input"
                      type="text"
                      placeholder={t('web.admin.grant.reasonPlaceholder')}
                      value={extendReason}
                      onChange={(event) => setExtendReason(event.target.value)}
                    />
                  )}
                </FormField>

              </>
            ) : (
              <InlineFeedback tone="info">
                {t('web.admin.grant.paidRowNotExtendable')}
              </InlineFeedback>
            )}


          </div>
        </SideSheet>
      )}
    </>
  );
}

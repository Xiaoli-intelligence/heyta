import { useState } from 'react';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import { ADMIN_PAGE_SIZE, type AdminStoreState } from '../store.js';

import {
  Badge,
  DataTable,
  Pager,
  type DataTableColumn,
  type PagerLabels,
} from '../../../components/hta/index.js';

import { formatTime } from './shared.js';

type InviteBundle = NonNullable<AdminStoreState['invites']>;
type InviteCodeRow = InviteBundle['codes']['items'][number];
type ReferralRow = InviteBundle['referrals']['items'][number];

export function InvitesSection({
  store,
}: {
  store: AdminStoreState;
}): React.JSX.Element {
  const { t } = useI18n();
  const [view, setView] = useState<'codes' | 'referrals'>('codes');
  const [codesOffset, setCodesOffset] = useState(store.invites?.codes.offset ?? 0);
  const [referralsOffset, setReferralsOffset] = useState(store.invites?.referrals.offset ?? 0);

  const invites = store.invites;
  const firstLoad = invites === null && store.errorKey === null;
  const listError =
    invites === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const codeColumns: readonly DataTableColumn<InviteCodeRow>[] = [
    {
      key: 'code',
      header: t('web.admin.invites.codes'),
      render: (code) => code.code,
    },
    {
      key: 'owner',
      header: t('web.admin.table.owner'),
      render: (code) => code.email,
    },
    {
      key: 'status',
      header: t('web.admin.table.status'),
      render: (code) => (
        <Badge tone={code.disabled ? 'neutral' : 'success'}>
          {code.disabled ? t('web.admin.coupon.disabled') : t('web.admin.overview.coupons.enabled')}
        </Badge>
      ),
    },
    {
      key: 'created',
      header: t('web.admin.table.created'),
      render: (code) => formatTime(code.createdAt),
    },
  ];

  const referralColumns: readonly DataTableColumn<ReferralRow>[] = [
    {
      key: 'code',
      header: t('web.admin.invites.codes'),
      render: (referral) => referral.code,
    },
    {
      key: 'inviter',
      header: t('web.admin.table.inviter'),
      render: (referral) => referral.inviter.email,
    },
    {
      key: 'invitee',
      header: t('web.admin.table.invitee'),
      render: (referral) => referral.invitee.email,
    },
    {
      key: 'reward',
      header: t('web.admin.invites.rewardCol'),
      render: (referral) => (
        <>
          {referral.rewardDays ?? '—'}
          {' · '}
          {formatTime(referral.rewardedAt)}
        </>
      ),
    },
    {
      key: 'status',
      header: t('web.admin.table.status'),
      render: (referral) => {
        if (referral.rewardedAt !== null) {
          return <Badge tone="success">{t('web.inbox.notification.referral.title')}</Badge>;
        }
        if (referral.activatedAt !== null) {
          return (
            <Badge tone="info">
              {t('web.inbox.activity.invite.status.activated', { days: referral.rewardDays ?? 0 })}
            </Badge>
          );
        }
        return <Badge tone="neutral">{t('web.inbox.activity.invite.status.pending')}</Badge>;
      },
    },
    {
      key: 'created',
      header: t('web.admin.table.created'),
      render: (referral) => formatTime(referral.createdAt),
    },
  ];

  const pagerLabels: PagerLabels = {
    total: (total) => t('web.admin.users.total', { total }),
    pageSize: t('web.admin.table.status'),
    previous: t('web.admin.prev'),
    next: t('web.admin.next'),
  };

  const switchView = (next: 'codes' | 'referrals'): void => {
    setView(next);
    const desiredOffset = next === 'codes' ? codesOffset : referralsOffset;
    const loadedOffset = next === 'codes' ? invites?.codes.offset : invites?.referrals.offset;
    if (invites !== null && loadedOffset !== desiredOffset) {
      void store.loadInvites(desiredOffset);
    }
  };

  return (
    <div className="hta-sheet-form">
      <div className="hta-subtabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'codes'}
          className={`hta-subtab${view === 'codes' ? ' hta-subtab--active' : ''}`}
          onClick={() => switchView('codes')}
        >
          {t('web.admin.invites.codes')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'referrals'}
          className={`hta-subtab${view === 'referrals' ? ' hta-subtab--active' : ''}`}
          onClick={() => switchView('referrals')}
        >
          {t('web.admin.invites.referrals')}
        </button>
      </div>

      {view === 'codes' && (
        <DataTable
          title={t('web.admin.invites.codes')}
          testID="admin-codes"
          rows={invites?.codes.items ?? []}
          columns={codeColumns}
          rowKey={(code) => String(code.id)}
          loading={firstLoad}
          error={listError}
          onRetry={() => {
            void store.loadInvites(codesOffset);
          }}
          emptyTitle={t('web.admin.list.none')}
          footer={
            invites === null ? null : (
              <Pager
                testID="admin-codes-pager"
                total={invites.codes.total}
                pageSize={ADMIN_PAGE_SIZE}
                offset={codesOffset}
                onOffsetChange={(offset) => {
                  setCodesOffset(offset);
                  void store.loadInvites(offset);
                }}
                labels={pagerLabels}
              />
            )
          }
        />
      )}

      {view === 'referrals' && (
        <DataTable
          title={t('web.admin.invites.referrals')}
          testID="admin-referrals"
          rows={invites?.referrals.items ?? []}
          columns={referralColumns}
          rowKey={(referral) => String(referral.id)}
          loading={firstLoad}
          error={listError}
          onRetry={() => {
            void store.loadInvites(referralsOffset);
          }}
          emptyTitle={t('web.admin.list.none')}
          footer={
            invites === null ? null : (
              <Pager
                testID="admin-referrals-pager"
                total={invites.referrals.total}
                pageSize={ADMIN_PAGE_SIZE}
                offset={referralsOffset}
                onOffsetChange={(offset) => {
                  setReferralsOffset(offset);
                  void store.loadInvites(offset);
                }}
                labels={pagerLabels}
              />
            )
          }
        />
      )}
    </div>
  );
}

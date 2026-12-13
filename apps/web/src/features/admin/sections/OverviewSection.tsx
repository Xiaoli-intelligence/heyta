import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import { EmptyState, HeytaUiProvider } from '@heyta/ui';
import { ListState } from '../../../components/hta/index.js';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  ChartColumn,
  Clock,
  CreditCard,
  Lock,
  Receipt,
  TrendingUp,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';

import { formatMinorAmount, skuLabel, subscriptionStatusInfo } from '../formatters.js';
import type { AdminStoreState, AdminTab } from '../store.js';

interface QuickEntry {
  readonly tab: AdminTab;
  readonly labelKey: MessageKey;
  readonly icon: LucideIcon;
}

const QUICK_ENTRIES: readonly QuickEntry[] = [
  { tab: 'users', labelKey: 'web.admin.menu.users', icon: Users },
  { tab: 'subscriptions', labelKey: 'web.admin.menu.subscriptions', icon: CreditCard },
  { tab: 'revenue', labelKey: 'web.admin.menu.billing', icon: ChartColumn },
  { tab: 'ai-gateway', labelKey: 'web.admin.tab.aiGateway', icon: Bot },
];

const KPI_ICON_COLOR = {
  success: 'var(--ht-color-success)',
  warning: 'var(--ht-color-warning)',
  danger: 'var(--ht-color-danger)',
  info: 'var(--ht-color-info)',
  primary: 'var(--ht-color-primary)',
} as const;

type KpiTone = keyof typeof KPI_ICON_COLOR;

function KpiCard(props: {
  labelKey: MessageKey;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon: LucideIcon;
  tone: KpiTone;
  testID: string;
}): React.JSX.Element {
  const { t } = useI18n();
  const Icon = props.icon;
  return (
    <div className="hta-kpi-card" data-testid={props.testID}>
      <div className="hta-kpi-card__head">
        <span>{t(props.labelKey)}</span>
        <Icon
          size={ICON_SIZE.sm}
          color={KPI_ICON_COLOR[props.tone]}
          aria-hidden="true"
        />
      </div>
      <span className="hta-kpi-card__value tabular-nums">{props.value}</span>
      {props.sub === undefined ? null : (
        <span className="hta-kpi-card__sub tabular-nums">{props.sub}</span>
      )}
    </div>
  );
}

/**
 * 控制台概览（对齐创业OS 超级管理员控制台）：
 * - 顶部只在真有需要处理的异常时出现提醒条；
 * - 营收、用户两组各 4 列 KPI；
 * - 下半双栏：订阅档位/状态分布 + 2×2 快捷操作。
 *
 * 所有读数都来自 `GET /api/admin/overview`，不跨币种求和，也不补造口径。
 */
export function OverviewSection({
  store,
}: {
  store: AdminStoreState;
}): React.JSX.Element {
  const { t } = useI18n();
  const overview = store.overview;

  if (overview === null) {
    return (
      <ListState
        loading={store.errorKey === null}
        error={
          store.errorKey === null
            ? null
            : { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
        }
        onRetry={() => {
          void store.loadOverview();
        }}
        testID="admin-overview"
      >
        {null}
      </ListState>
    );
  }

  const { users, subscriptions, orders } = overview;
  const activity = overview.activity;
  const alerts = overview.alerts;
  const expiring30d = alerts?.expiring30d ?? 0;
  const pendingRefunds = alerts?.pendingRefunds ?? 0;
  const paidOrdersCount = orders.paidByCurrency.reduce((sum, row) => sum + row.paidOrders, 0);
  const skuRows = overview.subscriptionsBySku ?? [];
  const statusRows = subscriptions.byStatus;

  return (
    <div className="hta-overview" data-testid="admin-overview">
      {expiring30d > 0 || pendingRefunds > 0 ? (
        <section className="hta-alert-strip" data-testid="admin-overview-alerts">
          <AlertTriangle
            size={ICON_SIZE.sm}
            color="var(--ht-color-warning)"
            aria-hidden="true"
          />
          <span className="hta-alert-strip__text">
            {expiring30d > 0
              ? t('web.admin.overview.alertExpiring', { count: expiring30d })
              : null}
            {expiring30d > 0 && pendingRefunds > 0 ? ' · ' : null}
            {pendingRefunds > 0
              ? t('web.admin.overview.alertRefunds', { count: pendingRefunds })
              : null}
          </span>
          <span className="hta-alert-strip__actions">
            {expiring30d > 0 ? (
              <button
                type="button"
                className="hta-panel-card__link"
                onClick={() => {
                  store.setActiveTab('expiring');
                }}
              >
                <span>{t('web.admin.tab.expiring')}</span>
                <ArrowRight size={ICON_SIZE.xs} aria-hidden="true" />
              </button>
            ) : null}
            {pendingRefunds > 0 ? (
              <button
                type="button"
                className="hta-panel-card__link"
                onClick={() => {
                  store.setActiveTab('refunds');
                }}
              >
                <span>{t('web.admin.tab.refunds')}</span>
                <ArrowRight size={ICON_SIZE.xs} aria-hidden="true" />
              </button>
            ) : null}
          </span>
        </section>
      ) : null}

      <section className="hta-kpi-section">
        <h2 className="hta-kpi-section__title">{t('web.admin.overview.group.revenue')}</h2>
        <div className="hta-kpi-grid">
          <KpiCard
            labelKey="web.admin.overview.kpi.activeSubs"
            value={subscriptions.active}
            sub={t('web.admin.overview.subs.sub', { total: subscriptions.total })}
            icon={CreditCard}
            tone="success"
            testID="admin-kpi-active-subs"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.expiring30d"
            value={expiring30d}
            icon={Clock}
            tone="warning"
            testID="admin-kpi-expiring"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.revenueTotal"
            value={
              orders.paidByCurrency.length === 0 ? (
                <span>{t('web.admin.overview.emptyCurrency')}</span>
              ) : (
                orders.paidByCurrency.map((row, index) => (
                  <span key={row.currency}>
                    {formatMinorAmount(row.revenueMinor, row.currency)}
                    {index === orders.paidByCurrency.length - 1 ? null : <br />}
                  </span>
                ))
              )
            }
            sub={t('web.admin.overview.orders.sub', { paid: paidOrdersCount })}
            icon={TrendingUp}
            tone="success"
            testID="admin-kpi-revenue"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.ordersTotal"
            value={orders.total}
            icon={Receipt}
            tone="info"
            testID="admin-kpi-orders"
          />
        </div>
      </section>

      <section className="hta-kpi-section">
        <h2 className="hta-kpi-section__title">{t('web.admin.overview.group.users')}</h2>
        <div className="hta-kpi-grid">
          <KpiCard
            labelKey="web.admin.overview.kpi.usersTotal"
            value={users.total}
            sub={t('web.admin.overview.users.sub', {
              verified: users.verified,
              locked: users.locked,
            })}
            icon={Users}
            tone="info"
            testID="admin-kpi-users"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.newUsers7d"
            value={activity?.newUsers7d ?? 0}
            icon={UserPlus}
            tone="success"
            testID="admin-kpi-new-users"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.activeUsers30d"
            value={activity?.mau ?? 0}
            icon={Activity}
            tone="info"
            testID="admin-kpi-active-users"
          />
          <KpiCard
            labelKey="web.admin.overview.kpi.lockedUsers"
            value={activity?.lockedUsers ?? alerts?.lockedUsers ?? users.locked}
            icon={Lock}
            tone={(activity?.lockedUsers ?? alerts?.lockedUsers ?? users.locked) > 0 ? 'danger' : 'primary'}
            testID="admin-kpi-locked"
          />
        </div>
      </section>

      <div className="hta-overview-split">
        <section className="hta-panel-card">
          <div className="hta-panel-card__head">
            <h2 className="hta-panel-card__title">
              <CreditCard size={ICON_SIZE.xs} aria-hidden="true" />
              <span>{t('web.admin.overview.planDistribution')}</span>
            </h2>
          </div>
          <div className="hta-panel-card__body">
            {skuRows.length === 0 ? (
              <HeytaUiProvider>
                <EmptyState size="line" title={t('web.admin.overview.emptySubs')} />
              </HeytaUiProvider>
            ) : (
              <table className="hta-dist-table">
                <tbody>
                  {skuRows.map((row) => (
                    <tr key={row.priceId}>
                      <th scope="row">{skuLabel(row.priceId, t)}</th>
                      <td className="tabular-nums">{row.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div className="hta-panel-card__divider" />

            <h3 className="hta-panel-card__subhead ht-type-group-label">
              {t('web.admin.overview.section.subs')}
            </h3>
            {statusRows.length === 0 ? (
              <HeytaUiProvider>
                <EmptyState size="line" title={t('web.admin.overview.emptySubs')} />
              </HeytaUiProvider>
            ) : (
              <table className="hta-dist-table">
                <tbody>
                  {statusRows.map((row) => {
                    const info = subscriptionStatusInfo(row.status);
                    return (
                      <tr key={row.status ?? 'null'}>
                        <th scope="row">
                          {info.labelKey === null ? info.fallback : t(info.labelKey)}
                        </th>
                        <td className="tabular-nums">{row.count}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            <div className="hta-panel-card__divider" />
            <button
              type="button"
              className="hta-panel-card__link"
              onClick={() => {
                store.setActiveTab('plans');
              }}
            >
              <span>{t('web.admin.overview.managePlans')}</span>
              <ArrowRight size={ICON_SIZE.xs} aria-hidden="true" />
            </button>
          </div>
        </section>

        <section className="hta-panel-card">
          <div className="hta-panel-card__head">
            <h2 className="hta-panel-card__title">{t('web.admin.overview.quickActions')}</h2>
          </div>
          <div className="hta-panel-card__body">
            <div className="hta-quick-grid">
              {QUICK_ENTRIES.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.tab}
                    type="button"
                    className="hta-quick-card"
                    onClick={() => {
                      store.setActiveTab(item.tab);
                    }}
                  >
                    <span className="hta-quick-card__icon" aria-hidden="true">
                      <Icon size={ICON_SIZE.sm} />
                    </span>
                    <span className="hta-quick-card__label">{t(item.labelKey)}</span>
                    <span className="hta-quick-card__arrow">
                      <span>{t('web.admin.overview.go')}</span>
                      <ArrowRight size={ICON_SIZE.xs} aria-hidden="true" />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

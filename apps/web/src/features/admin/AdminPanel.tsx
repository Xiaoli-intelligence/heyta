import { useEffect, useState } from 'react';

import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import { HeytaUiProvider, Skeleton } from '@heyta/ui';
import { RefreshCw, ShieldCheck } from 'lucide-react';

import { ADMIN_TABS, resolveAdminSection } from './nav.js';
import { useAdminStore, type AdminStoreState, type AdminTab } from './store.js';

import { AdminAuditSection } from './sections/AdminAuditSection.js';
import { AiGatewaySection } from './sections/AiGatewaySection.js';
import { AnalyticsSection } from './sections/AnalyticsSection.js';
import { AnnouncementsSection } from './sections/AnnouncementsSection.js';
import { AnomalySection } from './sections/AnomalySection.js';
import { AuditLogSection } from './sections/AuditLogSection.js';
import { AutoDiscountSection } from './sections/AutoDiscountSection.js';
import { BlocklistSection } from './sections/BlocklistSection.js';
import { ChannelRevenueSection } from './sections/ChannelRevenueSection.js';
import { CouponsSection } from './sections/CouponsSection.js';
import { ExperimentSection } from './sections/ExperimentSection.js';
import { ExpiringSection } from './sections/ExpiringSection.js';
import { ExportSection } from './sections/ExportSection.js';
import { FeedbackSection } from './sections/FeedbackSection.js';
import { GrantsSection } from './sections/GrantsSection.js';
import { HolidaysSection } from './sections/HolidaysSection.js';
import { InvitesSection } from './sections/InvitesSection.js';
import { MarketingSection } from './sections/MarketingSection.js';
import { ModerationSection } from './sections/ModerationSection.js';
import { OrdersSection } from './sections/OrdersSection.js';
import { OverviewSection } from './sections/OverviewSection.js';
import { PlansSection } from './sections/PlansSection.js';
import { PushSection } from './sections/PushSection.js';
import { RateLimitSection } from './sections/RateLimitSection.js';
import { RefundsSection } from './sections/RefundsSection.js';
import { RevenueSection } from './sections/RevenueSection.js';
import { SubscriptionsSection } from './sections/SubscriptionsSection.js';
import { UsersSection } from './sections/UsersSection.js';

/** 首次读取、刷新与错误呈现共享同一份分区依赖。刷新沿用当前分页和已提交的筛选。 */
type Resource = readonly [data: unknown, load: () => Promise<void>];
function resourcesFor(s: AdminStoreState, tab: AdminTab): readonly Resource[] {
  const resources: Record<AdminTab, readonly Resource[]> = {
    overview: [[s.overview, () => s.loadOverview()]],
    users: [[s.users, () => s.loadUsers({ offset: s.users?.offset ?? 0 })]],
    blocklist: [[s.blocklist, () => s.loadBlocklist()]],
    subscriptions: [[s.subscriptions, () => s.loadSubscriptions(s.subscriptions?.offset ?? 0)]],
    expiring: [[s.expiring, () => s.loadExpiring()]],
    plans: [[s.plansSkus, () => s.loadPlans()]],
    grants: [[s.grantBoard && s.grantHistory, () => s.loadGrantBoard()]],
    orders: [[s.orders, () => s.loadOrders(s.orders?.offset ?? 0)]],
    revenue: [[s.revenue, () => s.loadRevenue()]],
    refunds: [[s.refunds, () => s.loadRefunds()]],
    coupons: [[s.coupons, () => s.loadCoupons(s.coupons?.offset ?? 0)]],
    invites: [[s.invites, () => s.loadInvites(s.invites?.codes.offset ?? 0)]],
    announcements: [[s.announcements, () => s.loadAnnouncements()]],
    holidays: [[s.holidayYears, () => s.loadHolidayYears()]],
    'ai-gateway': [[s.aiGateway, () => s.loadAiGateway()]],
    audit: [[s.auditLogs, () => s.loadAuditLogs()]],
    marketing: [[s.campaigns, () => s.loadCampaigns()]],
    feedback: [[s.feedbackList, () => s.loadFeedbackList()]],
    push: [[s.pushTasks, () => s.loadPushTasks()]],
    moderation: [[s.moderation, () => s.loadModeration()]],
    ratelimit: [[s.rateLimitHits, () => s.loadRateLimitHits()]],
    analytics: [
      [s.overview, () => s.loadOverview()],
      [s.retention, () => s.loadRetention()],
      [s.telemetryFunnel, () => s.loadTelemetryFunnel()],
    ],
    'auto-discount': [[s.autoDiscounts, () => s.loadAutoDiscounts()]],
    export: [[s.exportTasks, () => s.loadExportTasks()]],
    experiment: [[s.experiments, () => s.loadExperiments()]],
    channel: [[s.channelRevenue, () => s.loadChannelRevenue()]],
    anomalies: [[s.anomalies, () => s.loadAnomalies()]],
    'admin-audit': [[s.adminAuditActions, () => s.loadAdminAuditActions()]],
  };
  return resources[tab];
}

function ensureTabLoaded(store: AdminStoreState, tab: AdminTab, force: boolean): void {
  for (const [data, load] of resourcesFor(store, tab)) {
    if (force || data === null) void load();
  }
}

export function AdminPanel({
  active = true,
  chrome = 'settings',
}: {
  active?: boolean;
  chrome?: 'settings' | 'console';
}): React.JSX.Element | null {
  const { t } = useI18n();
  const store = useAdminStore();
  const tab = store.activeTab;
  const [search, setSearch] = useState(store.query);
  const [quotaMiB, setQuotaMiB] = useState('');

  // 挂载时探测一次。未登录的话 store 内部一个请求都不发（见 store.probe）。
  useEffect(() => {
    if (!active) return;
    void store.probe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // 切标签页时按需拉数据（概览由 probe 顺手带回来，不重复拉）。
  useEffect(() => {
    if (!active || store.access !== 'admin') return;
    if (tab === 'overview') return;
    ensureTabLoaded(store, tab, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, tab, store.access]);

  if (store.access !== 'admin') return null;

  const bareChrome = chrome === 'console';
  const activeSection = resolveAdminSection(tab);
  const missing = resourcesFor(store, tab).some(([data]) => data === null);
  const loadFailed = missing && store.errorKey !== null;
  const waitingForConfiguration = missing && (tab === 'holidays' || tab === 'ai-gateway');
  const ActiveIcon = activeSection.icon;
  const hasSubTabs = bareChrome && activeSection.tabs.length > 1;

  return (
    <HeytaUiProvider>
      <div
        className={bareChrome ? 'ht-settings__console-body' : 'ht-settings__section'}
        data-testid="admin-panel"
        data-tab={tab}
        aria-busy={store.loading}
      >
        {!bareChrome && (
          <>
            <h3 className="ht-settings__h3 ht-type-row-title">
              <ShieldCheck size={ICON_SIZE.xs} aria-hidden="true" /> {t('web.admin.title')}
            </h3>

            <div className="ht-settings__admin-tabs" role="tablist">
              {ADMIN_TABS.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === entry.key}
                  className={`ht-settings__admin-tab${tab === entry.key ? ' ht-settings__admin-tab--active' : ''}`}
                  onClick={() => store.setActiveTab(entry.key)}
                >
                  {t(entry.labelKey)}
                </button>
              ))}
              <button
                type="button"
                className="ht-settings__admin-tab ht-settings__admin-tab--icon"
                title={t('web.admin.retry')}
                aria-label={t('web.admin.retry')}
                onClick={() => {
                  if (!active) return;
                  ensureTabLoaded(store, tab, true);
                }}
              >
                <RefreshCw size={ICON_SIZE.xs} aria-hidden="true" />
              </button>
            </div>
          </>
        )}

        {bareChrome && (
          <header className="hta-pagehead">
            <span className="hta-pagehead__icon" aria-hidden="true">
              <ActiveIcon size={ICON_SIZE.sm} />
            </span>
            <h1 className="hta-pagehead__title">{t(activeSection.labelKey)}</h1>
            <button
              type="button"
              className="ht-settings__console-action hta-pagehead__refresh"
              onClick={() => ensureTabLoaded(store, tab, true)}
            >
              <RefreshCw size={ICON_SIZE.xs} aria-hidden="true" />
              <span>{t('web.admin.refresh')}</span>
            </button>
          </header>
        )}

        {hasSubTabs && (
          <div className="hta-topbar-tabs" role="tablist" aria-label={t(activeSection.labelKey)}>
            {activeSection.tabs.map((sub) => {
              const selected = tab === sub.key;
              return (
                <button
                  key={sub.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`hta-subtab${selected ? ' hta-subtab--active' : ''}`}
                  onClick={() => store.setActiveTab(sub.key)}
                >
                  {t(sub.labelKey)}
                </button>
              );
            })}
          </div>
        )}

        {store.errorKey !== null && (
          <div role="alert" className="ht-settings__danger" data-testid="admin-error">
            {t(store.errorKey as MessageKey)}
            {loadFailed && (
              <button
                type="button"
                className="ht-settings__console-action"
                onClick={() => ensureTabLoaded(store, tab, false)}
              >
                {t('web.admin.retry')}
              </button>
            )}
          </div>
        )}
        {waitingForConfiguration && !loadFailed && <Skeleton rows={6} testID="admin-loading" />}
        {!loadFailed && !waitingForConfiguration && (
          <>
            {tab === 'overview' && <OverviewSection store={store} />}

            {tab === 'users' && (
              <UsersSection
                store={store}
                active={active}
                search={search}
                onSearchChange={setSearch}
                quotaMiB={quotaMiB}
                onQuotaChange={setQuotaMiB}
              />
            )}

            {tab === 'subscriptions' && <SubscriptionsSection store={store} />}
            {tab === 'grants' && <GrantsSection store={store} />}
            {tab === 'orders' && <OrdersSection store={store} />}
            {tab === 'coupons' && <CouponsSection store={store} />}
            {tab === 'invites' && <InvitesSection store={store} />}
            {tab === 'revenue' && <RevenueSection store={store} />}
            {tab === 'announcements' && <AnnouncementsSection store={store} />}
            {tab === 'holidays' && <HolidaysSection store={store} />}
            {tab === 'refunds' && <RefundsSection store={store} />}
            {tab === 'ai-gateway' && <AiGatewaySection store={store} />}
            {tab === 'audit' && <AuditLogSection store={store} />}
            {tab === 'blocklist' && <BlocklistSection store={store} />}
            {tab === 'plans' && <PlansSection store={store} />}
            {tab === 'expiring' && <ExpiringSection store={store} />}
            {tab === 'analytics' && <AnalyticsSection store={store} />}
            {tab === 'anomalies' && <AnomalySection store={store} />}
            {tab === 'admin-audit' && <AdminAuditSection store={store} />}
            {tab === 'channel' && <ChannelRevenueSection store={store} />}
            {tab === 'feedback' && <FeedbackSection store={store} />}
            {tab === 'moderation' && <ModerationSection store={store} />}
            {tab === 'marketing' && <MarketingSection store={store} />}
            {tab === 'auto-discount' && <AutoDiscountSection store={store} />}
            {tab === 'push' && <PushSection store={store} />}
            {tab === 'experiment' && <ExperimentSection store={store} />}
            {tab === 'ratelimit' && <RateLimitSection store={store} />}
            {tab === 'export' && <ExportSection store={store} />}
          </>
        )}
      </div>
    </HeytaUiProvider>
  );
}

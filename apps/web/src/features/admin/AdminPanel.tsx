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

/**
 * 统一的「切页按需加载 / 手动刷新」调度表。
 *
 * 🔴 原先 `useEffect` 与 `reloadActive` 各写一套 `switch`，导致后加的 13 个分区
 * 漏写进 `useEffect`——切过去永远不发请求。收口成一份函数，force=false 时仅在
 * 尚未加载时拉取，force=true 时强制重拉。
 */
function ensureTabLoaded(store: AdminStoreState, tab: AdminTab, force: boolean): void {
  switch (tab) {
    case 'overview':
      if (force || store.overview === null) void store.loadOverview();
      break;
    case 'users':
      if (force) void store.loadUsers({ q: '', offset: 0 });
      else if (store.users === null) void store.loadUsers();
      break;
    case 'blocklist':
      if (force || store.blocklist === null) void store.loadBlocklist();
      break;
    case 'subscriptions':
      if (force) void store.loadSubscriptions(0);
      else if (store.subscriptions === null) void store.loadSubscriptions();
      break;
    case 'expiring':
      if (force || store.expiring === null) void store.loadExpiring();
      break;
    case 'plans':
      if (force || store.plansSkus === null) void store.loadPlans();
      break;
    case 'grants':
      if (force) {
        void store.loadGrantHistory(0);
        void store.loadGrantBoard();
      } else if (store.grantHistory === null) {
        void store.loadGrantBoard();
      }
      break;
    case 'orders':
      if (force) void store.loadOrders(0);
      else if (store.orders === null) void store.loadOrders();
      break;
    case 'revenue':
      if (force || store.revenue === null) void store.loadRevenue();
      break;
    case 'refunds':
      if (force || store.refunds === null) void store.loadRefunds();
      break;
    case 'coupons':
      if (force) void store.loadCoupons(0);
      else if (store.coupons === null) void store.loadCoupons();
      break;
    case 'invites':
      if (force) void store.loadInvites(0);
      else if (store.invites === null) void store.loadInvites();
      break;
    case 'announcements':
      if (force || store.announcements === null) void store.loadAnnouncements();
      break;
    case 'holidays':
      if (force || store.holidayYears === null) void store.loadHolidayYears();
      break;
    case 'ai-gateway':
      if (force || store.aiGateway === null) void store.loadAiGateway();
      break;
    case 'audit':
      if (force || store.auditLogs === null) void store.loadAuditLogs();
      break;
    case 'marketing':
      if (force || store.campaigns === null) void store.loadCampaigns();
      break;
    case 'feedback':
      if (force || store.feedbackList === null) void store.loadFeedbackList();
      break;
    case 'push':
      if (force || store.pushTasks === null) void store.loadPushTasks();
      break;
    case 'moderation':
      if (force || store.moderation === null) void store.loadModeration();
      break;
    case 'ratelimit':
      if (force || store.rateLimitHits === null) void store.loadRateLimitHits();
      break;
    case 'analytics':
      if (force || store.overview === null) void store.loadOverview();
      if (force || store.retention === null) void store.loadRetention();
      if (force || store.telemetryFunnel === null) void store.loadTelemetryFunnel();
      break;
    case 'auto-discount':
      if (force || store.autoDiscounts === null) void store.loadAutoDiscounts();
      break;
    case 'export':
      if (force || store.exportTasks === null) void store.loadExportTasks();
      break;
    case 'experiment':
      if (force || store.experiments === null) void store.loadExperiments();
      break;
    case 'channel':
      if (force || store.channelRevenue === null) void store.loadChannelRevenue();
      break;
    case 'anomalies':
      if (force || store.anomalies === null) void store.loadAnomalies();
      break;
    case 'admin-audit':
      if (force || store.adminAuditActions === null) void store.loadAdminAuditActions();
      break;
    default: {
      const _exhaustive: never = tab;
      void _exhaustive;
    }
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
  const [search, setSearch] = useState('');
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
  const ActiveIcon = activeSection.icon;
  const hasSubTabs = bareChrome && activeSection.tabs.length > 1;

  return (
    <HeytaUiProvider>
      <div
        className={bareChrome ? 'ht-settings__console-body' : 'ht-settings__section'}
        data-testid="admin-panel"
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
                  void store.probe();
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
          <p className="ht-settings__danger" data-testid="admin-error">
            {t(store.errorKey as MessageKey)}
          </p>
        )}
        {store.loading && <Skeleton rows={6} testID="admin-loading" />}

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
      </div>
    </HeytaUiProvider>
  );
}

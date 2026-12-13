/**
 * 独立后台页（`/admin`）。
 * =======================
 *
 * 依据：[`docs/adr/0038-admin-console-scope.md`](../../../../docs/adr/0038-admin-console-scope.md) §2 第一条
 * —— 后台是**主应用里的一个受保护子树**，不是第二个应用。
 *
 * 三级导航对齐创业OS `AdminLayout` + `AdminSectionTabs`：
 * - 一级：侧栏分组（控制台置顶 + 用户与风控 / 收入与订阅 / 增长与内容 / 系统）
 * - 二级：侧栏菜单项（由 ADMIN_SECTIONS 生成）
 * - 三级：内容区页内 Tab（由 `AdminPanel` 根据 `ADMIN_SECTIONS` 统一渲染）
 */

import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import { AlertTriangle, ArrowLeft, ChevronsLeft, LogIn, ShieldCheck } from 'lucide-react';
import { SidebarFrame } from '../shell/SidebarFrame.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Badge } from '../../components/hta/index.js';
import { AdminPanel } from './AdminPanel.js';
import { envBadgeInfo } from './formatters.js';
import { ADMIN_NAV_GROUPS, resolveAdminSection } from './nav.js';
import { appEntryHref } from './route.js';
import { canSignInFrom, useAdminStore } from './store.js';
// 🔴 首启的隐私同意面板必须在这一页上也挂着。
import { PrivacyConsentSheet } from '../privacy/PrivacyConsentSheet.js';
import { requireNetworkConsent } from '../privacy/store.js';
import { useNetworkAllowed } from '../privacy/use-network-allowed.js';
import { AuthPanel } from '../auth/AuthPanel.js';
import { useSyncStore } from '../sync/store.js';

export function AdminConsolePage(): React.JSX.Element {
  const { t } = useI18n();
  const store = useAdminStore();
  const access = store.access;
  const networkAllowed = useNetworkAllowed();
  const baseUrl = useSyncStore((s) => s.baseUrl);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginDismissed, setLoginDismissed] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);

  const collapseLabel = navCollapsed ? t('web.admin.console.expand') : t('web.admin.console.collapse');
  const activeSection = resolveAdminSection(store.activeTab);
  const contentRef = useRef<HTMLElement>(null);
  // 切换业务时从页头开始。刷新、翻页和关闭抽屉均保留原滚动位置。
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [store.activeTab]);

  // 🔴 admin 是独立启动壳（ADR-0078），一进来就要 probe（联网），故主动请求隐私决定。
  useEffect(() => {
    requireNetworkConsent();
  }, []);

  useEffect(() => {
    if (access === 'admin' && store.meta === null) {
      void store.loadMeta();
    }
  }, [access, store]);

  const showSignIn = canSignInFrom(store.errorKey);
  const forcedSignIn = networkAllowed && access !== 'admin' && showSignIn && !loginDismissed;
  const meta = store.meta;
  const envInfo = meta !== null ? envBadgeInfo(meta.env) : null;
  const adminEmail = meta?.adminEmail ?? '';
  const adminInitial = adminEmail !== '' ? adminEmail.slice(0, 1).toUpperCase() : 'A';

  return (
    <div className="ht-settings__console" data-testid="admin-console">
      <div className="ht-settings__console-main">
        {/* 🔴 分区导航只对管理员画（ADR-0078 D4）。非管理员看到的是下面的原因块。 */}
        {access === 'admin' && (
          <SidebarFrame
            variant="admin"
            label={t('web.admin.console.navLabel')}
            collapsed={navCollapsed}
            header={
              <div className="ht-settings__console-brand">
                <span className="ht-settings__console-brandMark" aria-hidden="true">
                  <ShieldCheck size={ICON_SIZE.sm} />
                </span>
                <span className="ht-settings__console-navItem-label">{t('web.admin.console.title')}</span>
                {envInfo !== null && (
                  <span
                    className="ht-settings__console-navItem-label hta-brand-env"
                    title={meta?.dbNameMasked}
                    data-testid="admin-env-badge"
                  >
                    <Badge tone={envInfo.tone}>{t(envInfo.labelKey)}</Badge>
                  </span>
                )}
              </div>
            }
            footer={
              <div className="ht-settings__console-navFooter">
                {adminEmail !== '' && (
                  <div className="hta-rail-user" data-testid="admin-rail-user">
                    <span className="hta-rail-user__avatar" aria-hidden="true">
                      {adminInitial}
                    </span>
                    <div className="hta-rail-user__meta ht-settings__console-navItem-label">
                      <span className="hta-rail-user__email" title={adminEmail}>
                        {adminEmail}
                      </span>
                      <span className="hta-rail-user__role">{t('web.admin.console.adminRole')}</span>
                    </div>
                  </div>
                )}
                <a aria-label={t('web.admin.console.back')} title={t('web.admin.console.back')} className="ht-settings__console-navfootLink" href={appEntryHref()}>
                  <ArrowLeft size={ICON_SIZE.xs} aria-hidden="true" />
                  <span className="ht-settings__console-navItem-label">{t('web.admin.console.back')}</span>
                </a>
                <button
                  type="button"
                  className="ht-settings__console-collapse"
                  onClick={() => {
                    setNavCollapsed((v) => !v);
                  }}
                  aria-label={collapseLabel}
                  aria-expanded={!navCollapsed}
                >
                  <ChevronsLeft size={ICON_SIZE.xs} aria-hidden="true" />
                  <span className="ht-settings__console-navItem-label">{collapseLabel}</span>
                </button>
              </div>
            }
          >
              {ADMIN_NAV_GROUPS.map((group) => (
                <div key={group.id} className="ht-settings__console-navGroup">
                  {group.hideLabel ? null : (
                    <div className="ht-settings__console-navGroupLabel ht-type-panel-title">
                      {t(group.labelKey)}
                    </div>
                  )}
                  {group.sections.map((section) => {
                    const SectionIcon = section.icon;
                    const current = activeSection.id === section.id;
                    return (
                      <button
                        key={section.id}
                        data-testid={`admin-nav-${section.id}`}
                        type="button"
                        className={`ht-settings__console-navItem${current ? ' ht-settings__console-navItem--current' : ''}`}
                        aria-current={current ? 'page' : undefined}
                        aria-label={t(section.labelKey)}
                        title={navCollapsed ? t(section.labelKey) : undefined}
                        onClick={() => store.setActiveTab(section.id)}
                      >
                        <SectionIcon size={ICON_SIZE.xs} aria-hidden="true" />
                        <span className="ht-settings__console-navItem-label">{t(section.labelKey)}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
          </SidebarFrame>
        )}

        <main ref={contentRef} className="ht-settings__console-content">
          {access === 'admin' && meta?.env === 'staging' && (
            <div
              className="hta-env-strip"
              role="status"
              title={meta.dbNameMasked}
              data-testid="admin-env-staging-banner"
            >
              <AlertTriangle size={ICON_SIZE.xs} aria-hidden="true" />
              <span>{t('web.admin.console.envBannerStaging')}</span>
            </div>
          )}
          <div className="hta-console-inner">
            {(!networkAllowed || access !== 'admin') && (
              <div className="ht-settings__console-status" data-testid="admin-console-status">
                {!networkAllowed || access === 'unknown' || access === 'checking' ? (
                  <p className="ht-settings__hint">{t('web.admin.loading')}</p>
                ) : (
                  <>
                    <p className="ht-settings__hint">{t('web.admin.console.leadUnavailable')}</p>
                    {store.errorKey !== null && (
                      <p className="ht-settings__danger" data-testid="admin-console-reason">
                        {t(store.errorKey as MessageKey)}
                      </p>
                    )}
                    {showSignIn && !forcedSignIn && (
                      <button
                        type="button"
                        className="ht-settings__console-action"
                        data-testid="admin-console-signin"
                        onClick={() => setLoginOpen(true)}
                      >
                        <LogIn size={ICON_SIZE.xs} aria-hidden="true" />{' '}
                        {t('web.admin.console.signIn')}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {networkAllowed && <AdminPanel chrome="console" />}
          </div>
        </main>
      </div>

      {(forcedSignIn || loginOpen) && (
        <AuthPanel
          baseUrl={baseUrl}
          brandLabel={t('web.admin.console.title')}
          feishuScope="admin"
          onClose={() => {
            setLoginOpen(false);
            setLoginDismissed(true);
          }}
          onSignedIn={() => {
            setLoginOpen(false);
            setLoginDismissed(false);
            void store.probe();
          }}
        />
      )}

      <PrivacyConsentSheet />
    </div>
  );
}

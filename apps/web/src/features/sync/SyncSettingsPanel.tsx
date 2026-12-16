/**
 * 设置里的「同步」一节（工单 H9 第 3 刀，2026-10-06）
 * ====================================================
 *
 * ## 它补的是哪一条
 *
 * 产品负责人：「设置不应该点击头像之后再打开吗？」rail 上那颗齿轮**长得像**
 * 全局设置，点下去开的却只是同步设置 —— 而同步设置此前是一个
 * `position: fixed` 的同级浮层，盖在设置浮层之上。
 *
 * 现在同步的凭据就是设置里的**一节**，和「显示」「隐私同意」「AI」并列：
 * 一个屏幕、一套出口（Esc / ✕ / 点回别的视图），不再有第二层浮层。
 * 🔴 这顺带解掉 `docs/plans/goal-layout-audit.md` §8.2 第 6 条登记的那格
 * 「同步设置对话框没有 Esc、焦点进不去」—— 它不再是浮层，那些问题没有载体了。
 *
 * ## 为什么三个输入框的值住在 store 而不是这里
 *
 * `AuthPanel`（注册 / 登录）仍然挂在常驻的 `SyncBar` 上：头像菜单里那一项
 * 也要能直接开它，而那一处**没有**本面板。可"从哪儿开"决定"用哪个地址" ——
 * 从这一节开就必须用**屏幕上那个还没保存的地址**，否则就是
 * "对着 A 登录、把令牌存到 B"（这条纪律原文写在 `SyncBar` 的文件头，
 * 它现在落在 `store.ts` 的 `syncDraft` / `syncDraftShown`）。
 * 触发者在 A、面板在 B ⇒ 局部 state 够不着，与 `signInOpen` 同一条搬家理由。
 *
 * ## 为什么挂载时必须播种（`showSyncDraft`）
 *
 * 这是 2026-09-30 在 Windows 桌面壳上量到的**产品缺陷**的形状：
 * 输入框的初值只在组件挂载那一刻取一次，而常驻的载体长期停在过期快照上 ⇒
 * 点「保存并同步」会用**空地址**覆盖内存配置，同步当场变成"还没配置"
 * （磁盘凭据还在，刷新又能好 —— 最难归因的那种形态）。
 * 本面板随设置浮层挂载/卸载，所以"每次进来都对齐"是结构性的；
 * 钉住它的判据是 `apps/web/tests/sync-settings-prefill.spec.tsx`。
 */

import { useEffect, useRef, useState } from 'react';
import { SettingsInfoTip } from '../settings/SettingsInfoTip.js';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { HeytaUiProvider, SyncStatusBar, syncFailureAction, syncStatusAffordances } from '@heyta/ui';
import { CircleHelp } from 'lucide-react';

import { HELP_SYNC_ANCHOR, siteLink } from '../../lib/site-url.js';
import { SettingsNotice } from '../settings/SettingsNotice.js';
import { describeSyncStatus, describeUploadState } from './status-copy.js';
import { FormField } from '../../lib/form/FormField.js';
import { hasSyncSession } from './session-visible.js';
import { useSyncStore } from './store.js';
import { SettingsAccountGate } from '../settings/SettingsAccountGate.js';
import { VaultSettingsPanel } from './VaultSettingsPanel.js';
import { Button } from '../../components/hta/index.js';
import './sync-settings.css';

/**
 * 服务端地址的示例。**不是文案，是 URL 字面量。**
 *
 * URL 两种语言完全一样，不该翻译；而 zh 词条被门禁要求"必须含汉字"，
 * 一个纯 URL 词条放不进词条表。所以它在这里作为**具名常量**存在 ——
 * 直接把这个字面量写进输入的 placeholder 属性会被迁移模式判成"硬编码文案"，
 * 而它其实是数据（用户要照着填的地址格式）。
 */
const SERVER_URL_EXAMPLE = 'http://127.0.0.1:3000';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SyncSettingsPanel({
  active = true,
}: {
  active?: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const sync = useSyncStore();
  const upload = describeUploadState(sync, t);
  const draft = sync.syncDraft;
  const showSyncDraft = useSyncStore((s) => s.showSyncDraft);
  const hideSyncDraft = useSyncStore((s) => s.hideSyncDraft);
  const signedIn = hasSyncSession(sync.baseUrl, sync.token);
  const vaultMode = sync.accountId !== undefined && sync.accountId.trim() !== '';
  const [storageInfo, setStorageInfo] = useState<{ used: number; quota: number } | undefined>(undefined);

  useEffect(() => {
    if (!active || !signedIn) return undefined;
    let alive = true;
    const base = sync.baseUrl.replace(/\/+$/, '');
    void fetch(`${base}/api/sync/status`, {
      headers: { Authorization: `Bearer ${sync.token ?? ''}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { storageUsedBytes?: number; storageQuotaBytes?: number } | null) => {
        if (!alive || !data) return;
        if (typeof data.storageUsedBytes === 'number' && typeof data.storageQuotaBytes === 'number') {
          setStorageInfo({ used: data.storageUsedBytes, quota: data.storageQuotaBytes });
        }
      })
      .catch(() => {
        // Offline or unreachable: omit quota readout silently.
      });
    return () => {
      alive = false;
    };
  }, [active, signedIn, sync.baseUrl, sync.token]);
  const affordances = syncStatusAffordances(upload.displayStatus);
  const fixAction = sync.status.kind === 'error' ? syncFailureAction(sync.status.reason) : undefined;
  const draftDirtyRef = useRef(false);
  const seededRef = useRef(false);
  const observedCredentialsRef = useRef<string | undefined>(undefined);
  const setDraft = (patch: Partial<typeof draft>): void => {
    draftDirtyRef.current = true;
    sync.setSyncDraft(patch);
  };

  /**
   * 挂载即按**当前配置**播种，卸载即声明"这一节不在屏幕上了"。
   *
   * 🔴 依赖取的是两个 action 引用（它们在 store 里只有一份、不会随状态变），
   * **不许**把 `sync` 整个对象放进依赖 —— 那样每一次状态变化都会重新播种，
   * 用户正在输入的地址会被他自己刚敲进去的那个字符覆盖掉。
   */
  useEffect(() => {
    if (!active) {
      hideSyncDraft();
      return undefined;
    }
    const credentialsKey = `${sync.baseUrl}\u0000${sync.token ?? ''}\u0000${sync.password ?? ''}`;
    const credentialsChanged = observedCredentialsRef.current !== undefined && observedCredentialsRef.current !== credentialsKey;
    if (!seededRef.current) {
      showSyncDraft();
      draftDirtyRef.current = false;
      seededRef.current = true;
    } else if (credentialsChanged && !draftDirtyRef.current) {
      showSyncDraft();
    } else {
      // Re-entering the category must restore the visibility flag without
      // replacing an unsaved URL/token/password draft.
      showSyncDraft(true);
    }
    observedCredentialsRef.current = credentialsKey;
    return hideSyncDraft;
  }, [active, hideSyncDraft, showSyncDraft, sync.baseUrl, sync.password, sync.token]);

  return (
    <section
      className="ht-settings sync-settings"
      id="settings-sync"
      data-testid="sync-settings-panel"
      aria-label={t('web.sync.settings.title')}
    >
      <h2 className="ht-settings__title ht-type-section-title">
        {t('web.sync.settings.title')}
        <SettingsInfoTip
          testId="tip-sync"
          label={t('web.sync.settings.title')}
          text={t('web.settings.sync.note')}
        />
      </h2>

      <div className="sync-settings__stack">
        {signedIn ? <fieldset className="sync-settings__fieldset" aria-labelledby="sync-status-title">
          <legend id="sync-status-title" className="sync-settings__legend">
            {t('web.settings.syncUx.statusTitle')}
            <SettingsInfoTip
              testId="tip-sync-local-first"
              label={t('web.settings.syncUx.statusTitle')}
              text={t('web.settings.syncUx.localFirst')}
            />
          </legend>
          {/* 这里原来还有一句「先确认连接状态，再修改服务端或账号凭据」——
              纯操作指示语（`ux-principles.md` §11 禁），2026-11-27 删。
              顺序由版面本身表达：状态条在上，凭据在下面的 fieldset 里。 */}
          {/* 共享那枚状态条骨架（`@heyta/ui`）。Provider 由 Web 壳提供。
              `signedIn` 外层已经判过一次，这里不再写 else 分支（那段 else 永远不可达）。 */}
          {upload.displayStatus.kind !== 'error' && <HeytaUiProvider>
            <SyncStatusBar
              status={upload.displayStatus}
              labels={{ status: () => upload.label }}
              testID="sync-status-bar"
            />
          </HeytaUiProvider>}
          {/*
            R7「我的数据到哪了」：待上传条数 + 上次成功同步，两个都是**本地读数**
            （零网络）。不加卡片、不加图表 —— 这一节回答的是"我现在安全吗"，
            不是"同步有多快"。
          */}
          <p className="sync-settings__section-hint" data-testid="sync-pending-count">
            {sync.pendingUpload === undefined || (sync.pendingUpload === 0 && upload.showRejection)
              ? t('web.settings.syncUx.pendingUnknown')
              : sync.pendingUpload === 0
                ? t('web.settings.syncUx.pendingNone')
                : t('web.settings.syncUx.pendingCount', { count: sync.pendingUpload })}
            {upload.rejected && ` ${upload.rejected}`}
          </p>
          <p className="sync-settings__section-hint" data-testid="sync-last-synced">
            {sync.lastSyncedAt === undefined
              ? t('web.settings.syncUx.lastSyncedNever')
              : t('web.settings.syncUx.lastSynced', { at: new Date(sync.lastSyncedAt).toLocaleString() })}
          </p>
          {storageInfo !== undefined ? (
            <p className="sync-settings__section-hint tabular-nums" data-testid="sync-storage-quota">
              {t('web.settings.syncUx.storageUsage', {
                used: formatBytes(storageInfo.used),
                quota: formatBytes(storageInfo.quota),
              })}
            </p>
          ) : null}
          {/*
            「数据先写在这台设备上」是**数据去向披露**（§11 允许保留），
            但常驻一句是说明书 —— 2026-11-27 移到问号里，挂在状态标题旁。
            它**不是**读数：它不随时间变，所以不做成一行文字。
          */}
          {signedIn && upload.displayStatus.kind === 'error' ? (
            <SettingsNotice
              title={<span data-testid="sync-status-bar">{upload.showRejection ? upload.label : t('web.settings.syncUx.errorTitle')}</span>}
              tone="danger"
              live
              testId="sync-status-error"
              actions={
                affordances.showsHelp || fixAction !== undefined ? (
                  <>
                    {fixAction !== undefined ? (
                      <Button
                        tone="primary"
                        data-testid="sync-fix-encryption"
                        onClick={() => {
                          document
                            .getElementById('sync-encryption-title')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                      >
                        {t('common.sync.fixEncryption')}
                      </Button>
                    ) : null}
                    {affordances.showsHelp ? (
                      <Button asChild tone="ghost">
                        <a href={siteLink(HELP_SYNC_ANCHOR)} rel="noopener noreferrer" data-testid="sync-help-link">
                          <CircleHelp size={ICON_SIZE.sm} aria-hidden="true" />
                          {t('web.sync.help.link')}
                        </a>
                      </Button>
                    ) : null}
                  </>
                ) : undefined
              }
            >
              {describeSyncStatus(upload.displayStatus, t)}
            </SettingsNotice>
          ) : null}
        </fieldset> : null}

        <fieldset className="sync-settings__fieldset" aria-labelledby="sync-hosted-title">
          <legend id="sync-hosted-title" className="sync-settings__legend">{t('common.sync.hosted.title')}</legend>
          {signedIn ? (
            /* 这是**读数**（当前登录的是哪个账号），不是说明 —— 给它一个可点名的 testid。 */
            <p className="sync-settings__section-hint" data-testid="sync-account-email">{sync.email ?? t('common.sync.account.connected')}</p>
          ) : (
            <SettingsAccountGate messageKey="common.sync.hosted.hint" testId="sync-signin-required" />
          )}
        </fieldset>

        {signedIn ? (
        <fieldset className="sync-settings__fieldset" aria-labelledby="sync-encryption-title">
          <legend id="sync-encryption-title" className="sync-settings__legend">
            {t('web.settings.syncUx.encryptionTitle')}
            <SettingsInfoTip
              testId="tip-sync-encryption"
              label={t('web.settings.syncUx.encryptionTitle')}
              text={t('web.settings.syncUx.encryptionHint')}
            />
          </legend>
          {!vaultMode ? (
            <>
              <FormField id="sync-password" label={t('web.sync.password.label')}>
                {(field) => (
                  <input
                    {...field}
                    type="password"
                    value={draft.password}
                    onChange={(e) => setDraft({ password: e.target.value })}
                    autoComplete="new-password"
                  />
                )}
              </FormField>
              <SettingsInfoTip
                testId="tip-sync-password"
                label={t('web.sync.password.label')}
                text={
                  <>
                    {t('web.sync.password.lead')}
                    <strong>{t('web.sync.password.strong')}</strong>
                    {t('web.sync.password.tail')}
                  </>
                }
              />
            </>
          ) : null}
          {!vaultMode ? <Button tone="primary" data-testid="sync-unlock-and-sync"
            onClick={() => {
              sync.configure(sync.baseUrl, sync.token ?? '', draft.password);
              draftDirtyRef.current = false;
              void sync.syncNow();
            }}>{t('web.sync.saveAndSync')}</Button> : null}
          <VaultSettingsPanel active={active && signedIn} />
        </fieldset>
        ) : null}
        <details className="sync-settings__advanced" data-testid="sync-advanced">
          <summary className="sync-settings__advanced-summary">{t('common.sync.advanced')}</summary>
        <fieldset className="sync-settings__fieldset" aria-labelledby="sync-account-title">
          <legend id="sync-account-title" className="sync-settings__legend">
            {t('web.settings.syncUx.accountTitle')}
          </legend>
          <FormField id="sync-server-url" label={t('web.sync.serverUrl.label')}>
            {(field) => (
              <input
                {...field}
                value={draft.baseUrl}
                onChange={(e) => setDraft({ baseUrl: e.target.value })}
                placeholder={SERVER_URL_EXAMPLE}
                // 「从订阅提示跳到这一节」时焦点落在它身上（见 `shell/settings-anchors.ts`）。
                data-testid="sync-server-url"
              />
            )}
          </FormField>
          <FormField id="sync-token" label={t('web.sync.token.label')}>
            {(field) => (
              <input
                {...field}
                type="password"
                value={draft.token}
                onChange={(e) => setDraft({ token: e.target.value })}
                autoComplete="off"
              />
            )}
          </FormField>
          <Button tone="ghost" className="sync-settings__fit-button" onClick={() => sync.openSignIn()}>
            {t('web.auth.open')}
          </Button>
        </fieldset>

      <div className="sync-settings__actions">
        {/*
          🔴 2026-09-30 撤掉了「清除凭据」按钮：它和头像菜单里的「退出登录」是
          **同一个动作**（都走 `sync.clearCredentials()`），却名字不同、视觉分量不同、
          **未登录时也照常渲染**（点了纯空操作）。身份动作长在身份区（头像菜单），
          所以这一节里不重复一个。要断开这台设备 → 点头像 → 退出登录。
        */}
        <Button
          tone="primary"
          data-testid="sync-save-and-sync"
          disabled={!draft.baseUrl.trim() || !draft.token.trim()}
          onClick={() => {
            sync.configure(draft.baseUrl, draft.token, draft.password);
            draftDirtyRef.current = false;
            sync.closeSettings();
            void sync.syncNow();
          }}
        >
          {t('web.sync.saveAndSync')}
        </Button>
      </div>
        </details>
      </div>

    </section>
  );
}

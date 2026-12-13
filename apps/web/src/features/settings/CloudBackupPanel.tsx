/**
 * 设置 ·「云端历史与清理」
 * =========================
 *
 * 覆盖服务端已实现的两个云端数据管理接口：
 * - `GET /api/sync/restore-points` + `GET /api/sync/restore/:serverSeq`（读取并下载历史快照）
 * - `DELETE /api/sync/data`（清空云端同步数据，经共享 `DangerConfirmDialog` 二次确认）
 */
import { useState } from 'react';
import { Download, History, Trash2 } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { EmptyState, HeytaUiProvider, SettingsSection } from '@heyta/ui';

import { Button } from '../../components/hta/index.js';
import { DangerConfirmDialog } from '../../lib/dialog/DangerConfirmDialog.js';
import { useSyncStore } from '../sync/store.js';
import { downloadTextFile } from './export-download.js';
import { SettingsInfoTip } from './SettingsInfoTip.js';
import { SettingsNotice } from './SettingsNotice.js';

interface RestorePoint {
  readonly serverSeq: number;
  readonly timestamp: number;
  readonly type: string;
  readonly description?: string;
}

export function CloudBackupPanel(): React.JSX.Element | null {
  const { t } = useI18n();
  const baseUrl = useSyncStore((s) => s.baseUrl);
  const token = useSyncStore((s) => s.token);
  const signedIn = baseUrl.trim() !== '' && (token?.trim() ?? '') !== '';

  const [points, setPoints] = useState<readonly RestorePoint[] | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [downloadingSeq, setDownloadingSeq] = useState<number | undefined>(undefined);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger' | 'warning'; text: string } | undefined>(undefined);

  if (!signedIn) return null;

  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const authHeader = { Authorization: `Bearer ${token ?? ''}` };

  const loadPoints = async (): Promise<void> => {
    setLoading(true);
    setNotice(undefined);
    try {
      const res = await fetch(`${normalizedBase}/api/sync/restore-points?limit=30`, {
        headers: authHeader,
      });
      if (!res.ok) {
        setNotice({ tone: 'danger', text: t('web.settings.cloudBackup.failed') });
        return;
      }
      const data = (await res.json()) as { restorePoints?: RestorePoint[] };
      setPoints(Array.isArray(data.restorePoints) ? data.restorePoints : []);
    } catch {
      setNotice({ tone: 'danger', text: t('web.settings.cloudBackup.failed') });
    } finally {
      setLoading(false);
    }
  };

  const downloadSnapshot = async (seq: number): Promise<void> => {
    setDownloadingSeq(seq);
    setNotice(undefined);
    try {
      const res = await fetch(`${normalizedBase}/api/sync/restore/${seq}`, {
        headers: authHeader,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { code?: string };
        if (body.code === 'ENCRYPTED_OPS_NOT_SUPPORTED') {
          setNotice({ tone: 'warning', text: t('web.settings.cloudBackup.encryptedUnsupported') });
        } else {
          setNotice({ tone: 'danger', text: t('web.settings.cloudBackup.failed') });
        }
        return;
      }
      const snapshot = await res.text();
      downloadTextFile(`heyta-restore-seq-${seq}.json`, snapshot, 'application/json');
      setNotice({ tone: 'success', text: t('web.settings.cloudBackup.downloaded', { seq }) });
    } catch {
      setNotice({ tone: 'danger', text: t('web.settings.cloudBackup.failed') });
    } finally {
      setDownloadingSeq(undefined);
    }
  };

  const clearCloudData = async (): Promise<void> => {
    setClearing(true);
    setNotice(undefined);
    try {
      const res = await fetch(`${normalizedBase}/api/sync/data`, {
        method: 'DELETE',
        headers: authHeader,
      });
      if (!res.ok) {
        setNotice({ tone: 'danger', text: t('web.settings.cloudBackup.clearFailed') });
        return;
      }
      setPoints([]);
      setConfirmClear(false);
      setNotice({ tone: 'success', text: t('web.settings.cloudBackup.clearDone') });
    } catch {
      setNotice({ tone: 'danger', text: t('web.settings.cloudBackup.clearFailed') });
    } finally {
      setClearing(false);
    }
  };

  return (
    <section className="ht-settings" data-testid="cloud-backup-panel">
      <div className="ht-settings__preference-row">
        <div className="ht-settings__row-label">
          <h2 className="ht-settings__title ht-type-section-title">
            <History size={ICON_SIZE.sm} aria-hidden="true" />
            {t('web.settings.cloudBackup.title')}
          </h2>
          <SettingsInfoTip
            testId="tip-cloud-backup"
            label={t('web.settings.cloudBackup.title')}
            text={t('web.settings.cloudBackup.tip')}
          />
        </div>
        <div className="ht-settings__actions">
          <Button
            tone="ghost"
            size="sm"
            loading={loading}
            disabled={loading || clearing}
            data-testid="cloud-backup-load"
            onClick={() => void loadPoints()}
          >
            {t('web.settings.cloudBackup.load')}
          </Button>
          <Button
            tone="danger"
            size="sm"
            disabled={loading || clearing}
            data-testid="cloud-backup-clear"
            leadingIcon={<Trash2 size={ICON_SIZE.xs} aria-hidden="true" />}
            onClick={() => setConfirmClear(true)}
          >
            {t('web.settings.cloudBackup.clear')}
          </Button>
        </div>
      </div>

      {loading ? (
        <p className="ht-settings__hint" role="status">
          {t('web.settings.cloudBackup.loading')}
        </p>
      ) : null}

      {points !== undefined && points.length === 0 ? (
        <HeytaUiProvider>
          <EmptyState
            size="line"
            title={t('web.settings.cloudBackup.empty')}
            testID="cloud-backup-empty"
          />
        </HeytaUiProvider>
      ) : null}

      {points !== undefined && points.length > 0 ? (
        <HeytaUiProvider>
          <SettingsSection
            listTestID="cloud-backup-list"
            rows={points.map((point, index) => ({
              kind: 'trailing' as const,
              testID: `cloud-backup-point-${point.serverSeq}`,
              divider: index > 0,
              label: `#${point.serverSeq} · ${new Date(point.timestamp).toLocaleString()}`,
              meta: point.description ? (
                <span className="ht-settings__item-sub">{point.description}</span>
              ) : undefined,
              actions: (
                <div className="ht-settings__actions ht-settings__actions--centered">
                  <Button
                    tone="ghost"
                    size="sm"
                    loading={downloadingSeq === point.serverSeq}
                    disabled={downloadingSeq !== undefined}
                    leadingIcon={<Download size={ICON_SIZE.xs} aria-hidden="true" />}
                    onClick={() => void downloadSnapshot(point.serverSeq)}
                  >
                    {t('web.settings.cloudBackup.download')}
                  </Button>
                </div>
              ),
            }))}
          />
        </HeytaUiProvider>
      ) : null}

      {notice !== undefined ? (
        <SettingsNotice tone={notice.tone} title={notice.text} live testId="cloud-backup-notice" />
      ) : null}

      {confirmClear ? (
        <DangerConfirmDialog
          testId="cloud-backup-clear-confirm"
          labelledBy="cloud-backup-clear-title"
          modalCommitment
          cancelLabel={t('web.ai.action.cancel')}
          confirmLabel={t('web.settings.cloudBackup.clearConfirm')}
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => { void clearCloudData(); }}
        >
          <h2 id="cloud-backup-clear-title" className="ht-settings__h3">
            {t('web.settings.cloudBackup.clearTitle')}
          </h2>
          <p className="ht-settings__hint" role="status">
            {t('web.settings.cloudBackup.clearBody')}
          </p>
        </DangerConfirmDialog>
      ) : null}
    </section>
  );
}

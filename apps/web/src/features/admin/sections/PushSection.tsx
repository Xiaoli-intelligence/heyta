import { useEffect, useMemo, useState } from 'react';

import type { AdminAnnouncementRow, AdminPushItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import {
  Badge,
  Button,
  DataTable,
  InlineFeedback,
  Select,
  type BadgeTone,
  type DataTableColumn,
  type SelectOption,
} from '../../../components/hta/index.js';
import { FormField } from '../../../lib/form/FormField.js';
import type { AdminStoreState } from '../store.js';

type PushTargetMode = 'all' | 'user';

const PUSH_STATUS_KEY: Record<string, MessageKey> = {
  draft: 'web.admin.push.status.draft',
  delivered: 'web.admin.push.status.delivered',
  sent: 'web.admin.push.status.sent',
};

const PUSH_STATUS_TONE: Record<string, BadgeTone> = {
  draft: 'neutral',
  delivered: 'success',
  sent: 'warning',
};

function statusKey(status: string): MessageKey {
  return PUSH_STATUS_KEY[status] ?? 'web.admin.push.status.unknown';
}

function statusTone(status: string): BadgeTone {
  return PUSH_STATUS_TONE[status] ?? 'neutral';
}

/**
 * 站内公告通知投递（ADR-0038：禁止自由文本群发）。
 *
 * - 表单只选择**当前生效**的公告与明确目标（`all` / `user:<编号>`），
 *   提交后服务端把内部任务名写成 `announcement:<编号>` 并保持草稿；
 * - 真正投递必须逐行**手动确认**（第一次点击只展开确认，第二次才发请求）；
 * - 用户收到的永远是固定模板，不包含任务标题或公告正文，也不触发任何外发。
 */
export function PushSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [announcementId, setAnnouncementId] = useState('');
  const [targetMode, setTargetMode] = useState<PushTargetMode>('user');
  const [userId, setUserId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyRows, setBusyRows] = useState<Record<number, boolean>>({});
  const [pendingConfirmId, setPendingConfirmId] = useState<number | null>(null);
  const [showFeedback, setShowFeedback] = useState(false);
  const [announcementsRequested, setAnnouncementsRequested] = useState(false);

  const announcements = store.announcements;
  const loadAnnouncements = store.loadAnnouncements;

  useEffect(() => {
    if (announcementsRequested || announcements !== null) return;
    setAnnouncementsRequested(true);
    void loadAnnouncements();
  }, [announcements, announcementsRequested, loadAnnouncements]);

  const activeAnnouncements = useMemo<readonly AdminAnnouncementRow[]>(
    () => (announcements ?? []).filter((item) => item.state === 'active'),
    [announcements],
  );

  const announcementOptions: readonly SelectOption[] = useMemo(
    () =>
      activeAnnouncements.map((item) => ({
        value: String(item.id),
        label: `${item.title} (#${String(item.id)})`,
      })),
    [activeAnnouncements],
  );

  const targetModeOptions: readonly SelectOption[] = [
    { value: 'all', label: t('web.admin.push.target.all') },
    { value: 'user', label: t('web.admin.push.target.user') },
  ];

  const selectedAnnouncementActive = activeAnnouncements.some(
    (item) => String(item.id) === announcementId,
  );
  const canSubmit =
    selectedAnnouncementActive &&
    (targetMode === 'all' || (/^[1-9]\d*$/.test(userId.trim()) && Number(userId) <= 2147483647)) &&
    !submitting &&
    !store.pending.pushWrite;

  const pushTasks = store.pushTasks;
  const rows: readonly AdminPushItem[] = pushTasks?.items ?? [];
  const firstLoad = pushTasks === null && store.errorKey === null;
  const listError =
    pushTasks === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const target = targetMode === 'all' ? 'all' : `user:${userId.trim()}`;
      const outcome: unknown = await store.createPushTask({
        title: `announcement:${announcementId}`,
        target,
      });
      setShowFeedback(true);
      if (outcome !== false) {
        setAnnouncementId('');
        setUserId('');
        setTargetMode('user');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSend = async (id: number): Promise<void> => {
    if (busyRows[id] === true || store.pending.pushWrite) return;
    setBusyRows((prev) => ({ ...prev, [id]: true }));
    try {
      await store.sendPushTask(id);
      setShowFeedback(true);
    } finally {
      setPendingConfirmId(null);
      setBusyRows((prev) => ({ ...prev, [id]: false }));
    }
  };

  const columns: readonly DataTableColumn<AdminPushItem>[] = [
    { key: 'title', header: t('web.admin.push.col.title'), render: (r) =>
      announcements?.find(a => 'announcement:' + String(a.id) === r.title)?.title ?? r.title },
    { key: 'target', header: t('web.admin.push.col.target'), render: (r) => r.target === 'all' ? t('web.admin.push.target.all') : r.target.replace(/^user:/, '#') },
    {
      key: 'status',
      header: t('web.admin.push.col.status'),
      render: (r) => (
        <Badge tone={statusTone(r.status)}>{t(statusKey(r.status))}</Badge>
      ),
    },
    {
      key: 'actions',
      header: t('web.admin.table.action'),
      render: (r) => {
        if (r.status === 'delivered' || r.status === 'sent') return null;
        if (r.status !== 'draft' || !activeAnnouncements.some(a => 'announcement:' + String(a.id) === r.title)
          || !/^(all|user:[1-9]\d*)$/.test(r.target)) return null;
        if (pendingConfirmId === r.id) {
          return (
            <span className="ht-settings__admin-actions">
              <Button
                size="sm"
                tone="danger"
                commit
                disabled={busyRows[r.id] === true || store.pending.pushWrite}
                data-testid={`admin-push-confirm-${String(r.id)}`}
                onClick={() => {
                  void handleSend(r.id);
                }}
              >
                {t('web.admin.push.action.confirm')}
              </Button>
              <Button
                size="sm"
                tone="secondary"
                disabled={busyRows[r.id] === true}
                data-testid={`admin-push-cancel-${String(r.id)}`}
                onClick={() => {
                  setPendingConfirmId(null);
                }}
              >
                {t('web.admin.push.action.cancel')}
              </Button>
              <span className="ht-settings__hint">{t('web.admin.push.confirm.hint')}</span>
            </span>
          );
        }
        return (
          <Button
            size="sm"
            tone="secondary"
            disabled={busyRows[r.id] === true || store.pending.pushWrite}
            data-testid={`admin-push-send-${String(r.id)}`}
            onClick={() => {
              setPendingConfirmId(r.id);
            }}
          >
            {t('web.admin.push.action.send')}
          </Button>
        );
      },
    },
  ];

  return (
    <div data-testid="admin-push">
      <form
        className="ht-settings__admin-detail"
        data-testid="admin-push-form"
        onSubmit={(event) => {
          void handleCreate(event);
        }}
      >
        <h4 className="ht-settings__admin-h5">{t('web.admin.push.create')}</h4>
        <p className="ht-settings__hint" data-testid="admin-push-template-hint">
          {t('web.admin.push.templateHint')}
        </p>
        <div className="hta-gw-fields">
          <Select
            id="admin-push-announcement"
            label={t('web.admin.push.field.announcement')}
            required
            value={announcementId}
            options={announcementOptions}
            placeholder={t('web.admin.push.announcement.placeholder')}
            disabled={activeAnnouncements.length === 0}
            onChange={setAnnouncementId}
            testID="admin-push-announcement"
          />
          <Select
            id="admin-push-target-mode"
            label={t('web.admin.push.field.targetMode')}
            required
            value={targetMode}
            options={targetModeOptions}
            onChange={(value) => {
              setTargetMode(value === 'all' ? 'all' : 'user');
            }}
            testID="admin-push-target-mode"
          />
          {targetMode === 'user' && (
            <FormField
              id="admin-push-user-id"
              label={t('web.admin.push.field.userId')}
              required
            >
              {(fieldProps) => (
                <input
                  {...fieldProps}
                  className="ht-input"
                  type="text"
                  inputMode="numeric"
                  data-testid="admin-push-user-id"
                  value={userId}
                  onChange={(event) => {
                    setUserId(event.target.value);
                  }}
                />
              )}
            </FormField>
          )}
        </div>
        {activeAnnouncements.length === 0 && announcements !== null && (
          <p className="ht-settings__hint" data-testid="admin-push-announcement-none">
            {t('web.admin.push.announcement.none')}
          </p>
        )}
        <div className="ht-settings__admin-actions">
          <Button
            type="submit"
            tone="primary"
            loading={submitting}
            disabled={!canSubmit}
            data-testid="admin-push-submit"
          >
            {t('web.admin.push.send')}
          </Button>
        </div>
      </form>

      {showFeedback && store.feedback !== null && (
        <InlineFeedback tone={store.feedback.tone} testID="admin-push-feedback">
          {t(store.feedback.message as MessageKey)}
        </InlineFeedback>
      )}

      <DataTable<AdminPushItem>
        title={t('web.admin.push.list')}
        rows={rows}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadPushTasks();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

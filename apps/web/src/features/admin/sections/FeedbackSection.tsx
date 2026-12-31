import { useState, type ReactNode } from 'react';

import type { AdminFeedbackItem } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import {
  Badge,
  Button,
  DataTable,
  Tabs,
  type BadgeTone,
  type DataTableColumn,
} from '../../../components/hta/index.js';
import type { AdminStoreState } from '../store.js';

const STATUSES = ['open', 'progress', 'closed'] as const;

const STATUS_TONE: Readonly<Record<string, BadgeTone>> = {
  open: 'warning',
  progress: 'info',
  closed: 'success',
};

function formatPlatformVersion(row: AdminFeedbackItem): string {
  const parts = [row.platform, row.appVersion].filter(
    (part): part is string => typeof part === 'string' && part !== '',
  );
  return parts.length === 0 ? '—' : parts.join(' · ');
}

function formatUpdatedAt(value: AdminFeedbackItem['updatedAt']): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string') return value;
  if (!Number.isFinite(value) || value <= 0) return null;
  return new Date(value).toISOString().slice(0, 16).replace('T', ' ');
}

function renderCell(label: string, value: ReactNode): React.JSX.Element {
  return (
    <div className="hta-feedback__cell">
      <span className="hta-feedback__label">{label}</span>
      <div className="hta-feedback__value">{value}</div>
    </div>
  );
}

/**
 * 帮助与反馈（运营处置）。
 * 数据来自 `GET /api/admin/feedback`，通过 `PATCH /api/admin/feedback/:id` 更新状态与回复备注。
 */
export function FeedbackSection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [filter, setFilter] = useState<string>('all');
  const [replyNotes, setReplyNotes] = useState<Record<number, string>>({});
  const [busyRows, setBusyRows] = useState<Record<number, boolean>>({});

  const feedbackList = store.feedbackList;
  const rows: readonly AdminFeedbackItem[] = feedbackList?.items ?? [];
  const visible = filter === 'all' ? rows : rows.filter((r) => r.status === filter);
  const firstLoad = feedbackList === null && store.errorKey === null;
  const listError =
    feedbackList === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const handleTriage = async (
    row: AdminFeedbackItem,
    status: 'open' | 'progress' | 'closed',
  ): Promise<void> => {
    if (busyRows[row.id] === true) return;
    setBusyRows((prev) => ({ ...prev, [row.id]: true }));
    try {
      const draft = (replyNotes[row.id] ?? '').trim();
      const outcome: unknown = await store.updateFeedback(
        row.id,
        status,
        draft === '' ? undefined : draft,
      );
      if (outcome !== false && draft !== '') {
        setReplyNotes((prev) => {
          const next = { ...prev };
          delete next[row.id];
          return next;
        });
      }
    } finally {
      setBusyRows((prev) => ({ ...prev, [row.id]: false }));
    }
  };

  const kindLabels: Record<string, string> = {
    bug: t('web.help.feedback.kind.bug'), feature: t('web.help.feedback.kind.feature'),
    billing: t('web.help.feedback.kind.billing'), other: t('web.help.feedback.kind.other'),
  };
  const colTitle = t('web.admin.feedback.col.title');
  const colDetail = t('web.admin.feedback.col.detail');
  const colUser = t('web.admin.feedback.col.user');
  const colKind = t('web.admin.feedback.col.kind');
  const colVersion = t('web.admin.feedback.col.version');
  const colStatus = t('web.admin.feedback.col.status');
  const colReply = t('web.admin.feedback.col.reply');
  const colAt = t('web.admin.feedback.col.at');
  const colActions = t('web.admin.table.action');

  const columns: readonly DataTableColumn<AdminFeedbackItem>[] = [
    {
      key: 'title',
      header: colTitle,
      render: (r) => renderCell(colTitle, r.title),
    },
    {
      key: 'detail',
      header: colDetail,
      render: (r) =>
        renderCell(
          colDetail,
          r.detail !== undefined && r.detail !== null && r.detail !== '' ? r.detail : '—',
        ),
    },
    { key: 'user', header: colUser, render: (r) => renderCell(colUser, r.user) },
    { key: 'kind', header: colKind, render: (r) => renderCell(colKind, kindLabels[r.kind] ?? r.kind) },
    {
      key: 'version',
      header: colVersion,
      render: (r) => renderCell(colVersion, formatPlatformVersion(r)),
    },
    {
      key: 'status',
      header: colStatus,
      render: (r) =>
        renderCell(
          colStatus,
          <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>
            {t(`web.admin.feedback.status.${r.status}` as MessageKey)}
          </Badge>,
        ),
    },
    {
      key: 'replyNote',
      header: colReply,
      render: (r) =>
        renderCell(
          colReply,
          r.replyNote !== undefined && r.replyNote !== null && r.replyNote !== '' ? r.replyNote : '—',
        ),
    },
    {
      key: 'at',
      header: colAt,
      render: (r) => {
        const updated = formatUpdatedAt(r.updatedAt);
        if (updated === null || updated === r.at) return renderCell(colAt, r.at);
        return renderCell(
          colAt,
          <span className="hta-feedback__times">
            <span>{r.at}</span>
            <span className="hta-feedback__updated">{updated}</span>
          </span>,
        );
      },
    },
    {
      key: 'actions',
      header: colActions,
      render: (r) => {
        const busy = busyRows[r.id] === true;
        return (
          <div className="hta-feedback__cell hta-feedback__cell--actions">
            <span className="hta-feedback__label">{colActions}</span>
            <div className="ht-settings__admin-actions">
              <input
                className="ht-input"
                type="text"
                data-testid={`admin-feedback-reply-${String(r.id)}`}
                value={replyNotes[r.id] ?? ''}
                placeholder={t('web.admin.feedback.replyPlaceholder')}
                aria-label={`${t('web.admin.feedback.replyPlaceholder')} ${r.title}`}
                onChange={(event) => {
                  const value = event.target.value;
                  setReplyNotes((prev) => ({ ...prev, [r.id]: value }));
                }}
              />
              {r.status !== 'progress' && (
                <Button
                  size="sm"
                  tone="secondary"
                  disabled={busy}
                  data-testid={`admin-feedback-progress-${String(r.id)}`}
                  onClick={() => {
                    void handleTriage(r, 'progress');
                  }}
                >
                  {t('web.admin.feedback.action.progress')}
                </Button>
              )}
              {r.status !== 'closed' && (
                <Button
                  size="sm"
                  tone="secondary"
                  disabled={busy}
                  data-testid={`admin-feedback-close-${String(r.id)}`}
                  onClick={() => {
                    void handleTriage(r, 'closed');
                  }}
                >
                  {t('web.admin.feedback.action.close')}
                </Button>
              )}
              {r.status !== 'open' && (
                <Button
                  size="sm"
                  tone="ghost"
                  disabled={busy}
                  data-testid={`admin-feedback-reopen-${String(r.id)}`}
                  onClick={() => {
                    void handleTriage(r, 'open');
                  }}
                >
                  {t('web.admin.feedback.action.reopen')}
                </Button>
              )}
            </div>
          </div>
        );
      },
    },
  ];

  const statusTabs = [
    { key: 'all', label: t('web.admin.feedback.filter.all') },
    ...STATUSES.map((s) => ({ key: s, label: t(`web.admin.feedback.status.${s}` as MessageKey) })),
  ];

  return (
    <div data-testid="admin-feedback">
      <Tabs tabs={statusTabs} value={filter} onChange={setFilter} label={t('web.admin.feedback.filter.label')} />
      <DataTable<AdminFeedbackItem>
        title={t('web.admin.feedback.list')}
        rows={visible}
        columns={columns}
        rowKey={(row) => String(row.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadFeedbackList();
        }}
        emptyTitle={t('web.admin.list.none')}
      />
    </div>
  );
}

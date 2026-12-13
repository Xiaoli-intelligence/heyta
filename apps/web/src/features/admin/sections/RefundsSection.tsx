import { useEffect, useState } from 'react';

import type { AdminRefundRow } from '@heyta/app-host';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import { Search } from 'lucide-react';

import {
  Badge,
  Button,
  Checkbox,
  DataTable,
  InlineFeedback,
  type DataTableColumn,
} from '../../../components/hta/index.js';

import { refundStatusInfo } from '../formatters.js';
import {
  providerLabelKey,
  type AdminStoreState,
  type RefundRequestInput,
} from '../store.js';

import { DangerConfirmDialog } from '../../../lib/dialog/DangerConfirmDialog.js';
import { FormField } from '../../../lib/form/FormField.js';

import { formatMoney } from './shared.js';

const EMPTY_REFUND_FORM: RefundRequestInput = {
  orderIdText: '',
  noteText: '',
  operatorApproved: false,
};

export function RefundsSection(props: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const store = props.store;
  const refunds = store.refunds;
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState<RefundRequestInput>(EMPTY_REFUND_FORM);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [pendingApproveId, setPendingApproveId] = useState<number | null>(null);

  const feedback = store.feedback;
  const echo = store.refundEcho;
  const code = store.refundCode;

  useEffect(() => {
    store.clearFeedback();
  }, [store.clearFeedback]);

  useEffect(() => {
    const prefill = store.refundPrefillOrderId.trim();
    if (prefill === '') return;
    setForm((prev) => ({ ...prev, orderIdText: prefill }));
    store.setRefundPrefillOrderId('');
  }, [store.refundPrefillOrderId, store.setRefundPrefillOrderId]);

  const firstLoad = refunds === null && store.errorKey === null;
  const listError =
    refunds === null && store.errorKey !== null
      ? { title: t(store.errorKey as MessageKey), retryLabel: t('web.admin.retry') }
      : null;

  const columns: readonly DataTableColumn<AdminRefundRow>[] = [
    {
      key: 'refundNo',
      header: t('web.admin.refund.number'),
      render: (refund) => `#${String(refund.id)} · ${refund.outRefundNo}`,
    },
    {
      key: 'order',
      header: t('web.admin.refund.form.orderId'),
      render: (refund) => t('web.admin.refund.order').replace('{order}', String(refund.orderId)),
    },
    {
      key: 'user',
      header: t('web.admin.grant.user'),
      render: (refund) => t('web.admin.refund.user').replace('{user}', String(refund.userId)),
    },
    {
      key: 'amount',
      header: t('web.admin.table.amount'),
      render: (refund) => formatMoney(refund.amountMinor, refund.currency),
    },
    {
      key: 'period',
      header: t('web.admin.refund.days'),
      render: (refund) => t('web.admin.refund.period').replace('{days}', String(refund.periodDays)),
    },
    {
      key: 'provider',
      header: t('web.admin.table.provider'),
      render: (refund) => {
        const key = providerLabelKey(refund.provider);
        return key === null ? refund.provider : t(key);
      },
    },
    {
      key: 'status',
      header: t('web.admin.table.status'),
      render: (refund) => {
        const info = refundStatusInfo(refund.status);
        return (
          <Badge tone={info.tone}>
            {info.labelKey === null ? info.fallback : t(info.labelKey)}
          </Badge>
        );
      },
    },
    {
      key: 'actions',
      header: '',
      render: (refund) => {
        // 🔴 只有 `requested` 给按钮：状态机只认这一档，其余档点下去必然 409。
        // 这不是安全措施（服务端才是裁决者），是**不制造一次注定失败的点击**。
        if (refund.status !== 'requested') return null;
        return (
          <div className="ht-settings__admin-actions">
            <input
              className="ht-input"
              data-testid={`admin-refund-note-${String(refund.id)}`}
              value={notes[refund.id] ?? ''}
              placeholder={t('web.admin.refund.note')}
              aria-label={t('web.admin.refund.note')}
              onChange={(event) => {
                setNotes((previous) => ({ ...previous, [refund.id]: event.target.value }));
              }}
            />
            <Button
              tone="secondary"
              disabled={store.pending.refundApprove}
              data-testid={`admin-refund-approve-${String(refund.id)}`}
              onClick={() => {
                setPendingApproveId(refund.id);
              }}
            >
              {t('web.admin.refund.approve')}
            </Button>
            <Button
              tone="ghost"
              disabled={store.pending.refundReject}
              data-testid={`admin-refund-reject-${String(refund.id)}`}
              onClick={() => {
                setPendingApproveId(null);
                void store.rejectRefund(refund.id, notes[refund.id] ?? '');
              }}
            >
              {t('web.admin.refund.reject')}
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <>

      {/* 唯一回执（审计 R1）：三枚写动作的成功/失败都折进 `store.feedback`，
          这里只按 `tone` 渲染 —— 计时归宿主，回执字段只有一个来源。占位符由动作回显填。 */}
      {feedback !== null && (
        <InlineFeedback tone={feedback.tone} testID="admin-refund-notice">
          {t(feedback.message as MessageKey)
            .replace('{id}', String(echo?.id ?? '—'))
            .replace('{order}', String(echo?.orderId ?? '—'))
            .replace('{status}', echo?.detail ?? '—')
            .replace('{code}', code ?? '—')}
        </InlineFeedback>
      )}

      {/* ── 列表 ─────────────────────────────────────────────────── */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setPendingApproveId(null);
          store.clearRefundNotice();
          store.clearFeedback();
          void store.loadRefunds({ userId: filter });
        }}
      >
        <div className="hta-searchbar">
          <Search size={ICON_SIZE.xs} aria-hidden="true" className="hta-searchbar__icon" />
          <input
            id="admin-refund-filter"
            className="hta-searchbar__input"
            type="search"
            inputMode="numeric"
            data-testid="admin-refund-filter"
            value={filter}
            placeholder={t('web.admin.refund.filter')}
            aria-label={t('web.admin.refund.filter')}
            onChange={(event) => {
              setFilter(event.target.value);
            }}
          />
          <Button type="submit" tone="primary" size="sm">{t('web.admin.query')}</Button>
          <Button
            type="button"
            tone="secondary"
            size="sm"
            onClick={() => {
              setFilter('');
              void store.loadRefunds({ userId: '' });
            }}
          >
            {t('web.admin.reset')}
          </Button>
        </div>
      </form>

      <DataTable<AdminRefundRow>
        title={t('web.admin.refund.list')}
        columns={columns}
        rows={refunds ?? []}
        rowKey={(refund) => String(refund.id)}
        loading={firstLoad}
        error={listError}
        onRetry={() => {
          void store.loadRefunds({ userId: filter });
        }}
        emptyTitle={t('web.admin.refund.list.none')}
        caption={t('web.admin.refund.list')}
        testID="admin-refunds"
      />

      {/* ── 开一张新申请 ─────────────────────────────────────────── */}
      <h3 className="ht-settings__admin-h4">{t('web.admin.refund.form.title')}</h3>
      <form
        className="ht-settings__admin-detail"
        onSubmit={(event) => {
          event.preventDefault();
          setPendingApproveId(null);
          void store.requestRefund(form).then((accepted) => {
            // 只有服务端**收了**才清输入（与调休表单同一处理）：被 409 拒了还清空，
            // 运营就不知道自己刚才填的是哪一单了。
            if (accepted) setForm(EMPTY_REFUND_FORM);
          });
        }}
      >
        <FormField id="admin-refund-order-input" label={t('web.admin.refund.form.orderId')}>
          {(fieldProps) => (
            <input
              {...fieldProps}
              className="ht-input"
              type="number"
              inputMode="numeric"
              data-testid="admin-refund-order-input"
              value={form.orderIdText}
              onChange={(event) => {
                setForm((previous) => ({ ...previous, orderIdText: event.target.value }));
              }}
            />
          )}
        </FormField>
        <FormField id="admin-refund-request-note" label={t('web.admin.refund.form.note')}>
          {(fieldProps) => (
            <textarea
              {...fieldProps}
              className="ht-input"
              rows={2}
              data-testid="admin-refund-request-note"
              value={form.noteText}
              onChange={(event) => {
                setForm((previous) => ({ ...previous, noteText: event.target.value }));
              }}
            />
          )}
        </FormField>
        {/* 「例外」是**选项**不是字段：走 `Checkbox`（复选），不走 `FormField`（判据见 `check:form-anatomy`）。 */}
        <Checkbox
          label={t('web.admin.refund.form.exception')}
          checked={form.operatorApproved}
          onChange={(checked) => {
            setForm((previous) => ({ ...previous, operatorApproved: checked }));
          }}
          testID="admin-refund-exception"
        />
        <div className="ht-settings__admin-actions">
          <Button
            type="submit"
            tone="primary"
            disabled={store.pending.refundRequest}
            data-testid="admin-refund-request"
          >
            {t('web.admin.refund.form.submit')}
          </Button>
        </div>
      </form>

      {/* 批准的危险确认：动钱、不可撤销，主按钮走 danger + commit（`check:danger-confirm` 口径）。 */}
      {pendingApproveId !== null && (
        <DangerConfirmDialog
          testId="admin-refund-approve-confirm"
          labelledBy="admin-refund-approve-title"
          confirmLabel={t('web.admin.refund.approve.yes')}
          cancelLabel={t('web.admin.close')}
          onCancel={() => {
            setPendingApproveId(null);
          }}
          onConfirm={() => {
            const id = pendingApproveId;
            // 先关确认框再写：写失败不该把确认框永远卡在屏幕上（失败由 `store.feedback` 说）。
            setPendingApproveId(null);
            if (id !== null) void store.approveRefund(id, notes[id] ?? '');
          }}
        >
          <h2 id="admin-refund-approve-title" className="hta-sheet__title">
            {t('web.admin.refund.approve')} · #{pendingApproveId}
          </h2>
          <p>{t('web.admin.refund.approve.confirm')}</p>
        </DangerConfirmDialog>
      )}
    </>
  );
}

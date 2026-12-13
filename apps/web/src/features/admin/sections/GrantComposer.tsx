/**
 * 「赠送订阅」的共享构成器 + 统一「用户选择器」。
 * =================================================
 *
 * 依据：ADR-0076（三种订阅发放）与产品口径「用户体系统一」。
 *
 * ## 这里只收集字符串
 *
 * 能不能发这一档、天数界、动作前置，全部住在服务端
 * `subscription-grant-store.ts` 的三道闸门。本层不判合法性，只把输入折成
 * `GrantFormInput` 交给 store，再等一次读回。
 *
 * ## 用户选择器是「一个输入框」
 *
 * 未选定时只有一个搜索框：输入邮箱或纯数字账号编号，300ms 后向 store 要联想
 * （与「用户」那一格同一张 `/users/suggest` 投影）；选定后整块换成摘要卡。
 * 不再同时摆一个搜索框和一个手抄编号框 —— 那会让「同一个人」有两个输入口。
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { ICON_SIZE } from '@heyta/design-system';
import { Search } from 'lucide-react';

import type { AdminGrantSku, AdminUserSuggestion } from '@heyta/app-host';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';
import { EmptyState, HeytaUiProvider } from '@heyta/ui';

import {
  Badge,
  Button,
  InlineFeedback,
  Select,
  SideSheet,
  type BadgeTone,
  type SelectOption,
} from '../../../components/hta/index.js';
import { FormField } from '../../../lib/form/FormField.js';

import { formatExpectedExpiry, skuLabel, subscriptionStatusInfo } from '../formatters.js';
import {
  EMPTY_GRANT_FORM,
  capabilityLabelKey,
  grantCodeKey,
  type AdminStoreState,
  type GrantFormInput,
} from '../store.js';

import { formatTime } from './shared.js';

/** 用户联想防抖：敲字停下 300ms 才发请求。 */
const SUGGEST_DEBOUNCE_MS = 300;

/** 「赠送」页与抽屉共用的常用天数。 */
export const DAY_PRESETS = [7, 30, 90, 180, 365] as const;

/**
 * 档位投影 → 下拉选项。`value` 仍是 `priceId`，`label` 以 `skuLabel` 的中文档名开头，
 * 能力名跟在后面；认不出的能力码原样念。不可交付的那一档**留在列表里**、只多一个后缀。
 */
export function buildSkuOptions(
  skus: readonly AdminGrantSku[] | undefined,
  t: (key: MessageKey, vars?: Record<string, string>) => string,
  unsellableSuffix: string,
): SelectOption[] {
  return (skus ?? []).map((sku) => {
    const name = skuLabel(sku.priceId, t);
    const readable = sku.grants
      .map((grant) => {
        const key = capabilityLabelKey(grant);
        return key === null ? grant : t(key);
      })
      .join(' · ');
    const label = readable === '' || name === readable ? name : `${name} · ${readable}`;
    return {
      value: sku.priceId,
      label: sku.sellable ? label : `${label} · ${unsellableSuffix}`,
    };
  });
}

/** 常用天数的一排快捷按钮；选中的那枚用 `aria-pressed` 说出状态。 */
export function DayPresets({
  value,
  onPick,
  disabled = false,
}: {
  value: string;
  onPick: (days: string) => void;
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <div className="hta-day-presets">
      {DAY_PRESETS.map((days) => {
        const selected = value === String(days);
        return (
          <Button
            key={days}
            type="button"
            size="sm"
            tone={selected ? 'secondary' : 'ghost'}
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => {
              onPick(String(days));
            }}
          >
            {days}
          </Button>
        );
      })}
    </div>
  );
}

/**
 * 按邮箱/编号搜统一用户列表并选一个。
 *
 * `value` 是已选的 `userId`（字符串，空串=未选）；`onChange` 收到的是同一个字符串。
 * 未选定时是单个输入框；选定后换成摘要卡，不再保留第二个编号入口。
 */
export function UserPicker({
  store,
  id = 'admin-grant-user',
  value,
  onChange,
  layout = 'inline',
  initialQuery = '',
}: {
  store: AdminStoreState;
  id?: string;
  value: string;
  onChange: (value: string) => void;
  layout?: 'inline' | 'stacked';
  /** 打开抽屉时预填的搜索词（邮箱或编号）。 */
  initialQuery?: string;
}): React.JSX.Element {
  const { t } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<AdminUserSuggestion[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<AdminUserSuggestion | null>(null);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  // 300ms 防抖；组件卸载或下一次输入时作废在途结果，免得旧结果盖住新词。
  useEffect(() => {
    const q = query.trim();
    if (q === '') {
      setResults(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const handle = setTimeout(() => {
      void (async () => {
        const items = await store.suggestUsers(q, 8);
        if (!cancelled) {
          setResults(items);
          setSearching(false);
        }
      })();
    }, SUGGEST_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [query, store]);

  // `value` 可能来自别处（跨格子搬运、续赠预选）：按编号反查一次，补出邮箱与订阅摘要。
  useEffect(() => {
    if (value === '') {
      setSelected(null);
      return;
    }
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric <= 0) {
      setSelected(null);
      return;
    }
    if (selected?.id === numeric) return;
    let cancelled = false;
    void (async () => {
      const items = await store.suggestUsers(String(numeric), 8);
      const hit = items.find((item) => item.id === numeric);
      if (!cancelled && hit !== undefined) setSelected(hit);
    })();
    return () => {
      cancelled = true;
    };
  }, [value, selected?.id, store]);

  const numeric = /^\d+$/.test(query.trim()) ? Number(query.trim()) : null;

  const pick = (user: AdminUserSuggestion): void => {
    setSelected(user);
    onChange(String(user.id));
    setQuery('');
    setResults(null);
    setSearching(false);
  };

  const pickNumeric = (idValue: number): void => {
    onChange(String(idValue));
    setQuery('');
    setResults(null);
    setSearching(false);
  };

  if (value !== '') {
    const idValue = Number(value);
    const email = selected?.email ?? `#${value}`;
    const initial = email.trim().charAt(0).toUpperCase();
    const active = selected?.activeSubscription ?? null;
    const status = subscriptionStatusInfo(active?.status ?? null);
    const statusText = status.labelKey === null ? status.fallback : t(status.labelKey);

    return (
      <div className="hta-picker-selected" data-testid={`${id}-selected`}>
        <span className="hta-picker-selected__avatar" aria-hidden="true">
          {initial}
        </span>
        <div className="hta-picker-selected__body">
          <span className="hta-picker-selected__email">{email}</span>
          <span className="hta-picker-selected__id">#{String(idValue)}</span>
          <span className="hta-picker-selected__meta">
            <Badge tone={status.tone}>{statusText}</Badge>
            <span>
              {t('web.admin.table.expires')}: {formatTime(active?.currentPeriodEnd ?? null)}
            </span>
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          tone="ghost"
          onClick={() => {
            onChange('');
            setSelected(null);
            setQuery('');
            setResults(null);
          }}
        >
          {t('web.admin.grant.changeUser')}
        </Button>
      </div>
    );
  }

  const optionRows = results ?? [];
  const showEmpty = results !== null && results.length === 0 && !searching;

  return (
    <div className="hta-picker" data-layout={layout}>
      <div className="hta-searchbar">
        <Search size={ICON_SIZE.xs} aria-hidden="true" className="hta-searchbar__icon" />
        <input
          id={id}
          className="hta-searchbar__input"
          type="search"
          inputMode="text"
          autoComplete="off"
          placeholder={t('web.admin.grant.userPlaceholder')}
          aria-label={t('web.admin.grant.userPlaceholder')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setResults(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || numeric === null) return;
            event.preventDefault();
            pickNumeric(numeric);
          }}
        />
      </div>

      {(searching || showEmpty || optionRows.length > 0 || numeric !== null) && (
        <div className="hta-picker-list" role="listbox" aria-label={t('web.admin.grant.selectedUser')}>
          {numeric !== null && optionRows.every((item) => item.id !== numeric) && (
            <button
              type="button"
              role="option"
              aria-selected={false}
              className="hta-picker-list__item"
              onClick={() => {
                pickNumeric(numeric);
              }}
            >
              <span className="hta-picker-list__email">#{numeric}</span>
              <span className="hta-picker-list__id">{t('web.admin.grant.user')}</span>
            </button>
          )}
          {optionRows.map((user) => {
            const active = user.activeSubscription ?? null;
            const status = subscriptionStatusInfo(active?.status ?? null);
            return (
              <button
                key={user.id}
                type="button"
                role="option"
                aria-selected={false}
                className="hta-picker-list__item"
                onClick={() => {
                  pick(user);
                }}
              >
                <span className="hta-picker-list__email">{user.email}</span>
                <span className="hta-picker-list__id">#{user.id}</span>
                <Badge tone={status.tone}>
                  {status.labelKey === null ? status.fallback : t(status.labelKey)}
                </Badge>
              </button>
            );
          })}
          {searching && (
            <HeytaUiProvider>
              <EmptyState size="line" title={t('web.admin.grant.searchingUsers')} />
            </HeytaUiProvider>
          )}
          {showEmpty && (
            <HeytaUiProvider>
              <EmptyState size="line" title={t('web.admin.grant.noUserMatch')} />
            </HeytaUiProvider>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 「赠送订阅」构成器：档位 + 天数 + 理由 + 三个动作。**用户已确定**（`userId`）。
 *
 * 它是用户详情抽屉与订阅详情里「直接赠送」的那一版；「发放」页那张表仍自己排，
 * 只在目标账号那一格换成 `UserPicker`（见 `GrantsSection`）。
 */
export function GrantComposer({
  store,
  userId,
  onDone,
  showFeedback = true,
  withUpgradeRevoke = true,
}: {
  store: AdminStoreState;
  /** 0 / NaN = 还没选人，赠送按钮禁用。 */
  userId: number;
  onDone?: () => void;
  /** 抽屉里若已有别处渲染 `store.feedback`，置 false 避免同一句念两遍。 */
  showFeedback?: boolean;
  withUpgradeRevoke?: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const [form, setForm] = useState<GrantFormInput>(EMPTY_GRANT_FORM);
  const [pendingRevoke, setPendingRevoke] = useState(false);
  const board = store.grantBoard;
  const requestedBoard = useRef(false);

  // 抽屉里没有别的入口去读档位；只在还没读过时读一次（失败也不重试，避免自转环）。
  useEffect(() => {
    if (requestedBoard.current || board !== null) return;
    requestedBoard.current = true;
    void store.loadGrantBoard();
  }, [board, store]);

  const skuOptions = useMemo(
    () => buildSkuOptions(board?.skus, t, t('web.admin.grant.skuUnsellable')),
    [board, t],
  );
  const feedback = store.feedback;
  const codeKey = store.grantCode === null ? null : grantCodeKey(store.grantCode);
  const days = Number(form.daysText);
  const daysValid = Number.isInteger(days) && days > 0;
  const reasonFilled = form.reasonText.trim() !== '';
  const hasUser = Number.isFinite(userId) && userId > 0;
  const canGrant = hasUser && form.sku !== '' && daysValid && reasonFilled;
  const canUpgrade = hasUser && form.sku !== '' && reasonFilled;
  const canRevoke = hasUser && reasonFilled;
  const busy = store.pending.grant || store.pending.upgrade || store.pending.revoke;

  const submit = (action: 'grant' | 'upgrade' | 'revoke'): void => {
    void (async () => {
      const run =
        action === 'grant'
          ? store.grantSubscription(form, userId)
          : action === 'upgrade'
            ? store.upgradeGrant(form, userId)
            : store.revokeGrant(form, userId);
      const ok = await run;
      if (ok) {
        setForm(EMPTY_GRANT_FORM);
        setPendingRevoke(false);
        onDone?.();
      }
    })();
  };

  return (
    <div className="hta-sheet-form">
      <Select
        id="admin-grant-sku"
        label={t('web.admin.grant.sku')}
        value={form.sku}
        onChange={(value) => {
          setForm({ ...form, sku: value });
        }}
        options={skuOptions}
        placeholder={t('web.admin.grant.skuPick')}
      />

      <DayPresets
        value={form.daysText}
        disabled={busy}
        onPick={(value) => {
          setForm({ ...form, daysText: value });
        }}
      />

      <FormField id="admin-grant-days" label={t('web.admin.grant.days')}>
        {(field) => (
          <input
            {...field}
            className="ht-input"
            type="text"
            inputMode="numeric"
            value={form.daysText}
            onChange={(event) => {
              setForm({ ...form, daysText: event.target.value });
            }}
          />
        )}
      </FormField>

      <div className="hta-sheet-form__preview">
        <span>{t('web.admin.grant.expectedExpiry')}</span>
        <strong>{daysValid ? formatExpectedExpiry(days) : '—'}</strong>
      </div>

      <FormField id="admin-grant-reason" label={t('web.admin.grant.reason')}>
        {(field) => (
          <input
            {...field}
            className="ht-input"
            type="text"
            placeholder={t('web.admin.grant.reasonPlaceholder')}
            value={form.reasonText}
            onChange={(event) => {
              setForm({ ...form, reasonText: event.target.value });
            }}
          />
        )}
      </FormField>

      <div className="ht-settings__admin-actions">
        <Button
          type="button"
          tone="primary"
          disabled={!canGrant || store.pending.grant}
          loading={store.pending.grant}
          onClick={() => {
            submit('grant');
          }}
        >
          {t('web.admin.grant.publish')}
        </Button>
        {withUpgradeRevoke && (
          <>
            <Button
              type="button"
              tone="secondary"
              disabled={!canUpgrade || store.pending.upgrade}
              loading={store.pending.upgrade}
              onClick={() => {
                submit('upgrade');
              }}
            >
              {t('web.admin.grant.upgrade')}
            </Button>
            {pendingRevoke ? (
              <>
                <Button
                  type="button"
                  tone="danger"
                  commit
                  disabled={!canRevoke || store.pending.revoke}
                  loading={store.pending.revoke}
                  onClick={() => {
                    submit('revoke');
                  }}
                >
                  {t('web.admin.grant.revokeConfirm')}
                </Button>
                <Button
                  type="button"
                  tone="secondary"
                  onClick={() => {
                    setPendingRevoke(false);
                  }}
                >
                  {t('web.admin.close')}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                tone="ghost"
                disabled={!canRevoke || store.pending.revoke}
                onClick={() => {
                  setPendingRevoke(true);
                }}
              >
                {t('web.admin.grant.revoke')}
              </Button>
            )}
          </>
        )}
      </div>

      {showFeedback && feedback !== null && (
        <InlineFeedback tone={feedback.tone} testID="admin-grant-composer-notice">
          {t(feedback.message as MessageKey) + (codeKey !== null ? ` ${t(codeKey)}` : '')}
        </InlineFeedback>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: string | null }): React.JSX.Element {
  const { t } = useI18n();
  const info = subscriptionStatusInfo(status);
  const tone: BadgeTone = info.tone;
  return <Badge tone={tone}>{info.labelKey === null ? info.fallback : t(info.labelKey)}</Badge>;
}

/**
 * 订阅页 / 到期预警共用的「赠送订阅」抽屉。
 *
 * 🔴 **单层**：内容只有一个 `.hta-sheet-form`，不再在抽屉里套一张白卡。
 * 🔴 **不用 key 清空**：换用户只换 `UserPicker` 自己，档位/天数/理由留着；
 *    只有真正关闭再打开才回到默认 30 天。
 */
export function GiftSubscriptionSheet({
  store,
  open,
  onClose,
  onDone,
  initialUserId = null,
  initialQuery = '',
}: {
  store: AdminStoreState;
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
  initialUserId?: number | null;
  initialQuery?: string;
}): React.JSX.Element | null {
  const { t } = useI18n();
  const [userId, setUserId] = useState('');
  const [form, setForm] = useState<GrantFormInput>({ ...EMPTY_GRANT_FORM, daysText: '30' });
  const [pickerEpoch, setPickerEpoch] = useState(0);
  const wasOpen = useRef(false);
  const requestedBoard = useRef(false);

  useEffect(() => {
    if (open && !wasOpen.current) {
      setUserId(initialUserId === null ? '' : String(initialUserId));
      setForm({ ...EMPTY_GRANT_FORM, daysText: '30' });
      setPickerEpoch((value) => value + 1);
    }
    wasOpen.current = open;
  }, [open, initialUserId, initialQuery]);

  const board = store.grantBoard;
  useEffect(() => {
    if (!open || requestedBoard.current || board !== null) return;
    requestedBoard.current = true;
    void store.loadGrantBoard();
  }, [open, board, store]);

  const skuOptions = useMemo(
    () => buildSkuOptions(board?.skus, t, t('web.admin.grant.skuUnsellable')),
    [board, t],
  );
  const feedback = store.feedback;
  const codeKey = store.grantCode === null ? null : grantCodeKey(store.grantCode);
  const days = Number(form.daysText);
  const daysValid = Number.isInteger(days) && days > 0;
  const reasonFilled = form.reasonText.trim() !== '';
  const canSubmit = Number(userId) > 0 && form.sku !== '' && daysValid && reasonFilled;
  const busy = store.pending.grant;

  if (!open) return null;

  const submit = (): void => {
    void (async () => {
      const ok = await store.grantSubscription(form, Number(userId));
      if (ok) {
        setForm({ ...EMPTY_GRANT_FORM, daysText: '30' });
        setUserId('');
        onDone?.();
        onClose();
      }
    })();
  };

  return (
    <SideSheet
      testId="admin-subscription-gift"
      labelledBy="admin-subscription-gift-title"
      title={t('web.admin.grant.giftTitle')}
      busy={busy}
      onCancel={() => {
        if (busy) return;
        onClose();
      }}
      footer={
        <div className="hta-toolbar">
          <div className="hta-toolbar__group">
            <Button
              type="button"
              tone="secondary"
              disabled={busy}
              onClick={() => {
                if (busy) return;
                onClose();
              }}
            >
              {t('web.admin.close')}
            </Button>
          </div>
          <div className="hta-toolbar__group">
            <Button
              type="button"
              tone="primary"
              disabled={!canSubmit || busy}
              loading={busy}
              onClick={submit}
            >
              {t('web.admin.grant.publish')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="hta-sheet-form">
        <UserPicker
          key={pickerEpoch}
          store={store}
          id="admin-subscription-gift-user"
          value={userId}
          onChange={setUserId}
          layout="stacked"
          initialQuery={initialQuery}
        />

        <Select
          id="admin-subscription-gift-sku"
          label={t('web.admin.grant.sku')}
          value={form.sku}
          onChange={(value) => {
            setForm({ ...form, sku: value });
          }}
          options={skuOptions}
          placeholder={t('web.admin.grant.skuPick')}
          disabled={busy}
        />

        <DayPresets
          value={form.daysText}
          disabled={busy}
          onPick={(value) => {
            setForm({ ...form, daysText: value });
          }}
        />

        <FormField id="admin-subscription-gift-days" label={t('web.admin.grant.days')}>
          {(field) => (
            <input
              {...field}
              className="ht-input"
              type="text"
              inputMode="numeric"
              value={form.daysText}
              onChange={(event) => {
                setForm({ ...form, daysText: event.target.value });
              }}
            />
          )}
        </FormField>

        <div className="hta-sheet-form__preview">
          <span>{t('web.admin.grant.expectedExpiry')}</span>
          <strong>{daysValid ? formatExpectedExpiry(days) : '—'}</strong>
        </div>

        <FormField id="admin-subscription-gift-reason" label={t('web.admin.grant.reason')}>
          {(field) => (
            <input
              {...field}
              className="ht-input"
              type="text"
              placeholder={t('web.admin.grant.reasonPlaceholder')}
              value={form.reasonText}
              onChange={(event) => {
                setForm({ ...form, reasonText: event.target.value });
              }}
            />
          )}
        </FormField>

        {feedback !== null && (
          <InlineFeedback tone={feedback.tone} testID="admin-subscription-gift-notice">
            {t(feedback.message as MessageKey) + (codeKey !== null ? ` ${t(codeKey)}` : '')}
          </InlineFeedback>
        )}
      </div>
    </SideSheet>
  );
}

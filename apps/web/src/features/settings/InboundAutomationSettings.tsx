import './inbound-automation.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createInboundRulesRemote,
  INBOUND_EVENT_LIST_LIMIT,
  type InboundAutomationField,
  type InboundAutomationRule,
  type InboundAutomationEventSummary,
  type InboundSenderCredential,
  type InboundDraftReview,
  type InboundDraftTask,
  type InboundAutomationCycleState,
} from '@heyta/app-host';
import type { AiRoutingConfig, EgressConsent, SecretStore } from '@heyta/ai';
import { useI18n, type MessageKey } from '@heyta/i18n';
import { EmptyState, HeytaUiProvider } from '@heyta/ui';

import { Button } from '../../components/hta/index.js';
import { FormField } from '../../lib/form/FormField.js';
import { SettingsAccountGate } from './SettingsAccountGate.js';
import { SettingsInfoTip } from './SettingsInfoTip.js';
import { hasSyncSession } from '../sync/session-visible.js';
import { useSyncStore } from '../sync/store.js';

/**
 * 「规则时区」的候选项。
 *
 * 🔴 为什么不用一份手写清单：IANA 时区表由 tzdata 维护，手抄一份就是"会在某天悄悄过期"
 * 的第二事实源。`Intl.supportedValuesOf('timeZone')` 是引擎自带的同源数据（无依赖、无版本）。
 * ⚠️ 两个边界必须处理，否则会把用户已经存下的规则改坏：
 *   ① 引擎不支持这个枚举（旧引擎）⇒ 返回空数组，此时选择器里只有"跟随本机"；
 *   ② **已存的值不在枚举里**（旧规则可能存了别名或手写过的值）⇒ 必须把它补回去，
 *      否则 `<select>` 找不到匹配项会显示空白，而保存时那张表单会把这个值**悄悄改掉**。
 */
/**
 * 时区的**人话标签**：`中国标准时间（Asia/Shanghai）`。
 *
 * 🔴 为什么不能只显示 IANA id：产品负责人 2026-10-25 指着这一格说
 * 「规则时区怎么全都是英文」—— `Asia/Shanghai` 对引擎是标识，对用户不是名字。
 * `Intl.DateTimeFormat` 按当前语言给出长名（中文环境是"中国标准时间"），
 * 拿不到时退回 IANA id（**不编造**）。
 */
export function formatTimezoneLabel(zone: string, locale: string): string {
  try {
    const name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'long' })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value;
    return name !== undefined && name !== '' && name !== zone ? `${name}（${zone}）` : zone;
  } catch {
    return zone;
  }
}

export function timezoneOptions(current: string): string[] {
  const probe = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  const zones = typeof probe === 'function' ? probe.call(Intl, 'timeZone') : [];
  const trimmed = current.trim();
  if (trimmed === '' || zones.includes(trimmed)) return zones;
  return [trimmed, ...zones];
}
import { consentFetch } from '../privacy/consent-gate.js';
import { ensureWebInboundRecipientKey, registerWebInboundWorker, rotateWebInboundRecipientKey, webInboundDraftReviewer } from './inbound-runtime.js';
import { configureWebInboundDeps, refreshWebInboundReadiness, triggerWebInboundPass, useWebInboundWorker } from './inbound-lifecycle.js';

const FIELD_ORDER: readonly InboundAutomationField[] = [
  'title', 'note', 'priority', 'projectId', 'dueDate', 'startDate', 'durationMinutes',
];

function fieldLabel(field: InboundAutomationField, t: (key: any, vars?: any) => string): string {
  return t(`web.ai.inbound.field.${field}`);
}

/**
 * 一句状态回显只从这张表取词条。`waiting-entitlement` 的句子是 2026-10-27 补进
 * `packages/i18n` 的（BLOCKED.md B110 那一格）：挪用 `failed` 那句会把
 * "这台实例还没买到资格"说成"处理失败"，而那正是原缺陷本体。
 * 🔴 这张表与词条表 `web.ai.inbound.process.*` 的双向对账钉在
 * `apps/web/tests/inbound-cycle-display.spec.tsx` —— 指一颗不存在的键会让 `translateIn` 抛，
 * 整块设置面板当场崩；词条表里多出一颗而这里没接，同一条用例反头会红。
 */
export const PROCESS_COPY: Partial<Record<InboundAutomationCycleState | 'failed', MessageKey>> = {
  submitted: 'web.ai.inbound.process.submitted',
  empty: 'web.ai.inbound.process.empty',
  'needs-confirmation': 'web.ai.inbound.process.needs-confirmation',
  failed: 'web.ai.inbound.process.failed',
  'waiting-entitlement': 'web.ai.inbound.process.waiting-entitlement',
};

/**
 * 事件的 `reasonCode` 到人话。**只列服务端真的会写的值**（`server/src/automation/events.ts`：
 * `needs-confirmation` / `model-result-uncertain` / `user-cancelled` / `rule-disabled` /
 * `retention-expired`）。表外值**不渲染**——状态行已经把"发生了什么"说清楚了，
 * 拿一个认不出的码编一句话就是替服务端猜。
 */
export const REASON_COPY: Record<string, MessageKey> = {
  'needs-confirmation': 'web.ai.inbound.events.reason.needs-confirmation',
  'model-result-uncertain': 'web.ai.inbound.events.reason.model-result-uncertain',
  'user-cancelled': 'web.ai.inbound.events.reason.user-cancelled',
  'rule-disabled': 'web.ai.inbound.events.reason.rule-disabled',
  'retention-expired': 'web.ai.inbound.events.reason.retention-expired',
};

/** Settings-only CRUD surface for the server-side automatic-capture rules. */
export function InboundAutomationSettings({ active = true, routing, consents, secretStore }: { active?: boolean; secretStore?: SecretStore; routing: AiRoutingConfig; consents: readonly EgressConsent[] }): React.JSX.Element {
  const { t, locale } = useI18n();
  const baseUrl = useSyncStore((s) => s.baseUrl);
  const token = useSyncStore((s) => s.token);
  const accountId = useSyncStore((s) => s.accountId);
  const signedIn = hasSyncSession(baseUrl, token);
  const [rules, setRules] = useState<readonly InboundAutomationRule[]>([]);
  const [credentials, setCredentials] = useState<Record<string, readonly InboundSenderCredential[]>>({});
  const [oneTimeSecret, setOneTimeSecret] = useState<{ ruleId: string; keyId: string; secret: string } | undefined>();
  const [secretCopied, setSecretCopied] = useState(false);
  const [testSendState, setTestSendState] = useState<string | undefined>();
  const [events, setEvents] = useState<readonly InboundAutomationEventSummary[]>([]);
  const [retryEventId, setRetryEventId] = useState<string | undefined>();
  const [draft, setDraft] = useState<{ binding: string; review: InboundDraftReview; tasks: InboundDraftTask[] } | undefined>();
  const draftBinding = `${accountId ?? ''}\u0000${baseUrl}\u0000${token ?? ''}`;
  const draftGeneration = useRef(0);
  const draftDisposer = useRef<(() => void) | undefined>(undefined);
  const draftActive = useRef(active);
  draftActive.current = active;
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const { keyEpoch, workerRegistered, processing, cycle: processState, failure } = useWebInboundWorker();
  const [editingRuleId, setEditingRuleId] = useState<string | undefined>();
  const [keyId, setKeyId] = useState('default');
  const [allowedFields, setAllowedFields] = useState<InboundAutomationField[]>(['title']);
  const [targetProjectId, setTargetProjectId] = useState('');
  const [timezone, setTimezone] = useState('');
  const [maxItems, setMaxItems] = useState('50');
  // 抽取归谁（ADR-0077）。默认**归设备**：这一格没被显式打开之前，
  // 我们这台服务器不读正文 —— 与库里那一列"可空 = 从没被问过"是同一件事。
  const [hostedExtraction, setHostedExtraction] = useState(false);

  const remote = useMemo(() => signedIn && token !== undefined
    ? createInboundRulesRemote({ baseUrl, getToken: async () => token, fetchImpl: consentFetch })
    : undefined, [baseUrl, signedIn, token]);

  const refresh = useCallback(async (): Promise<void> => {
    if (remote === undefined) { setRules([]); setEvents([]); return; }
    setLoading(true); setError(undefined);
    try {
      /**
       * 🔴 规则、收件包、worker 在册这三项**不看 `active`**：页内那条循环是 web 端唯一的后台处理通道
       * （`registerWebInboundWorker` 注册的是服务端凭据，仓里没有浏览器 ServiceWorker 那条腿），而协议里
       * 承诺的边界是"页面开着就处理"，不是"这一节正显示才处理"。`active` 只管下面那两样显示态。
       */
      const nextRules = await remote.list();
      setRules(nextRules);
      if (active) {
        const nextEvents = await remote.listEvents();
        setEvents(nextEvents);
        const credentialResults = await Promise.allSettled(nextRules.filter((rule) => rule.deletedAt === null).map(async (rule) => [rule.id, await remote.listSenderCredentials(rule.id)] as const));
        setCredentials(Object.fromEntries(credentialResults.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])));
      } else setEvents([]);
      await refreshWebInboundReadiness();
    }
    catch { setError(t('web.ai.inbound.error.load')); }
    finally { setLoading(false); }
  }, [accountId, active, baseUrl, remote, t, token]);

  useEffect(() => { void refresh(); }, [refresh]);

  /**
   * 循环跑完一趟就重新拉一次接收记录：处理动作现在可能发生在面板看不见的地方，
   * 而这条列表是用户判断"那条到底进没进来"的唯一依据 —— 让它等下一次手动刷新就是假绿。
   */
  const lastCycle = useRef(processState);
  useEffect(() => {
    if (lastCycle.current === processState) return;
    lastCycle.current = processState;
    void refresh();
  }, [processState, refresh]);

  const closeDraft = useCallback((): void => {
    draftGeneration.current++;
    draftDisposer.current?.(); draftDisposer.current = undefined;
    setDraft(undefined);
    setBusy(undefined);
  }, []);
  useEffect(() => {
    closeDraft();
    setOneTimeSecret(undefined); setSecretCopied(false); setTestSendState(undefined);
    return () => { draftGeneration.current++; draftDisposer.current?.(); draftDisposer.current = undefined; };
    // 🔴 依赖里没有 `active`：切到别的设置节不该丢掉一份没提交的草稿编辑（面板是 hidden 不是卸载）。
    // 换账号/换服务端才清；真过期了由 CAS 与 `onInvalidated` 那条路清。
  }, [draftBinding, closeDraft]);

  const reviewer = () => {
    if (!accountId || !token) throw new Error('Inbound account is unavailable');
    const generation = draftGeneration.current;
    return webInboundDraftReviewer({ accountId, baseUrl, token, onInvalidated: closeDraft, assertCurrent: () => {
      const live = useSyncStore.getState();
      if (generation !== draftGeneration.current || !draftActive.current ||
          live.accountId !== accountId || live.baseUrl !== baseUrl || live.token !== token) {
        throw new Error('Inbound draft session changed');
      }
    } });
  };
  const openDraft = async (event: InboundAutomationEventSummary): Promise<void> => {
    closeDraft(); setBusy(event.eventId); setError(undefined);
    const generation = draftGeneration.current;
    let port: ReturnType<typeof webInboundDraftReviewer> | undefined;
    try {
      port = reviewer(); draftDisposer.current = port.dispose;
      const review = await port.open(event.eventId);
      if (generation !== draftGeneration.current) return;
      setDraft({ binding: draftBinding, review, tasks: review.tasks.map((task) => ({ ...task })) });
    } catch {
      port?.dispose();
      if (generation === draftGeneration.current) setError(t('web.ai.inbound.error.draft'));
    } finally { if (generation === draftGeneration.current) setBusy(undefined); }
  };
  const confirmDraft = async (): Promise<void> => {
    if (!draft || draft.binding !== draftBinding) return;
    setBusy(draft.review.eventId); setError(undefined);
    const generation = draftGeneration.current;
    try { await draft.review.confirm(draft.tasks); closeDraft(); await refresh(); }
    catch { if (generation === draftGeneration.current) setError(t('web.ai.inbound.error.draftConfirm')); }
    finally { setBusy(undefined); }
  };
  const cancelDraftEvent = async (event: InboundAutomationEventSummary): Promise<void> => {
    closeDraft(); setBusy(event.eventId); setError(undefined);
    let port: ReturnType<typeof webInboundDraftReviewer> | undefined;
    try { port = reviewer(); await port.cancel(event.eventId); await refresh(); }
    catch { setError(t('web.ai.inbound.error.draft')); }
    finally { port?.dispose(); setBusy(undefined); }
  };
  const editDraftTask = (index: number, patch: Partial<InboundDraftTask>): void => {
    setDraft((value) => value === undefined ? value : { ...value, tasks: value.tasks.map((task, i) => i === index ? { ...task, ...patch } : task) });
  };

  const toggleField = (field: InboundAutomationField): void => {
    setAllowedFields((current) => current.includes(field)
      ? current.length === 1 ? current : current.filter((item) => item !== field)
      : [...current, field]);
  };

  const createRule = async (): Promise<void> => {
    if (remote === undefined || keyId.trim() === '') return;
    setBusy('create'); setError(undefined);
    try {
      await remote.create(keyId.trim(), {
        allowedFields,
        targetProjectId: targetProjectId.trim() === '' ? null : targetProjectId.trim(),
        timezone: timezone.trim() === '' ? null : timezone.trim(),
        maxItems: Math.max(1, Math.min(50, Number.parseInt(maxItems, 10) || 50)),
        hostedExtraction,
      });
      await refresh();
    } catch { setError(t('web.ai.inbound.error.save')); }
    finally { setBusy(undefined); }
  };

  const beginEdit = (rule: InboundAutomationRule): void => {
    setEditingRuleId(rule.id);
    setKeyId(rule.keyId);
    setAllowedFields([...rule.allowedFields]);
    setTargetProjectId(rule.targetProjectId ?? '');
    setTimezone(rule.timezone ?? '');
    setMaxItems(String(rule.maxItems));
    setHostedExtraction(rule.hostedExtraction);
    setError(undefined);
  };

  const saveEdit = async (): Promise<void> => {
    if (remote === undefined || editingRuleId === undefined) return;
    setBusy(editingRuleId); setError(undefined);
    try {
      await remote.update(editingRuleId, {
        allowedFields,
        targetProjectId: targetProjectId.trim() === '' ? null : targetProjectId.trim(),
        timezone: timezone.trim() === '' ? null : timezone.trim(),
        maxItems: Math.max(1, Math.min(50, Number.parseInt(maxItems, 10) || 50)),
        hostedExtraction,
      });
      setEditingRuleId(undefined);
      await refresh();
    } catch { setError(t('web.ai.inbound.error.save')); }
    finally { setBusy(undefined); }
  };

  const updateRule = async (rule: InboundAutomationRule, enabled: boolean): Promise<void> => {
    if (remote === undefined) return;
    setBusy(rule.id); setError(undefined);
    try { await remote.setEnabled(rule.id, enabled); await refresh(); }
    catch { setError(t('web.ai.inbound.error.save')); }
    finally { setBusy(undefined); }
  };

  const issueCredential = async (rule: InboundAutomationRule): Promise<void> => {
    if (remote === undefined) return;
    setBusy(`credential:${rule.id}`); setError(undefined); setSecretCopied(false);
    try {
      const issued = await remote.issueSenderCredential(rule.id, rule.keyId);
      setOneTimeSecret({ ruleId: rule.id, keyId: issued.keyId, secret: issued.secret });
      await refresh();
    } catch { setError(t('web.ai.inbound.error.credential')); }
    finally { setBusy(undefined); }
  };

  const revokeCredential = async (credential: InboundSenderCredential): Promise<void> => {
    if (remote === undefined) return;
    setBusy(`revoke:${credential.credentialId}`); setError(undefined);
    try { await remote.revokeSenderCredential(credential.credentialId); await refresh(); }
    catch { setError(t('web.ai.inbound.error.credential')); }
    finally { setBusy(undefined); }
  };

  const testSend = async (): Promise<void> => {
    if (!remote || !oneTimeSecret) return;
    setBusy(`test:${oneTimeSecret.ruleId}`); setError(undefined);
    try { const result = await remote.testSend(oneTimeSecret.ruleId, oneTimeSecret.keyId, oneTimeSecret.secret); setTestSendState(result.state); await refresh(); }
    catch { setError(t('web.ai.inbound.error.testSend')); }
    finally { setBusy(undefined); }
  };

  const copySecret = async (): Promise<void> => {
    if (!oneTimeSecret || !navigator.clipboard) return;
    try { await navigator.clipboard.writeText(oneTimeSecret.secret); setSecretCopied(true); } catch { setSecretCopied(false); }
  };

  const removeRule = async (rule: InboundAutomationRule): Promise<void> => {
    if (remote === undefined) return;
    setBusy(rule.id); setError(undefined);
    try { await remote.remove(rule.id); await refresh(); }
    catch { setError(t('web.ai.inbound.error.remove')); }
    finally { setBusy(undefined); }
  };

  const retryEvent = async (event: InboundAutomationEventSummary): Promise<void> => {
    if (!remote) return;
    setBusy(event.eventId); setError(undefined);
    try { await remote.retryEvent(event); setRetryEventId(undefined); await refresh(); }
    catch { setError(t('web.ai.inbound.error.retry')); }
    finally { setBusy(undefined); }
  };

  const setupRecipient = async (): Promise<void> => {
    if (!accountId || !token) return;
    setBusy('recipient'); setError(undefined);
    try { await ensureWebInboundRecipientKey({ accountId, baseUrl, token }); await refreshWebInboundReadiness(); }
    catch { setError(t('web.ai.inbound.error.key')); }
    finally { setBusy(undefined); }
  };

  const rotateRecipient = async (): Promise<void> => {
    if (!accountId || !token) return;
    setBusy('recipient'); setError(undefined);
    try { await rotateWebInboundRecipientKey({ accountId, baseUrl, token }); await refreshWebInboundReadiness(); }
    catch { setError(t('web.ai.inbound.error.key')); }
    finally { setBusy(undefined); }
  };

  const setupWorker = async (): Promise<void> => {
    if (!accountId || !token) return;
    setBusy('worker'); setError(undefined);
    try { await registerWebInboundWorker({ accountId, baseUrl, token }); await refreshWebInboundReadiness(); }
    catch { setError(t('web.ai.inbound.error.worker')); }
    finally { setBusy(undefined); }
  };

  /**
   * 面板把自己这三样闸门交给那枚应用级循环 —— 处理动作本身不在这里跑（原来在这里，
   * 于是"离开设置视图 = 停止收集"）。这里只登记闸门：`routing`/`consents` 一变，
   * 循环下一趟现读的就是新值。
   */
  useEffect(() => {
    configureWebInboundDeps({ routing, consents, secretStore });
  }, [consents, routing, secretStore]);

  const readinessMessage = !signedIn
    ? t('web.ai.inbound.status.signIn')
    : keyEpoch === undefined
      ? t('web.ai.inbound.status.key')
      : !workerRegistered
        ? t('web.ai.inbound.status.worker')
        : !routing.enabled
          ? t('web.ai.inbound.status.routing')
          : t('web.ai.inbound.status.ready');

  const processCopyKey = processState === 'idle' ? undefined : PROCESS_COPY[processState];
  // 处理回执现在住在循环那一侧（面板不再是那趟处理的发起者），本地那条错误信息优先。
  const shownError = error ?? (failure ? t('web.ai.inbound.error.process') : undefined);

  return (
    <section className="ht-settings" data-testid="inbound-automation-settings">
      <h3 className="ht-settings__h3 ht-type-row-title">
        {t('web.ai.inbound.title')}
        <SettingsInfoTip
          testId="tip-inbound"
          label={t('web.ai.inbound.title')}
          text={
            <>
              {t('web.ai.inbound.disclosure')}
              {' '}
              {t('web.ai.inbound.formHint')}
            </>
          }
        />
      </h3>
      {!signedIn ? (
        <SettingsAccountGate messageKey="web.ai.inbound.signIn" testId="inbound-signin-required" />
      ) : (
        <>
          <div className="ht-inbound__group">
            <p className="ht-settings__hint" role="status">{readinessMessage}</p>
            {/* 那句边界现在是真的，所以可以写出来：循环由应用级挂载点起，前台指的是这个应用可见。 */}
            <p className="ht-settings__hint" data-settings-disclosure data-testid="inbound-boundary">{t('web.ai.inbound.boundary.foregroundOnly')}</p>
            <p className="ht-settings__hint tabular-nums" role="status">{keyEpoch === undefined ? t('web.ai.inbound.keyMissing') : t('web.ai.inbound.keyReady', { epoch: keyEpoch })}</p>
            <div className="ht-settings__actions">
              {keyEpoch === undefined ? <Button tone="ghost" onClick={() => void setupRecipient()} disabled={busy !== undefined}>{t('web.ai.inbound.keySetup')}</Button> : <Button tone="ghost" onClick={() => void rotateRecipient()} disabled={busy !== undefined}>{t('web.ai.inbound.keyRotate')}</Button>}
              <Button type="button" tone="ghost" onClick={() => void setupWorker()} disabled={busy !== undefined}>
                {workerRegistered ? t('web.ai.inbound.workerReady') : t('web.ai.inbound.workerSetup')}
              </Button>
            </div>
            <FormField id="inbound-key-id" label={t('web.ai.inbound.keyId')}>
              {(field) => (
                <input {...field} value={keyId} onChange={(event) => setKeyId(event.target.value)} maxLength={32} disabled={editingRuleId !== undefined} />
              )}
            </FormField>
            <fieldset className="ht-inbound__fields">
              <legend className="ht-settings__legend">{t('web.ai.inbound.fields')}</legend>
              {FIELD_ORDER.map((field) => <label key={field} className="ht-inbound__check">
                <input type="checkbox" checked={allowedFields.includes(field)} onChange={() => toggleField(field)} />
                {fieldLabel(field, t)}
              </label>)}
            </fieldset>
            <label className="ht-inbound__check" data-testid="inbound-hosted-extraction">
              <input type="checkbox" checked={hostedExtraction} onChange={() => setHostedExtraction((value) => !value)} />
              {t('web.ai.inbound.hosted.label')}
            </label>
            {/* 🔴 这一格是把"我们这一次确实读了明文"说给用户听的那一句，不许写成审计话术，
                也不许在开了这一档之后再宣称"服务端看不到内容"。 */}
            <p className="ht-settings__hint" data-settings-disclosure data-testid="inbound-hosted-notice">{t('web.ai.inbound.hosted.notice')}</p>
            <FormField id="inbound-target" label={t('web.ai.inbound.target')}>
              {(field) => (
                <input {...field} value={targetProjectId} onChange={(event) => setTargetProjectId(event.target.value)} />
              )}
            </FormField>
            <FormField
              id="inbound-timezone"
              label={t('web.ai.inbound.timezone')}
              hint={t('web.ai.inbound.timezoneHint')}
            >
              {(field) => (
                <div className="ht-input-field__select">
                  <select
                    {...field}
                    data-testid="inbound-timezone-select"
                    value={timezone}
                    onChange={(event) => setTimezone(event.target.value)}
                  >
                    <option value="">{t('web.ai.inbound.timezoneFollowDevice')}</option>
                    {timezoneOptions(timezone).map((zone) => (
                      // 值仍是 IANA id（存储契约不变），显示的是本地化名字。
                      <option key={zone} value={zone}>{formatTimezoneLabel(zone, locale)}</option>
                    ))}
                  </select>
                </div>
              )}
            </FormField>
            <FormField id="inbound-max-items" label={t('web.ai.inbound.maxItems')}>
              {(field) => (
                <input {...field} type="number" min={1} max={50} value={maxItems} onChange={(event) => setMaxItems(event.target.value)} />
              )}
            </FormField>
            <Button tone="primary" onClick={() => void (editingRuleId === undefined ? createRule() : saveEdit())} disabled={busy !== undefined || keyId.trim() === ''}>
              {editingRuleId === undefined ? t('web.ai.inbound.create') : t('web.ai.inbound.saveEdit')}
            </Button>
          </div>
          {loading ? <p className="ht-settings__hint" role="status">{t('web.ai.inbound.loading')}</p> : null}
          {/*
            🔴 读取失败时**不许**再说"还没有自动收集规则"（2026-10-25 截图里的样子）：
            那句是"我问到了，答案是没有"，而失败是"我没问到"。两条同时出现，
            用户不知道到底是没有、还是没连上 —— 空态只在**真的读成功且为空**时出现。
          */}
          {shownError ? <p className="ht-settings__danger" role="alert">{shownError}</p> : null}
          <div className="ht-inbound__stack" aria-live="polite">
            {rules.map((rule) => <article className="ht-inbound__group" key={rule.id} data-testid={`inbound-rule-${rule.id}`}>
              <strong className="tabular-nums">{rule.keyId}</strong>
              <p className="ht-settings__hint tabular-nums" role="status">{rule.deletedAt !== null ? t('web.ai.inbound.deleted') : rule.enabled ? t('web.ai.inbound.enabled') : t('web.ai.inbound.disabled')} · {t('web.ai.inbound.version', { version: rule.version })}</p>
              <p className="ht-settings__hint" role="status">{rule.allowedFields.map((field) => fieldLabel(field, t)).join('、')}</p>
              <p className="ht-settings__hint" role="status" data-testid={`inbound-hosted-state-${rule.id}`}>
                {t(rule.hostedExtraction ? 'web.ai.inbound.hosted.stateHosted' : 'web.ai.inbound.hosted.stateDevice')}
              </p>
              {rule.deletedAt === null ? <div className="ht-inbound__credential" data-testid={`inbound-credential-${rule.id}`}>
                {(credentials[rule.id] ?? []).filter((credential) => credential.revokedAt === null).map((credential) => <div className="ht-settings__actions" key={credential.credentialId}>
                  <span className="ht-settings__hint" role="status">{t('web.ai.inbound.credential.active', { keyId: credential.keyId })}</span>
                  <Button tone="ghost" disabled={busy !== undefined} onClick={() => void revokeCredential(credential)}>{t('web.ai.inbound.credential.revoke')}</Button>
                </div>)}
                <div className="ht-settings__actions">
                  <Button tone="ghost" disabled={busy !== undefined} onClick={() => void issueCredential(rule)}>{t('web.ai.inbound.credential.rotate')}</Button>
                  <SettingsInfoTip
                    testId={`tip-inbound-credential-${rule.id}`}
                    label={t('web.ai.inbound.credential.rotate')}
                    text={
                      <>
                        {t('web.ai.inbound.credential.disclosure')}
                        {' '}
                        {t('web.ai.inbound.credential.testSendOnce')}
                      </>
                    }
                  />
                </div>
              </div> : null}
              {oneTimeSecret?.ruleId === rule.id ? <aside className="ht-inbound__credential-secret" role="status" data-testid="inbound-credential-secret">
                <p className="ht-settings__hint" role="status">{t('web.ai.inbound.credential.secretOnce', { keyId: oneTimeSecret.keyId })}</p>
                <code className="tabular-nums">{oneTimeSecret.secret}</code>
                <div className="ht-settings__actions"><Button tone="primary" onClick={() => void copySecret()}>{secretCopied ? t('web.ai.inbound.credential.copied') : t('web.ai.inbound.credential.copy')}</Button><Button tone="ghost" onClick={() => void testSend()}>{t('web.ai.inbound.credential.testSend')}</Button><Button tone="ghost" onClick={() => setOneTimeSecret(undefined)}>{t('web.ai.inbound.draft.close')}</Button></div>
                {testSendState !== undefined ? <p className="ht-settings__hint" role="status">{t('web.ai.inbound.credential.testSendResult', { state: testSendState })}</p> : null}
              </aside> : null}
              <div className="ht-settings__actions">
                {rule.deletedAt === null ? <>
                  {rule.enabled ? <Button tone="ghost" disabled={busy !== undefined || processing || !workerRegistered} onClick={triggerWebInboundPass}>{t('web.ai.inbound.processOne')}</Button> : null}
                  <Button tone="ghost" disabled={busy !== undefined} onClick={() => beginEdit(rule)}>{t('web.ai.inbound.edit')}</Button>
                  <Button tone="ghost" disabled={busy !== undefined} onClick={() => void updateRule(rule, !rule.enabled)}>
                    {rule.enabled ? t('web.ai.inbound.pause') : t('web.ai.inbound.enable')}
                  </Button>
                  <Button tone="danger" disabled={busy !== undefined} onClick={() => void removeRule(rule)}>
                    {t('web.ai.inbound.remove')}
                  </Button>
                </> : null}
              </div>
            </article>)}
            {/*
              规则列表为空。🔴 空态走**共享那一个实现**（`packages/ui` 的
              `EmptyState`，`scripts/check-empty-state.mjs` 的断言 B/C 指着它），
              不在视图里手写骨架或直接渲染空态词条 —— 文案仍旧由本宿主从
              `@heyta/i18n` 取（共享层不许 import i18n，会拖进第二份 React）。
              `size="line"`：这是设置面板里的一行占位（原来就是
              `ht-settings__hint` 的单行），不是页面级空态 —— 页面档会在这里
              撑出一大块居中的空白（`empty-state/model.ts` 的档位说明）。
              `HeytaUiProvider` 就地包一层：共享组件从 context 取 token，
              缺了会**运行时抛错**（`App.tsx` 里虽然已经有一层，但本面板
              的单测是直接渲染的，不经过 `App`）。
              ⚠️ 这一处原本就**没有** `data-testid`（e2e 与单测都没有按它定位），
              所以没有可转交给 `testID` 的定位钩子；刻意也不新造一个 ——
              断言 B 用 `*empty*` 的 testid 字面形态识别手写站点。
            */}
            {!loading && shownError === undefined && rules.length === 0 ? (
              <HeytaUiProvider>
                <EmptyState title={t('web.ai.inbound.empty')} size="line" />
              </HeytaUiProvider>
            ) : null}
            {editingRuleId !== undefined ? <div className="ht-settings__actions">
              <Button tone="ghost" disabled={busy !== undefined} onClick={() => setEditingRuleId(undefined)}>{t('web.ai.inbound.cancelEdit')}</Button>
            </div> : null}
            {processState === 'idle' ? null : <p className="ht-settings__hint" role="status" data-inbound-cycle-state={processState}>{processCopyKey === undefined ? null : t(processCopyKey)}</p>}
            <div className="ht-inbound__events">
              <h4 className="ht-settings__h3 ht-type-group-label">{t('web.ai.inbound.events.title')}</h4>
              {/*
                接收记录为空。同上：共享 `EmptyState`，文案由宿主注入。
                这里 `size="line"` 更是量出来的形状 —— 它住在
                「接收记录」这个 `ht-type-group-label` 分组标签**下面**，
                `empty-state/model.ts` 对 `line` 档的定义逐字就是
                "分组标签下面那一行辅助文字"（`section` 档的 `row-title` +
                foreground 会盖过分组标签，层级倒置）。
                ⚠️ 同样没有原有的 `data-testid` 可转交。
              */}
              {events.length === 0 ? (
                <HeytaUiProvider>
                  <EmptyState title={t('web.ai.inbound.events.empty')} size="line" />
                </HeytaUiProvider>
              ) : null}
              {events.map((event) => {
                const status = ['queued', 'leased', 'prepared', 'completed', 'needs-confirmation', 'expired', 'cancelled'].includes(event.status) ? event.status : 'waiting';
                const canRetry = event.status === 'needs-confirmation' && event.reasonCode === 'model-result-uncertain';
                const canReview = event.status === 'needs-confirmation' && event.reasonCode === 'needs-confirmation';
                return <article className="ht-inbound__group" key={event.eventId} data-testid={`inbound-event-${event.eventId}`}>
                  <p className="ht-settings__hint" role="status">{t('web.ai.inbound.events.event', { id: event.eventId })}</p>
                  <strong>{t(`web.ai.inbound.events.${status}` as any)}</strong>
                  {event.reasonCode !== null && REASON_COPY[event.reasonCode] !== undefined ? <p className="ht-settings__hint" role="status" data-testid={`inbound-event-reason-${event.eventId}`}>{t(REASON_COPY[event.reasonCode]!)}</p> : null}
                  {canReview ? <>
                    <div className="ht-settings__actions">
                      <Button tone="ghost" disabled={busy !== undefined} onClick={() => void openDraft(event)}>{t('web.ai.inbound.draft.open')}</Button>
                      <Button tone="ghost" disabled={busy !== undefined} onClick={() => void cancelDraftEvent(event)}>{t('web.ai.inbound.draft.cancelEvent')}</Button>
                    </div>
                    {active && draft?.binding === draftBinding && draft.review.eventId === event.eventId ? <div className="ht-inbound__draft" data-testid="inbound-draft-editor">
                      <div className="ht-settings__row-label">
                        <span className="ht-type-row-title">{t('web.ai.inbound.draft.open')}</span>
                        <SettingsInfoTip
                          testId={`tip-inbound-draft-${event.eventId}`}
                          label={t('web.ai.inbound.draft.open')}
                          text={t('web.ai.inbound.draft.disclosure', { timezone: draft.review.timezone })}
                        />
                      </div>
                      {draft.tasks.map((task, index) => <fieldset key={task.id} className="ht-inbound__draft-task">
                        <legend className="ht-settings__legend">{t('web.ai.inbound.draft.item', { index: index + 1 })}</legend>
                        <FormField id={`inbound-draft-${task.id}-title`} label={t('web.ai.inbound.field.title')}>
                          {(field) => <input {...field} value={task.title} onChange={(e) => editDraftTask(index, { title: e.target.value })} />}
                        </FormField>
                        <FormField id={`inbound-draft-${task.id}-note`} label={t('web.ai.inbound.field.note')}>
                          {(field) => <textarea {...field} value={task.note ?? ''} onChange={(e) => editDraftTask(index, { note: e.target.value })} />}
                        </FormField>
                        <FormField id={`inbound-draft-${task.id}-priority`} label={t('web.ai.inbound.field.priority')}>
                          {(field) => (
                            <select {...field} value={task.priority} onChange={(e) => editDraftTask(index, { priority: Number(e.target.value) as InboundDraftTask['priority'] })}>
                              {[0, 1, 2, 3].map((value) => <option key={value} value={value}>{t(`web.ai.inbound.draft.priority.${value}` as any)}</option>)}
                            </select>
                          )}
                        </FormField>
                        {(['dueDate', 'startDate'] as const).map((dateField) => (
                          <FormField key={dateField} id={`inbound-draft-${task.id}-${dateField}`} label={t(`web.ai.inbound.field.${dateField}` as any)}>
                            {(field) => <input {...field} value={task[dateField] ?? ''} onChange={(e) => editDraftTask(index, { [dateField]: e.target.value === '' ? undefined : e.target.value })} />}
                          </FormField>
                        ))}
                        <FormField id={`inbound-draft-${task.id}-duration`} label={t('web.ai.inbound.field.durationMinutes')}>
                          {(field) => <input {...field} type="number" value={task.durationMinutes ?? ''} onChange={(e) => editDraftTask(index, { durationMinutes: e.target.value === '' ? undefined : Number(e.target.value) })} />}
                        </FormField>
                      </fieldset>)}
                      <div className="ht-settings__actions">
                        <Button tone="primary" disabled={busy !== undefined} onClick={() => void confirmDraft()}>{t('web.ai.inbound.draft.confirm')}</Button>
                        <Button tone="ghost" disabled={busy !== undefined} onClick={closeDraft}>{t('web.ai.inbound.draft.close')}</Button>
                      </div>
                    </div> : null}
                  </> : null}
                  {canRetry ? <div className="ht-inbound__retry">
                    {retryEventId === event.eventId ? <>
                      <p className="ht-settings__hint" role="alert">{t('web.ai.inbound.events.retryDisclosure')}</p>
                      <div className="ht-settings__actions"><Button tone="primary" disabled={busy !== undefined} onClick={() => void retryEvent(event)}>{t('web.ai.inbound.events.confirmRetry')}</Button>
                      <Button tone="ghost" disabled={busy !== undefined} onClick={() => setRetryEventId(undefined)}>{t('web.ai.inbound.events.cancelRetry')}</Button></div>
                    </> : <Button tone="ghost" disabled={busy !== undefined} onClick={() => setRetryEventId(event.eventId)}>{t('web.ai.inbound.events.retry')}</Button>}
                  </div> : null}
                </article>;
              })}
              {/* 服务端一页只回 50 条（`take: 50`）；到顶了却说"就这些"，就是把截断说成全量。 */}
              {events.length >= INBOUND_EVENT_LIST_LIMIT ? <p className="ht-settings__hint" role="status" data-testid="inbound-events-capped">{t('web.ai.inbound.events.capped', { limit: INBOUND_EVENT_LIST_LIMIT })}</p> : null}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

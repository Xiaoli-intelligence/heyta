import { useEffect, useRef, useState } from 'react';

import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n/provider';
import type { AdminAiUpstreamInput } from '@heyta/app-host';
import { AlertTriangle, Check, Play, Plus, Save, Trash2, X } from 'lucide-react';

import { Badge, Button, InlineFeedback, Switch } from '../../../components/hta/index.js';
import { FormField } from '../../../lib/form/FormField.js';

import type { AdminStoreState } from '../store.js';

import { AdminEmpty } from './shared.js';

/**
 * AI 接入网关（管理后台）：编辑上游列表 → 保存 → 试连。
 *
 * 🔴 这里**不判**任何合法性：https 校验、选择/脱敏、密钥合并全在服务端
 * （`server/src/ai/ai-gateway.ts` / `gateway-store.ts`）。本组件只做"收集输入 + 回显"。
 */
interface DraftRow {
  rowKey: string;
  persisted: boolean;
  id: string;
  label: string;
  baseUrl: string;
  modelId: string;
  apiKey: string;
  enabled: boolean;
  priority: string;
  weight: string;
  hasApiKey: boolean;
  health?: { consecutiveFails: number; totalOk: number; totalFail: number };
}

export function AiGatewaySection({ store }: { store: AdminStoreState }): React.JSX.Element {
  const { t } = useI18n();
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [notice, setNotice] = useState<'saved' | 'failed' | null>(null);
  const [tested, setTested] = useState<Record<string, 'ok' | 'fail'>>({});
  const [pendingDelete, setPendingDelete] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const draftKeySeqRef = useRef(0);

  useEffect(() => {
    const view = store.aiGateway;
    if (view === null) return;
    setRows(
      view.upstreams.map((u) => ({
        rowKey: `saved::${u.id}`,
        persisted: true,
        id: u.id,
        label: u.label,
        baseUrl: u.baseUrl,
        modelId: u.modelId,
        apiKey: '',
        enabled: u.enabled,
        priority: String(u.priority),
        weight: String(u.weight),
        hasApiKey: u.hasApiKey,
        ...(u.health === undefined ? {} : { health: { consecutiveFails: u.health.consecutiveFails, totalOk: u.health.totalOk, totalFail: u.health.totalFail } }),
      })),
    );
  }, [store.aiGateway]);

  const patch = (i: number, p: Partial<DraftRow>): void =>
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...p } : r)));

  const addRow = (): void => {
    setPendingDelete(null);
    draftKeySeqRef.current += 1;
    const rowKey = `draft::${String(draftKeySeqRef.current)}`;
    setRows((prev) => [
      ...prev,
      {
        rowKey,
        persisted: false,
        id: '',
        label: '',
        baseUrl: '',
        modelId: '',
        apiKey: '',
        enabled: true,
        priority: '0',
        weight: '1',
        hasApiKey: false,
      },
    ]);
  };

  const removeRow = (i: number): void => {
    setPendingDelete(null);
    setRows((prev) => prev.filter((_, idx) => idx !== i));
  };

  const save = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const payload: AdminAiUpstreamInput[] = rows.map((r) => ({
        id: r.id.trim(),
        label: r.label.trim() === '' ? undefined : r.label.trim(),
        baseUrl: r.baseUrl.trim(),
        modelId: r.modelId.trim(),
        ...(r.apiKey.trim() === '' ? {} : { apiKey: r.apiKey.trim() }),
        enabled: r.enabled,
        priority: Number(r.priority) || 0,
        weight: Number(r.weight) || 1,
      }));
      const res = await store.saveAiGateway(payload);
      setNotice(res.ok ? 'saved' : 'failed');
    } catch {
      setNotice('failed');
    } finally {
      setSaving(false);
    }
  };

  const test = async (id: string): Promise<void> => {
    if (testingId !== null) return;
    setTestingId(id);
    try {
      const r = await store.testAiUpstream(id);
      setTested((prev) => ({ ...prev, [id]: r.ok ? 'ok' : 'fail' }));
    } catch {
      setTested((prev) => ({ ...prev, [id]: 'fail' }));
    } finally {
      setTestingId(null);
    }
  };

  const view = store.aiGateway;
  const sourceKey =
    view?.source === 'file'
      ? 'web.admin.aiGateway.source.file'
      : 'web.admin.aiGateway.source.env';

  return (
    <div data-testid="admin-ai-gateway">
      {view !== null ? (
        <Badge tone="neutral">
          {t('web.admin.aiGateway.source')}：{t(sourceKey)}
        </Badge>
      ) : null}

      {rows.length === 0 ? (
        <AdminEmpty titleKey="web.admin.aiGateway.empty" />
      ) : (
        rows.map((r, i) => {
          const health = r.health;
          return (
            <div
              className="ht-settings__admin-detail"
              key={r.rowKey}
              data-testid="admin-ai-upstream"
            >
              <div className="ht-settings__admin-actions">
                <span className="ht-settings__admin-rowMain">
                  {r.label.trim() === '' ? r.id : r.label}
                </span>
                {health === undefined ? null : (
                  <Badge tone={health.consecutiveFails >= 3 ? 'danger' : 'neutral'}>
                    {health.consecutiveFails >= 3 ? (
                      <AlertTriangle size={ICON_SIZE.xs} aria-hidden="true" />
                    ) : null}
                    {String(health.totalOk)}/{String(health.totalFail)}
                  </Badge>
                )}
              </div>

              <div className="hta-gw-fields">
              <FormField id={`admin-ai-id-${String(i)}`} label={t('web.admin.aiGateway.id')}>
                {(fieldProps) => (
                  <input
                    {...fieldProps}
                    className="ht-input"
                    type="text"
                    value={r.id}
                    onChange={(event) => patch(i, { id: event.target.value })}
                    disabled={r.persisted}
                  />
                )}
              </FormField>

              <FormField
                id={`admin-ai-label-${String(i)}`}
                label={t('web.admin.aiGateway.label')}
              >
                {(fieldProps) => (
                  <input
                    {...fieldProps}
                    className="ht-input"
                    type="text"
                    value={r.label}
                    onChange={(event) => patch(i, { label: event.target.value })}
                  />
                )}
              </FormField>

              <FormField
                id={`admin-ai-base-url-${String(i)}`}
                label={t('web.admin.aiGateway.baseUrl')}
              >
                {(fieldProps) => (
                  <input
                    {...fieldProps}
                    className="ht-input"
                    type="text"
                    value={r.baseUrl}
                    onChange={(event) => patch(i, { baseUrl: event.target.value })}
                  />
                )}
              </FormField>

              <FormField
                id={`admin-ai-model-${String(i)}`}
                label={t('web.admin.aiGateway.model')}
              >
                {(fieldProps) => (
                  <input
                    {...fieldProps}
                    className="ht-input"
                    type="text"
                    value={r.modelId}
                    onChange={(event) => patch(i, { modelId: event.target.value })}
                  />
                )}
              </FormField>

              <FormField
                id={`admin-ai-key-${String(i)}`}
                label={t('web.admin.aiGateway.apiKey')}
                hint={r.hasApiKey ? t('web.admin.aiGateway.apiKeyHint') : undefined}
              >
                {(fieldProps) => (
                  <input
                    {...fieldProps}
                    className="ht-input"
                    type="password"
                    value={r.apiKey}
                    onChange={(event) => patch(i, { apiKey: event.target.value })}
                  />
                )}
              </FormField>

              <FormField
                id={`admin-ai-priority-${String(i)}`}
                label={t('web.admin.aiGateway.priority')}
              >
                {(fieldProps) => (
                  <input
                    {...fieldProps}
                    className="ht-input"
                    type="number"
                    inputMode="numeric"
                    value={r.priority}
                    onChange={(event) => patch(i, { priority: event.target.value })}
                  />
                )}
              </FormField>

              <FormField
                id={`admin-ai-weight-${String(i)}`}
                label={t('web.admin.aiGateway.weight')}
              >
                {(fieldProps) => (
                  <input
                    {...fieldProps}
                    className="ht-input"
                    type="number"
                    inputMode="numeric"
                    value={r.weight}
                    onChange={(event) => patch(i, { weight: event.target.value })}
                  />
                )}
              </FormField>
              </div>

              <Switch
                label={t('web.admin.aiGateway.enabled')}
                checked={r.enabled}
                onChange={(checked) => patch(i, { enabled: checked })}
              />

              <div className="ht-settings__admin-actions">
                <Button
                  size="sm"
                  tone="secondary"
                  leadingIcon={<Play size={ICON_SIZE.xs} aria-hidden="true" />}
                  disabled={r.id.trim() === '' || testingId !== null}
                  loading={testingId === r.id}
                  onClick={() => void test(r.id)}
                >
                  {t('web.admin.aiGateway.test')}
                </Button>
                {tested[r.id] === 'ok' ? (
                  <Badge tone="success">
                    <Check size={ICON_SIZE.xs} aria-hidden="true" />
                  </Badge>
                ) : null}
                {tested[r.id] === 'fail' ? (
                  <Badge tone="danger">
                    <X size={ICON_SIZE.xs} aria-hidden="true" />
                  </Badge>
                ) : null}
                {pendingDelete === i ? (
                  <>
                    <span>{t('web.admin.aiGateway.deleteConfirm')}</span>
                    <Button size="sm" tone="danger" commit onClick={() => removeRow(i)}>
                      {t('web.admin.aiGateway.remove')}
                    </Button>
                    <Button size="sm" tone="secondary" onClick={() => setPendingDelete(null)}>
                      {t('web.admin.aiGateway.deleteCancel')}
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    tone="danger"
                    leadingIcon={<Trash2 size={ICON_SIZE.xs} aria-hidden="true" />}
                    onClick={() => setPendingDelete(i)}
                  >
                    {t('web.admin.aiGateway.remove')}
                  </Button>
                )}
              </div>
            </div>
          );
        })
      )}

      <div className="ht-settings__admin-actions">
        <Button
          tone="secondary"
          leadingIcon={<Plus size={ICON_SIZE.xs} aria-hidden="true" />}
          onClick={addRow}
        >
          {t('web.admin.aiGateway.add')}
        </Button>
        <Button
          tone="primary"
          loading={saving}
          disabled={saving}
          leadingIcon={<Save size={ICON_SIZE.xs} aria-hidden="true" />}
          onClick={() => void save()}
        >
          {t('web.admin.aiGateway.save')}
        </Button>
      </div>

      {notice === null ? null : (
        <InlineFeedback
          tone={notice === 'saved' ? 'success' : 'error'}
          testID="admin-ai-gateway-feedback"
        >
          {t(
            notice === 'saved'
              ? 'web.admin.aiGateway.saved'
              : 'web.admin.aiGateway.saveFailed',
          )}
        </InlineFeedback>
      )}
    </div>
  );
}

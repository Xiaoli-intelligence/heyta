import { expect, it, vi } from 'vitest';
import { withManagedEndpoint, MANAGED_MODEL_HOSTS } from '@heyta/ai';
import { parseAiSettingsState } from '../src/ai-settings-store.js';
import { assistantAccess, withAssistantDefaults } from '../src/ai-settings-shared.js';
import { askCaptureAssistant, captureService, captureBinding } from '../src/capture-assistant.js';

const input = {
  account: 'one', hasImages: false, consents: [],
  routing: { enabled: true, allowRemote: true,
    routes: { 'tool-calling': [{ endpointId: 'cloud' }] },
    endpoints: [{ id: 'cloud', label: 'test', endpoint: 'https://example.com/v1', model: 'test', capabilities: ['tool_calling'] }],
  },
} as const;
const grant = assistantAccess(input);
if (grant.kind !== 'consent') throw new Error(grant.kind);
const scope = captureService(input)!.scope;
const access = { ...input, consents: grant.consents, capture: { enabled: true, approvedScope: scope } };

it('草稿授权独立，切换身份、撤销、失效均不发出请求', async () => {
  expect(scope).toBeTruthy();
  const fetchImpl = vi.fn();
  await askCaptureAssistant(access, undefined, 'draft', { fetchImpl }, () => true);
  await askCaptureAssistant({ ...access, account: 'two' }, scope, 'draft', { fetchImpl }, () => true);
  await askCaptureAssistant(input, scope, 'draft', { fetchImpl }, () => true);
  await askCaptureAssistant(access, scope, 'draft', { fetchImpl }, () => false);
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('只发输入文本，不携带工具，也不重试异常响应', async () => {
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    expect(body.tools).toBeUndefined();
    expect(body.messages).toHaveLength(2);
    expect(JSON.parse(body.messages[1].content)).toEqual({ text: 'draft', today: expect.any(String) });
    return Response.json({ choices: [{ message: { role: 'assistant', content: '{}' } }] });
  });
  expect(await askCaptureAssistant(access, scope, 'draft', { fetchImpl }, () => true)).toBe('{}');
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  fetchImpl.mockResolvedValueOnce(new Response('', { status: 503 }));
  expect(await askCaptureAssistant(access, scope, 'draft', { fetchImpl }, () => true)).toBeUndefined();
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

it('新账号不配密钥、不先开助手，首次就地同意后重启自动使用托管，撤回后停止', async () => {
  const baseUrl = 'https://' + MANAGED_MODEL_HOSTS[0]!.host;
  const fresh = withAssistantDefaults(parseAiSettingsState(undefined));
  const managed = { ...fresh, account: 'member', routing: withManagedEndpoint(fresh.routing, baseUrl) };
  const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    Response.json({ choices: [{ message: { content: '{}' } }] }));
  const deps = { fetchImpl, managedTransport: async () => ({ baseUrl, token: 'synthetic' }) };
  const save = vi.fn();
  const bind = (config: Parameters<typeof captureBinding>[0]) => captureBinding(config, deps, () => true, save);
  expect(bind({ ...managed, account: null })).toEqual({});
  const first = bind(managed);
  expect(first.askAssistant).toBeUndefined();
  expect(first.capturePermission?.label).toBe('heyta');
  expect(fetchImpl).not.toHaveBeenCalled();
  first.capturePermission!.choose(true);
  const loaded = parseAiSettingsState(JSON.stringify({ ...fresh, capture: save.mock.calls[0]![0] }));
  expect(loaded.consents).toEqual([]);
  const next = { ...managed, capture: loaded.capture };
  expect(bind(next).capturePermission).toBeUndefined();
  expect(await bind(next).askAssistant!('整理下个月的账单')).toBe('{}');
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl.mock.calls[0]![0]).toBe(baseUrl + '/api/ai/managed/chat');
  expect(bind({ ...next, account: 'someone-else' }).askAssistant).toBeUndefined();
  expect(bind({ ...next, routing: { ...next.routing, enabled: false } })).toEqual({});
  first.capturePermission!.choose(false);
  const off = parseAiSettingsState(JSON.stringify({ capture: save.mock.calls[1]![0] }));
  expect(bind({ ...managed, capture: off.capture })).toEqual({});
});

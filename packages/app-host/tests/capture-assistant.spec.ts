import { expect, it, vi } from 'vitest';
import { assistantAccess } from '../src/ai-settings-shared.js';
import { askCaptureAssistant, captureService } from '../src/capture-assistant.js';

const input = {
  account: 'one', hasImages: false, consents: [],
  routing: { enabled: true, allowRemote: true,
    routes: { 'tool-calling': [{ endpointId: 'cloud' }] },
    endpoints: [{ id: 'cloud', label: 'test', endpoint: 'https://example.com/v1', model: 'test', capabilities: ['tool_calling'] }],
  },
} as const;
const grant = assistantAccess(input);
if (grant.kind !== 'consent') throw new Error(grant.kind);
const access = { ...input, consents: grant.consents };
const scope = captureService(access)?.scope;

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

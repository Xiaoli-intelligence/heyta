import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkAppUpdateNow, dismissAppUpdate, startAppUpdate, stopAppUpdate } from '../src/features/app-update/detect.js';
import { useAppUpdateStore } from '../src/features/app-update/store.js';

const network = vi.hoisted(() => ({ allowed: true, request: vi.fn(), change: () => {} }));
vi.mock('../src/features/privacy/consent-gate.js', () => ({
  privacyConsent: { networkAllowed: () => network.allowed },
  consentFetch: network.request,
  subscribePrivacyConsent: (fn: () => void) => { network.change = fn; return () => { network.change = () => {}; }; },
}));
vi.mock('../src/features/sync/store.js', () => ({
  useSyncStore: { getState: () => ({ baseUrl: 'https://sync.example.com' }) },
}));
const state = useAppUpdateStore.getState;
const policy = {
  platform: 'web', channel: 'stable', latestVersion: '0.2.0', minSupportedVersion: '0.1.0',
  updateAvailable: true, forceUpdate: false, downloadUrl: '', releaseNotes: '', publishedAt: '', rolloutPercent: 100,
};
const answer = (fields = {}) => network.request.mockResolvedValue({
  ok: true, json: async () => ({ ...policy, ...fields }),
});
beforeEach(() => {
  network.allowed = true;
  network.request.mockReset();
  answer();
  startAppUpdate();
});
afterEach(() => {
  stopAppUpdate();
  useAppUpdateStore.setState(useAppUpdateStore.getInitialState());
  localStorage.clear();
});

it('无联网许可不请求，撤回许可关闭弹窗；Web 只检查当前站点', async () => {
  network.allowed = false;
  await checkAppUpdateNow();
  expect(network.request).not.toHaveBeenCalled();
  network.allowed = true;
  network.change();
  await vi.waitFor(() => expect(state().prompt).toBe('optional'));
  expect(network.request.mock.calls[0]![0]).toMatch(/^\/api\/app-version\?/);
  network.allowed = false;
  network.change();
  expect(state().prompt).toBe('none');
});

it('只有主动关闭才记住同一版，强制更新与撤回更新都优先', async () => {
  await checkAppUpdateNow();
  expect(state().prompt).toBe('optional');
  expect(localStorage.getItem('heyta.update.dismissed')).toBeNull();
  dismissAppUpdate();
  stopAppUpdate();
  startAppUpdate();
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => expect(network.request).toHaveBeenCalledTimes(2));
  expect(state().prompt).toBe('none');
  expect(await checkAppUpdateNow()).toBe('available');
  expect(state().prompt).toBe('optional');
  dismissAppUpdate();
  answer({ forceUpdate: true });
  await checkAppUpdateNow();
  dismissAppUpdate();
  expect(state().prompt).toBe('force');
  answer({ updateAvailable: false });
  await checkAppUpdateNow();
  expect(state().prompt).toBe('none');
});

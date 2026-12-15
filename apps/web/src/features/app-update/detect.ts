/** 浏览器检查当前站点，内嵌客户端更新由打包方式决定。 */
import {
  checkAppUpdate, decideAppUpdatePrompt, HEYTA_APP_VERSION, OFFICIAL_SITE_ORIGIN,
  scheduleUpdateChecks, trustedUpdateUrl,
} from '@heyta/app-host';
import { consentFetch, privacyConsent, subscribePrivacyConsent } from '../privacy/consent-gate.js';
import { useSyncStore } from '../sync/store.js';
import { useAppUpdateStore } from './store.js';

const LAST_PROMPTED_KEY = 'heyta.update.dismissed';
const DEVICE_ID_KEY = 'heyta.update.deviceId';
export const SW_UPDATE_READY_EVENT = 'heyta:sw-update-ready';
let stop: (() => void) | undefined;
type CheckResult = 'available' | 'current' | 'failed';
let manualCheck: (() => Promise<CheckResult | undefined>) | undefined;
let pendingId = '';
let swReady = false;

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // localStorage 被禁/配额满：不影响更新检测，只是"不重复打扰"记不住 —— 可接受。
  }
}

/** 稳定设备标识（只用于灰度分桶；落 localStorage，一次生成后不变）。 */
function stableDeviceId(): string {
  const existing = readLocal(DEVICE_ID_KEY);
  if (existing !== null && existing !== '') return existing;
  const generated = `web-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  writeLocal(DEVICE_ID_KEY, generated);
  return generated;
}

/** 同版本多次部署也能识别。清单只用于比对，绝不加载其中给出的脚本。 */
async function changedEntry(): Promise<string | null> {
  const current = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
  if (!current || !import.meta.env.PROD) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const base = new URL(import.meta.env.BASE_URL, window.location.origin);
    const response = await consentFetch(new URL('update-entry.json', base).href, {
      cache: 'no-store', redirect: 'error', credentials: 'omit', signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json() as { entry?: unknown };
    const entry = data?.entry;
    if (typeof entry !== 'string' || !/^assets\/index-[\w-]+\.js$/.test(entry)) return null;
    return new URL(entry, base).href !== current ? entry : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** MSIX 和 deb 打包时写入本地元数据。没有可信版本的开发壳不冒充 Web 版本。 */
async function installedVersion(): Promise<string | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await consentFetch('./update-client.json', { signal: controller.signal, credentials: 'omit' });
    if (!response.ok) return;
    const data = await response.json() as { version?: unknown };
    if (typeof data?.version === 'string' && /^\d+(?:\.\d+){0,3}$/.test(data.version)) return data.version;
  } catch {
    return;
  } finally {
    clearTimeout(timer);
  }
}

export function canCheckAppUpdate(): boolean {
  return typeof window !== 'undefined' && !('heytaDesktop' in window)
    && !document.documentElement.classList.contains('heyta-shell--macos')
    && !(document.documentElement.classList.contains('heyta-shell') && new URLSearchParams(location.search).has('standalone'));
}

export function startAppUpdate(): void {
  if (stop || typeof window === 'undefined') return;
  const host = window as Window & {
    webkit?: { messageHandlers?: { heytaUpdateConsent?: { postMessage(allowed: boolean): void } } };
    heytaDesktop?: unknown;
  };
  const mac = host.webkit?.messageHandlers?.heytaUpdateConsent;
  if (mac) {
    const publish = () => mac.postMessage(privacyConsent.networkAllowed());
    stop = subscribePrivacyConsent(publish);
    publish();
    return;
  }
  if (!canCheckAppUpdate()) return;
  const desktop = document.documentElement.classList.contains('heyta-shell');
  const source = () => desktop ? useSyncStore.getState().baseUrl || OFFICIAL_SITE_ORIGIN : '';
  const state = useAppUpdateStore.getState;
  const clear = () => {
    pendingId = '';
    state().setPrompt({ prompt: 'none', latestVersion: '' });
  };
  const scheduler = scheduleUpdateChecks({
    ready: () => privacyConsent.networkAllowed() && !document.hidden && navigator.onLine !== false,
    read: async () => {
      const baseUrl = source();
      const currentVersion = desktop ? await installedVersion() : HEYTA_APP_VERSION;
      if (!currentVersion || !privacyConsent.networkAllowed()) return;
      const result = await checkAppUpdate({
        baseUrl, platform: desktop ? 'desktop' : 'web', currentVersion,
        deviceId: stableDeviceId(), fetchImpl: consentFetch,
      });
      const entry = !desktop && result.kind === 'ok' && !result.info.updateAvailable &&
        result.info.rolloutPercent === 100 && result.info.latestVersion === HEYTA_APP_VERSION
        ? await changedEntry() : null;
      return { result, entry, baseUrl };
    },
    present: (response, manual): CheckResult | undefined => {
      if (!response) return;
      const { result, entry, baseUrl } = response;
      if (baseUrl !== source() || result.kind !== 'ok') return;
      const info = result.info;
      const downloadUrl = desktop ? trustedUpdateUrl('desktop', info.downloadUrl) : '';
      if (desktop && info.updateAvailable && !downloadUrl) { clear(); return 'failed'; }
      const fallback = !desktop && info.rolloutPercent === 100 && info.latestVersion === HEYTA_APP_VERSION &&
        (entry || swReady);
      if (!info.updateAvailable && !fallback) {
        clear();
        return 'current';
      }
      const id = JSON.stringify([baseUrl, info.platform, info.latestVersion, info.publishedAt,
        info.updateAvailable ? downloadUrl : entry ?? 'sw']);
      const prompt = info.updateAvailable ? decideAppUpdatePrompt(info) : 'optional';
      if (!manual && prompt === 'optional' && id === readLocal(LAST_PROMPTED_KEY)) {
        clear();
        return 'available';
      }
      pendingId = info.updateAvailable || entry ? id : '';
      state().setPrompt({ prompt, latestVersion: info.updateAvailable ? info.latestVersion : '', downloadUrl: downloadUrl ?? '' });
      return 'available';
    },
    onError: () => console.warn('[app-update] check failed'),
  });
  const consentChanged = () => {
    scheduler.invalidate();
    if (privacyConsent.networkAllowed()) scheduler.wake();
    else clear();
  };
  const unsubscribe = subscribePrivacyConsent(consentChanged);
  const swChanged = () => {
    if (desktop || !privacyConsent.networkAllowed()) return;
    swReady = true;
    scheduler.invalidate();
    scheduler.wake();
  };
  const visible = () => { if (!document.hidden) scheduler.wake(); };
  document.addEventListener('visibilitychange', visible);
  const offline = () => { scheduler.invalidate(); clear(); };
  window.addEventListener('offline', offline);
  window.addEventListener('online', scheduler.wake);
  window.addEventListener(SW_UPDATE_READY_EVENT, swChanged);
  manualCheck = () => scheduler.check(true);
  stop = () => {
    scheduler.stop();
    unsubscribe();
    swReady = false;
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('offline', offline);
    window.removeEventListener('online', scheduler.wake);
    window.removeEventListener(SW_UPDATE_READY_EVENT, swChanged);
  };
}

export function stopAppUpdate(): void {
  stop?.();
  stop = undefined;
  manualCheck = undefined;
  pendingId = '';
}

export function dismissAppUpdate(): void {
  const state = useAppUpdateStore.getState();
  if (state.prompt !== 'optional') return;
  if (pendingId) writeLocal(LAST_PROMPTED_KEY, pendingId);
  swReady = false;
  state.dismiss();
}

export function applyAppUpdate(): void {
  const { prompt, downloadUrl } = useAppUpdateStore.getState();
  if (prompt === 'none' || !privacyConsent.networkAllowed()) return;
  if (downloadUrl) {
    if (trustedUpdateUrl('desktop', downloadUrl)) window.location.assign(downloadUrl);
    return;
  }
  if (navigator.onLine !== false) window.location.reload();
}

export async function checkAppUpdateNow(): Promise<CheckResult> {
  return await manualCheck?.() ?? 'failed';
}

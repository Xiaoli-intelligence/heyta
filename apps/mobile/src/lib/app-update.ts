import { createContext } from 'react';
import { Alert, AppState, Keyboard, Linking, Platform } from 'react-native';
import { HEYTA_APP_VERSION, scheduleUpdateChecks } from '@heyta/app-host';
import { readDevicePref, writeDevicePref } from '../prefs/device-prefs';
import { privacyConsent, consentFetch, subscribePrivacyConsent } from '../privacy/consent-gate';
import { DEFAULT_SERVER_URL, readSyncConfig } from '../sync/config';
import { platformForOs, runMobileUpdateCheck } from './app-update-core';

export type Installation = { nativeVersion?: string; nativeBuild?: string };
export const InstallationContext = createContext<Installation>({});
type CheckResult = 'available' | 'current' | 'failed';
let manualCheck: (() => Promise<CheckResult | undefined>) | undefined;

export async function checkMobileUpdateNow(): Promise<CheckResult> {
  return await manualCheck?.() ?? 'failed';
}

export interface MobileUpdateWiringOptions {
  getText: (key: string, vars?: Record<string, string>) => string;
  openUrl?: (url: string) => void | Promise<unknown>;
  fetchImpl?: typeof fetch;
  nativeVersion?: string;
  nativeBuild?: string;
}

export function startMobileUpdateCheck(opts: MobileUpdateWiringOptions): () => void {
  const platform = platformForOs(Platform.OS);
  if (!platform) return () => {};
  const currentVersion = opts.nativeVersion || HEYTA_APP_VERSION;
  const currentBuild = opts.nativeBuild && /^\d+$/.test(opts.nativeBuild) ? Number(opts.nativeBuild) : undefined;
  const source = () => readSyncConfig()?.serverUrl.trim() || DEFAULT_SERVER_URL;
  const dismissed = 'update.skipped';
  const t = opts.getText;
  let stopped = false;
  let showing = false;
  const scheduler = scheduleUpdateChecks({
    ready: () => privacyConsent.networkAllowed() && AppState.currentState === 'active' &&
      !showing && !Keyboard.isVisible(),
    read: async () => {
      const serverUrl = source();
      const key = 'update.bucket';
      let deviceId = readDevicePref(key);
      if (!deviceId) {
        deviceId = Math.random().toString(36).slice(2) + Date.now().toString(36);
        writeDevicePref(key, deviceId);
      }
      const outcome = await runMobileUpdateCheck({ serverUrl, platform, currentVersion, currentBuild,
        deviceId, fetchImpl: opts.fetchImpl ?? consentFetch });
      return { serverUrl, outcome };
    },
    present: ({ serverUrl, outcome }, manual): CheckResult | undefined => {
      if (serverUrl !== source()) return;
      if (outcome.prompt === 'none') return outcome.current ? 'current' : 'failed';
      const url = outcome.downloadUrl;
      const force = outcome.prompt === 'force';
      const token = JSON.stringify([platform, currentVersion, currentBuild, outcome.latestVersion, outcome.publishedAt, url]);
      if (!manual && !force && readDevicePref(dismissed) === token) return;
      const later = () => {
        showing = false;
        if (!force) writeDevicePref(dismissed, token);
      };
      const go = async () => {
        showing = false;
        if (stopped || !privacyConsent.networkAllowed() || serverUrl !== source()) return;
        try {
          if (opts.openUrl) await opts.openUrl(url);
          else await Linking.openURL(url);
        } catch {
          if (!stopped) Alert.alert(t('mobile.appUpdate.openFailed'));
        }
      };
      showing = true;
      Alert.alert(t(force ? 'mobile.appUpdate.forceTitle' : 'mobile.appUpdate.optionalTitle'),
        t('mobile.appUpdate.body', { version: outcome.latestVersion }), [
          ...(!force ? [{ text: t('mobile.appUpdate.later'), style: 'cancel' as const, onPress: later }] : []),
          { text: t('mobile.appUpdate.download'), onPress: () => void go() },
        ], { cancelable: !force, onDismiss: later });
      return 'available';
    },
    onError: () => { showing = false; console.warn('[app-update] mobile check failed'); },
  });
  const check = () => scheduler.check(true);
  manualCheck = check;
  const subscription = AppState.addEventListener('change', state => {
    if (state === 'active') scheduler.wake();
  });
  const keyboard = Keyboard.addListener('keyboardDidHide', scheduler.wake);
  const unsubscribe = subscribePrivacyConsent(() => {
    scheduler.invalidate();
    if (privacyConsent.networkAllowed()) scheduler.wake();
  });
  return () => {
    if (manualCheck === check) manualCheck = undefined;
    stopped = true;
    scheduler.stop();
    subscription.remove();
    keyboard.remove();
    unsubscribe();
  };
}

/**
 * 桌面（Electron）的自动更新检测 —— electron 侧接线。
 * =====================================================
 *
 * 纯逻辑（查一次 + 决定弹哪一种）在 `app-update-core.ts`。本文件只放**要 electron 的两步**：
 * 从 `app.getVersion()` 取本机版本，弹原生对话框，点「下载」用 `shell.openExternal` 打开下载页。
 *
 * Electron **不自己替换已安装的二进制** —— 桌面形态的"自动安装"= 引导用户打开下载地址，
 * 由系统安装器完成（签名 + 公证 + 系统接管）。所以这里不承诺"静默自更新"。
 *
 * 🔴 未指向发布服务器（`HEYTA_UPDATE_BASE_URL` 为空）时不查；任何失败都不弹、不阻塞。
 */

import { app, BrowserWindow, dialog, shell } from 'electron';

import { scheduleUpdateChecks, trustedUpdateUrl } from '@heyta/node-host';

import {
  type DesktopUpdateOutcome,
  resolveUpdateBaseUrl,
  runDesktopUpdateCheck,
} from './app-update-core.js';

export { resolveUpdateBaseUrl, runDesktopUpdateCheck } from './app-update-core.js';
export type {
  DesktopUpdateOutcome,
  DesktopUpdatePorts,
  DesktopUpdatePrompt,
} from './app-update-core.js';

/** 过渡壳只接受显式配置的检查源，外部浏览器只能打开产品下载页。 */
export function armDesktopUpdateCheck(): () => void {
  const baseUrl = resolveUpdateBaseUrl();
  if (!baseUrl) return () => {};
  let stopped = false;
  let skipped = '';
  const scheduler = scheduleUpdateChecks({
    ready: () => Boolean(BrowserWindow.getFocusedWindow()),
    read: () => runDesktopUpdateCheck({ baseUrl, currentVersion: app.getVersion(), fetchImpl: fetch }),
    present: async (outcome: DesktopUpdateOutcome) => {
      if (outcome.prompt === 'none') return;
      const url = trustedUpdateUrl('desktop', outcome.downloadUrl);
      const force = outcome.prompt === 'force';
      if (!url || (!force && skipped === outcome.latestVersion)) return;
      const zh = app.getLocale().startsWith('zh');
      const { response } = await dialog.showMessageBox({
        type: force ? 'warning' : 'info',
        message: (zh ? (force ? '需要更新' : '有新版本可用') : (force ? 'Update required' : 'Update available')) +
          ' · ' + outcome.latestVersion,
        buttons: zh ? ['查看下载', '稍后'] : ['View downloads', 'Later'],
        defaultId: 0, cancelId: 1, noLink: true,
      });
      if (stopped) return;
      if (response !== 0) {
        if (!force) skipped = outcome.latestVersion;
        return;
      }
      try {
        await shell.openExternal(url);
      } catch {
        if (!stopped) dialog.showErrorBox('heyta', zh ? '无法打开下载页，请稍后重试。' : 'Could not open the download page.');
      }
    },
    onError: () => console.warn('[app-update] desktop check failed'),
  });
  app.on('browser-window-focus', scheduler.wake);
  return () => {
    stopped = true;
    app.off('browser-window-focus', scheduler.wake);
    scheduler.stop();
  };
}

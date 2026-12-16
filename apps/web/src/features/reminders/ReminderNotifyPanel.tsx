/**
 * 「提醒通知」设置节
 * ==================
 *
 * 它存在的理由是**权限只能由用户手势申请**（见 `notify.ts` 的
 * `requestNotificationPermission`）。没有这个按钮的话，那条投递路径
 * 永远停在 `permission !== 'granted'` —— 而它的表现是"什么都不会发生"，
 * 用户完全无从知道为什么。
 *
 * ## 🔴 三种状态各自说清楚，而不是只有一个开关
 *
 * | 状态 | 显示 | 为什么 |
 * |---|---|---|
 * | 不支持 | 一句说明 | http:// 自托管实例、旧浏览器 —— 是**环境**问题，不是用户能改的 |
 * | 未授权 | **申请按钮** | 唯一能改变它的动作（必须在手势里） |
 * | 已授权 | 一句"已开启" | 不需要按钮；再给一个只会让人去点 |
 * | 已拒绝 | 一句说明 | ⚠️ **浏览器不允许再次弹框** —— 给按钮就是给一个点了没反应的按钮 |
 *
 * ⚠️ 这一段还**如实写出局限**（应用没开就不响）：不说的话，
 * 用户会把它当成系统级闹钟，然后在某次没响时认为应用坏了。
 */

import { useEffect, useRef, useState } from 'react';

import { useI18n } from '@heyta/i18n';

import type { NotificationRequestResult } from './notify.js';
import { resolveReminderCenter } from './shell-reminder-center.js';
import { SettingsInfoTip } from '../settings/SettingsInfoTip.js';
import { SettingsNotice } from '../settings/SettingsNotice.js';
import { Button } from '../../components/hta/index.js';

export function ReminderNotifyPanel({ compact = false }: { compact?: boolean } = {}): React.JSX.Element | null {
  const { t } = useI18n();
  const [permission, setPermission] = useState<NotificationRequestResult>();
  const version = useRef(0);
  useEffect(() => {
    const refresh = (): void => {
      if (document.visibilityState !== 'visible') return;
      const request = ++version.current;
      void Promise.resolve(resolveReminderCenter().permission()).then(value => {
        if (version.current === request) setPermission(value);
      });
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      version.current++;
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  /**
   * 🔴 只能在**用户手势里**调 —— 这两个按钮存在的全部理由。
   *
   * ⚠️ 浏览器那条腿在没有 `requestPermission` 时退回"再读一次"，而不是给一个
   * 点了没反应的按钮；壳那条腿的 `request` 由壳决定它到底能不能问
   *（macOS 能弹系统询问；Windows/Linux 没有应用内询问，只回当前状态 —— 不许为了变绿说谎）。
   */
  const ask = (): void => {
    const center = resolveReminderCenter();
    const pending = center.request ? center.request() : Promise.resolve(center.permission());
    void Promise.resolve(pending).then(value => {
      version.current++;
      setPermission(value);
      if (value === 'granted') window.dispatchEvent(new Event('heyta:notifications-granted'));
    });
  };

  const center = resolveReminderCenter();
  const settings = center.openSettings;
  const open = settings && (
    <Button tone="ghost" size="sm" data-testid="reminder-system-settings" onClick={() => void settings()}>
      {t('reminder.delivery.openSettings')}
    </Button>
  );
  if (compact) {
    if (!permission || permission === 'granted') return null;
    if (permission === 'denied' && open) return open;
    if (permission === 'denied' || permission === 'unsupported') {
      return <span className="ht-type-caption">{t(permission === 'denied'
        ? 'web.reminder.notify.denied' : 'web.reminder.notify.unsupported')}</span>;
    }
    return (
      <Button tone="ghost" size="sm" data-testid="reminder-enable" onClick={ask}>
        {t('web.reminder.notify.request')}
      </Button>
    );
  }

  return (
    <section className="ht-settings" data-testid="reminder-notify-panel">
      <h2 className="ht-settings__title ht-type-section-title">
        {t('web.reminder.notify.title')}
        <SettingsInfoTip
          testId="reminder-notify-limit"
          label={t('web.reminder.notify.title')}
          text={t('web.reminder.notify.limit')}
        />
      </h2>

      {permission === 'granted' ? (
        <SettingsNotice
          tone="success"
          title={t('web.reminder.notify.granted')}
          testId="reminder-notify-granted"
        />
      ) : permission === 'denied' ? (
        <SettingsNotice
          tone="danger"
          title={settings ? t('web.reminder.systemOff') : t('web.reminder.notify.denied')}
          actions={open}
          testId="reminder-notify-denied"
        />
      ) : permission === 'unsupported' ? (
        <SettingsNotice
          tone="info"
          title={t('web.reminder.notify.unsupported')}
          testId="reminder-notify-unsupported"
        />
      ) : permission === 'error' ? (
        <SettingsNotice
          tone="danger"
          title={t('web.reminder.notify.requestFailed')}
          testId="reminder-notify-request-failed"
          actions={
            <Button
              tone="primary"
              data-testid="reminder-notify-request"
              onClick={ask}
            >
              {t('web.reminder.notify.request')}
            </Button>
          }
        />
      ) : (
        <div className="ht-settings__actions">
          <Button
            tone="primary"
            data-testid="reminder-notify-request"
            onClick={ask}
          >
            {t('web.reminder.notify.request')}
          </Button>
        </div>
      )}
    </section>
  );
}

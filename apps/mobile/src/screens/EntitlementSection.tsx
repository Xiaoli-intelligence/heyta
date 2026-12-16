/** 订阅页只读一次权益。只有服务端明确拒绝时才显示限制，网络异常单独提示。 */
import React, { useEffect, useState } from 'react';
import type { HostedEntitlementReading } from '@heyta/domain';
import { fetchHostedEntitlementReading } from '@heyta/app-host';
import { useI18n } from '@heyta/i18n';

import { Card, Text } from '../ui/kit';
import { readSyncConfig } from '../sync/config';
import { privacyConsent } from '../privacy/consent-gate';

/** 服务端明确拒绝时的两种措辞。到期是唯一能叫"到期"的那一种。 */
function noticeKeys(reading: Extract<HostedEntitlementReading, { kind: 'denied' }>) {
  return reading.reason === 'PERIOD_ENDED'
    ? {
        title: 'web.subscription.notice.expired.title' as const,
        body: 'web.subscription.notice.expired.body' as const,
      }
    : {
        title: 'web.subscription.notice.refused.title' as const,
        body: 'web.subscription.notice.refused.body' as const,
      };
}

export function useEntitlementReading(): HostedEntitlementReading | null {
  const [reading, setReading] = useState<HostedEntitlementReading | null>(null);

  useEffect(() => {
    let alive = true;
    // 🔴 出境同意闸门与全仓同一条：不同意就**一个请求都不发**（不是"发了再丢弃"）。
    //    探测本身也是出境 —— 它带 Bearer 令牌。
    if (!privacyConsent.networkAllowed()) return;
    const config = readSyncConfig();
    if (config === undefined) {
      setReading({ kind: 'unconfigured' });
      return;
    }
    fetchHostedEntitlementReading({
      baseUrl: config.serverUrl,
      getToken: async () => config.token,
    })
      .then((next) => {
        if (alive) setReading(next);
      })
      .catch(() => {
        // `fetchHostedEntitlementReading` 自己已经不抛（全部归一成 `unavailable`）。
        // 这里兜的是"读配置这一步抛"（磁盘状态坏了）—— 同样当"不知道"处理：不显示。
        if (alive) setReading({ kind: 'unavailable', cause: 'network' });
      });
    return () => {
      alive = false;
    };
  }, []);

  return reading;
}

export function EntitlementSection({ reading }: { reading: HostedEntitlementReading | null }): React.JSX.Element | null {
  const { t } = useI18n();
  if (reading === null) return null;

  if (reading.kind === 'entitled') {
    return (
      <Card>
        <Text variant="row-meta" tone="subtle">{t('web.subscription.status.title')}</Text>
        <Text variant="body-sm">{t('mobile.profile.entitlement.entitled')}</Text>
        <Text variant="row-meta" tone="subtle">
          {t('web.subscription.notice.localData')}
        </Text>
      </Card>
    );
  }

  if (reading.kind === 'denied') {
    const keys = noticeKeys(reading);
    return (
      <Card>
        <Text variant="row-title">{t(keys.title)}</Text>
        <Text variant="row-meta">{t(keys.body)}</Text>
        <Text variant="row-meta" tone="subtle">
          {t('web.subscription.notice.localData')}
        </Text>
      </Card>
    );
  }

  // 未配置与探测失败均不推断为过期。
  return <Text variant="body-sm" tone="muted">{t(reading.kind === 'unconfigured'
    ? 'web.subscription.status.none' : 'web.subscription.status.unavailable')}</Text>;
}

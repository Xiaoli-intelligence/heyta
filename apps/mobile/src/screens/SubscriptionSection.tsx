/** 状态和购买区共用同一次权益观察，选择套餐不改变当前权益。 */
import React from 'react';
import { useI18n } from '@heyta/i18n';

import { SettingsInfoTip } from '@heyta/ui';

import { Stack, Text } from '../ui/kit';
import { EntitlementSection, useEntitlementReading } from './EntitlementSection';
import { RenewSection } from './RenewSection';

export function SubscriptionSection(): React.JSX.Element {
  const { t } = useI18n();
  const reading = useEntitlementReading();
  return (
    <Stack gap="loose" testID="subscription-section">
      <Text variant="row-meta" tone="subtle">
        {t('mobile.subscription.lead')}
      </Text>
      {/* 状态：没有可说的状态时它自己返回 null（不占位、不说假话）。 */}
      <EntitlementSection reading={reading} />
      {/* 选档 + 下单：收银台机器在这一枚里，本屏不重复任何判断。 */}
      <RenewSection entitled={reading?.kind === 'entitled'} />
      {/* 🔴 计费口径原来是**一段正文**；禁令下它只能躲在「?」里（`SettingsInfoTip`）。 */}
      <SettingsInfoTip
        testID="subscription-footnote"
        text={t('mobile.subscription.footnote')}
        label={t('common.tip.label')}
      />
    </Stack>
  );
}

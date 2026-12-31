import { ICON_SIZE } from '@heyta/design-system';
/**
 * 运营活动卡（福利中心里的独立列表）。
 *
 * 只陈述活动内容与优惠说明，不显示"已享""已领取"之类尚未发生的权益；
 * 是否生效、是否在有效期内由服务端下发前已筛选。
 */
import { useI18n } from '@heyta/i18n';
import { Megaphone } from 'lucide-react';

import type { PromotionItem } from '@heyta/app-host';

export function PromotionCard({
  promotion,
  testID = 'inbox-promotion',
}: {
  promotion: PromotionItem;
  testID?: string;
}): React.JSX.Element {
  const { t } = useI18n();
  const discount = promotion.discount?.trim() ?? '';

  return (
    <section className="ht-inbox__card" data-testid={testID}>
      <header className="ht-inbox__card-head">
        <Megaphone size={ICON_SIZE.sm} aria-hidden="true" />
        <h3 className="ht-inbox__card-title">{promotion.name}</h3>
      </header>
      <p className="ht-inbox__card-body">
        {discount !== ''
          ? t('web.inbox.activity.promotion.discount', { discount })
          : t('web.inbox.activity.promotion.body')}
      </p>
    </section>
  );
}

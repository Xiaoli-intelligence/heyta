/** 语义空态插画。文案由 EmptyState 负责，装饰层不参与点击和读屏。 */
import React from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useHeytaTokens } from '../theme.js';
import { PaperScene } from './PaperScene.js';
import type { StateIllustrationLocale } from './artwork.js';

export type { StateIllustrationLocale } from './artwork.js';

export type StateIllustrationVariant =
  | 'tasks'
  | 'today'
  | 'week'
  | 'completed'
  | 'quadrant'
  | 'projects'
  | 'tags'
  | 'trash'
  | 'calendar'
  | 'timeline'
  | 'countdown'
  | 'habits'
  | 'notes'
  | 'search'
  | 'complete'
  | 'notifications';

export type StateIllustrationMotion = 'enter' | 'none';

export interface StateIllustrationProps {
  readonly variant: StateIllustrationVariant;
  /** 保留宿主语言参数，矢量插画不含文字。 */
  readonly locale?: StateIllustrationLocale;
  /** 搜索等高频空态可以关闭入场动画，避免每次输入重播。 */
  readonly motion?: StateIllustrationMotion;
  /**
   * 尺寸档：
   *   · `page` —— 页面级空态。尺寸**随视口放大**（96/112/144，≥1280 最宽），
   *     不然一张 1440 宽的空白页里只有一个 64px 的图，整页显得又空又假；
   *   · `inline` —— 默认。卡片内、进度卡等装饰位保持 64px 的既有尺寸。
   *   只有页面级空态（`EmptyState` 的 `page` 档）才应该用 `page`。
   */
  readonly size?: 'inline' | 'page';
  readonly testID?: string;
}

export function StateIllustration({ variant, motion = 'enter', size = 'inline', testID }: StateIllustrationProps): React.JSX.Element {
  const tokens = useHeytaTokens();
  const { width } = useWindowDimensions();
  const scale = size === 'inline' ? 1 : width >= 1280 ? 2.25 : width >= 768 ? 1.75 : 1.5;
  return (
    <View aria-hidden accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      testID={testID ?? `state-illustration-${variant}`}>
      <PaperScene subject={variant} width={Math.round(tokens['space.16'] * scale)} animate={motion === 'enter'}
        testID={`state-artwork-${variant}`} />
    </View>
  );
}

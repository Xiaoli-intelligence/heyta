import React from 'react';
import { GripHorizontal } from 'lucide-react-native';
import { useTokens } from '../theme';

/** 手柄只负责呈现，手势和无障碍动作由外层触控区提供。 */
export function DragGrip(): React.JSX.Element {
  const t = useTokens();
  return <GripHorizontal size={t['space.4']} color={t['color.foreground-subtle']} />;
}

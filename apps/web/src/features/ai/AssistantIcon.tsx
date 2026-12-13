import type { SVGProps } from 'react';
import { ASSISTANT_MARK_PATH, ASSISTANT_MARK_VIEWBOX, ICON_SIZE } from '@heyta/design-system';

/** 装饰图形；可访问名称由外层按钮或标题提供。 */
export function AssistantIcon({ size = ICON_SIZE.sm, ...props }: SVGProps<SVGSVGElement> & { size?: number }): React.JSX.Element {
  return <svg {...props} width={size} height={size} viewBox={ASSISTANT_MARK_VIEWBOX}
    fill="currentColor" aria-hidden="true" focusable="false" data-assistant-mark="xiaohei">
    <path fillRule="evenodd" d={ASSISTANT_MARK_PATH} />
  </svg>;
}

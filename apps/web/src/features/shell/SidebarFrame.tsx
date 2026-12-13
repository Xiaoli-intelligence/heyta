import type { ReactNode } from 'react';
import { SidebarResizer } from './ColumnResizer.js';

type SidebarProps = {
  label: string;
  children: ReactNode;
} & (
  | { variant: 'tasks' | 'calendar' }
  | { variant: 'admin'; collapsed: boolean; header: ReactNode; footer: ReactNode }
);

/** 侧栏仅中间区域滚动。品牌、账号操作和宽度把手始终在滚动区外。 */
export function SidebarFrame(props: SidebarProps): React.JSX.Element {
  const admin = props.variant === 'admin';
  const calendar = props.variant === 'calendar';
  const Frame = admin ? 'aside' : 'nav';
  const Scroll = admin ? 'nav' : 'div';
  const frameClass = admin
    ? `ht-settings__console-nav${props.collapsed ? ' ht-settings__console-nav--collapsed' : ''}`
    : calendar ? 'ht-sidebar ht-sidebar--calendar' : 'ht-sidebar';
  const scrollClass = admin
    ? 'ht-settings__console-navScroll'
    : calendar ? 'ht-sidebar__calendar-body' : 'ht-sidebar__body';

  return (
    <Frame className={frameClass} id={calendar ? 'calendar-sidebar' : undefined} aria-label={props.label}>
      {admin && props.header}
      <Scroll className={scrollClass} aria-label={admin ? props.label : undefined}>
        {props.children}
      </Scroll>
      {admin ? props.footer : <SidebarResizer />}
    </Frame>
  );
}

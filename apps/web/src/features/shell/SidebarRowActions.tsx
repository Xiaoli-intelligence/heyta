import React from 'react';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { MoreHorizontal } from 'lucide-react';

/** 侧栏和窄屏抽屉共用同一个行内菜单，焦点始终留在当前容器。 */
export function SidebarRowActions({ title, testID, children }: {
  title: string;
  testID?: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <details className="ht-sidebar__row-actions" name="organizer-actions"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || !event.currentTarget.open) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }}>
      <summary data-testid={testID} aria-label={t('web.shell.tasks.more', { title })}>
        <MoreHorizontal size={ICON_SIZE.sm} aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

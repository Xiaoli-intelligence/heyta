import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleHelp, MoreHorizontal, Settings, UserRound } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { AssistantIcon } from '../ai/AssistantIcon.js';
import { useInboxStore } from '../inbox/store.js';
import { InboxBell } from '../inbox/InboxBell.js';
import { SyncBar } from '../sync/SyncBar.js';
import type { RailNavigationProps } from './RailNavigation.js';
import type { ViewKey } from './view-tabs.js';

/** Compact destinations stay stable. Desktop pin order is not overwritten. */
export function CompactRailNavigation(props: RailNavigationProps): React.JSX.Element {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const unread = useInboxStore((state) => state.unreadCount);
  const dismiss = () => setOpen(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [bottom, setBottom] = useState(0);
  const primary = props.visibleMainTabs.filter(({ key }) => key === 'tasks' || key === 'calendar');
  // 2026-11-04（滴答对齐 D2）：回收站搬进侧栏底部，rail 的工具段在这里已经没有可收的了。
  const overflow = props.visibleMainTabs.filter((tab) => !primary.includes(tab));
  const activeInMore = !props.assistantActive && overflow.some(({ key }) => key === props.view);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const rail = trigger.current?.closest('nav')?.getBoundingClientRect();
      if (rail !== undefined) setBottom(window.innerHeight - rail.top);
    };
    update();
    panel.current?.querySelector<HTMLButtonElement>('.ht-compact-rail__destinations button, .ht-compact-rail__utilities > button')?.focus();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) setOpen(false);
    };
    const keyboard = (event: KeyboardEvent) => {
      // Let the inner notification/auth dialog handle its own Escape first.
      if (event.defaultPrevented || event.key !== 'Escape' || panel.current?.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', keyboard);
    };
  }, [open]);

  const navigate = (key: ViewKey) => {
    props.onNavigate(key);
    setOpen(false);
  };

  return <>
    <nav className="ht-rail ht-compact-rail" aria-label={t('web.shell.nav.aria')}>
      {primary.map((tab) => <button key={tab.key} type="button" data-testid={`rail-view-${tab.key}`} aria-current={!props.assistantActive && props.view === tab.key ? 'page' : undefined} className="ht-rail__tab" onClick={() => navigate(tab.key)}>
        <tab.Icon size={ICON_SIZE.md} aria-hidden="true" /><span className="ht-rail__label ht-type-caption">{t(tab.labelKey)}</span>
      </button>)}
      {props.onOpenAssistant ? <button type="button" data-testid="rail-assistant" aria-current={props.assistantActive ? 'page' : undefined} className="ht-rail__tab" onClick={() => { setOpen(false); props.onOpenAssistant?.(); }}>
        <AssistantIcon size={ICON_SIZE.md} aria-hidden="true" /><span className="ht-rail__label ht-type-caption">{t('web.ai.assistant.title')}</span>
      </button> : null}
      <button type="button" ref={trigger} data-testid="compact-rail-more" className="ht-rail__tab" aria-label={unread > 0 ? `${t('web.shell.views.groupMore')} · ${t('web.inbox.badge.aria', { count: unread })}` : undefined} aria-expanded={open} aria-controls="compact-rail-panel" aria-current={activeInMore ? 'page' : undefined} onClick={() => setOpen((value) => !value)}>
        <span className="ht-compact-rail__more-icon" data-unread={unread > 0 || undefined}>
          <MoreHorizontal size={ICON_SIZE.md} aria-hidden="true" />
        </span><span className="ht-rail__label ht-type-caption">{t('web.shell.views.groupMore')}</span>
      </button>
    </nav>
    {createPortal(<div id="compact-rail-panel" ref={panel} className={`ht-compact-rail__panel${open ? ' ht-compact-rail__panel--open' : ''}`} style={{ bottom }}>
      <div id="compact-rail-destinations" className="ht-compact-rail__destinations" hidden={!open}>
        {overflow.map((tab) => <button key={tab.key} type="button" data-testid={`rail-view-${tab.key}`} aria-current={!props.assistantActive && props.view === tab.key ? 'page' : undefined} onClick={() => navigate(tab.key)}>
          <tab.Icon size={ICON_SIZE.sm} aria-hidden="true" /><span>{t(tab.labelKey)}</span>
        </button>)}
      </div>
      <div className="ht-compact-rail__utilities" hidden={!open}>
        <InboxBell />
        <button type="button" data-testid="rail-help" onClick={() => { setOpen(false); props.onOpenHelp(); }}><CircleHelp size={ICON_SIZE.sm} aria-hidden="true" /><span>{t('web.shell.nav.help')}</span></button>
        <button type="button" data-testid="account-menu-profile-center" onClick={() => { dismiss(); props.onOpenProfileCenter(); }}>
          <UserRound size={ICON_SIZE.sm} aria-hidden="true" /><span>{t('web.shell.account.profileCenter')}</span>
        </button>
        <button type="button" data-testid="account-menu-settings" onClick={() => { dismiss(); props.onOpenSettings(); }}>
          <Settings size={ICON_SIZE.sm} aria-hidden="true" /><span>{t('web.shell.account.settings')}</span>
        </button>
      </div>
      {/* 登录、冲突对话框和读屏状态由 SyncBar 持有，折叠时只隐藏触发按钮。 */}
      <SyncBar hideAction={!open} onOpenPanel={dismiss} />
    </div>, document.body)}
  </>;
}

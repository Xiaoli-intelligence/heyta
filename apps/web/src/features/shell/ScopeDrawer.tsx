import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';

import { COMPACT } from '../../lib/breakpoints';
import { Button } from '../../components/hta/index.js';

/**
 * Keep the same scope controls; small windows present them on demand.
 *
 * 🔴 断点读 `lib/breakpoints.ts` 的 `COMPACT`，不写第二个字面量 —— 它与
 * `useNarrowLayout` 和 `narrow.css` 是同一个判断（门禁 `check:breakpoints` 的 B5 钉着）。 */
export function ScopeDrawer({ open, onOpenChange, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode;
}): React.JSX.Element {
  const { t } = useI18n();
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia(COMPACT).matches);
  const dialog = useRef<HTMLDialogElement>(null);
  // 始终向同一个节点渲染。切换侧栏和抽屉时只移动挂载点，保留表单及校验状态。
  const [content] = useState(() => {
    const node = document.createElement('div');
    node.className = 'ht-scope-mount';
    return node;
  });
  const slot = useRef<HTMLDivElement>(null);
  const editing = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia(COMPACT);
    const change = (event: MediaQueryListEvent) => {
      const modal = content.querySelector<HTMLElement>('[aria-modal="true"]');
      const active = document.activeElement;
      editing.current = active instanceof HTMLElement && modal?.contains(active) ? active : null;
      onOpenChange(event.matches && modal !== null);
      setNarrow(event.matches);
    };
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, [content, onOpenChange]);
  useLayoutEffect(() => {
    slot.current?.appendChild(content);
    return () => content.remove();
  }, [content, narrow]);
  useLayoutEffect(() => {
    const element = dialog.current;
    const field = editing.current;
    editing.current = null;
    if (!narrow || !element || !open) {
      if (!narrow) field?.focus({ preventScroll: true });
      return;
    }
    const previous = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : document.querySelector<HTMLElement>('.ht-scope-trigger, .ht-header__calendar-sidebar-toggle');
    element.showModal();
    field?.focus({ preventScroll: true });
    return () => {
      if (element.open) element.close();
      if (editing.current) return;
      requestAnimationFrame(() => {
        if (previous?.isConnected && previous.getClientRects().length > 0) previous.focus();
        else document.querySelector<HTMLElement>('.ht-sidebar button')?.focus();
      });
    };
  }, [open, narrow]);
  const sidebar = createPortal(children, content);
  return <>
    {sidebar}
    {narrow ? (
      <dialog ref={dialog} className="ht-scope-drawer" aria-labelledby="scope-drawer-title"
        onCancel={(event) => { event.preventDefault(); onOpenChange(false); }}
        onClick={(event) => { if (event.target === event.currentTarget) onOpenChange(false); }}>
        <div className="ht-scope-drawer__content">
          <header className="ht-scope-drawer__header">
            <h2 id="scope-drawer-title" className="ht-type-section-title">{t('web.shell.nav.scopeAria')}</h2>
            <Button
              tone="ghost"
              aria-label={t('web.inbox.close')}
              onClick={() => onOpenChange(false)}
              leadingIcon={<X size={ICON_SIZE.md} aria-hidden="true" />}
            />
          </header>
          <div ref={slot} className="ht-scope-slot" />
        </div>
      </dialog>
    ) : <div ref={slot} className="ht-scope-slot" />}
  </>;
}

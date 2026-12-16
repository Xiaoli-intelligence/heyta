import { useCallback, useRef, useLayoutEffect, type RefObject } from 'react';

/** 主菜单跟随触发坐标，子面板优先向右、其次向左；放不下时原位接替。 */
export function useAnchoredLayer(
  root: RefObject<HTMLElement | null>,
  child: RefObject<HTMLElement | null>,
  anchor: { x: number; y: number },
  opener: HTMLElement | undefined,
) {
  useLayoutEffect(() => {
    const menu = root.current;
    if (!menu) return;
    const panel = child.current;
    const layout = () => {
      const viewport = window.visualViewport;
      const gap = parseFloat(getComputedStyle(menu).paddingLeft) || 0;
      const x = (viewport?.offsetLeft ?? 0) + gap;
      const y = (viewport?.offsetTop ?? 0) + gap;
      const width = (viewport?.width ?? window.innerWidth) - gap * 2;
      const height = (viewport?.height ?? window.innerHeight) - gap * 2;
      function place(node: HTMLElement, start: number, top: number) {
        node.style.maxHeight = height + 'px';
        node.style.maxWidth = width + 'px';
        node.style.left = Math.max(x, Math.min(start, x + width - node.offsetWidth)) + 'px';
        node.style.top = Math.max(y, Math.min(top, y + height - node.offsetHeight)) + 'px';
      }
      place(menu, anchor.x, anchor.y);
      if (!panel || !opener) {
        delete menu.dataset.covered;
        return;
      }
      const rect = menu.getBoundingClientRect();
      const right = rect.right + gap;
      const left = rect.left - gap - panel.offsetWidth;
      const fitsRight = right + panel.offsetWidth <= x + width;
      const replace = !fitsRight && left < x;
      menu.dataset.covered = String(replace);
      place(panel, replace ? x + (width - panel.offsetWidth) / 2 : fitsRight ? right : left,
        replace ? rect.top : opener.getBoundingClientRect().top);
    };
    layout();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(layout);
    observer?.observe(menu);
    if (panel) observer?.observe(panel);
    window.addEventListener('resize', layout);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', layout);
    viewport?.addEventListener('scroll', layout);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', layout);
      viewport?.removeEventListener('resize', layout);
      viewport?.removeEventListener('scroll', layout);
    };
  }, [anchor.x, anchor.y, opener, root, child]);
}

/** 系统 contextmenu 仍是首选。触屏没有派发它时，静止长按也能打开同一菜单。 */
export function useTouchMenu<T extends HTMLElement>(
  resolve: (target: EventTarget | null) => { row: HTMLElement; taskId: string } | null,
  open: (taskId: string, row: HTMLElement, x: number, y: number) => void,
  disabled: boolean,
) {
  const hold = useRef<{ timer: number; x: number; y: number; pointer: number } | undefined>(undefined);
  const suppress = useRef<HTMLElement | undefined>(undefined);
  const cancel = useCallback(() => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = undefined;
  }, []);
  useLayoutEffect(() => {
    if (disabled) cancel();
    return cancel;
  }, [disabled, cancel]);
  return {
    onPointerDownCapture(event: React.PointerEvent<T>) {
      cancel();
      suppress.current = undefined;
      if (disabled || event.pointerType !== 'touch' || !event.isPrimary || !(event.target instanceof Element)) return;
      if (event.target.closest('[role="checkbox"],[data-testid*="-drag-"],.ht-row__drag-handle, a, input, textarea, select, [contenteditable="true"]')) return;
      const hit = resolve(event.target);
      if (!hit || !event.target.closest('[data-testid^="task-title-"], [data-testid^="task-row-"], [data-testid^="timeline-lane-title-"]')) return;
      const { clientX: x, clientY: y, pointerId: pointer } = event;
      const timer = window.setTimeout(() => {
        if (!hit.row.isConnected) return;
        suppress.current = hit.row;
        open(hit.taskId, hit.row, x, y);
      }, 500);
      hold.current = { x, y, timer, pointer };
    },
    onPointerMoveCapture(event: React.PointerEvent<T>) {
      const start = hold.current;
      if (start && (start.pointer !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8)) cancel();
    },
    onPointerUpCapture: cancel,
    onPointerCancelCapture: cancel,
    onClickCapture(event: React.MouseEvent<T>) {
      if (suppress.current && event.target instanceof Node && suppress.current.contains(event.target) && event.detail > 0) {
        event.stopPropagation();
        event.preventDefault();
      }
      suppress.current = undefined;
    },
  };
}

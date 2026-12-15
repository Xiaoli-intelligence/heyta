import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { Pause, Play } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n/provider';

/** 以幕为单位的本地时钟。只在切幕时更新 React，帧进度直接给画布和进度条。 */
export function usePlayback<T extends HTMLElement>(
  viewport: RefObject<HTMLElement | null>,
  count: number,
  seconds: number,
  enabled: boolean,
  draw?: RefObject<((position: number) => void) | null>,
) {
  const meter = useRef<T>(null);
  const position = useRef(0);
  const [slide, setSlide] = useState({ active: 0, previous: -1 });
  const [paused, setPaused] = useState(false);
  const paint = useCallback((value: number) => {
    const next = (value + count) % count;
    const previous = Math.floor(position.current);
    const active = Math.floor(next);
    if (previous !== active) setSlide({ active, previous });
    position.current = next;
    meter.current?.style.setProperty('--lp-played', String(next % 1));
    draw?.current?.(next);
  }, [count, draw]);

  useEffect(() => {
    const target = viewport.current;
    if (!enabled || paused || !target) return;
    if (typeof requestAnimationFrame !== 'function') return;
    let visible = false;
    let frame = 0;
    let last: number | undefined;
    const tick = (now: number) => {
      if (last !== undefined) paint(position.current + (now - last) / (seconds * 1000));
      last = now;
      frame = requestAnimationFrame(tick);
    };
    const refresh = () => {
      cancelAnimationFrame(frame);
      last = undefined;
      if (visible && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(entries => {
          // 一帧内可能先离屏再进入。这里只观察一个元素，取它的最后一条记录。
          visible = (entries[entries.length - 1]?.intersectionRatio ?? 0) >= 0.35;
          refresh();
        }, { threshold: 0.35 })
      : null;
    // 没有观察器时仍保留播放控制，后台标签继续休眠。
    if (observer) observer.observe(target);
    else {
      visible = true;
      refresh();
    }
    document.addEventListener('visibilitychange', refresh);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', refresh);
      cancelAnimationFrame(frame);
    };
  }, [enabled, paused, paint, seconds, viewport]);

  return { ...slide, meter, paused, setPaused, seek: paint };
}

export function PlaybackButton({ paused, onToggle }: {
  paused: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const Icon = paused ? Play : Pause;
  const label = t(paused ? 'landing.story.play' : 'landing.story.pause');
  return <button type="button" className="lp-playback" aria-label={label} title={label} onClick={onToggle}>
    <Icon size={ICON_SIZE.sm} fill="currentColor" aria-hidden="true" />
  </button>;
}

/** 只接管横向手势，纵向滚动交由浏览器处理。 */
export function useSwipe(enabled: boolean, onSwipe: (direction: number) => void) {
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!enabled || !event.isPrimary || event.button !== 0 ||
      (event.target as Element).closest('a, button')) return;
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const p = start.current;
    if (p?.id !== event.pointerId) return;
    const delta = event.clientX - p.x;
    if (Math.abs(delta) > Math.abs(event.clientY - p.y)) {
      event.currentTarget.style.setProperty('--lp-drag', String(Math.max(-1, Math.min(1, delta / 180))));
    }
  }
  function end(event: PointerEvent<HTMLDivElement>) {
    const p = start.current;
    if (p?.id !== event.pointerId) return;
    start.current = null;
    setDragging(false);
    event.currentTarget.style.removeProperty('--lp-drag');
    const delta = event.clientX - p.x;
    if (event.type === 'pointerup' && Math.abs(delta) > Math.max(36, Math.abs(event.clientY - p.y))) {
      onSwipe(-Math.sign(delta));
    }
  }

  return {
    dragging,
    handlers: {
      'data-dragging': dragging,
      onPointerDown: begin, onPointerMove: move, onPointerUp: end,
      onPointerCancel: end, onLostPointerCapture: end,
    },
  };
}

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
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
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const paint = useCallback((value: number) => {
    const next = (value + count) % count;
    if (Math.floor(position.current) !== Math.floor(next)) setActive(Math.floor(next));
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
      ? new IntersectionObserver(([entry]) => {
          visible = (entry?.intersectionRatio ?? 0) >= 0.35;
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

  return { active, meter, paused, setPaused, seek: paint };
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

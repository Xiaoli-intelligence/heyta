import { useRef, useState, type RefObject, type PointerEvent } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n/provider';
import { SyncFallback } from './SyncFallback.js';
import { PlaybackButton, usePlayback } from './Playback.js';

const beats = ['capture', 'sync', 'done'] as const;
type Draw = (position: number) => void;

export function SyncStory({ draw, canvas }: {
  readonly draw?: RefObject<Draw | null>;
  readonly canvas?: RefObject<HTMLCanvasElement | null>;
}): React.JSX.Element {
  const { t } = useI18n();
  const stage = useRef<HTMLDivElement>(null);
  const animated = Boolean(canvas);
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const { active, meter, paused, setPaused, seek } = usePlayback<HTMLOListElement>(
    stage, beats.length, 4.5, animated && !dragging, draw,
  );

  function select(index: number) {
    // 时间轴中的整数是切幕点。手动选择时直接展示该幕动作。
    seek(index + 0.15);
  }
  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!animated || !event.isPrimary || event.button !== 0 ||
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
      select(active - Math.sign(delta));
    }
  }

  return (
    <section className="lp-sync" data-animated={animated} aria-labelledby="sync-title">
      <div className="lp-wrap lp-sync__stage" ref={stage} data-dragging={dragging}
        onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
        onLostPointerCapture={end}
        onKeyDown={event => {
          if (!animated || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          setPaused(true);
          select(active + (event.key === 'ArrowRight' ? 1 : -1));
        }}>
        <header className="lp-sync__head">
          <h2 id="sync-title" className="lp-h2">{t('landing.sync.title')}</h2>
          <div className="lp-sync__controls">
            <ol className="lp-sync__legend" ref={meter}>
              {beats.map((beat, index) => (
                <li key={beat}>
                  {animated ? (
                    <button type="button" onClick={() => select(index)}
                      aria-current={index === active ? 'step' : undefined}
                      data-past={index < active}>
                      <span className="lp-sync__index">0{index + 1}</span>
                      {t(`landing.story.${beat}Short`)}
                    </button>
                  ) : (
                    <>
                      <strong>{t(`landing.story.${beat}`)}</strong>
                      <p>{t(`landing.story.${beat}Body`)}</p>
                    </>
                  )}
                </li>
              ))}
            </ol>
            {animated && <PlaybackButton paused={paused} onToggle={() => setPaused(!paused)} />}
          </div>
          {animated && (
            <div className="lp-sync__current" aria-live={paused ? 'polite' : 'off'}>
              {beats.map((beat, index) => (
                <div key={beat} aria-hidden={active !== index}
                  data-previous={active === (index + 1) % beats.length}>
                  <h3>{t(`landing.story.${beat}`)}</h3>
                  <p>{t(`landing.story.${beat}Body`)}</p>
                </div>
              ))}
            </div>
          )}
          <a className="lp-sync__try" href="#showcase">
            {t('landing.story.try')} <ArrowRight size={ICON_SIZE.sm} aria-hidden="true" />
          </a>
        </header>
        <div className="lp-sync__holder">
          {canvas ? <canvas ref={canvas} className="lp-sync__canvas" role="img"
            aria-label={t('landing.sync.canvasLabel')} /> : <SyncFallback />}
          <div className="lp-sync__task" data-done={!animated || active === 2} aria-hidden="true">
            <span>{(!animated || active === 2) && <Check size={ICON_SIZE.xs} />}</span>
            {t('landing.privacy.plaintext')}
          </div>
        </div>
      </div>
    </section>
  );
}

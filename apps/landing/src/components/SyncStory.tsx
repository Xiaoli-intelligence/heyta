import { useEffect, useRef, useState, type RefObject } from 'react';
import { Check } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n/provider';
import { SyncFallback } from './SyncFallback.js';

const beats = ['capture', 'sync', 'done'] as const;
const stops = [0.08, 0.5, 0.92] as const;

type Draw = (progress: number) => void;

/** 滚动和点选都只改变页面位置。文案、卡片和镜头共用这一份进度。 */
export function SyncStory({ draw, canvas }: {
  readonly draw?: RefObject<Draw | null>;
  readonly canvas?: RefObject<HTMLCanvasElement | null>;
}): React.JSX.Element {
  const { t } = useI18n();
  const section = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const animated = Boolean(canvas);
  const current = beats[active] ?? beats[0];

  useEffect(() => {
    const element = section.current;
    if (!element || !draw) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const { top, height } = element.getBoundingClientRect();
      const travel = Math.max(1, height - window.innerHeight);
      const progress = Math.max(0, Math.min(1, -top / travel));
      setActive(progress < 0.29 ? 0 : progress < 0.81 ? 1 : 2);
      draw.current?.(progress);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    };
  }, [draw]);

  const goTo = (index: number) => {
    const rect = section.current?.getBoundingClientRect();
    if (!rect) return;
    window.scrollTo({
      top: window.scrollY + rect.top + (rect.height - window.innerHeight) * (stops[index] ?? 0),
      behavior: 'smooth',
    });
  };

  return (
    <section className="lp-sync" ref={section} data-animated={animated}>
      <div className="lp-wrap lp-sync__stage">
        <header className="lp-sync__head">
          <h2 className="lp-h2">{t('landing.sync.title')}</h2>
          <ol className="lp-sync__legend">
            {beats.map((beat, index) => {
              const label = <>
                <span className="lp-sync__index">0{index + 1}</span>
                {animated && <span className="lp-sync__step">{t(`landing.story.${beat}Short`)}</span>}
                <span className="lp-sync__summary"><strong>{t(`landing.story.${beat}`)}</strong>
                  <span className="lp-sync__detail">{t(`landing.story.${beat}Body`)}</span>
                </span>
              </>;
              return <li key={beat}>
                {animated ? <button type="button" onClick={() => goTo(index)}
                  aria-current={active === index ? 'step' : undefined}>{label}</button> : label}
              </li>;
            })}
          </ol>
          {animated && (
            <div className="lp-sync__current">
              <h3>{t(`landing.story.${current}`)}</h3>
              <p>{t(`landing.story.${current}Body`)}</p>
            </div>
          )}
          <a className="lp-sync__try" href="#showcase">{t('landing.story.try')}</a>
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

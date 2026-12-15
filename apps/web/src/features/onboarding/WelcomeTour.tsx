import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useI18n } from '@heyta/i18n';
import { Button } from '../../components/hta/index.js';
import { WebModalShell } from '../../lib/dialog/WebModalShell.js';
import { hasSeenWelcome, markWelcomeSeen } from './first-run.js';
import { usePrivacyStore } from '../privacy/store.js';
import { wantsSignInOnLoad } from '../../lib/auth-deep-link.js';

const steps = [
  { key: 'capture', view: 'tasks', selector: '[data-testid="capture-input"]' },
  { key: 'more', view: 'tasks', selector: '.ht-rail__more > button, [data-testid="compact-rail-more"]' },
  { key: 'matrix', view: 'quadrant', selector: '[data-testid="quadrant-add-1"]' },
  { key: 'axis', view: 'timeline', selector: '[data-testid="timeline-axis"]' },
] as const;
export type TourView = typeof steps[number]['view'];

interface TourProps {
  replay?: boolean;
  onPreview?: (view?: TourView) => void;
  onFinish?: () => void;
}

interface Position { frame: CSSProperties; card: CSSProperties }

/** The frame is visual only. The shared modal retains keyboard and dismissal ownership. */
export function WelcomeTour({ replay, onPreview, onFinish }: TourProps = {}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(() => replay || !hasSeenWelcome());
  const [index, setIndex] = useState(0);
  const [position, setPosition] = useState<Position>();
  const body = useRef<HTMLDivElement>(null);
  const privacyOpen = usePrivacyStore((s) => s.open);
  const visible = open && !privacyOpen && !wantsSignInOnLoad();
  const step = steps[index]!;
  const last = index === steps.length - 1;

  useLayoutEffect(() => {
    if (!visible) return;
    onPreview?.(step.view);
    return () => onPreview?.();
  }, [visible, step.view, onPreview]);

  useLayoutEffect(() => {
    if (!visible) return;
    const card = body.current?.parentElement;
    if (!card) return;
    const measure = () => {
      const target = Array.from(document.querySelectorAll<HTMLElement>(step.selector))
        .map((el) => el.getBoundingClientRect())
        .find((r) => r.width && r.height && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth);
      if (!target) { setPosition(undefined); return; }
      const { width, height } = card.getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(card).paddingLeft);
      const clamp = (value: number, max: number) => Math.max(gap, Math.min(value, max - gap));
      let left = clamp(target.left + (target.width - width) / 2, innerWidth - width);
      let top = target.bottom + gap;
      if (target.right + width + 2 * gap <= innerWidth && target.width < width) {
        left = target.right + gap;
        top = clamp(target.top - gap, innerHeight - height);
      } else if (top + height + gap > innerHeight) {
        top = target.top - height - gap;
      }
      if (top < 0 || top + height > innerHeight || left + width > innerWidth) {
        setPosition(undefined);
        return;
      }
      setPosition({
        frame: { left: target.left, top: target.top, width: target.width, height: target.height },
        card: { position: 'fixed', left, top },
      });
    };
    setPosition(undefined);
    const frame = requestAnimationFrame(measure);
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(card);
    observer?.observe(document.documentElement);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [step, visible]);

  if (!visible) return null;
  const close = () => {
    markWelcomeSeen();
    setOpen(false);
    onFinish?.();
  };
  return (
    <WebModalShell policy="modal-readonly" testId="welcome-tour" labelledBy="welcome-tour-title"
      onCancel={close} overlayClass="ht-sheet__tour" dialogClass="ht-sheet__tour-card"
      dialogStyle={position?.card}
      overlayChildren={position && <div className="ht-sheet__tour-frame" data-testid="welcome-target" aria-hidden style={position.frame} />}>
      <div ref={body} data-testid="welcome-slide" aria-live="polite">
        <div className="ht-sheet__tour-top">
          <span className="ht-type-caption">{index + 1} / {steps.length}</span>
          <Button size="sm" tone="ghost" data-testid="welcome-skip" onClick={close}>{t('web.welcome.skip')}</Button>
        </div>
        <h2 id="welcome-tour-title" className="ht-type-section-title">{t(`web.welcome.${step.key}Title`)}</h2>
        <p className="ht-type-body">{t(`web.welcome.${step.key}Text`)}</p>
      </div>
      <div className="ht-sheet__welcome-actions">
        {index > 0 && <Button size="sm" tone="ghost" data-testid="welcome-back" onClick={() => setIndex(index - 1)}>{t('web.welcome.back')}</Button>}
        <Button size="sm" tone="primary" data-testid={last ? 'welcome-start' : 'welcome-next'}
          onClick={() => last ? close() : setIndex(index + 1)}>
          {last ? t('web.welcome.start') : t('web.welcome.next')}
        </Button>
      </div>
    </WebModalShell>
  );
}

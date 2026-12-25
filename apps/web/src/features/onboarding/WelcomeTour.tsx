import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useI18n } from '@heyta/i18n';
import { Button } from '../../components/hta/index.js';
import { WebModalShell } from '../../lib/dialog/WebModalShell.js';
import './guide-edges.css';
import { guidePlacement } from './guideLayout.js';
import { guideKey } from './guideKeys.js';
import { guideProgress, guideStep, guideVisible } from './guide.js';
import { hasSeenWelcome, markWelcomeSeen } from './first-run.js';
import { usePrivacyStore } from '../privacy/store.js';
import { wantsSignInOnLoad } from '../../lib/auth-deep-link.js';

const steps = [
  { key: 'capture', view: 'tasks', selector: '[data-testid="capture-input"]' },
  { key: 'more', view: 'tasks', selector: '.ht-rail__more > button, [data-testid="compact-rail-more"]' },
  { key: 'matrix', view: 'quadrant', selector: '[data-testid="quadrant-add-1"]' },
  { key: 'axis', view: 'timeline', selector: '[data-testid="timeline-axis"]' },
] as const;
// 每次访问都在适配器的异常保护内读取浏览器存储，隐私模式也能继续使用。
const progress = guideProgress({
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
}, 'heyta.welcome.step', steps.map((step) => step.key));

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
  const [index, setIndex] = useState(() => replay ? 0 : progress.read());
  const [position, setPosition] = useState<Position>();
  const body = useRef<HTMLDivElement>(null);
  const privacyOpen = usePrivacyStore((s) => s.open);
  const visible = guideVisible(open, privacyOpen || wantsSignInOnLoad(), false, !!replay);
  const step = steps[index]!;
  const last = guideStep(steps.length, index, 'show').last;
  const move = useCallback((event: 'back' | 'next') => {
    const next = guideStep(steps.length, index, event);
    if (!replay) progress.save(next.index);
    if (next.index === 0 && body.current?.parentElement?.querySelector('[data-testid="welcome-back"]:focus')) {
      body.current.parentElement.querySelector<HTMLElement>('[data-testid="welcome-next"]')?.focus();
    }
    setIndex(next.index);
  }, [index, replay]);

  // 弹窗壳独占 Tab 和 Escape。只在本层接收左右键。
  useLayoutEffect(() => {
    const card = body.current?.parentElement;
    if (!visible || !card) return;
    const navigate = (event: KeyboardEvent) => {
      if (!(event.target instanceof HTMLElement) || event.target.closest('[role="dialog"]') !== card) return;
      const action = guideKey({
        key: event.key, editing: event.target.isContentEditable || !!event.target.closest('input, textarea, select, [role="textbox"]'),
        modified: event.altKey || event.ctrlKey || event.metaKey || event.shiftKey,
        composing: event.isComposing, repeat: event.repeat, prevented: event.defaultPrevented, interactive: false,
      });
      if ((action === 'back' && index > 0) || (action === 'next' && !last)) {
        event.preventDefault();
        event.stopPropagation();
        move(action);
      }
    };
    card.addEventListener('keydown', navigate);
    return () => card.removeEventListener('keydown', navigate);
  }, [visible, index, last, move]);

  useLayoutEffect(() => {
    if (!visible) return;
    onPreview?.(step.view);
    return () => onPreview?.();
  }, [visible, step.view, onPreview]);

  useLayoutEffect(() => {
    if (!visible) return;
    const card = body.current?.parentElement;
    if (!card) return;
    let observed: HTMLElement | undefined;
    const measure = () => {
      const el = Array.from(document.querySelectorAll<HTMLElement>(step.selector)).find((node) => {
        const r = node.getBoundingClientRect();
        return r.width && r.height && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
      });
      if (observed !== el) {
        if (observed) observer?.unobserve(observed);
        if (el) observer?.observe(el);
        observed = el;
      }
      const target = el?.getBoundingClientRect();
      const { width } = card.getBoundingClientRect();
      if (!target || !width) { setPosition(undefined); return; }
      const gap = parseFloat(getComputedStyle(card).paddingLeft) || 0;
      const height = card.scrollHeight + card.offsetHeight - card.clientHeight;
      const pos = guidePlacement({ width: innerWidth, height: innerHeight }, target, { width, height },
        gap, gap, target.width < width ? 'right' : 'bottom');
      if (!pos.showTarget) { setPosition(undefined); return; }
      setPosition({
        frame: { left: target.left, top: target.top, width: target.width, height: target.height },
        card: { position: 'fixed', left: pos.left, top: pos.top, maxHeight: pos.maxHeight },
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(card);
    observer?.observe(document.documentElement);
    const changes = new MutationObserver(measure);
    changes.observe(document.body, { childList: true, subtree: true });
    setPosition(undefined);
    const frame = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      changes.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [step, visible]);

  if (!visible) return null;
  const close = () => {
    progress.clear();
    markWelcomeSeen();
    setOpen(false);
    onFinish?.();
  };
  return (
    <WebModalShell policy="modal-readonly" testId="welcome-tour" labelledBy="welcome-tour-title"
      onCancel={close} overlayClass="ht-sheet__tour" dialogClass="ht-sheet__tour-card kit-guide-panel kit-guide-card"
      dialogStyle={position?.card}
      overlayChildren={position && <div className="ht-sheet__tour-frame kit-guide-target" data-testid="welcome-target" aria-hidden style={position.frame} />}>
      <div ref={body} data-testid="welcome-slide" aria-live="polite">
        <div className="ht-sheet__tour-top">
          <span className="ht-type-caption">{index + 1} / {steps.length}</span>
          <Button size="sm" tone="ghost" data-testid="welcome-skip" onClick={close}>{t('web.welcome.skip')}</Button>
        </div>
        <h2 id="welcome-tour-title" className="ht-type-section-title">{t(`web.welcome.${step.key}Title`)}</h2>
        <p className="ht-type-body">{t(`web.welcome.${step.key}Text`)}</p>
      </div>
      <div className="ht-sheet__welcome-actions">
        {index > 0 && <Button size="sm" tone="ghost" data-testid="welcome-back" onClick={() => move('back')}>{t('web.welcome.back')}</Button>}
        <Button size="sm" tone="primary" data-testid={last ? 'welcome-start' : 'welcome-next'}
          onClick={() => last ? close() : move('next')}>
          {last ? t('web.welcome.start') : t('web.welcome.next')}
        </Button>
      </div>
    </WebModalShell>
  );
}

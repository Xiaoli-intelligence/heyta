import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, Clock, Flag, FolderInput, Maximize2, Minimize2, X } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { placeAnchoredPanel } from '@heyta/ui';
import type { LocalDate, LocalTime, Priority } from '@heyta/domain';
import { CaptureComposer, type CaptureDestination } from '../capture/CaptureComposer.js';
import { useProjectStore } from '../projects/store.js';
import { useDirtyDismissGuard } from '../../lib/form/useDirtyDismissGuard.js';
import { Button } from '../../components/hta/index.js';

const PRIORITY_CYCLE: readonly Priority[] = [0, 3, 2, 1];

/**
 * 日历新建任务浮层（滴答任务心智 × 飞书固定高宽体面融合版）。
 *
 * 严格贴合 heyta 本地优先个人任务与时间块定位：不引入企业会议室/参会人等字段，
 * 固定卡片高宽防止空态塌陷，支持右上角一键展开/收起详细书写区。
 */
export function CalendarCapturePopover({ date, time, title, onClose }: {
  date: LocalDate;
  time?: LocalTime | undefined;
  title: string;
  onClose: () => void;
}): React.JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null);
  const { t } = useI18n();
  const projects = useProjectStore((s) => s.projects);
  const activeProjects = useMemo(
    () => projects.filter((p) => p.deletedAt === undefined),
    [projects],
  );

  const [priority, setPriority] = useState<Priority>(0);
  const [note, setNote] = useState('');
  const [projectId, setProjectId] = useState<string>('');
  const [expanded, setExpanded] = useState(false);

  const destination = useMemo<CaptureDestination | undefined>(() => {
    if (projectId === '') return undefined;
    const found = activeProjects.find((p) => p.id === projectId);
    return found === undefined ? undefined : { projectId: found.id, name: found.name };
  }, [activeProjects, projectId]);

  const cyclePriority = useCallback(() => {
    setPriority((current) => {
      const idx = PRIORITY_CYCLE.indexOf(current);
      return PRIORITY_CYCLE[(idx + 1) % PRIORITY_CYCLE.length] ?? 0;
    });
  }, []);

  const isFormDirty = useCallback((): boolean => {
    const titleField = panelRef.current?.querySelector<HTMLInputElement>('[data-testid="capture-input"]');
    if ((titleField?.value ?? '').trim() !== '') return true;
    const noteField = panelRef.current?.querySelector<HTMLTextAreaElement>('[data-testid="calendar-capture-note"]');
    return (noteField?.value ?? '').trim() !== '';
  }, []);

  const { requestDismiss, asking, guard } = useDirtyDismissGuard({
    overlay: 'popover-dirty-form',
    isDirty: isFormDirty,
    onDismiss: onClose,
  });
  const askingRef = useRef(asking);
  askingRef.current = asking;

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const trigger = (time !== undefined
      ? (document.querySelector<HTMLElement>(`[data-testid="calendar-multiday-slot-${date}-${time.slice(0, 2)}-${time.slice(3, 5)}"]`)
        ?? document.querySelector<HTMLElement>(`[data-testid="calendar-board-day-slot-${time.slice(0, 2)}-${time.slice(3, 5)}"]`))
      : null)
      ?? document.querySelector<HTMLElement>(`[data-testid="calendar-cell-${date}"]`)
      ?? document.querySelector<HTMLElement>(`[data-testid="calendar-multiday-allday-${date}"]`)
      ?? document.querySelector<HTMLElement>(`[data-testid="calendar-agenda-day-${date}"]`)
      ?? document.querySelector<HTMLElement>('[data-testid="calendar-capture-toggle"]');
    const toggleBtn = document.querySelector<HTMLElement>('[data-testid="calendar-capture-toggle"]');
    const previousFocus = document.activeElement;
    const place = (): void => {
      if (expanded) {
        const size = panel.getBoundingClientRect();
        const edge = 16;
        const left = Math.max(edge, Math.round((window.innerWidth - size.width) / 2));
        const top = Math.max(edge, Math.round((window.innerHeight - size.height) / 2));
        panel.style.maxBlockSize = `${Math.max(240, window.innerHeight - edge * 2)}px`;
        panel.style.top = `${top}px`;
        panel.style.left = `${left}px`;
        return;
      }
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const padding = Number.parseFloat(getComputedStyle(panel).paddingLeft) || 12;
      const roomAbove = Math.max(0, rect.top - padding - padding);
      const roomBelow = Math.max(0, window.innerHeight - rect.bottom - padding - padding);
      const availableHeight = Math.max(roomAbove, roomBelow, Math.min(window.innerHeight - padding * 2, 320));
      panel.style.maxBlockSize = `${availableHeight}px`;
      const size = panel.getBoundingClientRect();
      const pos = placeAnchoredPanel(rect, size,
        { width: window.innerWidth, height: window.innerHeight },
        { gap: padding, edge: padding });
      panel.style.top = `${pos.top}px`;
      panel.style.left = `${pos.left}px`;
    };
    place();
    panel.querySelector<HTMLInputElement>('[data-testid="capture-input"], input, textarea')?.focus();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place);
    observer?.observe(panel);
    const dismiss = (event: PointerEvent): void => {
      if (askingRef.current) return;
      if (!(event.target instanceof Node) || panel.contains(event.target) || toggleBtn?.contains(event.target)) return;
      if (event.target instanceof Element) {
        const cell = event.target.closest<HTMLElement>('[data-testid^="calendar-cell-"]');
        if (cell !== null) {
          const clickedDate = cell.getAttribute('data-testid')?.replace('calendar-cell-', '');
          if (clickedDate !== undefined && clickedDate !== date && !isFormDirty()) return;
        }
        if (
          event.target.closest('[data-testid^="calendar-board-day-slot-"]') ||
          event.target.closest('[data-testid^="calendar-multiday-slot-"]')
        ) {
          return;
        }
      }
      requestDismiss('scrim');
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      if (askingRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      requestDismiss('escape');
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape, true);
    document.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      observer?.disconnect();
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      if (trigger?.isConnected) trigger.focus();
      else if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [date, time, expanded, onClose, requestDismiss, isFormDirty]);

  const handleSaveClick = (): void => {
    const submitBtn = panelRef.current?.querySelector<HTMLButtonElement>('[data-testid="capture-submit"]');
    if (submitBtn) {
      submitBtn.click();
      return;
    }
    const input = panelRef.current?.querySelector<HTMLInputElement>('[data-testid="capture-input"]');
    if (input) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
  };

  const handleSubmitted = useCallback(() => {
    setNote('');
    setPriority(0);
  }, []);

  const priorityToneClass =
    priority === 3
      ? 'ht-content__calendar-capture-priority--high'
      : priority === 2
        ? 'ht-content__calendar-capture-priority--medium'
        : priority === 1
          ? 'ht-content__calendar-capture-priority--low'
          : '';

  return createPortal(
    <>
      <div
        ref={panelRef}
        className={`ht-content__calendar-capture${expanded ? ' ht-content__calendar-capture--expanded' : ''}`}
        data-testid="calendar-capture"
        role="dialog"
        aria-label={title}
      >
        <div className="ht-content__calendar-capture-heading">
          <div className="ht-content__calendar-capture-meta">
            <span className="ht-content__calendar-capture-date ht-type-row-title">
              <Calendar size={ICON_SIZE.xs} aria-hidden="true" />
              {title}
            </span>
            {time !== undefined ? (
              <span className="ht-type-caption" data-testid="calendar-capture-slot-time">
                <Clock size={ICON_SIZE.xs} aria-hidden="true" />
                {time}
              </span>
            ) : (
              <span className="ht-content__calendar-capture-allday ht-type-caption">
                {t('web.calendar.capture.allDay')}
              </span>
            )}
          </div>
          <div className="ht-content__calendar-capture-tools">
            <button
              type="button"
              className={`ht-content__calendar-capture-icon-btn ${priorityToneClass}`.trim()}
              aria-label={t('web.calendar.capture.priorityAria')}
              data-testid="calendar-capture-priority"
              data-priority={String(priority)}
              onClick={cyclePriority}
            >
              <Flag size={ICON_SIZE.sm} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ht-content__calendar-capture-icon-btn"
              aria-label={expanded ? t('web.calendar.capture.collapse') : t('web.calendar.capture.expand')}
              data-testid="calendar-capture-expand"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <Minimize2 size={ICON_SIZE.sm} aria-hidden="true" />
              ) : (
                <Maximize2 size={ICON_SIZE.sm} aria-hidden="true" />
              )}
            </button>
            <Button
              tone="ghost"
              size="sm"
              aria-label={t('web.calendar.capture.close')}
              onClick={() => requestDismiss('escape')}
              leadingIcon={<X size={ICON_SIZE.sm} aria-hidden="true" />}
            />
          </div>
        </div>

        <div className="ht-content__calendar-capture-body">
          <CaptureComposer
            anchorDate={date}
            anchorTime={time}
            destination={destination}
            extraNote={note}
            overridePriority={priority}
            onSubmitted={handleSubmitted}
            inlineDuePanel
          />
          <textarea
            className="ht-content__calendar-capture-note"
            data-testid="calendar-capture-note"
            aria-label={t('web.calendar.capture.notesPlaceholder')}
            placeholder={t('web.calendar.capture.notesPlaceholder')}
            rows={expanded ? 5 : 3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>

        <div className="ht-content__calendar-capture-footer">
          <div className="ht-content__calendar-capture-list">
            <FolderInput size={ICON_SIZE.xs} aria-hidden="true" />
            <select
              aria-label={t('web.calendar.capture.listAria')}
              data-testid="calendar-capture-project"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              <option value="">{t('web.shell.nav.inbox')}</option>
              {activeProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </div>
          <div className="ht-content__calendar-capture-actions">
            <Button
              tone="ghost"
              size="sm"
              data-testid="calendar-capture-cancel"
              onClick={() => requestDismiss('escape')}
            >
              {t('web.calendar.capture.cancel')}
            </Button>
            <Button
              tone="primary"
              size="sm"
              data-testid="calendar-capture-save"
              onClick={handleSaveClick}
            >
              {t('web.calendar.capture.save')}
            </Button>
          </div>
        </div>
      </div>
      {guard}
    </>,
    document.body,
  );
}

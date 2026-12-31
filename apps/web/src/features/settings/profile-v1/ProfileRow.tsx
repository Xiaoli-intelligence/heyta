import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import './ProfileRow.css';

/** 个人资料 1.0.0。值始终由宿主提供，收起编辑区不会撤销已提交的请求。 */
type ProfileRowProps = {
  label: string;
  value?: ReactNode;
  icon?: ReactNode;
  testId?: string;
  triggerId?: string;
  busy?: boolean;
  feedback?: ReactNode;
} & (
  | { onActivate?: () => void; expanded?: never; children?: never; onClose?: never }
  | { onActivate: () => void; expanded: boolean; children: ReactNode; onClose: () => void }
);

export function ProfileRow(props: ProfileRowProps) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const { expanded, onActivate, onClose, busy, label, value, icon } = props;

  useLayoutEffect(() => {
    if (expanded) {
      editor.current?.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), button:not(:disabled)',
      )?.focus();
    } else if (wasOpen.current) {
      trigger.current?.focus({ preventScroll: true });
    }
    wasOpen.current = !!expanded;
  }, [expanded]);

  const content = <>
    <span className="pk-profile-label">{label}</span>
    <span className="pk-profile-value">{value}</span>
    {onActivate && <span className="pk-profile-icon" aria-hidden="true">{icon}</span>}
  </>;

  return (
    <div className="pk-profile" data-testid={props.testId} data-escape-scope={expanded ? 'editor' : undefined} onKeyDown={(event) => {
      if (!expanded || event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onClose();
    }}>
      {onActivate ? (
        <button type="button" ref={trigger} className="pk-profile-line" data-testid={props.triggerId}
          aria-expanded={expanded} aria-controls={expanded ? id : undefined} aria-disabled={busy}
          onClick={() => {
            if (!busy) (expanded ? onClose : onActivate)();
          }}>
          {content}
        </button>
      ) : <div className="pk-profile-line">{content}</div>}
      {expanded && <div id={id} ref={editor} className="pk-profile-editor">{props.children}</div>}
      {props.feedback}
    </div>
  );
}

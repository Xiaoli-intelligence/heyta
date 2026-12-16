import type { ReactNode, RefObject } from 'react';
import { X } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { Button, IconButton } from '../../components/hta/index.js';
import { FormField } from '../form/FormField.js';
import { useDirtyDismissGuard } from '../form/useDirtyDismissGuard.js';
import { WebModalShell } from './WebModalShell.js';
import './creation-dialog.css';

interface CreationDialogProps {
  id: string;
  title: string;
  name: string;
  nameRef: RefObject<HTMLInputElement | null>;
  nameLabel: string;
  nameIcon: ReactNode;
  onNameChange: (name: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  submitLabel: string;
  dirty: boolean;
  busy?: boolean;
  valid?: boolean;
  error: string;
  expanded?: boolean;
  overlayClass?: string;
  submitTestId?: string;
  preview?: ReactNode;
  children: ReactNode;
}

/** 命名并保存一个对象。业务字段、预览与写入仍由调用方决定。 */
export function CreationDialog({
  id, title, name, nameRef, nameLabel, nameIcon, onNameChange, onClose, onSubmit,
  submitLabel, dirty, busy = false, valid = true, error, expanded, overlayClass,
  submitTestId, preview, children,
}: CreationDialogProps): React.JSX.Element {
  const { t } = useI18n();
  const { requestDismiss, guard } = useDirtyDismissGuard({
    overlay: 'modal-dirty-form',
    isDirty: () => dirty,
    onDismiss: onClose,
  });
  const cancel = () => requestDismiss('escape');
  const canSubmit = !busy && valid && name.trim() !== '';
  return (
    <WebModalShell
      overlayClass={`ht-create ${overlayClass ?? ''}`}
      dialogClass={expanded ? 'ht-create__panel ht-create__panel--expanded' : 'ht-create__panel'}
      labelledBy={`ht-${id}-title`}
      policy="modal-dirty-form"
      testId={`${id}-dialog`}
      busy={busy}
      initialFocusRef={nameRef}
      onCancel={onClose}
      onDismissAttempt={(via) => requestDismiss(via)}
      overlayChildren={guard}
    >
      <header className="ht-create__header">
        <h2 id={`ht-${id}-title`} className="ht-type-section-title">{title}</h2>
        <IconButton label={t('web.categories.create.close')} size="sm"
          icon={<X size={ICON_SIZE.sm} aria-hidden="true" />} disabled={busy} onClick={cancel} />
      </header>
      <form className="ht-create__form" data-testid={`${id}-form`}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit) onSubmit();
        }}>
        <div className="ht-create__body">
          <div className="ht-create__name">
            <FormField id={`ht-${id}-name`} label={nameLabel} required error={error}>
              {(field) => (
                <div className="ht-create__input">
                  <span aria-hidden="true">{nameIcon}</span>
                  <input {...field} ref={nameRef} value={name} placeholder={nameLabel}
                    onChange={(event) => onNameChange(event.target.value)} disabled={busy} />
                </div>
              )}
            </FormField>
          </div>
          {children}
        </div>
        <footer className="ht-create__footer">
          {preview}
          <div className="ht-create__actions">
            <Button tone="ghost" disabled={busy} onClick={cancel}>{t('web.categories.create.cancel')}</Button>
            <Button type="submit" tone="primary" disabled={!canSubmit} data-testid={submitTestId}>
              {submitLabel}
            </Button>
          </div>
        </footer>
      </form>
    </WebModalShell>
  );
}

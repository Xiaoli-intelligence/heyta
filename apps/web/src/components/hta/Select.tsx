import { useCallback, useId, useState } from 'react';

import * as RS from '@radix-ui/react-select';
import { ICON_SIZE } from '@heyta/design-system';
import { Check, ChevronDown } from 'lucide-react';

import { FormField, type FormFieldLayout } from '../../lib/form/FormField.js';
import './hta.css';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

export interface SelectProps {
  readonly id?: string;
  readonly label: string;
  /** 仅在已有组标题的紧凑工具区隐藏可见标签，仍为触发器提供可访问名称。 */
  readonly hideLabel?: boolean;
  readonly layout?: FormFieldLayout;
  readonly hint?: string;
  readonly error?: string;
  readonly required?: boolean;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly name?: string;
  readonly testID?: string;
}

/**
 * Select：`@radix-ui/react-select`（无障碍下拉，弹层白卡）+ `FormField` 标签。
 * 保留原 props 接口与 testID；Trigger 复用 `.ht-input-field__select` 以维持高度/外观统一。
 */
export function Select({
  id,
  label,
  hideLabel = false,
  layout = 'stacked',
  hint,
  error,
  required = false,
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
  name,
  testID,
}: SelectProps): React.JSX.Element {
  // showModal() 会让原生 dialog 外的节点不可交互，包括默认挂在 body 的菜单。
  const [container, setContainer] = useState<HTMLDialogElement | null>(null);
  const bindTrigger = useCallback((node: HTMLButtonElement | null) => {
    if (node) setContainer(node.closest('dialog'));
  }, []);
  const autoId = useId();
  const fieldId = id ?? autoId;

  const compact = hideLabel && !error && !hint;
  const control = (describedBy?: string) => (
    <RS.Root value={value} onValueChange={onChange} disabled={disabled} name={name} required={required}>
      <RS.Trigger
        ref={bindTrigger}
        id={fieldId}
        className="ht-input-field__select hta-select__trigger"
        aria-label={hideLabel ? label : undefined}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy}
        data-testid={compact ? testID : undefined}
      >
        <RS.Value placeholder={placeholder ?? ''} />
        <RS.Icon className="hta-select__icon">
          <ChevronDown size={ICON_SIZE.xs} aria-hidden="true" />
        </RS.Icon>
      </RS.Trigger>
      <RS.Portal container={container}>
        <RS.Content className="hta-select__content" position="popper" align="start"
          onEscapeKeyDown={event => event.stopPropagation()}>
          <RS.Viewport>
            {options.map(option => (
              <RS.Item key={option.value} value={option.value} disabled={option.disabled === true}
                className="hta-select__item">
                <RS.ItemText>{option.label}</RS.ItemText>
                <RS.ItemIndicator className="hta-select__check">
                  <Check size={ICON_SIZE.xs} aria-hidden="true" />
                </RS.ItemIndicator>
              </RS.Item>
            ))}
          </RS.Viewport>
        </RS.Content>
      </RS.Portal>
    </RS.Root>
  );
  if (compact) return control();
  return (
    <FormField id={fieldId} testID={testID} label={label} layout={layout} hint={hint} error={error} required={required}>
      {field => control(field['aria-describedby'])}
    </FormField>
  );
}

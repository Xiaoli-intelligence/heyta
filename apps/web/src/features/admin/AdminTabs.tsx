import { useId, type ReactNode } from 'react';
import { useI18n, type MessageKey } from '@heyta/i18n/provider';

import { onTabRovingKeyDown } from '../../lib/tab-roving.js';

/** 方向键只移动焦点，确认后再切换面板、加载数据。单页分区省去标签栏。 */
export function AdminTabs<K extends string>({
  label, items, value, onChange, children, variant = 'section',
}: {
  label: string;
  items: readonly { key: K; labelKey: MessageKey }[];
  value: K;
  onChange: (key: K) => void;
  children: ReactNode;
  variant?: 'console' | 'embedded' | 'section';
}): React.JSX.Element {
  const id = useId();
  const { t } = useI18n();
  if (items.length < 2) return <>{children}</>;
  const tabClass = variant === 'embedded' ? 'ht-settings__admin-tab' : 'hta-subtab';
  const listClass = variant === 'section' ? 'hta-subtabs'
    : variant === 'embedded' ? 'ht-settings__admin-tabs' : 'hta-topbar-tabs';
  return (
    <>
      <div
        className={listClass}
        role="tablist"
        aria-label={label}
        onKeyDown={(event) => onTabRovingKeyDown(event, 'horizontal')}
      >
        {items.map(({ key, labelKey }) => (
          <button
            key={key}
            id={id + '-' + key}
            type="button"
            role="tab"
            aria-controls={id}
            aria-selected={key === value}
            tabIndex={key === value ? 0 : -1}
            className={key === value ? tabClass + ' ' + tabClass + '--active' : tabClass}
            onClick={() => onChange(key)}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>
      <div
        id={id}
        role="tabpanel"
        aria-labelledby={id + '-' + value}
        className={variant === 'section' ? 'hta-sheet-form' : 'ht-settings__console-body'}
      >
        {children}
      </div>
    </>
  );
}

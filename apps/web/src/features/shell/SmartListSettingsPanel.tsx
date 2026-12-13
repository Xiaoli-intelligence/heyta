/**
 * 智能清单设置（#18）
 * ===================
 *
 * 对标滴答清单桌面设置「智能清单」：
 *   1. 三张分组圆角卡（智能视图 / 标签与筛选 / 归档与回收），不写任何冗余说明句（AGENTS §0.2）；
 *   2. 每行前导语义图标 + 名称，右侧三态下拉菜单（「有内容时显示」「显示」「隐藏」+ 选中勾）；
 *   3. 选择立刻落盘并实时驱动左侧栏显隐（由 `@heyta/domain` 的 `smart-list.ts` 唯一裁决）。
 */

import { useRef, useState } from 'react';
import {
  CalendarDays,
  CalendarRange,
  CheckSquare,
  ChevronsUpDown,
  Inbox,
  ListFilter,
  Sunrise,
  Tag,
  Trash2,
  UserCheck,
  XSquare,
  type LucideIcon,
} from 'lucide-react';

import {
  SMART_LIST_GROUPS,
  groupSmartListEntries,
  type SmartListConfig,
  type SmartListEntry,
  type SmartListGroup,
  type SmartListKey,
  type SmartListVisibility,
} from '@heyta/domain';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n';

import { AnchoredMenu, MenuItem } from '../../lib/menu/AnchoredMenu.js';

const LABEL: Readonly<Record<SmartListKey, MessageKey>> = {
  today: 'web.shell.nav.today',
  tomorrow: 'web.shell.nav.tomorrow',
  next7Days: 'web.shell.nav.next7Days',
  assignedToMe: 'web.shell.nav.assignedToMe',
  all: 'web.shell.nav.inbox',
  tags: 'web.tags.heading',
  filters: 'web.shell.nav.filters',
  completed: 'web.shell.nav.completed',
  abandoned: 'web.shell.nav.abandoned',
  trash: 'web.trash.nav',
};

const ICON: Readonly<Record<SmartListKey, LucideIcon>> = {
  today: CalendarDays,
  tomorrow: Sunrise,
  next7Days: CalendarRange,
  assignedToMe: UserCheck,
  all: Inbox,
  tags: Tag,
  filters: ListFilter,
  completed: CheckSquare,
  abandoned: XSquare,
  trash: Trash2,
};

const GROUP_LABEL: Readonly<Record<SmartListGroup, MessageKey>> = {
  primary: 'web.settings.smartList.group.primary',
  sections: 'web.settings.smartList.group.sections',
  archive: 'web.settings.smartList.group.archive',
};

/** 菜单顺序与桌面基准一致：有内容时显示 → 显示 → 隐藏。 */
const VISIBILITY_MENU_ORDER: readonly SmartListVisibility[] = [
  'showIfNotEmpty',
  'show',
  'hidden',
];

const VISIBILITY_LABEL: Readonly<Record<SmartListVisibility, MessageKey>> = {
  show: 'web.settings.smartList.visibility.show',
  showIfNotEmpty: 'web.settings.smartList.visibility.showIfNotEmpty',
  hidden: 'web.settings.smartList.visibility.hidden',
};

function SmartListVisibilityRow({
  entry,
  onSetVisibility,
}: {
  readonly entry: SmartListEntry;
  readonly onSetVisibility: (key: SmartListKey, visibility: SmartListVisibility) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const EntryIcon = ICON[entry.key];
  const rowLabel = t(LABEL[entry.key]);
  const currentText = t(VISIBILITY_LABEL[entry.visibility]);

  return (
    <div className="ht-settings__preference-row" data-testid={`smart-list-row-${entry.key}`}>
      <div className="ht-settings__preference-label ht-settings__smart-label">
        <EntryIcon size={ICON_SIZE.sm} aria-hidden="true" />
        <h3 className="ht-settings__h3 ht-type-row-title">{rowLabel}</h3>
      </div>
      <button
        ref={triggerRef}
        type="button"
        className="ht-settings__smart-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${rowLabel} — ${currentText}`}
        data-testid={`smart-list-visibility-${entry.key}`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="ht-settings__smart-trigger-text">{currentText}</span>
        <ChevronsUpDown size={ICON_SIZE.xs} aria-hidden="true" />
      </button>
      <AnchoredMenu
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
        label={rowLabel}
        align="end"
        testID={`smart-list-menu-${entry.key}`}
      >
        {VISIBILITY_MENU_ORDER.map((option) => (
          <MenuItem
            key={option}
            checked={entry.visibility === option}
            testID={`smart-list-option-${entry.key}-${option}`}
            onSelect={() => onSetVisibility(entry.key, option)}
          >
            {t(VISIBILITY_LABEL[option])}
          </MenuItem>
        ))}
      </AnchoredMenu>
    </div>
  );
}

export function SmartListSettingsPanel({
  config,
  onSetVisibility,
}: {
  readonly config: SmartListConfig;
  readonly onSetVisibility: (key: SmartListKey, visibility: SmartListVisibility) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const grouped = groupSmartListEntries(config);

  return (
    <div
      className="ht-settings ht-settings--cards ht-settings--smart-lists"
      data-testid="smart-list-settings"
    >
      {SMART_LIST_GROUPS.map((group) => {
        const entries = grouped[group];
        if (entries.length === 0) return null;
        return (
          <div
            key={group}
            className="ht-settings__smart-card ht-settings__rows"
            role="group"
            aria-label={t(GROUP_LABEL[group])}
            data-testid={`smart-list-group-${group}`}
          >
            {entries.map((entry) => (
              <SmartListVisibilityRow
                key={entry.key}
                entry={entry}
                onSetVisibility={onSetVisibility}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

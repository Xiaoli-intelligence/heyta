/**
 * 功能模块（设置 → 功能模块）
 * ===========================
 *
 * 对标滴答清单桌面设置「功能模块」：两列可视化示意图模块卡 + 即时开关 + 子设置直达。
 *
 * ## 两个硬性不变量
 *
 * 1. **开关立刻生效、立刻落盘**，无保存按钮，关掉只从左侧导航收起，数据零丢失。
 * 2. **零内联说明文字**（AGENTS §0.2 / `check:settings-no-prose`）：
 *    不写任何副标题或描述句 —— 每个模块是什么，由卡片内微缩界面骨架图直观看见；
 *    节标题由左侧设置导航唯一指出，内容面不重复渲染 `<h2>`（`settings-sheet-ia`）。
 */

import { cssVar } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n';

import { SHELL_MODULES, type ShellModuleKey } from './modules.js';

const MODULE_SUB_SETTINGS: Partial<Readonly<Record<ShellModuleKey, MessageKey>>> = {
  calendar: 'web.shell.modules.calendar.settings',
  focus: 'web.shell.modules.focus.settings',
  habits: 'web.shell.modules.habits.settings',
};

function ModuleSchematic({ moduleKey }: { readonly moduleKey: ShellModuleKey }): React.JSX.Element {
  const surface = cssVar('color.surface');
  const sunken = cssVar('color.surface-sunken');
  const border = cssVar('color.border');
  const borderSubtle = cssVar('color.border-subtle');
  const primary = cssVar('color.primary');
  const primarySubtle = cssVar('color.primary-subtle');
  const onPrimary = cssVar('color.on-primary');
  const warning = cssVar('color.warning');
  const warningSubtle = cssVar('color.warning-subtle');
  const success = cssVar('color.success');
  const successSubtle = cssVar('color.success-subtle');
  const danger = cssVar('color.danger');
  const dangerSubtle = cssVar('color.danger-subtle');
  const fg = cssVar('color.foreground');
  const muted = cssVar('color.foreground-muted');

  switch (moduleKey) {
    case 'calendar':
      return (
        <svg className="ht-settings__module-svg" viewBox="0 0 240 124" fill="none" aria-hidden="true">
          <rect x="14" y="14" width="218" height="106" rx="8" fill={surface} stroke={borderSubtle} />
          <rect x="24" y="22" width="34" height="7" rx="3" fill={primarySubtle} />
          <line x1="14" y1="36" x2="232" y2="36" stroke={borderSubtle} />
          <line x1="14" y1="65" x2="232" y2="65" stroke={borderSubtle} />
          <line x1="14" y1="94" x2="232" y2="94" stroke={borderSubtle} />
          <line x1="58" y1="36" x2="58" y2="120" stroke={borderSubtle} />
          <line x1="102" y1="36" x2="102" y2="120" stroke={borderSubtle} />
          <line x1="146" y1="36" x2="146" y2="120" stroke={borderSubtle} />
          <line x1="190" y1="36" x2="190" y2="120" stroke={borderSubtle} />
          <rect x="18" y="45" width="36" height="5" rx="2.5" fill={warningSubtle} />
          <rect x="62" y="45" width="78" height="5" rx="2.5" fill={primarySubtle} />
          <rect x="150" y="45" width="36" height="5" rx="2.5" fill={dangerSubtle} />
          <rect x="194" y="45" width="32" height="5" rx="2.5" fill={warningSubtle} />
          <circle cx="23" cy="73" r="4" fill={primary} />
          <rect x="62" y="75" width="36" height="5" rx="2.5" fill={primarySubtle} />
          <rect x="62" y="83" width="36" height="5" rx="2.5" fill={warningSubtle} />
          <rect x="106" y="75" width="36" height="5" rx="2.5" fill={dangerSubtle} />
          <rect x="150" y="75" width="36" height="5" rx="2.5" fill={primarySubtle} />
          <rect x="18" y="103" width="36" height="5" rx="2.5" fill={primarySubtle} />
          <rect x="18" y="110" width="36" height="5" rx="2.5" fill={dangerSubtle} />
          <rect x="106" y="103" width="36" height="5" rx="2.5" fill={primarySubtle} />
          <rect x="150" y="103" width="36" height="5" rx="2.5" fill={warningSubtle} />
        </svg>
      );
    case 'quadrant':
      return (
        <svg className="ht-settings__module-svg" viewBox="0 0 240 124" fill="none" aria-hidden="true">
          <rect x="14" y="14" width="218" height="106" rx="8" fill={surface} stroke={borderSubtle} />
          <rect x="24" y="21" width="28" height="6" rx="3" fill={primarySubtle} />
          <rect x="24" y="33" width="96" height="39" rx="6" fill={sunken} />
          <circle cx="33" cy="42" r="3" fill={danger} />
          <rect x="40" y="40" width="36" height="4" rx="2" fill={dangerSubtle} />
          <rect x="30" y="50" width="5" height="5" rx="1" stroke={danger} />
          <rect x="40" y="51" width="56" height="3.5" rx="1.75" fill={border} />
          <rect x="30" y="59" width="5" height="5" rx="1" stroke={danger} />
          <rect x="40" y="60" width="44" height="3.5" rx="1.75" fill={border} />
          <rect x="126" y="33" width="96" height="39" rx="6" fill={sunken} />
          <circle cx="135" cy="42" r="3" fill={warning} />
          <rect x="142" y="40" width="36" height="4" rx="2" fill={warningSubtle} />
          <rect x="132" y="50" width="5" height="5" rx="1" stroke={warning} />
          <rect x="142" y="51" width="54" height="3.5" rx="1.75" fill={border} />
          <rect x="132" y="59" width="5" height="5" rx="1" stroke={warning} />
          <rect x="142" y="60" width="40" height="3.5" rx="1.75" fill={border} />
          <rect x="24" y="77" width="96" height="37" rx="6" fill={sunken} />
          <circle cx="33" cy="86" r="3" fill={primary} />
          <rect x="40" y="84" width="36" height="4" rx="2" fill={primarySubtle} />
          <rect x="30" y="94" width="5" height="5" rx="1" stroke={primary} />
          <rect x="40" y="95" width="52" height="3.5" rx="1.75" fill={border} />
          <rect x="126" y="77" width="96" height="37" rx="6" fill={sunken} />
          <circle cx="135" cy="86" r="3" fill={success} />
          <rect x="142" y="84" width="36" height="4" rx="2" fill={successSubtle} />
          <rect x="132" y="94" width="5" height="5" rx="1" stroke={success} />
          <rect x="142" y="95" width="48" height="3.5" rx="1.75" fill={border} />
        </svg>
      );
    case 'kanban':
      return (
        <svg className="ht-settings__module-svg" viewBox="0 0 240 124" fill="none" aria-hidden="true">
          <rect x="14" y="14" width="218" height="106" rx="8" fill={surface} stroke={borderSubtle} />
          <rect x="24" y="24" width="60" height="88" rx="6" fill={sunken} />
          <rect x="30" y="31" width="28" height="5" rx="2.5" fill={primarySubtle} />
          <rect x="30" y="42" width="48" height="22" rx="4" fill={surface} stroke={borderSubtle} />
          <rect x="35" y="48" width="34" height="4" rx="2" fill={border} />
          <rect x="35" y="55" width="22" height="3" rx="1.5" fill={primarySubtle} />
          <rect x="30" y="69" width="48" height="22" rx="4" fill={surface} stroke={borderSubtle} />
          <rect x="35" y="75" width="38" height="4" rx="2" fill={border} />
          <rect x="92" y="24" width="60" height="88" rx="6" fill={sunken} />
          <rect x="98" y="31" width="28" height="5" rx="2.5" fill={warningSubtle} />
          <rect x="98" y="42" width="48" height="26" rx="4" fill={surface} stroke={borderSubtle} />
          <rect x="103" y="49" width="36" height="4" rx="2" fill={border} />
          <rect x="103" y="57" width="26" height="3" rx="1.5" fill={warningSubtle} />
          <rect x="160" y="24" width="60" height="88" rx="6" fill={sunken} />
          <rect x="166" y="31" width="28" height="5" rx="2.5" fill={successSubtle} />
          <rect x="166" y="42" width="48" height="22" rx="4" fill={surface} stroke={borderSubtle} />
          <rect x="171" y="48" width="32" height="4" rx="2" fill={border} />
        </svg>
      );
    case 'habits':
      return (
        <svg className="ht-settings__module-svg" viewBox="0 0 240 124" fill="none" aria-hidden="true">
          <rect x="14" y="14" width="218" height="106" rx="8" fill={surface} stroke={borderSubtle} />
          <rect x="24" y="22" width="24" height="6" rx="3" fill={primarySubtle} />
          <circle cx="32" cy="46" r="6" fill={primarySubtle} />
          <rect x="44" y="44" width="46" height="4" rx="2" fill={border} />
          <circle cx="116" cy="46" r="4.5" fill={primary} />
          <circle cx="130" cy="46" r="4.5" fill={primary} />
          <circle cx="144" cy="46" r="4.5" fill={primary} />
          <circle cx="158" cy="46" r="4.5" stroke={border} />
          <circle cx="32" cy="68" r="6" fill={warningSubtle} />
          <rect x="44" y="66" width="54" height="4" rx="2" fill={border} />
          <circle cx="116" cy="68" r="4.5" stroke={border} />
          <circle cx="130" cy="68" r="4.5" fill={primary} />
          <circle cx="144" cy="68" r="4.5" fill={primary} />
          <circle cx="158" cy="68" r="4.5" stroke={border} />
          <circle cx="32" cy="90" r="6" fill={successSubtle} />
          <rect x="44" y="88" width="40" height="4" rx="2" fill={border} />
          <circle cx="116" cy="90" r="4.5" fill={primary} />
          <circle cx="130" cy="90" r="4.5" fill={primary} />
          <circle cx="144" cy="90" r="4.5" fill={primary} />
          <circle cx="158" cy="90" r="4.5" fill={primary} />
          <rect x="178" y="26" width="44" height="38" rx="5" fill={sunken} />
          <rect x="178" y="70" width="44" height="38" rx="5" fill={sunken} />
        </svg>
      );
    case 'timeline':
      return (
        <svg className="ht-settings__module-svg" viewBox="0 0 240 124" fill="none" aria-hidden="true">
          <rect x="14" y="14" width="218" height="106" rx="8" fill={surface} stroke={borderSubtle} />
          <line x1="68" y1="22" x2="68" y2="114" stroke={borderSubtle} />
          <line x1="118" y1="22" x2="118" y2="114" stroke={borderSubtle} />
          <line x1="168" y1="22" x2="168" y2="114" stroke={borderSubtle} />
          <rect x="24" y="38" width="32" height="5" rx="2.5" fill={border} />
          <rect x="68" y="35" width="76" height="11" rx="5.5" fill={primarySubtle} stroke={primary} />
          <rect x="24" y="64" width="26" height="5" rx="2.5" fill={border} />
          <rect x="104" y="61" width="84" height="11" rx="5.5" fill={warningSubtle} stroke={warning} />
          <rect x="24" y="90" width="36" height="5" rx="2.5" fill={border} />
          <rect x="134" y="87" width="82" height="11" rx="5.5" fill={successSubtle} stroke={success} />
        </svg>
      );
    case 'focus':
      return (
        <svg className="ht-settings__module-svg" viewBox="0 0 240 124" fill="none" aria-hidden="true">
          <rect x="14" y="14" width="218" height="106" rx="8" fill={surface} stroke={borderSubtle} />
          <rect x="24" y="22" width="24" height="6" rx="3" fill={primarySubtle} />
          <circle cx="88" cy="67" r="30" stroke={sunken} strokeWidth="4" />
          <path d="M88 37 A30 30 0 1 1 64 85" stroke={primary} strokeWidth="4" strokeLinecap="round" />
          <text x="88" y="71" textAnchor="middle" fill={fg} fontSize="11" fontWeight="600">
            25:00
          </text>
          <rect x="73" y="103" width="30" height="10" rx="5" fill={primary} />
          <polygon points="86,105.5 86,110.5 91,108" fill={onPrimary} />
          <line x1="150" y1="22" x2="150" y2="114" stroke={borderSubtle} />
          <rect x="160" y="30" width="28" height="22" rx="4" fill={sunken} />
          <rect x="194" y="30" width="28" height="22" rx="4" fill={sunken} />
          <rect x="160" y="58" width="28" height="22" rx="4" fill={sunken} />
          <rect x="194" y="58" width="28" height="22" rx="4" fill={sunken} />
          <rect x="160" y="90" width="54" height="4" rx="2" fill={border} />
          <rect x="160" y="99" width="40" height="4" rx="2" fill={borderSubtle} />
        </svg>
      );
    case 'growth':
      return (
        <svg className="ht-settings__module-svg" viewBox="0 0 240 124" fill="none" aria-hidden="true">
          <rect x="14" y="14" width="218" height="106" rx="8" fill={surface} stroke={borderSubtle} />
          <rect x="26" y="26" width="90" height="36" rx="6" fill={sunken} />
          <circle cx="40" cy="44" r="6" fill={primary} />
          <rect x="52" y="39" width="48" height="4" rx="2" fill={border} />
          <rect x="52" y="47" width="32" height="4" rx="2" fill={primarySubtle} />
          <rect x="126" y="26" width="92" height="36" rx="6" fill={sunken} />
          <circle cx="140" cy="44" r="6" fill={success} />
          <rect x="152" y="39" width="48" height="4" rx="2" fill={border} />
          <rect x="152" y="47" width="36" height="4" rx="2" fill={successSubtle} />
          <rect x="34" y="92" width="16" height="16" rx="3" fill={primarySubtle} />
          <rect x="62" y="82" width="16" height="26" rx="3" fill={primarySubtle} />
          <rect x="90" y="76" width="16" height="32" rx="3" fill={primary} />
          <rect x="118" y="85" width="16" height="23" rx="3" fill={primarySubtle} />
          <rect x="146" y="70" width="16" height="38" rx="3" fill={success} />
          <rect x="174" y="78" width="16" height="30" rx="3" fill={primarySubtle} />
        </svg>
      );
    case 'notes':
      return (
        <svg className="ht-settings__module-svg" viewBox="0 0 240 124" fill="none" aria-hidden="true">
          <rect x="14" y="14" width="218" height="106" rx="8" fill={surface} stroke={borderSubtle} />
          <rect x="26" y="26" width="92" height="40" rx="6" fill={warningSubtle} />
          <rect x="34" y="35" width="48" height="4.5" rx="2.25" fill={warning} />
          <rect x="34" y="45" width="72" height="3.5" rx="1.75" fill={border} />
          <rect x="34" y="53" width="56" height="3.5" rx="1.75" fill={border} />
          <rect x="126" y="26" width="92" height="40" rx="6" fill={primarySubtle} />
          <rect x="134" y="35" width="42" height="4.5" rx="2.25" fill={primary} />
          <rect x="134" y="45" width="68" height="3.5" rx="1.75" fill={border} />
          <rect x="134" y="53" width="50" height="3.5" rx="1.75" fill={border} />
          <rect x="26" y="74" width="192" height="34" rx="6" fill={sunken} />
          <rect x="34" y="84" width="64" height="4" rx="2" fill={muted} />
          <rect x="34" y="94" width="128" height="3.5" rx="1.75" fill={border} />
        </svg>
      );
    case 'countdown':
      return (
        <svg className="ht-settings__module-svg" viewBox="0 0 240 124" fill="none" aria-hidden="true">
          <rect x="14" y="14" width="218" height="106" rx="8" fill={surface} stroke={borderSubtle} />
          <rect x="24" y="22" width="26" height="6" rx="3" fill={primarySubtle} />
          <rect x="26" y="38" width="56" height="70" rx="6" fill={sunken} />
          <circle cx="54" cy="52" r="6" fill={warningSubtle} />
          <text x="54" y="78" textAnchor="middle" fill={primary} fontSize="14" fontWeight="700">
            83
          </text>
          <rect x="38" y="88" width="32" height="4" rx="2" fill={border} />
          <rect x="94" y="38" width="56" height="70" rx="6" fill={sunken} />
          <circle cx="122" cy="52" r="6" fill={primarySubtle} />
          <text x="122" y="78" textAnchor="middle" fill={primary} fontSize="14" fontWeight="700">
            204
          </text>
          <rect x="106" y="88" width="32" height="4" rx="2" fill={border} />
          <rect x="162" y="38" width="56" height="70" rx="6" fill={sunken} />
          <circle cx="190" cy="52" r="6" fill={successSubtle} />
          <text x="190" y="78" textAnchor="middle" fill={primary} fontSize="14" fontWeight="700">
            210
          </text>
          <rect x="174" y="88" width="32" height="4" rx="2" fill={border} />
        </svg>
      );
  }
}

export function FeatureModulesPanel({
  enabled,
  onToggle,
  onOpenModuleSettings,
  testID = 'feature-modules',
}: {
  enabled: ReadonlySet<ShellModuleKey>;
  onToggle: (key: ShellModuleKey) => void;
  onOpenModuleSettings?: (key: ShellModuleKey) => void;
  testID?: string;
}): React.JSX.Element {
  const { t } = useI18n();

  return (
    <div className="ht-settings ht-settings--module-surface" data-testid={testID}>
      <div className="ht-settings__module-grid" data-testid={`${testID}-cards`}>
        {SHELL_MODULES.map((m) => {
          const isOn = enabled.has(m.key);
          const subSettingsKey = !isOn && m.key === 'focus' ? 'web.shell.modules.focus.enable'
            : !isOn && m.key === 'habits' ? 'web.shell.modules.habits.enable'
            : MODULE_SUB_SETTINGS[m.key];
          return (
            <article
              key={m.key}
              className="ht-settings__module-card"
              data-testid={`${testID}-card-${m.key}`}
              data-enabled={isOn ? 'true' : 'false'}
            >
              <div className="ht-settings__module-head">
                <h3 className="ht-settings__h3 ht-type-row-title">{t(m.labelKey)}</h3>
                <span className="ht-settings__switch-cell">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={t(m.labelKey)}
                    data-testid={`${testID}-${m.key}`}
                    checked={isOn}
                    onChange={() => {
                      onToggle(m.key);
                    }}
                  />
                </span>
              </div>
              <div className={`ht-settings__module-preview ht-settings__module-preview--${m.key}`}>
                <ModuleSchematic moduleKey={m.key} />
              </div>
              {subSettingsKey !== undefined && onOpenModuleSettings !== undefined ? (
                <div className="ht-settings__module-foot">
                  <button
                    type="button"
                    className="ht-settings__module-link"
                    data-testid={`${testID}-action-${m.key}`}
                    onClick={() => onOpenModuleSettings(m.key)}
                  >
                    {t(subSettingsKey)}
                  </button>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}

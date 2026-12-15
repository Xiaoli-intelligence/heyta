import { useState, type ReactNode } from 'react';
import {
  ACCENTS, CORNERS, WEB_FAMILIES, FONT_SCALES, LEADING, ROW_DENSITIES, SURFACES,
  accentSeed, appearanceTokens, isAccentHex,
  type AppearanceLibrary, type ThemeName,
} from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { useAppearanceLibrary } from '@heyta/ui';

function Choices<T extends string>({ label, values, current, onChange, text, group, sample, children }: {
  label: string;
  values: readonly T[];
  current: string;
  onChange: (value: T) => void;
  text: (value: T) => string;
  group: string;
  sample?: (value: T) => ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="ht-settings__preference-row">
      <h3 className="ht-settings__h3 ht-type-row-title">{label}</h3>
      <div className="ht-settings__appearance-options" role="radiogroup" aria-label={label}>
        {values.map(value => (
          <label key={value} className="ht-settings__appearance-option ht-type-body-sm">
            <input type="radio" name={group} checked={current === value}
              data-testid={`${group}-${value}`} onChange={() => onChange(value)} />
            {sample?.(value)}
            <span>{text(value)}</span>
          </label>
        ))}
        {children}
      </div>
    </div>
  );
}

export function AppearanceSettings({ library, onChange, theme, failed }: {
  library: AppearanceLibrary;
  onChange: (next: AppearanceLibrary) => void;
  theme: ThemeName;
  failed: boolean;
}) {
  const { t } = useI18n();
  const editor = useAppearanceLibrary(library, onChange);
  const { current, apply, selected, name } = editor;
  const [custom, setCustom] = useState(isAccentHex(current.accent) ? current.accent : accentSeed('default', theme));
  const action = 'ht-settings__theme-toggle ht-type-body-sm';
  return (
    <>
      <div className="ht-settings__preference-row">
        <h3 className="ht-settings__h3 ht-type-row-title">{t('web.settings.display.library')}</h3>
        <div className="ht-settings__theme-actions">
          {library.saved.length > 0 && (
            <select aria-label={t('web.settings.display.library')} className={action} value={selected}
              onChange={event => editor.switchTo(event.target.value)}>
              <option value="">{t('web.settings.display.customize')}</option>
              {library.saved.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
            </select>
          )}
          {editor.modified && (
            <button type="button" className={action} onClick={() => editor.switchTo(selected)}>
              {t('web.settings.display.revert')}
            </button>
          )}
          {!editor.editing && (
            <button type="button" className={action} data-testid="appearance-edit"
              onClick={() => editor.edit(true)}>
              {t(selected ? 'web.settings.display.update' : 'web.settings.display.save')}
            </button>
          )}
          <button type="button" className={action} data-testid="appearance-reset"
            onClick={editor.reset}>{t('web.settings.display.reset')}</button>
        </div>
        {editor.editing && (
          <div className="ht-settings__theme-actions">
            <input className={action} autoFocus placeholder={t('web.settings.display.name')}
              aria-label={t('web.settings.display.name')} value={name} onChange={event => editor.setName(event.target.value)} />
            <button type="button" className={action} data-testid="appearance-save"
              disabled={!editor.canSave} onClick={() => editor.save(!selected)}>
              {t(selected ? 'web.settings.display.update' : 'web.settings.display.save')}
            </button>
            {selected && <>
              <button type="button" className={action} disabled={editor.duplicate || !editor.canSave}
                onClick={() => editor.save(true)}>{t('web.settings.display.copy')}</button>
              <button type="button" className={action} data-testid="appearance-remove"
                onClick={() => editor.confirming ? editor.remove() : editor.confirm(true)}>
                {t(editor.confirming ? 'web.settings.display.confirm' : 'web.settings.display.remove')}
              </button>
            </>}
            <button type="button" className={action} onClick={editor.cancel}>{t('web.settings.display.cancel')}</button>
            {editor.duplicate && !editor.canSave && <span role="alert">{t('web.settings.display.duplicate')}</span>}
          </div>
        )}
        {failed && <span role="alert">{t('web.settings.display.failed')}</span>}
      </div>
      <Choices label={t('web.settings.display.themePresetTitle')} group="theme-preset" values={SURFACES}
        current={current.preset} onChange={preset => apply({ preset })}
        text={preset => t(`web.settings.display.themePreset.${preset}`)}
        sample={preset => {
          const tokens = appearanceTokens({ ...current, preset }, theme);
          return <span aria-hidden="true" className="ht-settings__palette"
            style={{ background: tokens['color.background'], borderColor: tokens['color.border'] }}>
            <span style={{ background: tokens['color.surface'], color: tokens['color.foreground'] }} />
          </span>;
        }} />
      <Choices label={t('web.settings.display.accentTitle')} group="accent" values={ACCENTS}
        current={current.accent} onChange={accent => apply({ accent })}
        text={accent => t(`web.settings.display.accent.${accent}`)}
        sample={accent => <span aria-hidden="true" className="ht-settings__preset-swatch"
          style={{ background: accentSeed(accent, theme) }} />}>
        <div className="ht-settings__appearance-option ht-type-body-sm">
          <input type="radio" name="accent" aria-label={t('web.settings.display.custom')} checked={isAccentHex(current.accent)}
            onChange={() => { if (isAccentHex(custom)) apply({ accent: custom }); }} />
          <input type="color" aria-label={t('web.settings.display.custom')}
            value={isAccentHex(current.accent) ? current.accent : custom}
            onChange={event => {
              const accent = event.target.value;
              if (isAccentHex(accent)) {
                setCustom(accent);
                apply({ accent });
              }
            }} />
          <span>{t('web.settings.display.custom')}</span>
        </div>
      </Choices>
      <Choices label={t('web.settings.display.family')} group="font-family" values={WEB_FAMILIES}
        current={current.family} onChange={family => apply({ family, localFont: undefined })}
        text={family => t(`web.settings.display.family.${family}`)} />
      {current.family === 'local' && (
        <label className="ht-settings__preference-row">
          <span className="ht-type-row-title">{t('web.settings.display.localName')}</span>
          <input className={action} value={current.localFont ?? ''}
            onChange={event => apply({ localFont: event.target.value })} />
        </label>
      )}
      <Choices label={t('web.settings.display.fontSizeTitle')} group="font-scale" values={FONT_SCALES}
        current={current.scale} onChange={scale => apply({ scale })}
        text={scale => t(`web.settings.display.fontSize.${scale}`)} />
      <Choices label={t('web.settings.display.leading')} group="leading" values={LEADING}
        current={current.leading} onChange={leading => apply({ leading })}
        text={leading => t(`web.settings.display.leading.${leading}`)} />
      <Choices label={t('web.settings.display.density')} group="density" values={ROW_DENSITIES}
        current={current.density} onChange={density => apply({ density })}
        text={density => t(`web.settings.display.density.${density}`)} />
      <Choices label={t('web.settings.display.corners')} group="corners" values={CORNERS}
        current={current.corners} onChange={corners => apply({ corners })}
        text={corners => t(`web.settings.display.corners.${corners}`)} />
    </>
  );
}

import React, { useState } from 'react';
import { Platform } from 'react-native';
import {
  ACCENTS, CORNERS, FAMILIES, FONT_SCALES, LEADING, ROW_DENSITIES, SURFACES, isAccentHex,
} from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import { useAppearanceLibrary } from '@heyta/ui';
import { useThemePreference } from '../prefs/theme-preference';
import { Button, Card, ChoiceRows, Stack, Text, TextField } from '../ui/kit';

export function AppearanceSettings(): React.JSX.Element {
  const { t } = useI18n();
  const { library, changeLibrary, failed } = useThemePreference();
  const editor = useAppearanceLibrary(library, changeLibrary);
  const { selected, current, apply, name } = editor;
  const [expanded, setExpanded] = useState(false);
  const [color, setColor] = useState('');
  return (
    <Card>
      <ChoiceRows groupLabel={t('web.settings.display.themePresetTitle')}
        value={current.preset} onChange={preset => apply({ preset })}
        options={SURFACES.map(key => ({ key, label: t(`web.settings.display.themePreset.${key}`) }))} />
      <ChoiceRows groupLabel={t('web.settings.display.fontSizeTitle')}
        value={current.scale} onChange={scale => apply({ scale })}
        options={FONT_SCALES.map(key => ({ key, label: t(`web.settings.display.fontSize.${key}`) }))} />
      <Button label={t('web.settings.display.customize')} expanded={expanded}
        onPress={() => setExpanded(!expanded)} />
      {expanded && <Stack>
        <ChoiceRows groupLabel={t('web.settings.display.family')}
          value={current.family} onChange={family => apply({ family })}
          options={FAMILIES.filter(key => key !== 'system' || Platform.OS !== 'ios')
            .map(key => ({ key, label: t(`web.settings.display.family.${key}`) }))} />
        <ChoiceRows groupLabel={t('web.settings.display.leading')}
          value={current.leading} onChange={leading => apply({ leading })}
          options={LEADING.map(key => ({ key, label: t(`web.settings.display.leading.${key}`) }))} />
        <ChoiceRows groupLabel={t('web.settings.display.density')}
          value={current.density} onChange={density => apply({ density })}
          options={ROW_DENSITIES.map(key => ({ key, label: t(`web.settings.display.density.${key}`) }))} />
        <ChoiceRows groupLabel={t('web.settings.display.corners')}
          value={current.corners} onChange={corners => apply({ corners })}
          options={CORNERS.map(key => ({ key, label: t(`web.settings.display.corners.${key}`) }))} />
        <ChoiceRows groupLabel={t('web.settings.display.accentTitle')}
          value={current.accent} onChange={accent => { setColor(''); apply({ accent }); }}
          options={ACCENTS.map(key => ({ key, label: t(`web.settings.display.accent.${key}`) }))} />
        <TextField label={t('web.settings.display.hex')}
          value={color || (isAccentHex(current.accent) ? current.accent : '')}
          onChangeText={value => {
            setColor(value);
            if (!value) apply({ accent: 'default' });
            if (isAccentHex(value)) apply({ accent: value });
          }} />
      </Stack>}
      {library.saved.length > 0 && <ChoiceRows groupLabel={t('web.settings.display.library')}
        value={selected} onChange={key => { setColor(''); editor.switchTo(key); }}
        options={library.saved.map(({ name: key }) => ({ key, label: key }))} />}
      {editor.modified && <Button label={t('web.settings.display.revert')}
        onPress={() => { setColor(''); editor.switchTo(selected); }} />}
      {editor.editing ? <Stack>
        <TextField label={t('web.settings.display.name')} value={name}
          onChangeText={editor.setName} />
        {editor.duplicate && !editor.canSave && <Text tone="danger">{t('web.settings.display.duplicate')}</Text>}
        <Button label={selected ? t('web.settings.display.update') : t('web.settings.display.save')}
          disabled={!editor.canSave} onPress={() => editor.save(!selected)} />
        {selected && <>
          <Button label={t('web.settings.display.copy')} disabled={editor.duplicate || !editor.canSave}
            onPress={() => editor.save(true)} />
          <Button label={editor.confirming ? t('web.settings.display.confirm') : t('web.settings.display.remove')}
            onPress={() => editor.confirming ? editor.remove() : editor.confirm(true)} />
        </>}
        <Button label={t('web.settings.display.cancel')}
          onPress={editor.cancel} />
      </Stack> : <Button label={selected ? t('web.settings.display.update') : t('web.settings.display.save')}
        onPress={() => editor.edit(true)} />}
      <Button label={t('web.settings.display.reset')} onPress={() => { setColor(''); editor.reset(); }} />
      {failed && <Text tone="danger">{t('web.settings.display.failed')}</Text>}
    </Card>
  );
}

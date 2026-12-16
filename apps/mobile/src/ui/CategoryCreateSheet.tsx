import React, { useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { CategorySlot } from '@heyta/domain';
import { useI18n } from '@heyta/i18n';
import { BottomSheet } from '@heyta/ui';
import { Button, HStack, Stack, Text, TextField } from './kit';
import { SlotPicker } from './slot-picker';

interface CategoryCreateProps {
  kind: 'list' | 'tag';
  disabled: boolean;
  onCreate: (name: string, color?: CategorySlot) => Promise<void>;
}

/** 管理页只保留入口。关闭后卸载草稿，写入失败时继续编辑同一份。 */
export function CategoryCreateSheet({ kind, disabled, onCreate }: CategoryCreateProps): React.JSX.Element {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const title = kind === 'list' ? t('mobile.lists.add') : t('mobile.tags.add');
  return (
    <>
      <Button label={title} tone="primary" icon="task.add" testID={`mobile-${kind}-open`}
        disabled={disabled} onPress={() => setOpen(true)} />
      {open ? (
        <CategoryDraft kind={kind} title={title} disabled={disabled}
          onClose={() => setOpen(false)} onCreate={onCreate} />
      ) : null}
    </>
  );
}

function CategoryDraft({ kind, title, disabled, onCreate, onClose }: CategoryCreateProps & {
  title: string;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const { bottom } = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [color, setColor] = useState<CategorySlot>();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const label = kind === 'list' ? t('mobile.lists.nameLabel') : t('mobile.tags.nameLabel');
  const dismiss = () => {
    if (pending.current) return;
    if (confirm) setConfirm(false);
    else if (name.trim() || color !== undefined) setConfirm(true);
    else onClose();
  };
  const submit = async () => {
    if (!name.trim() || pending.current || disabled || confirm) return;
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      await onCreate(name.trim(), color);
      onClose();
    } catch {
      setError(t('web.categories.create.failed'));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <BottomSheet visible overlay="modal-dirty-form" title={confirm ? t('web.overlay.discard.title') : title}
      labels={{ close: t('mobile.common.cancel'), expand: t('mobile.detail.sheet.expand'),
        collapse: t('mobile.detail.sheet.collapse') }}
      onDismiss={dismiss} onDismissAttempt={dismiss} bottomInset={bottom}
      detents={['medium', 'large']} defaultDetent="medium"
      footer={confirm ? undefined : (
        <HStack gap="default">
          <Button label={t('mobile.common.cancel')} tone="ghost" disabled={saving} onPress={dismiss} />
          <Button label={kind === 'list' ? t('web.categories.create.project.submit') : t('web.categories.create.tag.submit')}
            testID={`mobile-${kind}-add`} tone="primary" loading={saving}
            disabled={disabled || saving || !name.trim()} onPress={() => void submit()} />
        </HStack>
      )}
    >
      {confirm ? (
        <Stack gap="default">
          <Button tone="primary" label={t('web.overlay.discard.keep')} onPress={() => setConfirm(false)} />
          <Button tone="ghost" label={t('web.overlay.discard.drop')} onPress={onClose} />
        </Stack>
      ) : (
        <Stack gap="default">
          <TextField testID={`mobile-${kind}-name`} label={label} value={name}
            autoCapitalize="sentences" autoFocus editable={!saving} error={error}
            onChangeText={(value) => { setName(value); setError(''); }} onSubmitEditing={() => void submit()} />
          {kind === 'list' ? (
            <>
              <Text variant="row-meta">{t('web.categories.create.color')}</Text>
              <SlotPicker name={name || label} value={color} disabled={saving} onChange={setColor} />
            </>
          ) : null}
        </Stack>
      )}
    </BottomSheet>
  );
}

import React from 'react';
import { ActivityIndicator, Image, Pressable, TextInput, View } from 'react-native';
import { useI18n } from '@heyta/i18n';

import type { AiImagePart } from '@heyta/ai';
import { useTheme, useTokens } from '../theme';
import { Icon } from '../ui/icons';
import { Chip } from '../ui/kit';

/** 附件和正文共用内边距，工具栏固定在正文下方。 */
export function ChatComposer({
  value,
  onChangeText,
  onSubmit,
  disabled = false,
  busy = false,
  attachments,
  onOpenAttach,
  onRemoveAttachment,
  images,
  onRemoveImage,
}: {
  value: string;
  onChangeText: (value: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
  busy?: boolean;
  attachments?: readonly { readonly id: string; readonly title: string }[];
  onOpenAttach?: () => void;
  onRemoveAttachment?: (id: string) => void;
  images?: readonly AiImagePart[];
  onRemoveImage?: (index: number) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const tokens = useTokens();
  const { native, reducedMotion } = useTheme();
  const hasContent = value.trim() !== '' || !!images?.length || !!attachments?.length;
  const canSend = hasContent && !disabled;
  const sendActive = canSend && !busy;

  const iconButton = (name: Parameters<typeof Icon>[0]['name'], label: string, testID: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      disabled={disabled || busy}
      onPress={onPress}
      style={{ width: tokens['touch-target.min'], height: tokens['touch-target.min'], alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={name} size="sm" color={tokens['color.foreground-muted']} />
    </Pressable>
  );

  return (
    <View
      style={{
        gap: tokens['space.2'],
        paddingTop: tokens['space.4'],
        paddingHorizontal: tokens['space.4'],
        paddingBottom: tokens['space.2'],
        backgroundColor: tokens['color.hover'],
        borderRadius: tokens['radius.dialog'],
      }}
    >
      {images !== undefined && images.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: tokens['space.2'] }}>
          {images.map((img, index) => (
            <Pressable
              key={index}
              accessibilityRole="button"
              accessibilityLabel={t('web.ai.attach.remove', { index: index + 1 })}
              testID={`ai-image-${index}`}
              onPress={() => { if (onRemoveImage !== undefined) onRemoveImage(index); }}
            >
              <Image
                source={{ uri: `data:${img.mediaType};base64,${img.base64}` }}
                style={{ width: tokens['space.16'], height: tokens['space.16'], borderRadius: tokens['radius.lg'] }}
              />
            </Pressable>
          ))}
        </View>
      ) : null}
      {attachments !== undefined && attachments.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: tokens['space.1'] }}>
          {attachments.map((a) => (
            <Chip key={a.id} tone="quiet" label={a.title} onPress={() => { if (onRemoveAttachment !== undefined) onRemoveAttachment(a.id); }} />
          ))}
        </View>
      ) : null}

      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={t('web.ai.chat.placeholder')}
        placeholderTextColor={tokens['color.foreground-subtle']}
        accessibilityLabel={t('web.ai.chat.inputAria')}
        testID="ai-assistant-input"
        editable={!disabled}
        multiline
        keyboardType="default"
        autoCapitalize="sentences"
        autoCorrect
        submitBehavior="newline"
        style={{
          maxHeight: tokens['size.field-height'] * 3,
          minHeight: Math.ceil(tokens['font-size.base'] * tokens['line-height.normal']),
          paddingHorizontal: 0,
          paddingVertical: 0,
          backgroundColor: 'transparent',
          color: tokens['color.foreground'],
          fontFamily: native.fontSans,
          fontSize: tokens['font-size.base'],
          fontWeight: '400',
          lineHeight: Math.ceil(tokens['font-size.base'] * tokens['line-height.normal']),
          textAlignVertical: 'top',
          opacity: disabled ? tokens['state.disabled-opacity'] : 1,
        }}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: -tokens['space.2'] }}>
        {onOpenAttach === undefined ? null : iconButton('task.add', t('mobile.ai.attach.open'), 'ai-attach-button', onOpenAttach)}
        <View style={{ flex: 1 }} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('web.ai.chat.send')}
          accessibilityState={{ disabled: !sendActive, busy }}
          testID="ai-assistant-send-button"
          disabled={!sendActive}
          onPress={onSubmit}
          style={({ pressed }) => ({
            width: tokens['touch-target.min'],
            height: tokens['touch-target.min'],
            borderRadius: tokens['radius.full'],
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: sendActive ? tokens['color.foreground'] : tokens['color.surface-sunken'],
            opacity: pressed && !reducedMotion && sendActive ? tokens['state.pressed-opacity'] : 1,
          })}
        >
          {busy ? (
            <ActivityIndicator size="small" color={tokens['color.foreground-muted']} />
          ) : (
            <Icon name="assistant.send" size="sm" color={sendActive ? tokens['color.surface'] : tokens['color.foreground-subtle']} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

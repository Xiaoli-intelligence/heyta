/**
 * 「自定义底部导航」——底栏 DIY 设置面（我的 → 自定义底部导航）。
 *
 * 只做一件事：让用户从六个工作空间里选 2–4 个、排序、恢复默认。
 * 所有读写与校验都在 `nav/tab-preferences.ts`（device-prefs，本地保存、损坏回默认）；
 * 本屏只负责交互与把结果写回去。保存后由 `subscribeTabBarWorkspaces` 通知外壳实时重排。
 * 「我的」固定在最右，不在此列、不参与排序。
 *
 * 已选行的手柄支持拖动排序、轻点微调和读屏操作。越界或中断时恢复原位。
 * 行开关负责加入和移出。拖动时只平移相邻行，松手后再提交顺序。
 */
import React, { useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Switch, View } from 'react-native';
import { useI18n } from '@heyta/i18n';

import { useTokens } from '../theme';
import { Button, Screen, Text } from '../ui/kit';
import { Icon } from '../ui/icons';
import { WORKSPACE_TAB_META } from '../nav/workspaces';
import {
  DEFAULT_TAB_BAR_WORKSPACES,
  getTabBarWorkspacesSnapshot,
  MIN_WORKSPACES,
  MAX_WORKSPACES,
  reorderWorkspace,
  writeTabBarWorkspaces,
  type WorkspaceKey,
} from '../nav/tab-preferences';

/** 一行的固定高度（拖拽位移按它换算索引）。取触控下限 + 一格内边距。 */
function useRowHeight(): number {
  const tokens = useTokens();
  return tokens['touch-target.min'] + tokens['space.2'];
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** 一排「≡」抓手：三条短横线，纯布局，不用矢量图标。 */
function GripDots(): React.JSX.Element {
  const tokens = useTokens();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrap: { gap: tokens['space.1'], alignItems: 'center', justifyContent: 'center' },
        bar: {
          width: tokens['space.4'],
          height: tokens['border-width.thick'],
          borderRadius: tokens['radius.full'],
          backgroundColor: tokens['color.foreground-subtle'],
        },
      }),
    [tokens],
  );
  return (
    <View style={styles.wrap}>
      <View style={styles.bar} />
      <View style={styles.bar} />
      <View style={styles.bar} />
    </View>
  );
}

export function TabBarCustomizeScreen({ onBack }: { onBack: () => void }): React.JSX.Element {
  const { t } = useI18n();
  const tokens = useTokens();
  const ROW_H = useRowHeight();

  const [draft, setDraft] = useState<WorkspaceKey[]>(() => [...getTabBarWorkspacesSnapshot()]);
  const [error, setError] = useState<string | undefined>(undefined);

  /**
   * 展示顺序 = **已选（按用户顺序）+ 未选（按规格表原序）**。
   * 已选永远在顶部那一段，所以"第几个上底栏"就是它在列表上半段的第几行 —— 不需要序号。
   */
  const display = useMemo<WorkspaceKey[]>(() => {
    const selected = draft;
    const rest = WORKSPACE_TAB_META.map(m => m.key).filter(key => !selected.includes(key));
    return [...selected, ...rest];
  }, [draft]);

  const displayRef = useRef(display);
  displayRef.current = display;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  /** 每一行的位移：被拖的那行用 `dragY`，邻居让位用自己的 `anims[key]`。 */
  const animsRef = useRef<Record<WorkspaceKey, Animated.Value> | null>(null);
  if (animsRef.current === null) {
    const map = {} as Record<WorkspaceKey, Animated.Value>;
    for (const meta of WORKSPACE_TAB_META) map[meta.key] = new Animated.Value(0);
    animsRef.current = map;
  }
  const anims = animsRef.current!;

  const dragY = useRef(new Animated.Value(0)).current;
  const dragKeyRef = useRef<WorkspaceKey | null>(null);
  const track = useRef<View>(null);
  const bounds = useRef<{ x: number; y: number; width: number } | null>(null);
  const [adjust, setAdjust] = useState<WorkspaceKey | null>(null);
  const startIndexRef = useRef(0);
  const targetIndexRef = useRef(0);
  const [dragKey, setDragKey] = useState<WorkspaceKey | null>(null);

  const commit = (next: WorkspaceKey[]): void => {
    if (!writeTabBarWorkspaces(next)) {
      setError(t('mobile.tabbarCustomize.saveFailed'));
      return;
    }
    setError(undefined);
    setAdjust(null);
    setDraft(next);
  };

  const resetDragVisuals = (): void => {
    for (const meta of WORKSPACE_TAB_META) anims[meta.key].setValue(0);
    dragY.setValue(0);
  };

  const finishDrag = (target: number | null): void => {
    const key = dragKeyRef.current;
    if (key === null) return;
    dragKeyRef.current = null;
    setDragKey(null);
    resetDragVisuals();
    const next = reorderWorkspace(draftRef.current, key, target);
    if (next) commit(next);
  };

  const makePanResponder = useMemo(
    () =>
      (key: WorkspaceKey): ReturnType<typeof PanResponder.create> =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => dragKeyRef.current === null,
          onPanResponderTerminationRequest: () => false,
          onMoveShouldSetPanResponder: (_e, g) =>
            Math.abs(g.dy) > tokens['space.1'] && Math.abs(g.dy) > Math.abs(g.dx),
          onPanResponderGrant: () => {
            if (dragKeyRef.current !== null) return;
            const idx = displayRef.current.indexOf(key);
            const maxSelectedIndex = draftRef.current.length - 1;
            if (idx < 0 || idx > maxSelectedIndex) return; // 未选的行不可拖
            dragKeyRef.current = key;
            bounds.current = null;
            track.current?.measureInWindow((x, y, width) => {
              if (dragKeyRef.current === key) bounds.current = { x, y, width };
            });
            startIndexRef.current = idx;
            targetIndexRef.current = idx;
            dragY.setValue(0);
            setDragKey(key);
          },
          onPanResponderMove: (_e, g) => {
            if (dragKeyRef.current !== key) return;
            const maxSelectedIndex = draftRef.current.length - 1;
            const start = startIndexRef.current;
            const offset = clamp(g.dy, -start * ROW_H, (maxSelectedIndex - start) * ROW_H);
            dragY.setValue(offset);
            const target = start + Math.round(offset / ROW_H);
            targetIndexRef.current = target;
            for (let j = 0; j < draftRef.current.length; j += 1) {
              const k = draftRef.current[j]!;
              if (k === key) continue;
              let shift = 0;
              if (start < target && j > start && j <= target) shift = -ROW_H;
              else if (start > target && j >= target && j < start) shift = ROW_H;
              anims[k].setValue(shift);
            }
          },
          onPanResponderRelease: (event, gesture) => {
            if (dragKeyRef.current !== key) return;
            const area = bounds.current;
            const { pageX, pageY } = event.nativeEvent;
            if (
              !area ||
              pageX < area.x ||
              pageX > area.x + area.width ||
              pageY < area.y ||
              pageY >= area.y + draftRef.current.length * ROW_H
            ) {
              finishDrag(null);
              return;
            }
            if (Math.hypot(gesture.dx, gesture.dy) <= tokens['space.1']) {
              setAdjust(current => (current === key ? null : key));
              finishDrag(null);
              return;
            }
            finishDrag(targetIndexRef.current);
          },
          onPanResponderTerminate: () => finishDrag(null),
        }),
    // anims / ROW_H / tokens 都是稳定引用（anims 由 ref 保证）
    [ROW_H, tokens, anims, dragY],
  );

  const responders = useMemo(() => {
    const map = {} as Record<WorkspaceKey, ReturnType<typeof PanResponder.create>>;
    for (const meta of WORKSPACE_TAB_META) map[meta.key] = makePanResponder(meta.key);
    return map;
  }, [makePanResponder]);

  const toggle = (key: WorkspaceKey): void => {
    if (dragKeyRef.current !== null) return;
    if (draft.includes(key)) {
      if (draft.length <= MIN_WORKSPACES) {
        setError(t('mobile.tabbarCustomize.error.min', { min: MIN_WORKSPACES }));
        return;
      }
      setError(undefined);
      commit(draft.filter(k => k !== key));
      return;
    }
    if (draft.length >= MAX_WORKSPACES) {
      setError(t('mobile.tabbarCustomize.error.max', { max: MAX_WORKSPACES }));
      return;
    }
    setError(undefined);
    commit([...draft, key]);
  };

  /** 无屏读用户的等价操作：把无障碍焦点所在行上移 / 下移一格（配合 accessibilityActions）。 */
  const nudge = (key: WorkspaceKey, dir: -1 | 1): void => {
    const next = reorderWorkspace(draftRef.current, key, draftRef.current.indexOf(key) + dir);
    if (next) commit(next);
  };

  const restore = (): void => commit([...DEFAULT_TAB_BAR_WORKSPACES]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrap: { gap: tokens['space.4'] },
        card: {
          backgroundColor: tokens['color.surface'],
          borderRadius: tokens['radius.lg'],
          paddingHorizontal: tokens['space.4'],
          paddingVertical: tokens['space.1'],
        },
        track: { position: 'relative' },
        rowAbs: {
          position: 'absolute',
          left: 0,
          right: 0,
          height: ROW_H,
          flexDirection: 'row',
          alignItems: 'center',
          gap: tokens['space.3'],
          paddingHorizontal: 0,
        },
        rowInner: {
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: tokens['space.3'],
        },
        label: { flex: 1 },
        handle: {
          width: tokens['touch-target.min'],
          height: ROW_H,
          alignItems: 'center',
          justifyContent: 'center',
        },
        divider: {
          position: 'absolute',
          left: 0,
          right: 0,
          height: tokens['border-width.hairline'],
          backgroundColor: tokens['color.border'],
        },
        footer: { gap: tokens['space.2'] },
        hint: { color: tokens['color.foreground-muted'] },
      }),
    [tokens, ROW_H],
  );

  return (
    <Screen
      title={t('mobile.tabbarCustomize.title')}
      actions={[{ icon: 'action.back', label: t('mobile.growth.back'), onPress: onBack }]}
      scrollEnabled={dragKey === null}
    >
      <View style={styles.wrap}>
        <Text variant="caption" style={styles.hint} testID="tabbar-customize-hint">
          {t('mobile.tabbarCustomize.hint', { min: MIN_WORKSPACES, max: MAX_WORKSPACES })}
        </Text>

        <View style={styles.card} testID="tabbar-customize-list">
          <View ref={track} collapsable={false} style={[styles.track, { height: display.length * ROW_H }]}>
            {display.map((key, index) => {
              const meta = WORKSPACE_TAB_META.find(m => m.key === key);
              if (meta === undefined) return null;
              const selected = draft.includes(key);
              const isDragging = dragKey === key;
              const translateY = selected ? (isDragging ? dragY : anims[key]) : 0;
              return (
                <React.Fragment key={key}>
                  {index > 0 ? <View style={[styles.divider, { top: index * ROW_H }]} /> : null}
                  <Animated.View
                    style={[
                      styles.rowAbs,
                      {
                        top: index * ROW_H,
                        transform: [{ translateY }],
                        zIndex: isDragging ? tokens['z.sticky'] : tokens['z.base'],
                      },
                    ]}
                    testID={`tabbar-row-${key}`}
                  >
                    <Pressable
                      accessibilityRole="switch"
                      aria-checked={selected}
                      accessibilityLabel={t(meta.labelKey)}
                      testID={`tabbar-toggle-${key}`}
                      onPress={() => {
                        toggle(key);
                      }}
                      style={styles.rowInner}
                    >
                      <Icon
                        name={meta.icon}
                        size="sm"
                        color={selected ? tokens['color.foreground'] : tokens['color.foreground-muted']}
                      />
                      <Text variant="row-title" style={styles.label} tone={selected ? 'default' : 'muted'}>
                        {t(meta.labelKey)}
                      </Text>
                    </Pressable>
                    {adjust === key && selected ? (
                      <View style={{ flexDirection: 'row' }}>
                        {index > 0 ? (
                          <Button
                            tone="ghost"
                            label={t('mobile.tabbarCustomize.up')}
                            onPress={() => nudge(key, -1)}
                          />
                        ) : null}
                        {index < draft.length - 1 ? (
                          <Button
                            tone="ghost"
                            label={t('mobile.tabbarCustomize.down')}
                            onPress={() => nudge(key, 1)}
                          />
                        ) : null}
                      </View>
                    ) : (
                      <View style={{ justifyContent: 'center', height: ROW_H }}>
                        <Switch
                          value={selected}
                          onValueChange={() => {
                            toggle(key);
                          }}
                          trackColor={{ false: tokens['color.border'], true: tokens['color.primary'] }}
                          thumbColor={tokens['color.surface']}
                          ios_backgroundColor={tokens['color.border']}
                          testID={`tabbar-switch-${key}`}
                        />
                      </View>
                    )}
                    {selected ? (
                      <View
                        style={styles.handle}
                        {...responders[key].panHandlers}
                        accessible
                        accessibilityRole="adjustable"
                        accessibilityLabel={t(meta.labelKey) + ' ' + t('mobile.tabbarCustomize.reorder')}
                        accessibilityActions={[
                          { name: 'increment', label: t('mobile.tabbarCustomize.up') },
                          { name: 'decrement', label: t('mobile.tabbarCustomize.down') },
                        ]}
                        onAccessibilityAction={event => {
                          if (event.nativeEvent.actionName === 'increment') nudge(key, -1);
                          else if (event.nativeEvent.actionName === 'decrement') nudge(key, 1);
                        }}
                        testID={`tabbar-handle-${key}`}
                      >
                        <GripDots />
                      </View>
                    ) : (
                      <View style={styles.handle} />
                    )}
                  </Animated.View>
                </React.Fragment>
              );
            })}
          </View>
        </View>

        {error === undefined ? null : (
          <Text variant="row-meta" tone="danger" selectable>
            {error}
          </Text>
        )}

        <View style={styles.footer}>
          <Button label={t('mobile.tabbarCustomize.restore')} tone="ghost" onPress={restore} />
        </View>
      </View>
    </Screen>
  );
}

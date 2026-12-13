import { measureDragTarget } from '../ui/measure-drag-target';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, ScrollView, View } from 'react-native';
import type { Task, Project } from '@heyta/domain';
import { useI18n } from '@heyta/i18n';
import {
  BOARD_INBOX,
  TaskBoard,
  boardMove,
  projectBoardColumns,
  receiptTimingOf,
  type TaskBoardProps,
} from '@heyta/ui';
import { useTokens } from '../theme';
import { DragGrip } from '../ui/DragGrip';
import { Button, Text, TextField } from '../ui/kit';
import { TopBarMenu } from '../ui/top-bar-menu';

type Card = { id: string; source: string; title: string };
type Props = Pick<TaskBoardProps, 'taskLabels' | 'onOpenTask' | 'onToggleTask' | 'activeTaskId'> & {
  tasks: readonly Task[];
  projects: readonly Project[];
  onMove: (id: string, projectId: string | undefined) => Promise<void>;
  onCreateList: (name: string) => Promise<void>;
};

export function ProjectBoard({ tasks, projects, onMove, onCreateList, ...rows }: Props) {
  const { t } = useI18n();
  const tokens = useTokens();
  const columns = useMemo(
    () => projectBoardColumns(tasks, projects, t('web.shell.nav.inbox')),
    [tasks, projects, t],
  );
  const [width, setWidth] = useState(0);
  const [name, setName] = useState('');
  const [menu, setMenu] = useState<Card | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [dragging, setDragging] = useState<Card | null>(null);
  const [undo, setUndo] = useState<{ card: Card; from: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const viewport = useRef<View>(null);
  const offset = useRef(0);
  const gap = tokens['space.2'];
  const minimum = tokens['touch-target.min'] * 4;
  const boardWidth = Math.max(width, columns.length * (minimum + gap) - gap);
  const stride = (boardWidth + gap) / columns.length;
  const area = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const current = useRef<Card | null>(null);
  const moved = useRef(false);

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), receiptTimingOf('undo')?.durationMs);
    return () => clearTimeout(timer);
  }, [undo]);

  const move = async (card: Card, target: string | null, revert = false) => {
    const plan = boardMove(columns, card.id, card.source, target);
    if (!target || !plan || busy.current) return;
    busy.current = true;
    setFailed(false);
    setUndo(null);
    try {
      await onMove(plan.taskId, plan.projectId);
      if (!revert) setUndo({ card: { ...card, source: target }, from: card.source });
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
    }
  };

  const hit = (x: number, y: number) => {
    const rect = area.current;
    if (!rect || x < rect.x || y < rect.y || x >= rect.x + rect.width || y >= rect.y + rect.height)
      return null;
    const local = x - rect.x + offset.current;
    if (local % stride >= stride - gap) return null;
    return columns[Math.floor(local / stride)]?.id ?? null;
  };
  const reset = () => {
    current.current = null;
    area.current = null;
    setDragging(null);
    setHover(null);
  };
  // 手柄独占拖动，卡片其余区域留给列表滚动和详情。轻点手柄可以选择屏幕外的清单。
  const handle = (card: Card) =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => !busy.current && current.current === null,
      onPanResponderGrant: () => {
        current.current = card;
        moved.current = false;
        measureDragTarget(viewport.current, (x, y, width, height) => {
          if (current.current === card) area.current = { x, y, width, height };
        });
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (e, g) => {
        const active = current.current;
        if (!active) return;
        if (g.numberActiveTouches > 1) return reset();
        if (!moved.current && Math.hypot(g.dx, g.dy) <= tokens['space.2']) return;
        moved.current = true;
        setDragging(active);
        setHover(hit(e.nativeEvent.pageX, e.nativeEvent.pageY));
      },
      onPanResponderRelease: e => {
        const active = current.current;
        const target = hit(e.nativeEvent.pageX, e.nativeEvent.pageY);
        reset();
        if (!active) return;
        if (moved.current) void move(active, target);
        else setMenu(active);
      },
      onPanResponderTerminate: reset,
    }).panHandlers;

  const addList = () => {
    if (!name.trim() || busy.current) return;
    busy.current = true;
    setFailed(false);
    void onCreateList(name.trim())
      .then(() => setName(''))
      .catch(() => setFailed(true))
      .finally(() => {
        busy.current = false;
      });
  };

  return (
    <View style={{ flex: 1, gap }}>
      {projects.length === 0 ? (
        <View style={{ flexDirection: 'row', gap, alignItems: 'flex-end' }}>
          <View style={{ flex: 1 }}>
            <TextField
              label={t('mobile.lists.nameLabel')}
              testID="board-new-list"
              value={name}
              onChangeText={setName}
              onSubmitEditing={addList}
            />
          </View>
          <Button label={t('mobile.lists.add')} disabled={!name.trim()} onPress={addList} />
        </View>
      ) : null}
      <View
        ref={viewport}
        collapsable={false}
        style={{ flex: 1 }}
        onLayout={e => setWidth(e.nativeEvent.layout.width)}
      >
        <ScrollView
          horizontal
          scrollEnabled={!dragging}
          scrollEventThrottle={16}
          onScroll={e => {
            offset.current = e.nativeEvent.contentOffset.x;
          }}
          contentContainerStyle={{ width: boardWidth }}
        >
          <View style={{ width: boardWidth }}>
            <TaskBoard
              {...rows}
              columns={columns}
              labels={{ columnA11y: c => c.title + ' ' + String(c.tasks.length) }}
              testID="kanban-view"
              columnTestID={c => 'kanban-col-' + c.id}
              highlightedColumnId={hover}
              renderTrailing={row => {
                if (columns.length < 2) return null;
                const card = { id: row.id, title: row.title, source: row.source.projectId ?? BOARD_INBOX };
                return (
                  <View
                    {...handle(card)}
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={t('web.shell.bulk.move') + ' ' + row.title}
                    onAccessibilityTap={() => setMenu(card)}
                    testID={'kanban-drag-' + row.id}
                    style={{
                      minWidth: tokens['touch-target.min'],
                      minHeight: tokens['touch-target.min'],
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <DragGrip />
                  </View>
                );
              }}
            />
          </View>
        </ScrollView>
      </View>
      {dragging ? <Text numberOfLines={1}>{dragging.title}</Text> : null}
      {failed ? (
        <Text tone="danger">
          {t(projects.length ? 'web.quadrant.drop.error' : 'web.categories.create.failed')}
        </Text>
      ) : null}
      {undo && boardMove(columns, undo.card.id, undo.card.source, undo.from) ? (
        <Button
          tone="ghost"
          label={t('web.quadrant.drop.undo')}
          onPress={() => void move(undo.card, undo.from, true)}
        />
      ) : null}
      <TopBarMenu
        visible={menu !== null}
        label={t('web.shell.bulk.move')}
        onClose={() => setMenu(null)}
        items={columns
          .filter(c => c.id !== menu?.source)
          .map(c => ({
            id: c.id,
            label: c.title,
            onPress: () => {
              if (menu) void move(menu, c.id);
            },
          }))}
      />
    </View>
  );
}

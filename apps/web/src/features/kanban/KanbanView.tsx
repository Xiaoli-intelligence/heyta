/** Web 看板。列与移动意图在共享层计算，宿主负责交互与写入。 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@heyta/i18n';
import { ICON_SIZE } from '@heyta/design-system';
import type { Project, Task } from '@heyta/domain';
import {
  DndContext,
  DragOverlay,
  pointerWithin,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Flag, Folder, GripVertical, Inbox, List, Plus } from 'lucide-react';
import {
  BOARD_INBOX as INBOX,
  priorityBoardColumns,
  projectBoardColumns,
  boardMove,
  HeytaUiProvider,
  TaskBoard,
  TaskBoardColumnDropLayer,
  type TaskBoardColumn,
  type TaskBoardLabels,
  type TaskRow,
} from '@heyta/ui';

import { selection, useSelected } from '../../lib/selection.js';
import { useTaskStore } from '../tasks/store.js';
import { Button, IconButton, Popover, Tabs } from '../../components/hta/index.js';
import type { DueDisplayMode } from '../../lib/due-display.js';
import { UndoReceipt } from '../../lib/feedback/UndoReceipt.js';
import { CategoryCreateDialog } from '../categories/CategoryCreateDialog.js';
import { useProjectStore } from '../projects/store.js';
import { moveBlockedForTask } from '../share/share-move-guards.js';
import { BoardEditor } from '../tasks/BoardEditor.js';
import { TaskRowMeta } from '../tasks/row-meta.js';
import '../tasks/manual-sort.css';
import './kanban.css';

type Group = 'project' | 'priority';
const preference = 'heyta.kanban.group';

function initialGroup(hasLists: boolean): Group {
  try {
    const saved = localStorage.getItem(preference);
    if (saved === 'project' || saved === 'priority') return saved;
  } catch { /* Device preferences are optional. */ }
  return hasLists ? 'project' : 'priority';
}

interface KanbanViewProps {
  tasks: readonly Task[];
  projects: readonly Project[];
  projectId?: string;
  onShowList?: () => void;
  dueDisplay?: DueDisplayMode;
  onOpenTask?: (id: string) => void;
  onMoveTask: (taskId: string, projectId: string | undefined) => void | Promise<void>;
}

/** 一行在拖放里的状态。由 {@link KanbanCard} 提供，握把从这里取。 */
interface DragHandleContextValue {
  readonly taskId: string;
  readonly attributes: Record<string, unknown>;
  readonly listeners: Record<string, unknown> | undefined;
  readonly setActivatorNodeRef: (node: HTMLElement | null) => void;
  readonly isDragging: boolean;
}

const DragHandleContext = createContext<DragHandleContextValue | null>(null);

/**
 * 行外面那一层（宿主经 `TaskBoard.renderRowWrapper` 注入）。
 *
 * 🔴 它必须是**组件**（不能在渲染回调里直接调 `useSortable`）：`useSortable` 是 hook，
 * 而 `renderRowWrapper` 是在 `TaskList` 的渲染过程中被调用的普通函数。
 * 与 `ManualSortDnd` 的 `ManualSortRow` 同一条纪律。
 *
 * ⚠️ **不给这一层贴 `transform` / `transition`**（理由见文件头）：同列排序不写
 * `order`，也就没有"行让位"这件事要给用户看。
 */
function KanbanCard({
  id,
  column,
  children,
}: {
  id: string;
  column: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const sortable = useSortable({ id, data: { column } });
  const value = useMemo<DragHandleContextValue>(
    () => ({
      taskId: id,
      attributes: sortable.attributes as unknown as Record<string, unknown>,
      listeners: sortable.listeners as unknown as Record<string, unknown> | undefined,
      setActivatorNodeRef: sortable.setActivatorNodeRef,
      isDragging: sortable.isDragging,
    }),
    [id, sortable.attributes, sortable.listeners, sortable.setActivatorNodeRef, sortable.isDragging],
  );
  return (
    <DragHandleContext.Provider value={value}>
      <div
        ref={sortable.setNodeRef}
        onPointerDown={(event) => {
          if (event.pointerType !== 'touch' && !(event.target as Element).closest('.ht-row__drag-handle,[role="checkbox"]')) {
            sortable.listeners?.onPointerDown?.(event);
          }
        }}
        // 🔴 旧锚点。换成共享行之后它挂在这里（"一张卡" = 行外面那层包装），
        //    值一个字都没改 —— 这是换挂点，不是改名，见文件头。
        className="ht-row__board-card"
        data-testid={`kanban-card-${id}`}
        data-dragging={sortable.isDragging ? 'true' : undefined}
      >
        {children}
      </div>
    </DragHandleContext.Provider>
  );
}

type Transfer = { id: string; from: string; to: string };

function blocked(id: string, column: TaskBoardColumn) {
  return column.priority === undefined && moveBlockedForTask(id, column.id === INBOX ? undefined : column.id);
}

/** 同一个握把也能点击或用键盘打开目的地，触屏滚动留给卡片正文。 */
function KanbanDragHandle({ row, from, columns, move }: {
  row: TaskRow;
  from: string;
  columns: readonly TaskBoardColumn[];
  move: (transfer: Transfer) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const context = useContext(DragHandleContext);
  if (!context || columns.length < 2) return null;
  const label = t('web.kanban.move', { title: row.title });
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" trigger={
      <Button {...context.attributes} {...context.listeners} ref={context.setActivatorNodeRef}
        aria-label={label} title={label} tone="ghost" size="sm" className="ht-row__drag-handle"
        data-dragging={context.isDragging ? 'true' : undefined}
        data-testid={`kanban-drag-${context.taskId}`}
        leadingIcon={<GripVertical size={ICON_SIZE.sm} aria-hidden />} />
    }>
      <div className="ht-row__board-choices">
        {columns.filter((column) => column.id !== from).map((column) => {
          const unavailable = blocked(row.id, column);
          return (
            <Button key={column.id} tone="ghost" disabled={unavailable}
              title={unavailable ? t('web.organize.moveBlockedShared') : undefined}
              onClick={() => { setOpen(false); move({ id: row.id, from, to: column.id }); }}>
              {column.title}
            </Button>
          );
        })}
      </div>
    </Popover>
  );
}

function ColumnDropZone({ columnId }: { columnId: string }) {
  const { setNodeRef } = useDroppable({ id: `kanban-col-${columnId}`, data: { column: columnId } });
  return <TaskBoardColumnDropLayer ref={setNodeRef as never} testID={`kanban-col-drop-${columnId}`} />;
}

function ColumnHeading({ column, add }: { column: TaskBoardColumn; add: () => void }) {
  const { t } = useI18n();
  const Icon = column.priority !== undefined ? Flag : column.id === INBOX ? Inbox : Folder;
  const label = t('web.kanban.to', { name: column.title });
  return (
    <div className="ht-row__board-heading" data-priority={column.priority}>
      <Icon size={ICON_SIZE.md} aria-hidden fill={column.priority ? 'currentColor' : 'none'} />
      <strong className="ht-type-section-title" title={column.title}>{column.title}</strong>
      <span className="ht-type-caption">{column.tasks.length}</span>
      {column.tasks.length > 0 && <IconButton icon={<Plus size={ICON_SIZE.md} />} size="sm"
        label={label} title={label} data-testid={'kanban-add-' + column.id} onClick={add} />}
    </div>
  );
}

/** 用两列之间的一张浮动卡示意换列，不生成示例任务。 */
function MoveIllustration() {
  return (
    <svg className="ht-row__board-example" viewBox="0 0 240 118" fill="none" aria-hidden="true">
      {[16, 130].map((x) => (
        <g key={x} transform={`translate(${x}, 14)`}>
          <rect width="94" height="90" rx="10" fill="var(--ht-color-surface)" />
          <circle cx="14" cy="14" r="4" fill={x === 16 ? 'currentColor' : 'var(--ht-color-priority-medium)'} />
          <path d="M25 14h30" stroke="var(--ht-color-border-strong)" strokeWidth="4" strokeLinecap="round" />
          <rect x="10" y="27" width="74" height="24" rx="5" fill="var(--ht-color-background)" />
          <path d="M19 39h45" stroke="var(--ht-color-border)" strokeWidth="4" strokeLinecap="round" />
        </g>
      ))}
      <path d="M45 84Q120 120 192 77m-11-2 12 1-4 11" stroke="currentColor" strokeWidth="2" strokeDasharray="4 5" strokeLinecap="round" />
      <g transform="rotate(-7 116 64)">
        <rect x="74" y="46" width="86" height="34" rx="7" fill="var(--ht-color-primary-subtle)" stroke="currentColor" strokeWidth="2" />
        <circle cx="88" cy="63" r="5" stroke="currentColor" strokeWidth="2" />
        <path d="M103 60h42m-42 7h24" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </g>
      <path d="M140 66l23 15-11 2-5 10z" stroke="var(--ht-color-surface)" strokeWidth="2" strokeLinejoin="round" fill="currentColor" />
    </svg>
  );
}

export function KanbanView({ tasks, projects, projectId, onShowList, dueDisplay = 'date', onOpenTask, onMoveTask }: KanbanViewProps) {
  const { t } = useI18n();
  const store = useTaskStore();
  const selectedTaskId = useSelected('task');
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [group, setGroup] = useState<Group>(() => projectId ? 'priority' : initialGroup(projects.length > 0));
  const [newList, setNewList] = useState(false);
  const [draft, setDraft] = useState<TaskBoardColumn>();
  const [reveal, setReveal] = useState<string>();
  const [drag, setDrag] = useState<{ id: string; from: string }>();
  const [over, setOver] = useState<string>();
  const [undo, setUndo] = useState<Transfer>();
  const [error, setError] = useState<string>();
  const pending = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const priority = group === 'priority';
  const columns = useMemo(() => priority
    ? priorityBoardColumns(tasks, (value) => t(`web.ai.inbound.draft.priority.${value}`))
    : projectBoardColumns(tasks, projects, t('web.shell.nav.inbox')), [priority, projects, tasks, t]);
  const owners = useMemo(() => new Map(columns.flatMap((col) =>
    col.tasks.map((task) => [task.id, col.id] as const))), [columns]);

  useEffect(() => {
    if (!reveal) return;
    const column = Array.from(scroll.current?.querySelectorAll<HTMLElement>('[data-testid^="kanban-col-"]') ?? [])
      .find((el) => el.dataset.testid === 'kanban-col-' + reveal);
    if (column) {
      column.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      setReveal(undefined);
    }
  }, [columns, reveal]);

  const move = async ({ id, from, to }: Transfer, reverting = false) => {
    const plan = boardMove(columns, id, from, to);
    if (!plan || pending.current) return;
    if (plan.priority === undefined && moveBlockedForTask(id, plan.projectId)) {
      setError(t('web.organize.moveBlockedShared'));
      return;
    }
    pending.current = true;
    setError(undefined);
    setUndo(undefined);
    try {
      if (plan.priority !== undefined) await store.setPriority(id, plan.priority);
      else await onMoveTask(id, plan.projectId);
      setReveal(to);
      if (!reverting) setUndo({ id, from: to, to: from });
    } catch {
      setError(t('web.board.failed'));
    } finally {
      pending.current = false;
    }
  };

  const openTask = useCallback((id: string) => {
    if (onOpenTask) onOpenTask(id);
    else selection.select('task', id);
  }, [onOpenTask]);
  const boardLabels: TaskBoardLabels = { columnA11y: (column) => `${column.title} ${column.tasks.length}` };
  const taskLabels = {
    toggleOn: (row: TaskRow) => t('web.shell.tasks.complete', { title: row.title }),
    toggleOff: (row: TaskRow) => t('web.shell.tasks.uncomplete', { title: row.title }),
  };
  const renderRowWrapper = useCallback((row: TaskRow, node: React.ReactNode) =>
    <KanbanCard id={row.id} column={owners.get(row.id)!}>{node}</KanbanCard>, [owners]);
  const renderColumnWrapper = (column: TaskBoardColumn, node: React.ReactNode) => (
    <SortableContext items={column.tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}>
      {node}
    </SortableContext>
  );
  const single = columns.length === 1;
  const hint = single ? t('web.kanban.firstList')
    : priority ? t('web.kanban.hintPriority') : t('web.kanban.hintProject');
  const moved = undo && boardMove(columns, undo.id, undo.from, undo.to)
    ? columns.find((column) => column.id === undo.from) : undefined;

  return (
    <section className="ht-content__board">
      <div className="ht-content__board-tools">
        {onShowList && <Button tone="ghost" size="sm" leadingIcon={<List size={ICON_SIZE.sm} />}
          data-testid="board-show-list" aria-label={t('web.kanban.list')} onClick={onShowList}>
          {t('web.projects.settings.view.list')}
        </Button>}
        {!projectId && <Tabs value={group} label={t('web.kanban.group')} panelId="board-lanes" testID="board-group"
          tabs={(['priority', 'project'] as const).map((key) => ({ key, label: t(`web.kanban.${key}`) }))}
          onChange={(key) => {
            if (key !== 'project' && key !== 'priority') return;
            setGroup(key);
            setError(undefined);
            setUndo(undefined);
            setReveal(undefined);
            if (scroll.current) scroll.current.scrollLeft = 0;
            try { localStorage.setItem(preference, key); } catch { /* session only */ }
          }} />}
        {!priority && <Button tone="ghost" size="sm" leadingIcon={<Plus size={ICON_SIZE.sm} />}
          data-testid="board-new-list" onClick={() => setNewList(true)}>{t('web.projects.addNew')}</Button>}
        {tasks.length > 0 && <span className="ht-type-body-sm">{hint}</span>}
      </div>
      {error && <div role="alert">{error}</div>}
      {undo && moved && <UndoReceipt data-testid="board-undo"
        label={t('web.kanban.moved', { title: store.entities.tasks[undo.id]?.title ?? '', name: moved.title })}
        onUndo={() => move(undo, true)} onDismiss={() => setUndo(undefined)} />}
      <DndContext sensors={sensors} collisionDetection={pointerWithin}
        onDragStart={({ active }) => {
          const id = String(active.id);
          const from = owners.get(id);
          if (from) setDrag({ id, from });
        }}
        onDragOver={({ over }) => setOver(over?.data.current?.column)}
        onDragCancel={() => { setDrag(undefined); setOver(undefined); }}
        onDragEnd={({ over }) => {
          setDrag(undefined);
          setOver(undefined);
          const to = over?.data.current?.column;
          if (drag && typeof to === 'string') void move({ ...drag, to });
        }}>
        <HeytaUiProvider>
          <div id="board-lanes" ref={scroll} className="ht-content__board-scroll" role="tabpanel"
            aria-label={t(`web.kanban.${group}`)}>
            <TaskBoard columns={columns} labels={boardLabels}
              onToggleTask={(id) => { void store.toggleComplete(id).catch(() => setError(t('web.board.failed'))); }}
              onOpenTask={openTask} activeTaskId={selectedTaskId} taskLabels={taskLabels}
              renderColumnHeader={(column) => <ColumnHeading column={column} add={() => setDraft(column)} />}
              renderEmptyColumn={(column) => (
                <Button className="ht-row__board-add" tone="ghost" leadingIcon={<Plus size={ICON_SIZE.sm} />}
                  aria-label={t('web.kanban.to', { name: column.title })} data-testid={'kanban-add-' + column.id}
                  onClick={() => setDraft(column)}>{t('web.board.createTask')}</Button>
              )}
              renderSubline={(row) => <TaskRowMeta row={row} mode={dueDisplay} now={store.now} groupedBy={group} />}
              renderTrailing={(row) => <KanbanDragHandle row={row} from={owners.get(row.id)!} columns={columns} move={move} />}
              renderRowWrapper={renderRowWrapper}
              renderColumnWrapper={renderColumnWrapper}
              renderColumnOverlay={(column) => <ColumnDropZone columnId={column.id} />}
              highlightedColumnId={drag && over !== drag.from ? over : undefined}
              columnTestID={(column) => `kanban-col-${column.id}`} testID="kanban-view" />
          </div>
        </HeytaUiProvider>
        <DragOverlay dropAnimation={null}>
          {drag && <div className="ht-row__board-ghost">{store.entities.tasks[drag.id]?.title}</div>}
        </DragOverlay>
      </DndContext>
      {tasks.length === 0 && !draft && (
        <div className="ht-content__board-empty">
          <MoveIllustration />
          <strong className="ht-type-section-title">{hint}</strong>
          <span className="ht-type-body-sm">{t('web.kanban.start')}</span>
        </div>
      )}
      {draft && <BoardEditor draft={{ kind: 'kanban', column: draft, projectId }} close={() => setDraft(undefined)} />}
      <CategoryCreateDialog open={newList} kind="project" supportsColor
        existingNames={projects.map((item) => item.name)}
        onClose={() => setNewList(false)}
        onCreate={async ({ name, color }) => {
          const id = await useProjectStore.getState().addProject(name, undefined, color);
          if (id) setReveal(id);
        }} />
    </section>
  );
}

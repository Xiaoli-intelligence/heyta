/**
 * 日历「拖拽改期」的 Web 外壳（`@dnd-kit`）
 * ========================================
 *
 * 把任务条从一天的格子里拖到另一天 ⇒ 改该任务的截止日期。判据与写入分别落在
 * `@heyta/domain` 的 `planCalendarDrop` 与 `store.setDueDate`，本文件**只做接线**：
 * dnd-kit 是 DOM 库，只能住在 Web 壳（装进 `packages/ui` 等于让 iOS 解析 DOM）。
 *
 * 三个部件：
 *   · `CalendarDragProvider` —— 一台 `DndContext` + `DragOverlay`：拖起来那层浮影与落点判定；
 *   · `CalendarDragBar`      —— 把一根任务条做成拖拽源（`useDraggable`）；
 *   · `CalendarDropDay`      —— 把一格日期做成投放目标（`useDroppable`）。
 *
 * 🔴 没有一行内联样式：`features/**` 的内联样式是只减不增的棘轮账本（`check:l4`），
 *    `cursor` / `touch-action` / 拖拽中的淡出都是**静态** CSS（`calendar-dnd.css`）。
 *    真正动态的只有 `data-*` 属性 —— 与 `ManualSortDnd.tsx` 同一条记法。
 */

import { useCallback, useState, type ReactNode } from 'react';
import { useRowDragSensors } from '../../lib/drag-interaction.js';
import {
  DndContext,
  DragOverlay,
  pointerWithin,
  useDraggable,
  useDroppable,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';

import { Priority, type Task } from '@heyta/domain';

import './calendar-dnd.css';

/** 落点数据的形状（挂在 `useDroppable` 的 `data` 上，`onDragEnd` 里读回来）。 */
interface DayDropData {
  readonly type: 'day';
  readonly date: string;
}
/** 日档小时行/槽位的落点：落在哪一天的第几小时（可选分钟）。 */
interface HourDropData {
  readonly type: 'hour';
  readonly date: string;
  readonly hour: number;
  readonly minute?: number;
}
/** 日档全天区的落点：把任务拖回全天（date-only）。 */
interface AllDayDropData {
  readonly type: 'allDay';
  readonly date: string;
}
type DropData = DayDropData | HourDropData | AllDayDropData;

/**
 * 一台 `DndContext`：包住整个共享日历板，托管拖拽状态与浮影。
 *
 * `onReschedule(taskId, targetDate)`：宿主接 `planCalendarDrop` + `store.setDueDate`。
 * 本组件**不碰业务**（不知道 dueDate、不知道 op-log）。
 */
export function CalendarDragProvider({
  tasksById,
  onReschedule,
  onSetTime,
  onSetAllDay,
  children,
}: {
  tasksById: ReadonlyMap<string, Task>;
  onReschedule: (taskId: string, targetDate: string) => void;
  onSetTime: (taskId: string, targetDate: string, hour: number, minute?: number) => void;
  onSetAllDay?: (taskId: string, targetDate: string) => void;
  children: ReactNode;
}): React.JSX.Element {
  const [activeId, setActiveId] = useState<string | null>(null);

  const sensors = useRowDragSensors();

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveId(null);
      const { over } = event;
      if (over === null) return;
      const data = over.data.current as DropData | undefined;
      const taskId = String(event.active.id);
      if (data?.type === 'day' && typeof data.date === 'string') {
        onReschedule(taskId, data.date);
        return;
      }
      if (data?.type === 'hour' && typeof data.date === 'string' && typeof data.hour === 'number') {
        onSetTime(taskId, data.date, data.hour, data.minute);
        return;
      }
      if (data?.type === 'allDay' && typeof data.date === 'string') {
        onSetAllDay?.(taskId, data.date);
      }
    },
    [onReschedule, onSetAllDay, onSetTime],
  );

  const activeTask = activeId === null ? undefined : tasksById.get(activeId);
  const activeChecklist = activeTask?.checklist ?? [];
  const activeChecklistDone = activeChecklist.filter((item) => item.done).length;
  const activePriority = activeTask?.priority;
  const showPriority = activePriority !== undefined && activePriority !== Priority.None;

  return (
    <DndContext
      sensors={sensors}
      // 指针落在哪一格就投到哪一格：日格是紧挨着的大矩形，`pointerWithin` 比"最近中心"更贴手。
      collisionDetection={pointerWithin}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveId(null)}
    >
      {children}
      {/*
        浮影 = 一张**缩小版任务卡**，不是一行字：主色左竖条 + 卡片底 + 柔和投影 +
        微微放大 + `grabbing`。它是纯视觉克隆（`aria-hidden`），
        读屏听到的仍然是拖拽源自己的可及名，不会把同一张卡念两遍。
      */}
      <DragOverlay dropAnimation={null}>
        {activeTask === undefined ? null : (
          <div className="ht-content__cal-drag-overlay" aria-hidden="true">
            <span className="ht-content__cal-drag-overlay-stripe" />
            <span className="ht-content__cal-drag-overlay-body">
              <span className="ht-content__cal-drag-overlay-title ht-type-body-sm">{activeTask.title}</span>
              {activeChecklist.length === 0 && !showPriority ? null : (
                <span className="ht-content__cal-drag-overlay-meta">
                  {activeChecklist.length === 0 ? null : (
                    <span className="ht-content__cal-drag-overlay-count">
                      {activeChecklistDone}/{activeChecklist.length}
                    </span>
                  )}
                  {showPriority ? (
                    <span
                      className="ht-content__cal-drag-overlay-priority"
                      data-priority={String(activePriority)}
                    />
                  ) : null}
                </span>
              )}
            </span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

/** 一根任务条 = 一个拖拽源。`id` 传任务的 id（`bar.id` 就是它）。 */
export function CalendarDragBar({ id, children }: { id: string; children: ReactNode }): React.JSX.Element {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id });
  return (
    <div
      ref={setNodeRef}
      className="ht-content__cal-drag"
      data-dragging={isDragging ? 'true' : 'false'}
      {...attributes}
      {...listeners}
    >
      {children}
    </div>
  );
}

/** 一格日期 = 一个投放目标。`date` 是本地日历日（`YYYY-MM-DD`）。 */
export function CalendarDropDay({ date, children }: { date: string; children: ReactNode }): React.JSX.Element {
  const { setNodeRef, isOver } = useDroppable({ id: `day:${date}`, data: { type: 'day', date } satisfies DayDropData });
  return (
    <div ref={setNodeRef} className="ht-content__cal-drop" data-over={isOver ? 'true' : 'false'}>
      {children}
    </div>
  );
}

/** 日档：一行小时 = 一个投放目标（落在某天的第 `hour` 点）。 */
export function CalendarDropHour({
  date,
  hour,
  children,
}: {
  date: string;
  hour: number;
  children: ReactNode;
}): React.JSX.Element {
  const { setNodeRef, isOver } = useDroppable({
    id: `hour:${date}:${String(hour)}`,
    data: { type: 'hour', date, hour } satisfies HourDropData,
  });
  return (
    <div ref={setNodeRef} className="ht-content__cal-hour-drop" data-over={isOver ? 'true' : 'false'}>
      {children}
    </div>
  );
}

/** 日档：25 分钟槽位投放目标（落在某天的 `hour:minute`）。 */
export function CalendarDropSlot({
  date,
  hour,
  minute,
  children,
}: {
  date: string;
  hour: number;
  minute: number;
  children: ReactNode;
}): React.JSX.Element {
  const { setNodeRef, isOver } = useDroppable({
    id: `slot:${date}:${String(hour)}:${String(minute)}`,
    data: { type: 'hour', date, hour, minute } satisfies HourDropData,
  });
  return (
    <div ref={setNodeRef} className="ht-content__cal-slot-drop" data-over={isOver ? 'true' : 'false'}>
      {children}
    </div>
  );
}

/** 日档：全天区投放目标（把带时刻的任务拖回全天 date-only）。 */
export function CalendarDropAllDay({
  date,
  children,
}: {
  date: string;
  children: ReactNode;
}): React.JSX.Element {
  const { setNodeRef, isOver } = useDroppable({
    id: `allday:${date}`,
    data: { type: 'allDay', date } satisfies AllDayDropData,
  });
  return (
    <div ref={setNodeRef} className="ht-content__cal-hour-drop" data-over={isOver ? 'true' : 'false'}>
      {children}
    </div>
  );
}

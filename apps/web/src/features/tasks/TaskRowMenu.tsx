/** 行、详情与键盘共用的任务操作。对象动作由 ROW_ACTION_IDS 排序，字段编辑交给共享面板。 */
import { ArrowLeft, CornerDownRight, Link2, PanelRightOpen, Trash2 } from 'lucide-react';
import { taskLayerKey, type TaskPanel, type TaskRelation } from '@heyta/ui';
import { useAnchoredLayer } from '../../lib/menu/useAnchoredLayer.js';
import { TaskFieldPanel } from './TaskFieldPanel.js';
import { panelLabels, TaskQuickActions, type RunMenuAction } from './TaskQuickActions.js';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isUndoableDeletion, resolveDangerTier, type Task } from '@heyta/domain';
import {
  closePolicyOf,
  dismissActionFor,
  groupRowActions,
  ROW_ACTION_IDS,
  type RowAction,
  type RowActionId,
} from '@heyta/ui';
import { ICON_SIZE } from '@heyta/design-system';
import { useMenuKeyboard } from '../../lib/menu/useMenuKeyboard.js';
import { useI18n } from '@heyta/i18n';
import { Archive, ArchiveRestore, CalendarOff, ListPlus, Pin, PinOff } from 'lucide-react';

import './task-row-menu.css';

/** 菜单的锚点：视口坐标（鼠标）或行矩形的一角（键盘）。 */
export interface TaskRowMenuAnchor {
  readonly x: number;
  readonly y: number;
}

export interface TaskRowMenuProps {
  readonly task?: Task;
  readonly fromDetail?: boolean;
  readonly onFocus?: () => Promise<boolean>;
  readonly onCopy?: () => Promise<void>;
  readonly onSchedule?: (start: number, minutes: number) => Promise<void>;
  readonly onRelation?: (mode: TaskRelation) => void;
  readonly taskId: string;
  readonly taskTitle: string;
  /** 直接子任务数（存活）。`> 0` 时档位抬到 `popconfirm`。 */
  readonly childCount: number;
  readonly anchor: TaskRowMenuAnchor;
  readonly onClose: () => void;
  readonly onOpenDetail: (taskId: string) => void;
  /** 真的执行删除。撤销回执由宿主给（`resolveDangerTier` 判成 `undo` 的那一档）。 */
  readonly onDelete: (taskId: string) => void;
  /** 添加子任务（B2）。点击后宿主负责展开行内输入框。 */
  readonly onAddSubtask?: (parentId: string) => void;
  /**
   * 置顶 / 取消置顶（B5）。写的是 `Task.pinnedAt`，一次点击 = 一条 op；
   * 🔴 顺序**不在界面排** —— 置顶只改同分组内的次序那条判断住在 `@heyta/app-host`。
   */
  readonly onSetPinned?: (taskId: string, pinned: boolean) => void;
  /**
   * 这一条现在是不是置顶态（决定文案与图标）。
   * ⚠️ 由宿主用领域层的 `isPinned()` 算好传进来 —— 本层不许自己读 `pinnedAt` 选文案
   * （`packages/domain/src/entities.ts` 文件头明写了这条禁令）。
   */
  readonly pinned?: boolean;
  /**
   * 放弃 / 取消放弃（A1，2026-11-06 滴答对齐）。
   *
   * 🔴 这一格补的是**零入口**，不是"再加一个入口"：共享词汇表里 `abandon` / `unabandon`
   * 从 ADR-0083 起就有（`packages/ui/src/task-list/row-actions.ts`），移动端的行菜单
   * 一直在用（`apps/mobile/src/screens/TasksScreen.tsx`），而 `grep abandon apps/web/src`
   * 在补这一格之前是 **0** —— Web 用户没有"放弃"这个词，只有删除。
   *
   * 层级：**对象层**（改的是一条任务本身的状态，J2）。落点就是行菜单这一处，
   * 与"完成"不同（完成有 4 个入口，因为它的代价低且高频）。
   */
  readonly onSetAbandoned?: (taskId: string, abandoned: boolean) => void;
  /**
   * R3「跳过这一次」：把当前这一次跳过去（到期日推进到下一次，规则不动）。
   *
   * 🔴 **只有重复任务才有"这一次"** —— 所以宿主用一个单独的布尔
   * （`repeating`）说明"这条有规则"，而不是让本组件去读 `repeatRule`
   * （规则串的合法性判据在领域层，壳里不该再判一次）。
   */
  readonly onSkipOccurrence?: (taskId: string) => void;
  /** 这条任务有没有生效的重复规则。`false` / 省略 ⇒ 那一项不出现。 */
  readonly repeating?: boolean;
  /**
   * 这一条现在是不是已放弃态。由宿主用领域层 `isAbandoned()` 算好传进来 ——
   * 与 `pinned` 同一条纪律：本层不读 `abandonedAt` 选文案。
   */
  readonly abandoned?: boolean;
}

export function TaskRowMenu({
  task, fromDetail, onFocus, onCopy, onSchedule, onRelation,
  taskId,
  taskTitle,
  childCount,
  anchor,
  onClose,
  onOpenDetail,
  onDelete,
  onAddSubtask,
  onSetPinned,
  pinned = false,
  onSetAbandoned,
  onSkipOccurrence,
  repeating = false,
  abandoned = false,
}: TaskRowMenuProps): React.JSX.Element {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState(false);

  /**
   * 档位：**只描述事实，判定交给 `resolveDangerTier`**。
   * `collateralImpact` 的口径是"连带受影响的条目数"，对一条任务就是它的直接子任务数
   * （删除父任务之后 `buildTaskTree` 会把它们提到顶层，见 `@heyta/domain/subtasks.ts`）。
   */
  const tier = resolveDangerTier({
    affectedCount: 1,
    undoAvailable: isUndoableDeletion('task'),
    collateralImpact: childCount,
  });
  const deleteNeedsConfirm = tier === 'popconfirm';

  /**
   * 关闭策略查表，不在这里内联比较（`overlay-feedback.md` §3）：
   * `menu` 这一行是「背景 / Esc / 返回键都收走、不给 ×」。
   */
  const policy = closePolicyOf('menu');
  const closeIfAllowed = useCallback(
    (channel: 'scrim' | 'escape') => {
      const action = dismissActionFor(policy, channel === 'escape' ? policy.escape : policy.scrim);
      if (action === 'none') return;
      onClose();
    },
    [onClose, policy],
  );

  const childRef = useRef<HTMLDivElement>(null);
  const [nested, setNested] = useState<{ field: TaskPanel; trigger: HTMLElement }>();
  const [error, setError] = useState<'busy' | 'stale' | 'failed'>();
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const alive = useRef(true);
  const run: RunMenuAction = action => {
    if (saving.current) return;
    setError(undefined);
    const fail = (reason: unknown) => {
      if (!alive.current) return;
      setError(reason instanceof Error && reason.message === 'stale_slot' ? 'stale' : 'failed');
    };
    try {
      const result = action();
      if (!result) { onClose(); return; }
      saving.current = true;
      setPending(true);
      void result.then(ok => {
        if (!alive.current) return;
        if (ok === false) setError('busy');
        else onClose();
      }, fail).finally(() => {
        saving.current = false;
        if (alive.current) setPending(false);
      });
    } catch (reason) { fail(reason); }
  };
  useAnchoredLayer(panelRef, childRef, anchor, nested?.trigger);
  useLayoutEffect(() => {
    alive.current = true;
    panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    return () => { alive.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (!nested) return;
    const panel = childRef.current;
    const first = panel?.querySelector<HTMLElement>('[data-testid="task-tag-search"]') ??
      panel?.querySelector<HTMLElement>('[data-field-body] button:enabled, [data-field-body] input:enabled, [data-field-body] [role="button"]');
    (first ?? panel)?.focus({ preventScroll: true });
  }, [nested]);
  const back = () => {
    if (panelRef.current) delete panelRef.current.dataset.covered;
    nested?.trigger.focus({ preventScroll: true });
    setNested(undefined);
  };
  useEffect(() => {
    const inside = (target: EventTarget | null) => target instanceof Node &&
      (panelRef.current?.contains(target) || childRef.current?.contains(target));
    const outside = (event: Event) => {
      if (inside(event.target) || saving.current) return;
      onClose();
    };
    const scroll = (event: Event) => {
      if (!nested && !inside(event.target) && event.target !== document) onClose();
    };
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('touchstart', outside, true);
    window.addEventListener('scroll', scroll, true);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('touchstart', outside, true);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [onClose, nested]);

  const noTriggerRef = useRef<HTMLElement | null>(null);
  const menuKey = useMenuKeyboard({
    open: true,
    containerRef: panelRef,
    triggerRef: noTriggerRef,
    itemSelector: '[role="menuitem"],[role="menuitemradio"]',
    nestedOpen: !!nested || pending,
    focusOnOpen: false,
    // 焦点归还由宿主做（它才知道是哪一行触发的菜单），见文件头那段说明。
    focusTrigger: () => {},
    onClose: ({ refocusTrigger }) => {
      if (refocusTrigger) closeIfAllowed('escape');
      else onClose();
    },
  });

  const runDelete = (): void => {
    if (deleteNeedsConfirm && !confirming) {
      setConfirming(true);
      return;
    }
    run(() => onDelete(taskId));
  };

  /**
   * 本端为每个 id 提供的**内容**（词条 + 图标）；`null` = 本端这一档不提供。
   *
   * 🔴 这里**不**决定顺序、**不**决定分组、**不**决定哪一项算危险 ——
   * 那三件事在 `@heyta/ui` 的 `groupRowActions()` 里，id 集合在 `ROW_ACTION_IDS` 里。
   * 本组件只回答"这一项长什么样、点了做什么"。
   *
   * 2026-11-06（R14 入口契约 · C2）：改之前本文件自己写了一份 7 个 id 的清单，
   * 与共享层的 7 个**只交集 3 个**（`open` / `pin` / `delete`）—— 于是"放弃"在 Web 上
   * 根本没有词。现在词汇表只有一份：本文件里出现的每个 id 都必须先在 `ROW_ACTION_IDS`
   * 里存在，否则 `RowActionId` 类型就编译不过（判据 `docs/plans/r14-entry-table.mjs` 第 7 条）。
   */
  const hostContentOf = (
    id: RowActionId,
  ): { label: string; confirmingLabel?: string; icon: ReactNode } | null => {
    switch (id) {
      case 'open':
        return fromDetail ? null : { label: t('web.rowMenu.open'), icon: <PanelRightOpen size={ICON_SIZE.sm} aria-hidden="true" /> };
      // 设为今天（`dueToday`）：移动端左滑「排期」专用；web 在面单/拖放改到期，行菜单不提供。
      case 'dueToday':
        return null;
      case 'pin':
        return pinned || onSetPinned === undefined
          ? null
          : { label: t('web.rowMenu.pin'), icon: <Pin size={ICON_SIZE.sm} className="ht-row-menu__icon" /> };
      case 'unpin':
        return pinned && onSetPinned !== undefined
          ? { label: t('web.rowMenu.unpin'), icon: <PinOff size={ICON_SIZE.sm} className="ht-row-menu__icon" /> }
          : null;
      case 'addSubtask':
        return onAddSubtask === undefined
          ? null
          : {
              label: t('web.rowMenu.addSubtask'),
              icon: <ListPlus size={ICON_SIZE.sm} className="ht-row-menu__icon" />,
            };
      case 'skipOccurrence':
        /**
         * 只在**有生效规则**且宿主接了回调时才出现。
         * 判据不是"有没有下一次"（那要跑一次求值，而求值在领域层）——
         * 规则走到尽头时动作会拒绝并给一句人话，比这里悄悄少一项更好：
         * "我明明有重复任务，为什么菜单里没有跳过"是没法回答的。
         */
        return repeating && onSkipOccurrence !== undefined
          ? {
              label: t('web.rowMenu.skipOccurrence'),
              icon: <CalendarOff size={ICON_SIZE.sm} className="ht-row-menu__icon" />,
            }
          : null;
      case 'abandon':
        return abandoned || onSetAbandoned === undefined
          ? null
          : {
              label: t('web.rowMenu.abandon'),
              icon: <Archive size={ICON_SIZE.sm} className="ht-row-menu__icon" />,
            };
      case 'unabandon':
        return abandoned && onSetAbandoned !== undefined
          ? {
              label: t('web.rowMenu.unabandon'),
              icon: <ArchiveRestore size={ICON_SIZE.sm} className="ht-row-menu__icon" />,
            }
          : null;
      case 'select':
        // 多选在 Web 是**视图层**的一档（页头 `⋯` 的 `task-select-open`，进入之后由页头的
        // 批量条接管），不在行菜单里重复一枚 —— 入口表里那一行的层级就是视图。
        return null;
      case 'delete':
        return {
          label: t('web.rowMenu.delete'),
          // 共享契约里的"第二下要显示的字"：省略它，就地确认退化成"连点两下"。
          confirmingLabel: t('web.rowMenu.confirmDelete'),
          icon: null,
        };
    }
  };

  /**
   * 本端这一档实际提供的项。
   *
   * 🔴 **遍历共享层那份 id 清单**，不是自己再排一遍：id 集合、顺序、分组、危险档
   * 四件事因此结构上不可能与本端另一处（或多端之间）分家。
   */
  const available: readonly RowAction[] = ROW_ACTION_IDS.flatMap((id) => {
    const content = hostContentOf(id);
    return content === null
      ? []
      : [{ id, label: content.label, confirmingLabel: content.confirmingLabel, icon: content.icon }];
  });
  const { safe, danger } = groupRowActions(available);

  /**
   * 画一项。**只画，不排** —— 进来的 `action` 已经由 `groupRowActions()` 定过组与序。
   *
   * ⚠️ 每一项的 testid 保留历史名字（`task-row-menu-move` / `-add-subtask` 等）：
   * 它们是 e2e 与既有用例的锚点；改名的收益只是"和 id 一样"，代价是一批断言跟着漂。
   */
  const renderRowAction = (action: RowAction): ReactNode => {
    switch (action.id) {
      case 'open':
        return (
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="ht-row-menu__item"
            data-testid="task-row-menu-open"
            onClick={() => {
              onClose();
              onOpenDetail(taskId);
            }}
          >
            {action.icon}{action.label}
          </button>
        );

      // 设为今天（`dueToday`）：移动端左滑专用，web 行菜单不提供（在面单改到期）。
      case 'dueToday':
        return null;

      /*
        置顶 / 取消置顶（B5，2026-11-04 滴答对齐）。
        🔴 这一格**不是新功能**：字段（`Task.pinnedAt`）、动作（`TaskActions.setPinned`）、
        出口排序（`byPinnedFirst` 只作用于同分组内，ADR-0083 §3.2）、移动端的菜单项
        （`TasksScreen.tsx`）全都早就在 —— Web 上缺的只有这一枚按钮。
        ⚠️ 但浏览器腿量出来**展示**那一半当时也是缺的：行序走的是领域的
        `sortTasks`，它当时不看 `pinnedAt`，所以点了之后字段写了、行不动。
        那一档补在 `packages/domain/src/task-order.ts`（唯一那份），不在这里补。
        文案与图标跟着**当前状态**换（置顶过的那条再点一次是取消），当前态由宿主
        用领域层 `isPinned()` 算好传进来，本层不读 `pinnedAt` 选文案。
      */
      case 'pin':
      case 'unpin':
        return (
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="ht-row-menu__item"
            data-testid="task-row-menu-pin"
            onClick={() => {
              run(() => onSetPinned?.(taskId, !pinned));
            }}
          >
            {action.icon}
            {action.label}
          </button>
        );

      /* B2: 添加子任务 */
      case 'addSubtask':
        return (
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="ht-row-menu__item"
            data-testid="task-row-menu-add-subtask"
            onClick={() => {
              onClose();
              onAddSubtask?.(taskId);
            }}
          >
            {action.icon}
            {action.label}
          </button>
        );

      /* R3「跳过这一次」：对象层、代价低于删除（一条普通 UPD，⌘Z 能撤回来）。 */
      case 'skipOccurrence':
        return (
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="ht-row-menu__item"
            data-testid="task-row-menu-skip-occurrence"
            onClick={() => {
              run(() => onSkipOccurrence?.(taskId));
            }}
          >
            {action.icon}
            {action.label}
          </button>
        );

      /*
        A1: 放弃 / 取消放弃（第五态，ADR-0083 §3.1）。
        🔴 补的是**零入口**：共享词汇表（`abandon` / `unabandon`）与移动端的行菜单
        从 ADR-0083 起就有这个词，而 `grep abandon apps/web/src` 一直是 0 ——
        Web 用户没有"放弃"，只有删除（那是另一档代价，J5）。
        层级是**对象层**（改的是一条任务本身的状态，J2）；代价低于删除 ⇒ 不进危险组。
      */
      case 'abandon':
      case 'unabandon':
        return (
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="ht-row-menu__item"
            data-testid="task-row-menu-abandon"
            onClick={() => {
              run(() => onSetAbandoned?.(taskId, !abandoned));
            }}
          >
            {action.icon}
            {action.label}
          </button>
        );

      /* 危险项：分隔线以下那一组。它由共享层的分组决定，不是在这里挑位置。 */
      case 'delete':
        return (
          <Fragment>
            {confirming ? (
              <p className="ht-row-menu__consequence" role="status" data-testid="task-row-menu-consequence">
                {t('web.rowMenu.childConsequence', { count: childCount })}
              </p>
            ) : null}
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="ht-row-menu__item ht-row-menu__item--danger"
              data-testid="task-row-menu-delete"
              onClick={runDelete}
            >
              <Trash2 size={ICON_SIZE.sm} aria-hidden="true" />
              {confirming ? (action.confirmingLabel ?? action.label) : action.label}
            </button>
            {confirming ? (
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="ht-row-menu__item"
                data-testid="task-row-menu-cancel"
                onClick={() => {
                  setConfirming(false);
                }}
              >
                {t('web.rowMenu.cancel')}
              </button>
            ) : null}
          </Fragment>
        );

      case 'select':
        // `hostContentOf` 对本端这一档恒给 `null`（多选是视图层的一档），走不到这里。
        return null;
    }
  };

  return createPortal(
    <>
    <div ref={panelRef} role="menu" aria-label={t('web.rowMenu.label', { title: taskTitle })}
      aria-busy={pending} className="ht-row-menu" data-testid="task-row-menu"
      onClickCapture={event => {
        if (pending) { event.preventDefault(); event.stopPropagation(); }
      }}
      onKeyDown={event => {
        if (pending) { event.preventDefault(); event.stopPropagation(); return; }
        if (nested) return;
        const target = event.target as HTMLElement;
        if (taskLayerKey(event.key, false, false) === 'expand' && target.hasAttribute('aria-haspopup')) {
          event.preventDefault();
          event.stopPropagation();
          target.click();
          return;
        }
        menuKey(event);
      }}>
      {task && <div role="presentation" className="ht-row-menu__context-name" title={taskTitle}>{taskTitle}</div>}
      {error && <div className="ht-row-menu__error" role="alert">
        {t(error === 'busy' ? 'web.rowMenu.focusBusy' : error === 'stale' ? 'web.rowMenu.stale' : 'web.rowMenu.failed')}
      </div>}
      {task && onSchedule && <TaskQuickActions task={task} run={run} onCopy={onCopy} onFocus={onFocus}
        onSchedule={onSchedule} show={(field, trigger) => {
          setConfirming(false);
          setError(undefined);
          setNested({ field, trigger });
        }} />}
      {safe.map(action => <Fragment key={action.id}>{renderRowAction(action)}</Fragment>)}
      <div className="ht-row-menu__sep" role="separator" />
      {danger.map(action => <Fragment key={action.id}>{renderRowAction(action)}</Fragment>)}
    </div>
    {task && nested && <div ref={childRef} className="ht-row-menu__panel" role="dialog"
      data-testid="task-action-panel" data-field={nested.field} tabIndex={-1} aria-label={t(panelLabels[nested.field])}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        event.stopPropagation();
        const target = event.target as HTMLElement;
        if (taskLayerKey(event.key, true, target.matches('input, textarea, select, [contenteditable], [role="gridcell"]')) === 'back') {
          event.preventDefault();
          back();
        } else if (event.key === 'Tab') {
          const items = childRef.current?.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, [tabindex="0"]');
          if (!items?.length) return;
          const first = items[0], last = items[items.length - 1];
          if (event.shiftKey ? target === first : target === last) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }
      }}>
      <button type="button" className="ht-row-menu__item ht-row-menu__panel-back" aria-label={t('web.rowMenu.back')}
        data-testid="task-panel-back" onClick={back}>
        <ArrowLeft size={ICON_SIZE.sm} aria-hidden="true" />{t(panelLabels[nested.field])}
      </button>
      <div data-field-body="">
        {nested.field === 'relations' ? <>
          <button type="button" className="ht-row-menu__item" data-testid="task-relation-parent"
            onClick={() => { onClose(); onRelation?.('parent'); }}>
            <CornerDownRight size={ICON_SIZE.sm} aria-hidden="true" />{t('web.rowMenu.parent')}
          </button>
          <button type="button" className="ht-row-menu__item" data-testid="task-relation-dependency"
            onClick={() => { onClose(); onRelation?.('dependency'); }}>
            <Link2 size={ICON_SIZE.sm} aria-hidden="true" />{t('web.rowMenu.dependency')}
          </button>
        </> : <TaskFieldPanel task={task} field={nested.field} onDone={() => { if (alive.current) onClose(); }} />}
      </div>
    </div>}
    </>, document.body,
  );
}

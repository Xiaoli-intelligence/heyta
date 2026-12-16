/** 清单归属与标签编辑。任务行展示标签，详情和快捷面板复用选择器。 */
import { useEffect, useRef, useState } from 'react';
import { cssVar, ICON_SIZE } from '@heyta/design-system';

import { FormField } from '../../lib/form/FormField.js';
import { useI18n } from '@heyta/i18n';
import {
  indexTags,
  isLive,
  parseCategorySlot,
  resolveTagIds,
  resolveTags,
  type Tag,
  type Task,
} from '@heyta/domain';
import { ChevronDown, Plus, Search, SlidersHorizontal, Tag as TagIcon } from 'lucide-react';

import { selectChildProjects, selectTopLevelProjects, useProjectStore } from '../projects/store.js';
import { moveBlockedForTask } from '../share/share-move-guards.js';
import { useTaskStore } from './store.js';
import './task-field-panel.css';

const summaryResetStyle: React.CSSProperties = {
  listStyle: 'none',
};

const organizerShellStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: cssVar('space.2'),
  position: 'relative',
};

/**
 * 标签胶囊的五档语义配色槽位（1..5，亮暗双主题对比度全部 ≥ AA）。
 * 显式设过 `tag.color` 则映射其槽位；未设则按标签名确定性散列，同名同色。
 */
export function tagToneOf(tag: Pick<Tag, 'name' | 'color'>): 1 | 2 | 3 | 4 | 5 {
  const explicit = parseCategorySlot(tag.color);
  if (explicit !== undefined) {
    return (((explicit - 1) % 5) + 1) as 1 | 2 | 3 | 4 | 5;
  }
  let hash = 0;
  for (let i = 0; i < tag.name.length; i += 1) {
    hash = (hash * 31 + tag.name.charCodeAt(i)) | 0;
  }
  return ((Math.abs(hash) % 5) + 1) as 1 | 2 | 3 | 4 | 5;
}

export function TagChips({ task }: { task: Task }): React.JSX.Element | null {
  const projectState = useProjectStore();
  const assignedTags = resolveTags(task.tagIds, indexTags(projectState.tags));
  if (assignedTags.length === 0) return null;

  return (
    <>
      {assignedTags.map((tag) => (
        <span
          key={tag.id}
          className={`ht-row__tag ht-row__tag--${String(tagToneOf(tag))}`}
          data-testid="task-chip-tag"
        >
          {tag.name}
        </span>
      ))}
    </>
  );
}

export interface ProjectMoveOption {
  readonly id: string;
  readonly label: string;
  readonly blocked: boolean;
}

export interface ProjectMoveModel {
  readonly options: readonly ProjectMoveOption[];
  readonly inboxBlocked: boolean;
  readonly moveUnavailable: boolean;
}

/**
 * 「整理」里那颗清单下拉的全部判据：目的地、收集箱是否可达、整颗下拉是否该灰掉。
 * 抽成钩子是为了让编辑本体与宿主读同一份数据，不把 `moveBlockedForTask` 的逻辑抄两遍。
 */
export function useProjectMoveModel(task: Task): ProjectMoveModel {
  const projectState = useProjectStore();
  const tops = selectTopLevelProjects(projectState);

  /** 清单下拉的选项：顶层 + 其子清单（领域层只支持一层）。 */
  const projectOptions = tops.flatMap((top) => [
    { id: top.id, label: top.name },
    ...selectChildProjects(projectState, top.id).map((child) => ({
      id: child.id,
      // 缩进表示层级。用全角空格而不是 `padding` —— `<option>` 的 padding
      // 在各浏览器上表现不一致，而"子清单看起来和顶层一样"会让人选错。
      label: `　${child.name}`,
    })),
  ]);

  /*
   * 🔴 ADR-0067 补二的**界面那一半**：跨共享边界的"换清单"在 M2 期间不提供。
   * 判据不在这份文件里（`moveBlockedForTask` → app-host 的 `crossesShareBoundary`，
   * 与派发器抛错用的是同一句），这里只做一件事：把做不到的目的地标成 `disabled`。
   *
   * ⚠️ 为什么是**灰掉**而不是从菜单里删掉：删掉的话用户看到的是"我的共享清单不见了"，
   * 那是另一种"界面坏了"。灰掉 + 一句为什么，才是"这件事现在不能做"。
   * 反过来，只把错误文案改对（"这一步没保存成功，可以重试"）也不够 —— 那句话在这里
   * 是假的：重试多少次都不会成功。
   */
  const inboxBlocked = moveBlockedForTask(task.id, undefined);
  const options = projectOptions.map((option) => ({
    ...option,
    blocked: moveBlockedForTask(task.id, option.id),
  }));

  /*
   * "没有可去的目的地"判的是**去掉它现在所在那一格之后**还剩不剩得去的地方：
   * 一条共享清单里的任务，它自己那条清单仍然"不跨边界"（原地不动当然合法），
   * 所以只看"有没有灰的"会永远算不出"没地方可去"，那一枚下拉就会一直亮着、
   * 而里面除了当前值什么都没有 —— 用户点开它看到的是一个只有一项的下拉框。
   *
   * 🔴 2026-10-25 修：判据写成"**除了它现在待的那一格以外**，还有没有能去的地方"。
   * 收集箱本身被阻断、且所有清单都不可去（或就是当前清单）⇒ 整颗下拉才灰掉。
   */
  const moveUnavailable =
    inboxBlocked && options.every((option) => option.blocked || option.id === task.projectId);

  return { options, inboxBlocked, moveUnavailable };
}

/** 新建标签后聚焦该选项，勾选时再关联任务。 */
export function TagPickerField({
  task,
  onSetTags,
}: {
  task: Task;
  onSetTags: (tagIds: string[]) => void | Promise<void>;
}): React.JSX.Element {
  const { t } = useI18n();
  const { tags, addTag } = useProjectStore();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);
  const focusAfterCreate = useRef<string | undefined>(undefined);
  const choices = useRef<HTMLDivElement>(null);
  const pending = useRef(Promise.resolve());
  const [changes, setChanges] = useState<{ id: string; checked: boolean }[]>([]);
  const search = query.trim().toLowerCase();
  const effectiveTagIds = resolveTagIds(task.tagIds, indexTags(tags));

  useEffect(() => {
    if (creating || !focusAfterCreate.current) return;
    const inputs = choices.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    const target = Array.from(inputs ?? []).find(input => input.value === focusAfterCreate.current);
    if (target) {
      target.focus();
      focusAfterCreate.current = undefined;
    }
  }, [creating, tags]);

  // 本地写入完成前先显示用户刚勾选的状态，失败只回退该次操作，后续选择仍然有效。
  const checkedIds = new Set(effectiveTagIds);
  for (const change of changes) {
    if (change.checked) checkedIds.add(change.id);
    else checkedIds.delete(change.id);
  }
  function toggle(id: string) {
    const change = { id, checked: !checkedIds.has(id) };
    setChanges(list => [...list, change]);
    setFailed(false);
    pending.current = pending.current.then(async () => {
      // 每次轮到自己的写入时再读全量，防止快速连选覆盖前一项或同步来的其他标签。
      const latest = useTaskStore.getState().entities.tasks[task.id];
      if (!latest || !isLive(latest) || latest.purgedAt !== undefined) return setFailed(true);
      const ids = resolveTagIds(latest.tagIds, indexTags(useProjectStore.getState().tags));
      if (ids.includes(id) !== change.checked) {
        await onSetTags(change.checked ? [...ids, id] : ids.filter(item => item !== id));
      }
    }).catch(() => setFailed(true)).finally(() => {
      setChanges(list => list.filter(item => item !== change));
    });
  }

  async function createTag() {
    if (creating || !canCreate) return;
    setCreating(true);
    setFailed(false);
    try {
      const id = await addTag(query.trim());
      focusAfterCreate.current = id;
    } catch {
      setFailed(true);
    } finally {
      setCreating(false);
    }
  }

  /**
   * 标签复选框的**两层**排列（ADR-0090）：顶层标签后紧跟它的子标签（缩进）。
   * 只显示活着的标签；父已被删的子标签作为孤儿**按顶层**列出（否则任务上那个
   * 勾选就没法取消了）。
   */
  const liveTags = tags.filter(isLive);
  const liveById = new Map(liveTags.map((tag) => [tag.id, tag] as const));
  const childrenByParent = new Map<string, typeof liveTags>();
  for (const tag of liveTags) {
    if (tag.parentId === undefined || !liveById.has(tag.parentId)) continue;
    const list = childrenByParent.get(tag.parentId);
    if (list === undefined) childrenByParent.set(tag.parentId, [tag]);
    else list.push(tag);
  }
  const tagRows: { tag: (typeof liveTags)[number]; depth: number }[] = [];
  for (const tag of liveTags) {
    if (tag.parentId !== undefined && liveById.has(tag.parentId)) continue; // 子/孤儿后排
    tagRows.push({ tag, depth: 0 });
    for (const child of childrenByParent.get(tag.id) ?? []) tagRows.push({ tag: child, depth: 1 });
  }
  for (const tag of liveTags) {
    if (tag.parentId !== undefined && !liveById.has(tag.parentId)) tagRows.push({ tag, depth: 0 });
  }

  const rows = tagRows.filter(({ tag }) => tag.name.toLowerCase().includes(search));
  const matching = rows.filter(({ tag }) => tag.name.toLowerCase() === search);
  const canCreate = !!search && matching.length === 0;
  return (
    <fieldset className="ht-task-tags" aria-label={t('web.organize.tagsLegend')}>
      <legend>{t('web.organize.tagsLegend')}</legend>
      <label className="ht-task-tags__search">
        <Search size={ICON_SIZE.sm} aria-hidden="true" />
        <input
          type="search"
          aria-label={t('web.organize.findTag')}
          placeholder={t('web.organize.findTag')}
          data-testid="task-tag-search"
          value={query}
          readOnly={creating}
          onChange={event => setQuery(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.key !== 'Enter') return;
            event.preventDefault();
            if (matching.length === 1) toggle(matching[0]!.tag.id);
            else if (!rows.length) void createTag();
          }}
        />
      </label>
      {failed && <p className="ht-task-field__error" role="alert">{t('web.organize.saveFailed')}</p>}
      {!liveTags.length && !search && <p className="ht-type-caption">{t('web.organize.noTags')}</p>}
      <div ref={choices} className="ht-task-tags__choices" aria-busy={changes.length > 0}>
        {rows.map(({ tag, depth }) => {
          const checked = checkedIds.has(tag.id);
          const parent = depth && tag.parentId ? liveById.get(tag.parentId)?.name : undefined;
          const label = parent ? parent + ' / ' + tag.name : tag.name;
          return (
            <label key={tag.id} className="ht-task-field__choice" data-child={!!parent && !search || undefined}>
              <TagIcon size={ICON_SIZE.sm} aria-hidden="true" />
              <span>{search ? label : tag.name}</span>
              <input
                value={tag.id}
                type="checkbox"
                checked={checked}
                aria-label={t('web.organize.tagToggle', { name: label, title: task.title })}
                onChange={() => toggle(tag.id)}
              />
            </label>
          );
        })}
        {canCreate && <button type="button" className="ht-task-field__choice ht-task-field__create"
          data-testid="task-tag-create" disabled={creating} onClick={() => void createTag()}>
          <Plus size={ICON_SIZE.sm} aria-hidden="true" />
          <span>{t('web.organize.createTag', { name: query.trim() })}</span>
        </button>}
      </div>
    </fieldset>
  );
}

/** 同时展示清单和标签的表单。 */
export function OrganizerField({
  task,
  onMoveToProject,
  onSetTags,
}: {
  task: Task;
  /** 传 `undefined` 表示移出清单（收集箱）。 */
  onMoveToProject: (projectId: string | undefined) => void;
  /** 传**整组**。算"用户想要哪一组"是本组件的责任。 */
  onSetTags: (tagIds: string[]) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const { options, inboxBlocked, moveUnavailable } = useProjectMoveModel(task);

  return (
    <>
      <FormField
        id="organize-project-select"
        label={t('web.organize.projectLabel')}
      >
        {(field) => (
          <>
          <div className="ht-input-field__select">
            <select
              {...field}
              // 与视觉标签**同名会撞**（读屏与验收都靠这个定位），
              // 所以 aria-label 带上任务标题做区分。
              aria-label={t('web.organize.projectSelect', { title: task.title })}
              data-testid="organize-project-select"
              disabled={moveUnavailable}
              value={task.projectId ?? ''}
              onChange={(event) => {
                const next = event.target.value;
                // 空字符串 = 「收集箱」。传 `undefined` 而不是 `''` ——
                // app-host 会把它写成 `null`（清除该字段）。
                onMoveToProject(next === '' ? undefined : next);
              }}
            >
              <option value="" disabled={inboxBlocked}>
                {t('web.organize.inbox')}
              </option>
              {options.map((option) => (
                <option
                  key={option.id}
                  value={option.id}
                  disabled={option.blocked}
                  title={option.blocked ? t('web.organize.moveBlockedShared') : undefined}
                >
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown size={ICON_SIZE.sm} aria-hidden="true" />
          </div>
          {/* 🔴 灰掉必须配一句人读得懂的话。
              这一句**原先是 `<label>` 里的最后一个孩子**，我重写那一块时把它丢了 ——
              `share-move-affordance.spec.tsx` 当场红（"灰掉必须配一句人读得懂的话"）。
              它属于**控件那一侧**，所以现在挂在 `FormField` 的控件槽里，
              与 `hint` 同一个位置语义（但它是 `role="status"`，会被读屏播报）。 */}
          {moveUnavailable ? (
            <p
              className="ht-input-field__hint"
              role="status"
              data-testid="organize-move-blocked"
            >
              {t('web.organize.moveBlockedShared')}
            </p>
          ) : null}
          </>
        )}
      </FormField>

      <TagPickerField key={task.id} task={task} onSetTags={onSetTags} />
    </>
  );
}

/**
 * 行尾那一整块：只读 chip + 展开机关 + 玻璃浮层，浮层里装的是 `OrganizerField`。
 *
 * ⚠️ 工单 §8.147 起宿主**只在窄档**挂它（`taskPaneInColumn` 为假）——
 * 宽档行上只剩 `TagChips`，编辑本体住在详情列那一格。
 */
export function TaskOrganizer({
  task,
  onMoveToProject,
  onSetTags,
}: {
  task: Task;
  /** 传 `undefined` 表示移出清单（收集箱）。 */
  onMoveToProject: (projectId: string | undefined) => void;
  /** 传**整组**。算"用户想要哪一组"是本组件的责任。 */
  onSetTags: (tagIds: string[]) => void;
}): React.JSX.Element {
  const { t } = useI18n();

  return (
    <span style={organizerShellStyle}>
      {/*
        🔴 这里**不再显示清单归属** —— 归属由共享 `TaskBadges` 的那一槽负责
        （两端同一份）。此前它在这里也画一枚 chip，于是归属进了元信息槽之后
        **同一行里出现两遍清单名**。抽取的收尾动作是删掉旧的那份（AGENTS §3.5）。
        标签 chip 留下：共享层没有标签徽章，这里就是它的唯一显示位。
      */}
      <TagChips task={task} />

      <details>
        {/*
          🔴 无障碍名必须带上**是哪一条任务**：读屏用户在一长串列表里听到
          二十个「整理」而无从分辨要给哪个任务归类。
        */}
        <summary
          aria-label={t('web.organize.summary', { title: task.title })}
          /*
            🔴 `data-testid` 不是可有可无的：任务行上**不止一个** `<details>` ——
            后来「备注」也加了一个。此前 e2e 用 `row.locator('summary')` 这种
            **结构选择器**，第二个 disclosure 一出现就变成 strict-mode violation，
            而失败信息指向的是断言，不是"你加了个并列元素"。
            给它一个稳定的钩子，测试就不再依赖"这一行里有几个 summary"。
          */
          data-testid="task-organize-summary"
          style={summaryResetStyle}
        >
          <SlidersHorizontal size={ICON_SIZE.sm} aria-hidden="true" />
        </summary>

        {/*
          🔴 工单 H11：这一枚浮层**不再** `position: absolute`。
          绝对定位的后代不计入滚动宿主的 `scrollable overflow`，而外壳钉死之后
          宿主是 `.ht-content` —— 实测滚到底仍差 78px（判据与数字在
          `e2e/tests/shell-no-document-scroll.spec.ts` W2）。现在走
          `material.css` 的 `.ht-material__row-slot` + `.ht-material__row-pop`：零高度的槽 +
          流内的本体，视觉与原来逐字相同（同一批 token），但"够得着"变成结构性质。
        */}
        <div className="ht-material__row-slot">
          <div className="ht-material ht-material__row-pop">
            <OrganizerField
              task={task}
              onMoveToProject={onMoveToProject}
              onSetTags={onSetTags}
            />
          </div>
        </div>
      </details>
    </span>
  );
}

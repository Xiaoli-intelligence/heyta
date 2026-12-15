import { ICON_SIZE } from '@heyta/design-system';
/**
 * 清单与标签面板（侧栏）—— **只剩接线**
 * ==========================================
 *
 * M3 第九刀（projects）：行的骨架 / 层级 / 计数口径全部搬进
 * `@heyta/ui` 的 `OrganizerList` + `projects/model.ts`（与移动端同一份源码）。
 * 本文件现在只回答四件**宿主才有答案**的事：
 *
 *   1. 文案（`web.projects.*` / `web.tags.*`）；
 *   2. 数据从哪来（`useProjectStore` / `useTaskStore`）；
 *   3. 平台特有物：创建对话框 + `<ColorSlotPicker>`；
 *   4. 点一行之后要做什么 —— **必须经由 `onFilterWith`，不能直接 `tasks.setFilter`**。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 点清单必须经由 `onFilterWith`，不能直接 `tasks.setFilter`
 *
 * 侧栏在**所有视图**下都渲染（任务 / 四象限 / 习惯 / 番茄 / 时间线 / 成长 / 设置），
 * 而清单筛选只对**任务视图**有意义。直接 `setFilter` 会让"人在习惯页、点某个清单"
 * 看起来**点了没反应** —— 筛选真的变了，但当前视图不读它。
 * 所以"点清单 = 切回任务视图 + 改筛选"这件事由宿主（`App.tsx` 的 `goToFilter`）
 * 统一决定；本组件只负责把**用户选了哪个**报上去。
 *
 * 用 prop 而不是在这里 `import` 视图切换，是因为"当前在哪个视图"是宿主的
 * 状态 —— 组件去猜它就会在下一个视图加进来时漂移。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 `HeytaUiProvider` 必须挂在本文件内
 *
 * 侧栏与 `App.tsx` 里 `tasks` 那棵树的 Provider 是**兄弟节点**，不会互相覆盖。
 * 少这一层时类型与单测都不会红，只有运行时抛
 * 「useHeytaUiTheme 必须在 <HeytaUiProvider> 内使用。」——
 * `check:ui-provider` 盯的就是这件事（`OrganizerList` 已登记）。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 没装进共享层的（逐条：证据 + 影响 + 最小一步）
 *
 *   1. **新建清单 / 标签的输入框与按钮**：web 是 DOM `<form><input>`（要处理
 *      iOS Safari 聚焦缩放：字号 ≥16px），mobile 是 kit `TextField` + `Button`。
 *      与 `HabitsView` 同一条处置（composer 留宿主），理由见
 *      `packages/ui/src/projects/model.ts` 文件头第 1 条。
 *   2. **取色入口**：`ColorSlotPicker` 是 DOM 实现（展开式 + `Esc`），
 *      mobile 目前没有清单取色入口 —— 经 `renderItemExtra` 插槽接入。
 *   3. **删除前的二次确认**：迁移前后都是**直接删**（软删除墓碑），本刀不变。
 *
 * ⚠️ 计数位现在**只在 > 0 时渲染**（共享层统一，与 `App.tsx` 的 `NavButton`
 * 同一条规则）。迁移前空清单上会常驻一个 `0` —— 这是**可见的行为变化**。
 */

import { useEffect, useMemo, useState } from 'react';
import { useI18n, type MessageKey } from '@heyta/i18n';
import {
  folderTargetsFor,
  liveTaskCountsByProject,
  parseCategorySlot,
  tagTargetsFor,
  parseProjectIcon,
} from '@heyta/domain';
import { SidebarRowActions } from '../shell/SidebarRowActions.js';
import { Archive, ChevronRight, Folder, List, Plus, UserPlus } from 'lucide-react';
import {
  archivedProjects,
  directChildCountsByProject,
  FolderPicker,
  folderRejectionMessageKey,
  HeytaUiProvider,
  OrganizerList,
  liveTaskCountsByTag,
  openTagCounts,
  openTaskCounts,
  rejectionReasonOf,
  toOrganizerTree,
  toTagTree,
} from '@heyta/ui';

import { ColorSlotPicker } from '../categories/ColorSlotPicker.js';
import { CategoryCreateDialog, type CategoryCreateKind } from '../categories/CategoryCreateDialog.js';
import { ProjectSettings } from './ProjectSettings.js';
import { PROJECT_GLYPHS } from './project-glyphs.js';
import { JoinSharedListDialog } from '../share/JoinSharedListDialog.js';
import { extractShareToken, searchWithoutShareToken } from '../share/join-link.js';
import { useTaskStore, type TaskFilter } from '../tasks/store.js';
import { hasSyncSession } from '../sync/session-visible.js';
import { useSyncStore } from '../sync/store.js';
import { useProjectStore } from './store.js';
import { tagToneOf } from '../tasks/TaskOrganizer.js';
import { tagRejectionMessageKey } from '../tags/rejection.js';
import { UndoReceipt } from '../../lib/feedback/UndoReceipt.js';
import { restoreOrRefuse, undoReceiptFor } from '../../lib/feedback/undo-receipt.js';

export function ProjectsPanel({
  onFilterWith,
  layoutActions,
  onColumnCreated,
  betweenSections,
  showTagsSection = true,
}: {
  /** 用户选了某个清单 / 标签。宿主负责切视图并落筛选（见文件头）。 */
  onFilterWith: (filter: TaskFilter) => void;
  layoutActions?: React.ReactNode;
  onColumnCreated?: (id: string) => void;
  /** 插在清单和标签之间的侧栏区块。 */
  betweenSections?: React.ReactNode;
  /** 是否渲染「标签」分区（由设置 → 智能清单的三态可见性裁决）。 */
  showTagsSection?: boolean;
}) {
  const { t } = useI18n();
  const renderActions = (item: { name: string }, actions: React.ReactNode) => (
    <SidebarRowActions title={item.name}>{actions}</SidebarRowActions>
  );
  const projects = useProjectStore();
  const tasks = useTaskStore();
  const [folded, setFolded] = useState<Record<'project' | 'tag', ReadonlySet<string>>>(
    () => ({ project: new Set(), tag: new Set() }),
  );
  const navigation = (kind: 'project' | 'tag', currentId: string | undefined) => ({
    currentId,
    collapsed: folded[kind],
    renderCount: (count: number, testId: string) => (
      <span className="ht-nav__count" data-testid={testId}>{count}</span>
    ),
    renderToggle: (item: { id: string; name: string }, expanded: boolean) => (
      <button
        type="button"
        className="ht-sidebar__branch"
        data-testid={`${kind}-${item.id}-toggle`}
        aria-expanded={expanded}
        aria-label={expanded ? t('web.projects.collapseGroup', { name: item.name }) : t('web.projects.expandGroup', { name: item.name })}
        onClick={() => setFolded(previous => {
          const next = new Set(previous[kind]);
          if (next.has(item.id)) next.delete(item.id);
          else next.add(item.id);
          return { ...previous, [kind]: next };
        })}
      >
        <ChevronRight size={ICON_SIZE.xs} aria-hidden="true" />
      </button>
    ),
  });
  const [createKind, setCreateKind] = useState<CategoryCreateKind | null>(null);
  /**
   * 「移入文件夹」被领域层拒绝时那一句人话（候选集本来就按同一条规则筛过，
   * 走到这里通常是**另一端刚改了这棵树**）。
   * 🔴 不许吞：吞掉的后果是"点了没反应"，而数据什么都没变。
   */
  const [folderError, setFolderError] = useState('');
  /** 标签「换父」被拒时的同一句人话（与 `folderError` 同一条纪律：不吞）。 */
  const [tagError, setTagError] = useState('');
  /**
   * 「显示已归档」。默认关 —— 与迁移前那个选择器逐字一致（归档 = 从列表里消失）。
   *
   * 🔴 它不是装饰，是**归档这扇门的一半**：`toOrganizerTree` 不开这个开关就把
   *    `archived === true` 全滤掉，而侧栏之外再没有已归档视图。少了这一半，
   *    界面上每一次归档都是**单向门** —— 数据还在、也照样同步，就是永远回不来。
   * ⚠️ 按钮只在真有一条已归档时出现：一个点开永远什么都不会变多的按钮，
   *    是"这按钮是不是坏了"那种噪音。
   */
  const [showArchived, setShowArchived] = useState(false);
  /**
   * 「加入共享清单」对话框（被邀请者贴 token 入群；ADR-0062 W4）。
   * 挂在这里是因为侧栏清单区就是"清单从哪来"的地方：新建（+）与
   * 接受别人的邀请是同一层级的两个来源。
   */
  const [joinOpen, setJoinOpen] = useState(false);
  /** 从分享链接（`?shareToken=`）带进来的 token：对话框打开时预填（W6 链接落点）。 */
  const [joinToken, setJoinToken] = useState<string | undefined>(undefined);
  useEffect(() => {
    // W6 分享链接落点：`{应用地址}?shareToken=…`（buildShareJoinLink）。朋友点开
    // 链接 ⇒ 应用起来后直接打开入群对话框、token 预填。消费完立刻把参数从地址栏
    // 摘掉（replaceState 不留历史）：刷新不重弹，且 token 不长期躺在地址栏里。
    // 取/摘都走 `join-link.ts` 的纯函数 —— 与生产端 `buildShareJoinLink`
    // 同一份约定，round-trip 判据在 `tests/join-link.spec.ts`。
    const token = extractShareToken(window.location.search);
    if (token === undefined) return;
    const rest = searchWithoutShareToken(window.location.search);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest === '' ? '' : `?${rest}`}${window.location.hash}`);
    setJoinToken(token);
    setJoinOpen(true);
  }, []);
  // 共享入口的可见性判据：同步已配置（有地址 + 有令牌）。「判断」在 store 形状上，
  // 不在这里复制 configure 逻辑 —— 两处各判一遍就是两套"已登录"标准。
  const syncConfigured = useSyncStore((s) => hasSyncSession(s.baseUrl, s.token));
  // 层级与计数口径都在共享层（`toOrganizerTree` / `openTaskCounts`）。
  const archivedCount = useMemo(
    () => archivedProjects(projects.projects).length,
    [projects.projects],
  );
  const tree = useMemo(
    () => toOrganizerTree(projects.projects, { includeArchived: showArchived }),
    [projects.projects, showArchived],
  );
  /**
   * 「移入文件夹」的候选集 —— 与移动端调的是**同一个领域函数**
   * （`folderTargetsFor` = `validateProjectParentChange` 的逐目标展开）。
   * 两端各筛一遍迟早漂成两套标准，而漂移的症状是"手机上能选、电脑上不能选"。
   */
  const folderTargets = useMemo(
    () =>
      new Map(
        projects.projects.map((project) => [
          project.id,
          folderTargetsFor(projects.projects, project.id),
        ]),
      ),
    [projects.projects],
  );
  const parentOf = (id: string): string | undefined =>
    projects.projects.find((project) => project.id === id)?.parentId ?? undefined;
  /** 按 id 取清单实体（设置控件要读它的四个设置字段）。 */
  const projectById = (id: string) => projects.projects.find((project) => project.id === id);
  const tagNodes = useMemo(() => toTagTree(projects.tags), [projects.tags]);
  /**
   * 标签「挂到哪个父标签下」的候选集 —— 与清单侧同一个形状，
   * 调的是领域函数 `tagTargetsFor`（`validateTagParentChange` 的逐目标展开）。
   */
  const tagTargets = useMemo(
    () =>
      new Map(
        projects.tags.map((tag) => [tag.id, tagTargetsFor(projects.tags, tag.id)]),
      ),
    [projects.tags],
  );
  const tagParentOf = (id: string): string | undefined =>
    projects.tags.find((tag) => tag.id === id)?.parentId ?? undefined;
  const counts = useMemo(
    () => openTaskCounts(Object.values(tasks.entities.tasks)),
    [tasks.entities.tasks],
  );
  /**
   * 清单删除确认里的**两句**后果（与标签那节同一条纪律，`tagRemoveImpact` 是它的先例）。
   *
   * ⚠️ 两个数的**所有者不同**，各按自己那层归处取：任务那半在
   *    `@heyta/domain#liveTaskCountsByProject`（与回收站"彻底删除"那句
   *    `liveTaskCountOfProject` 同一个口径），子清单那半在
   *    `@heyta/ui#directChildCountsByProject`（父子关系归共享 UI 层）。
   *
   * 🔴 两个数都**不是** `counts` 换名字：`counts` 滤掉了已完成，而确认框必须含 ——
   * 一条装满已完成任务的清单，删它照样会让那些任务失去归属，用 `counts` 顶替
   * 就会当着用户的面说"里面没有任务"。
   * ⚠️ 第二个数是**另一种后果**，不是同件事的补充：删一条文件夹时它底下的子清单
   * 会整支从侧栏消失（`toOrganizerTree` 对孤儿子级的取舍）。只报任务条数的确认框
   * 在一条装着三条子清单的文件夹上会说"里面没有任务" —— 数字没撒谎，后果撒了。
   */
  const projectRemoveImpact = useMemo(
    () => liveTaskCountsByProject(Object.values(tasks.entities.tasks)),
    [tasks.entities.tasks],
  );
  const projectChildImpact = useMemo(
    () => directChildCountsByProject(projects.projects),
    [projects.projects],
  );
  /**
   * 标签那一节**此前一个计数都没有**（`OrganizerList` 的 `counts` 是可选项，
   * 清单传了、标签没传）。滴答清单的侧栏每一行右侧都有数字，而我们连取数都不存在 ——
   * 缺口不在"把数字挪位置"，在"这个数字根本没被算出来"（台账 R6）。
   * 口径走共享层同一个 `open*Counts`，与清单那节不会漂。
   */
  const tagCounts = useMemo(
    /*
      🔴 第三个参数是**标签表**，给了它才会解析合并别名（`Tag.mergedInto`）。
      不给的话：把 A 合并进 B 之后，只挂着 A 的任务不会算进 B 的计数 ——
      侧栏那个数字偏低，而界面上它们明明带着 B。
    */
    // ⚠️ 传的是**任务 store 里那张按 id 索引的标签表**（`entities.tags`），不是 `projects.tags` 那个数组 ——
    // `resolveTagIds` 要的是 `Record<string, Tag>`。两份数据同源，形状不同。
    () => openTagCounts(Object.values(tasks.entities.tasks), tasks.entities.tags),
    [tasks.entities.tasks, tasks.entities.tags],
  );
  /**
   * 删除确认里那句"它挂在几条任务上"（W4b）。
   *
   * 🔴 **不是** `tagCounts` 换个名字：那个滤掉了已完成的任务，而这个必须含 ——
   * 一条挂满已完成任务的标签，删它照样会让那些任务失去归属，
   * 用 `tagCounts` 顶替就会在界面上说"没有任务受影响"。口径只有一处
   * （`@heyta/ui#liveTaskCountsByTag`），移动端拿的是同一个函数。
   */
  const tagRemoveImpact = useMemo(
    () => liveTaskCountsByTag(Object.values(tasks.entities.tasks), tasks.entities.tags),
    [tasks.entities.tasks, tasks.entities.tags],
  );

  /**
   * 清单 id → 当前色槽。渲染时按 id 查，而不是把 map 塞进行模型 ——
   * "清单长什么样"是领域字段，不属于行的展示模型。
   */
  function slotOf(projectId: string) {
    return parseCategorySlot(projects.projects.find((p) => p.id === projectId)?.color);
  }

  /** 每行右侧的「清单设置」（图标 / 视图 / 类型 / 智能清单开关）。 */
  function renderProjectSettings(id: string) {
    const domainProject = projectById(id);
    if (domainProject === undefined) return null;
    return (
      <ProjectSettings
        project={domainProject}
        onIcon={(icon) => {
          void projects.setProjectIcon(id, icon);
        }}
        onViewMode={(viewMode) => {
          void projects.setProjectViewMode(id, viewMode);
        }}
        onKind={(kind) => {
          void projects.setProjectKind(id, kind);
        }}
        onShowInSmartList={(show) => {
          void projects.setProjectShowInSmartList(id, show);
        }}
      />
    );
  }

  /**
   * 删除清单之后那一条可撤销回执（全局 UX 线 P3）。
   * 原来这一格是 `void projects.deleteProject(item.id)`：清单进的是回收站
   * （ADR-0048 的 `deletedAt`），撤销真的可执行，而界面上一个字都没说。
   */
  const [undo, setUndo] = useState<{ readonly label: string; readonly run: () => Promise<void> } | undefined>(undefined);

  return (
    <HeytaUiProvider>
      <aside aria-label={t('web.projects.ariaLabel')} className="ht-sidebar__library">
        {undo === undefined ? null : (
          <UndoReceipt
            label={undo.label}
            onUndo={undo.run}
            data-testid="projects-undo"
            onDismiss={() => { setUndo(undefined); }}
          />
        )}
        <section>
          <div className="ht-sidebar__organizer-heading">
            <h2 className="ht-nav__section ht-type-group-label">{t('web.projects.heading')}</h2>
            {archivedCount === 0 ? null : (
              <button
                type="button"
                className="ht-sidebar__organizer-add"
                aria-label={
                  showArchived ? t('common.organizer.hideArchived') : t('common.organizer.showArchived')
                }
                aria-pressed={showArchived}
                onClick={() => {
                  setShowArchived((prev) => !prev);
                }}
              >
                <Archive size={ICON_SIZE.sm} aria-hidden="true" />
              </button>
            )}
            {/*
              被邀请者的入口（共享清单 W4）：与「新建」并排 —— 清单的两个来源，
              自己建的 / 别人分享来的。只在配好同步时显示：没登录的话这个入口
              只会走进去报"未连接"，那是把死路摆到界面上。
            */}
            {syncConfigured ? (
              <button
                type="button"
                className="ht-sidebar__organizer-add"
                aria-label={t('web.share.join.button')}
                data-testid="share-join-entry"
                onClick={() => setJoinOpen(true)}
              >
                <UserPlus size={ICON_SIZE.sm} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              className="ht-sidebar__organizer-add"
              aria-label={t('web.projects.addNew')}
              aria-expanded={createKind === 'project'}
              onClick={() => {
                setCreateKind((current) => (current === 'project' ? null : 'project'));
              }}
            >
              <Plus size={ICON_SIZE.sm} aria-hidden="true" />
            </button>
          </div>

          <OrganizerList
            kind="project"
            nameTextStyle="row-title"
            items={tree}
            navigation={navigation('project', tasks.filter?.kind === 'project' ? tasks.filter.projectId : undefined)}
            counts={counts}
            removeImpact={projectRemoveImpact}
            childRemoveImpact={projectChildImpact}
            askOnlyWhenImpact
            labels={{
              removeLabel: (name) => t('web.projects.delete', { name }),
              rename: {
                button: (name) => t('common.organizer.rename.button', { name }),
                save: t('common.organizer.rename.save'),
                cancel: t('common.organizer.rename.cancel'),
              },
              archive: {
                button: (name) => t('common.organizer.archive.button', { name }),
                unarchive: (name) => t('common.organizer.archive.unarchive', { name }),
              },
              /*
                清单**进回收站**（`TRASH_KINDS` 含 PROJECT），所以删除不是终局 ——
                但"一次点击就写 op"仍然是错的：这条清单里可能躺着几十条任务、
                底下还挂着子清单。确认这一档住在共享 `OrganizerList` 里（与标签同一份），
                两句后果的措辞各自对应一个数，`<= 0` 就不画（宁可少说一句，不编一句假的）。
              */
              confirmRemove: {
                ask: (name) => t('common.organizer.confirm.ask', { name }),
                impact: (count) => t('common.organizer.confirm.impactProjects', { count }),
                impactChildren: (count) => t('common.organizer.confirm.impactChildren', { count }),
                confirm: t('common.organizer.confirm.delete'),
                cancel: t('common.organizer.confirm.cancel'),
              },
              /*
               * 🔴 归档那一步的确认**措辞与删除那份不同**，所以是独立的一份：
               * 删除那格给的出路是"到回收站把这条清单还原"，而归档的出路是
               * 「显示已归档」那枚开关 —— 照抄就是把用户指向一个不存在的路。
               * 取数不新开：`childRemoveImpact` 那张表就是"底下活着的子清单条数"，
               * 归档要报的是同一个数（宿主再算一遍就是两份口径）。
               * ⚠️ 取消按钮写「先不归档」不写「取消归档」：后者在本应用里是
               *   un-archive 这个动作自己的名字，同屏两个意思会撞。
               */
              confirmArchive: {
                ask: (name) => t('common.organizer.confirm.askArchive', { name }),
                impactChildren: (count) =>
                  t('common.organizer.confirm.impactChildrenArchive', { count }),
                confirm: t('common.organizer.confirm.archive'),
                cancel: t('common.organizer.confirm.notArchive'),
              },
            }}
            onFilterWith={(item) => {
              onFilterWith({ kind: 'project', projectId: item.id });
            }}
            onRename={(item, name) => {
              void projects.renameProject(item.id, name);
            }}
            onArchive={(item, archived) => {
              // 传的是**目标状态**（共享层按这一行的 `archived` 推出来的），
              // 不是"切换一下" —— 两个写"归档"的按钮里有一个其实在取消归档。
              void projects.archiveProject(item.id, archived);
            }}
            onRemove={(item) => {
              const { id, name } = item;
              void projects.deleteProject(id).then(() => {
                if (!undoReceiptFor('list')) return;
                setUndo({
                  label: t('web.feedback.undo.list', { title: name }),
                  run: () => restoreOrRefuse(
                    () => projects.restoreProject(id),
                    t('web.feedback.undo.refused', { title: name }),
                  ),
                });
              });
            }}
            renderLeading={(item, context) => {
              const iconKey = parseProjectIcon(projectById(item.id)?.icon);
              const Glyph = iconKey ? PROJECT_GLYPHS[iconKey] : context.hasChildren ? Folder : List;
              return (
                <span className="ht-nav__lead" data-kind={context.hasChildren ? 'folder' : 'list'}>
                  <Glyph size={ICON_SIZE.sm} aria-hidden="true" />
                </span>
              );
            }}
            renderActions={(item, actions) => renderActions(item, <>
              {layoutActions && tasks.filter?.kind === 'project' && tasks.filter.projectId === item.id && layoutActions}
              {actions}
            </>)}
            renderItemExtra={(item) => (
              <>
                <ColorSlotPicker
                  value={slotOf(item.id)}
                  onChange={(slot) => {
                    void projects.setProjectColor(item.id, slot);
                  }}
                  targetName={item.name}
                />
                {/*
                  ✅ 「移入文件夹」用的是共享层**已有**的 `renderItemExtra` 插槽
                  （取色入口本来就走这条）⇒ `OrganizerList` 的行骨架一行没改。
                  候选集来自领域层，与移动端同一个函数，所以两端不会出现
                  "这边能选那边不能选"。
                */}
                <FolderPicker
                  item={item}
                  candidates={(folderTargets.get(item.id) ?? []).map((target) => ({
                    id: target.id,
                    name: target.name,
                  }))}
                  currentParentId={parentOf(item.id)}
                  labels={{
                    button: (name) => t('common.organizer.folder.button', { name }),
                    title: t('common.organizer.folder.title'),
                    none: t('common.organizer.folder.none'),
                    current: t('common.organizer.folder.current'),
                  }}
                  onSelect={(targetId) => {
                    setFolderError('');
                    void projects
                      .setProjectParent(item.id, targetId)
                      .catch((cause: unknown) => {
                        setFolderError(t(folderRejectionMessageKey(cause) as MessageKey));
                      });
                  }}
                  testID={`web-list-folder-${item.id}`}
                />
                {renderProjectSettings(item.id)}
              </>
            )}
            testID="projects-list"
          />
          {folderError === '' ? null : (
            // 复用 `.ht-settings__danger`（定义在 `ai-panels.css` 那组共享选择器里）
            // 而不是新造一个类 —— 新增 CSS 类会去动 `check:design` / 行样式单一来源那几道
            // 棘轮，而这里需要的只是"一句红字"，不是新的视觉语汇。
            <p className="ht-settings__danger" role="alert" data-testid="list-folder-failed">
              {folderError}
            </p>
          )}
        </section>

        {betweenSections}

        {showTagsSection ? (
        <section data-testid="sidebar-tags-section">
          <div className="ht-sidebar__organizer-heading">
            <h2 className="ht-nav__section ht-type-group-label">{t('web.tags.heading')}</h2>
            <button
              type="button"
              className="ht-sidebar__organizer-add"
              aria-label={t('web.tags.addNew')}
              aria-expanded={createKind === 'tag'}
              onClick={() => {
                setCreateKind((current) => (current === 'tag' ? null : 'tag'));
              }}
            >
              <Plus size={ICON_SIZE.sm} aria-hidden="true" />
            </button>
          </div>

          {/*
            🔴 标签名此前是一个**不可点的 `<span>`** —— 于是 `TaskFilter` 的
            `{ kind: 'tag' }` 分支虽然存在于共享层（`packages/domain/src/task-filter.ts`）
            并有单测，**却没有任何界面能把筛选切过去**。现在它与清单走同一份
            `OrganizerList`，`onFilterWith` 必须传下去 —— 否则这个空洞会静默回来。
          */}
          <OrganizerList
            kind="tag"
            nameTextStyle="row-title"
            items={tagNodes}
            navigation={navigation('tag', tasks.filter?.kind === 'tag' ? tasks.filter.tagId : undefined)}
            counts={tagCounts}
            removeImpact={tagRemoveImpact}
            labels={{
              removeLabel: (name) => t('web.tags.delete', { name }),
              /*
                标签**只接改名、不接归档**：`Tag` 领域实体里没有 `archived` 字段
                （`Project` 有），所以这里没有"归档"这个意图可表达 —— 共享层
                因此不渲染那个按钮（`labels.archive` 省略即不画）。
              */
              rename: {
                button: (name) => t('common.organizer.rename.button', { name }),
                save: t('common.organizer.rename.save'),
                cancel: t('common.organizer.rename.cancel'),
              },
              confirmRemove: {
                ask: (name) => t('common.organizer.confirm.ask', { name }),
                impact: (count) => t('common.organizer.confirm.impactTags', { count }),
                confirm: t('common.organizer.confirm.delete'),
                cancel: t('common.organizer.confirm.cancel'),
              },
            }}
            onFilterWith={(item) => {
              onFilterWith({ kind: 'tag', tagId: item.id });
            }}
            onRename={(item, name) => {
              setTagError('');
              void projects.renameTag(item.id, name).catch((cause: unknown) => {
                setTagError(t(tagRejectionMessageKey(cause)));
              });
            }}
            onRemove={(item) => {
              void projects.deleteTag(item.id);
            }}
            renderLeading={(leadingItem) => {
              const domainTag = projects.tags.find((tag) => tag.id === leadingItem.id);
              const tone = tagToneOf({ name: leadingItem.name, color: domainTag?.color });
              return (
                <span className="ht-nav__lead" data-kind="tag" aria-hidden="true">
                  <svg viewBox="0 0 16 16" className={`ht-row__tag-icon--${String(tone)}`}>
                    <circle cx="8" cy="8" r="4.5" fill="currentColor" />
                  </svg>
                </span>
              );
            }}
            renderActions={renderActions}
            renderItemExtra={(item) => (
              <FolderPicker
                item={item}
                candidates={(tagTargets.get(item.id) ?? []).map((target) => ({
                  id: target.id,
                  name: target.name,
                }))}
                currentParentId={tagParentOf(item.id)}
                labels={{
                  button: (name) => t('common.organizer.tag.parent.button', { name }),
                  title: t('common.organizer.tag.parent.title'),
                  none: t('common.organizer.tag.parent.none'),
                  current: t('common.organizer.tag.parent.current'),
                }}
                onSelect={(targetId) => {
                  setTagError('');
                  void projects.setTagParent(item.id, targetId).catch((cause: unknown) => {
                    setTagError(t(tagRejectionMessageKey(cause)));
                  });
                }}
                testID={`web-tag-parent-${item.id}`}
              />
            )}
            testID="tags-list"
          />
          {tagError === '' ? null : (
            <p className="ht-settings__danger" role="alert" data-testid="tag-parent-failed">
              {tagError}
            </p>
          )}
        </section>
        ) : null}

        <CategoryCreateDialog
          open={createKind !== null}
          kind={createKind ?? 'project'}
          existingNames={createKind === 'tag' ? [] : projects.projects.map((item) => item.name)}
          supportsColor={createKind === 'project'}
          parentOptions={
            createKind === 'project'
              ? tree.map((node) => ({ id: node.id, name: node.name }))
              : createKind === 'tag'
                ? tagNodes.map((node) => ({ id: node.id, name: node.name }))
                : undefined
          }
          onClose={() => setCreateKind(null)}
          onCreate={async ({ name, color, parentId }) => {
            if (createKind === 'project') {
              const id = await projects.addProject(name, parentId, color);
              if (id !== undefined) {
                if (onColumnCreated) onColumnCreated(id);
                else onFilterWith({ kind: 'project', projectId: id });
              }
            } else {
              const id = await projects.addTag(name, parentId);
              if (id !== undefined) onFilterWith({ kind: 'tag', tagId: id });
            }
          }}
        />

        {joinOpen ? (
          <JoinSharedListDialog
            initialToken={joinToken}
            onClose={() => { setJoinOpen(false); setJoinToken(undefined); }}
            onJoined={(projectId) => {
              // 🔴 只导航、不关对话框：成功屏（share-join-done + 关闭按钮）要留到
              // 用户确认才走 —— 否则 onJoined 与 setPhase(done) 同拍触发父级卸载，
              // 「加入成功」一瞬即逝（旅程首跑实测：清单已落侧栏，成功屏却没等到）。
              onFilterWith({ kind: 'project', projectId });
            }}
          />
        ) : null}
      </aside>
    </HeytaUiProvider>
  );
}

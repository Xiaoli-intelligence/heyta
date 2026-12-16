/**
 * 清单管理（「我的」页里的一段）—— **只剩接线**
 * =================================================
 *
 * M3 第九刀（projects）：行的骨架 / 层级 / 计数口径全部搬进
 * `@heyta/ui` 的 `OrganizerList` + `projects/model.ts`（与 web 同一份源码）。
 * 本文件现在只回答移动端自己的四件事：读哪些数据、调哪个动作、说什么话、
 * 周边挂什么。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 补的是"能日常用"里最后一块结构性缺口：**任务无法归类**
 *
 * 在此之前移动端能建任务、设日期、设优先级、设重复，但**所有任务都只能待在
 * 「收集箱」**——`TaskActions.moveToProject()` 早就写好了，`ProjectActions`
 * 也早在 `@heyta/app-host` 里，缺的一直是入口。
 *
 * ═════════════════════════════════════════════════════════════════════════
 * 这一刀之后**移动端第一次真的按层级渲染清单**
 *
 * 迁移前本文件直接把 `listProjects()` 的原数组渲染成一段**平表** —— 子清单
 * 与顶层清单长得一模一样。web 则是分层的（`selectChildProjects`）。
 * "清单有且只有一层嵌套"这条领域规则因此在两端有两种界面表现，而差异
 * **不会让任何测试变红**。现在层级由共享 `toOrganizerTree` 决定，两端一致。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 入口走「我的」页里的一段，**不加 tab**（P10）
 *
 * ADR-0015 §4 的判决是"四象限是同一份任务的另一种投影，不新增 tab"，
 * 而 P10 已把移动端第 6 个 tab 判为要撤销。清单与标签不同 —— 它们读的是
 * **另一批实体**（PROJECT / TAG）—— 但"不重排标签栏"这条同样适用：
 * 底部标签**保持 5 个**（任务 / 日历 / 专注 / 分类 / 我的），
 * 清单/标签是本页内的两段（与同步、语言同一个容器形状）。
 *
 * ⚠️ **这里与任务书的一处出入（如实登记）**：任务书写"从零建屏"，
 * 但移动端**此前已经有**清单/标签管理 —— `ListsSection` / `TagsSection` 在
 * 「我的」页里，且 `verify-mobile-lists.sh` / `verify-mobile-tags.sh`
 * 两个验收脚本**按「我的」页就地寻址**（`scroll_to_desc "清单名称"`）。
 * 把这两段挪进独立第二层屏会同时：① 与既有验收脚本（不在本刀白名单）冲突；
 * ② 制造第二份"清单在哪"的答案。所以本刀是**换装共享实现**，不是新建屏。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 三个刻意的决定（迁移前就有，本刀保留）
 *
 * 1. **这里列的是「真实体」，不是「收集箱」。**
 *    「收集箱」在数据上**不是一条清单** —— 它就是 `Task.projectId === undefined`。
 *    把它混进这个列表会让人以为它可删可改名，而删掉它没有任何东西可删。
 * 2. **删除按钮旁边必须说明"任务不会一起删"。**
 *    `ProjectActions.removeProject()` 刻意不级联，但用户不知道时会**不敢删**。
 * 3. **改名与归档（2026-10-03 第二批接上）。** 这里原先写的是"不改名、不归档"，
 *    理由是"内联编辑态与'显示已归档'开关会把交互重量翻倍"。那句话现在只描述了
 *    **没做的那一半**：行内编辑器已经沉进共享组件 `OrganizerList`，移动端因此
 *    只是**多传两个 prop**（`onRename` / `onArchive`），没有第二份行骨架 ——
 *    翻倍的重量被共享层吸收了一次，两端共用。
 *    ⚠️ 归档必须**成对**：给了归档按钮就要给"取消归档"的通路，所以这里同时接了
 *    `includeArchived` 与「显示已归档」开关。只给一半会把归档变成**单向门**
 *    （点得进去、出不来）—— 而那正是共享层注释点名的那个坑。
 *
 * 🔴 本文件里**没有一行业务逻辑**：能不能建（空名字由 app-host 抛错）、
 * 删了任务去哪、无父清单写 `parentId: null` 还是省略 —— 全部由
 * `@heyta/app-host` 决定。这里连 `Project` 的字段都不读，只把
 * `toOrganizerTree()` 的输出交给共享组件。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';

import {
  folderTargetsFor,
  liveTaskCountsByProject,
  type Project,
  type Task,
} from '@heyta/domain';
import { useI18n, type MessageKey } from '@heyta/i18n';
import {
  createProjectActions,
  createTaskActions,
  type AppHost,
  type ProjectActions,
  type TaskActions,
} from '@heyta/app-host';
import {
  archivedProjects,
  directChildCountsByProject,
  FolderPicker,
  folderRejectionMessageKey,
  OrganizerList,
  toOrganizerTree,
} from '@heyta/ui';

import { useTaskHost } from '../db/use-task-host';
import { useMobileSync } from '../sync/store';
import { Button, Card, SectionHeader, Text } from '../ui/kit';
import { CategoryCreateSheet } from '../ui/CategoryCreateSheet';

export function ListsSection(): React.JSX.Element {
  const { t } = useI18n();
  /**
   * 🔴 **必须订阅 `dataRevision`**，理由有两条，第二条才是关键：
   *
   *   1. 门禁会拦（`scripts/check-materialized-reads.mjs`：任何屏只要调用了
   *      读物化状态的 API，就必须在同一个文件里引用 `dataRevision`）。
   *   2. **它才是真正让这段界面正确的那个东西。** `listAllProjects()` 读的是
   *      **已物化的内存状态**，同步在后台改了状态**不会**触发 React 重渲染。
   *      不订阅的话：在另一台设备上建的清单，这台设备**同步完了也看不见**，
   *      而且没有任何报错 —— 界面只是"看起来没这个清单"。
   */
  const { dataRevision } = useMobileSync();

  // 🔴 走钩子取宿主：本机数据被销毁后（主动注销 / 别的设备注销）宿主会换代，
  // 这个钩子自动重取（崩溃审计 §H.4 第 2 层）。
  const { host } = useTaskHost();
  const [projects, setProjects] = useState<Project[]>([]);
  /**
   * 只为算**删除确认里那两句影响面**（"里面有几条任务" / "底下还有几条子清单"）。
   *
   * 🔴 与 `TagsSection` 同一个来源：`createTaskActions(host).listTasks()`
   * （已滤墓碑、**含已完成**），不另开一次引擎遍历 —— 两批任务在两次读取之间会漂移，
   * 而漂移的表现是"确认框里的数字和行上那个对不上"。
   */
  const [tasks, setTasks] = useState<Task[]>([]);
  const [busy, setBusy] = useState(false);
  /**
   * 「显示已归档」这个开关**不是装饰**：归档按钮一旦画出来，就必须有一条
   * 把它收回来的路 —— 否则清单归档后永远消失，等于删除。
   * 默认关闭（与迁移前 web 的选择器逐字一致：`archived !== true` 全隐藏）。
   */
  const [showArchived, setShowArchived] = useState(false);
  /**
   * 「移入文件夹」被领域层拒绝时那一句人话。
   *
   * 🔴 必须有这一格：通用的 `run()` 只 `.then(read)`，没有 `.catch`，
   *    而 `setParent` 被拒时会 throw ⇒ 变成 unhandled rejection，
   *    用户看到的是"点了没反应"（与 `TaskDetailSheet.runSetParent` 同一条理由）。
   */
  const [folderError, setFolderError] = useState('');

  
  // 与 `TasksScreen` 同一条规则：动作集从宿主派生，不在界面里新造。
  const actions = useMemo<ProjectActions | null>(
    () => (host ? createProjectActions(host) : null),
    [host],
  );

  const taskActions = useMemo<TaskActions | null>(
    () => (host ? createTaskActions(host) : null),
    [host],
  );

  const read = useCallback((): void => {
    if (actions === null || taskActions === null) return;
    // ⚠️ `listAllProjects()` 是**同步**的（读已物化状态），不是 Promise。
    //
    // 🔴 这里**不能**换成 `listProjects()`。W9 之后那条只给可见的（归档被动作层滤掉，
    //   这样出口就不会再露出归档清单），而本屏的「显示已归档」开关与 `archivedCount`
    //   都要靠归档那一路的数据。只接一路不会报错 —— 它会表现成
    //   "开关按了什么都没出现"，也就是共享层注释点名的那个**单向门**。
    setProjects(actions.listAllProjects());
    setTasks(taskActions.listTasks());
  }, [actions, taskActions]);

  useEffect(read, [read, dataRevision]);

  const run = useCallback(
    (p: Promise<unknown>) => {
      setBusy(true);
      void p
        .then(read)
        .finally(() => {
          setBusy(false);
        });
    },
    [read],
  );

  /**
   * 层级由共享层决定（`toOrganizerTree`）—— 本文件**不再自己拼平表**。
   * 那正是迁移前两端界面不同的来源。
   *
   * `includeArchived` 跟着那个开关走：关了就是共享层的默认口径（归档全隐藏）。
   */
  const tree = useMemo(
    () => toOrganizerTree(projects, { includeArchived: showArchived }),
    [projects, showArchived],
  );

  /**
   * 已归档条数决定**开关画不画**（没有已归档清单时画一个永远点不出东西的按钮，
   * 是噪音）。"哪几条算已归档"不在这里判 —— 走共享的 `archivedProjects`，
   * 与 web 侧栏同一个口径，两端不会漂。
   */
  const archivedCount = useMemo(() => archivedProjects(projects).length, [projects]);

  /**
   * 删除确认那两句话的取数（与 web 侧栏**同一对**共享函数，所以两端不会各数一遍）：
   * `liveTaskCountsByProject`（@heyta/domain）= 里面还有几条活着的任务（含已完成），
   * `directChildCountsByProject`（@heyta/ui）= 底下还有几条子清单会跟着看不见。
   *
   * ⚠️ 前一枚刻意**不在** `@heyta/ui`：回收站里"彻底删除这条清单"那句
   *   （`liveTaskCountOfProject`）问的是同一件事，而它必须能被 `apps/node-host`
   *   的 CLI 读到（那一头不能依赖本包）。两包各画一遍 = 两套裁决标准，
   *   漂移的症状是"回收站说 3 条、侧栏说 1 条"。
   */
  const removeImpact = useMemo(() => liveTaskCountsByProject(tasks), [tasks]);
  const childRemoveImpact = useMemo(() => directChildCountsByProject(projects), [projects]);

  /**
   * 每行"现在能移进哪些清单"。
   *
   * 🔴 这里**不判断能不能移** —— 判断在领域层 `folderTargetsFor`
   * （它就是 `validateProjectParentChange` 的逐目标展开），web 侧栏调的是同一个函数。
   * 两端各筛一遍迟早漂成两套标准，而漂移的症状不是报错，是"手机上能选、电脑上不能选"。
   */
  const folderTargets = useMemo(
    () =>
      new Map(projects.map((project) => [project.id, folderTargetsFor(projects, project.id)])),
    [projects],
  );
  const parentOf = useCallback(
    (id: string): string | undefined =>
      projects.find((project) => project.id === id)?.parentId ?? undefined,
    [projects],
  );

  return (
    <>
      {/*
        🔴 2026-11-15：**去掉这个组标题**。
        
        这一屏的顶栏已经写着「清单」（`<Screen title=…>`），组标题再写一遍「清单」——
        同一屏同一个词出现两次，而它没有任何分组作用（这屏只有一组）。
        
        `SettingsScreen` 的设置目录那一屏我在第 3 轮做过同样的事：
        「组标题只用来分隔多组，单组页面不需要它」。
      */}
      {null}
      <Card>
        {/*
          🔴 行骨架来自共享 `OrganizerList` —— 本文件**不许**自己画一行。
          一旦画了，移动端与 web 的清单行就会开始漂移，而那件事不会有任何
          测试变红（判据见 `apps/web/tests/projects-panel.spec.tsx`）。

          ⚠️ 不传 `onFilterWith`：移动端没有"侧栏筛选"这个概念（筛的是
          `TasksScreen` 自己的分节），点一行没有去处就不做成可点 ——
          一个点了没反应的按钮比不可点更坏。也不传 `counts`：
          移动端此前不显示未完成任务数，本批不顺手加。

          ✅ 传 `onRename` / `onArchive`（连同 `labels` 里那两句无障碍名）：
          行内编辑器住在共享组件里，所以这里**没有新增任何界面重量**，
          而移动端第一次和 web 一样能把建错的清单改名。
        */}
        <OrganizerList
          kind="project"
          items={tree}
          removeImpact={removeImpact}
          childRemoveImpact={childRemoveImpact}
          askOnlyWhenImpact
          labels={{
            removeLabel: (label) => t('mobile.lists.remove', { name: label }),
            rename: {
              button: (label) => t('common.organizer.rename.button', { name: label }),
              save: t('common.organizer.rename.save'),
              cancel: t('common.organizer.rename.cancel'),
            },
            archive: {
              button: (label) => t('common.organizer.archive.button', { name: label }),
              unarchive: (label) => t('common.organizer.archive.unarchive', { name: label }),
            },
            /*
              移动端此前是**一次点击直接写 op**（`labels.confirmRemove` 没传，
              共享层规定省略即直接删）。清单进回收站，所以删除不是终局，
              但"一键就把一条可能有几十条任务、底下还挂着子清单的东西删掉"仍然是错的。
              两句后果的取数与 web 用的是同一对共享函数 —— 两端各数一遍迟早漂，
              而漂移的症状是"手机上说 3 条、电脑上说 1 条"。
            */
            confirmRemove: {
              ask: (label) => t('common.organizer.confirm.ask', { name: label }),
              impact: (count) => t('common.organizer.confirm.impactProjects', { count }),
              impactChildren: (count) => t('common.organizer.confirm.impactChildren', { count }),
              confirm: t('common.organizer.confirm.delete'),
              cancel: t('common.organizer.confirm.cancel'),
            },
            /*
             * 与 web 侧栏**同一份** `common.organizer.confirm.*` 词条（两端各写一份
             * 迟早漂，而漂的症状是"手机上说 3 条、电脑上说 1 条"）。
             * 🔴 出路那句是「显示已归档」，不是删除那格的"到回收站还原"；
             *   取消那枚写「先不归档」，因为「取消归档」在这个应用里是另一个动作的名字。
             */
            confirmArchive: {
              ask: (label) => t('common.organizer.confirm.askArchive', { name: label }),
              impactChildren: (count) =>
                t('common.organizer.confirm.impactChildrenArchive', { count }),
              confirm: t('common.organizer.confirm.archive'),
              cancel: t('common.organizer.confirm.notArchive'),
            },
            empty: t('common.organizer.lists.empty'),
            /*
             * 🔴 2026-11-15：**不传 `emptyHint`。**
             *
             * 它原来是「输入名称就能新建清单。」—— 说的是"输入框在下面、填了就能建"，
             * 而输入框**就在同一屏下面**，读者看得见。
             *
             * 与「日历」「四象限」「共享清单」空态同一条判据：空态只说"现在是空的"，
             * 不教用户怎么看界面。
             */
            emptyHint: undefined,
          }}
          /*
            ✅ 「移入文件夹」走的是共享层**已有**的 `renderItemExtra` 行尾插槽
            （web 的取色入口就走这条），所以 `OrganizerList` 的行骨架一行没改 ——
            两端不传时渲染逐字不变。写库仍然只经 `actions.setParent`（§3.4：
            op-log 是唯一写入口，UI 不许自己改状态）。
            ⚠️ 它处在开标签的属性表里，所以只能用块注释形态 ——
            花括号包起来的 JSX 注释在这里会被解析成展开属性（TS1005）。
          */
          renderItemExtra={(item) => (
            <FolderPicker
              item={item}
              candidates={(folderTargets.get(item.id) ?? []).map((target) => ({
                id: target.id,
                name: target.name,
              }))}
              currentParentId={parentOf(item.id)}
              disabled={busy}
              labels={{
                button: (label) => t('common.organizer.folder.button', { name: label }),
                title: t('common.organizer.folder.title'),
                none: t('common.organizer.folder.none'),
                current: t('common.organizer.folder.current'),
              }}
              onSelect={(targetId) => {
                if (actions === null) return;
                setFolderError('');
                run(
                  actions.setParent(item.id, targetId).catch((cause: unknown) => {
                    // 认的是**机器可读的原因**（`rejectionReasonOf`），不是消息串里有没有某个词。
                    setFolderError(t(folderRejectionMessageKey(cause) as MessageKey));
                  }),
                );
              }}
              testID={`mobile-list-folder-${item.id}`}
            />
          )}
          onRename={(item, next) => {
            if (actions === null) return;
            run(actions.renameProject(item.id, next));
          }}
          onArchive={(item, archived) => {
            // 传的是**目标状态**（共享层按这一行的 `archived` 推出来的），
            // 不是"切换一下" —— 两个写"归档"的按钮里有一个其实在取消归档。
            if (actions === null) return;
            run(actions.archiveProject(item.id, archived));
          }}
          onRemove={(item) => {
            if (actions === null) return;
            run(actions.removeProject(item.id));
          }}
          busy={busy}
          testID="mobile-projects-list"
        />
        {folderError === '' ? null : (
          // kit 的 `Text` 没有 testID（它的属性表是白名单），判据按**文案内容**认这条。
          <Text variant="row-meta" tone="danger">
            {folderError}
          </Text>
        )}
        {archivedCount === 0 ? null : (
          <Button
            label={
              showArchived
                ? t('common.organizer.hideArchived')
                : t('common.organizer.showArchived')
            }
            tone="secondary"
            icon="task.project"
            onPress={() => {
              setShowArchived((prev) => !prev);
            }}
          />
        )}
      </Card>
      <Text variant="caption" tone="subtle">
        {t('mobile.lists.removeHint')}
      </Text>

      <CategoryCreateSheet
        kind="list"
        disabled={busy || actions === null}
        onCreate={async (name, color) => {
          if (!actions) throw new Error('Host unavailable');
          await actions.createProject(name, undefined, color);
          read();
        }}
      />
    </>
  );
}

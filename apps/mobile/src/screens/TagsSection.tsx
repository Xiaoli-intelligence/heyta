/**
 * 标签管理（「我的」页里的一段）—— **只剩接线**
 * =================================================
 *
 * M3 第九刀（projects）：与清单**同一个 `OrganizerList`**（`kind="tag"`）。
 * 本文件只提供"标签"的语义：读哪些数据、调哪个动作、说什么话。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 标签与清单**不是替代关系**
 *
 * 清单是"一件任务属于哪个容器"（一个任务只能在一个清单），
 * 标签是"这件任务还跟什么有关"（一个任务可以有多个）。
 *
 * 在此之前：`EntityBase` 上有 `tagIds`、`ProjectActions` 有 `createTag` / `listTags`、
 * 线协议里 `TAG` 也是合法的 `entityType`，**但全仓库没有任何一处读写过 `tagIds`**。
 * 也就是说：标签在数据模型里存在了好几个月，在产品上**完全不存在**。
 *
 * ═════════════════════════════════════════════════════════════════════════
 * 两个刻意的决定
 *
 * 1. **删除标签不删任务，只把它从任务身上摘掉。**
 *    与清单同一条原则（`project-actions.ts` 文件头第 2 条）：删一个分组不该
 *    毁掉里面的东西。但标签这里更微妙 —— 用户看到"标签在 N 个任务上用着"时
 *    会以为删标签=动那些任务，所以要**在界面上说清楚**（`mobile.tags.removeHint`）。
 *    ⚠️ 那句静态提示**不是防护**：它站在列表下面，而按下删除按钮时没有任何东西
 *    拦一下。W4b（2026-10-04）补的是**删除确认那一步**（`labels.confirmRemove`
 *    + `removeImpact`，实现在共享 `OrganizerList`，与 web 同一份）——
 *    标签**不进回收站**（§7.1 P-1 拍板：重建成本≈0），所以唯一的防护只能是"删之前
 *    告诉你影响几条任务"，删完就没有反悔的地方了。
 * 2. ~~**不改名。**~~ **改了**（2026-10-03 多端第三批）：行内改名走共享层的
 *    `labels.rename` + `onRename`，与清单同一份实现。这行原话是"改名要把这一段的
 *    交互重量翻倍"，实际代价是**移动端比 web 少一个功能**而两端都不报错 ——
 *    留着它是因为它是"登记在注释里的取舍会悄悄变成缺口"的样本。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 与 `ListsSection` 同一条形状，但**不再各写一份 JSX**
 *
 * 迁移前两段共用的是"移动端本地"的 `OrganizerSection`，而 web 那边**根本不是
 * 这个组件** —— 所以"清单/标签行长什么样"仍然是两份实现。现在两段与 web
 * 走同一个共享 `OrganizerList`（行骨架只有一份），层级/计数口径在共享模型里。
 *
 * 🔴 本文件里**没有一行业务逻辑**：空名字由 `createTag` 抛错、删除写什么 op、
 * 标签 id 怎么生成，全部由 `@heyta/app-host` 决定。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { tagTargetsFor, type Tag, type Task } from '@heyta/domain';
import { useI18n, type MessageKey } from '@heyta/i18n';
import {
  createProjectActions,
  createTaskActions,
  type AppHost,
  type ProjectActions,
  type TaskActions,
} from '@heyta/app-host';
import { FolderPicker, OrganizerList, liveTaskCountsByTag, rejectionReasonOf, toTagTree } from '@heyta/ui';

import { useTaskHost } from '../db/use-task-host';
import { useMobileSync } from '../sync/store';
import { Card, SectionHeader, Text } from '../ui/kit';
import { CategoryCreateSheet } from '../ui/CategoryCreateSheet';

export function TagsSection(): React.JSX.Element {
  const { t } = useI18n();
  /**
   * 🔴 与 `ListsSection` 同一条理由：`listTags()` 读的是**已物化的内存状态**，
   * 同步在后台改了状态**不会**触发 React 重渲染。不订阅 `dataRevision` 的话，
   * 在另一台设备上建的标签，这台设备**同步完了也看不见**，而且没有任何报错。
   * （`scripts/check-materialized-reads.mjs` 也会拦。）
   */
  const { dataRevision } = useMobileSync();

  // 🔴 走钩子取宿主：本机数据被销毁后（主动注销 / 别的设备注销）宿主会换代，
  // 这个钩子自动重取（崩溃审计 §H.4 第 2 层）。
  const { host } = useTaskHost();
  const [tags, setTags] = useState<Tag[]>([]);
  /**
   * 只为算**删除确认里那句影响面**（"它挂在几条任务上"，W4b）。
   *
   * 🔴 读的是 `createTaskActions(host).listTasks()`（已滤墓碑、含已完成），
   * 与本文件其余部分同一个物化状态源；不另开一次引擎遍历 ——
   * 两批任务在两次读取之间会漂移，而漂移的表现是"数字对不上"。
   */
  const [tasks, setTasks] = useState<Task[]>([]);
  const [busy, setBusy] = useState(false);

  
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
    // ⚠️ 同步调用，不是 Promise。
    setTags(actions.listTags());
    setTasks(taskActions.listTasks());
  }, [actions, taskActions]);

  useEffect(read, [read, dataRevision]);

  const run = useCallback(
    (p: Promise<unknown>) => {
      setBusy(true);
      setActionError('');
      void p
        .then(read)
        // 🔴 必须 catch：同名新建/改名、越权换父都会被动作层拒绝；不接住就是
        // "输入被清空、列表没变、也没有任何提示"（评审 B3）。
        .catch((cause: unknown) => {
          setActionError(t(tagRejectionKey(cause)));
        })
        .finally(() => {
          setBusy(false);
        });
    },
    [read, t],
  );

  /** 标签两层树（ADR-0090）：子标签缩进挂在父下。 */
  const nodes = useMemo(() => toTagTree(tags), [tags]);
  /** 换父候选集（领域层 `tagTargetsFor`，与 web 同一个函数）。 */
  const tagTargets = useMemo(
    () => new Map(tags.map((tag) => [tag.id, tagTargetsFor(tags, tag.id)])),
    [tags],
  );
  const [actionError, setActionError] = useState('');

  /** 确认那一行的影响面（口径与 web 同一个函数，见 `@heyta/ui#liveTaskCountsByTag`）。 */
  const removeImpact = useMemo(() => liveTaskCountsByTag(tasks), [tasks]);

  return (
    <>
      <SectionHeader title={t('mobile.profile.section.tags')} />
      <Card>
        {/*
          🔴 与清单**同一个组件**（`kind` 只影响 React key 前缀与测试 id）。
          本条**不传 `counts`**。⚠️ 理由不是"标签没有未完成任务数这个概念" ——
          那个概念成立（2026-10-01 已在共享层算出来：`openTagCounts`，
          web 侧栏标签行现在每行有数字）。这里不传是**版面**决定：
          这两段住在「我的」页，是一张**管理清单**（建名 / 删除），
          不是滴答参照图里那列带数字的**导航栏**。
        */}
        <OrganizerList
          kind="tag"
          items={nodes}
          removeImpact={removeImpact}
          labels={{
            removeLabel: (label) => t('mobile.tags.remove', { name: label }),
            // 只接改名、不接归档：`Tag` 领域实体里**没有** `archived` 字段
            // （`Project` 有），所以这里没有"归档标签"这个意图可表达。
            // 共享层的规矩是"文案与回调成对"—— `labels.archive` 省略即不画那个按钮，
            // 于是缺的不是接线，而是领域里还没有的那个概念。
            rename: {
              button: (label) => t('common.organizer.rename.button', { name: label }),
              save: t('common.organizer.rename.save'),
              cancel: t('common.organizer.rename.cancel'),
            },
            // 🔴 删除确认（W4b）：**传了这份文案就等于打开了这一步**。
            // 与 web 的标签那一节同一套文案、同一个共享实现 ——
            // "删标签要不要确认"不许在两端是两个答案。
            confirmRemove: {
              ask: (label) => t('common.organizer.confirm.ask', { name: label }),
              impact: (count) => t('common.organizer.confirm.impactTags', { count }),
              confirm: t('common.organizer.confirm.delete'),
              cancel: t('common.organizer.confirm.cancel'),
            },
            empty: t('common.organizer.tags.empty'),
            /* 🔴 2026-11-15：同 `ListsSection` —— 不传 `emptyHint`（「输入名称就能新建标签。」
               是在教用户怎么看界面；输入框就在同一屏下面）。 */
            emptyHint: undefined,
          }}
          onRename={(item, next) => {
            if (actions === null) return;
            run(actions.renameTag(item.id, next));
          }}
          onRemove={(item) => {
            if (actions === null) return;
            run(actions.removeTag(item.id));
          }}
          busy={busy}
          renderItemExtra={(item) => (
            <FolderPicker
              item={item}
              candidates={(tagTargets.get(item.id) ?? []).map((target) => ({
                id: target.id,
                name: target.name,
              }))}
              currentParentId={tags.find((tag) => tag.id === item.id)?.parentId ?? undefined}
              labels={{
                button: (label) => t('common.organizer.tag.parent.button', { name: label }),
                title: t('common.organizer.tag.parent.title'),
                none: t('common.organizer.tag.parent.none'),
                current: t('common.organizer.tag.parent.current'),
              }}
              onSelect={(targetId) => {
                if (actions === null) return;
                run(actions.setTagParent(item.id, targetId));
              }}
              disabled={busy}
              testID={`mobile-tag-parent-${item.id}`}
            />
          )}
          testID="mobile-tags-list"
        />
        {actionError === '' ? null : (
          <Text variant="caption" tone="subtle">
            {actionError}
          </Text>
        )}
      </Card>
      {/*
        🔴 这句说明**只在有标签时**才成立。
        空态时屏幕上原本是：「还没有标签 / 点「+」新建标签。/ 删除标签不会删掉任何任务…」
        —— 用户一个标签都没有，却先被告知"删标签的后果"。同一类错在
        「外观与语言」页也犯过（账号脚注渲染在语言页上），都是"不属于这一屏的内容出现在这一屏"。

        它也不是防护（真正拦一下的是 `confirmRemove`），所以少显示一次没有损失。
      */}
      {tags.length === 0 ? null : (
        <Text variant="caption" tone="subtle">
          {t('mobile.tags.removeHint')}
        </Text>
      )}

      <CategoryCreateSheet
        kind="tag"
        disabled={busy || actions === null}
        onCreate={async (name) => {
          if (!actions) throw new Error('Host unavailable');
          await actions.createTag(name);
          read();
        }}
      />
    </>
  );
}


/** 换父被拒 → 标签口径的一句话（与 web 同一条解析；移动端不 import web）。 */
function tagRejectionKey(error: unknown): MessageKey {
  switch (rejectionReasonOf(error)) {
    case 'tag_not_found':
      return 'common.organizer.tag.reject.tagNotFound';
    case 'parent_not_found':
      return 'common.organizer.tag.reject.parentNotFound';
    case 'self':
      return 'common.organizer.tag.reject.self';
    case 'cycle':
      return 'common.organizer.tag.reject.cycle';
    case 'parent_not_top_level':
      return 'common.organizer.tag.reject.parentNotTopLevel';
    case 'has_children':
      return 'common.organizer.tag.reject.hasChildren';
    case 'duplicate_name':
      return 'common.organizer.tag.reject.duplicateName';
    default:
      return 'common.organizer.tag.reject.unknown';
  }
}

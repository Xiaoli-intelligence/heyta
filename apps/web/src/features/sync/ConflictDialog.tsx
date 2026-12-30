import { ICON_SIZE } from '@heyta/design-system';
/**
 * 冲突解决界面（web 外壳）
 * ==========================
 *
 * P1 把冲突做到了"能判定并上报"，但**没有解决的地方** ——
 * 用户看到一句"需要手动选择保留哪一边"，却无处可选，数据卡在待上传队列里。
 * 一个必然需要人判断的问题，被做成了一句死路。
 *
 * ═════════════════════════════════════════════════════════════════════════
 * 🔴 M3 第四刀之后，这里**只剩 web 特有的那一层**
 *
 * 两个平台共有的部分已经收进 `@heyta/ui` 的 `ConflictResolutionView`：
 * 逐条列出冲突、并排摆出两边的**内容**与时间、标出哪一侧较新、
 * 每一侧一个「保留这一版」、把"为什么点不了"说出来。
 * 本文件只负责 web 这一侧的外壳与措辞：
 *
 *   · **对话框语义**（`role="dialog"` / `aria-modal` / `aria-labelledby` /
 *     Esc 关闭 / 打开时把焦点移进去）—— 那是 L3 外壳，RN 侧没有对应物；
 *   · **真实 `<button disabled>`** —— 见下面 `renderSideAction` 的注释；
 *   · **词条**（`labels`）—— 共享层不许 import `@heyta/i18n`。
 *
 * ═════════════════════════════════════════════════════════════════════════
 * 🔴 为什么必须并排显示两边的**内容**，而不是只显示"本机/远端"和时间
 *
 * 时间戳谁新谁旧，用户根本判断不了"哪个才是我要的"。
 * 他改的是标题、备注还是完成状态，只有内容本身能告诉他。
 * 冲突解决界面的价值全在"能看清两边分别是什么"这一点上。
 * ═════════════════════════════════════════════════════════════════════════
 *
 * ⚠️ 自动解决（sync-core 的 `suggestConflictResolution` 能判定的那些）
 * **不会**走到这里 —— 只有它返回 `manual` 的才需要用户决定。
 *
 * ═════════════════════════════════════════════════════════════════════════
 * 🔴 `HeytaUiProvider` 是**本文件自己挂**的
 *
 * 共享视图透过 `useHeytaTokens` 取 token，缺 Provider 会**运行时抛错**。
 * `apps/web/src/App.tsx` 里的 Provider 都挂在各视图**局部**
 * （tasks 一棵树、focus 一棵树），而 `<SyncBar/>` / `<ConflictDialog/>`
 * 挂在顶栏 —— **不在任何一棵之内**。本来该由 App.tsx 在顶栏再挂一层，
 * 但 `App.tsx` 不在本刀白名单里，所以在自己的入口挂是最小且不越界的一步。
 *
 * ✅ `ConflictResolutionView` 已登记进 `scripts/check-ui-provider.mjs` 的
 * `PROVIDER_DEPENDENT` 清单：把这层 `<HeytaUiProvider>` 拆掉会让那道门禁
 * **变红并指名道姓**（已故障注入实测）。第四刀刚落地时它**没登记**、
 * 门禁照样全绿 —— 已补齐，别再把这一层当成"手工保证"。
 */

import { useMemo } from 'react';
import { WebModalShell } from '../../lib/dialog/WebModalShell.js';
import { AlertTriangle, Check, X } from 'lucide-react';

import { cssVar } from '@heyta/design-system';
import { useI18n } from '@heyta/i18n';
import {
  ConflictResolutionView,
  HeytaUiProvider,
  conflictLookupCode,
  conflictReasonLabelOf,
  entityLabelOf,
  type ConflictResolutionLabels,
  type ConflictSideRenderInfo,
} from '@heyta/ui';
import {
  compareConflictFreshness,
  summarizeConflictPayload,
  type ConflictInfo,
} from '@heyta/sync-client';
import { resolveAnyConflict, type ShareConflict } from '@heyta/app-host';

import { resolveShareConflict, useShareConflicts } from '../share/use-share-conflicts.js';
import { useSyncStore } from './store.js';
import { Button } from '../../components/hta/index.js';

/**
 * 一张清单里的两批东西（ADR-0067 裁决三）：个人同步那侧由服务端报回来的冲突，
 * 加上共享域自己从 share 日志推出来的那些。
 *
 * 🔴 两批**都**进同一个 `ConflictResolutionView` —— 视图与 `keep-local | keep-remote`
 *    那副词表都不新建（裁决三原话）。新建第二套冲突界面的代价是同一件事在两个地方
 *    长出不一样的措辞与不一样的按钮，而这正是本仓反复付过学费的形状。
 */
type AnyConflict = ConflictInfo | ShareConflict;

/**
 * 时间戳 → 可读时间。冲突界面里"谁更新"是判断依据，必须看得懂。
 *
 * ⚠️ 这里原先把 `'zh-CN'` 写死 —— 英文界面会用中文习惯排日期。
 * 现在用当前语言（`useI18n().locale`），这是最容易被漏掉的一类"看不见的文案"。
 * 格式属于宿主，所以共享层收的是 `labels.time(ms)` 函数而不是一个字符串。
 */
function formatTime(ms: number, locale: string): string {
  return new Date(ms).toLocaleString(locale, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * 实体类型 → 词条 key **收进共享层了**（`@heyta/ui` 的 `sync/model.ts`）。
 *
 * 🔴 这里曾经有一份本地 `ENTITY_LABEL_KEYS`，而移动端
 * `apps/mobile/src/sync/conflict-view.ts` 也有**同一张表**。key 相同、句子不漂移，
 * 但**集合本身是两份**：加一个新实体只改一端时，另一端不会报错、也没有测试会红，
 * 只会静默地把 `AI_FEEDBACK` 这种内部标识符显示给用户。
 *
 * 现在两端都调共享的 `entityLabelOf`（词条落成 `common.entity.*`）——
 * 修掉了旧注释记着的那笔命名空间债（web 曾借 `mobile.entity.*`），
 * web 用户与移动端用户看到的是**同一张表**给出的同一个名字。
 * 认不出来的实体回落成原始类型名（不编一个，也不吞掉）。
 */

export function ConflictDialog(): React.JSX.Element | null {
  const { t, locale } = useI18n();
  const status = useSyncStore((s) => s.status);
  const resolveConflict = useSyncStore((s) => s.resolveConflict);
  const dialogOpen = useSyncStore((s) => s.conflictDialogOpen);
  const closeConflictDialog = useSyncStore((s) => s.closeConflictDialog);

  const shareConflicts = useShareConflicts();
  const conflicts: AnyConflict[] = [
    ...(status.kind === 'conflict' ? status.conflicts : []),
    ...shareConflicts,
  ];
  // 两个条件：有冲突可解决，且用户正看着。
  // 关掉窗口**不会**清掉冲突状态 —— SyncBar 仍会提示，用户还能再打开。
  const open = dialogOpen && conflicts.length > 0;

  // P6：焦点进层 / Esc 关闭 / Tab 不外逃 / 关闭归还触发者全在 `WebModalShell` 里。
  // 这里原来有两条 `useEffect`（一条把 Esc 监听挂在 `window` 上、一条在打开时手动
  // `dialogRef.current?.focus()`），它们是那份判断的**第二处**，删掉而不是留着再叠一层。

  const labels: ConflictResolutionLabels = useMemo(
    () => ({
      entity: (entityType) => entityLabelOf(entityType, t),
      // 🔴 「原因」这一行 web 以前**没有**（只有 `mobile.conflict.reason.*`，
      // `common.conflict.reason.*` 不存在，所以省略）。本轮补了共享词条，
      // 两端从此在同一位置说同一句「为什么这件事需要人来定」。
      // 查表用码由共享 `conflictLookupCode`（`errorCode ?? reason`）决定。
      reason: (conflict) => conflictReasonLabelOf(conflictLookupCode(conflict), t),
      side: (side) =>
        t(side === 'local' ? 'web.conflict.side.local' : 'web.conflict.side.remote'),
      newer: t('web.conflict.newer'),
      remoteUnavailable: t('web.conflict.remoteUnavailable'),
      keepThis: t('web.conflict.keepThis'),
      // 空载荷与"取不到这一侧"是两回事，不能混成一句（见共享层 model 的注释）。
      emptyPayload: t('web.conflict.payload.empty'),
      // 词条表没有 ICU：1 个字段必须走单数兄弟词条，否则英文是 "1 fields changed"。
      payloadFields: (count) =>
        count === 1
          ? t('web.conflict.payload.fieldsOne', { count })
          : t('web.conflict.payload.fields', { count }),
      blocked: () => t('web.conflict.remoteUnavailable'),
      time: (ms) => formatTime(ms, locale),
    }),
    [t, locale],
  );

  if (!open) return null;

  /**
   * 🔴 词条表没有 ICU：1 处冲突时英文必须走单数兄弟词条
   * （"these 1 places" 是一眼可见的坏句子）。
   */
  const title =
    conflicts.length === 1
      ? t('web.conflict.titleOne', { count: conflicts.length })
      : t('web.conflict.title', { count: conflicts.length });

  /**
   * 每一侧的按钮**由 web 自己渲染**。
   *
   * 🔴 这不是偷懒，是实测的硬约束：RNW 的 `Pressable` 虽然会渲染成真实
   * `<button>`，但它的 `disabled` **只产出 `aria-disabled`**，
   * 不产出 DOM 的 `disabled` 属性（属性白名单里没有它）。而
   * `apps/web/tests/conflict-dialog.spec.tsx` 断言"取不到对端那一侧的按钮
   * 必须真的带 `disabled` 属性" —— 那份测试不在本刀白名单，也不该为迁就让步。
   * 共享层仍然负责**决定**（`blockedReason` / `preferred` 都在入参里）。
   */
  /**
   * 解决一枚冲突 —— 而**分流判定不在这里**（AGENTS §3.5：这段代码里不许有决定
   * "业务上该怎么做"的一行）。壳只做一件事：把两条通道作为端口递给 app-host 的
   * `resolveAnyConflict`，由它判这一枚该由个人同步客户端重发、还是往那份 share 日志发。
   *
   * 为什么值得为这一行立一份判定：喂错通道 = 解决**必然失败**（那边要的是个人日志里的
   * `opId`，而 share op 的 id 根本不在那本日志里），而失败在界面上只是一次没有反应的点击。
   */
  const decide = (conflict: AnyConflict, choice: 'keep-local' | 'keep-remote'): void => {
    void resolveAnyConflict<ConflictInfo>(
      {
        personal: (item, which) => resolveConflict(item, which),
        share: (item, which) => resolveShareConflict(item, which),
      },
      conflict,
      choice,
    );
  };

  const renderSideAction = (info: ConflictSideRenderInfo<AnyConflict>): React.JSX.Element => (
    <Button
      tone={info.preferred ? 'primary' : 'secondary'}
      disabled={info.blockedReason !== undefined || info.busy}
      onClick={() => {
        decide(info.conflict, info.choice);
      }}
      style={{ marginTop: 'auto' }}
      leadingIcon={<Check size={ICON_SIZE.sm} aria-hidden="true" />}
    >
      {labels.keepThis}
    </Button>
  );

  return (
    <WebModalShell
      overlayStyle={{
        position: 'fixed',
        inset: 0,
        background: cssVar('color.overlay'),
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: cssVar('space.4'),
        zIndex: cssVar('z.modal'),
      }}
      dialogStyle={{
          width: '100%',
          maxWidth: cssVar('layout.content-max'),
          maxHeight: '90vh',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: cssVar('space.4'),
          background: cssVar('color.surface-raised'),
          borderRadius: cssVar('radius.dialog'),
          boxShadow: cssVar('shadow.lg'),
          padding: cssVar('space.6'),
          color: cssVar('color.foreground'),
      }}
      labelledBy="ht-conflict-title"
      policy="modal-readonly"
      testId="conflict-dialog"
      /* ⚠️ **不**传 `busy`：这一层没有"提交中"这一格 —— 解决每一条各自落一条 op，
         而同步本身是常驻状态（`status.kind === 'syncing'` 会长期为真）。拿它去锁三条
         关闭通道，会把"看着同步条同时关掉对话框"这件正常事变成按不动。 */
      onCancel={closeConflictDialog}
    >
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: cssVar('space.3'),
          }}
        >
          <span
            style={{
              display: 'flex',
              color: cssVar('color.warning-strong'),
              paddingTop: cssVar('space.1'),
            }}
          >
            <AlertTriangle size={ICON_SIZE.md} aria-hidden="true" />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2
              id="ht-conflict-title"
              style={{ margin: 0, fontSize: cssVar('font-size.lg') }}
            >
              {title}
            </h2>
            <p
              style={{
                margin: `${cssVar('space.2')} 0 0`,
                fontSize: cssVar('font-size.sm'),
                color: cssVar('color.foreground-muted'),
                lineHeight: cssVar('line-height.normal'),
              }}
            >
              {t('web.conflict.bodyLead')}
              <strong>{t('web.conflict.bodyStrong')}</strong>
              {t('web.conflict.bodyTail')}
            </p>
          </div>
          <Button
            aria-label={t('web.conflict.close')}
            tone="ghost"
            onClick={closeConflictDialog}
            leadingIcon={<X size={ICON_SIZE.sm} aria-hidden="true" />}
          />
        </div>

        {/* 🔴 共享的那一段：逐条冲突 + 两侧内容 + 保留按钮。
            上面那层 Provider 见文件头（顶栏不在任何一棵 Provider 子树里）。 */}
        <HeytaUiProvider>
          <ConflictResolutionView
            conflicts={conflicts}
            labels={labels}
            freshnessOf={(conflict) =>
              compareConflictFreshness(conflict.local, conflict.remote)
            }
            summarize={summarizeConflictPayload}
            busy={status.kind === 'syncing'}
            renderSideAction={renderSideAction}
            onResolve={(conflict, choice) => {
              decide(conflict, choice);
            }}
            testID="conflict-resolution"
          />
        </HeytaUiProvider>
    </WebModalShell>
  );
}

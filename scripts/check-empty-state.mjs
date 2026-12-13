#!/usr/bin/env node
/**
 * 「空态只有一个」门禁 —— 手写空态**只减不增**，共享实现只有一处。
 * ===================================================================
 *
 * 判据出处：`docs/research/dida-view-unification.md`
 *   · §1.6 「空态：居中一句「没有任务」—— **一个组件一句话**」（滴答的实测形状）
 *   · §3 判据 3「空态没有定义 → 空态只有**一个**实现 + `web.empty.*` 一套词条」
 *   · §5 门禁表「空态只有一个：`web.empty.*` 之外的"空"文案不许出现在视图里」
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 先给调查结果：现状**不是**"一个实现"
 * ─────────────────────────────────────────────────────────────────────────
 *
 * 判据说"`web.empty.*` 一套词条"。**实测：这一族今天根本不存在。**
 * 空态文案散在 20+ 个 key 前缀里（清单见下），共享层 `packages/ui`
 * 只有一个 `TaskList.emptyMessage?: string` —— **装不下** title + hint + icon。
 * 也就是说：§3 判据 3 描述的目标形状**还没有落地**。
 *
 * 于是本门禁**不**断言那个尚不存在的共享组件（那会让它一出生就红，
 * 而任务书明确说"'造那个组件'是后续项"）。它断言的是**能立刻做到的那一半**：
 *
 *   **新的空态不许在视图里手写。**
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 调查清单（2026-09-28 实测；行号是当时的）
 * ─────────────────────────────────────────────────────────────────────────
 *
 * **共享实现（3 个：1 个权威 + 2 个待转发）**
 *
 *   · `packages/ui/src/empty-state/EmptyState.tsx` —— 🔴 **唯一权威定义**
 *     （2026-09-28 新增）。四个槽位 `icon` / `title` / `hint` / `detail`，
 *     纯逻辑在 `empty-state/model.ts`，颜色/字号/间距全走 token，
 *     文案由宿主注入（**不 import `@heyta/i18n`**）。
 *     断言 A 的锚点 + 断言 C 的权威判定都钉在它上。
 *   · `apps/web/src/App.tsx:1044` `function EmptyState({ filter })` ——
 *     渲染 `ht-empty` / `ht-empty__icon` / `__title` / `__hint`（`:1074-1077`）。
 *     文案按 filter 从 `web.shell.empty.{all,today,completed,quadrant}.{title,hint}` 取（`:1055-1069`）。
 *     ⚠️ **待转发**：收编后应变成"从 `@heyta/ui` 导入 `EmptyState` + 传文案"。
 *   · `apps/mobile/src/ui/kit.tsx:701` `export function EmptyState({icon,title,hint,detail})` ——
 *     ⚠️ **待转发**：同上。
 *   · `packages/ui/src/task-list/TaskList.tsx:100` `emptyMessage?: string` —— 只有**一句**，
 *     没有标题 / 提示 / 图标三个槽位。它**不是**空态组件，是列表的内联单句；
 *     保留它是因为"整行一个字符串"与"空态块"是两个不同的槽位，不是重复。
 *
 * **手写空态站点（web，`apps/web/src/`）**
 *
 *   | 文件 | 行 | 形态 | 词条 |
 *   |---|---|---|---|
 *   | `features/trash/TrashView.tsx` | 87-90 | 手抄 `ht-empty` 三件套 + `Trash2` 图标 | `web.trash.empty.{title,hint}` |
 *   | `features/auth/AuthPanel.tsx` | 225-229 | `<strong>+<span>` 自成一格 | `web.auth.empty.{title,body}` |
 *   | `features/habits/HabitsView.tsx` | 127-128 | 单句 `<p>` | `web.habits.empty`（🔴 §8.133 起构造器在 `features/habits/board-labels.ts`，本表其余行号同样是当时读数） |
 *   | `features/categories/CategoryBreakdown.tsx` | 67-68 | `ht-categories__empty` | `web.categories.empty` |
 *   | `features/motivation/GrowthView.tsx` | 78-79 | `ht-growth__empty` | `web.growth.week.empty` |
 *   | `features/motivation/IdentityTagList.tsx` | 71-72 / 111 | `ht-tags__empty` ×2 | `web.growth.tags.empty` |
 *   | `features/timeline/TimelineView.tsx` | 151-160 | `data-testid="timeline-view-empty"` | `web.timeline.(aria.)empty` |
 *   | `features/timeline/GanttChart.tsx` | 387-394 | `data-testid="gantt-empty"` | `web.gantt.empty` |
 *   | `features/ai/AiToolRun.tsx` | 388 | `ht-ai__note` 单句 | `web.ai.tools.empty` |
 *   | `features/settings/AiSettings.tsx` | 641 / 911 | 两处（`ht-settings__hint`） | `web.ai.settings.{endpoints,features}.empty` |
 *   | `features/settings/MemoryPanel.tsx` | 197 / 250-251 | 两处 + `data-testid="memory-gap-empty"` | `web.memory.{known,gap}.empty` |
 *   | `features/settings/PasskeyPanel.tsx` | 278-279 | `data-testid="passkeys-empty"` | `web.passkeys.empty` |
 *   | `features/settings/ImportPanel.tsx` | 123-124 | `data-testid="import-empty-only"` | `web.import.emptyOnly` |
 *   | `dev/universal-slice.tsx` | 75 | 传 `emptyMessage="暂无任务"`（**硬编码**） | — |
 *
 * **名字里有 `empty`、但实测**不是**空态的两处（判据已显式排除，理由见下）**
 *
 *   · `features/sync/ConflictDialog.tsx:70` —— `web.conflict.payload.empty`（「（空）」占位符）
 *   · `features/settings/export-copy.ts:36` —— `web.export.markdown.empty`（导出文件里的标签）
 *
 * **手写空态站点（mobile，`apps/mobile/src/screens/`）**
 *
 *   | 文件 | 行 | 形态 | 词条 |
 *   |---|---|---|---|
 *   | `TasksScreen.tsx` | 648 / 824 / 834-835 | 一处 `<EmptyState>` + 两处裸 `<Text>` | `mobile.tasks.{summary,quadrant}.empty`、`mobile.tasks.empty.*` |
 *   | `TrashScreen.tsx` | 136-137 | `<EmptyState>` | `mobile.trash.empty.*` |
 *   | `GrowthScreen.tsx` | 231 / 276 / 531 | 三处裸 `<Text>` | `mobile.growth.{week,streak,tags}.empty` |
 *   | `CategoriesScreen.tsx` | 145 | 裸 `<Text>` | `mobile.categories.empty` |
 *   | `TaskDetailSheet.tsx` | 462 | 裸 `<Text>` | `mobile.detail.tags.empty` |
 *   | `ListsSection.tsx` | 126-127 | `emptyText` / `emptyHint` prop | `mobile.lists.empty(.hint)` |
 *   | `TagsSection.tsx` | 112-113 | `emptyText` / `emptyHint` prop | `mobile.tags.empty(.hint)` |
 *
 * ⚠️ 观察（**不是本门禁的判据**，但顺手记下来）：`dev/universal-slice.tsx:75`
 * 的 `emptyMessage="暂无任务"` 是**硬编码中文**，而 `check:ui-language` 的候选
 * 属性表里没有 `emptyMessage`（只有 `message`，且大小写不同），所以它今天没被
 * 任何门禁看到。要不要收编属于 i18n 那条线，不属于"空态只有一个"。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 为什么判据选"站点登记（只减不增）"而不是"文案 key 只许来自某一族"
 * ─────────────────────────────────────────────────────────────────────────
 *
 * §5 给的判据是"`web.empty.*` 之外的'空'文案不许出现在视图里"。**照字面执行 =
 * 立刻全红**：那一族不存在，而现有 49 个 `*.empty*` 词条散在 20 多个前缀下。
 * 改 key 名是**业务改动**（任务书明说不要动业务代码），而且改 key 并不减少
 * 任何一处手写空态 —— 它只是把同一个问题换了个名字。
 *
 * 所以本门禁钉住的是**实现**这一侧（`§3 判据 3` 真正说的那件事）：
 *
 *   · **断言 A**：三个"实现"锚点必须真的被扫到（两端 + **共享权威定义**）。
 *   · **断言 B**：手写空态**站点**冻结在登记表上 —— 新增一处 → 红；
 *     收编一处（站点消失）→ 提示从登记表删掉。登记表是一份**债务账**，不是白名单。
 *   · **断言 C**：全仓 `EmptyState` 的**定义**只许有一处**权威**定义 ——
 *     即共享层的 `packages/ui/src/empty-state/EmptyState.tsx`；两端的两个定义
 *     被登记为**待转发的债**（PENDING_THIN_FORWARD）。除这三处之外的任何定义
 *     → 红。
 *
 * 三者合起来就是"**新的空态不许在视图里手写**"的可执行形式。
 * `packages/ui` 的共享 `EmptyState` 已经落地（2026-09-28），所以断言 C 的
 * 目标形状从"钉住 2 处不许再多"升级成"**共享层必须有定义，两端的定义
 * 只许作为待转发存在**"。
 *
 * ⚠️ **断言 C 为什么会因为这条改动而变红，而不是变松**：见 `PENDING_THIN_FORWARD`
 * 上方的长注释。一句话：它的扫描范围**多了一个 `packages/ui/src`**
 * （收编前那里整个不在范围内，可以长出任意多个定义而门禁全绿），
 * 同时对"权威定义"加了三条**新增**的硬要求（必须存在 / 必须导出出去 /
 * 不许 import i18n）。宽的一项（允许两端的定义临时留下）换来的是三条更严的，
 * 而且那两处**在账上**、有明确的下场。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 匹配不到就跳过，是禁止的
 * ─────────────────────────────────────────────────────────────────────────
 *
 * 见 `check-pricing-consistency.mjs` 文件头。这里的落地是**断言 A**：
 * web 壳的 `ht-empty` 骨架、mobile kit 的 `EmptyState`、以及共享层的权威
 * 定义**必须**扫到；扫不到 → 报错，而不是"没有违规"。若只把骨架类改名
 * （`ht-empty` → `ht-blank`），登记表里的站点会集体消失 —— 那时断言 A 会红，
 * 因为壳的那个锚点也没了。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 故障注入（已实测，都能红；注入跑在 `HEYTA_CHECK_ROOT` 副本上，不动工作区）
 * ─────────────────────────────────────────────────────────────────────────
 *
 *   E1  把 `App.tsx` 的 `ht-empty` 改名（判据锚点失效）        → 断言 A 红
 *   E2  新建 `features/foo/FooView.tsx` 手写一个 `ht-empty` 块 → 断言 B 红
 *   E3  在 `features` 里再加一个 `function EmptyState(`       → 断言 C 红
 *   E4  新建屏里手写 `<Text>{t('probe.list.empty')}</Text>`    → 断言 B 红（点名该文件）
 *   E5  新建屏里**只**用 `<EmptyState title={t('probe.shared.empty')} … />`
 *       → 不再点名（这就是本门禁给出的修法；把它判红等于教人别用共享组件）
 *   E6  同一个文件里"共享组件 + 另写一处空态词条"              → 仍红（按位置判，不按文件判）
 *       （E4/E5/E6 于 2026-10-03 在 `HEYTA_CHECK_ROOT` 副本上实测，三份探针各自验证）
 *   E4  删掉 `apps/mobile/src/ui/kit.tsx` 的 `EmptyState`     → 断言 A 红
 *   E5  删掉共享权威定义（`packages/ui/src/empty-state/…`）    → 断言 A + 断言 C 红
 *   E6  把权威定义改成 import `@heyta/i18n`                    → 断言 C 红
 *   E7  把 `packages/ui/src/index.ts` 的导出删掉               → 断言 C 红
 *   E8  在 `packages/ui/src` 再放一份 `EmptyState` 定义       → 断言 C 红
 *      （这一条在收编**之前**是**绿的** —— `packages/ui` 不在扫描范围里。
 *       它证明的是本次改动是**收紧**：范围缺口被补上了。）
 *
 * 用法：node scripts/check-empty-state.mjs
 *   非零退出 = 有违规。
 *
 * `HEYTA_CHECK_ROOT`：与 `check-pricing-consistency.mjs` 同一个约定 ——
 * 只给**故障注入探针**用（把门禁跑在 `/tmp` 的副本上，不动共享工作区）。
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT =
  process.env.HEYTA_CHECK_ROOT === undefined
    ? resolve(dirname(fileURLToPath(import.meta.url)), '..')
    : resolve(process.env.HEYTA_CHECK_ROOT);

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.expo', '.turbo']);

/**
 * 扫描范围。
 *
 * `web` 含 `dev/`：它是共享切片的手工演示页，**也是**一个真的会渲染空态的地方
 * （`emptyMessage="暂无任务"`）。把它排除会让"范围缺口静默失效"再次发生
 * —— 那是 AGENTS.md M0-4 记过的形状。
 */
const SCOPES = [
  { label: 'web', roots: ['apps/web/src/features', 'apps/web/src/App.tsx', 'apps/web/src/dev'] },
  { label: 'mobile', roots: ['apps/mobile/src/screens', 'apps/mobile/src/ui/kit.tsx'] },
];

/**
 * 🔴 "实现"锚点（**三处**：共享权威 + 两端待转发的债）。扫不到 = 判据失效，
 * **不是通过**。
 *
 * web 的 `EmptyState` 没有 export（`App.tsx:1044` 是模块内函数），
 * 所以锚点用"函数定义 + 骨架类"两条一起钉；mobile 的 kit 与共享层都是 export 的。
 *
 * ⚠️ 共享层那一条的 `also` 是 `useHeytaTokens(`：它不是"顺手也查一下"，
 * 而是钉住本组件**必须走 token** 这条契约（`check:design` 只拦裸值，
 * 拦不住"用 `StyleSheet` 拼死一个颜色"）。少了这次调用，颜色/间距就会
 * 退回字面量 —— 而那正是共享层最不能犯的错：**一次错四个端**。
 */
const IMPLEMENTATIONS = [
  {
    file: 'packages/ui/src/empty-state/EmptyState.tsx',
    label: '共享层的空态权威实现',
    must: /export\s+function\s+EmptyState\s*\(/,
    also: /useHeytaTokens\s*\(/,
    why:
      '它是全仓**唯一权威**的空态定义（L2，四个端共用）。断言 C 把它的路径 ' +
      '登记为 AUTHORITATIVE_DEFINITION —— 锚点在这里，权威判定也在那里，' +
      '两者不能各写一份路径字面量，否则改一处漏一处且不报错。',
  },
  {
    // 2026-10-02 外壳重构把骨架从 App.tsx 抽到 features/shell/（逻辑逐字未动），
    // 锚点跟着搬 —— 旧位置已不存在，留着就是"锚点失效"假红。
    file: 'apps/web/src/features/shell/EmptyState.tsx',
    label: 'web 壳的空态骨架（待转发）',
    must: /function\s+EmptyState\s*\(/,
    also: /ht-empty/,
    why: '它是收编前 web 上唯一一处空态骨架（L3 外壳）。**登记为待转发** —— 收编后应只剩"从 @heyta/ui 导入 + 传文案"。',
  },
  {
    file: 'apps/mobile/src/ui/kit.tsx',
    label: 'mobile kit 的空态组件（待转发）',
    must: /export\s+function\s+EmptyState\s*\(/,
    why: '它是收编前 mobile 上唯一一处空态组件（L1/L2 kit）。**登记为待转发** —— 同上。',
  },
];

/**
 * 空态站点的**形态分组**。每组是一个 marker；组名会出现在报告里。
 *
 * 这张表与下面的 `EMPTY_SITES` 一起构成**债务账**：新增文件/新形态 → 红。
 * 组名用中文是为了让红的时候能直接说清"你又手写了一个什么形状的空态"。
 *
 * 🔴 `直接渲染空态词条` **不是**"看到 `t('…empty…')` 就算"。
 * 那样会误报 —— 实测有两处 key 名字里有 `empty`、但**不是页面空态**：
 *
 *   · `web.conflict.payload.empty`（`ConflictDialog.tsx:70`）——
 *     冲突载荷预览里的「（空）」占位符；
 *   · `web.export.markdown.empty`（`export-copy.ts:36`）——
 *     导出到 Markdown **文件**里的「（没有任务）」标签，文案根本不在页面上。
 *
 * 误报的代价不是"多两行输出"，是**有人来放宽这条判据**，然后真的空态也拦不住
 * （本仓库反复吃过的形状）。所以这两条**显式排除并写明理由**，
 * 而不是把 marker 收窄到"只在 JSX 里" —— 后者会漏掉 `AiToolRun` 那种
 * 从函数返回值里渲染空态的真站点。
 *
 * ⚠️ 判据是**key 的"段"**：`/(^|\.)empty(\.|$)/i` —— 所以
 * `web.capture.previewEmpty`（预览占位）与 `web.ai.failure.breakdown.emptyTitle`
 * （失败原因）都**不算**空态。这是刻意的：它们不是"这个列表没有内容"。
 */
const EMPTY_KEY_CALL = /\bt\(\s*'([^']+)'/g;
const EMPTY_KEY_SEGMENT = /(^|\.)empty(\.|$)/i;
const NOT_AN_EMPTY_STATE = new Map([
  ['web.conflict.payload.empty', '冲突载荷预览里的「（空）」占位符，不是页面空态'],
  /**
   * M3 第四刀（sync）：移动端的**同一条**占位符。
   *
   * 它本来住在 `apps/mobile/src/sync/conflict-view.ts`（那个目录不在任何
   * SCOPES 里，所以从来没被扫到）；这一刀把冲突面板搬进共享层、宿主改成
   * `apps/mobile/src/screens/ConflictSheet.tsx` —— 词条从"不被扫的文件"
   * 挪进了"被扫的文件"，于是它以**新站点**的身份出现。
   *
   * 🔴 语义上它与上面那条逐字相同：`ConflictResolutionView` 用它渲染
   * "这一侧的载荷是空的"（`{kind:'empty'}`），**不是**"这个列表没有内容"。
   * 也就是说这不是"新增一处空态"，是**同一个占位符换了个位置**。
   * 与 `web.conflict.payload.empty` 成对登记，判据一点没松：
   * 任何*别的* `*.empty*` 词条在屏幕里直接渲染仍然会红（故障注入实测）。
   */
  ['mobile.conflict.payload.empty', '冲突载荷预览里的「（空）」占位符，不是页面空态'],
  ['web.export.markdown.empty', '导出到 Markdown 文件里的「（没有任务）」标签，不在页面上'],
  /**
   * 2026-10-25：`ShareSpaceScreen` 把这一条**交给共享评论面板**当标签
   * （`labels.errorEmpty`），空态的骨架与留白由 `packages/ui` 那个共享组件画，
   * 本屏不渲染任何空态结构。⇒ 站点在共享层，不在这里。
   * ⚠️ 判据没松：本屏若自己写一句 `{t('…empty')}` 渲染出来，仍然按新站点红
   * （同一文件里"两者都有"按出现位置判，不按文件判）。
   */
  ['common.share.comment.empty', '交给共享评论面板的"空"标签，骨架由共享组件渲染'],
]);

/**
 * 🔴 这条 marker 原来对"文件里出现 `t('….empty')`"**一律**记成新站点 ——
 * 但那恰好是本门禁自己给出的修法（"用共享的 `EmptyState`"）会写出来的形状：
 * 词条作为 prop 交给权威实现。于是"照修法做了"和"又手写了一份"在判据上
 * **长得一模一样**，红字还指着共享组件那一行 —— 一条让正确做法必然变红的判据，
 * 教的是"别用共享组件"。
 *
 * 现在只数**落在 `<EmptyState …>` 元素之外**的空态词条渲染：
 *   · `<EmptyState title={t('x.empty')} />`      → 不算站点（这就是收编后的样子）
 *   · `<Text>{t('x.empty')}</Text>`              → 仍然算（故障注入 E4/E5 实测）
 *   · 同一文件里两者都有                          → 仍然算（按出现位置判，不按文件判）
 *
 * ⚠️ 共享实现的契约是"props 进、骨架出"（它不收 children），
 *    写成 `<EmptyState>…</EmptyState>` 会被 React 忽略，不构成豁免面。
 *
 * 🔴 原来这一枚是按 `/<EmptyState[\s\S]*?\/>/` 找元素的 —— 那个形状在
 *    **P7 给空态加动作槽之后就不成立了**：`action={<button … />}` 让元素内部
 *    第一次出现"花括号里的 `/>`"，非贪婪匹配会在**宿主那枚按钮中间**收口，
 *    于是这一格共享空态被读成"落点在共享元素之外"，
 *    `HabitsView` 的 `data-testid="habits-empty-add"` 当场变成账外新空态（实测 rc=1）。
 *
 * ⚠️ 中途试过改用 `scripts/lib/jsx-tree.mjs` 的那棵共享树，**在这台仓库里不行**：
 *    它自己的文件头就写着"不解析正则字面量与比较运算符里的 `<`"，而
 *    `apps/mobile/src/screens/NotificationsScreen.tsx` 恰好有 —— 三处真共享空态
 *    它只认出一处（实测：tree 给 1 个 range，旧正则给 3 个），换过去会把两格
 *    合规站点读成违规。**判据的眼睛不能比它替掉的更瞎**，所以这里自己扫：
 *    从 `<EmptyState` 起，按**花括号深度**走，字符串里的括号不算数，
 *    深度 0 上遇到的第一个 `/>` 才是这一枚元素的结尾。
 */
function sharedEmptyStateRanges(src) {
  const ranges = [];
  const open = /<EmptyState\b/g;
  for (const m of src.matchAll(open)) {
    let depth = 0;
    let quote = null;
    let i = m.index + '<EmptyState'.length;
    for (; i < src.length; i += 1) {
      const ch = src[i];
      if (quote !== null) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      else if (depth === 0 && ch === '/' && src[i + 1] === '>') {
        i += 1;
        break;
      } else if (depth === 0 && ch === '>') break;
    }
    ranges.push([m.index, i + 1]);
  }
  return ranges;
}

/** 这一处偏移是不是落在某一枚共享 `<EmptyState>` 元素**里面**（含它的 props）。 */
function insideSharedEmptyState(ranges, offset) {
  return ranges.some(([start, end]) => offset >= start && offset < end);
}

const SITE_MARKERS = [
  { kind: '骨架类', test: (src) => /ht-empty/.test(src) },
  { kind: '空槽位类', test: (src) => /__empty\b/.test(src) },
  {
    kind: '空态 testid',
    // 🔴 逐处判，不按文件判：宿主**给共享空态传的那一枚动作按钮**也带 `*empty*` 的
    //    testid（`habits-empty-add`），它是控件、不是第二份空态实现 —— 落在共享元素
    //    范围内的一律不算站点（与下面"直接渲染空态词条"同一口径）。
    test: (src) => {
      const ranges = sharedEmptyStateRanges(src);
      for (const m of src.matchAll(/data-testid\s*=\s*["'][^"']*empty/g)) {
        if (!insideSharedEmptyState(ranges, m.index)) return true;
      }
      return false;
    },
  },
  {
    kind: '直接渲染空态词条',
    test: (src) => {
      const shared = sharedEmptyStateRanges(src);
      for (const m of src.matchAll(EMPTY_KEY_CALL)) {
        if (!EMPTY_KEY_SEGMENT.test(m[1])) continue;
        if (NOT_AN_EMPTY_STATE.has(m[1])) continue;
        if (shared.some(([a, b]) => m.index >= a && m.index < b)) continue;
        return true;
      }
      return false;
    },
  },
  { kind: '空态文案 prop', test: (src) => /\b(?:emptyText|emptyHint|emptyMessage)\s*=/.test(src) },
];

/**
 * 🔴 登记表：**今天的**手写空态站点。只减不增。
 *
 * 每一项都是**债**，不是许可 —— 修法是让视图改用一个共享的 `EmptyState`
 * （`packages/ui` 的那个还不存在，所以 M3 的第一件事是造它）。
 * 用带日期的注释记来历，与 `check-row-single-source.mjs` 的
 * `HT_FAMILY_BASELINE` 同一个形状。
 *
 * 唯一不是债的那一条是 web 壳自己的骨架（`App.tsx`）—— 那是 L3 的合规位置。
 */
const EMPTY_SITES = {
  骨架类: [
    // 2026-10-02：从 App.tsx 抽到 features/shell/（外壳重构，逻辑逐字未动）——
    // L3 壳层跟着搬家：这就是 web 的"唯一实现"，不是债。
    'apps/web/src/features/shell/EmptyState.tsx',
    // 2026-10-02：TrashView 的手抄骨架已被上面的壳层组件收编（登记站点消失，删账）。
  ],
  空槽位类: [],
  '空态 testid': [
    /**
     * ⚠️ `apps/web/src/features/settings/ImportPanel.tsx` 曾登记在这里，**已移除**
     * （2026-10-17，按本门禁自己打印的"登记站点已消失"提示做的对账）。
     *
     * 🔴 移除的依据不是"它看起来没问题"，是**逐行看过渲染路径**：
     * 那条 `<SettingsNotice>`（`features/settings/SettingsNotice.tsx`）**仍然**
     * 收到 `testId="import-empty-only"`，DOM 上的 `data-testid` 一个都没少
     * （`apps/web/tests/import-panel.spec.tsx:137` 还在按它断言）。消失的只是
     * **源码里的字面形态** —— 它从写在 `<footer>` 上的 `data-testid=` 变成了
     * 传给共享组件的 `testId=` prop。本栏 marker（`data-testid\s*=`）只认前者，
     * 所以这条登记成了**过期条目**而不是被还掉的债。
     * ⇒ 判据一点没松：把字面 `data-testid="…empty"` 写回这个文件，本栏立刻
     *   按「空态 testid」重新点名它（2026-10-17 在 `HEYTA_CHECK_ROOT` 副本上
     *   实测：写回 ⇒ rc=1 且点名 `ImportPanel.tsx`）。
     */
    // 2026-11-26：日历侧栏的「今天没有安排」是一行事实（`ht-sidebar__agenda-empty`），
    // 不是页面级空态；保留既有 testid 供 e2e 定位，文案走唯一词条表。
    'apps/web/src/features/calendar/CalendarHubPanel.tsx',
    'apps/web/src/features/settings/MemoryPanel.tsx',
    'apps/web/src/features/settings/PasskeyPanel.tsx',
    // 2026-10-02：TrashView 的手抄 testid 已随骨架一起被壳层组件收编（删账）；
    // 壳层组件自身带 empty testid —— 与骨架类同一处"非债"位置，登记以免误报。
    'apps/web/src/features/shell/EmptyState.tsx',
  ],
  直接渲染空态词条: [
    'apps/mobile/src/screens/ListsSection.tsx',
    'apps/mobile/src/screens/TagsSection.tsx',
    'apps/mobile/src/screens/TaskDetailSheet.tsx',
    'apps/mobile/src/screens/TrashScreen.tsx',
    'apps/web/src/features/ai/AiToolRun.tsx',
    /**
     * 2026-10-17（W4 评论区上线时被本门禁抓出来的，**按本门禁自己写明的出口登记**）：
     * `ShareCommentsSection.tsx` 里**没有一行空态 DOM** —— 骨架、布局与 `emptyThread`
     * 的渲染全在共享层的 `packages/ui/src/sync/CommentThread.tsx:81`
     * （它只读 `props.labels.emptyThread`、自己不做词条查找，所以它不在账上、也不该在）。
     * 本文件做的是"把共享组件要的文案从 i18n 取出来"这一件事，形态与账上原有的
     * `AuthPanel.tsx`（往共享认证面板传 `emptyTitle` / `emptyBody`）逐字同类。
     * ⚠️ 本门禁文件头说"加一行 = 把这笔债合法化"，**这一行不是**：这里没有债可合法化
     * （不存在第二份空态实现），登记的是"词条查找落在视图里"这个**已被门禁识别的形态**。
     * 真正该收的方向与本门禁给 `AuthPanel` 的同一句话：**让共享组件自己拥有文案**、
     * 视图不再传 —— 那要动 `packages/ui` 的组件 API 与其测试，属下一批（已记台账）。
     */
    /**
     * ⚠️ `apps/web/src/features/auth/AuthPanel.tsx` 曾登记在这里，**已移除**
     * （2026-10-17，按本门禁自己打印的"登记站点已消失"提示做的对账）。
     *
     * 🔴 移除的依据同样是**逐行看过**：`AuthPanel` 传给共享认证面板的
     * `emptyTitle` / `emptyBody` 现在是**空字符串字面量**
     * （`features/auth/AuthPanel.tsx:378-379`，`git log -S"emptyTitle: ''"` 指向
     * `63e61f23`）—— 那两处 `t('web.auth.empty.…')` 调用已经不在源码里，
     * 也就没有"空态词条在视图里被直接渲染"这件事了。词条本身
     * （`packages/i18n/src/locales/zh-CN.ts:948-949`）还留着、但**全仓零引用**，
     * 属于 i18n 那条线的死词条，不是本门禁的债。
     * ⇒ 判据一点没松：把它写回 `emptyTitle: t('web.auth.empty.title')`，本栏立刻
     *   按「直接渲染空态词条」重新点名该文件（2026-10-17 在 `HEYTA_CHECK_ROOT`
     *   副本上实测：写回 ⇒ rc=1 且点名 `AuthPanel.tsx`）。
     */
    /**
     * 2026-10-02 登记（新债入账）：`ProjectsPanel` 把清单/标签的空态文案作为
     * `empty` / `emptyHint` 标签传给共享 `OrganizerList` —— 共享层不许
     * import i18n，宿主侧构造文案是与 `features/categories/copy.ts` 同一条
     * 纪律（"同一句话不许两个端各写一份"，词条就是同一套
     * `common.organizer.*`）。**渲染**仍在共享 Board 里，这里只是文案来源。
     */
    /**
     * 2026-11-26：日历侧栏 / 管理后台 AI 网关 / 四象限 / 订阅卡这四处是**一行事实**，
     * 不是页面级空态（没有插画、标题、提示的分层，也不占整块内容区）。
     * 共享 `EmptyState` 是页面级形态（最小也只有居中一句 + 可选插画），
     * 套进侧栏/设置卡会改变行高与对齐；文案仍走唯一词条表，没有第二份实现。
     * 判据仍成立：把这里换成手写骨架而不是一句话，门禁会按其它栏重新点名。
     */
    'apps/web/src/features/calendar/CalendarHubPanel.tsx',
    'apps/web/src/features/quadrant/copy.ts',
    'apps/web/src/features/settings/CalendarSubscriptionsCard.tsx',
    'apps/web/src/features/projects/ProjectsPanel.tsx',
    /**
     * M3 第三刀（categories）：`CategoryBreakdown.tsx` 那一处**已收编** ——
     * 泳道 / 空态 / 区间 / 未归类全部搬进 `@heyta/ui` 的 `CategoryReportView`
     * （与 mobile 同一份）。但 web 的**文案构造器**留在
     * `features/categories/copy.ts`（共享层不许 import i18n，模板必须在宿主侧），
     * 所以那一条 `t('web.categories.empty')` 落到了这个文件 —— 这是**同一笔债
     * 换了个位置**，不是新增：登记表净减 2 处（本文件 + mobile 的
     * `CategoriesScreen.tsx` 各收编一处；web 的 `CategoryBreakdown.tsx`
     * 从「空槽位类」与「直接渲染空态词条」两栏一起消失）。
     *
     * ⚠️ 为什么不直接用共享 `EmptyState`：分类的空态是**一句话**
     * （"还没有可以归类的时间记录…"）。
     *
     * 🔴 **上面那条"做不到"的理由已经过期（同日修正）**：共享 `EmptyState`
     * 落地的形态是"**只有 `title` 必填**，`icon` / `hint` / `detail` 全部可选" ——
     * 只给一句时它渲染的就是居中一句，**不会**多出空槽位（空/纯空白会被
     * `empty-state/model.ts` 归一成 `undefined` 而不渲染，由
     * `tests/empty-state-model.spec.ts` 钉住）。所以这一处**可以**直接收编，
     * 唯一要做的就是把 `labels.empty` 换成 `<EmptyState title={…}/>`。
     * 它留在账上的理由只剩"谁来做"，不再有"做不到"。
     */
    'apps/web/src/features/categories/copy.ts',
    /**
     * 🔴 工单 §8.133：这一处**是搬家，不是新增债务**（账上仍然只有站点一枚）。
     * 习惯面单拆成独立生产者（`HabitDetailCard.tsx`）之后，板子的文案构造器落在
     * `features/habits/board-labels.ts` —— 视图与卡片互相 import 会成环，所以构造器
     * 住在被用的那一侧。**渲染仍在共享层**（`HabitBoard` 用 `labels.empty`），
     * 这里只是文案站点换了文件名，与上面 `categories/copy.ts` 同一形状。
     */
    'apps/web/src/features/habits/board-labels.ts',
    // ⚠️ 它只从「空槽位类」消失了（那个槽位被收编），**文案站点仍在账上**。
    'apps/web/src/features/motivation/GrowthView.tsx',
    'apps/web/src/features/settings/AiSettings.tsx',
    'apps/web/src/features/settings/MemoryPanel.tsx',
    'apps/web/src/features/settings/PasskeyPanel.tsx',
    /**
     * `timeline` 整刀第 2 步（web 换装共享 `TimelineView`）。
     *
     * 🔴 **这一条与上面 `categories/copy.ts` 是同一形状，不是新增债务。**
     * 空态的**渲染**已经收编：共享 `GanttChart` / `TimelineView` 用的是
     * `packages/ui` 的 `EmptyState`（`gantt-empty` / `timeline-view-empty`
     * 两个 testID 原样传了进去），web 侧不再有手写骨架。
     * 剩下的 `t('web.timeline.empty')` / `t('web.gantt.empty')` 是**文案**，
     * 而共享层不许 import `@heyta/i18n`（会拖进第二份 React）——
     * 模板只能留在宿主侧，于是落在这个装配文件里。
     */
    'apps/web/src/features/timeline/labels.ts',
    'apps/web/src/features/trash/TrashView.tsx',
    /**
     * 便签 / 提醒（C-8 的 NOTE + B1-1 的 REMINDER 接上宿主入口那一刀）。
     *
     * 🔴 **这两条是真真正正的 +2，不是"同一笔债换了个位置"，别把它读成搬家。**
     * 便签与提醒在此之前**没有任何界面**（web 与 mobile 都是零）——
     * 所以这两个"空态文案站点"是随着功能一起新生的，账净增 2。
     * 记清楚这一点，是因为 `categories/copy.ts` 那一条的措辞是"**同一笔债换了
     * 个位置**、登记表净减 2 处"，与本条形状相同而性质相反。
     *
     * **为什么必须落在宿主侧（而不是"收编进共享 EmptyState 就完事"）**：
     * 空态的**渲染**已经收编了 —— `NotesBoard` 与 `ReminderList` 都在
     * `packages/ui` 里、两端共用同一份（web 的行内提醒面板与 mobile 的任务详情页
     * 渲染的是同一个组件）。剩下的这一条 `t('…empty…')` 是**文案**，
     * 而共享层**不许 import `@heyta/i18n`**（会拖进第二份 React，`check:mobile-bundle`
     * 盯着）—— 所以文案的构造只能在宿主侧。这与 `OrganizerList` 的
     * `labels.empty`、`ListsSection` / `TagsSection` 至今留在账上**是同一个理由**。
     *
     * ⚠️ **仍然不满足的地方，如实写在这里**：`NotesBoard` / `ReminderList`
     * 的空态是**自己拼的**（`styles.empty` + `<Text>`），没有走共享
     * `EmptyState` —— 与 `OrganizerList` 同形。但这一处**不能**照
     * `categories/copy.ts` 那条注释说的"直接把 `labels.empty` 换成
     * `<EmptyState title={…}/>`"照做：共享 `EmptyState` 是**页面级**的
     * （居中、带 icon/detail 槽位），而这两个空态是**区块级**的
     * （提醒列表在任务行的 `<details>` 里、便签板在「我的」页的一段里）。
     * 强行换成页面级组件是**视觉回归**，而本仓没有这两个端到端的视觉判据。
     * ⇒ 正确的下一步是**先定"区块级空态"要不要成为共享 `EmptyState` 的一档
     * （例如 `size?: 'page' | 'section'`）**，而不是把页面级组件塞进区块。
     * 这条已登记进 `docs/plans/site-and-parity-alignment.md` 的欠账。
     */
    'apps/web/src/features/notes/NotesView.tsx',
    /**
     * 通知中心 + 活动（2026-09-29）。
     *
     * 🔴 **这两条与 `notes` / `reminders` 是同一形状，是真真正正的 +2。**
     * 通知中心与活动在此之前**不存在**，所以这三个空态（"还没有通知"、
     * "暂时没有活动"、"还没有邀请记录"）是随功能一起新生的，不是搬家。
     *
     * **渲染已经收编**：三处都走共享 `EmptyState`（面板正文整体包在
     * `HeytaUiProvider` 里，`check:ui-provider` 盯着这件事），视图里没有
     * 手写骨架、也没有空槽位类 —— 所以这两个文件**只**出现在本栏，
     * 不再出现在「骨架类」/「空槽位类」/「空态 testid」里。
     *
     * **为什么文案仍在宿主侧**：与 `timeline/labels.ts`、`categories/copy.ts`
     * 逐字相同的理由 —— 共享层**不许 import `@heyta/i18n`**（会拖进第二份
     * React，`check:mobile-bundle` 盯着），模板只能留在有 i18n 的那一侧。
     *
     * ⚠️ **仍然不满足的地方，如实写在这里**：共享 `EmptyState` 是**页面级**的
     * （居中、`paddingVertical: space.16` = 64px），而通知/活动这两个空态是
     * **面板级**的（一个 24rem 宽的下拉面板里）。
     *
     * 这一轮**选择了先收编**（三处都真的用共享组件，而不是各写一份骨架），
     * 代价是**空态在下拉面板里长得像页面级**（上下各 64px 留白）。
     * 已用真浏览器截图看过，接受这个外观。剩下的缺口是产品/设计决定：
     * **"区块级空态"要不要成为共享 `EmptyState` 的一档**
     * （例如 `size?: 'page' | 'section'`）—— 与 `NotesBoard` / `ReminderList`
     * 记的是同一个缺口，本仓尚未定。定下来之前不要再新增第二种写法。
     */
    // ⚠️ `InboxBell.tsx` / `InviteActivityCard.tsx` 曾登记在这里，**已移除**
    // （2026-10-03，按本门禁自己打印的"已消失"提示做的对账；与上面
    // `ListsSection` / `TagsSection` 那次是同一个动作）。
    //
    // 🔴 移除的**依据不是"它看起来没问题"，是逐行看过渲染形状**：
    //   · `apps/web/src/features/inbox/InboxBell.tsx:223`
    //     ⇒ `<EmptyState title={t('web.inbox.notifications.empty')} testID={…} />`
    //   · `apps/web/src/features/inbox/InviteActivityCard.tsx:145`
    //     ⇒ 同一个共享 `EmptyState`（`import { EmptyState } from '@heyta/ui'`）
    // 也就是这段注释自己早就写明的那件事（"渲染已经收编"）**一直是真的**，
    // 是**marker 太宽**：它按"文件里出现过空态词条"记账，把"词条作为 prop 交给
    // 权威实现"也算成了手写站点。收紧成"只数落在 `<EmptyState …>` 之外的渲染"之后，
    // 这两条自然不再匹配。
    //
    // ⚠️ 这**不是**把债抹掉：面板级空态"长得像页面级"那个缺口（见下面那段）
    // 仍然成立，仍然挂在 `site-and-parity-alignment.md` 的欠账上。
    // 判据也没松：故障注入实测 —— 新文件里手写 `<Text>{t('x.empty')}</Text>` 仍然红，
    // 同一个文件里"共享组件 + 另写一处"仍然红，只有纯共享组件用法不再点名。
    /**
     * 倒数纪念日（批次二 W5，2026-10-03）。
     *
     * 🔴 **这是真 +1，不是搬家**：倒数日在此之前**没有任何界面**，"还没有倒数日"
     * 这两行文案是随功能新生的（与 `notes` / `reminders` 那条的措辞同一个性质，
     * 与 `categories/copy.ts` 那条"换了个位置"的性质相反）。
     *
     * **渲染已经收编**：共享 `EventBoard` 用的是
     * `packages/ui/src/empty-state/EmptyState.tsx`（`icon` + `title` + `hint` +
     * `testID="event-empty"`），宿主侧没有手写骨架、没有空槽位类、没有空态 testid
     * —— 所以这个文件**只**出现在本栏。
     * 它不是 `NotesBoard` 那种"区块级空态塞不进页面级组件"的例外：倒数日是**一个视图**，
     * 空的时候整块内容区就是空的，正是页面级那一档。
     *
     * **为什么文案仍在宿主侧**：与 `timeline/labels.ts`、`categories/copy.ts`
     * 逐字相同的理由 —— 共享层**不许 import `@heyta/i18n`**（会拖进第二份 React，
     * `check:mobile-bundle` 盯着），模板只能留在有 i18n 的那一侧。
     */
    'apps/web/src/features/countdown/CountdownView.tsx',
    /**
     * Vault 设备管理（2026-10-04，并行会话的在制品功能）。
     *
     * 🔴 **真 +1**：设备列表在此之前不存在，`web.sync.devices.empty`
     * （"还没有其它设备"那一句 hint）随功能新生。
     *
     * **为什么登记而不是收编**：与 `notes` / `reminders` 那两条**同一形状** ——
     * 这是设置面板里的一行区块级 hint（`ht-settings__hint` 的 `<p>`），
     * 不是页面级空态；共享 `EmptyState` 是居中、带 icon/detail 槽位的
     * 页面级组件，塞进设置行是视觉回归，而这两个面没有任何端到端视觉
     * 判据兜底。"区块级要不要成为 EmptyState 的一档（size: page|section）"
     * 已挂在 `site-and-parity-alignment.md` 的欠账上，这一条跟着那笔走。
     * ⚠️ 该文件此刻仍被并行会话活跃编辑，收编动作留给它那条线或空态
     * 收编轮——现在动它等于制造三方冲突。
     */
    'apps/web/src/features/sync/VaultSettingsPanel.tsx',
  ],
  '空态文案 prop': [
    /**
     * ⚠️ `ListsSection.tsx` / `TagsSection.tsx` 曾登记在这里，**已移除**
     * （2026-10-05，按本门禁自己的提示做的对账）。
     *
     * 这不是"放它们一马"：两家的空态在 M3 第九刀（projects）里换装共享
     * `OrganizerList` 之后，**prop 形态变了** —— 从 `emptyMessage=` 变成
     * `labels = { empty: …, emptyHint: … }`。于是 `'空态文案 prop'` 这一条
     * marker（`/\b(?:emptyText|emptyHint|emptyMessage)\s*=/`）不再匹配。
     * 它们**仍然**在 `直接渲染空态词条` 那一栏里、仍在账上 ——
     * 只是换了个 marker 归栏。⇒ 登记表去掉这两行是**把账记准**，
     * 不是把债还了；本门禁跑起来会自己提示这件事。
     */
    'apps/web/src/dev/universal-slice.tsx',
  ],
};

/**
 * 🔴 **唯一权威定义处**（断言 C）。它必须**真的有一处 `EmptyState` 定义**，
 * 必须从 `packages/ui` 的公开入口导出，且不许 import `@heyta/i18n`。
 *
 * 这三条都是**新增**的硬要求 —— 换句话说，这次改动**不是**把"2 处"改成
 * "3 处"了事：那两处宿主定义被换成了"必须有共享权威 + 宿主只许作为
 * 待转发存在"的合取条件。
 *
 * ⚠️ 这个常量同时被断言 A（锚点）与断言 C（权威判定）引用。**不要**在
 * 断言 A 里再写一遍路径字面量：改一处漏一处不会报错，只会让两道断言
 * 指向不同的文件（本仓库反复吃过的形状）。
 */
const AUTHORITATIVE_DEFINITION = 'packages/ui/src/empty-state/EmptyState.tsx';

/** 权威定义必须能从共享包的公开入口取到 —— 导不出去的"权威"等于不存在。 */
const SHARED_ENTRY = 'packages/ui/src/index.ts';
/** 入口里必须出现的那个 re-export 路径（不带扩展名的前缀即可）。 */
const SHARED_EXPORT_ANCHOR = /empty-state\/EmptyState\.js/;

/**
 * 🔴 **不许 import i18n** 是共享层的硬边界（`index.ts` 文件头 + `FocusPanel.tsx`
 * 文件头都写了理由）：i18n 包曾自己带一份 React，让 Android 产物出现两个
 * React 实例，报错位置离根因很远。`check:mobile-bundle` 盯的是打包产物，
 * 这里盯的是**源码**：等打包报错时，错误已经离根因很远了。
 */
const FORBIDDEN_SHARED_IMPORT = /from\s+['"]@heyta\/i18n(?:\/[^'"]*)?['"]/;

/**
 * 🔴 两端的 `EmptyState` 定义 —— **永久的两渲染器，不是待还的债**（2026-11 改判）。
 *
 * ## 改判的依据（`docs/plans/r11-states-audit-2026-11.md` §7，实测）
 *
 * 原先这里写着"收编后应变成薄转发 —— 把函数体换成 `<EmptyState …/>`"。
 * **那条路实测走不通**：换成共享组件会改整棵 DOM（web 6 条差异：根标签
 * `div→section[role=region]`、类名体系、标题字重 500→600、提示字号 14→12、
 * 插画 testID 换名、多一层 `justifyContent`；mobile 的几何不属于任何一档）。
 * 用视觉回归换"组件同一个"的符号统一，不划算。
 *
 * ⇒ 改判成 **(B)：判断走共享模型，markup 归各端**（`toEmptyStateViewModel`）。
 * 这与 `ux-principles.md` §1「判断只有一份，渲染器有两个」同形。
 * **于是这两处不是"待转发"，是永久的两个渲染器** —— 它们会一直留在本表里，
 * 而本表的语义从"债"变成"围栏"：这两处只许消费模型，不许再手写判断。
 *
 * 🔴 而"只许消费模型"不能只写在注释里（那是君子协定）：**断言 D** 钉它。
 *
 * 这是本次门禁改动里唯一看起来"变宽"的一项：从"只许 2 处定义"变成
 * "2 处宿主定义 + 1 处共享定义"。**它不是放宽**，理由是三条，每条都可查：
 *
 *   1. **覆盖面只增不减。** 断言 C 的扫描范围新增了 `packages/ui/src`。
 *      收编之前那里**整个不在范围内** —— 可以在共享层写任意多个
 *      `EmptyState` 定义而门禁全绿（注入 E8 实测：改前绿、改后红）。
 *   2. **新增了三条对权威定义的硬要求**：必须存在、必须导出、
 *      必须不 import i18n。这三条在收编前**一条都没有**（那时共享层
 *      根本没有定义，没有任何东西可查）。
 *   3. **围栏没有开口。** 两处宿主定义不是"允许的第三处定义"，而是
 *      **点名登记、有明确下场**的债务项：文件消失 → 红（与旧行为一致），
 *      文件之外多出任何定义 → 红（与旧行为一致），且它们被标注为
 *      `becomesAt`（收编后应变成薄转发）。判断依据仍是**集合相等**，
 *      不是"至少包含"。
 *
 * 换句话说：**把"2 处定义"换成"1 处权威 + 2 处登记在册的待转发"，
 * 同时多扫一个目录、多加三条硬要求。** 净效应是更严，不是更松。
 *
 * ⚠️ **不存在第三种状态**：任何不在下面两个文件里的定义都会被判为
 * "未登记的定义"。想要新增一处，正确的动作是**用共享实现**，
 * 而不是往这张表加一行。
 */
const PENDING_THIN_FORWARD = [
  {
    // 2026-10-02 外壳重构：实现从 App.tsx 整体抽到 features/shell/（逐字未动），
    // 待转发登记跟着搬家。
    file: 'apps/web/src/features/shell/EmptyState.tsx',
    host: 'web 壳',
    /**
     * 🔴 2026-11 改判（实测 `docs/plans/r11-states-audit-2026-11.md` §7.1）：
     * 这一处**不会**变成 `<EmptyState …/>`。换组件会改 6 条 DOM/视觉
     * （`<div class="ht-empty">` → `section[role=region]`、`<p>` → `<div dir=auto>`、
     * 标题字重 500→600、提示 14→12、插画 testID 换名），而收益（判断只有一份）
     * 在消费模型里已经拿全了。
     */
    becomesAt:
      '消费 `toEmptyStateViewModel`（**保留自有 markup**），档位 `size: \'page\'`',
    why:
      'L3 外壳：`filter → 文案 key` 的映射属于宿主，`<div class="ht-empty">` 三件套是' +
      '本端渲染器；夹在中间那份"算槽位"的判断必须来自共享模型。',
  },
  {
    file: 'apps/mobile/src/ui/kit.tsx',
    host: 'mobile kit',
    /**
     * 🔴 2026-11 改判（实测 §7.2）：**"四个槽位已一一对应"这句是错的**，
     * 现量三处对不上 —— `paddingHorizontal` space.8(32) vs page 的 space.6(24)、
     * `gap` space.2(8) vs space.3(12)、`icon` 收 `IconName` 而共享件收 `HeytaIconData`。
     * 所以"函数体直接换"会一次改 9 个调用点的留白与图形。
     */
    becomesAt:
      '消费 `toEmptyStateViewModel`（**保留自有 markup**），档位 `size: \'page\'`',
    why:
      'mobile kit：自有几何（32/8）不属于任何一档，这是**已知且接受**的（档位只驱动' +
      '槽位判断，几何归各端）；但"算槽位"必须来自共享模型。',
  },
];
const PENDING_THIN_FORWARD_FILES = PENDING_THIN_FORWARD.map((entry) => entry.file);

/* ========================================================================
 * 工具
 * ====================================================================== */

function* walk(target) {
  let st;
  try {
    st = statSync(target);
  } catch {
    return;
  }
  if (st.isFile()) {
    if (/\.(tsx?|jsx?)$/.test(target) && !/\.(spec|test)\./.test(target)) yield target;
    return;
  }
  let entries;
  try {
    entries = readdirSync(target);
  } catch {
    return;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    yield* walk(join(target, name));
  }
}

const readIfExists = (rel) => {
  const abs = join(ROOT, rel);
  return existsSync(abs) ? readFileSync(abs, 'utf8') : null;
};

/**
 * 「两渲染器必须消费同一份判断」的机械判据（断言 D）的零件。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 为什么要它存在
 * ─────────────────────────────────────────────────────────────────────────
 *
 * 2026-11 的改判把这两处从"待还的债"变成"**永久**的两个渲染器"（见上方长注释）。
 * 于是"它们必须消费共享模型"这句话就成了本门禁唯一护着的东西 ——
 * **而注释不是判据**：下一班人把 `toEmptyStateViewModel(` 那一行删掉、
 * 把归一化手写回本地，界面未必立刻坏，两份判断却重新开始分叉，而本脚本
 * 照样全绿。那正是"规则不落进可调用函数就等于没有规则"的又一次。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 为什么要先掩码注释
 * ─────────────────────────────────────────────────────────────────────────
 *
 * `kit.tsx` 里那段"`toEmptyStateViewModel` 是唯一判断"的**说明**会命中纯文本
 * 匹配。不掩码的话，**注释写得越详细，判据越绿** —— 而"判据因为看不见东西
 * 而变绿"是本仓反复罚过的形状（`check-danger-confirm.mjs` 的候选集塌陷）。
 * 掩码之后仍要求 `(`：名字后面没有实参括号的不算调用。
 *
 * ⚠️ `import` 与 `调用` 是**两条**，缺一不可：只 import 不用（死导入）与
 * 只用不 import（抄了份副本自己实现）都能骗过其中一条。
 */
const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:])\/\/[^\n]*/gu, '$1');

const MODEL_IMPORT = /import\s*\{[^}]*\btoEmptyStateViewModel\b[^}]*\}\s*from\s*'@heyta\/ui'/u;
const MODEL_CALL = /\btoEmptyStateViewModel\s*\(/u;

/**
 * @param {{file: string, label: string, source: string | null}[]} entries
 * @returns {{violations: string[], consumers: number, total: number}}
 */
function modelConsumptionViolations(entries) {
  const violations = [];
  let consumers = 0;
  for (const entry of entries) {
    if (entry.source === null) {
      violations.push(`${entry.file}（${entry.label}）**不存在** —— 登记的渲染器找不到，不能静默跳过`);
      continue;
    }
    const code = stripComments(entry.source);
    const missing = [];
    if (!MODEL_IMPORT.test(code)) missing.push('从 `@heyta/ui` import `toEmptyStateViewModel`');
    if (!MODEL_CALL.test(code)) missing.push('真的**调用** `toEmptyStateViewModel(`');
    if (missing.length > 0) {
      violations.push(`${entry.file}（${entry.label}）没有消费共享模型：缺 ${missing.join(' / ')}`);
      continue;
    }
    consumers += 1;
  }
  return { violations, consumers, total: entries.length };
}

const modelEntries = () =>
  PENDING_THIN_FORWARD.map((entry) => ({
    file: entry.file,
    label: entry.host,
    source: readIfExists(entry.file),
  }));

/* ========================================================================
 * `--self-test`：断言 D 的自检臂（四支，缺一不可）
 * ======================================================================
 *
 * 纪律同 `check-danger-confirm.mjs`：**不能失败的判据没有价值**，
 * 而"能失败"这件事本身要有读数。四支的分工：
 *
 *   ① 真源（当前两个文件）            ⇒ 0 违规，且 consumers === total（分母不塌）
 *   ② 把**调用**注释掉（只留 import）  ⇒ 精确红，并点名该文件
 *   ③ 只在**注释**里写 `toEmptyStateViewModel(` ⇒ 仍然红（证明掩码生效，
 *      而不是"纯文本 grep 到就算消费"）
 *   ④ 文件不存在（source === null）    ⇒ 红（证明它不静默跳过 —— 范围缺口
 *      不会报错，只会静默失效）
 *
 * ⚠️ ②③ 用的是**同一份真源的派生物**，只翻"调用"这一位：配对臂的候选集必须
 * 完全相同、只差那一枚布尔，否则测的是夹具不是判据（`check-dirty-form-policy`
 * 的臂 ② 第一版就是这么写错的）。
 */
if (process.argv.includes('--self-test')) {
  const real = modelEntries();
  const base = real[0];

  const arms = [];

  {
    const r = modelConsumptionViolations(real);
    arms.push({
      id: '① 真源',
      ok: r.violations.length === 0 && r.consumers === r.total && r.total > 0,
      detail: `违规 ${String(r.violations.length)} / 消费 ${String(r.consumers)} / 分母 ${String(r.total)}`,
    });
  }

  {
    // 把 `const view = toEmptyStateViewModel(` 那一行注释掉 —— **只删调用，不删 import**。
    const mutated = base.source.replace(/(\n\s*)(const\s+\w+\s*=\s*toEmptyStateViewModel\s*\()/u, '$1// $2');
    const r = modelConsumptionViolations([{ ...base, source: mutated }]);
    arms.push({
      id: '② 调用被注释掉',
      ok:
        mutated !== base.source &&
        r.violations.length === 1 &&
        r.violations[0].includes(base.file) &&
        r.violations[0].includes('调用'),
      detail: `违规 ${String(r.violations.length)}：${r.violations[0] ?? '（无）'}`,
    });
  }

  {
    // 把**代码里**的调用改名（留着 import 也不行），只在注释里写那串字样。
    const stripped = stripComments(base.source).replace(/\btoEmptyStateViewModel\s*\(/u, 'noop(');
    const mutated = `${stripped}\n// 我们把 toEmptyStateViewModel( 删掉了\n`;
    const r = modelConsumptionViolations([{ ...base, source: mutated }]);
    arms.push({
      id: '③ 只出现在注释里',
      ok: r.violations.length === 1 && r.violations[0].includes(base.file),
      detail: `违规 ${String(r.violations.length)}（掩码后仍应红）`,
    });
  }

  {
    const r = modelConsumptionViolations([{ ...base, source: null }]);
    arms.push({
      id: '④ 文件不存在',
      ok: r.violations.length === 1 && r.violations[0].includes('不存在'),
      detail: `违规 ${String(r.violations.length)}（不许静默跳过）`,
    });
  }

  let selfFailed = false;
  console.log('─'.repeat(72));
  console.log('--self-test：断言 D 的四支自检臂');
  console.log('─'.repeat(72));
  for (const arm of arms) {
    if (arm.ok) console.log(`✅ ${arm.id} —— ${arm.detail}`);
    else {
      selfFailed = true;
      console.error(`🔴 ${arm.id} —— ${arm.detail}`);
    }
  }
  console.log('');
  if (selfFailed) {
    console.error('🔴 自检臂未通过：断言 D 的"能红"不成立。\n');
    process.exit(1);
  }
  console.log(`✅ --self-test：${String(arms.length)} 支臂全部符合预期。\n`);
  process.exit(0);
}

/* ========================================================================
 * 断言 A：唯一实现的锚点
 * ====================================================================== */

let failed = false;
const anchorErrors = [];

console.log('─'.repeat(72));
console.log('断言 A：两端"唯一实现"的锚点必须真的存在');
console.log('─'.repeat(72));

for (const impl of IMPLEMENTATIONS) {
  const src = readIfExists(impl.file);
  if (src === null) {
    anchorErrors.push(`${impl.file} 不存在（${impl.label}）`);
    continue;
  }
  if (!impl.must.test(src)) {
    anchorErrors.push(`${impl.file} 里找不到 ${String(impl.must)}（${impl.label}）`);
    continue;
  }
  if (impl.also !== undefined && !impl.also.test(src)) {
    anchorErrors.push(`${impl.file} 里找不到 ${String(impl.also)}（${impl.label}）`);
    continue;
  }
  console.log(`✅ ${impl.label}：${impl.file}`);
}

/**
 * 🔴 骨架类锚点必须真的落到 `App.tsx` 上。
 *
 * 只查"文件里有 `function EmptyState`" 是不够的：如果有人把 `ht-empty`
 * 改名（判据锚点失效），函数还在，但**所有站点都会集体消失** ——
 * 而"集体消失"如果只是"没有违规"，这道门禁就永远绿了。
 */
{
  // 2026-10-02 外壳重构：骨架（含 `ht-empty` 三件套）从 App.tsx 抽到
  // features/shell/EmptyState.tsx —— 锚点跟着搬，判据不变（marker 失效即红）。
  const shellSrc = readIfExists('apps/web/src/features/shell/EmptyState.tsx') ?? '';
  if (!/ht-empty/.test(shellSrc)) {
    anchorErrors.push(
      'apps/web/src/features/shell/EmptyState.tsx 里已经没有 `ht-empty` 骨架类 —— 站点的 marker 失效了',
    );
  }
}

if (anchorErrors.length > 0) {
  failed = true;
  console.error('\n🔴 锚点失效：');
  for (const e of anchorErrors) console.error(`   · ${e}`);
  console.error(
    `\n   ⇒ 这不是"没有违规"，是**这道检查已经不能做事了**（见文件头与\n` +
      `      check-pricing-consistency.mjs 文件头的同一条纪律）。\n` +
      `      修法：确认空态实现仍在原处；若只是改名，同步更新本脚本的\n` +
      `      IMPLEMENTATIONS / SITE_MARKERS / EMPTY_SITES。\n`,
  );
} else {
  console.log(
    `   三个锚点的意义见文件头：共享权威（L2，四个端）+ web 壳（L3）+ mobile kit（L1/L2）。`,
  );
}

/* ========================================================================
 * 断言 B：手写空态站点的登记表
 * ====================================================================== */

const found = new Map(); // kind → Set<rel>
const scannedFiles = [];

for (const scope of SCOPES) {
  for (const root of scope.roots) {
    if (!existsSync(join(ROOT, root))) {
      // 单个根不存在不立刻红（`dev/` 之类可能被清掉），但要报告 ——
      // 范围缺口不会报错，只会静默失效。
      console.error(`⚠️  ${scope.label} 的扫描根不存在，已跳过：${root}`);
      continue;
    }
    for (const file of walk(join(ROOT, root))) {
      const rel = relative(ROOT, file);
      scannedFiles.push(rel);
      const src = readFileSync(file, 'utf8');
      for (const marker of SITE_MARKERS) {
        if (!marker.test(src)) continue;
        if (!found.has(marker.kind)) found.set(marker.kind, new Set());
        found.get(marker.kind).add(rel);
      }
    }
  }
}

console.log('');
console.log('─'.repeat(72));
console.log('断言 B：手写空态站点只减不增（登记表 = 债务账）');
console.log('─'.repeat(72));

if (scannedFiles.length === 0) {
  failed = true;
  console.error('🔴 一个视图源文件都没扫到 —— 范围缺口不会报错，只会静默失效。');
}

const newSites = [];
const goneSites = [];

for (const [kind, files] of Object.entries(EMPTY_SITES)) {
  const registered = new Set(files);
  const actual = found.get(kind) ?? new Set();
  for (const rel of actual) {
    if (!registered.has(rel)) newSites.push({ kind, rel });
  }
  for (const rel of registered) {
    if (!actual.has(rel)) goneSites.push({ kind, rel });
  }
}
// 登记表里没有的**形态**也是新增（新 marker）。
for (const [kind, actual] of found.entries()) {
  if (EMPTY_SITES[kind] === undefined) {
    for (const rel of actual) newSites.push({ kind: `${kind}（未登记的新形态）`, rel });
  }
}

if (newSites.length > 0) {
  failed = true;
  console.error(`🔴 有 ${String(newSites.length)} 处**新的**手写空态：\n`);
  for (const s of newSites) {
    console.error(`   ${s.rel}`);
    console.error(`      形态：${s.kind}`);
  }
  console.error(
    `\n   ⇒ "空态只有一个"（dida-view-unification.md §1.6 / §3 判据 3 / §5）。\n` +
      `      新的空态**不许在视图里手写骨架/文案** —— 用共享的 \`EmptyState\`：\n` +
      `        · mobile：\`apps/mobile/src/ui/kit.tsx\` 的 \`EmptyState\`；\n` +
      `        · web：目前**没有**可复用的空态组件（壳里那个没 export，\n` +
      `          共享层 packages/ui 只有 \`TaskList.emptyMessage\`，装不下 title+hint+icon）。\n` +
      `      ⚠️ 如果这一处确实需要新的空态，正确的动作是**先造共享组件**，\n` +
      `        而不是把本脚本的 EMPTY_SITES 加一行 —— 加一行 = 把这笔债合法化。\n` +
      `        确实必须登记时，在 EMPTY_SITES 里写清"为什么不能用共享实现"。\n`,
  );
} else {
  console.log(
    `✅ 没有新的手写空态（扫 ${String(scannedFiles.length)} 个文件，` +
      `${String([...found.values()].reduce((n, s) => n + s.size, 0))} 个登记站点）。`,
  );
}

if (goneSites.length > 0) {
  console.log(`\n⬇️  有 ${String(goneSites.length)} 个登记站点已消失（多半是被收编了 —— 这是好事）：`);
  for (const s of goneSites) console.log(`      [${s.kind}] ${s.rel}`);
  console.log('   建议：把它们从 EMPTY_SITES 里删掉，登记表才会继续是一份真账。');
}

/* ========================================================================
 * 断言 C：EmptyState 只有一个**权威**定义（共享层），两端只许作为待转发存在
 * ====================================================================== */

const DEFINITION_RE = /(?:^|\n)\s*(?:export\s+)?(?:function|const)\s+EmptyState\b/;

/**
 * 🔴 断言 C 的范围**比断言 B 宽一格**：它必须把 `packages/ui/src` 也扫进来。
 *
 * 断言 B 管的是"宿主视图里有没有手写空态"，`apps/**` 就够；断言 C 管的是
 * "组件**定义**在哪"，而共享层正是它该在的地方。收编之前这里是个**真的
 * 范围缺口**：`packages/ui` 整个不在任何 SCOPES 里，所以那里可以长出任意
 * 多个 `EmptyState` 定义而本门禁全绿（故障注入 E8）。补上它就是本次改动的
 * **收紧**部分 —— 缺口不会报错，只会静默失效。
 */
const DEFINITION_SCOPES = [
  ...SCOPES,
  { label: 'shared', roots: ['packages/ui/src'] },
];

const definitions = [];
for (const scope of DEFINITION_SCOPES) {
  for (const root of scope.roots) {
    if (!existsSync(join(ROOT, root))) continue;
    for (const file of walk(join(ROOT, root))) {
      const rel = relative(ROOT, file);
      if (DEFINITION_RE.test(readFileSync(file, 'utf8'))) definitions.push(rel);
    }
  }
}

console.log('');
console.log('─'.repeat(72));
console.log('断言 C：EmptyState 只有一个权威定义（共享层），两端只许作为待转发存在');
console.log('─'.repeat(72));

const assertionCErrors = [];

/**
 * C-1：共享层必须有**唯一的**权威定义。
 * 这是新增要求 —— 收编前共享层根本没有定义，这一条无从谈起。
 *
 * ⚠️ 用 `AUTHORITATIVE_DEFINITION` 而不是重写一遍路径字面量：断言 A 用的是
 * 同一个常量，改一处漏一处不会报错。
 */
const sharedSrc = readIfExists(AUTHORITATIVE_DEFINITION);
if (sharedSrc === null) {
  assertionCErrors.push(
    `共享权威定义不存在：${AUTHORITATIVE_DEFINITION}\n` +
      `       它必须存在 —— 否则"空态只有一个"没有任何实现可指向。`,
  );
} else {
  if (!DEFINITION_RE.test(sharedSrc)) {
    assertionCErrors.push(
      `${AUTHORITATIVE_DEFINITION} 里没有 \`EmptyState\` 定义（文件在，但没有组件）。`,
    );
  }
  // C-2：权威定义必须能从共享包的公开入口取到。导不出去 = 没人能用它收编。
  const entrySrc = readIfExists(SHARED_ENTRY);
  if (entrySrc === null) {
    assertionCErrors.push(`共享包入口不存在：${SHARED_ENTRY}`);
  } else if (!SHARED_EXPORT_ANCHOR.test(entrySrc)) {
    assertionCErrors.push(
      `${SHARED_ENTRY} 没有导出 \`empty-state/EmptyState.js\` ——\n` +
        `       一个取不到的"权威定义"等于不存在：四个端只能各写一份（就是今天的问题）。`,
    );
  }
  // C-3：共享层不许 import i18n（会拖进第二份 React，见 FORBIDDEN_SHARED_IMPORT）。
  if (FORBIDDEN_SHARED_IMPORT.test(sharedSrc)) {
    assertionCErrors.push(
      `${AUTHORITATIVE_DEFINITION} import 了 \`@heyta/i18n\` ——\n` +
        `       共享层一旦拖进第二份 React，**四个端会同时中招**，而且症状\n` +
        `       （hooks 报 Invalid hook call）离根因很远。文案一律由宿主注入。`,
    );
  }
}

/**
 * C-4：两处宿主定义是**点名登记的债**。
 * 集合相等，不是"至少包含" —— 消失要红（旧行为），多出来也要红（旧行为）。
 */
for (const entry of PENDING_THIN_FORWARD) {
  if (!definitions.includes(entry.file)) {
    assertionCErrors.push(
      `登记为"待转发"的 ${entry.host} 定义不见了：${entry.file}\n` +
        `       若它已经收编成薄转发，就把这条从 PENDING_THIN_FORWARD 删掉\n` +
        `       （${entry.becomesAt}），登记表才会继续是一份真账。`,
    );
  }
}

/** C-5：除权威定义与两处待转发之外，任何 `EmptyState` 定义都是**又开一份方言**。 */
const unregisteredDefinitions = definitions.filter(
  (d) => d !== AUTHORITATIVE_DEFINITION && !PENDING_THIN_FORWARD_FILES.includes(d),
);

if (unregisteredDefinitions.length > 0) {
  assertionCErrors.push(
    `出现了未登记的 EmptyState 定义（第 ${String(unregisteredDefinitions.length + 1)} 份起）：\n` +
      unregisteredDefinitions.map((d) => `         ${d}`).join('\n') +
      `\n       ⇒ "一个组件一句话"（§1.6）。**加一个组件定义不是收编，是又开了一份方言** ——\n` +
      `         它会立刻与权威实现漂移，而且不会报错。\n` +
      `         修法：用 \`@heyta/ui\` 的 \`EmptyState\`（${AUTHORITATIVE_DEFINITION}）。\n` +
      `         **不要**把新文件加进 PENDING_THIN_FORWARD —— 那张表是待还的债，不是白名单。`,
  );
}

if (assertionCErrors.length > 0) {
  failed = true;
  console.error('🔴 断言 C 不通过：\n');
  for (const e of assertionCErrors) console.error(`   · ${e}\n`);
} else {
  console.log(`✅ 权威定义唯一：${AUTHORITATIVE_DEFINITION}`);
  console.log(`   ✅ 已从 ${SHARED_ENTRY} 导出；未 import \`@heyta/i18n\`；走 token。`);
  console.log(`   📌 登记在册的两渲染器（${String(PENDING_THIN_FORWARD.length)} 处，**永久**；只许消费模型）：`);
  for (const entry of PENDING_THIN_FORWARD) {
    console.log(`      [${entry.host}] ${entry.file}`);
  }
  // 按 host 取名，不按下标 —— 表重排时输出不会跟着错位。
  const forwardFile = (host) =>
    PENDING_THIN_FORWARD.find((entry) => entry.host === host)?.file ?? '（未登记）';
  /**
   * ⚠️ 手写站点数**从账上现算**，不写字面量。
   * 上一版这里写死了"33 个"—— 而并行改 `apps/**` 的分支当轮就把账从 33 改成了 31，
   * 于是那句提示当场变成假话。**过期注释比没有注释更危险**（本仓库反复吃过的形状）。
   */
  const debtSites = Object.values(EMPTY_SITES).reduce((n, files) => n + files.length, 0);
  console.log(
    `\n   ⏭️  **这两个不还了，它们是永久的两个渲染器**（2026-11 改判，见断言 A 上方的长注释与\n` +
      `      \`docs/plans/r11-states-audit-2026-11.md\` §7 的实测）：\n` +
      `        1. mobile kit（${forwardFile('mobile kit')}）：几何 32/8 不属于任何一档（已知且接受），\n` +
      `           但"算槽位"必须来自 \`toEmptyStateViewModel\`；\n` +
      `        2. web 壳（${forwardFile('web 壳')}）：\`<div class="ht-empty">\` 三件套是本端渲染器，\n` +
      `           换组件会改 6 条 DOM/视觉（标题 500→600、提示 14→12、插画 testID 换名…）。\n` +
      `      🔴 **不要**再照旧注释去"把函数体换成 <EmptyState/>" —— 那条路实测会改视觉。\n` +
      `      ✅ 该做的是：断言 B 账上的 ${String(debtSites)} 个手写站点逐个**消费同一个模型**，\n` +
      `         每收一个就从登记表删一行（那才是会变短的那本账）。\n` +
      `      ⚠️ 收编时**必须**把该站点原有的 \`data-testid\` 保留 —— 否则 e2e 的定位钩子\n` +
      `         与断言 B 的登记项会**同时**静默消失。`,
  );
}

/* ========================================================================
 * 断言 D：两处"永久渲染器"必须**消费**共享模型（不能只靠注释里的君子协定）
 * ======================================================================
 *
 * 2026-11 改判之后（见断言 A 上方的长注释），这两处**不再变成薄转发**，
 * 而是"保留自有 markup、把'算槽位'交给 `toEmptyStateViewModel`"。
 * 于是唯一会失效的东西是一条**没有实现**的约定 —— 除非它被钉住。
 *
 * 这条断言挡的形状（每一种都**不会**让别的断言红）：
 *   · 删掉那次调用，把"空串归一成省略""title 必填"手写回本地 ⇒ 两份判断重新分叉；
 *   · 只 `import` 不用（死导入）⇒ 看着像消费了；
 *   · 在**注释**里写一句"我们消费 toEmptyStateViewModel(" ⇒ 纯文本匹配会放过它。
 *
 * 判据：每个登记文件去掉注释后，必须同时有 `import { … toEmptyStateViewModel … }
 * from '@heyta/ui'` 与一次真调用 `toEmptyStateViewModel(`。
 * 自检：`node scripts/check-empty-state.mjs --self-test`（四支臂，见上）。
 */
console.log('');
console.log('─'.repeat(72));
console.log('断言 D：两处永久渲染器必须**消费**共享模型（toEmptyStateViewModel）');
console.log('─'.repeat(72));

{
  const report = modelConsumptionViolations(modelEntries());
  if (report.violations.length > 0) {
    failed = true;
    console.error(`🔴 有 ${String(report.violations.length)} 处没有消费共享模型：\n`);
    for (const v of report.violations) console.error(`   · ${v}`);
    console.error(
      `\n   ⇒ "判断只有一份，渲染器有两个"（ux-principles.md §1）：markup 归各端，\n` +
        `      **算槽位**必须来自 \`packages/ui/src/empty-state/model.ts\`。\n` +
        `      ⚠️ 注释里提到它**不算**消费 —— 本断言先掩码注释再判。\n`,
    );
  } else {
    console.log(
      `✅ 两处渲染器都消费共享模型（${String(report.total)} 个文件 / ` +
        `${String(report.consumers)} 处调用，分母不为 0）。`,
    );
  }
}

console.log('');
if (failed) {
  console.error('🔴 「空态只有一个」门禁未通过。\n');
  process.exit(1);
}
console.log('✅ 空态：四道断言都通过。\n');

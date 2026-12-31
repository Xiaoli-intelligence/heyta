/**
 * 外壳与样例数据的**会红约束**（landing 复刻 ⟷ 真应用）
 * ======================================================
 *
 * 背景：`docs/research/showcase-fidelity-audit.md` §2（五项漂移）与 §6.2
 * （「这条门禁还没做」）。`mockup-fidelity.spec.tsx` 是上一轮的回归钉，
 * 但它把 `APP_VIEW_TABS` / `APP_PRIMARY_NAV` **又抄了一份**在测试里 ——
 * 于是真应用改了、复刻没改时，它**照样全绿**。§6.2 要的正是那一步：
 *
 * > 从 `apps/web/src/features/shell/view-tabs.ts` 读出 `PRIMARY_NAV` / `QUADRANT_NAV` / `VIEW_TABS`（2026-10-02 前在 App.tsx）
 * > 的**项数与标签 key**，与 `apps/landing/src/mockup/AppWindow.tsx` 里引用的
 * > key 集合比对，不等就红。
 *
 * 本文件就是它，并且把"事实"提成了两个**纯数据模块**（都不 import React）：
 *
 *   · `src/mockup/app-shell-shape.ts` —— 外壳结构（导航项 / 视图 tab / 面板区块）；
 *   · `src/mockup/showcase-data.ts`  —— 唯一一份样例任务 + 由它派生的象限计数。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 🔴 为什么本文件不 import `@heyta/domain`
 *
 * `@heyta/domain` 没有声明为 `apps/landing` 的依赖，而本轮的写入租约
 * **不允许改 `pnpm-lock.yaml`**（只许动 `apps/landing/**`）。所以这里用
 * **相对路径**直取领域层的纯源码 —— 这是**测试专用**的接缝：领域层是纯 TS、
 * 无框架依赖（见 `packages/domain/src/quadrant.ts` 文件头），能在 vitest 里加载；
 * 而**生产代码一行也不引它**（落地页首屏不为一个展示件多背字节）。
 * 这一步换来的是：象限计数不是"再抄一份阈值"，而是**用产品自己的函数重算一遍**。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 逐条漂移 → 这里怎么红
 *
 * | 漂移（审计 §2） | 这里怎么红 |
 * |---|---|
 * | #1 漏「已完成」/ 漏「最近 7 天」 | 登记处与 `PRIMARY_NAV` 逐项对不上 → 红 |
 * | #2 编造象限计数 | 渲染出的计数 ≠ `bucketByQuadrant(SHOWCASE_TASKS)` → 红 |
 * | #4 漏标签区 | 登记处与 `ProjectsPanel` 的两块区块对不上 → 红 |
 * | #5 视图 tab 4 vs 9 | 登记处与 `VIEW_TABS` 的九项对不上 → 红 |
 * | 另外：web 改了而复刻没跟 | 上面每一条都会红（对账的是 web 的**源码文本**） |
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { I18nProvider, zhCN } from '@heyta/i18n';

import { bucketByQuadrant, classifyQuadrant } from '../../../packages/domain/src/quadrant.js';
import { Priority, type Task } from '../../../packages/domain/src/entities.js';
import { AppWindow } from '../src/mockup/AppWindow.js';
import {
  SHELL_HEADER_ACTIONS,
  SHELL_HEADER_MOVED_OUT,
  SHELL_PANEL_SECTIONS,
  SHELL_PRIMARY_NAV,
  SHELL_QUADRANT_NAV,
  SHELL_SIDEBAR_TOOLS,
  SHELL_VIEW_TABS,
} from '../src/mockup/app-shell-shape.js';
import {
  SHOWCASE_NOW,
  SHOWCASE_TASKS,
  showcaseQuadrantCounts,
} from '../src/mockup/showcase-data.js';
import { readWebAppSource, readWebSource, stripComments } from './helpers/source-text.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');

/**
 * 真应用源码的位置与读取器住在 `./helpers/source-text.ts` —— `HEYTA_MOCKUP_WEB_SRC`
 * 那枚故障注入接缝（把 `apps/web/src` 复制到临时树、在副本上改一处、再把本变量指过去，
 * 就能证明"真应用改了而复刻没跟 → 会红"，而不必碰共享工作区里的 `apps/web`）也在那里，
 * 两份判据共用同一枚旋钮、同一套剥注释规则。
 */
const appSource = readWebAppSource;

/** 视图/导航登记（2026-10-02 起从 App.tsx 抽到独立文件，声明逐字未动）。 */
function viewTabsSource(): string {
  return readWebSource('features/shell/view-tabs.ts');
}

/** NavButton（计数位的 `count > 0` / `ht-nav__count` 在这份文件里）。 */
function navButtonSource(): string {
  return readWebSource('features/shell/NavButton.tsx');
}

function projectsPanelSource(): string {
  return readWebSource('features/projects/ProjectsPanel.tsx');
}

function taskStoreSource(): string {
  return readWebSource('features/tasks/store.ts');
}

/** 从源码里切出一个 `const X = [ … ];` 数组登记块。切不到 = 报错，不是"跳过"。 */
function arrayBlock(source: string, declaration: string): string {
  const start = source.indexOf(declaration);
  if (start < 0) throw new Error(`源码里找不到 ${declaration} —— 判据锚点已失效`);
  const end = source.indexOf('];', start);
  if (end < 0) throw new Error(`${declaration} 之后找不到 \`];\` —— 判据锚点已失效`);
  return source.slice(start, end);
}

/** 抽出块里全部 `field: '…'` 的值，按出现顺序。 */
function fieldValues(block: string, field: string): string[] {
  return [...block.matchAll(new RegExp(`(?<![A-Za-z])${field}:\\s*'([^']+)'`, 'g'))].map(
    (match) => match[1] ?? '',
  );
}

/**
 * 真应用的**默认 rail** 的 `key` / `labelKey`，按 DOM 顺序。
 *
 * 🔴 **2026-09-29 起它不再是"`VIEW_TABS` 的全部 9 项"。**
 * 产品负责人要求"左侧按钮尽可能地减少"，于是加了**功能模块开关**
 * （`apps/web/src/features/shell/modules.ts`）：关掉的模块**根本不进 DOM**。
 * 所以访客看到的那张界面图应当画**默认**（新装用户看到的）那一份：
 *
 * ```
 * 上段  任务 + 默认开启的模块（四象限 / 习惯 / 时间线）
 * 下段  工具（回收站 / 设置）—— 贴底
 * ```
 *
 * ⚠️ **这里必须读第二份源码**（`shell/modules.ts` 的 `defaultOn`）。
 * 只读 `App.tsx` 的话，"默认开哪几个"这个事实不在这份文件里，
 * 而对账就会退化成"数一数有几个常量"—— 那正是这条门禁被发明出来要防的东西。
 */
function appDefaultRail(): { keys: string[]; labelKeys: string[] } {
  const source = viewTabsSource();

  const pairsOf = (declaration: string): { key: string; labelKey: string }[] =>
    [
      ...arrayBlock(source, declaration).matchAll(
        /\{\s*key:\s*'([^']+)',\s*labelKey:\s*'([^']+)'/g,
      ),
    ].map((match) => ({ key: match[1] ?? '', labelKey: match[2] ?? '' }));

  const alwaysOn = pairsOf('const ALWAYS_ON_VIEW_TABS');
  const modules = pairsOf('const MODULE_VIEW_TABS');
  // 🔴 「搜索」是**单个对象**（不是一个数组），而且它常驻。
  // 它一度是硬编码在 JSX 里的按钮，于是这条对账**看不见它** ——
  // rail 上多了一个 tab 而门禁照样绿。现在它也是常量，必须一起算进来。
  //
  // ⚠️ 它**不能**用 `pairsOf`：那个走 `arrayBlock`（找 `];`），而单个对象以 `};` 结尾 ——
  //    会一路吃到下一个 `];`，把后面的常量全吞进来（实测：算出 8 项而不是 7 项）。
  const search = ((): { key: string; labelKey: string }[] => {
    const src = viewTabsSource();
    const start = src.indexOf('const SEARCH_VIEW_TAB');
    if (start < 0) throw new Error('view-tabs.ts 里找不到 const SEARCH_VIEW_TAB —— 判据锚点已失效');
    const end = src.indexOf('};', start);
    if (end < 0) throw new Error('const SEARCH_VIEW_TAB 之后找不到 `};` —— 判据锚点已失效');
    return [
      ...src.slice(start, end).matchAll(/\{\s*key:\s*'([^']+)',\s*labelKey:\s*'([^']+)'/g),
    ].map((m) => ({ key: m[1] ?? '', labelKey: m[2] ?? '' }));
  })();
  // 模块的默认开关 —— 从 `modules.ts` 的 registry 里抠（key 与 defaultOn 配对，
  // 顺序在这份文件里是"先 key 后 defaultOn"）。
  const modulesSource = readFileSync(
    resolve(HERE, '../../web/src/features/shell/modules.ts'),
    'utf8',
  );
  const defaults = new Map(
    [
      ...arrayBlock(modulesSource, 'const SHELL_MODULES').matchAll(
        /key:\s*'([^']+)'[\s\S]*?defaultOn:\s*(true|false)/g,
      ),
    ].map((match) => [match[1] ?? '', match[2] === 'true']),
  );

  /**
   * 🔴 **F-03**（2026-11-10）：`undefined` 与 `false` 是两件事，不许一起当"默认关"。
   *
   * 曾经这里写的是 `modules.filter((m) => defaults.get(m.key) === true)` ——
   * 于是**任何"在 `MODULE_VIEW_TABS` 里、但没登记进 `SHELL_MODULES`"的视图**
   * 都会被静默丢掉。丢掉之后，下面那条"登记处 ⟷ 真应用默认 rail **双向等集**"
   * 的判据**两边都不含它** ⇒ 照绿。
   *
   * 实测代价：`kanban` 就这么漏了（它不在 `FEATURE_MODULE_KEYS` 里、
   * 也没登记进 `SHELL_MODULES`），于是"看板视图没有任何入口可达"这个真缺陷
   * 在这条判据上**看不出任何异常**。见 `.ai-night-audit/2026-11-10/03-findings.md` F-01/F-03。
   *
   * 分辨口径：查不到 = **登记缺失**（要吵）；查到 `false` = **产品决定默认关**（安静）。
   */
  const missingRegistration = modules.filter((m) => !defaults.has(m.key)).map((m) => m.key);
  if (missingRegistration.length > 0) {
    throw new Error(
      `MODULE_VIEW_TABS 里这些视图没登记进 SHELL_MODULES（modules.ts）⇒ ` +
        `enabledModules.has() 恒 false ⇒ 不可达：${missingRegistration.join(', ')}。\n` +
        '要么把它们登记进 SHELL_MODULES（并明确 defaultOn），要么从 MODULE_VIEW_TABS 摘掉。',
    );
  }

  const enabledModules = modules.filter((m) => defaults.get(m.key) === true);
  // ⚠️ 2026-11-04（滴答对齐 D2）：回收站从 rail 下段搬进**侧栏底部**，
  // 所以它不再算进"默认 rail"，改由下面 `appSidebarTools()` 单独对账。
  const shown = [...alwaysOn, ...enabledModules, ...search];
  return { keys: shown.map((p) => p.key), labelKeys: shown.map((p) => p.labelKey) };
}

/**
 * 真应用**侧栏底部那一组**（`view-tabs.ts` 的 `SIDEBAR_TOOL_TABS`）的 `key` / `labelKey`。
 *
 * 🔴 它必须与 rail **分开**对账：混进 rail 那份，"搬走"这一步就会同时改两个事实源，
 * 而那条判据本来就只认渲染出来的那一列。
 */
function appSidebarTools(): { keys: string[]; labelKeys: string[] } {
  const tools = [
    ...arrayBlock(viewTabsSource(), 'const SIDEBAR_TOOL_TABS').matchAll(
      /\{\s*key:\s*'([^']+)',\s*labelKey:\s*'([^']+)'/g,
    ),
  ].map((match) => ({ key: match[1] ?? '', labelKey: match[2] ?? '' }));
  return { keys: tools.map((p) => p.key), labelKeys: tools.map((p) => p.labelKey) };
}

/**
 * jsdom 不实现 `ResizeObserver`，而 `AppWindow` 用它算缩放比。
 * 这是**测试环境的缺口**，不是产品缺陷 —— 补一个空实现让 effect 跑完。
 */
class NoopResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = NoopResizeObserver as unknown as typeof ResizeObserver;
});

afterEach(() => {
  if (root !== null) {
    act(() => {
      root?.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
});

function renderMockup(view: 'tasks' | 'quadrant' | 'habits' | 'focus' = 'tasks'): HTMLElement {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <I18nProvider locale="zh-CN">
        <AppWindow view={view} />
      </I18nProvider>,
    );
  });
  return container;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** 把展厅样例任务翻译成领域层的 `Task`（`dueInDays` → `dueDate`）。 */
function toDomainTask(task: (typeof SHOWCASE_TASKS)[number]): Task {
  return {
    id: task.id,
    createdAt: SHOWCASE_NOW,
    updatedAt: SHOWCASE_NOW,
    title: task.titleKey,
    priority: task.priority as Priority | undefined,
    important: task.important,
    dueDate:
      task.dueInDays === undefined
        ? undefined
        : SHOWCASE_NOW + task.dueInDays * MS_PER_DAY,
    completedAt: task.done === true ? SHOWCASE_NOW : undefined,
  };
}

describe('#1 主导航：登记处 ⟷ 真应用 `PRIMARY_NAV`', () => {
  it('登记的每一项与 `App.tsx` 的 `PRIMARY_NAV` 逐项同 key、同序', () => {
    const appKeys = fieldValues(arrayBlock(viewTabsSource(), 'const PRIMARY_NAV'), 'labelKey');
    // ⚠️ 「收集箱」在 2026-10-04 被删（产品负责人：与页头标题重复 = 同一目的地两个入口）。
    // 这条字面清单是**解析器的阳性对照**：它证明上面那串真读出了东西，
    // 而不是在 `PRIMARY_NAV` 改名/挪位置之后恒返回空集。
    //
    expect(appKeys).toEqual([
      'web.shell.nav.today',
      'web.shell.nav.next7Days',
      'web.shell.nav.inbox',
    ]);
    expect(SHELL_PRIMARY_NAV.map((item) => item.labelKey)).toEqual(appKeys);
  });

  it('渲染出的侧栏主导航对齐智能清单三项，且「已完成」归底部工具段', () => {
    const view = renderMockup();
    // 只取第一组 `.mk-nav`（主导航）—— 第二组是四象限。
    const navItems = [...view.querySelectorAll('.mk-sidebar .mk-nav')][0]?.querySelectorAll(
      '.mk-nav__item',
    );
    const labels = [...(navItems ?? [])].map((el) => el.textContent?.trim() ?? '');
    expect(labels).toHaveLength(SHELL_PRIMARY_NAV.length);
    for (const item of SHELL_PRIMARY_NAV) {
      expect(labels.some((label) => label.startsWith(zhCN[item.labelKey]))).toBe(true);
    }
    expect(view.querySelector('.mk-sidebar__tools')?.textContent ?? '').toContain(
      zhCN['web.shell.nav.completed'],
    );
  });
});

describe('#2 四象限计数：登记值 ⟷ 领域层 `bucketByQuadrant` 实算', () => {
  it('真应用的计数是**算出来的**（`navCounts` 走 `filterTasks`，不是写死的字面量）', () => {
    const app = appSource();
    const store = taskStoreSource();
    // 2026-11（滴答式组合筛选）：侧栏不再渲染每个象限的快捷筛选行与计数，
    // 象限条件改由 `FilterPanel` 的组合筛选提供。侧栏的计数改挂在智能清单那一组
    // （今天 / 明天 / 最近 7 天 / 已完成），由共享的 `filterTasks` 对当前任务实算。
    // 这里钉住"计数是算出来的、不是写死的一串数字"这一事实。
    expect(store).toContain('bucketByQuadrant(');
    expect(app).toContain('navCounts');
    expect(app).toContain('filterTasks(');
    // 计数值不许写成字面量（`count={3}` 这种形态）。
    expect(app).not.toMatch(/count=\{\s*\d/);
    // `NavButton` 只在 > 0 时渲染计数位 —— 空账号的截图里因此一个数字都没有。
    const navButton = navButtonSource();
    expect(navButton).toContain('count > 0');
    expect(navButton).toContain('ht-nav__count');
  });

  it('每条样例任务登记的象限 = 领域层算出来的象限', () => {
    for (const task of SHOWCASE_TASKS) {
      const domainTask = toDomainTask(task);
      const actual = classifyQuadrant(domainTask, { now: SHOWCASE_NOW });
      // q1..q4 ↔ Quadrant 1..4
      expect(
        actual,
        `样例任务 ${task.id} 登记为 ${task.quadrant}，而 bucketByQuadrant 把它算进 Quadrant.${String(actual)}`,
      ).toBe(SHELL_QUADRANT_NAV.findIndex((q) => q.quadrant === task.quadrant) + 1);
    }
  });

  it('样例象限计数 = 领域层对同一批任务的实算，且已完成任务不计入', () => {
    const buckets = bucketByQuadrant(SHOWCASE_TASKS.map(toDomainTask), { now: SHOWCASE_NOW });
    const expected = {
      q1: buckets[1].length,
      q2: buckets[2].length,
      q3: buckets[3].length,
      q4: buckets[4].length,
    };
    expect(showcaseQuadrantCounts()).toEqual(expected);

    const active = SHOWCASE_TASKS.filter((task) => task.done !== true).length;
    expect(expected.q1 + expected.q2 + expected.q3 + expected.q4).toBe(active);
    // 已完成那条**必须**被排除 —— 否则就是"把完成的任务也算进待办象限"。
    expect(active).toBeLessThan(SHOWCASE_TASKS.length);
  });

  it('渲染出的四象限看板 = 领域层分桶（每格卡数 = 实算，已完成不计入）', () => {
    const view = renderMockup('quadrant');
    const buckets = bucketByQuadrant(SHOWCASE_TASKS.map(toDomainTask), { now: SHOWCASE_NOW });
    const counts = {
      q1: buckets[1].length,
      q2: buckets[2].length,
      q3: buckets[3].length,
      q4: buckets[4].length,
    };
    const sections = [...view.querySelectorAll('.mk-quadrant__grid .mk-quad')];
    expect(sections).toHaveLength(SHELL_QUADRANT_NAV.length);
    const rendered = sections.map((el) => el.querySelectorAll('.mk-quad__card').length);
    expect(rendered).toEqual(SHELL_QUADRANT_NAV.map((q) => counts[q.quadrant]));
  });

  it('`QuadrantGrid.tsx` 的卡是**派生**的，不是手写的一张张名字', () => {
    const source = readFileSync(join(HERE, '../src/mockup/QuadrantGrid.tsx'), 'utf8');
    expect(source).toContain('showcaseTasksByQuadrant');
    expect(source).toContain('SHOWCASE_TASKS');
  });
});

describe('#4 标签区：登记处 ⟷ 真应用 `ProjectsPanel`', () => {
  it('真应用的清单区与标签区都还在（两块同形区块）', () => {
    const panel = projectsPanelSource();
    expect(panel).toContain("t('web.projects.heading')");
    expect(panel).toContain("t('web.projects.addNew')");
    expect(panel).toContain("t('web.tags.heading')");
    expect(panel).toContain("t('web.tags.addNew')");
  });

  it('登记的两块区块与 `ProjectsPanel` 逐项同 key', () => {
    expect(SHELL_PANEL_SECTIONS.map((section) => section.headingKey)).toEqual([
      'web.projects.heading',
      'web.tags.heading',
    ]);
    expect(SHELL_PANEL_SECTIONS.map((section) => section.createLabelKey)).toEqual([
      'web.projects.addNew',
      'web.tags.addNew',
    ]);
  });

  it('渲染出的侧栏有「清单 + 标签」两块，且使用行列表 + 标题级创建入口', () => {
    const view = renderMockup();
    const sidebarText = view.querySelector('.mk-sidebar')?.textContent ?? '';
    expect(sidebarText).toContain(zhCN['web.projects.heading']);
    expect(sidebarText).toContain(zhCN['web.tags.heading']);
    const rows = [...view.querySelectorAll('.mk-projects__row')].map((el) => el.textContent?.trim());
    expect(rows).toEqual([
      ...SHELL_PANEL_SECTIONS.flatMap((section) => section.sampleNameKeys.map((key) => zhCN[key])),
    ]);
    expect(view.querySelectorAll('.mk-field__add')).toHaveLength(SHELL_PANEL_SECTIONS.length);
  });
});

/**
 * 🔴 **"复刻 = 常量 = 渲染"这条链是闭的 —— 而它是靠两边各钉一半关起来的。**
 *
 * 本文件读的是 `apps/web/src/App.tsx` 的**常量数组**（跨应用不能 import），
 * 所以它**看不见真应用多渲染了什么**。那一半在
 * `apps/web/tests/app-mount.spec.tsx` 里 —— 它断言**渲染出来的 rail 标签与顺序**
 * 逐字等于一个写死的字面量。
 *
 * ```
 *   渲染 == 字面量        ← apps/web/tests/app-mount.spec.tsx
 *   常量 == 字面量        ← 本文件（下面第一条断言）
 *   登记处 == 常量        ← 本文件（下面第二、三条断言）
 *   ⇒ 登记处 == 渲染
 * ```
 *
 * ⚠️ **两半都做过故障注入**（2026-09-29）：
 *   · 真应用 rail 里插一个硬编码 `role="tab"` ⇒ `app-mount.spec` **红**
 *     （`expected [ '顺手加的', '任务', …(4) ] to deeply equal [ Array(7) ]`）；
 *   · 登记处多一项而常量没有 ⇒ **本文件红**
 *     （`expected [ 'tasks', 'calendar', …(6) ] to deeply equal […(5) ]`）。
 *
 * ⇒ 这一条曾经被记成"残余缺口"（"按常量对账 ≠ 按渲染对账"）。
 * **它其实已经关掉了**，只是关在另一个文件里 —— 所以那半边的判据不能删，
 * 删了这条链就断在最看不见的一段上。
 */
describe('#5 视图 tab：登记处 ⟷ 真应用 `VIEW_TABS`', () => {
  it('真应用的**默认 rail** 与登记处逐项同 key、同序', () => {
    const app = appDefaultRail();
    // 🔴 **默认 rail**（新装用户看到的）= 任务 + 默认开启的模块 + 工具。
    // 不再是全部 9 个 —— 番茄钟/成长/便签/倒数日默认关，**不在 DOM 里**。
    // ⚠️ **不含 `settings`**：它在 `VIEW_TABS` 里（供 `labelKey` 查表）但**不在 rail 上**
    // —— 设置收进了顶部的头像菜单。所以"在 VIEW_TABS 里"与"在 rail 上"是两回事，
    // 判据必须按**实际渲染的那几个**算。
    //
    // ⚠️ 2026-11-10：`kanban` 进这一组（它登记进 `SHELL_MODULES`、`defaultOn: true`）。
    // 在那之前它**两条入口全断**（既不在共享词表、也不在 rail-pref 白名单）——
    // 见 `.ai-night-audit/2026-11-10/03-findings.md` F-01。
    expect(app.keys).toEqual([
      'tasks',
      'calendar',
      'quadrant',
      'kanban',
      'habits',
      'timeline',
      'search',
    ]);
    expect(SHELL_VIEW_TABS.map((tab) => tab.key)).toEqual(app.keys);
    expect(SHELL_VIEW_TABS.map((tab) => tab.labelKey)).toEqual(app.labelKeys);
  });

  it('🔴 回收站住**侧栏底部**那一组：登记的与真应用 `SIDEBAR_TOOL_TABS` 逐项同 key、同序，且渲染在侧栏里', () => {
    const app = appSidebarTools();
    expect(app.keys).toEqual(['trash']);
    expect(SHELL_SIDEBAR_TOOLS.map((tab) => tab.key)).toEqual(app.keys);
    expect(SHELL_SIDEBAR_TOOLS.map((tab) => tab.labelKey)).toEqual(app.labelKeys);

    const view = renderMockup('tasks');
    // rail 上不许还画着它（同一目的地两个控件），侧栏底部必须有。
    expect(
      view.querySelector('.mk-rail__tools [data-view-key="trash"]'),
      '回收站搬进侧栏后，展厅的 rail 不该再画它',
    ).toBeNull();
    expect(
      view.querySelector('.mk-sidebar__tools')?.textContent,
      '展厅的侧栏底部没有回收站那一行',
    ).toContain(zhCN['web.trash.nav']);
  });

  it('渲染出的默认 rail 是 6 项登记里的 4 项（低频进「更多」），标签逐字等于应用词条', () => {
    const view = renderMockup('tasks');
    const labels = [...view.querySelectorAll('.mk-rail__tab[data-view-key]')].map(
      (el) => el.textContent?.trim() ?? '',
    );
    expect(labels).toHaveLength(4);
    // ⚠️ `web.shell.nav.quadrant`（视图 tab）与 `web.shell.nav.quadrantSection`（侧栏分区）
    // 中文逐字相同 —— 所以只比渲染出的文本抓不到"抄错 key"。文本相等 + key 对账两条一起才够。
    expect(labels).toEqual([
      zhCN['web.shell.nav.tasks'],
      zhCN['web.calendar.title'],
      zhCN['web.shell.views.habits'],
      zhCN['web.search.title'],
    ]);
    expect(SHELL_VIEW_TABS.map((tab) => zhCN[tab.labelKey])).toEqual(
      appDefaultRail().labelKeys.map((key) => zhCN[key as keyof typeof zhCN]),
    );
  });

  it('侧栏不再有「四象限」快捷筛选段 —— 象限条件已并入 FilterPanel；四象限**视图**仍从 rail 可达', () => {
    const app = appSource();
    // 2026-11（滴答式组合筛选 `1a8dbf94`）：侧栏那一段「四象限」
    // （分区标题 + 四个象限筛选行）已撤掉，象限条件改由 `FilterPanel`
    // 的组合筛选提供。复刻随之撤掉，避免展厅画产品已经没有的入口。
    expect(app).not.toContain("t('web.shell.nav.quadrantSection')");
    const source = readFileSync(join(HERE, '../src/mockup/AppWindow.tsx'), 'utf8');
    expect(source).not.toContain('SHELL_QUADRANT_SECTION_KEY');
    expect(source).not.toContain('SHELL_QUADRANT_NAV');
    // 四象限**视图**（2×2 看板）仍在：它登记在 `VIEW_TABS`，rail 上可达。
    expect(SHELL_VIEW_TABS.map((tab) => tab.key)).toContain('quadrant');
  });
});

describe('外壳结构只从登记处派生', () => {
  it('`AppWindow.tsx` 引用了登记处的每一项，而不是各抄一份数组', () => {
    const source = readFileSync(join(HERE, '../src/mockup/AppWindow.tsx'), 'utf8');
    for (const symbol of [
      'SHELL_PRIMARY_NAV',
      'SHELL_VIEW_TABS',
      'SHELL_PANEL_SECTIONS',
      'SHELL_HEADER_ACTIONS',
      'SHELL_SIDEBAR_TOOLS',
      'SHELL_COMPLETED_NAV',
    ]) {
      expect(source, `AppWindow.tsx 没有从登记处取 ${symbol}`).toContain(symbol);
    }
    // 视图 tab 的 labelKey 不许再手写一份字面量。
    expect(source).not.toContain("t('web.shell.views.timeline')");
    expect(source).not.toContain("t('web.trash.nav')");
    // 页头那一排也不许再各抄一份（这批漂移就是这么产生的）。
    expect(source).not.toMatch(/className="mk-sync/);
    expect(source).not.toMatch(/className=\{?['"]mk-lang/);
  });

  it('四象限导航登记项**没有** count 字段（计数不是结构的一部分）', () => {
    for (const item of SHELL_QUADRANT_NAV) {
      expect(Object.keys(item).sort()).toEqual(['labelKey', 'quadrant', 'swatch']);
    }
  });
});

/**
 * #7 页头右侧那一排。
 *
 * 🔴 这一组是 2026-10-06 补的，因为**原来没有任何一层在管它**：
 * 那一段是手抄在渲染文件里的，于是复刻画着六件产品早已搬走的东西
 * （同步状态 / 立即同步 / 同步设置 / 语言 / 主题 / 日期-倒计时），
 * 而展厅 26 条测试全绿 —— 其中一条 positively 要求那六件都在。
 * 一条把过时形状钉成期望的判据，比没有判据更糟（AGENTS §8 第 3 条）。
 *
 * 两道一起才关得住：
 *   · **正向**：登记处的锚点 ⟷ 产品页头那一段里实际出现的 `data-testid`（双向等集）；
 *   · **反向**：`SHELL_HEADER_MOVED_OUT` 里每一件，产品侧的源码与复刻侧的图都不许再有。
 *     只验"该在的都在"挡不住"把旧的加回来"（与 `e2e/tests/shell-sync-rail.spec.ts` S1
 *     同一条理由）。
 */
describe('#7 页头右侧：登记处 ⟷ 真应用 `.ht-header__actions`', () => {
  /**
   * 产品页头那一段，**注释已剥掉**。
   *
   * 🔴 剥注释不是洁癖：那段里留着一句"原本平铺着 状态 / 立即同步 / 同步设置 / 语言 /
   * 详情开关 / 主题"的历史说明，里面写着 `<SyncBar/>` 与 `web.sync.a11y.syncNow` ——
   * 不剥的话这条反向判据会在**产品是对的**那一天就红，而红字指向产品。
   */
  function headerActionsSource(): string {
    const app = appSource();
    const start = app.indexOf('<div className="ht-header__actions">');
    if (start < 0) throw new Error('App.tsx 里找不到 .ht-header__actions —— 判据锚点已失效');
    /**
     * 终点锚点：`.ht-content` 那个 `className`。
     *
     * 🔴 曾经写的是整串 `'<div className="ht-content">'` —— 那段 JSX 后来多了
     * `onContextMenu` / `onKeyDown` 两个属性、被格式化成多行，于是这个 `indexOf`
     * 恒返回 -1，三条判据一起抛「锚点已失效」。**那不是产品变坏，是判据锚在排版上。**
     * 现在只锚 `className="ht-content"` 这一段（排版无关），再退一个 `<` 找回标签起点。
     */
    const contentAt = app.indexOf('className="ht-content"', start);
    if (contentAt < 0) throw new Error('.ht-header__actions 之后找不到 .ht-content —— 判据锚点已失效');
    const end = app.lastIndexOf('<', contentAt);
    return stripComments(app.slice(start, end));
  }

  /**
   * 页头那一段里出现的锚点。
   *
   * 🔴 两种写法都要认：`data-testid="x"`（原生 DOM 元素）与 `testID="x"`
   * （共享组件 `AnchoredMenu` / `MenuItem` 的 prop，它最终落成的还是 `data-testid`）。
   * 只认前一种的话，2026-11-02 搬进 `⋯` 的那三枚（`task-menu` / `task-select-open` /
   * `share-open-button`）会从这份读数里**整体消失**，而"登记处 ⇔ 产品"那条等集判据
   * 会因为两边都少同一个而继续绿 —— 这正是本条阳性对照要挡的形状。
   */
  function webTestids(): string[] {
    return [...headerActionsSource().matchAll(/(?:data-testid|testID)="([^"]+)"/g)].map(
      (m) => m[1] ?? '',
    );
  }

  it('解析器读得出东西（阳性对照：挡"改名/挪走之后恒返回空集，于是双向都绿"）', () => {
    expect(webTestids()).toEqual([
      // 批量栏（模式态才渲染）—— 重复任务提示排在批量动作之后（与产品顺序一致）
      'bulk-toolbar',
      'bulk-complete',
      'bulk-move',
      'bulk-delete',
      'bulk-exit',
      'bulk-repeat-warning',
      // ⌘Z 撤销回执（R19，`5bc42d31`）：全局的，住在这一段里，
      // 但**只有失败才出现**、4 秒自己消失。
      'history-notice',
      'bulk-undo',
      // 页头唯一的功能入口
      'task-menu-open',
      'task-menu',
      // 任务菜单里的视图与看板布局入口（2026-12 导航统一后从 rail 收起）
      'task-views',
      'task-board',
      // R8 标签管理（B 包 `e69f08f5`）：住在 `⋯` 里
      'manage-tags-open',
      'task-select-open',
      // 选择可共享的清单后出现。
      'share-open-button',
      // 结构性开关
      'detail-pane-toggle',
    ]);
  });

  it('登记处的锚点与产品页头实际出现的 testid 是同一批（双向等集，不是子集）', () => {
    const registered = SHELL_HEADER_ACTIONS.flatMap((action) => [...action.anchors]);
    expect(registered.sort()).toEqual(webTestids().sort());
    // 登记处内部不许重复登记同一枚锚点 —— 重复会让上面那条在"少一件 + 重一件"时仍然等长。
    expect(new Set(registered).size).toBe(registered.length);
  });

  it('每一件的可访问名，产品那边确实按那个 key 在渲染', () => {
    const app = appSource();
    for (const action of SHELL_HEADER_ACTIONS) {
      // ⚠️ 2026-11-02 去掉了 `optionKey` 那一半：它只服务过 `sort-select`
      //（"默认（按截止时间）"那一档的可见标签），而排序已经收进 `⋯` 的单选组、
      // 不再是页头登记项。留着那个字段就是留着一条没人读的分支。
      expect(
        app.includes(`'${action.labelKey}'`),
        `${action.id} 登记的词条 ${action.labelKey} 在产品源码里找不到`,
      ).toBe(true);
    }
    /**
     * 页头两枚词条的锚点。
     *
     * 🔴 原来这里钉的是 `t('web.shell.sort.aria')`（"排序方式"）—— 那是排序**自己
     * 占一格页头**时的词条。2026-11-02 排序收进 `⋯` 之后，页头上的词条变成
     * `web.shell.overflow.label`（"更多操作"）与 `web.shell.overflow.sortSection`（"排序"）；
     * 而 `web.shell.sort.aria` 仍在使用（手机端任务页的排序选择器），
     * 所以这条断言改成钉**页头现在真正渲染的那两条**，而不是删掉。
     */
    expect(app).toContain("t('web.shell.overflow.label')");
    expect(app).toContain("t('web.shell.overflow.sortSection')");
  });

  it('复刻页头画的就是登记的这一批，数量与顺序逐字一致', () => {
    const view = renderMockup('tasks');
    const actions = view.querySelector('.mk-header__actions');
    expect(actions, '复刻的页头动作区没画出来').not.toBeNull();
    const aria = [...(actions?.querySelectorAll('[aria-label]') ?? [])].map(
      (el) => el.getAttribute('aria-label') ?? '',
    );
    const text = actions?.textContent ?? '';
    const shown = SHELL_HEADER_ACTIONS.filter(
      (a) => a.mockedInLanding !== false && (a.onlyForView === undefined || a.onlyForView === 'tasks'),
    );
    expect(actions?.children.length).toBe(shown.length);
    for (const action of shown) {
      const label = zhCN[action.labelKey];
      expect(
        aria.includes(label) || text.includes(label),
        `复刻页头里没有 ${action.id}（${label}）`,
      ).toBe(true);
    }
  });

  it('非任务视图里那一枚按产品的条件消失，详情开关仍在（条件不许抄错）', () => {
    const view = renderMockup('quadrant');
    const actions = view.querySelector('.mk-header__actions');
    const renderedActions = SHELL_HEADER_ACTIONS.filter((a) => a.mockedInLanding !== false);
    const conditional = renderedActions.filter((a) => a.onlyForView !== undefined);
    const unconditional = renderedActions.length - conditional.length;
    expect(
      actions?.children.length,
      `条件件数 ${String(conditional.length)} 在未命中视图里没被滤掉（实际 ${String(actions?.children.length)}）`,
    ).toBe(unconditional);
  });

  it('🔴 搬走的四件：产品页头那一段里没有，复刻的图上也没有', () => {
    const webHeader = headerActionsSource();
    const view = renderMockup('tasks');
    const actions = view.querySelector('.mk-header__actions');
    const mockText = `${actions?.textContent ?? ''} ${[
      ...(actions?.querySelectorAll('[aria-label]') ?? []),
    ]
      .map((el) => el.getAttribute('aria-label') ?? '')
      .join(' ')}`;

    for (const moved of SHELL_HEADER_MOVED_OUT) {
      for (const needle of moved.absentInWeb) {
        expect(webHeader, `产品页头又出现了 ${needle}（${moved.what} → ${moved.nowIn}）`)
          .not.toContain(needle);
      }
      for (const key of moved.absentInMock) {
        expect(mockText, `复刻页头又画了「${zhCN[key]}」（${moved.what} → ${moved.nowIn}）`)
          .not.toContain(zhCN[key]);
      }
    }
    // 阳性对照：上面那三串"不许出现"里，至少有一条**今天仍在 App.tsx 的别处**
    // —— 否则这几条反向判据可能只是在"字符串在整个仓库里不存在"上恒真。
    const app = appSource();
    expect(app).toContain('LanguageSwitcher');
    expect(app).toContain("'web.shell.dueMode.date'");
  });
});

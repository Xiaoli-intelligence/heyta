/**
 * 任务面单的那一格画什么、以及"备注"这一字段此刻归谁（工单 §8.138）
 * ==================================================================
 *
 * 这一单做的是 §8.125 第 3 节那道 DoD 的**任务那一格**：选中某条任务 ⇒
 * `.ht-app__detail` 里换成该实体的面单。它同时钉住裁决的不变量 ——
 *
 *   🔴 **每个字段任何时刻只有一个编辑器所有者**。
 *
 * 备注这一栏有两个落点（栏里 / 行尾那颗 chip），选哪个**只许一个在场**。症状说具体一点：
 * 两处都在 = 用户改 A 处、看 B 处，而两处的写入语义迟早漂（一份失焦提交、一份点保存提交）；
 * 两处都不在 = 窄档下写不了备注，而那是这一单动因要修的那个洞（`NoteEditor.tsx` 文件头：
 * "我自己能不能在任务上写点东西"曾经的答案是"不能"）。
 *
 * ⚠️ 两层各管各的：这一层管"面单本身对不对 + 宿主有没有把开关接上"（读源码形状，
 * 沿 §8.130 第 3 节 P3 那三条的口径 —— 直接挂组件的测试看不见 `App.tsx` 漏接线）；
 * **真浏览器读数在 `e2e/tests/detail-pane-task.spec.ts`**（含 containment 与 Enter 焦点）。
 */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dueDateToEpoch, toLocalDate } from '@heyta/domain';
import { I18nProvider, zhCN } from '@heyta/i18n';
import { HeytaUiProvider } from '@heyta/ui';

import { __resetOpLogForTests, initOpLog, useTaskStore } from '../src/features/tasks/store.js';
import { useProjectStore } from '../src/features/projects/store.js';
import { useReminderStore } from '../src/features/reminders/store.js';
import { selection } from '../src/lib/selection.js';

const { TaskDetailCard } = await import('../src/features/tasks/TaskDetailCard.js');
const { NoteBadge } = await import('../src/features/tasks/NoteEditor.js');
const { RepeatChip } = await import('../src/features/tasks/TaskRepeat.js');
const { SubtaskBadge } = await import('../src/features/tasks/SubtaskPicker.js');
const { ReminderBadge } = await import('../src/features/reminders/ReminderPanel.js');
const { TagChips } = await import('../src/features/tasks/TaskOrganizer.js');

const APP_SRC = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');

let root: Root | undefined;
let container: HTMLDivElement | undefined;

/** 剥掉注释：一条会被散文改变的判据量的不是代码（§8.130 第 3 节那条实测）。 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function mount(options: {
  readonly onShowActions?: (taskId: string, anchor: { x: number; y: number }) => void;
} = {}): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      // 🔴 `HeytaUiProvider` 从 §8.146 起是**必需**的，不是照着 App 抄的装饰：
      // 栏里那一格现在画着共享 `DatePicker`，它经 `useHeytaUiTheme()` 取 token，
      // 没有 Provider 就当场抛（"必须在 <HeytaUiProvider> 内使用"）—— 整栏渲染不出来，
      // 于是这个文件里 14 条用例一起红。前四格（备注 / 子任务 / 重复 / 提醒）都只吃
      // `useI18n()`，所以这层包裹今天才第一次被需要。
      <I18nProvider locale="zh-CN">
        <HeytaUiProvider>
          <TaskDetailCard onShowActions={options.onShowActions} />
        </HeytaUiProvider>
      </I18nProvider>,
    );
  });
}

/** 把写入冲干净（一条 op 落库要过好几个 await，不冲就读到"还没写进去"）。 */
async function flush(): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function addTask(title: string, note?: string): Promise<string> {
  await act(async () => {
    await useTaskStore.getState().addTask(title);
  });
  const id = Object.keys(useTaskStore.getState().entities.tasks).find(
    (k) => useTaskStore.getState().entities.tasks[k]?.title === title,
  );
  if (id === undefined) throw new Error(`建不出任务 ${title} ⇒ 这一族的判据在空转`);
  if (note !== undefined) {
    await act(async () => {
      await useTaskStore.getState().setNote(id, note);
    });
  }
  await flush();
  return id;
}

beforeEach(async () => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
  localStorage.clear();
  selection.clear();
  __resetOpLogForTests();
  // 🔴 提醒 store 是**模块级单例**（`features/reminders/store.ts` 在模块顶层 `create()`），
  //   而每条用例换的是新的 op-log 库：不清的话 `byTask`/`error` 里留着上一条用例那批
  //   已经不存在于当前引擎的提醒，§8.145 那一族读的就是别人的状态。
  useReminderStore.setState({ byTask: {}, due: [], error: undefined });
  await initOpLog(`task-pane-${Math.random().toString(36).slice(2)}`);
  useTaskStore.setState({ filter: { kind: 'all' } });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = undefined;
  container = undefined;
  selection.clear();
});

describe('底部工具条（滴答对齐 C2）：按钮说的事必须真做得到', () => {
  it('🔴 清单下拉直接住在底栏；「检查项」按下去展开输入框并把焦点交过去', async () => {
    await useProjectStore.getState().addProject('工具条清单');
    const id = await addTask('工具条判据', '备注正文');
    selection.select('task', id);
    mount();
    const toolbar = container!.querySelector('[data-testid="task-detail-toolbar"]');
    expect(toolbar, '底部工具条没画出来').not.toBeNull();
    // 三段式紧凑之后，「移动到」不再需要先点一枚导航按钮 —— 清单下拉就在底栏里。
    expect(
      toolbar!.querySelector('[data-testid="organize-project-select"]'),
      '底栏没有直接给出清单下拉 ⇒「移动到」又要多点一枚按钮',
    ).not.toBeNull();

    await act(async () => {
      toolbar!.querySelector<HTMLButtonElement>('[data-testid="task-detail-checklist-trigger"]')!.click();
      await flush();
    });
    expect(
      container!.querySelector('[data-testid="task-checklist-add-input"]'),
      '点「检查项」之后没有展开输入框',
    ).not.toBeNull();
    expect(
      document.activeElement?.getAttribute('data-testid'),
      '展开检查项之后焦点不在输入框上',
    ).toBe('task-checklist-add-input');
  });

  /**
   * 🔴 第五枚「更多」补的是**可达性**，不是装饰：行操作菜单（置顶 / 优先级 / 标签 /
   * 移动到 / 删除）此前只有右键与 Shift+F10 两个入口，界面上没有任何可见把手
   * —— 那一路历史上住在行尾那枚「⋯ 更多」里，行尾编辑器被收走时它没有跟着搬家。
   * 宿主没接回调的落点仍然只画四枚：不许有按下去没反应的按钮。
   */
  it('🔴 宿主接了 `onShowActions` ⇒ 五枚，第五枚把**这一条的 id + 锚点**交出去', async () => {
    const id = await addTask('五枚工具条', undefined);
    selection.select('task', id);
    const calls: [string, { x: number; y: number }][] = [];
    mount({ onShowActions: (taskId, anchor) => calls.push([taskId, anchor]) });
    const toolbar = container!.querySelector('[data-testid="task-detail-toolbar"]');
    expect(toolbar, '底部工具条没画出来').not.toBeNull();
    expect(
      toolbar!.querySelectorAll('button'),
      '接了回调就该有五枚（检查项 / 标签 / 子任务 / 附件 / 更多）',
    ).toHaveLength(5);

    act(() => {
      toolbar!.querySelector<HTMLButtonElement>('[data-testid="task-detail-more"]')!.click();
    });
    expect(calls, '点「更多」什么都没发出去').toHaveLength(1);
    expect(calls[0]![0], '打开的不是当前这一条的菜单').toBe(id);
    expect(typeof calls[0]![1].x + typeof calls[0]![1].y, '锚点坐标没交给宿主').toBe('numbernumber');
  });

  it('🔴 没接回调 ⇒ 只画四枚；「更多」不画，不做假控件', async () => {
    const id = await addTask('只有四枚', undefined);
    selection.select('task', id);
    mount();
    const toolbar = container!.querySelector('[data-testid="task-detail-toolbar"]');
    expect(
      toolbar!.querySelectorAll('button'),
      '没有可发的意图就不该多画一枚按下去没反应的按钮',
    ).toHaveLength(4);
    expect(
      toolbar!.querySelector('[data-testid="task-detail-more"]'),
      '没接 onShowActions 却画了「更多」',
    ).toBeNull();
  });
});

describe('选中某条任务 ⇒ 那一格是它的面单', () => {
  it('🔴 画的是**选中的那一条**：标题原样、备注是全文（不是行那颗截到 24 字的预览）', async () => {
    const id = await addTask('写周报', '第一段\n第二段\n第三段');
    selection.select('task', id);
    mount();
    expect(container?.querySelector('[data-testid="task-pane"]')).not.toBeNull();
    expect(container?.querySelector('h2')?.textContent).toBe('写周报');
    const field = container?.querySelector<HTMLTextAreaElement>('[data-testid="task-note-input"]');
    expect(field, '栏里没有备注正文框').toBeDefined();
    expect(field?.value).toBe('第一段\n第二段\n第三段');
  });

  it('🔴 没选中 ⇒ 这一格什么都不画（不许画一份"当作第一条"的数据）', async () => {
    await addTask('甲', 'A');
    await addTask('乙', 'B');
    selection.select('task', null);
    mount();
    expect(container?.innerHTML, '未选中却画了面单').toBe('');
  });

  it('🔴 那条任务在别处被删掉 ⇒ 面单消失，而不是留一只指向不存在 id 的框', async () => {
    const id = await addTask('要删的', '内容');
    selection.select('task', id);
    mount();
    expect(container?.querySelector('[data-testid="task-note-input"]'), '前置没成立：栏里根本没有框').not.toBeNull();
    // 这里**不再挂一次**：删掉一条是 store 更新，面单订阅的是同一枚 root。
    // 再 `mount()` 会往同一个 container 里塞第二个 root，那读的是上一帧的 DOM。
    await act(async () => {
      await useTaskStore.getState().deleteTask(id);
    });
    await flush();
    expect(container?.querySelector('[data-testid="task-pane"]'), '任务已经不在，栏里却还画着它').toBeNull();
  });

  it('全栏只有一只备注输入框（两处可编辑 = 两套写入语义迟早漂）', async () => {
    const id = await addTask('计数', '只许一只');
    selection.select('task', id);
    mount();
    expect(container?.querySelectorAll('[data-testid="task-note-input"]').length).toBe(1);
  });
});

describe('面单跟着选中换人', () => {
  /**
   * 🔴 这一条钉的是 `key={task.id}`。
   *
   * 正文框是**非受控**的（`defaultValue`），React 不会因为 props 变了就重写用户已经打进去的
   * 内容。两条备注恰好同字的任务之间切换时"看起来是对的"，所以判据不能比内容 ——
   * 这里先把框里的字改成只有这一条才有的内容（**不 blur，所以没落库**），再切选中：
   * 不换 key 的话框里留着上一条那份没落盘的草稿，而标题已经换了 —— 界面在说"这是乙"，
   * 框里编辑的却是甲。
   */
  it('🔴 上一条的未落盘草稿不许跟着人走（标题换了，框里也得换）', async () => {
    const a = await addTask('甲', '同字');
    const b = await addTask('乙', '同字');
    selection.select('task', a);
    mount();
    const field = container?.querySelector<HTMLTextAreaElement>('[data-testid="task-note-input"]');
    expect(field).toBeDefined();
    act(() => {
      field!.value = '只有甲才有的草稿';
    });
    /* 🔴 换选中**不再挂一次**：`mount()` 会新建一枚 root，那只框无论如何都是新的 DOM 节点，
       于是"换 key 没有"这一份坏被探针自己抹掉了 —— 臂 A2 就是这么活下来的（jsdom 全绿、
       e2e 红）。面单订阅的是同一枚 root，改选中只需 `act` 里换 selection。 */
    act(() => {
      selection.select('task', b);
    });
    const after = container?.querySelector<HTMLTextAreaElement>('[data-testid="task-note-input"]');
    expect(container?.querySelector('h2')?.textContent).toBe('乙');
    expect(after?.value, '换选中之后框里还是上一条没落盘的草稿').toBe('同字');
    expect(after).not.toBe(field);
  });
});

describe('行尾那枚只读徽标（备注搬进栏里之后，列表还要看得出"这一行写过东西"）', () => {
  /** 直接挂徽标：它没有 store 依赖，读的是传进去的那条任务。 */
  function badge(task: { id: string; title: string; note?: string }): string {
    const host = document.createElement('div');
    document.body.append(host);
    const r = createRoot(host);
    act(() => {
      r.render(
        <I18nProvider locale="zh-CN">
          <NoteBadge task={task as never} />
        </I18nProvider>,
      );
    });
    const html = host.innerHTML;
    act(() => {
      r.unmount();
    });
    host.remove();
    return html;
  }

  it('🔴 有备注 ⇒ 徽标带预览，而它**里面没有输入框**（只读，不是第二份编辑器）', () => {
    const html = badge({ id: 'b1', title: '有备注的', note: '第一段\n第二段' });
    expect(html).toContain('task-note-badge-b1');
    expect(html).toContain('第一段');
    expect(html, '徽标里出现了 textarea ⇒ 备注又长出第二个编辑器').not.toContain('textarea');
    expect(html, '徽标里出现了 details ⇒ 那是展开机关，不是只读痕迹').not.toContain('details');
  });

  it('🔴 没备注 ⇒ 不占位（拍板 #8 的 `record` 那一档：有记录才出现）', () => {
    expect(badge({ id: 'b2', title: '空的' })).toBe('');
    expect(badge({ id: 'b3', title: '空串', note: '   ' })).toBe('');
  });
});

describe('宿主的落点接线（读 App.tsx 的源码形状）', () => {
  const src = stripComments(APP_SRC);

  it('🔴 面单是**唯一**的编辑器所有者：行尾只剩只读徽标（备注这一字段）', () => {
    /*
     * 🔴 2026-11 行操作 UX 重设计：原来的三目 `taskPaneInColumn ? <NoteBadge/> : <NoteEditor/>`
     * 整个撤掉了 —— 产品负责人要求把行尾那排编辑器拿掉，编辑只发生在面单里。
     * 判据因此从"两个落点共用一枚布尔"变成"**行上不可能长出编辑器**"（更强的形状）：
     *   · `NoteBadge` 必须留在行尾插槽（§8.138：扫一眼要能看出哪些任务写过东西）；
     *   · `NoteEditor` 不许出现在 `App.tsx`（它的落点只有面单，见 `NoteField`）。
     * ⚠️ 用 `(?![A-Za-z])` 的边界：`<NoteEditorCard`（便签那一格）是**另一个**组件。
     */
    expect(src).toMatch(/<NoteBadge task=\{task\} \/>/);
    expect(src, '`<NoteEditor/>` 又回到行上了 ⇒ 备注两处可编辑（两套写入语义迟早漂）').not.toMatch(
      /<NoteEditor(?![A-Za-z])/,
    );
    // 面单有两个落点（详情列 / 窄档对话框），两处都要把宿主的自动化格递进去。
    // 🔴 计数按**属性名**数，不按整行 JSX 的字面形状数：那一行今天换成了多行写法
    // （第三个回调要传箭头函数），按字面匹配只会因为排版红 —— 而这条判据要抓的是
    // "组件支持某格、宿主忘了接线"，与换行无关。
    const count = (re: RegExp): number => (src.match(re) ?? []).length;
    expect(count(/<TaskDetailCard\b/g), '面单没有渲染点').toBe(2);
    expect(
      count(/automationSlot=\{automationSlotNode\}/g),
      'AI 自动化格已从宿主移出（AI 能力统一进单个 Agent），宿主不应再注入 automationSlot',
    ).toBe(0);
    // C2 第三枚「更多」：动作菜单此前只有右键 / Shift+F10 两个入口，界面上没有可见把手。
    // 两处落点都得接，漏一处的表现是"那一档里菜单打不开"。
    expect(
      count(/onShowActions=\{/g),
      '面单的「更多」没接到宿主的菜单锚点 ⇒ 窄档里动作区仍然不可达',
    ).toBe(2);
  });

  it('🔴 这枚判断只有一个定义处，且同时看**几何**与**任务那一族的三个视图**', () => {
    /*
     * 2026-11：判断拆成两枚**共用一处定义**的布尔，而不是把条件抄两遍 ——
     *   · `taskPaneWillShow` = 几何 + 视图族（不看"选中了没有"）；
     *   · `taskPaneInColumn` = 它 && 真的选中了一条。
     * 拆的理由写在 `App.tsx` 那一格：右键菜单要在**选中之前**决定"面单落在详情列还是对话框"。
     * 条件本身仍然只有一份（几何与三个视图都只在 `taskPaneWillShow` 里）。
     */
    expect((src.match(/const taskPaneWillShow =/g) ?? []).length).toBe(1);
    expect((src.match(/const taskPaneInColumn =/g) ?? []).length).toBe(1);
    const block = /const taskPaneWillShow =([\s\S]*?);/.exec(src)?.[1] ?? '';
    expect(block, '几何那一半不见了').toContain('detailColumnShown');
    for (const view of ['tasks', 'quadrant', 'timeline']) {
      expect(block, `任务那一族少了 ${view}：那一面按了 Enter 会落空`).toContain(`'${view}'`);
    }
    expect(/const taskPaneInColumn =([\s\S]*?);/.exec(src)?.[1] ?? '').toContain('taskPaneWillShow');
  });
});

describe('栏里那一格的外壳形状（pane 级不变量，五格共用一条）', () => {
  /**
   * 🔴 这条**从三格各自的用例里搬出来合成一条**，理由是臂台自己照出来的：
   *   §8.145 给提醒补了"栏里没有 `<details>` / 没有 `.ht-material`"两句之后，
   *   臂 R4 / S4 / M4 / M5 各自一次注入让**三条**用例同时红（判据量的是整个 pane，
   *   注入落在这个 pane 里的哪一格都一样）。同一个判断写三遍，就是 AGENTS §3.2
   *   那条"失败判据被抄了三遍、三遍都漏"的同族形状 —— 而且它会把臂的红集读成"判据变多了"。
   *   合成一条之后：一条不变量 → 一个所有者 → 一次注入红一条。
   *
   * ⚠️ W6（审计 §4.6）之后这条**重新钉过一次**，动因不是放松：产品裁决把自定义
   *   RRULE 收进「高级」折叠（`TaskRepeat.tsx` 文件头第 4 条），编辑本体自带的
   *   这枚 `<details>` 是**要的东西**，"栏里一律不许有 `<details>`"从此是一条
   *   会挡住产品裁决的判据。重新钉成三条**更窄也更有牙**的：
   *     ① 玻璃浮层外壳（`.ht-material`）仍然整个禁入（原来那半，一字未动）；
   *     ② 折叠机关**默认必须收起**（进栏就展开 = 把噪声常驻）；
   *     ③ **主编辑器不许藏进折叠**（radio/checkbox/select/textarea/月历任何一样
   *        被收进 `<details>`，那一格的字段就"默认看不见"—— 这正是当年禁入的动因）。
   *   e2e 侧同族判据（`detail-pane-task.spec.ts` 的 T10）钉的是
   *   `details.ht-compose--popover` 那一档，不受这枚 classless 折叠影响。
   */
  it('🔴 浮层外壳仍禁入；重复浮层里的折叠只许是收起的「高级」：默认收起、主编辑器不许藏进折叠', async () => {
    const id = await addTask('外壳甲');
    selection.select('task', id);
    mount();
    const box = document.querySelector<HTMLElement>('[data-testid="task-pane"]');
    if (box === null) throw new Error('栏里没画面单 ⇒ 这一条判据在空转');
    // ① 行尾的浮层外壳不许进栏：一栏里漂一块 `position:absolute` 的板子，
    //    用户读到的是"这格里浮着一块不属于这格的板子"。
    expect(box.querySelector('.ht-material'), '拿到了行尾的浮层外壳').toBeNull();

    // 重复这一格默认只剩一枚触发器，编辑本体在那个浮层里；点开才进 DOM。
    act(() => {
      box.querySelector<HTMLButtonElement>('[data-testid="task-detail-repeat-trigger"]')?.click();
    });
    const disclosures = [...box.querySelectorAll('details')];
    expect(disclosures.length, '重复浮层里的「高级」折叠没画出来').toBeGreaterThan(0);
    for (const d of disclosures) {
      // ② 折叠默认收起。
      expect(d.open, '折叠机关默认就是展开的').toBe(false);
      // ③ 折叠里只许住进阶项（原始 RRULE 输入/应用/报错），主编辑器一样都不许进。
      expect(d.querySelector('summary')?.textContent, '折叠的 summary 不是「高级」').toBe(
        zhCN['web.tasks.detail.advanced'],
      );
      expect(
        d.querySelectorAll(
          'input[type="radio"], input[type="checkbox"], select, textarea, [data-testid="date-picker"]',
        ).length,
        '主编辑器被藏进了折叠（那一格的字段会"默认看不见"）',
      ).toBe(0);
    }
  });
});

describe('重复这一字段此刻归谁（§8.141）', () => {
  /** 单独挂一枚只读徽标（它用的是同一个词条表，得在 Provider 里）。 */
  function mountNode(node: React.ReactNode): HTMLElement {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const r = createRoot(host);
    act(() => {
      r.render(<I18nProvider locale="zh-CN">{node}</I18nProvider>);
    });
    return host;
  }

  async function setRepeatOf(id: string, rule: string | undefined): Promise<void> {
    await act(async () => {
      await useTaskStore.getState().setRepeat(id, rule);
    });
    await flush();
  }

  const pane = () => document.querySelector<HTMLElement>('[data-testid="task-pane"]');

  it('🔴 点开重复 ⇒ 栏里画的是重复的**编辑本体**，且整栏只有一份', async () => {
    const a = await addTask('重复甲');
    selection.select('task', a);
    mount();
    const box = pane();
    if (box === null) throw new Error('栏里没画面单 ⇒ 这一族判据在空转');
    // 三段式紧凑之后，重复的编辑本体住在触发器打开的浮层里 —— 点开才进 DOM。
    act(() => {
      box.querySelector<HTMLButtonElement>('[data-testid="task-detail-repeat-trigger"]')?.click();
    });
    expect(box.querySelectorAll('[data-testid="task-repeat-custom-input"]').length).toBe(1);
    expect(box.querySelectorAll('input[type="radio"]').length, '预设单选没画出来').toBeGreaterThan(2);
    // ⚠️ "栏里不许有行尾的浮层外壳"这一档**不住在这一格**：它量的是整个 pane，
    //   四格共用一条（见上面那个 describe 的理由 —— 同一条判断抄四遍会把臂的红集读成判据变多）。
  });

  it('🔴 换选中 ⇒ 上一条**没提交的 RRULE 草稿**不跟着人走', async () => {
    const a = await addTask('草稿甲');
    const b = await addTask('草稿乙');
    selection.select('task', a);
    mount();
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-repeat-trigger"]')?.click();
    });
    const input = document.querySelector<HTMLInputElement>('[data-testid="task-repeat-custom-input"]');
    if (input === null) throw new Error('自定义 RRULE 输入框没画出来 ⇒ 判据在空转');
    await act(async () => {
      input.value = 'FREQ=WEEKLY;BYDAY=MO';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // ⚠️ 不再 mount()：重挂一棵新树会**自己**造出一只空框，那条坏就再也观察不到（§8.138 第 4 节 A2 同族）。
    await act(async () => {
      selection.select('task', b);
    });
    // 换选中 ⇒ 重复浮层自动收起；先再点开一次，才读得到这一条自己的草稿框。
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-repeat-trigger"]')?.click();
    });
    const after = document.querySelector<HTMLInputElement>('[data-testid="task-repeat-custom-input"]');
    expect(after?.value, '上一条没提交的规则串跟着换到了这一条名下').toBe('');
  });

  it('徽标与栏里读的是**同一份判定**：非预设规则在两边都显示原串', async () => {
    const a = await addTask('自定义规则甲');
    await setRepeatOf(a, 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU');
    selection.select('task', a);
    mount();
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-repeat-trigger"]')?.click();
    });
    const box = pane();
    expect(box?.textContent ?? '', '栏里没显示这条规则').toContain('FREQ=WEEKLY;INTERVAL=2;BYDAY=TU');
    const host = mountNode(<RepeatChip task={useTaskStore.getState().entities.tasks[a]!} now={useTaskStore.getState().now} />);
    expect(host.textContent ?? '', '徽标把非预设规则显示成了"没有重复"').toContain('FREQ=WEEKLY;INTERVAL=2;BYDAY=TU');
  });

  it('RepeatChip 是只读的：里面没有 radio、没有输入框；没设重复时整枚不出现（record 档）', async () => {
    const a = await addTask('没重复那条');
    const task = useTaskStore.getState().entities.tasks[a];
    if (task === undefined) throw new Error('读不到刚建的那条 ⇒ 判据在空转');
    const empty = mountNode(<RepeatChip task={task} now={useTaskStore.getState().now} />);
    expect(empty.querySelector('[data-testid="task-chip-repeat"]'), '没设重复却占了位').toBeNull();

    await setRepeatOf(a, 'FREQ=DAILY');
    const task2 = useTaskStore.getState().entities.tasks[a];
    const host = mountNode(<RepeatChip task={task2!} now={useTaskStore.getState().now} />);
    const chip = host.querySelector('[data-testid="task-chip-repeat"]');
    expect(chip, '设了重复而徽标没出现 ⇒ 列表看不出这条是重复的').not.toBeNull();
    expect(chip?.querySelectorAll('input').length ?? 0, '徽标里长出可编辑控件（那是第二个编辑器）').toBe(0);
  });

  it('🔴 行尾只有只读徽标：重复的编辑器不许回到行上', () => {
    /*
     * 🔴 2026-11 行操作 UX 重设计之后，这条判据的**形状变了、内容没变**。
     *
     * 原来它钉的是"`taskPaneInColumn ? 徽标 : 编辑器` 这个三目"——两个落点用同一枚布尔，
     * 保证同一个字段任何时刻只有一个编辑器所有者。
     * 产品负责人把行尾那排编辑器整排撤掉了（「不需要有更多的三个点」），
     * 于是现在**没有第二支**：行上只有只读徽标，编辑器只在面单里。
     *
     * 新形状是**更强**的那一条（不是放松）：不管布尔怎么变，行上都长不出第二个编辑器。
     * 判据因此改成两句：徽标必须在行尾插槽里；编辑器组件不许出现在 `App.tsx`。
     */
    const src = stripComments(APP_SRC);
    expect(src, '行尾插槽里没有 `RepeatChip` ⇒ 扫一眼看不出哪条任务是重复的').toMatch(
      /<RepeatChip task=\{task\} now=\{store\.now\} \/>/,
    );
    expect(src, '`<TaskRepeat/>` 又回到行上了 ⇒ 重复两处可编辑').not.toMatch(/<TaskRepeat(?![A-Za-z])/);
  });
});

describe('子任务这一字段此刻归谁（§8.144）', () => {
  /** 建 A → B → C 那条链（与 `subtask-picker.spec.tsx` 同一形状：B 是 A 的子、C 是 B 的子）。 */
  async function makeChain(): Promise<{ a: string; b: string; c: string }> {
    await addTask('A');
    await addTask('B');
    await addTask('C');
    const ids = Object.values(useTaskStore.getState().entities.tasks)
      .sort((x, y) => x.createdAt - y.createdAt)
      .map((t) => t.id);
    const [a, b, c] = ids as [string, string, string];
    await act(async () => {
      await useTaskStore.getState().setParent(b, a);
      await useTaskStore.getState().setParent(c, b);
    });
    await flush();
    return { a, b, c };
  }

  const pane = () => document.querySelector<HTMLElement>('[data-testid="task-pane"]');

  it('🔴 点开子任务 ⇒ 栏里画的是子任务的**编辑本体**，且整栏只有一只 `<select>`', async () => {
    const { a } = await makeChain();
    selection.select('task', a);
    mount();
    const box = pane();
    if (box === null) throw new Error('栏里没画面单 ⇒ 这一族判据在空转');
    act(() => {
      box.querySelector<HTMLButtonElement>('[data-testid="task-detail-subtask-trigger"]')?.click();
    });
    expect(box.querySelectorAll('[data-testid^="subtask-select-"]').length).toBe(1);
    // ⚠️ "栏里不许有 `<details>`"住在 pane 级那一条（理由见那里），不在这一格重复。
  });

  it('🔴 候选的预过滤在栏里**同样成立**（选得到自己的后代 = 界面上能造出环）', async () => {
    const { a, b, c } = await makeChain();
    selection.select('task', a);
    mount();
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-subtask-trigger"]')?.click();
    });
    const select = pane()?.querySelector(`[data-testid="subtask-select-${a}"]`);
    if (select == null) throw new Error('栏里没有那只 select ⇒ 判据在空转');
    const values = Array.from(select.querySelectorAll('option')).map((o) => o.getAttribute('value') ?? '');
    expect(values, '自己出现在候选里').not.toContain(a);
    expect(values, '子任务出现在候选里').not.toContain(b);
    expect(values, '孙任务出现在候选里（选它就是造环）').not.toContain(c);
    expect(values).toContain('');
  });

  it('🔴 在栏里改父 ⇒ 真的写进 op-log（不是只改内存里那一条）', async () => {
    const { a, c } = await makeChain();
    selection.select('task', c);
    mount();
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-subtask-trigger"]')?.click();
    });
    const select = pane()?.querySelector<HTMLSelectElement>(`[data-testid="subtask-select-${c}"]`);
    if (select == null) throw new Error('栏里没有那只 select ⇒ 判据在空转');
    await act(async () => {
      select.value = a;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(useTaskStore.getState().entities.tasks[c]?.parentId, '栏里那次改父没落库').toBe(a);
  });

  it('SubtaskBadge 是只读的：有父才出现，里面没有 select / details / 输入控件', async () => {
    const { a, b } = await makeChain();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const r = createRoot(host);
    act(() => {
      r.render(
        <I18nProvider locale="zh-CN">
          <SubtaskBadge task={useTaskStore.getState().entities.tasks[b]!} />
        </I18nProvider>,
      );
    });
    const chip = host.querySelector(`[data-testid="task-subtask-badge-${b}"]`);
    expect(chip, 'B 明明挂在 A 下面，徽标却没出现 ⇒ 列表看不出这一条是子任务').not.toBeNull();
    expect(chip?.textContent ?? '', '徽标没说清挂在谁下面').toContain('A');
    expect(chip?.querySelector('select'), '徽标里长出 select ⇒ 子任务两处可编辑').toBeNull();
    expect(chip?.querySelector('details'), '徽标里长出展开机关 ⇒ 那是编辑器不是痕迹').toBeNull();

    // 顶级任务是默认态 ⇒ 不占位（拍板 #8 的 `record` 那一档）。
    const host2 = document.createElement('div');
    document.body.appendChild(host2);
    const r2 = createRoot(host2);
    act(() => {
      r2.render(
        <I18nProvider locale="zh-CN">
          <SubtaskBadge task={useTaskStore.getState().entities.tasks[a]!} />
        </I18nProvider>,
      );
    });
    expect(host2.innerHTML, '顶级任务却占了位 ⇒ 每行都挂一枚空壳').toBe('');
    act(() => {
      r.unmount();
      r2.unmount();
    });
    host.remove();
    host2.remove();
  });

  it('🔴 行尾只有只读徽标：子任务的编辑器不许回到行上', () => {
    /*
     * 🔴 2026-11 行操作 UX 重设计之后，这条判据的**形状变了、内容没变**。
     *
     * 原来它钉的是"`taskPaneInColumn ? 徽标 : 编辑器` 这个三目"——两个落点用同一枚布尔，
     * 保证同一个字段任何时刻只有一个编辑器所有者。
     * 产品负责人把行尾那排编辑器整排撤掉了（「不需要有更多的三个点」），
     * 于是现在**没有第二支**：行上只有只读徽标，编辑器只在面单里。
     *
     * 新形状是**更强**的那一条（不是放松）：不管布尔怎么变，行上都长不出第二个编辑器。
     * 判据因此改成两句：徽标必须在行尾插槽里；编辑器组件不许出现在 `App.tsx`。
     */
    const src = stripComments(APP_SRC);
    expect(src, '行尾插槽里没有 `SubtaskBadge` ⇒ 扫一眼看不出哪条挂在谁下面').toMatch(
      /<SubtaskBadge task=\{task\} \/>/,
    );
    expect(src, '`<SubtaskPicker/>` 又回到行上了 ⇒ 子任务两处可编辑').not.toMatch(/<SubtaskPicker(?![A-Za-z])/);
  });
});

describe('提醒这一字段此刻归谁（§8.145）', () => {
  /** 数**叶子节点**里文本等于那一句区块头的个数。 */
  function headerLeaves(box: HTMLElement, text_: string): number {
    return [...box.querySelectorAll('*')].filter(
      (el) => el.children.length === 0 && (el.textContent ?? '').trim() === text_,
    ).length;
  }

  // 🔴 泛型参数不是装饰：`headerLeaves` 收的是 `HTMLElement`，而裸 `querySelector`
  //    回来的是 `Element` —— 合流之后这两半第一次被并到同一个 describe 里。
  const pane = () => document.querySelector<HTMLElement>('[data-testid="task-pane"]');

  it('🔴 点开提醒 ⇒ 栏里画的是提醒的**编辑本体**（共享 `ReminderList`），整栏只有一份', async () => {
    const id = await addTask('提醒甲');
    selection.select('task', id);
    mount();
    const box = pane();
    if (box === null) throw new Error('栏里没画面单 ⇒ 这一族判据在空转');
    act(() => {
      box.querySelector<HTMLButtonElement>('[data-testid="task-detail-reminder-trigger"]')?.click();
    });
    expect(box.querySelectorAll(`[data-testid="reminder-list-${id}"]`).length, '栏里的提醒列表不是一份').toBe(1);
    // 无截止时间 ⇒ 可选一小时后或自定义时间。
    expect(box.querySelector('[data-testid="reminder-add-absolute"]'), '栏里没有绝对时刻入口').not.toBeNull();
    expect(box.querySelector('[data-testid="reminder-custom"]')).not.toBeNull();
    expect(box.textContent ?? '').not.toContain(zhCN['reminder.hint.noDueDate']);
    // ⚠️ "栏里不许有行尾的两层外壳"住在 pane 级那一条，不在这一格重复（理由写在那里）。
  });

  it('🔴 「提醒」这个区块头在栏里**只出现一次**（共享列表自带，宿主不许再叠一枚）', async () => {
    const id = await addTask('提醒乙');
    selection.select('task', id);
    mount();
    const box = pane();
    if (box === null) throw new Error('栏里没画面单 ⇒ 这一族判据在空转');
    act(() => {
      box.querySelector<HTMLButtonElement>('[data-testid="task-detail-reminder-trigger"]')?.click();
    });
    // 两处同一个词说两遍，读到的是"有两个区块"（§8.141 里重复那一格同一条纪律）。
    expect(headerLeaves(box, zhCN['reminder.title']), '「提醒」区块头不止一处').toBe(1);
  });

  it('🔴 在栏里点「1 小时后提醒」⇒ 真的落 `REMINDER` op（不是只改内存里那一条）', async () => {
    const id = await addTask('提醒丙');
    selection.select('task', id);
    mount();
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-reminder-trigger"]')?.click();
    });
    const button = pane()?.querySelector<HTMLButtonElement>('[data-testid="reminder-add-absolute"]');
    if (button == null) throw new Error('栏里没有那颗按钮 ⇒ 判据在空转');
    const before = Date.now() + 60 * 60 * 1000;
    await act(async () => {
      button.click();
    });
    await flush();
    const after = Date.now() + 60 * 60 * 1000;

    const created = useReminderStore.getState().byTask[id] ?? [];
    expect(created.length, '栏里那次点击没建出提醒').toBe(1);
    // 物化状态里也有 ⇒ 证明走到了 op-log，而不是只改了 store 的本地表。
    expect(useTaskStore.getState().entities.reminders[created[0]!.id]?.triggerAt, '提醒没落库').toBe(
      created[0]!.triggerAt,
    );
    // 🔴 键名里的 `1h` 与文案是同一份契约：按钮说 1 小时，建的必须是 now + 1 小时。
    expect(created[0]!.triggerAt).toBeGreaterThanOrEqual(before);
    expect(created[0]!.triggerAt).toBeLessThanOrEqual(after);
  });

  it('ReminderBadge 是只读的：有条数才出现，里面没有列表、按钮、展开机关', async () => {
    const id = await addTask('提醒丁');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const r = createRoot(host);
    const mountBadge = (): void => {
      act(() => {
        r.render(
          <I18nProvider locale="zh-CN">
            <ReminderBadge task={useTaskStore.getState().entities.tasks[id]!} />
          </I18nProvider>,
        );
      });
    };

    // 零条 ⇒ **不占位**。原来那颗 chip 在零条时显示「提醒」= 入口，而入口现在住在栏里的区块头；
    // 把它留在行上就成了一份"两处都能开始编辑"（拍板 #8 的 `record` 档）。
    mountBadge();
    expect(host.innerHTML, '零条提醒却占了位，还写着入口那两个字').toBe('');

    await act(async () => {
      await useReminderStore.getState().addAbsolute(id, Date.now() + 3600_000);
    });
    await flush();
    mountBadge();
    const chip = host.querySelector(`[data-testid="task-reminder-badge-${id}"]`);
    expect(chip, '挂了一条提醒而徽标没出现 ⇒ 列表看不出这一条有提醒').not.toBeNull();
    expect(chip?.textContent ?? '', '徽标没显示条数').toContain('1');
    expect(chip?.querySelector(`[data-testid="reminder-list-${id}"]`), '徽标里长出提醒列表 ⇒ 第二个编辑器').toBeNull();
    expect(chip?.querySelector('button'), '徽标里长出按钮 ⇒ 第二个编辑器').toBeNull();
    expect(chip?.querySelector('details'), '徽标里长出展开机关 ⇒ 那是编辑器不是痕迹').toBeNull();

    act(() => {
      r.unmount();
    });
    host.remove();
  });

  it('🔴 行尾只有只读徽标：提醒的编辑器不许回到行上', () => {
    /*
     * 🔴 2026-11 行操作 UX 重设计之后，这条判据的**形状变了、内容没变**。
     *
     * 原来它钉的是"`taskPaneInColumn ? 徽标 : 编辑器` 这个三目"——两个落点用同一枚布尔，
     * 保证同一个字段任何时刻只有一个编辑器所有者。
     * 产品负责人把行尾那排编辑器整排撤掉了（「不需要有更多的三个点」），
     * 于是现在**没有第二支**：行上只有只读徽标，编辑器只在面单里。
     *
     * 新形状是**更强**的那一条（不是放松）：不管布尔怎么变，行上都长不出第二个编辑器。
     * 判据因此改成两句：徽标必须在行尾插槽里；编辑器组件不许出现在 `App.tsx`。
     */
    const src = stripComments(APP_SRC);
    expect(src, '行尾插槽里没有 `ReminderBadge` ⇒ 扫一眼看不出哪条挂了几条提醒').toMatch(
      /<ReminderBadge task=\{task\} \/>/,
    );
    expect(src, '`<ReminderPanel/>` 又回到行上了 ⇒ 提醒两处可编辑').not.toMatch(/<ReminderPanel(?![A-Za-z])/);
  });
});

describe('截止这一字段此刻归谁（§8.146）', () => {
  const pane = () => document.querySelector<HTMLElement>('[data-testid="task-pane"]');
  /** 月历里那一格的可访问名 = `{month}月{day}日`（词条 `web.due.dayLabel`）。 */
  const dayCell = (label: string): string => `[role="button"][aria-label="${label}"]`;
  /* 🔴 月份从 store 那个冻结的"现在"推，不写死 10 月：写死的月份在跨月那天会变成
     一条"看起来在测、实际在空转"的判据（`due-date-edit.spec.tsx` 用的是它自己冻的时刻，
     这一格吃的是宿主 store 的时刻，两者不是一回事）。 */
  const thisMonthDate = () => toLocalDate(useTaskStore.getState().now);
  const monthNum = (d: string): number => Number(d.slice(5, 7));
  const dayLabel = (d: string): string => `${String(monthNum(d))}月18日`;

  it('🔴 点开截止 ⇒ 栏里画的是截止的编辑本体（共享月历），整页只有一份', async () => {
    const id = await addTask('截止甲');
    selection.select('task', id);
    mount();
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-due-trigger"]')?.click();
    });
    const pickers = document.querySelectorAll('[data-testid="date-picker"]');
    expect(pickers.length, `整页应有且只有一份月历，实到 ${String(pickers.length)}`).toBe(1);
    expect(pane()?.contains(pickers[0]!), '那一份月历不在栏里 ⇒ 编辑本体没搬进来').toBe(true);
    // "是编辑器不是痕迹"的证据：快捷项与清除都在场（只读徽标长不出按钮）。
    expect(pane()?.textContent ?? '', '栏里那一格没有快捷项 ⇒ 画的不是编辑器').toContain('今天');
    // 顶栏那颗截止触发器是这一格的入口（普通任务不再常驻一块「截止」区块头）。
    expect(
      pane()?.querySelector('[data-testid="task-detail-due-trigger"]'),
      '顶栏没有截止触发器 ⇒ 截止这一格没有入口',
    ).not.toBeNull();
  });

  it('🔴 在栏里点日子 ⇒ 真的写进物化状态（不是只改内存里那一条）', async () => {
    const id = await addTask('截止乙');
    selection.select('task', id);
    mount();
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-due-trigger"]')?.click();
    });
    const today = thisMonthDate();
    const cell = pane()?.querySelector<HTMLDivElement>(dayCell(dayLabel(today)));
    if (cell == null) throw new Error(`栏里那个月历里没有 ${dayLabel(today)} 这格 ⇒ 判据在空转`);
    await act(async () => {
      cell.click();
    });
    await flush();
    expect(
      useTaskStore.getState().entities.tasks[id]?.dueDate,
      '栏里那次点击没落到 dueDate 上',
    ).toBe(dueDateToEpoch(`${today.slice(0, 7)}-18`));
  });

  it('🔴 换选中 ⇒ 上一条**浏览到的那个月**不跟着人走（这一格的 key 那一档）', async () => {
    const a = await addTask('截止丙');
    const b = await addTask('截止丁');
    selection.select('task', a);
    mount();
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-due-trigger"]')?.click();
    });
    const here = dayCell(dayLabel(thisMonthDate()));
    expect(pane()?.querySelector(here), '初始月里应有 18 日').not.toBeNull();

    const nextButton = pane()?.querySelector<HTMLDivElement>(
      '[role="button"][aria-label="下个月"]',
    );
    if (nextButton == null) throw new Error('栏里没有「下个月」那枚按钮 ⇒ 判据在空转');
    await act(async () => {
      nextButton.click();
    });
    const nextMonth = (monthNum(thisMonthDate()) % 12) + 1;
    expect(pane()?.querySelector(here), '翻月没生效：本月 18 日还在').toBeNull();
    expect(
      pane()?.querySelector(dayCell(`${String(nextMonth)}月18日`)),
      '翻月没生效：下月 18 日没出现',
    ).not.toBeNull();

    // 🔴 同一枚 root 里换选中（`mount()` 会新建 root，那会把"没换 key"这份坏抹掉 ——
    // 与 §8.138 的 A2 同一族，那条事故就记在上面那个 describe 里）。
    act(() => {
      selection.select('task', b);
    });
    // 换选中 ⇒ 截止浮层自动收起；先再点开一次，才读得到这一条自己的月历。
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-due-trigger"]')?.click();
    });
    expect(container?.querySelector('h2')?.textContent, '标题换了').toBe('截止丁');
    expect(
      pane()?.querySelector(here),
      '换选中后栏里还停在上一条浏览到的那个月 ⇒ `DueField` 少了 key（它有本地 state）',
    ).not.toBeNull();
  });

  it('🔴 行上既没有截止编辑器、**也不补**截止徽标（这一格与前四格不同形）', () => {
    /*
     * 🔴 2026-11 行操作 UX 重设计之后，这条判据的**形状变了、内容没变**。
     *
     * 原来它钉的是"`taskPaneInColumn ? 徽标 : 编辑器` 这个三目"——两个落点用同一枚布尔，
     * 保证同一个字段任何时刻只有一个编辑器所有者。
     * 产品负责人把行尾那排编辑器整排撤掉了（「不需要有更多的三个点」），
     * 于是现在**没有第二支**：行上只有只读徽标，编辑器只在面单里。
     *
     * 新形状是**更强**的那一条（不是放松）：不管布尔怎么变，行上都长不出第二个编辑器。
     * 判据因此改成两句：徽标必须在行尾插槽里；编辑器组件不许出现在 `App.tsx`。
     */
    const src = stripComments(APP_SRC);
    expect(src, '`<DueEditor/>` 又回到行上了 ⇒ 截止两处可编辑').not.toMatch(/<DueEditor(?![A-Za-z])/);
    /* 这一格连徽标都不补 —— 截止的显示在共享元信息条 `task-meta` 上（`TaskBadges.due`）。
       断言把它钉住，否则"顺手补一枚 DueBadge"会把同一件事实变成行上的第二份显示。 */
    expect(/<DueBadge/.test(src), '行尾长出了截止徽标 ⇒ 行上把截止的显示说了两遍').toBe(false);
  });
});

/**
 * 清单 + 标签这一字段此刻归谁（工单 §8.147 —— 同一套纪律的**第六次**落地）
 * ======================================================================
 *
 * 与前五格同一条不变量（一个字段任何时刻只有一个编辑器所有者），但这一格有两处**只属于它**的形状，
 * 判据必须照着它们写，否则量不到：
 *
 * ① **它是唯一"编辑本体自带两个区块头"的一格**（「清单」在 `<label>` 的 span 里、
 *    「标签」在 `<fieldset>` 的 `<legend>` 里）。所以宿主**不许**再叠 `h3`，
 *    而判"多写"只有一条路：**数节点**（§8.145 的 M2 那条规律在这里第二次生效）。
 * ② **它是唯一"两个控件全部受控、整块零 `useState`"的一格** ⇒ 换选中**不需要** `key`
 *    （§8.145 立的那条纪律在这一格落在"不挂"那一侧）。但"不挂 key 也对"这件事本身要有读数，
 *    所以下面那条判据量的是**换选中后值跟着换人** —— 一旦有人把它改成非受控草稿，那条就红。
 */
describe('清单 + 标签这一字段此刻归谁（§8.147）', () => {
  const pane = () => document.querySelector<HTMLElement>('[data-testid="task-pane"]');
  const selectIn = (root: Element | null | undefined): HTMLSelectElement | null =>
    root?.querySelector<HTMLSelectElement>('[data-testid="organize-project-select"]') ?? null;
  /** 数某一档区块头：只数**叶子文本节点所在的那个元素**，不数 aria-label。 */
  const countText = (root: Element | null | undefined, selector: string, want: string): number =>
    [...(root?.querySelectorAll(selector) ?? [])].filter((n) => n.textContent === want).length;

  /** 建一条清单并返回它的 id（走的是真 op-log，不是塞内存）。 */
  async function addProject(name: string): Promise<string> {
    await act(async () => {
      await useProjectStore.getState().addProject(name);
    });
    await flush();
    const id = useProjectStore.getState().projects.find((p) => p.name === name)?.id;
    if (id === undefined) throw new Error(`没建出清单「${name}」⇒ 后面的判据在空转`);
    return id;
  }

  async function addTag(name: string): Promise<string> {
    await act(async () => {
      await useProjectStore.getState().addTag(name);
    });
    await flush();
    const id = useProjectStore.getState().tags.find((tag) => tag.name === name)?.id;
    if (id === undefined) throw new Error(`没建出标签「${name}」⇒ 后面的判据在空转`);
    return id;
  }

  it('🔴 栏里画的是整理的编辑本体（下拉 + 复选框），整页只有一份', async () => {
    const projectId = await addProject('整理清单甲');
    const tagId = await addTag('整理标签甲');
    const id = await addTask('整理甲');
    await act(async () => {
      await useTaskStore.getState().setTags(id, [tagId]);
    });
    await flush();
    selection.select('task', id);
    mount();

    const selects = document.querySelectorAll('[data-testid="organize-project-select"]');
    expect(selects.length, `整页应有且只有一份清单下拉，实到 ${String(selects.length)}`).toBe(1);
    expect(pane()?.contains(selects[0]!), '那一份清单下拉不在栏里 ⇒ 编辑本体没搬进来').toBe(true);
    // "是编辑器不是痕迹"的证据：候选在场（只读徽标长不出 `<option>`）。
    const options = selects[0]?.querySelectorAll('option') ?? [];
    expect(
      [...options].some((o) => o.textContent === '整理清单甲'),
      '清单下拉里没有那条清单 ⇒ 画的不是编辑器',
    ).toBe(true);
    // 🔴 勾着的那个标签的复选框在栏里（不是行上），且整页只有一只。
    // 三段式紧凑之后标签编辑本体住在触发器打开的浮层里 —— 点开才进 DOM。
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-tag-trigger"]')?.click();
    });
    const boxes = document.querySelectorAll<HTMLInputElement>('input[type="checkbox"][aria-label]');
    const inPane = [...boxes].filter((b) => pane()?.contains(b));
    expect(boxes.length, `整页应有且只有一只标签复选框，实到 ${String(boxes.length)}`).toBe(1);
    expect(inPane.length, '那只复选框不在栏里').toBe(1);
    expect(inPane[0]?.checked, '已挂的标签在栏里没显示成勾上').toBe(true);
    void projectId;
  });

  it('🔴 展开标签浮层 ⇒ `<legend>`「标签」恰好一处，且宿主没有再叠 h3', async () => {
    await addTag('整理标签乙');
    const id = await addTask('整理乙');
    selection.select('task', id);
    mount();
    // 清单下拉常驻底栏直接可读；标签的区块头在浮层里，点开才进 DOM。
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-tag-trigger"]')?.click();
    });
    expect(countText(pane(), 'legend', '标签'), '「标签」区块头在栏里不是恰好一处').toBe(1);
    expect(
      countText(pane(), 'h3', '清单') + countText(pane(), 'h3', '标签'),
      '宿主又叠了一枚 h3 ⇒ 同一格把同一个词说两遍，读到的是"有两个区块"',
    ).toBe(0);
  });

  it('🔴 在栏里选清单 ⇒ 真的写进物化状态（不是只改内存里那一条）', async () => {
    const projectId = await addProject('整理清单丙');
    const id = await addTask('整理丙');
    selection.select('task', id);
    mount();
    const select = selectIn(pane());
    if (select == null) throw new Error('栏里没有清单下拉 ⇒ 判据在空转');
    const option = [...select.querySelectorAll('option')].find((o) => o.textContent === '整理清单丙');
    if (option == null) throw new Error('下拉里没有那条清单 ⇒ 判据在空转');
    await act(async () => {
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(useTaskStore.getState().entities.tasks[id]?.projectId, '栏里那次选择没落到 projectId 上').toBe(
      projectId,
    );
  });

  it('🔴 在栏里勾标签 ⇒ 整组写进 tagIds（一条交互 = 一条 op）', async () => {
    const tagId = await addTag('整理标签丁');
    const id = await addTask('整理丁');
    selection.select('task', id);
    mount();
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-tag-trigger"]')?.click();
    });
    const box = [...(pane()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])].find(
      (b) => b.getAttribute('aria-label')?.includes('整理标签丁'),
    );
    if (box == null) throw new Error('栏里没有那只复选框 ⇒ 判据在空转');
    expect(box.checked, '刚建的任务不该已经挂着标签').toBe(false);
    await act(async () => {
      box.click();
    });
    await flush();
    expect(useTaskStore.getState().entities.tasks[id]?.tagIds, '栏里那次勾选没落到 tagIds 上').toEqual([
      tagId,
    ]);
  });

  it('🔴 换选中 ⇒ 栏里的下拉与勾选跟着换人（这一格不挂 key 的成立条件）', async () => {
    const projectId = await addProject('整理清单戊');
    const tagId = await addTag('整理标签戊');
    const a = await addTask('整理戊甲');
    const b = await addTask('整理戊乙');
    await act(async () => {
      await useTaskStore.getState().moveToProject(a, projectId);
      await useTaskStore.getState().setTags(a, [tagId]);
    });
    await flush();
    selection.select('task', a);
    mount();
    expect(selectIn(pane())?.value, '起始态：甲应显示挂着那条清单').toBe(projectId);

    // 🔴 同一枚 root 里换选中（另起 root 会把"值没跟着换"这份坏抹掉 —— §8.138 的 A2 同一族）。
    act(() => {
      selection.select('task', b);
    });
    await flush();
    expect(selectIn(pane())?.value, '换选中后栏里还停在上一条的清单上 ⇒ 那份 state 不是受控的').toBe('');
    // 换选中 ⇒ 标签浮层自动收起；先再点开一次，才读得到这一条自己的勾选态。
    act(() => {
      pane()?.querySelector<HTMLButtonElement>('[data-testid="task-detail-tag-trigger"]')?.click();
    });
    const stillChecked = [...(pane()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])].filter(
      (box) => box.checked,
    );
    expect(stillChecked.length, '换选中后上一条的勾选跟着带过来了').toBe(0);
    expect(
      pane()?.querySelector('h2')?.textContent,
      '栏里的标题没跟着换人（这一格换选中的对象错了）',
    ).toBe('整理戊乙');
  });

  it('TagChips 是只读的：挂了标签才出现，里面没有下拉、复选框、展开机关', async () => {
    const tagId = await addTag('整理标签己');
    const id = await addTask('整理己');

    const mountChips = (): HTMLElement => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const badgeRoot = createRoot(host);
      act(() => {
        badgeRoot.render(
          <I18nProvider locale="zh-CN">
            <TagChips task={useTaskStore.getState().entities.tasks[id]!} />
          </I18nProvider>,
        );
      });
      return host;
    };

    expect(mountChips().querySelectorAll('[data-testid="task-chip-tag"]').length, '没挂标签却占了位').toBe(0);

    await act(async () => {
      await useTaskStore.getState().setTags(id, [tagId]);
    });
    await flush();
    const after = mountChips();
    expect(after.querySelectorAll('[data-testid="task-chip-tag"]').length, '挂了标签却没画 chip').toBe(1);
    expect(after.textContent ?? '', 'chip 上没写标签名').toContain('整理标签己');
    // 🔴 它是显示不是第二个编辑器：整块里不许长出下拉 / 复选框 / `<details>`。
    expect(after.querySelector('select'), 'chip 里长出了下拉').toBeNull();
    expect(after.querySelector('input'), 'chip 里长出了复选框').toBeNull();
    expect(after.querySelector('details'), 'chip 里长出了展开机关').toBeNull();
  });

  it('行尾只留 `TagChips`，整理那块编辑器不许回到行上（源码形状）', () => {
    /*
     * 🔴 2026-11 行操作 UX 重设计之后，这条判据的**形状变了、内容没变**。
     *
     * 原来它钉的是"`taskPaneInColumn ? 徽标 : 编辑器` 这个三目"——两个落点用同一枚布尔，
     * 保证同一个字段任何时刻只有一个编辑器所有者。
     * 产品负责人把行尾那排编辑器整排撤掉了（「不需要有更多的三个点」），
     * 于是现在**没有第二支**：行上只有只读徽标，编辑器只在面单里。
     *
     * 新形状是**更强**的那一条（不是放松）：不管布尔怎么变，行上都长不出第二个编辑器。
     * 判据因此改成两句：徽标必须在行尾插槽里；编辑器组件不许出现在 `App.tsx`。
     */
    const src = stripComments(readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8'));
    expect(src, '行尾插槽里没有 `TagChips` ⇒ 列表看不出哪条挂了标签').toMatch(/<TagChips task=\{task\} \/>/);
    expect(src, '`<TaskOrganizer/>` 又回到行上了 ⇒ 整理长出第二个编辑器').not.toMatch(
      /<TaskOrganizer(?![A-Za-z])/,
    );
  });
});

describe('完成态在栏里那句话（§8.150）', () => {
  const paneBox = () => document.querySelector<HTMLElement>('[data-testid="task-pane"]');

  it('🔴 勾选完成 ⇒ 栏里写明「已完成」（不是只让那一行从列表里消失）', async () => {
    const id = await addTask('完成态甲');
    selection.select('task', id);
    mount();
    await act(async () => {
      await useTaskStore.getState().toggleComplete(id);
    });
    const box = paneBox();
    if (box === null) throw new Error('栏里没画面单 ⇒ 这条判据在空转');
    expect(box.textContent, '完成之后那一格不写状态，读起来像一条还没做的任务').toContain(
      zhCN['task.pane.completed'],
    );
  });

  it('没完成的那条不许出现那句话（这一格不许自己说完成）', async () => {
    const id = await addTask('未态乙');
    selection.select('task', id);
    mount();
    const box = paneBox();
    if (box === null) throw new Error('栏里没画面单 ⇒ 这条判据在空转');
    expect(box.textContent).not.toContain(zhCN['task.pane.completed']);
  });

  it('🔴 那句话**不是第二颗编辑器**：它不是按钮、也不套在按钮里', async () => {
    const id = await addTask('编辑器归属丙');
    selection.select('task', id);
    mount();
    await act(async () => {
      await useTaskStore.getState().toggleComplete(id);
    });
    const status = document.querySelector<HTMLElement>('[data-testid="task-pane-status"]');
    if (status === null) throw new Error('那句话没画出来 ⇒ 这一条在空转');
    expect(status.tagName, '状态句长成了按钮 ⇒ 完成态有了第二个编辑器').not.toBe('BUTTON');
    expect(status.closest('button'), '状态句被包进按钮 ⇒ 同一件事两颗编辑器').toBeNull();
  });

  it('🔴 那句话与标题**不同档**（同档会被读成"一个叫已完成的区块"，看图照出来的）', async () => {
    const id = await addTask('档位丁');
    selection.select('task', id);
    mount();
    await act(async () => {
      await useTaskStore.getState().toggleComplete(id);
    });
    const status = document.querySelector<HTMLElement>('[data-testid="task-pane-status"]');
    // 普通任务不再常驻 h3 区块头；面单的统领元素是那只标题 h2，比它才对得上"层级"。
    const title = document.querySelector<HTMLElement>('[data-testid="task-detail-title"]');
    if (status === null || title === null) {
      throw new Error('状态句或标题没画出来 ⇒ 这一条在空转');
    }
    expect(status.style.fontSize, '状态句没设字号 ⇒ 它没有自己的档位').not.toBe('');
    expect(status.style.fontSize, '状态句与标题同字号 ⇒ 层级塌了').not.toBe(title.style.fontSize);
  });
});

/**
 * 面单的键盘出口：没有别的面板打开时，Esc 收起面单（2026-11-27）。
 *
 * 反例同样钉住：焦点在可编辑控件里时 Esc **不**收起 —— 否则在改标题/备注的
 * 中途放弃编辑，会把整条任务从选中里弄丢，用户以为任务没了。
 */
describe('面单的键盘出口（Esc 收起）', () => {
  it('🔴 选中任务后按 Esc（焦点不在输入控件里）⇒ 取消选中、面单消失', async () => {
    const id = await addTask('面单键盘出口');
    selection.select('task', id);
    mount();
    expect(container!.querySelector('[data-testid="task-pane"]'), '前置：面单没画出来').not.toBeNull();

    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(selection.get('task'), 'Esc 没有取消选中').toBeNull();
    expect(container!.querySelector('[data-testid="task-pane"]'), '取消选中后面单还留着').toBeNull();
  });

  it('焦点在可编辑控件里时 Esc 不收起面单（避免放弃编辑时把任务弄丢）', async () => {
    const id = await addTask('输入框里 Esc');
    selection.select('task', id);
    mount();

    const temp = document.createElement('input');
    document.body.appendChild(temp);
    temp.focus();
    try {
      act(() => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(selection.get('task'), '在输入框里按 Esc 竟把整条任务取消选中了').toBe(id);
      expect(container!.querySelector('[data-testid="task-pane"]')).not.toBeNull();
    } finally {
      temp.remove();
    }
  });
});

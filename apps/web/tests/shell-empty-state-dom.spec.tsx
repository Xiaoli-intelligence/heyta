/**
 * 空态外壳、读屏语义、标题和插画两个 testID 是宿主契约。
 * 内层从单张 PNG 换成了分层矢量图。校验各层坐标、尺寸与路径后只归一画布内容，
 * 保留外壳的逐字节比对，避免把运行中的插值或主题颜色固定在快照里。
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { EmptyState } from '../src/features/shell/EmptyState.js';

let container: HTMLDivElement | undefined;
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  if (root !== undefined) await act(async () => root?.unmount());
  container?.remove();
  container = undefined;
  root = undefined;
});

const renderHtml = async (node: React.ReactElement): Promise<string> => {
  const host = document.createElement('div');
  document.body.append(host);
  container = host;
  root = createRoot(host);
  await act(async () => {
    root?.render(node);
  });
  const artwork = host.querySelector<HTMLElement>('[data-testid^="state-artwork-"]')!;
  const layers = artwork.querySelectorAll('svg');
  expect(layers.length).toBeGreaterThanOrEqual(2);
  for (const svg of layers) {
    expect(svg.getAttribute('viewBox')).toBe('0 0 160 116');
    expect(Number(svg.getAttribute('width'))).toBeGreaterThanOrEqual(96);
    expect(svg.querySelector('path, circle, rect')).not.toBeNull();
  }
  const snapshot = host.firstElementChild!.cloneNode(true) as HTMLElement;
  snapshot.querySelector('[data-testid^="state-artwork-"]')!.textContent = 'SVG';
  return snapshot.outerHTML.replace(/width: \d+px; height: \d+px;/g, 'width: SIZE; height: SIZE;');
};

const goldenHtml = (title: string, variant: string): string =>
  '<div class="ht-empty" data-testid="empty-state">' +
  `<div aria-hidden="true" class="css-view-g5y9jx" data-testid="state-illustration-${variant}">` +
  `<div aria-hidden="true" class="css-view-g5y9jx" style="width: SIZE; height: SIZE;" data-testid="state-artwork-${variant}">SVG</div>` +
  '</div>' +
  `<p class="ht-empty__title ht-type-row-title">${title}</p>` +
  '</div>';

/**
 * 五个有自己文案的分支 + 三个**落到 `all` 兜底**的分支。
 *
 * 后三个（`tomorrow` / `project` / `tag`）是 >「不能留一片空白」那条规则的落点：
 * 它们不在 `messages` 表里，必须拿到 `all` 的文案 —— 这正是 `?? messages['all']!`
 * 那一行的判据。**兜底分支尤其要钉**：如果有人把 `??` 去掉，只有它们会变空。
 */
const BRANCHES: readonly {
  readonly label: string;
  readonly filter: Record<string, unknown>;
  readonly title: string;
  /** 该筛选应映射到的空态插画 variant（2026-11-29 起按筛选区分，不再统一 tasks）。 */
  readonly variant: string;
}[] = [
  {
    label: 'all（兜底本身）',
    filter: { kind: 'all' },
    title: '收集箱是空的',
    variant: 'tasks',
  },
  {
    label: 'today',
    filter: { kind: 'today' },
    title: '今天没有到期任务',
    variant: 'today',
  },
  {
    label: 'next7Days',
    filter: { kind: 'next7Days' },
    title: '未来 7 天没有安排',
    variant: 'week',
  },
  {
    label: 'completed',
    filter: { kind: 'completed' },
    title: '还没有完成的任务',
    variant: 'completed',
  },
  {
    label: 'quadrant',
    filter: { kind: 'quadrant', quadrant: 'q1' },
    title: '这个象限是空的',
    variant: 'quadrant',
  },
  {
    label: 'tomorrow（无自有文案 ⇒ 兜底到 all，图借今天）',
    filter: { kind: 'tomorrow' },
    title: '收集箱是空的',
    variant: 'today',
  },
  {
    label: 'project（无自有文案 ⇒ 兜底到 all，图用清单）',
    filter: { kind: 'project', projectId: 'p1' },
    title: '收集箱是空的',
    variant: 'projects',
  },
  {
    label: 'tag（无自有文案 ⇒ 兜底到 all，图用标签）',
    filter: { kind: 'tag', tagId: 't1' },
    title: '收集箱是空的',
    variant: 'tags',
  },
];

describe('shell/EmptyState 的黄金 DOM（markup 逐字节不变）', () => {
  for (const branch of BRANCHES) {
    it(`${branch.label}：插画有独立图层，外壳与标题匹配`, async () => {
      const html = await renderHtml(<EmptyState filter={branch.filter as never} />);
      expect(html).toBe(goldenHtml(branch.title, branch.variant));
    });
  }

  it('不同筛选映射到不同插画 variant（不再是同一张 tasks）', async () => {
    const cases: readonly [Record<string, unknown>, string][] = [
      [{ kind: 'all' }, 'tasks'],
      [{ kind: 'today' }, 'today'],
      [{ kind: 'next7Days' }, 'week'],
      [{ kind: 'completed' }, 'completed'],
      [{ kind: 'quadrant', quadrant: 'q1' }, 'quadrant'],
      [{ kind: 'project', projectId: 'p1' }, 'projects'],
      [{ kind: 'tag', tagId: 't1' }, 'tags'],
    ];
    const paths = new Set<string>();
    for (const [filter, variant] of cases) {
      const html = await renderHtml(<EmptyState filter={filter as never} />);
      expect(html, `${String(filter['kind'])} 应映射到 ${variant}`).toContain(`data-testid="state-illustration-${variant}"`);
      expect(html).toContain(`data-testid="state-artwork-${variant}"`);
      paths.add(Array.from(container!.querySelectorAll('path'), path => path.getAttribute('d')).join('|'));
    }
    expect(paths.size).toBe(cases.length);
  });

  it('插画仍是 tasks 那一版（data: URI 被剥掉之后，靠 testID 钉住 variant）', async () => {
    const html = await renderHtml(<EmptyState filter={{ kind: 'all' } as never} />);
    expect(html).toContain('data-testid="state-illustration-tasks"');
    expect(html).toContain('data-testid="state-artwork-tasks"');
  });

  it('`.ht-empty` 一族仍然是这一屏的骨架（根节点与两枚 <p>）', async () => {
    const html = await renderHtml(<EmptyState filter={{ kind: 'all' } as never} />);
    expect(html.startsWith('<div class="ht-empty" data-testid="empty-state">')).toBe(true);
    expect(html).toContain('<p class="ht-empty__title ht-type-row-title">');
    expect(html).not.toContain('ht-empty__hint');
  });
});

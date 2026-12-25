type Size = { width: number; height: number };
type Box = Size & { left: number; top: number };
type Side = 'top' | 'bottom' | 'left' | 'right';
const sides: Side[] = ['top', 'bottom', 'left', 'right'];

/** 同一视口中的 CSS 像素。保留卡片宽度，空间紧张时由宿主纵向滚动。 */
export function guidePlacement(
  view: Size, target: Box | null, card: Size, edge: number, gap: number, prefer: Side,
) {
  const nums = [view.width, view.height, card.width, card.height, edge, gap];
  if (target) nums.push(target.left, target.top, target.width, target.height);
  if (!nums.every(Number.isFinite)) throw new RangeError('guidePlacement requires finite numbers');
  if (!sides.includes(prefer)) throw new TypeError('invalid prefer');
  if (view.width <= 0 || view.height <= 0 || card.width <= 0 || card.height <= 0) {
    return { left: 0, top: 0, width: 0, maxHeight: 0, showTarget: false };
  }

  const ex = edge * 2 < view.width ? Math.max(0, edge) : 0;
  const ey = edge * 2 < view.height ? Math.max(0, edge) : 0;
  const g = Math.max(0, gap);
  const width = Math.min(card.width, view.width - ex * 2);
  const maxHeight = view.height - ey * 2;
  const height = Math.min(card.height, maxHeight);
  const fallback = {
    left: (view.width - width) / 2, top: (view.height - height) / 2,
    width, maxHeight, showTarget: false,
  };
  if (!target || target.width <= 0 || target.height <= 0 || target.left < 0 || target.top < 0 ||
      target.left + target.width > view.width || target.top + target.height > view.height) return fallback;

  const left = Math.max(ex, Math.min(target.left + (target.width - width) / 2, view.width - ex - width));
  const top = Math.max(ey, Math.min(target.top + (target.height - height) / 2, view.height - ey - height));
  const above = Math.min(target.top - g, view.height - ey);
  const below = Math.max(target.top + target.height + g, ey);
  const positions = {
    top: { left, top: Math.max(ey, above - card.height), maxHeight: above - ey },
    bottom: { left, top: below, maxHeight: view.height - ey - below },
    left: { left: Math.min(target.left - g, view.width - ex) - width, top, maxHeight },
    right: { left: Math.max(target.left + target.width + g, ex), top, maxHeight },
  };
  const order = [prefer, ...sides.filter((side) => side !== prefer)];
  const candidates = order.map((side) => positions[side])
    .filter((pos) => pos.left >= ex && pos.left + width <= view.width - ex);
  // 完整展示优先。需要滚动时至少给出一块可操作区域，不能把宽度压成一条缝。
  const chosen = candidates.find((pos) => pos.maxHeight >= card.height) ??
    candidates.filter((pos) => pos.maxHeight >= 144).sort((a, b) => b.maxHeight - a.maxHeight)[0];
  return chosen ? { ...chosen, width, showTarget: true } : fallback;
}

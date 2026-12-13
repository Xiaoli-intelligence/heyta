import type { View } from 'react-native';

// 手势的 pageX/pageY 相对 React 根视图。Android 全屏布局下窗口坐标会扣除状态栏。
export function measureDragTarget(
  view: Pick<View, 'measure'> | null,
  receive: (x: number, y: number, width: number, height: number) => void,
) {
  view?.measure((_x, _y, width, height, pageX, pageY) => {
    if (width > 0 && height > 0) receive(pageX, pageY, width, height);
  });
}

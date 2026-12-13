import { expect, it, vi } from 'vitest';
import { measureDragTarget } from '../src/ui/measure-drag-target';

it('拖放以根视图为原点，保留顶栏与侧边距', () => {
  const receive = vi.fn();
  measureDragTarget({ measure: cb => cb(0, 0, 370, 630, 16, 122) }, receive);
  expect(receive).toHaveBeenCalledWith(16, 122, 370, 630);
});

it('已卸载或没有面积的区域不能接收拖放', () => {
  const receive = vi.fn();
  measureDragTarget(null, receive);
  measureDragTarget({ measure: cb => cb(0, 0, 0, 630, 16, 122) }, receive);
  measureDragTarget({ measure: cb => cb(0, 0, 370, 0, 16, 122) }, receive);
  expect(receive).not.toHaveBeenCalled();
});

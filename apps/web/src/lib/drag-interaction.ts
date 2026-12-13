import {
  PointerSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
} from '@dnd-kit/core';

// 保留鼠标和笔的位移激活，手指交给 TouchSensor，短划留给原生滚动。
class PrecisionPointerSensor extends PointerSensor {
  static override activators = PointerSensor.activators.map(({ eventName, handler }) => ({
    eventName,
    handler: (...args: Parameters<typeof handler>) =>
      args[0].nativeEvent.pointerType !== 'touch' && handler(...args),
  }));
}

export function useRowDragSensors() {
  return useSensors(
    useSensor(PrecisionPointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 350, tolerance: 8 } }),
  );
}

// 指针离开所有目标表示取消。只有键盘移动没有指针坐标。
export const exactDrop: CollisionDetection = (args) =>
  args.pointerCoordinates === null ? closestCenter(args) : pointerWithin(args);

// 导览步骤状态机：纯函数，不保存状态

type StepStatus = 'active' | 'completed' | 'skipped' | 'hidden';
type StepResult = { status: StepStatus; index: number; last: boolean };

function isStepEvent(value: unknown): value is 'show' | 'next' | 'back' | 'skip' | 'replay' {
  return (
    value === 'show' ||
    value === 'next' ||
    value === 'back' ||
    value === 'skip' ||
    value === 'replay'
  );
}

function hiddenResult(): StepResult {
  return { status: 'hidden', index: 0, last: false };
}

function result(status: StepStatus, index: number, count: number): StepResult {
  return { status, index, last: index === count - 1 };
}

// 按事件推进导览步骤
export function guideStep(
  count: number,
  index: number,
  event: 'show' | 'next' | 'back' | 'skip' | 'replay'
): StepResult {
  // 步数必须是 1 至 10000 的整数，事件必须合法
  if (!Number.isInteger(count) || count < 1 || count > 10000 || !isStepEvent(event)) {
    return hiddenResult();
  }

  const validIndex = Number.isInteger(index) && index >= 0 && index < count;
  if (!validIndex) {
    // 坏索引归零；此时 next 也不推进，避免误完成
    if (event === 'skip') {
      return result('skipped', 0, count);
    }
    return result('active', 0, count);
  }

  const safeIndex = index === 0 ? 0 : index;

  switch (event) {
    case 'show':
      return result('active', safeIndex, count);
    case 'next':
      // 仅最后一步 next 才完成
      return safeIndex === count - 1
        ? result('completed', safeIndex, count)
        : result('active', safeIndex + 1, count);
    case 'back':
      // 后退不越界
      return result('active', safeIndex > 0 ? safeIndex - 1 : 0, count);
    case 'skip':
      return result('skipped', safeIndex, count);
    case 'replay':
      // 重播重置到首步
      return result('active', 0, count);
    default:
      return hiddenResult();
  }
}

// 必须显式就绪、无阻挡，且未看过或主动重播
export function guideVisible(
  ready: boolean,
  blocked: boolean,
  seen: boolean,
  replay: boolean
): boolean {
  if (
    typeof ready !== 'boolean' ||
    typeof blocked !== 'boolean' ||
    typeof seen !== 'boolean' ||
    typeof replay !== 'boolean'
  ) {
    return false;
  }
  return ready === true && blocked === false && (seen === false || replay === true);
}

export function guideProgress(
  storage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  },
  key: string,
  steps: readonly string[],
): { read(): number; save(index: number): void; clear(): void } {
  // 标识重复时无法唯一定位
  const hasUniqueSteps = (): boolean => steps.every(step => typeof step === "string" && step.trim().length > 0) && new Set(steps).size === steps.length;

  const read = (): number => {
    if (!hasUniqueSteps()) return 0;
    try {
      const raw = storage.getItem(key);
      if (typeof raw !== "string") return 0;
      const data: unknown = JSON.parse(raw);
      if (typeof data !== "object" || data === null) return 0;
      const step = (data as { step?: unknown }).step;
      if (typeof step !== "string") return 0;
      const index = steps.indexOf(step);
      return index < 0 ? 0 : index;
    } catch {
      return 0; // 读取或解析失败从头开始
    }
  };

  const save = (index: number): void => {
    // 仅持久化有效步骤
    if (!hasUniqueSteps() || !Number.isInteger(index)) return;
    const step = steps[index];
    if (typeof step !== "string") return;
    try {
      const raw = JSON.stringify({ step });
      if (raw !== undefined) storage.setItem(key, raw);
    } catch {
      // 吞掉写入异常
    }
  };

  const clear = (): void => {
    try {
      storage.removeItem(key);
    } catch {
      // 吞掉删除异常
    }
  };

  return { read, save, clear };
}

import { decideRecovery, recoveryDelay } from './product-kit/recovery.js';

const MAX_ATTEMPTS = 8;
const IDLE_PULL_MS = 60_000;
/** 同一轮事件合并，写入落盘即排。只有临时故障才按指数退避，恢复连接立即补齐。 */
export const FAILURE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;

export type TimerHandle = unknown;

export interface AutoSyncDeps {
  now(): number;
  setTimer(fn: () => void, ms: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
  /**
   * 同步一次。**返回 `true` = 已结算**（成功，或"有冲突等用户决定"）。
   *
   * 结算之后不再自动重试：冲突要人去选，自动重试既解决不了也会刷屏。
   * 返回 `false`（离线 / 可重试的错）则保留 dirty，按退避时间重试。
   */
  sync(): Promise<boolean>;
  /**
   * 现在允许同步吗？**未配置凭据、或不在前台，都必须返回 false。**
   *
   * ⚠️ 未配置时**必须**挡住：否则每次回到前台都会跑一次注定失败的同步，
   * 把界面上的状态刷成一条吓人的错误 —— 而用户其实只是还没填凭据。
   */
  ready(): boolean;
  /** 宿主处于前台且同步状态允许空闲补拉。缺省不启动定时检查。 */
  canPoll?(): boolean;
  /** 意外异常的上报口（`sync()` 自己不该抛，但契约上防一手）。 */
  onError?(error: unknown): void;
}

export interface AutoSyncScheduler {
  /** 发生了一次本地写入（op 已落库）。 */
  notifyLocalWrite(): void;
  /** 应用回到前台。 */
  notifyForeground(): void;
  /** 用户刚填完同步凭据 —— 这一刻应当立刻同步一次。 */
  notifyConfigured(): void;
  notifyReachable(): void;
  dispose(): void;
  /** 仅供测试观察内部状态。 */
  debugState(): { dirty: boolean; running: boolean; scheduled: boolean; writeGen: number };
}


export function createAutoSyncScheduler(deps: AutoSyncDeps): AutoSyncScheduler {
  let writeGen = 0;
  let resumeGen = 0;
  let syncedGen = 0;
  let running = false;
  let pending = false;
  let timer: TimerHandle | undefined;
  let idleTimer: TimerHandle | undefined;
  let retryAt = 0;
  let attempts = 0;
  let disposed = false;

  function cancelIdlePull(): void {
    if (idleTimer !== undefined) deps.clearTimer(idleTimer);
    idleTimer = undefined;
  }

  // 只有一次已结算的前台同步才能启动计时。到期时重新检查，不能复活已停止的会话。
  function scheduleIdlePull(): void {
    if (!deps.canPoll?.() || !deps.ready()) return;
    idleTimer = deps.setTimer(() => {
      idleTimer = undefined;
      if (!disposed && deps.canPoll?.()) void flush();
    }, IDLE_PULL_MS);
  }

  function cancel(): void {
    cancelIdlePull();
    if (timer !== undefined) deps.clearTimer(timer);
    timer = undefined;
  }

  function request(): void {
    if (disposed) return;
    // 再次同步只读取原操作日志。由服务端按同一操作号复核，客户端不能新建操作。
    const now = deps.now();
    const next = decideRecovery({ phase: attempts ? 'safe' : 'ready', now, dueAt: retryAt,
      attempts, maxAttempts: MAX_ATTEMPTS, checks: 0, maxChecks: 0 });
    if (next === 'manual') return;
    cancelIdlePull();
    pending = true;
    if (running || timer !== undefined || !deps.ready()) return;
    timer = deps.setTimer(() => {
      timer = undefined;
      void flush();
    }, next === 'wait' ? retryAt - now : 0);
  }

  async function flush(): Promise<void> {
    if (disposed || running || !deps.ready()) return;
    running = true;
    pending = false;
    const gen = writeGen;
    const startedAtResume = resumeGen;
    let settled = false;
    try {
      settled = await deps.sync();
    } catch (error) {
      deps.onError?.(error);
    } finally {
      running = false;
    }
    if (disposed) return;
    if (settled) {
      syncedGen = gen;
      retryAt = 0;
      attempts = 0;
    } else if (startedAtResume === resumeGen) {
      // 旧请求的失败不能覆盖重连或更换凭据时已排好的立即补传。
      attempts++;
      retryAt = deps.now() + recoveryDelay(attempts, FAILURE_BACKOFF_MS, MAX_BACKOFF_MS);
    }
    if (!settled || pending) request();
    else scheduleIdlePull();
  }

  function resume(): void {
    if (disposed) return;
    cancel();
    resumeGen++;
    retryAt = 0;
    attempts = 0;
    request();
  }

  return {
    notifyLocalWrite() { if (!disposed) { writeGen++; request(); } },
    notifyForeground: request,
    notifyConfigured: resume,
    notifyReachable: resume,
    dispose() { disposed = true; cancel(); },
    debugState: () => ({ dirty: writeGen > syncedGen, running, scheduled: timer !== undefined, writeGen }),
  };
}

/**
 * 实时连接器 —— 用**假 WebSocket + 注入定时器**覆盖协议与重连纪律
 * =================================================================
 *
 * 这里**不碰真实时间**：退避用注入的 `sleep` 手动放行，所以"退避时长递增"
 * 是可断言的事实，而不是"睡 1 秒大概够了"的猜。
 *
 * 假 WebSocket 记录构造参数（URL），并允许手动触发 `onopen` / `onmessage` /
 * `onclose` / `onerror` —— 连接生命周期完全由测试驱动，没有网络、没有时序抖动。
 */

import { describe, expect, it, beforeEach } from 'vitest';

import {
  buildRealtimeUrl,
  createRealtimeClient,
  WS_CLOSE_AUTH_FAILURE,
  type WebSocketCloseEventLike,
  type WebSocketLike,
  type WebSocketMessageEventLike,
} from '../src/realtime.js';

/** 一个够用的假 WebSocket：只实现连接器声明要用的那几个成员。 */
class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  static reset(): void {
    FakeWebSocket.instances = [];
  }
  /** 最后一次 `close()` 的入参，用来断言 dispose 真的关了连接。 */
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  readonly url: string;
  onopen: (() => void) | null = null;
  onmessage: ((event: WebSocketMessageEventLike) => void) | null = null;
  onclose: ((event: WebSocketCloseEventLike) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
  }

  // 测试侧手动触发事件 —— 刻意不自动派发，生命周期由用例说了算。
  emitOpen(): void {
    this.onopen?.();
  }
  emitMessage(data: unknown): void {
    this.onmessage?.({ data });
  }
  emitClose(code?: number): void {
    this.onclose?.({ code });
  }
  emitError(): void {
    this.onerror?.(new Error('boom'));
  }
}

/** 手动放行的 `sleep`：记录每次退避时长，由测试决定何时醒来。 */
function createManualSleep(): {
  sleep: (ms: number) => Promise<void>;
  delays: number[];
  release: () => boolean;
  releaseAll: () => void;
} {
  const delays: number[] = [];
  const pending: Array<() => void> = [];
  return {
    delays,
    sleep: (ms: number): Promise<void> => {
      delays.push(ms);
      return new Promise<void>((resolve) => {
        pending.push(resolve);
      });
    },
    release: (): boolean => {
      const resolve = pending.shift();
      if (resolve === undefined) return false;
      resolve();
      return true;
    },
    releaseAll: (): void => {
      while (pending.length > 0) pending.shift()?.();
    },
  };
}

/** 排空微任务 + 一个 0ms 宏任务，让异步连接流程推进到下一个稳定点。 */
const flush = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

const BASE_OPTIONS = {
  baseUrl: 'http://10.0.2.2:3000',
  clientId: 'client-A',
  onNewOps: (): void => undefined,
} as const;

beforeEach(() => {
  FakeWebSocket.reset();
});

describe('buildRealtimeUrl — 端点推导', () => {
  it('http → ws、https → wss，去掉尾部斜杠，路径是 /ws', () => {
    expect(buildRealtimeUrl('http://10.0.2.2:3000', 't', 'c')).toBe(
      'ws://10.0.2.2:3000/api/sync/ws?token=t&clientId=c',
    );
    expect(buildRealtimeUrl('https://sync.example.com/', 't', 'c')).toBe(
      'wss://sync.example.com/api/sync/ws?token=t&clientId=c',
    );
    // 已经给了 ws/wss 就原样保留。
    expect(buildRealtimeUrl('ws://nas.local:3000', 't', 'c')).toBe(
      'ws://nas.local:3000/api/sync/ws?token=t&clientId=c',
    );
  });

  it('🔴 token 必须 URL 编码（否则 + / = & ? 会改变 query 的含义）', () => {
    const token = 'a b+c/d=e&f?g#h';
    const url = buildRealtimeUrl('https://s.example.com', token, 'client-A');
    expect(url).toContain(`token=${encodeURIComponent(token)}`);
    // 断言它**不等于**未编码的拼法 —— 否则上面的 toContain 会因为巧合通过。
    expect(url).not.toContain(`token=${token}`);
  });

  it('官方 Cookie transport 只把 clientId 放进 URL', () => {
    const url = buildRealtimeUrl('https://s.example.com', '__heyta_cookie_session__', 'client-A', 'cookie');
    expect(url).toBe('wss://s.example.com/api/sync/ws?clientId=client-A');
    expect(url).not.toContain('token=');
  });
});

describe('createRealtimeClient — 协议', () => {
  it('连接 URL 带 /ws、编码后的 token、正确的 clientId', async () => {
    const token = 'tok en+/=&?';
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => token,
      WebSocketImpl: FakeWebSocket,
    });

    client.connect();
    await flush();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0]?.url).toBe(
      `ws://10.0.2.2:3000/api/sync/ws?token=${encodeURIComponent(token)}&clientId=client-A`,
    );
    client.dispose();
  });

  it('Cookie transport 不要求 bearer token，也不把 marker 放进 URL', async () => {
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => undefined,
      authTransport: 'cookie',
      WebSocketImpl: FakeWebSocket,
    });
    client.connect();
    await flush();
    expect(FakeWebSocket.instances[0]?.url).toBe('ws://10.0.2.2:3000/api/sync/ws?clientId=client-A');
    client.dispose();
  });

  it("收到 {type:'new_ops', latestSeq} → onNewOps 被调用且带对的值", async () => {
    const seen: number[] = [];
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      onNewOps: (seq) => seen.push(seq),
      WebSocketImpl: FakeWebSocket,
    });

    client.connect();
    await flush();

    FakeWebSocket.instances[0]?.emitMessage(
      JSON.stringify({ type: 'new_ops', latestSeq: 42, timestamp: 1 }),
    );
    expect(seen).toEqual([42]);

    // 再来一次，值跟着变 —— 证明不是"只报第一次"。
    FakeWebSocket.instances[0]?.emitMessage(
      JSON.stringify({ type: 'new_ops', latestSeq: 43, timestamp: 2 }),
    );
    expect(seen).toEqual([42, 43]);

    client.dispose();
  });

  it('🔴 未知类型 / 坏消息不许崩，也不许误报成新 op', async () => {
    const seen: number[] = [];
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      onNewOps: (seq) => seen.push(seq),
      WebSocketImpl: FakeWebSocket,
    });

    client.connect();
    await flush();
    const ws = FakeWebSocket.instances[0];
    expect(ws).toBeDefined();

    // 服务端已存在但我们不处理的类型（presence）+ 一个未来才有的类型。
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'presence_state', payload: { a: 1 } }));
      ws?.emitMessage(JSON.stringify({ type: 'brand_new_type_from_the_future', x: 1 }));
      // 非 JSON、空、以及 JSON 但不是对象。
      ws?.emitMessage('not json at all');
      ws?.emitMessage('');
      ws?.emitMessage('null');
      ws?.emitMessage(JSON.stringify({ type: 'new_ops' })); // 缺 latestSeq
      ws?.emitMessage(JSON.stringify({ type: 'new_ops', latestSeq: 'nope' }));
      // Node `ws` 给的 Buffer 形态。
      ws?.emitMessage(Buffer.from(JSON.stringify({ type: 'new_ops', latestSeq: 7 })));
    }).not.toThrow();

    // 只有那条合法 new_ops 生效。
    expect(seen).toEqual([7]);
    client.dispose();
  });

  it('宿主 onNewOps 抛错不影响连接（后续消息照常送达）', async () => {
    let calls = 0;
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      onNewOps: () => {
        calls += 1;
        throw new Error('宿主渲染挂了');
      },
      WebSocketImpl: FakeWebSocket,
    });

    client.connect();
    await flush();
    const ws = FakeWebSocket.instances[0];

    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'new_ops', latestSeq: 1 }));
    }).not.toThrow();
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'new_ops', latestSeq: 2 }));
    }).not.toThrow();
    expect(calls).toBe(2);

    client.dispose();
  });
});

describe('createRealtimeClient — 重连纪律', () => {
  it('🔴 掉线会重连，且退避时长递增（注入定时器，不花真实时间）', async () => {
    const timer = createManualSleep();
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      WebSocketImpl: FakeWebSocket,
      sleep: timer.sleep,
      random: () => 0, // 固定抖动，让时长可断言
      initialBackoffMs: 1000,
      backoffFactor: 2,
      maxBackoffMs: 30_000,
    });

    client.connect();
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);

    // 第一次掉线（1006 = 异常关闭）→ 进入退避。
    FakeWebSocket.instances[0]?.emitClose(1006);
    await flush();
    expect(timer.delays).toEqual([500]); // 1000 * 2^0，equal jitter + random=0 → 一半

    expect(timer.release()).toBe(true);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);

    // 第二次掉线 → 退避必须更长。
    FakeWebSocket.instances[1]?.emitClose(1006);
    await flush();
    expect(timer.delays).toEqual([500, 1000]); // 1000 * 2^1 → 一半

    expect(timer.release()).toBe(true);
    await flush();
    FakeWebSocket.instances[2]?.emitClose(1006);
    await flush();
    expect(timer.delays).toEqual([500, 1000, 2000]);
    // 严格递增：这正是"服务端不会再看到重连风暴"的机制。
    expect(timer.delays[1]).toBeGreaterThan(timer.delays[0] ?? 0);
    expect(timer.delays[2]).toBeGreaterThan(timer.delays[1] ?? 0);

    client.dispose();
  });

  it('退避有上限，不会无限翻倍', async () => {
    const timer = createManualSleep();
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      WebSocketImpl: FakeWebSocket,
      sleep: timer.sleep,
      random: () => 0,
      initialBackoffMs: 1000,
      backoffFactor: 2,
      maxBackoffMs: 4000,
    });

    client.connect();
    await flush();

    for (let i = 0; i < 6; i += 1) {
      FakeWebSocket.instances.at(-1)?.emitClose(1006);
      await flush();
      timer.release();
      await flush();
    }

    // 1000→500, 2000→1000, 4000→2000, 4000→2000, …（封顶在 max）
    expect(timer.delays.at(-1)).toBe(2000);
    expect(Math.max(...timer.delays)).toBe(2000);

    client.dispose();
  });

  it('每次真正连接只补拉一次，过期连接的延迟消息不触发', async () => {
    const timer = createManualSleep();
    let count = 0;
    const client = createRealtimeClient({
      ...BASE_OPTIONS, getToken: () => 't', WebSocketImpl: FakeWebSocket,
      sleep: timer.sleep, onConnected: () => { count++; },
    });
    const message = JSON.stringify({ type: 'connected', userId: 1 });
    client.connect();
    await flush();
    const first = FakeWebSocket.instances[0]!;
    first.emitMessage(message);
    first.emitMessage(message);
    expect(count).toBe(1);
    first.emitClose(1006);
    await flush();
    timer.release();
    await flush();
    first.emitMessage(message);
    FakeWebSocket.instances[1]!.emitMessage(message);
    expect(count).toBe(2);
    client.dispose();
  });

  it('收到服务端 connected 后归零退避（会话真正建立才算成功）', async () => {
    const timer = createManualSleep();
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      WebSocketImpl: FakeWebSocket,
      sleep: timer.sleep,
      random: () => 0,
      initialBackoffMs: 1000,
    });

    client.connect();
    await flush();
    // 失败一次，退避升到第二档。
    FakeWebSocket.instances[0]?.emitClose(1006);
    await flush();
    timer.release();
    await flush();
    FakeWebSocket.instances[1]?.emitClose(1006);
    await flush();
    expect(timer.delays).toEqual([500, 1000]);

    // 这一次服务端发了 connected → 退避归零。
    timer.release();
    await flush();
    FakeWebSocket.instances[2]?.emitMessage(JSON.stringify({ type: 'connected', userId: 1 }));

    FakeWebSocket.instances[2]?.emitClose(1006);
    await flush();
    expect(timer.delays).toEqual([500, 1000, 500]);

    client.dispose();
  });

  it('🔴 鉴权失败（4003）是终止码：不重连', async () => {
    const timer = createManualSleep();
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 'expired',
      WebSocketImpl: FakeWebSocket,
      sleep: timer.sleep,
      random: () => 0,
    });

    client.connect();
    await flush();
    FakeWebSocket.instances[0]?.emitClose(WS_CLOSE_AUTH_FAILURE);
    await flush();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(timer.delays).toEqual([]);
    client.dispose();
  });

  it('未登录（getToken → undefined）不连也不空转', async () => {
    const timer = createManualSleep();
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => undefined,
      WebSocketImpl: FakeWebSocket,
      sleep: timer.sleep,
    });

    client.connect();
    await flush();

    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(timer.delays).toEqual([]);
    client.dispose();
  });

  it('🔴 dispose() 之后不再重连（再触发 onclose、再 connect() 都不行）', async () => {
    const timer = createManualSleep();
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      WebSocketImpl: FakeWebSocket,
      sleep: timer.sleep,
      random: () => 0,
    });

    client.connect();
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);

    client.dispose();
    // dispose 立即关闭当前连接。
    expect(FakeWebSocket.instances[0]?.closeCalls).toHaveLength(1);

    // 已经在途的 onclose 迟到（服务端关闭事件）：不许重连。
    FakeWebSocket.instances[0]?.emitClose(1006);
    timer.releaseAll();
    await flush();

    // 宿主手滑再 connect()：也不许重连。
    client.connect();
    timer.releaseAll();
    await flush();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(timer.delays).toEqual([]);
  });

  it('重复 connect() 不会起第二条连接循环', async () => {
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      WebSocketImpl: FakeWebSocket,
    });

    client.connect();
    client.connect();
    client.connect();
    await flush();

    expect(FakeWebSocket.instances).toHaveLength(1);
    client.dispose();
  });

  it('🔴 getToken 每次连接都重新读：第一次 A、第二次 B', async () => {
    const timer = createManualSleep();
    let token = 'A';
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => token,
      WebSocketImpl: FakeWebSocket,
      sleep: timer.sleep,
      random: () => 0,
    });

    client.connect();
    await flush();
    expect(FakeWebSocket.instances[0]?.url).toContain('token=A');

    // 第一次掉线 → 用户在界面上换了令牌 → 第二次连接必须用新的。
    FakeWebSocket.instances[0]?.emitClose(1006);
    await flush();
    token = 'B';
    timer.release();
    await flush();

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1]?.url).toContain('token=B');
    expect(FakeWebSocket.instances[1]?.url).not.toContain('token=A');

    client.dispose();
  });
});

/**
 * M5：服务端 `new_share_ops`（共享清单有动静）。
 *
 * 这一层只做一件事 —— **形状合格就把 `shareId` 与 `latestSeq` 原样交给宿主**。
 * 要不要去拉、拉到之后响不响都不是这里的事（`@heyta/app-host` 的 `share-signals.ts`）。
 * 判据按"能不能红"写：合格形状必须收到参数（不是只收到一次），不合格形状必须一次都不叫。
 */
describe('createRealtimeClient — new_share_ops', () => {
  const connect = async (opts: Record<string, unknown>) => {
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      WebSocketImpl: FakeWebSocket,
      ...opts,
    });
    client.connect();
    await flush();
    return { client, ws: FakeWebSocket.instances[0] };
  };

  it('🔴 合格的信号 ⇒ 把 (shareId, latestSeq) 交给宿主，且**不**串到个人那条 onNewOps', async () => {
    const seen: Array<[string, number]> = [];
    let personal = 0;
    const { client, ws } = await connect({
      onNewOps: () => {
        personal += 1;
      },
      onNewShareOps: (shareId: string, latestSeq: number) => {
        seen.push([shareId, latestSeq]);
      },
    });

    ws?.emitMessage(JSON.stringify({ type: 'new_share_ops', shareId: 'share-9', latestSeq: 7, timestamp: 1 }));
    expect(seen).toEqual([['share-9', 7]]);
    expect(personal, '共享信号不该被当成个人 new_ops 跑一遍全量同步').toBe(0);
    client.dispose();
  });

  it('🔴 缺 shareId / latestSeq 不是数 ⇒ 一次都不叫（形状不合格的信号等于没有信号）', async () => {
    let calls = 0;
    const { client, ws } = await connect({
      onNewShareOps: () => {
        calls += 1;
      },
    });
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'new_share_ops', latestSeq: 3 }));
      ws?.emitMessage(JSON.stringify({ type: 'new_share_ops', shareId: 's' }));
      ws?.emitMessage(JSON.stringify({ type: 'new_share_ops', shareId: 42, latestSeq: 3 }));
      ws?.emitMessage(JSON.stringify({ type: 'new_share_ops', shareId: 's', latestSeq: '3' }));
    }).not.toThrow();
    expect(calls).toBe(0);
    client.dispose();
  });

  it('老宿主没传 onNewShareOps ⇒ 收到该类型静默忽略，连接与个人通道照旧', async () => {
    let personal = 0;
    const { client, ws } = await connect({
      onNewOps: () => {
        personal += 1;
      },
    });
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'new_share_ops', shareId: 's', latestSeq: 1 }));
    }).not.toThrow();
    ws?.emitMessage(JSON.stringify({ type: 'new_ops', latestSeq: 2 }));
    expect(personal).toBe(1);
    client.dispose();
  });

  it('宿主回调抛错 ⇒ 不掀连接（与 onNewOps 同一条契约）', async () => {
    const { client, ws } = await connect({
      onNewShareOps: () => {
        throw new Error('宿主那边挂了');
      },
    });
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'new_share_ops', shareId: 's', latestSeq: 1 }));
    }).not.toThrow();
    // 连接还在：下一条消息仍然进得来（ dispose 之前实例没换）。
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'new_share_ops', shareId: 's', latestSeq: 2 }));
    }).not.toThrow();
    client.dispose();
  });
});

/**
 * ADR-0070：服务端 `share_roster_changed`（某份清单的**成员面**变了）。
 *
 * 与上面那组同一条纪律：这一层只做"形状合格就把 `shareId` 原样交出去"。
 * 差别在载荷形状 —— 这条**没有** `latestSeq` 可校验：名册水位不是服务端该替本机记的东西，
 * 而"成员面变了"这件事本身没有序号语义。所以形状判据只有 `shareId` 一格。
 *
 * 四臂各钉一种坏法：并错通道（把成员变化当个人 new_ops 跑一遍全量同步）、
 * 形状不合格照叫、老宿主被新事件炸、宿主回调抛错掀掉连接。
 */
describe('createRealtimeClient — share_roster_changed', () => {
  const connect = async (opts: Record<string, unknown>) => {
    const client = createRealtimeClient({
      ...BASE_OPTIONS,
      getToken: () => 't',
      WebSocketImpl: FakeWebSocket,
      ...opts,
    });
    client.connect();
    await flush();
    return { client, ws: FakeWebSocket.instances[0] };
  };

  it('🔴 合格的信号 ⇒ 把 shareId 交给 onShareRosterChanged，且不串到个人通道与 op 通道', async () => {
    const seen: string[] = [];
    let personal = 0;
    let opsSignal = 0;
    const { client, ws } = await connect({
      onNewOps: () => { personal += 1; },
      onNewShareOps: () => { opsSignal += 1; },
      onShareRosterChanged: (shareId: string) => { seen.push(shareId); },
    });

    ws?.emitMessage(JSON.stringify({ type: 'share_roster_changed', shareId: 'share-9', timestamp: 1 }));
    expect(seen).toEqual(['share-9']);
    expect(personal, '成员面变化不该触发个人全量同步').toBe(0);
    expect(opsSignal, '名册变了不是日志多了内容 —— 两条通道不许互相顶包').toBe(0);
    client.dispose();
  });

  it('🔴 shareId 缺失或不是字符串 ⇒ 一次都不叫（形状不合格的信号等于没有信号）', async () => {
    let calls = 0;
    const { client, ws } = await connect({
      onShareRosterChanged: () => { calls += 1; },
    });
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'share_roster_changed', timestamp: 1 }));
      ws?.emitMessage(JSON.stringify({ type: 'share_roster_changed', shareId: 42 }));
      ws?.emitMessage(JSON.stringify({ type: 'share_roster_changed', shareId: null }));
    }).not.toThrow();
    expect(calls).toBe(0);
    client.dispose();
  });

  it('老宿主没传 onShareRosterChanged ⇒ 静默忽略，连接与另两条通道照旧（降级不是破坏）', async () => {
    const ops: string[] = [];
    const personal: number[] = [];
    const { client, ws } = await connect({
      onNewOps: (latestSeq: number) => { personal.push(latestSeq); },
      onNewShareOps: (shareId: string) => { ops.push(shareId); },
    });
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'share_roster_changed', shareId: 'share-1' }));
    }).not.toThrow();
    ws?.emitMessage(JSON.stringify({ type: 'new_share_ops', shareId: 'share-1', latestSeq: 3 }));
    ws?.emitMessage(JSON.stringify({ type: 'new_ops', latestSeq: 11 }));
    expect(ops).toEqual(['share-1']);
    expect(personal).toEqual([11]);
    client.dispose();
  });

  it('宿主回调抛错 ⇒ 不许掀连接，下一条仍然进得来', async () => {
    let calls = 0;
    const { client, ws } = await connect({
      onShareRosterChanged: () => {
        calls += 1;
        throw new Error('宿主自己的渲染炸了');
      },
    });
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'share_roster_changed', shareId: 'share-1' }));
    }).not.toThrow();
    expect(calls).toBe(1);
    expect(() => {
      ws?.emitMessage(JSON.stringify({ type: 'share_roster_changed', shareId: 'share-2' }));
    }).not.toThrow();
    expect(calls).toBe(2);
    client.dispose();
  });
});

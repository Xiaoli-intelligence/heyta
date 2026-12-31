import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { WebSocketConnectionService } from '../src/sync/services/websocket-connection.service';
import { Logger } from '../src/logger';
import type { WebSocket } from 'ws';

vi.mock('../src/logger', () => ({
  Logger: {
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
  },
}));

const WS_OPEN = 1;
const WS_CLOSED = 3;

interface MockWs {
  readyState: number;
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  ping: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  _handlers: Map<string, (...args: unknown[]) => void>;
  _emitPong: () => void;
  _emitClose: () => void;
  _emitMessage: (data: string) => void;
  _emitError: (err: Error) => void;
}

function createMockWs(): MockWs {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const mock: MockWs = {
    readyState: WS_OPEN,
    send: vi.fn(),
    close: vi.fn(),
    ping: vi.fn(),
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers.set(event, handler);
    }),
    _handlers: handlers,
    _emitPong() {
      handlers.get('pong')?.();
    },
    _emitClose() {
      handlers.get('close')?.();
    },
    _emitMessage(data: string) {
      handlers.get('message')?.(Buffer.from(data));
    },
    _emitError(err: Error) {
      handlers.get('error')?.(err);
    },
  };
  return mock;
}

function parseSendCalls(mockWs: MockWs): Record<string, unknown>[] {
  return mockWs.send.mock.calls.map((c: unknown[]) => JSON.parse(c[0] as string));
}

describe('WebSocketConnectionService', () => {
  let service: WebSocketConnectionService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(Logger.info).mockClear();
    vi.mocked(Logger.warn).mockClear();
    vi.mocked(Logger.debug).mockClear();
    vi.mocked(Logger.error).mockClear();
    service = new WebSocketConnectionService();
  });

  afterEach(() => {
    service.stopHeartbeat();
    service.closeAll();
    vi.useRealTimers();
  });

  describe('addConnection', () => {
    it('should track a connection and send "connected" message', () => {
      const ws = createMockWs();

      service.addConnection(1, 'client-a', ws as any, null);

      expect(service.getConnectionCount()).toBe(1);
      const messages = parseSendCalls(ws);
      expect(messages).toContainEqual(expect.objectContaining({ type: 'connected' }));
    });

    it('should enforce max 10 connections per user', () => {
      const sockets: MockWs[] = [];
      for (let i = 0; i < 10; i++) {
        const ws = createMockWs();
        sockets.push(ws);
        service.addConnection(1, `client-${i}`, ws as any, null);
      }

      expect(service.getConnectionCount()).toBe(10);

      const eleventhWs = createMockWs();
      service.addConnection(1, 'client-10', eleventhWs as any, null);

      expect(eleventhWs.close).toHaveBeenCalledWith(4008, 'Too many connections');
      expect(service.getConnectionCount()).toBe(10);
    });

    it('should register close handler that removes connection', () => {
      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, null);

      expect(service.getConnectionCount()).toBe(1);

      ws._emitClose();

      expect(service.getConnectionCount()).toBe(0);
    });

    it('should replace a stale connection from the same clientId after the reconnect cooldown', () => {
      const stale = createMockWs();
      service.addConnection(1, 'client-a', stale as any, null);
      expect(service.getConnectionCount()).toBe(1);

      // Past the cooldown: a reconnect is treated as genuine and evicts the
      // stale incumbent (the original recovery path is preserved).
      vi.advanceTimersByTime(5_000);

      const fresh = createMockWs();
      service.addConnection(1, 'client-a', fresh as any, null);

      // Stale socket was evicted with the "replaced" close code.
      expect(stale.close).toHaveBeenCalledWith(4009, 'Replaced by newer connection');
      // Only the fresh entry remains.
      expect(service.getConnectionCount()).toBe(1);
      // The new connection was accepted, not rejected.
      expect(fresh.close).not.toHaveBeenCalled();

      // Real `ws` fires the 'close' event asynchronously after `ws.close()`.
      // The stale socket's late close event must not disturb the fresh entry.
      stale._emitClose();
      expect(service.getConnectionCount()).toBe(1);
      expect(fresh.close).not.toHaveBeenCalled();
    });

    it('should refuse a challenger that reconnects within the cooldown and keep the incumbent', () => {
      const incumbent = createMockWs();
      service.addConnection(1, 'client-a', incumbent as any, null);
      expect(service.getConnectionCount()).toBe(1);

      // Same clientId reconnects immediately (the shared-clientId storm).
      const challenger = createMockWs();
      service.addConnection(1, 'client-a', challenger as any, null);

      // Challenger is refused; incumbent is NOT evicted (no 4009 emitted).
      expect(challenger.close).toHaveBeenCalledWith(4008, 'Reconnecting too fast');
      expect(incumbent.close).not.toHaveBeenCalled();
      expect(service.getConnectionCount()).toBe(1);

      // The incumbent socket — not the challenger — remains the live one.
      challenger.send.mockClear();
      service.notifyNewOps(1, 'other-client', 7);
      vi.advanceTimersByTime(100);
      const incumbentMsgs = parseSendCalls(incumbent);
      expect(incumbentMsgs).toContainEqual(
        expect.objectContaining({ type: 'new_ops', latestSeq: 7 }),
      );
      expect(challenger.send).not.toHaveBeenCalled();
    });

    it('should replace a dead incumbent even within the cooldown', () => {
      const stale = createMockWs();
      service.addConnection(1, 'client-a', stale as any, null);

      // Incumbent socket is dead at the OS level: a genuine reconnect must
      // recover immediately, not wait out the cooldown behind a dead socket.
      stale.readyState = WS_CLOSED;

      const fresh = createMockWs();
      service.addConnection(1, 'client-a', fresh as any, null);

      // Fresh socket accepted (not refused with 4008), dead incumbent replaced.
      expect(fresh.close).not.toHaveBeenCalled();
      expect(service.getConnectionCount()).toBe(1);
    });

    it('should not call close() on the evicted socket when it is already CLOSED', () => {
      const stale = createMockWs();
      service.addConnection(1, 'client-a', stale as any, null);

      // Simulate the stale socket already being closed at the OS level
      // (e.g. removeConnection's gate must skip ws.close to avoid double-close).
      stale.readyState = WS_CLOSED;
      const closeCallsBefore = stale.close.mock.calls.length;

      const fresh = createMockWs();
      service.addConnection(1, 'client-a', fresh as any, null);

      // Dedup took effect (only the fresh entry remains) but ws.close was not
      // re-invoked on the already-closed stale socket.
      expect(service.getConnectionCount()).toBe(1);
      expect(stale.close.mock.calls.length).toBe(closeCallsBefore);
    });

    it('should not exceed the per-user cap when same clientId reconnects repeatedly', () => {
      // 9 unique clientIds use 9 slots; clientId 'A' takes the remaining slot.
      for (let i = 0; i < 9; i++) {
        service.addConnection(1, `unique-${i}`, createMockWs() as any, null);
      }

      // First 'A' is accepted into the last slot.
      const incumbent = createMockWs();
      service.addConnection(1, 'A', incumbent as any, null);
      expect(incumbent.close).not.toHaveBeenCalled();

      // Rapid 'A' reconnects within the cooldown are refused (4008); the
      // incumbent is kept, so the slot count never exceeds the cap and the
      // reconnect storm cannot consume slots.
      for (let i = 0; i < 4; i++) {
        const ws = createMockWs();
        service.addConnection(1, 'A', ws as any, null);
        expect(ws.close).toHaveBeenCalledWith(4008, 'Reconnecting too fast');
      }
      expect(incumbent.close).not.toHaveBeenCalled();
      expect(service.getConnectionCount()).toBe(10);

      // After the cooldown a genuine reconnect evicts the incumbent and reuses
      // the slot — still capped at 10.
      vi.advanceTimersByTime(5_000);
      const successor = createMockWs();
      service.addConnection(1, 'A', successor as any, null);
      expect(incumbent.close).toHaveBeenCalledWith(4009, 'Replaced by newer connection');
      expect(successor.close).not.toHaveBeenCalled();
      expect(service.getConnectionCount()).toBe(10);
    });

    it('should slide the cooldown forward on each refused challenger so a sustained storm cannot tick into an eviction', () => {
      const incumbent = createMockWs();
      service.addConnection(1, 'client-a', incumbent as any, null);

      // Storm: a challenger every 1s for 10s. Without sliding, after 5s the
      // gate would expire and the next challenger would evict the incumbent.
      // With sliding, every refusal pushes the gate so the incumbent is kept.
      for (let i = 0; i < 10; i++) {
        vi.advanceTimersByTime(1_000);
        const challenger = createMockWs();
        service.addConnection(1, 'client-a', challenger as any, null);
        expect(challenger.close).toHaveBeenCalledWith(4008, 'Reconnecting too fast');
      }

      // Incumbent never evicted (no 4009 sent), only one slot used.
      expect(incumbent.close).not.toHaveBeenCalled();
      expect(service.getConnectionCount()).toBe(1);

      // After the storm quiets (5s with no challengers), the next reconnect
      // is treated as genuine and evicts the incumbent — recovery path intact.
      vi.advanceTimersByTime(5_000);
      const successor = createMockWs();
      service.addConnection(1, 'client-a', successor as any, null);
      expect(incumbent.close).toHaveBeenCalledWith(4009, 'Replaced by newer connection');
      expect(successor.close).not.toHaveBeenCalled();
    });

    it('should warn only once per incumbent storm and summarize on removal', () => {
      const incumbent = createMockWs();
      service.addConnection(1, 'client-a', incumbent as any, null);
      vi.mocked(Logger.warn).mockClear();
      vi.mocked(Logger.info).mockClear();

      // 25 refused challengers — only the first should emit a WARN.
      for (let i = 0; i < 25; i++) {
        const challenger = createMockWs();
        service.addConnection(1, 'client-a', challenger as any, null);
        expect(challenger.close).toHaveBeenCalledWith(4008, 'Reconnecting too fast');
        // Keep sliding the gate but stay inside it.
        vi.advanceTimersByTime(100);
      }

      const warnCalls = vi
        .mocked(Logger.warn)
        .mock.calls.filter((c) => String(c[0]).includes('Reconnect within cooldown'));
      expect(warnCalls).toHaveLength(1);

      // Storm summary fires when the incumbent finally goes away.
      incumbent.readyState = WS_CLOSED;
      incumbent._emitClose();

      const summaryCalls = vi
        .mocked(Logger.info)
        .mock.calls.filter((c) =>
          String(c[0]).includes('Refused 25 reconnect challenger(s)'),
        );
      expect(summaryCalls).toHaveLength(1);
    });

    it('should emit the storm summary exactly once when an incumbent with refusals is evicted by a post-cooldown successor', () => {
      // Regression: the explicit eviction path calls ws.close, which fires the
      // 'close' event handler, which re-enters removeConnection. Without
      // zeroing refusedChallengers, the summary INFO logged twice.
      const incumbent = createMockWs();
      service.addConnection(1, 'client-a', incumbent as any, null);

      // Refuse a few challengers so refusedChallengers > 0 on this incumbent.
      for (let i = 0; i < 3; i++) {
        const challenger = createMockWs();
        service.addConnection(1, 'client-a', challenger as any, null);
      }
      vi.mocked(Logger.info).mockClear();

      // Quiet period expires the cooldown.
      vi.advanceTimersByTime(5_000);

      // Successor evicts the incumbent — explicit removeConnection (4009) is
      // followed by the incumbent socket's own 'close' event re-entering
      // removeConnection. Both passes share the same ConnectedClient.
      const successor = createMockWs();
      service.addConnection(1, 'client-a', successor as any, null);
      incumbent._emitClose();

      const summaryCalls = vi
        .mocked(Logger.info)
        .mock.calls.filter((c) =>
          String(c[0]).includes('Refused 3 reconnect challenger(s)'),
        );
      expect(summaryCalls).toHaveLength(1);
    });

    it('should emit the storm summary exactly once when an incumbent with refusals is reaped by the heartbeat', () => {
      // Regression: heartbeat-dead-connection removal also calls
      // removeConnection -> ws.close -> 'close' event -> removeConnection
      // re-entry. summaryLogged must dedupe that path too.
      const incumbent = createMockWs();
      service.addConnection(1, 'client-a', incumbent as any, null);

      for (let i = 0; i < 4; i++) {
        const challenger = createMockWs();
        service.addConnection(1, 'client-a', challenger as any, null);
      }
      vi.mocked(Logger.info).mockClear();

      service.startHeartbeat();
      // Two ping cycles with no pong → heartbeat removes the incumbent.
      vi.advanceTimersByTime(30_000);
      vi.advanceTimersByTime(30_000);
      // The heartbeat's ws.close() would in real ws fire the close handler,
      // re-entering removeConnection.
      incumbent._emitClose();

      const summaryCalls = vi
        .mocked(Logger.info)
        .mock.calls.filter((c) =>
          String(c[0]).includes('Refused 4 reconnect challenger(s)'),
        );
      expect(summaryCalls).toHaveLength(1);
    });

    it('should not emit a storm summary when no challengers were refused', () => {
      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, null);
      vi.mocked(Logger.info).mockClear();

      ws._emitClose();

      const summaryCalls = vi
        .mocked(Logger.info)
        .mock.calls.filter((c) => String(c[0]).includes('Refused'));
      expect(summaryCalls).toHaveLength(0);
    });

    it('should still enforce the cap across distinct clientIds', () => {
      for (let i = 0; i < 10; i++) {
        service.addConnection(1, `client-${i}`, createMockWs() as any, null);
      }

      const eleventh = createMockWs();
      service.addConnection(1, 'client-10', eleventh as any, null);

      expect(eleventh.close).toHaveBeenCalledWith(4008, 'Too many connections');
      expect(service.getConnectionCount()).toBe(10);
    });
  });

  describe('removeConnection', () => {
    it('should clean up empty user sets', () => {
      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, null);

      expect(service.getConnectionCount()).toBe(1);

      ws._emitClose();

      expect(service.getConnectionCount()).toBe(0);
    });

    it('should not call close() on already-closed WebSocket', () => {
      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, null);

      // Reset call count after addConnection (which may have called send, but not close)
      const closeCallsBefore = ws.close.mock.calls.length;

      // Mark the socket as already closed
      ws.readyState = WS_CLOSED;

      // Trigger the close event, which calls removeConnection internally
      ws._emitClose();

      // removeConnection should NOT have called ws.close since readyState is CLOSED
      expect(ws.close.mock.calls.length).toBe(closeCallsBefore);
    });
  });

  describe('closeForUser', () => {
    it('should close every socket of that user only, with the token-revoked code', () => {
      const wsA = createMockWs();
      const wsB = createMockWs();
      const wsOther = createMockWs();
      service.addConnection(1, 'client-a', wsA as any, null);
      service.addConnection(1, 'client-b', wsB as any, null);
      service.addConnection(2, 'client-c', wsOther as any, null);

      service.closeForUser(1);

      expect(wsA.close).toHaveBeenCalledWith(4003, 'Token revoked');
      expect(wsB.close).toHaveBeenCalledWith(4003, 'Token revoked');
      expect(wsOther.close).not.toHaveBeenCalled();
      expect(service.getConnectionCount()).toBe(1);
    });

    it('should no-op for a user with no connections', () => {
      expect(() => service.closeForUser(99)).not.toThrow();
    });

    it('should close the revoking caller too — a clientId is self-declared, sparing it would be spoofable', () => {
      const wsCaller = createMockWs();
      const wsOtherDevice = createMockWs();
      service.addConnection(1, 'client-caller', wsCaller as any, null);
      service.addConnection(1, 'client-other', wsOtherDevice as any, null);

      service.closeForUser(1);

      expect(wsCaller.close).toHaveBeenCalledWith(4003, 'Token revoked');
      expect(wsOtherDevice.close).toHaveBeenCalledWith(4003, 'Token revoked');
      expect(service.getConnectionCount()).toBe(0);
    });
  });

  describe('closeForSession', () => {
    it('closes exactly the socket of that session and leaves the sibling session of the same user open', () => {
      const wsTarget = createMockWs();
      const wsSibling = createMockWs();
      service.addConnection(1, 'client-target', wsTarget as any, 'session-a');
      service.addConnection(1, 'client-sibling', wsSibling as any, 'session-b');

      service.closeForSession(1, 'session-a');

      expect(wsTarget.close).toHaveBeenCalledWith(4003, 'Session revoked');
      expect(wsSibling.close).not.toHaveBeenCalled();
      expect(service.getConnectionCount()).toBe(1);
    });

    it('🔴 never closes a pre-jti connection (sessionId null) — matching on "no session" would sign out every old device', () => {
      const wsLegacy = createMockWs();
      service.addConnection(1, 'client-legacy', wsLegacy as any, null);

      service.closeForSession(1, 'session-a');
      service.closeForSession(1, '');

      expect(wsLegacy.close).not.toHaveBeenCalled();
      expect(service.getConnectionCount()).toBe(1);
    });

    it('is scoped to that user: another user holding the same session id is untouched', () => {
      const wsOther = createMockWs();
      service.addConnection(2, 'client-other', wsOther as any, 'session-a');

      service.closeForSession(1, 'session-a');

      expect(wsOther.close).not.toHaveBeenCalled();
    });

    it('no-ops for an unknown session and for a user with no connections', () => {
      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, 'session-a');

      expect(() => service.closeForSession(1, 'no-such-session')).not.toThrow();
      expect(() => service.closeForSession(99, 'session-a')).not.toThrow();
      expect(ws.close).not.toHaveBeenCalled();
    });
  });

  describe('notifyNewOps', () => {
    it('should send to other clients and exclude sender', () => {
      const wsA = createMockWs();
      const wsB = createMockWs();
      service.addConnection(1, 'A', wsA as any, null);
      service.addConnection(1, 'B', wsB as any, null);

      // Reset send mocks after the "connected" messages
      wsA.send.mockClear();
      wsB.send.mockClear();

      service.notifyNewOps(1, 'A', 5);
      vi.advanceTimersByTime(0);

      const messagesB = parseSendCalls(wsB);
      expect(messagesB).toContainEqual(
        expect.objectContaining({ type: 'new_ops', latestSeq: 5 }),
      );

      const messagesA = parseSendCalls(wsA);
      expect(messagesA).not.toContainEqual(expect.objectContaining({ type: 'new_ops' }));
    });

    it('coalesces one turn without waiting for a quiet window', () => {
      const wsB = createMockWs();
      service.addConnection(1, 'B', wsB as any, null);
      wsB.send.mockClear();

      service.notifyNewOps(1, 'A', 3);
      service.notifyNewOps(1, 'A', 7);
      vi.advanceTimersByTime(0);

      const messages = parseSendCalls(wsB);
      const newOpsMessages = messages.filter((m) => m.type === 'new_ops');
      expect(newOpsMessages).toHaveLength(1);
      expect(newOpsMessages[0]).toEqual(
        expect.objectContaining({ type: 'new_ops', latestSeq: 7 }),
      );
    });

    it('notifies uploaders about other clients in the same turn', () => {
      const wsA = createMockWs();
      const wsB = createMockWs();
      const wsC = createMockWs();
      service.addConnection(1, 'A', wsA as any, null);
      service.addConnection(1, 'B', wsB as any, null);
      service.addConnection(1, 'C', wsC as any, null);

      wsA.send.mockClear();
      wsB.send.mockClear();
      wsC.send.mockClear();

      service.notifyNewOps(1, 'A', 3);
      service.notifyNewOps(1, 'B', 5);
      vi.advanceTimersByTime(0);

      // A's piggyback download can finish before B commits. Uploading during
      // this window is not proof that a client has seen every coalesced update.
      for (const socket of [wsA, wsB, wsC]) {
        expect(parseSendCalls(socket)).toContainEqual(
          expect.objectContaining({ type: 'new_ops', latestSeq: 5 }),
        );
      }
    });

    it('retains the highest sequence when upload responses finish out of order', () => {
      const wsB = createMockWs();
      service.addConnection(1, 'B', wsB as unknown as WebSocket, null);
      wsB.send.mockClear();

      service.notifyNewOps(1, 'A', 7);
      service.notifyNewOps(1, 'A', 3);
      vi.advanceTimersByTime(0);

      expect(parseSendCalls(wsB)).toContainEqual(
        expect.objectContaining({ type: 'new_ops', latestSeq: 7 }),
      );
    });

    it('delivers successive turns under continuous writes and cancels pending sends on shutdown', () => {
      const ws = createMockWs();
      service.addConnection(1, 'B', ws as unknown as WebSocket, null);
      ws.send.mockClear();
      for (const seq of [7, 8, 9]) {
        service.notifyNewOps(1, 'A', seq);
        vi.advanceTimersByTime(20);
      }
      expect(parseSendCalls(ws).map((m) => m.latestSeq)).toEqual([7, 8, 9]);
      service.notifyNewOps(1, 'A', 10);
      service.stopHeartbeat();
      vi.advanceTimersByTime(200);
      expect(ws.send).toHaveBeenCalledTimes(3);
    });

    it('should no-op for nonexistent user', () => {
      expect(() => service.notifyNewOps(999, 'A', 1)).not.toThrow();
      vi.advanceTimersByTime(0);
    });
  });

  describe('startHeartbeat', () => {
    it('touches the device row of a live socket, throttled to the shared interval', () => {
      const touch = vi.fn();
      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, null);

      service.startHeartbeat(touch);

      // First tick is inside the throttle window measured from accept.
      vi.advanceTimersByTime(30_000);
      ws._emitPong();
      expect(touch).not.toHaveBeenCalled();

      // Crossing DEVICE_TOUCH_THROTTLE_MS (2 min) yields exactly one write...
      vi.advanceTimersByTime(30_000);
      ws._emitPong();
      vi.advanceTimersByTime(30_000);
      ws._emitPong();
      vi.advanceTimersByTime(30_000);
      ws._emitPong();
      expect(touch).toHaveBeenCalledTimes(1);
      expect(touch).toHaveBeenCalledWith(1, 'client-a');

      // ...and the next ticks are throttled again rather than one per heartbeat.
      vi.advanceTimersByTime(30_000);
      ws._emitPong();
      vi.advanceTimersByTime(30_000);
      ws._emitPong();
      expect(touch).toHaveBeenCalledTimes(1);
    });

    it('keeps pinging when no touch fn is injected', () => {
      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, null);
      ws.send.mockClear();

      service.startHeartbeat();
      vi.advanceTimersByTime(30_000);

      expect(parseSendCalls(ws)).toContainEqual(
        expect.objectContaining({ type: 'ping' }),
      );
    });

    it('should send ping at interval', () => {
      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, null);
      ws.send.mockClear();

      service.startHeartbeat();
      vi.advanceTimersByTime(30_000);

      const messages = parseSendCalls(ws);
      expect(messages).toContainEqual(expect.objectContaining({ type: 'ping' }));
      expect(ws.ping).toHaveBeenCalled();
    });

    it('should remove dead connections when no pong response', () => {
      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, null);

      service.startHeartbeat();

      // First heartbeat tick: sends ping, connection is still alive
      // (Date.now() - lastPong is 30_000, which is less than 30_000 + 10_000 = 40_000)
      vi.advanceTimersByTime(30_000);
      expect(service.getConnectionCount()).toBe(1);

      // Second heartbeat tick: no pong received, so Date.now() - lastPong = 60_000 > 40_000
      vi.advanceTimersByTime(30_000);
      expect(service.getConnectionCount()).toBe(0);
    });

    it('should be idempotent', () => {
      service.startHeartbeat();
      service.startHeartbeat();

      const ws = createMockWs();
      service.addConnection(1, 'client-a', ws as any, null);
      ws.send.mockClear();

      vi.advanceTimersByTime(30_000);

      const pingMessages = parseSendCalls(ws).filter((m) => m.type === 'ping');
      expect(pingMessages).toHaveLength(1);
    });
  });

  describe('closeAll', () => {
    it('should close all connections with code 1001', () => {
      const ws1 = createMockWs();
      const ws2 = createMockWs();
      service.addConnection(1, 'client-a', ws1 as any, null);
      service.addConnection(2, 'client-b', ws2 as any, null);

      expect(service.getConnectionCount()).toBe(2);

      service.closeAll();

      expect(ws1.close).toHaveBeenCalledWith(1001, 'Server shutting down');
      expect(ws2.close).toHaveBeenCalledWith(1001, 'Server shutting down');
      expect(service.getConnectionCount()).toBe(0);
    });
  });
});


describe('central session checks on established sockets', () => {
  it('checks every outgoing message and drops a late active result after explicit revocation', async () => {
    const service = new WebSocketConnectionService(), ws = createMockWs();
    let resolve!: () => void;
    const authorize = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
    service.addConnection(1, 'client-a', ws as any, 'a'.repeat(64), authorize);
    expect(ws.send).not.toHaveBeenCalled();
    service.closeForSession(1, 'a'.repeat(64)); resolve(); await service.drainAuthorization();
    expect(ws.send).not.toHaveBeenCalled(); expect(service.getConnectionCount()).toBe(0);
  });
  it.each([['session_inactive', 4003], ['central_unavailable', 1013]] as const)('closes %s without relaying inbound presence', async (code, closeCode) => {
    const service = new WebSocketConnectionService(), a = createMockWs(), b = createMockWs();
    let live = true;
    service.addConnection(1, 'client-a', a as any, 'a'.repeat(64), async () => { if (!live) throw { code }; });
    service.addConnection(1, 'client-b', b as any, 'b'.repeat(64));
    await service.drainAuthorization(); a.send.mockClear(); b.send.mockClear(); live = false;
    a._emitMessage(JSON.stringify({ type: 'presence_state', payload: 'opaque' }));
    await service.drainAuthorization();
    expect(a.close).toHaveBeenCalledWith(closeCode, expect.any(String));
    expect(b.send).not.toHaveBeenCalled(); service.closeAll();
  });
  it('bounds queued authorization work and never dispatches it after overload', async () => {
    const service = new WebSocketConnectionService(), ws = createMockWs();
    let resolve!: () => void;
    service.addConnection(1, 'client-a', ws as any, 'a'.repeat(64), () => new Promise<void>((done) => { resolve = done; }));
    for (let i = 0; i < 40; i++) ws._emitMessage(JSON.stringify({ type: 'presence_state', payload: 'opaque' }));
    expect(ws.close).toHaveBeenCalledWith(1013, expect.any(String));
    resolve(); await service.drainAuthorization(); expect(ws.send).not.toHaveBeenCalled();
  });
  it('does not retain oversized payloads behind a slow central check and bounds raw frame bytes', async () => {
    const service = new WebSocketConnectionService(), ws = createMockWs();
    let resolve!: () => void;
    const authorize = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
    service.addConnection(1, 'client-a', ws as any, 'a'.repeat(64), authorize);
    for (let i=0;i<40;i++) ws._emitMessage(JSON.stringify({ type: 'presence_state', payload: 'x'.repeat(8193) }));
    expect(ws.close).not.toHaveBeenCalled(); expect(authorize).toHaveBeenCalledTimes(1);
    ws._emitMessage('x'.repeat(65537)); expect(ws.close).toHaveBeenCalledWith(1009, 'Message too large');
    resolve(); await service.drainAuthorization(); expect(ws.send).not.toHaveBeenCalled();
  });
  it('rechecks idle sockets before device touches and drains on shutdown', async () => {
    vi.useFakeTimers();
    const service = new WebSocketConnectionService(), ws = createMockWs(), touch = vi.fn();
    let live = true;
    service.addConnection(1, 'client-a', ws as any, 'a'.repeat(64), async () => { if (!live) throw { code: 'central_unavailable' }; });
    await service.drainAuthorization(); live = false;
    service.startHeartbeat(touch); await vi.advanceTimersByTimeAsync(30_000);
    await service.drainAuthorization(); expect(touch).not.toHaveBeenCalled(); expect(ws.close).toHaveBeenCalledWith(1013, expect.any(String));
    service.stopHeartbeat(); service.closeAll(); vi.useRealTimers();
  });
});

// Run against an isolated local test database. All timestamps use the same process clock.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { PrismaClient } from '@prisma/client';
import * as jwt from 'jsonwebtoken';
import {
  bindProductTelemetry, createTelemetryReporter, createAutoSyncScheduler, createHostRealtimeClient, createTaskActions, openAppHost,
  type AppHost,
} from '@heyta/app-host';
import { NodeSqliteDriver } from '@heyta/storage/sqlite/node';

function percentiles(samples: number[]) {
  const ordered = [...samples].sort((a, b) => a - b);
  const at = (p: number) => Number(ordered[Math.ceil(ordered.length * p) - 1].toFixed(2));
  return { p50: at(0.5), p95: at(0.95) };
}

describe.skipIf(!process.env.DATABASE_URL)('personal sync over loopback HTTP and WebSocket', () => {
  const app = Fastify();
  const db = new PrismaClient();
  let baseUrl: string;
  let committed = 0;
  let sent = 0;
  const secret = randomUUID();

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', secret);
    const { initSyncService } = await import('../../src/sync/sync.service');
    const { syncRoutes } = await import('../../src/sync/sync.routes');
    const { wsRoutes } = await import('../../src/sync/websocket.routes');
    const { getWsConnectionService } = await import('../../src/sync/services/websocket-connection.service');
    const service = initSyncService();
    // This is the server's post-commit acknowledgement, including device bookkeeping.
    const upload = service.uploadOps.bind(service);
    vi.spyOn(service, 'uploadOps').mockImplementation(async (...args) => {
      const result = await upload(...args);
      if (result.some((op) => op.accepted)) committed = performance.now();
      return result;
    });
    const sockets = getWsConnectionService();
    const add = sockets.addConnection.bind(sockets);
    vi.spyOn(sockets, 'addConnection').mockImplementation((user, id, socket, ...rest) => {
      const send = socket.send.bind(socket);
      vi.spyOn(socket, 'send').mockImplementation((...args) => {
        if (typeof args[0] === 'string' && JSON.parse(args[0]).type === 'new_ops') {
          sent = performance.now();
        }
        send(...args);
      });
      add(user, id, socket, ...rest);
    });
    const { telemetryRoutes } = await import('../../src/telemetry/telemetry.routes');
    const { opsAdminRoutes } = await import('../../src/admin/ops.routes');
    await app.register(telemetryRoutes, { prefix: '/api' });
    await app.register(opsAdminRoutes, { prefix: '/api/admin' });
    await app.register(websocket);
    await app.register(syncRoutes, { prefix: '/api/sync' });
    await app.register(wsRoutes, { prefix: '/api/sync' });
    baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
  }, 30_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    const { resetWsConnectionService } = await import('../../src/sync/services/websocket-connection.service');
    resetWsConnectionService();
    await app.close();
    await db.$disconnect();
    const { disconnectDb } = await import('../../src/db');
    await disconnectDb();
    vi.unstubAllEnvs();
  });

  it.each(['readable', 'e2ee'])('measures committed writes through receiver readback (%s)', async (payloadMode) => {
    const user = await db.user.create({ data: {
      email: `poke-${randomUUID()}@test.local`, isVerified: 1, isAdmin: true,
    } });
    const token = jwt.sign({ userId: user.id, email: user.email, tokenVersion: 0 }, secret);
    const requests: string[] = [];
    const hosts: AppHost[] = [];
    async function device(clientId: string) {
      const host = await openAppHost({
        dbPath: ':memory:', driverFactory: () => new NodeSqliteDriver(':memory:'),
        clientId, serverUrl: baseUrl, token, accountId: String(user.id),
        fetchImpl: async (url, init) => {
          if (clientId === 'listener') requests.push((init?.method ?? 'GET') + ' ' + new URL(String(url)).pathname);
          return fetch(url, init);
        },
      });
      hosts.push(host);
      return host;
    }
    try {
      await db.userSyncState.create({ data: { userId: user.id, payloadMode, lastSeq: 0 } });
      const reporter = createTelemetryReporter({
        accountId: () => String(user.id), getToken: () => token, baseUrl, platform: 'web', appVersion: '1.0.0',
        isEnabled: () => true, isCrashDiagnosticsEnabled: () => true,
      });
      bindProductTelemetry(reporter);
      const a = await device('author');
      const b = await device('listener');
      if (payloadMode === 'e2ee') {
        const vault = (await a.getVaultSession())!;
        const password = randomUUID();
        const creation = await vault.beginCreation(password);
        await vault.confirmAndPublish(creation, creation.recoveryCode, a.getVaultKeyPackageRemote());
        await (await b.getVaultSession())!.unlockWithPassphrase(password);
      }
      expect((await a.sync()).kind).toBe('synced');
      expect((await b.sync()).kind).toBe('synced');
      const connected = Promise.withResolvers<void>();
      let received = Promise.withResolvers<void>();
      let title = '';
      let id = '';
      let applied = 0;
      // Only the one-minute idle timer is virtual. HTTP, WS and ordinary scheduling stay real.
      let idle: (() => void) | undefined;
      const scheduler = createAutoSyncScheduler({
        ready: () => true, now: Date.now,
        canPoll: () => true,
        setTimer: (fn, ms) => {
          if (ms !== 60_000) return setTimeout(fn, ms);
          idle = fn;
          return fn;
        },
        clearTimer: (handle) => {
          if (handle === idle) idle = undefined;
          else clearTimeout(handle as ReturnType<typeof setTimeout>);
        },
        sync: async () => {
          const result = await b.sync();
          if (result.kind !== 'synced' || b.getState().tasks[id]?.title !== title) {
            received.reject(new Error('Receiver did not materialize the expected task'));
          } else {
            applied = performance.now();
            received.resolve();
          }
          return true;
        },
        onError: (error) => received.reject(error),
      });
      const channel = createHostRealtimeClient({
        engine: b.engine, baseUrl, getToken: async () => token,
        onConnected: connected.resolve, onNewOps: scheduler.notifyForeground,
      });
      try {
        channel.connect();
        await connected.promise;
        const samples = [];
        const tasks = createTaskActions(a);
        for (let i = 0; i < 41; i++) {
          received = Promise.withResolvers<void>();
          requests.length = 0;
          committed = sent = applied = 0;
          title = randomUUID();
          id = await tasks.create(title);
          const start = performance.now();
          expect((await a.sync()).kind).toBe('synced');
          await received.promise;
          expect(b.getState().tasks[id]?.title).toBe(title);
          expect(requests.filter((r) => r.endsWith('/ops'))).toEqual(['GET /api/sync/ops']);
          expect(committed >= start && sent >= committed && applied >= sent).toBe(true);
          if (i > 0) samples.push({ start, committed, sent, applied });
        }
        process.stdout.write('personal-sync-ms ' + JSON.stringify({
          payloadMode, count: samples.length, requests,
          localToRead: percentiles(samples.map((s) => s.applied - s.start)),
          commitToSend: percentiles(samples.map((s) => s.sent - s.committed)),
          sendToRead: percentiles(samples.map((s) => s.applied - s.sent)),
          commitToRead: percentiles(samples.map((s) => s.applied - s.committed)),
        }) + '\n');

        // Both peers send only ephemeral diagnostic samples. Check the real admin aggregation.
        const events = reporter.getOutboxSnapshot().events.filter(e => e.eventName === 'sync_quality');
        expect(events.filter(e => e.props?.phase === 'sent')).toHaveLength(41);
        expect(events.filter(e => e.props?.phase === 'applied')).toHaveLength(41);
        expect(JSON.stringify(events)).not.toContain(title);
        for (let page = 0; page < 5 && reporter.getOutboxSnapshot().events.length; page++) {
          expect((await reporter.flush()).ok).toBe(true);
        }
        const report = await app.inject({method:'GET',url:'/api/admin/anomalies',headers:{authorization:'Bearer '+token}});
        expect(report.statusCode).toBe(200);
        const quality = report.json().syncQuality;
        expect(quality.groups.some((group: {mode: string; arrived: number}) =>
          group.mode === (payloadMode === 'readable' ? 'readable' : 'vault') && group.arrived >= 35)).toBe(true);
        expect(quality.total.p95).toBeGreaterThanOrEqual(0);
        // Lose the last signal with no further writes or reconnects to rescue the receiver.
        channel.dispose();
        received = Promise.withResolvers<void>();
        title = randomUUID();
        id = await tasks.create(title);
        expect((await a.sync()).kind).toBe('synced');
        expect(b.getState().tasks[id]).toBeUndefined();
        expect(idle).toBeDefined();
        idle!();
        await received.promise;
        expect(b.getState().tasks[id]?.title).toBe(title);
        expect(await b.pendingUploadCount()).toBe(0);
        expect((await b.sync()).kind).toBe('synced');
        expect((await b.engine.getAllOps()).filter((op) => op.entityId === id)).toHaveLength(1);
      } finally {
        channel.dispose();
        scheduler.dispose();
      }
    } finally {
      bindProductTelemetry(undefined);
      await db.telemetryEvent.deleteMany({where: {userId: user.id}});
      for (const host of hosts) host.close();
      await db.user.delete({ where: { id: user.id } });
    }
  }, 30_000);
});

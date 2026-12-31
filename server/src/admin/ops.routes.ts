/**
 * Admin Operational Console HTTP Routes (`/api/admin/*`).
 * ======================================================
 *
 * All routes in this plugin share the plugin-level `requireAdmin` preHandler
 * hook so no operational mutation or analytics endpoint can ever be exposed
 * without admin authorization.
 *
 * Every error response uses the `{ code, message }` envelope (`sendError`),
 * every BigInt timestamp/amount is converted to a JSON-safe number, and every
 * mutating operation writes a persistent `AdminAuditLog` entry.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { sendError } from '../api-error';
import { createNotification } from '../activity/notifications';
import { listActiveAnnouncements } from '../announcements/announcement-store';
import { prisma } from '../db';
import { Logger } from '../logger';
import { getAuthUser } from '../middleware';
import { recordAdminAudit, stripUrlQuery } from '../telemetry/anomaly-recorder';
import { summarizeQuality } from './sync-quality';
import {
  AUTO_DISCOUNT_CONDITIONS,
  encodeAutoDiscountCondition,
  parseAutoDiscountOffPercent,
  parseStoredAutoDiscountFields,
} from '../billing/auto-discount';
import { requireAdmin } from './admin.middleware';

const MS_PER_DAY = 86_400_000;

const IdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const FeedbackPatchSchema = z.object({
  status: z.enum(['open', 'progress', 'closed']),
  replyNote: z.string().trim().max(2000).optional(),
});

const CampaignCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.string().trim().min(1).max(60).default('other'),
  status: z.enum(['draft', 'active', 'ended']).default('draft'),
  discount: z.string().trim().max(120).optional(),
  startAt: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  endAt: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
});

const CampaignPatchSchema = z.object({
  status: z.enum(['draft', 'active', 'ended']),
});

const AutoDiscountCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  condition: z.enum(AUTO_DISCOUNT_CONDITIONS),
  off: z
    .string()
    .trim()
    .refine((value) => parseAutoDiscountOffPercent(value) !== null, {
      message: 'Discount must be an integer percentage from 1% to 99%.',
    }),
  active: z.boolean().default(true),
});

const AutoDiscountPatchSchema = z.object({
  active: z.boolean(),
});

const PUSH_ANNOUNCEMENT_TITLE = /^announcement:([1-9]\d{0,9})$/;
const PUSH_TARGET = /^(all|user:[1-9]\d{0,9})$/;

const PushTaskCreateSchema = z
  .object({
    title: z.string().trim().max(120).regex(PUSH_ANNOUNCEMENT_TITLE),
    target: z.string().trim().max(120).regex(PUSH_TARGET),
  })
  .strict();

const ModerationDecideSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  reason: z.string().trim().max(500).optional(),
});

const ExperimentCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  hypothesis: z.string().trim().min(1).max(500),
  status: z.enum(['draft', 'running', 'paused', 'completed']).default('draft'),
  lift: z.string().trim().max(60).optional(),
});

const ExperimentPatchSchema = z
  .object({
    status: z.enum(['draft', 'running', 'paused', 'completed']).optional(),
    lift: z.string().trim().max(60).optional(),
  })
  .refine((v) => v.status !== undefined || v.lift !== undefined, {
    message: 'At least one of status or lift is required.',
  });

const EXPORT_KINDS = ['users', 'orders', 'anomalies', 'audit', 'feedback'] as const;
type ExportKind = (typeof EXPORT_KINDS)[number];

const EXPORT_ROW_LIMIT = 1000;
const EXPORT_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
const EXPORT_MAX_USER_ID = 2147483647;

const ExportTaskCreateSchema = z.object({
  kind: z.enum(EXPORT_KINDS),
  scope: z.string().trim().max(200).optional(),
});

type ExportScope =
  | { kind: 'all'; canonical: string }
  | { kind: 'user'; userId: number; canonical: string };

function parseExportScope(raw: string | null | undefined): ExportScope | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (value === 'all') return { kind: 'all', canonical: 'all' };

  let userIdText: string;
  if (/^[1-9]\d*$/.test(value)) {
    userIdText = value;
  } else {
    const match = /^(?:user:|仅用户\s*)([1-9]\d*)$/.exec(value);
    if (!match?.[1]) return null;
    userIdText = match[1];
  }

  const userId = Number(userIdText);
  if (!Number.isSafeInteger(userId) || userId > EXPORT_MAX_USER_ID) return null;
  return { kind: 'user', userId, canonical: `user:${String(userId)}` };
}

function isPrismaNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2025';
}

function formatShortAt(epochMs: bigint): string {
  return new Date(Number(epochMs)).toISOString().slice(0, 16).replace('T', ' ');
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = typeof value === 'bigint' ? String(value) : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(','));
  }
  return lines.join('\n');
}

async function compileSanitizedExportCsv(
  kind: ExportKind,
  scope: ExportScope,
): Promise<{ csv: string; truncated: boolean }> {
  const userId = scope.kind === 'user' ? scope.userId : null;
  const take = EXPORT_ROW_LIMIT + 1;
  const finish = (headers: readonly string[], rows: readonly (readonly unknown[])[]): {
    csv: string;
    truncated: boolean;
  } => ({
    csv: toCsv(headers, rows.slice(0, EXPORT_ROW_LIMIT)),
    truncated: rows.length > EXPORT_ROW_LIMIT,
  });

  switch (kind) {
    case 'users': {
      // Whitelist projection only: never select passwordHash or auth tokens.
      const rows = await prisma.user.findMany({
        ...(userId !== null ? { where: { id: userId } } : {}),
        select: {
          id: true,
          email: true,
          isVerified: true,
          isAdmin: true,
          createdAt: true,
          storageUsedBytes: true,
          storageQuotaBytes: true,
        },
        orderBy: { id: 'desc' },
        take,
      });
      return finish(
        ['id', 'email', 'isVerified', 'isAdmin', 'createdAt', 'storageUsedBytes', 'storageQuotaBytes'],
        rows.map((u) => [
          u.id,
          u.email,
          u.isVerified === 1,
          u.isAdmin,
          u.createdAt.toISOString(),
          Number(u.storageUsedBytes),
          Number(u.storageQuotaBytes),
        ]),
      );
    }
    case 'orders': {
      const rows = await prisma.checkoutOrder.findMany({
        ...(userId !== null ? { where: { userId } } : {}),
        select: {
          id: true,
          outTradeNo: true,
          userId: true,
          provider: true,
          priceId: true,
          currency: true,
          region: true,
          originalAmountMinor: true,
          discountMinor: true,
          finalAmountMinor: true,
          status: true,
          createdAt: true,
          paidAt: true,
        },
        orderBy: { id: 'desc' },
        take,
      });
      return finish(
        [
          'id',
          'outTradeNo',
          'userId',
          'provider',
          'priceId',
          'currency',
          'region',
          'originalAmountMinor',
          'discountMinor',
          'finalAmountMinor',
          'status',
          'createdAt',
          'paidAt',
        ],
        rows.map((o) => [
          o.id,
          o.outTradeNo,
          o.userId,
          o.provider,
          o.priceId,
          o.currency,
          o.region,
          o.originalAmountMinor,
          o.discountMinor,
          o.finalAmountMinor,
          o.status,
          Number(o.createdAt),
          o.paidAt !== null ? Number(o.paidAt) : '',
        ]),
      );
    }
    case 'anomalies': {
      const rows = await prisma.clientAnomalyEvent.findMany({
        ...(userId !== null ? { where: { userId } } : {}),
        select: {
          id: true,
          kind: true,
          platform: true,
          appVersion: true,
          route: true,
          selector: true,
          blockingSelector: true,
          errorCode: true,
          message: true,
          occurredAt: true,
        },
        orderBy: { id: 'desc' },
        take,
      });
      return finish(
        ['id', 'kind', 'platform', 'appVersion', 'route', 'selector', 'blockingSelector', 'errorCode', 'message', 'occurredAt'],
        rows.map((a) => [
          a.id,
          a.kind,
          a.platform,
          a.appVersion ?? '',
          a.route ? stripUrlQuery(a.route) : '',
          a.selector ?? '',
          a.blockingSelector ?? '',
          a.errorCode ?? '',
          a.message,
          Number(a.occurredAt),
        ]),
      );
    }
    case 'audit': {
      const rows = await prisma.adminAuditLog.findMany({
        ...(userId !== null ? { where: { OR: [{ actorUserId: userId }, { targetUserId: userId }] } } : {}),
        select: {
          id: true,
          actorUserId: true,
          targetUserId: true,
          action: true,
          resource: true,
          resourceId: true,
          reason: true,
          createdAt: true,
        },
        orderBy: { id: 'desc' },
        take,
      });
      return finish(
        ['id', 'actorUserId', 'targetUserId', 'action', 'resource', 'resourceId', 'reason', 'createdAt'],
        rows.map((l) => [
          l.id,
          l.actorUserId,
          l.targetUserId ?? '',
          l.action,
          l.resource,
          l.resourceId ?? '',
          l.reason ?? '',
          Number(l.createdAt),
        ]),
      );
    }
    case 'feedback': {
      const rows = await prisma.feedback.findMany({
        ...(userId !== null ? { where: { userId } } : {}),
        select: {
          id: true,
          userId: true,
          kind: true,
          status: true,
          platform: true,
          appVersion: true,
          title: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { id: 'desc' },
        take,
      });
      return finish(
        ['id', 'userId', 'kind', 'status', 'platform', 'appVersion', 'title', 'createdAt', 'updatedAt'],
        rows.map((f) => [
          f.id,
          f.userId ?? '',
          f.kind,
          f.status,
          f.platform ?? '',
          f.appVersion ?? '',
          f.title,
          Number(f.createdAt),
          Number(f.updatedAt),
        ]),
      );
    }
  }
}

export const opsAdminRoutes = async (fastify: FastifyInstance): Promise<void> => {
  fastify.addHook('preHandler', requireAdmin);

  // ── 1. Anomalies & Dead/Rage Click Hotspots ────────────────────────
  fastify.get('/anomalies', async (_req, reply) => {
    try {
      const now = Date.now();
      const qualityCap = 20_000;
      const [clientRows, serverRows, rateLimitRows, paymentRows, samples] = await Promise.all([

        prisma.clientAnomalyEvent.findMany({ orderBy: { id: 'desc' }, take: 200 }),
        prisma.serverAnomalyEvent.findMany({ orderBy: { id: 'desc' }, take: 100 }),
        prisma.rateLimitHit.findMany({ orderBy: { id: 'desc' }, take: 100 }),
        prisma.paymentEvent.findMany({
          select: {
            id: true,
            provider: true,
            providerEventId: true,
            eventType: true,
            occurredAt: true,
            receivedAt: true,
            processedAt: true,
            subscriptionId: true,
          },
          orderBy: { id: 'desc' },
          take: 30,
        }),
        prisma.telemetryEvent.findMany({
          where: { eventName: 'sync_quality', receivedAt: { gte: BigInt(now - MS_PER_DAY) }, userId: { not: null } },
          select: { userId: true, platform: true, appVersion: true, propsJson: true, receivedAt: true },
          orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
          take: qualityCap + 1,
        }),
      ]);

      const hotspotMap = new Map<
        string,
        {
          route: string;
          selector: string;
          kind: string;
          count: number;
          blockingSelector: string | null;
          lastSeenAt: number;
        }
      >();

      for (const row of clientRows) {
        if (row.kind !== 'dead_click' && row.kind !== 'rage_click') continue;
        const route = row.route ? stripUrlQuery(row.route) : '/';
        const selector = row.selector ?? '(unknown)';
        const key = `${route}\u0000${selector}`;
        const seenAt = Number(row.occurredAt || row.receivedAt);
        const existing = hotspotMap.get(key);
        if (existing) {
          existing.count += 1;
          if (row.kind === 'rage_click') existing.kind = 'rage_click';
          if (existing.blockingSelector === null && row.blockingSelector !== null) {
            existing.blockingSelector = row.blockingSelector;
          }
          if (seenAt > existing.lastSeenAt) existing.lastSeenAt = seenAt;
        } else {
          hotspotMap.set(key, {
            route,
            selector,
            kind: row.kind,
            count: 1,
            blockingSelector: row.blockingSelector,
            lastSeenAt: seenAt,
          });
        }
      }

      const hotspots = Array.from(hotspotMap.values()).sort(
        (a, b) => b.count - a.count || b.lastSeenAt - a.lastSeenAt,
      );

      let deadClicks = 0;
      let rageClicks = 0;
      let jsErrors = 0;
      for (const row of clientRows) {
        if (row.kind === 'dead_click') deadClicks += 1;
        else if (row.kind === 'rage_click') rageClicks += 1;
        else if (
          row.kind === 'js_error' ||
          row.kind === 'unhandled_rejection' ||
          row.kind === 'boot_whitescreen'
        ) {
          jsErrors += 1;
        }
      }

      return reply.send({
        hotspots,
        clientEvents: clientRows.map((c) => ({
          id: c.id,
          userId: c.userId,
          kind: c.kind,
          platform: c.platform,
          appVersion: c.appVersion,
          route: c.route,
          selector: c.selector,
          blockingSelector: c.blockingSelector,
          message: c.message,
          errorCode: c.errorCode,
          metaJson: c.metaJson,
          occurredAt: Number(c.occurredAt),
          receivedAt: Number(c.receivedAt),
        })),
        serverEvents: serverRows.map((s) => ({
          id: s.id,
          kind: s.kind,
          route: s.route,
          statusCode: s.statusCode,
          errorCode: s.errorCode,
          message: s.message,
          userId: s.userId,
          occurredAt: Number(s.occurredAt),
        })),
        rateLimitHits: rateLimitRows.map((r) => ({
          id: r.id,
          endpoint: r.endpoint,
          limit: r.limitVal,
          hits: r.hits,
          at: formatShortAt(r.at),
          atMs: Number(r.at),
        })),
        paymentEvents: paymentRows.map((p) => ({
          id: p.id,
          provider: p.provider,
          providerEventId: p.providerEventId,
          eventType: p.eventType,
          subscriptionId: p.subscriptionId,
          occurredAt: p.occurredAt !== null ? Number(p.occurredAt) : null,
          receivedAt: Number(p.receivedAt),
          processedAt: p.processedAt !== null ? Number(p.processedAt) : null,
        })),
        syncQuality: {
          ...summarizeQuality(samples.slice(0, qualityCap), now),
          truncated: samples.length > qualityCap,
        },
        summary: {
          clientTotal: clientRows.length,
          deadClicks,
          rageClicks,
          jsErrors,
          hotspotCount: hotspots.length,
          serverTotal: serverRows.length,
          rateLimitTotal: rateLimitRows.length,
          paymentEventTotal: paymentRows.length,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin anomalies error: ${msg}`);
      return sendError(reply, 500, 'failed_to_load_anomalies', 'Failed to load anomalies.');
    }
  });

  // ── 2. Conversion Funnel & Top Telemetry Events ────────────────────
  fastify.get('/telemetry/funnel', async (_req, reply) => {
    try {
      const [
        registered,
        telemetryUsers,
        operationUsers,
        paidByUser,
        topEventGroups,
        cohorts,
      ] = await Promise.all([
        prisma.user.count(),
        prisma.telemetryEvent.groupBy({
          by: ['userId'],
          where: { eventName: {not:'sync_quality'}, userId: { not: null } },
        }),
        prisma.operation.groupBy({
          by: ['userId'],
        }),
        prisma.checkoutOrder.groupBy({
          by: ['userId'],
          where: { status: 'paid' },
          _count: { id: true },
        }),
        prisma.telemetryEvent.groupBy({
          by: ['eventName'],
          where: { eventName: {not:'sync_quality'}, receivedAt: { gte: BigInt(Date.now() - 30 * MS_PER_DAY) } },
          _max: { receivedAt: true },
          _count: { id: true },
          orderBy: { _count: { id: 'desc' } },
          take: 20,
        }),
        prisma.retentionCohort.findMany({
          orderBy: { cohort: 'desc' },
          take: 46,
        }),
      ]);

      const activatedSet = new Set<number>();
      for (const row of telemetryUsers) {
        if (row.userId !== null) activatedSet.add(row.userId);
      }
      for (const row of operationUsers) {
        activatedSet.add(row.userId);
      }

      const paid = paidByUser.length;
      const renewed = paidByUser.filter((row) => (row._count?.id ?? 0) >= 2).length;

      return reply.send({
        funnel: {
          registered,
          activated: activatedSet.size,
          paid,
          renewed,
        },
        topEvents: topEventGroups.map((g) => ({
          eventName: g.eventName,
          lastReceivedAt: g._max?.receivedAt == null ? undefined : Number(g._max.receivedAt),
          count: g._count?.id ?? 0,
        })),
        cohorts: cohorts.map((c) => ({
          id: c.id,
          cohort: c.cohort,
          d1: c.d1,
          d7: c.d7,
          d30: c.d30,
          createdAt: Number(c.createdAt),
        })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin telemetry funnel error: ${msg}`);
      return sendError(reply, 500, 'failed_to_load_funnel', 'Failed to load telemetry funnel.');
    }
  });

  // ── 3. Recompute Retention Cohorts ─────────────────────────────────
  fastify.post('/retention/recompute', async (req, reply) => {
    try {
      const now = Date.now();
      // Align the 45-day window to UTC day boundaries so each cohort is complete.
      const todayStartMs = Math.floor(now / MS_PER_DAY) * MS_PER_DAY;
      const sinceMs = todayStartMs - 45 * MS_PER_DAY;
      const sinceDate = new Date(sinceMs);
      const sinceBigInt = BigInt(sinceMs);

      const users = await prisma.user.findMany({
        where: { createdAt: { gte: sinceDate } },
        select: { id: true, createdAt: true },
      });
      const cohortMembers = new Set(users.map(u => u.id));
      const activeDaysByUser = new Map<number, Set<string>>();
      const addActivity = (userId: number | null, tsMs: bigint | null) => {
        if (userId === null || !cohortMembers.has(userId) || tsMs === null) return;
        const day = new Date(Number(tsMs)).toISOString().slice(0, 10);
        let set = activeDaysByUser.get(userId);
        if (!set) {
          set = new Set<string>();
          activeDaysByUser.set(userId, set);
        }
        set.add(day);
      };

      // Keyset paging bounds memory without silently dropping late rows in a busy window.
      const pageSize = 2000;
      async function consume<T, K>(read: (after?: K) => Promise<T[]>, key: (row:T) => K, visit: (row:T) => void) {
        let after: K | undefined;
        for (;;) {
          const rows = await read(after);
          rows.forEach(visit);
          if (rows.length < pageSize) return;
          after = key(rows[rows.length-1]);
        }
      }
      await consume((after?:number) => prisma.telemetryEvent.findMany({
        where: { eventName: {not:'sync_quality'}, userId: {not:null}, receivedAt: {gte: sinceBigInt}, id: {gt:after} },
        select: { id:true, userId:true, receivedAt:true }, orderBy:{id:'asc'}, take:pageSize,
      }), r => r.id, r => addActivity(r.userId,r.receivedAt));
      await consume((after?:string) => prisma.accessSession.findMany({
        where: {lastSeenAt: {gte:sinceBigInt}, jtiHash: {gt:after}},
        select: {jtiHash:true, userId:true, lastSeenAt:true}, orderBy:{jtiHash:'asc'}, take:pageSize,
      }), r => r.jtiHash, r => addActivity(r.userId,r.lastSeenAt));
      await consume((after?:string) => prisma.operation.findMany({
        where: {receivedAt: {gte:sinceBigInt}, id: {gt:after}},
        select: {id:true, userId:true, receivedAt:true}, orderBy:{id:'asc'}, take:pageSize,
      }), r => r.id, r => addActivity(r.userId,r.receivedAt));

      const usersByCohort = new Map<string, number[]>();
      for (const u of users) {
        const cohort = u.createdAt.toISOString().slice(0, 10);
        const list = usersByCohort.get(cohort);
        if (list) list.push(u.id);
        else usersByCohort.set(cohort, [u.id]);
      }

      const sortedCohortDates = Array.from(usersByCohort.keys()).sort((a, b) => b.localeCompare(a));
      const createdAtBigInt = BigInt(now);

      const computed = sortedCohortDates.map((cohort) => {
        const cohortUsers = usersByCohort.get(cohort) ?? [];
        const cohortStartMs = Date.parse(`${cohort}T00:00:00.000Z`);

        const computeRate = (offsetDays: number): number | null => {
          if (cohortUsers.length === 0) return null;
          const targetStartMs = cohortStartMs + offsetDays * MS_PER_DAY;
          // A retention day is only known once that entire UTC day has ended.
          if (targetStartMs + MS_PER_DAY > now) return null;
          const targetDay = new Date(targetStartMs).toISOString().slice(0, 10);
          let retained = 0;
          for (const uid of cohortUsers) {
            if (activeDaysByUser.get(uid)?.has(targetDay)) retained += 1;
          }
          return Math.round((retained / cohortUsers.length) * 100);
        };

        return {
          cohort,
          d1: computeRate(1),
          d7: computeRate(7),
          d30: computeRate(30),
          createdAt: createdAtBigInt,
        };
      });

      if (computed.length > 0) {
        await prisma.$transaction([
          prisma.retentionCohort.deleteMany({
            where: { cohort: { in: computed.map((c) => c.cohort) } },
          }),
          prisma.retentionCohort.createMany({ data: computed }),
        ]);
      }

      const updated = await prisma.retentionCohort.findMany({
        orderBy: { cohort: 'desc' },
        take: 200,
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'retention.recompute',
        resource: 'retention_cohort',
        diffJson: { recomputed: computed.length },
      });

      return reply.send({
        ok: true,
        recomputed: computed.length,
        items: updated.map((r) => ({
          id: r.id,
          cohort: r.cohort,
          d1: r.d1,
          d7: r.d7,
          d30: r.d30,
        })),
        total: updated.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin retention recompute error: ${msg}`);
      return sendError(reply, 500, 'failed_to_recompute_retention', 'Failed to recompute retention cohorts.');
    }
  });

  // ── 4. Admin Audit Actions ─────────────────────────────────────────
  fastify.get('/admin-actions', async (_req, reply) => {
    try {
      const rows = await prisma.adminAuditLog.findMany({
        orderBy: { id: 'desc' },
        take: 200,
      });
      return reply.send({
        items: rows.map((r) => ({
          id: r.id,
          actorUserId: r.actorUserId,
          targetUserId: r.targetUserId,
          action: r.action,
          resource: r.resource,
          resourceId: r.resourceId,
          reason: r.reason,
          diffJson: r.diffJson,
          createdAt: Number(r.createdAt),
        })),
        total: rows.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin actions error: ${msg}`);
      return sendError(reply, 500, 'failed_to_load_admin_actions', 'Failed to load admin actions.');
    }
  });

  // ── 5. Channel Revenue Aggregation ─────────────────────────────────
  fastify.get('/channel-revenue', async (_req, reply) => {
    try {
      const groups = await prisma.checkoutOrder.groupBy({
        by: ['provider', 'region', 'currency'],
        where: { status: 'paid' },
        _count: { id: true },
        _sum: { finalAmountMinor: true },
      });

      const items = groups
        .map((g) => ({
          id: `${g.provider}:${g.region}:${g.currency}`,
          provider: g.provider,
          region: g.region,
          currency: g.currency,
          orders: g._count?.id ?? 0,
          revenueMinor: Number(g._sum?.finalAmountMinor ?? 0),
        }))
        .sort((a, b) => b.revenueMinor - a.revenueMinor);

      return reply.send({ items, total: items.length });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin channel revenue error: ${msg}`);
      return sendError(reply, 500, 'failed_to_load_channel_revenue', 'Failed to load channel revenue.');
    }
  });

  // ── 6. Feedback Triage ─────────────────────────────────────────────
  fastify.patch('/feedback/:id', async (req, reply) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      return sendError(reply, 400, 'invalid_feedback_id', 'Invalid feedback id.');
    }
    const body = FeedbackPatchSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, 'invalid_feedback_update', 'Invalid feedback update payload.');
    }

    try {
      const updated = await prisma.feedback.update({
        where: { id: params.data.id },
        data: {
          status: body.data.status,
          ...(body.data.replyNote !== undefined ? { replyNote: body.data.replyNote } : {}),
          updatedAt: BigInt(Date.now()),
        },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        targetUserId: updated.userId,
        action: 'feedback.update',
        resource: 'feedback',
        resourceId: String(updated.id),
        diffJson: { status: updated.status, hasReplyNote: updated.replyNote !== null },
      });

      return reply.send({
        ok: true,
        item: {
          id: updated.id,
          userId: updated.userId,
          title: updated.title,
          detail: updated.detail,
          kind: updated.kind,
          status: updated.status,
          appVersion: updated.appVersion,
          platform: updated.platform,
          replyNote: updated.replyNote,
          createdAt: Number(updated.createdAt),
          updatedAt: Number(updated.updatedAt),
        },
      });
    } catch (err) {
      if (isPrismaNotFound(err)) {
        return sendError(reply, 404, 'feedback_not_found', 'Feedback not found.');
      }
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin feedback update error: ${msg}`);
      return sendError(reply, 500, 'failed_to_update_feedback', 'Failed to update feedback.');
    }
  });

  // ── 7. Campaigns ───────────────────────────────────────────────────
  fastify.post('/campaigns', async (req, reply) => {
    const body = CampaignCreateSchema.safeParse(req.body);
    if (!body.success || (body.data.startAt !== undefined && body.data.endAt !== undefined && body.data.startAt > body.data.endAt)) {
      return sendError(reply, 400, 'invalid_campaign_payload', 'Invalid campaign payload.');
    }

    try {
      const created = await prisma.campaign.create({
        data: {
          name: body.data.name,
          type: body.data.type,
          status: body.data.status,
          discount: body.data.discount ?? null,
          startAt: body.data.startAt !== undefined ? BigInt(body.data.startAt) : null,
          endAt: body.data.endAt !== undefined ? BigInt(body.data.endAt) : null,
          createdAt: BigInt(Date.now()),
        },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'campaign.create',
        resource: 'campaign',
        resourceId: String(created.id),
        diffJson: { type: created.type, status: created.status },
      });

      return reply.send({
        ok: true,
        item: {
          id: created.id,
          name: created.name,
          type: created.type,
          status: created.status,
          discount: created.discount ?? '—',
          startAt: created.startAt !== null ? Number(created.startAt) : null,
          endAt: created.endAt !== null ? Number(created.endAt) : null,
          createdAt: Number(created.createdAt),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin campaign create error: ${msg}`);
      return sendError(reply, 500, 'failed_to_create_campaign', 'Failed to create campaign.');
    }
  });

  fastify.patch('/campaigns/:id', async (req, reply) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      return sendError(reply, 400, 'invalid_campaign_id', 'Invalid campaign id.');
    }
    const body = CampaignPatchSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, 'invalid_campaign_update', 'Invalid campaign status.');
    }

    try {
      const updated = await prisma.campaign.update({
        where: { id: params.data.id },
        data: { status: body.data.status },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'campaign.update',
        resource: 'campaign',
        resourceId: String(updated.id),
        diffJson: { status: updated.status },
      });

      return reply.send({
        ok: true,
        item: {
          id: updated.id,
          name: updated.name,
          type: updated.type,
          status: updated.status,
          discount: updated.discount ?? '—',
          startAt: updated.startAt !== null ? Number(updated.startAt) : null,
          endAt: updated.endAt !== null ? Number(updated.endAt) : null,
          createdAt: Number(updated.createdAt),
        },
      });
    } catch (err) {
      if (isPrismaNotFound(err)) {
        return sendError(reply, 404, 'campaign_not_found', 'Campaign not found.');
      }
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin campaign update error: ${msg}`);
      return sendError(reply, 500, 'failed_to_update_campaign', 'Failed to update campaign.');
    }
  });

  // ── 8. Auto Discounts ──────────────────────────────────────────────
  fastify.post('/auto-discounts', async (req, reply) => {
    const body = AutoDiscountCreateSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, 'invalid_auto_discount_payload', 'Invalid auto-discount payload.');
    }

    try {
      const created = await prisma.autoDiscount.create({
        data: {
          name: body.data.name,
          condition: encodeAutoDiscountCondition(body.data.condition),
          off: body.data.off,
          active: body.data.active,
          createdAt: BigInt(Date.now()),
        },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'auto_discount.create',
        resource: 'auto_discount',
        resourceId: String(created.id),
        diffJson: { active: created.active },
      });

      return reply.send({
        ok: true,
        item: {
          id: created.id,
          name: created.name,
          condition: created.condition,
          off: created.off,
          active: created.active,
          createdAt: Number(created.createdAt),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin auto-discount create error: ${msg}`);
      return sendError(reply, 500, 'failed_to_create_auto_discount', 'Failed to create auto-discount.');
    }
  });

  fastify.patch('/auto-discounts/:id', async (req, reply) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      return sendError(reply, 400, 'invalid_auto_discount_id', 'Invalid auto-discount id.');
    }
    const body = AutoDiscountPatchSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, 'invalid_auto_discount_update', 'Invalid auto-discount update payload.');
    }

    try {
      if (body.data.active) {
        const existing = await prisma.autoDiscount.findUnique({
          where: { id: params.data.id },
        });
        if (existing === null) {
          return sendError(reply, 404, 'auto_discount_not_found', 'Auto-discount not found.');
        }
        if (parseStoredAutoDiscountFields(existing) === null) {
          return sendError(
            reply,
            400,
            'legacy_auto_discount_not_enableable',
            'Legacy auto-discount rules cannot be enabled; create a v1 rule.',
          );
        }
      }
      const updated = await prisma.autoDiscount.update({
        where: { id: params.data.id },
        data: { active: body.data.active },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'auto_discount.update',
        resource: 'auto_discount',
        resourceId: String(updated.id),
        diffJson: { active: updated.active },
      });

      return reply.send({
        ok: true,
        item: {
          id: updated.id,
          name: updated.name,
          condition: updated.condition,
          off: updated.off,
          active: updated.active,
          createdAt: Number(updated.createdAt),
        },
      });
    } catch (err) {
      if (isPrismaNotFound(err)) {
        return sendError(reply, 404, 'auto_discount_not_found', 'Auto-discount not found.');
      }
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin auto-discount update error: ${msg}`);
      return sendError(reply, 500, 'failed_to_update_auto_discount', 'Failed to update auto-discount.');
    }
  });

  // ── 9. Push Tasks ──────────────────────────────────────────────────
  /**
   * 站内公告通知投递（ADR-0038 禁止自由文本群发）。
   *
   * `title` 只是**内部任务名**，唯一合法形状是 `announcement:<公告编号>`；
   * 用户收到的永远是封闭词表里的固定模板，不读取任务标题，也不读取公告正文。
   * 只有当前有效（`listActiveAnnouncements` 那一条查询裁决）的公告可关联。
   */
  const parsePushAnnouncementId = (title: string): number | null => {
    const matched = PUSH_ANNOUNCEMENT_TITLE.exec(title);
    if (matched === null) return null;
    const id = Number(matched[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  };

  const parsePushTarget = (
    target: string,
  ): { readonly kind: 'all' } | { readonly kind: 'user'; readonly userId: number } | null => {
    if (target === 'all') return { kind: 'all' };
    const matched = /^user:([1-9]\d{0,9})$/.exec(target);
    if (matched === null) return null;
    const userId = Number(matched[1]);
    if (!Number.isSafeInteger(userId) || userId <= 0 || userId > 2147483647) return null;
    return { kind: 'user', userId };
  };

  class PushDeliveryError extends Error {
    constructor(
      readonly statusCode: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = 'PushDeliveryError';
    }
  }

  const pushTaskProjection = (task: {
    id: number;
    title: string;
    target: string | null;
    status: string;
    sentAt: bigint | null;
  }, sentAt: bigint | null) => ({
    id: task.id,
    title: task.title,
    target: task.target ?? '—',
    status: task.status,
    at: sentAt === null ? '—' : formatShortAt(sentAt),
    ...(sentAt === null ? {} : { sentAt: Number(sentAt) }),
  });

  fastify.post('/push-tasks', async (req, reply) => {
    const body = PushTaskCreateSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, 'invalid_push_task_payload', 'Invalid push task payload.');
    }

    try {
      const announcementId = parsePushAnnouncementId(body.data.title);
      if (announcementId === null || !parsePushTarget(body.data.target)) {
        return sendError(reply, 400, 'invalid_push_task_payload', 'Invalid push task payload.');
      }
      const active = await listActiveAnnouncements(Date.now());
      if (!active.some((announcement) => announcement.id === announcementId)) {
        return sendError(
          reply,
          409,
          'announcement_not_active',
          'Push task must reference a currently active announcement.',
        );
      }
      const created = await prisma.pushTask.create({
        data: {
          title: body.data.title,
          target: body.data.target,
          status: 'draft',
          createdAt: BigInt(Date.now()),
        },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'push_task.create',
        resource: 'push_task',
        resourceId: String(created.id),
        diffJson: { status: created.status, target: created.target },
      });

      return reply.send({
        ok: true,
        item: { ...pushTaskProjection(created, created.sentAt), createdAt: Number(created.createdAt) },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin push task create error: ${msg}`);
      return sendError(reply, 500, 'failed_to_create_push_task', 'Failed to create push task.');
    }
  });

  fastify.post('/push-tasks/:id/send', async (req, reply) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      return sendError(reply, 400, 'invalid_push_task_id', 'Invalid push task id.');
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        const existing = await tx.pushTask.findUnique({ where: { id: params.data.id } });
        if (existing === null) {
          throw new PushDeliveryError(404, 'push_task_not_found', 'Push task not found.');
        }
        if (existing.status === 'delivered') {
          return { delivered: false, task: existing, recipientCount: 0 };
        }
        if (existing.status === 'sent') {
          throw new PushDeliveryError(
            409,
            'legacy_push_task_not_deliverable',
            'Historical sent push task has no delivery credential.',
          );
        }
        if (existing.status !== 'draft') {
          throw new PushDeliveryError(409, 'push_task_not_deliverable', 'Push task is not deliverable.');
        }

        const announcementId = parsePushAnnouncementId(existing.title);
        const target = existing.target === null ? null : parsePushTarget(existing.target);
        if (announcementId === null || target === null) {
          throw new PushDeliveryError(
            409,
            'legacy_push_task_draft',
            'Legacy push draft is not linked to an announcement with an explicit target.',
          );
        }

        const now = Date.now();
        const active = await listActiveAnnouncements(now, tx);
        if (!active.some((announcement) => announcement.id === announcementId)) {
          throw new PushDeliveryError(
            409,
            'announcement_not_active',
            'Push task must reference a currently active announcement.',
          );
        }

        let recipientIds: number[];
        if (target.kind === 'all') {
          const users = await tx.user.findMany({ where: { isVerified: 1 }, select: { id: true } });
          recipientIds = users.map((user) => user.id);
        } else {
          const user = await tx.user.findUnique({
            where: { id: target.userId, isVerified: 1 },
            select: { id: true },
          });
          recipientIds = user === null ? [] : [target.userId];
        }
        if (recipientIds.length === 0) {
          throw new PushDeliveryError(409, 'push_task_no_recipients', 'Push task has no recipients.');
        }

        const sentAt = BigInt(now);
        const claimed = await tx.pushTask.updateMany({
          where: { id: existing.id, status: 'draft' },
          data: { status: 'delivered', sentAt },
        });
        if (claimed.count === 0) {
          const current = await tx.pushTask.findUnique({ where: { id: existing.id } });
          if (current === null) {
            throw new PushDeliveryError(404, 'push_task_not_found', 'Push task not found.');
          }
          if (current.status === 'delivered') {
            return { delivered: false, task: current, recipientCount: 0 };
          }
          if (current.status === 'sent') {
            throw new PushDeliveryError(
              409,
              'legacy_push_task_not_deliverable',
              'Historical sent push task has no delivery credential.',
            );
          }
          throw new PushDeliveryError(409, 'push_task_not_deliverable', 'Push task is not deliverable.');
        }

        if (target.kind === 'all') {
          const inserted = await tx.accountNotification.createMany({
            data: recipientIds.map(userId => ({
              userId, kind: 'announcement-published', payload: { announcementId }, createdAt: sentAt,
            })),
          });
          if (inserted.count !== recipientIds.length) throw new Error('Incomplete delivery');
        } else {
          await createNotification(tx, {
            userId: target.userId,
            kind: 'announcement-published',
            payload: { announcementId },
            createdAt: now,
          });
        }

        return {
          delivered: true,
          task: { ...existing, status: 'delivered', sentAt },
          recipientCount: recipientIds.length,
        };
      });

      if (result.delivered) {
        recordAdminAudit({
          actorUserId: getAuthUser(req).userId,
          action: 'push_task.send',
          resource: 'push_task',
          resourceId: String(result.task.id),
          diffJson: {
            status: result.task.status,
            sentAt: result.task.sentAt === null ? null : Number(result.task.sentAt),
            recipientCount: result.recipientCount,
          },
        });
      }

      return reply.send({
        ok: true,
        item: pushTaskProjection(result.task, result.task.sentAt),
      });
    } catch (err) {
      if (err instanceof PushDeliveryError) {
        return sendError(reply, err.statusCode, err.code, err.message);
      }
      if (isPrismaNotFound(err)) {
        return sendError(reply, 404, 'push_task_not_found', 'Push task not found.');
      }
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin push task send error: ${msg}`);
      return sendError(reply, 500, 'failed_to_send_push_task', 'Failed to send push task.');
    }
  });

  // ── 10. Moderation Decisions ───────────────────────────────────────
  fastify.post('/moderation/:id/decide', async (req, reply) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      return sendError(reply, 400, 'invalid_moderation_id', 'Invalid moderation item id.');
    }
    const body = ModerationDecideSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, 'invalid_moderation_decision', 'Invalid moderation decision payload.');
    }

    try {
      const updated = await prisma.moderationItem.update({
        where: { id: params.data.id },
        data: { status: body.data.status },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'moderation.decide',
        resource: 'moderation_item',
        resourceId: String(updated.id),
        reason: body.data.reason ?? null,
        diffJson: { status: updated.status },
      });

      return reply.send({
        ok: true,
        item: {
          id: updated.id,
          item: updated.item,
          author: updated.author ?? '—',
          kind: updated.kind,
          status: updated.status,
          at: formatShortAt(updated.createdAt),
        },
      });
    } catch (err) {
      if (isPrismaNotFound(err)) {
        return sendError(reply, 404, 'moderation_item_not_found', 'Moderation item not found.');
      }
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin moderation decide error: ${msg}`);
      return sendError(reply, 500, 'failed_to_decide_moderation', 'Failed to update moderation item.');
    }
  });

  // ── 11. Experiments ────────────────────────────────────────────────
  fastify.post('/experiments', async (req, reply) => {
    const body = ExperimentCreateSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, 'invalid_experiment_payload', 'Invalid experiment payload.');
    }

    try {
      const created = await prisma.experiment.create({
        data: {
          name: body.data.name,
          hypothesis: body.data.hypothesis,
          status: body.data.status,
          lift: body.data.lift ?? null,
          createdAt: BigInt(Date.now()),
        },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'experiment.create',
        resource: 'experiment',
        resourceId: String(created.id),
        diffJson: { status: created.status, lift: created.lift },
      });

      return reply.send({
        ok: true,
        item: {
          id: created.id,
          name: created.name,
          hypothesis: created.hypothesis,
          status: created.status,
          lift: created.lift ?? '—',
          createdAt: Number(created.createdAt),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin experiment create error: ${msg}`);
      return sendError(reply, 500, 'failed_to_create_experiment', 'Failed to create experiment.');
    }
  });

  fastify.patch('/experiments/:id', async (req, reply) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      return sendError(reply, 400, 'invalid_experiment_id', 'Invalid experiment id.');
    }
    const body = ExperimentPatchSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, 'invalid_experiment_update', 'Invalid experiment update payload.');
    }

    try {
      const updated = await prisma.experiment.update({
        where: { id: params.data.id },
        data: {
          ...(body.data.status !== undefined ? { status: body.data.status } : {}),
          ...(body.data.lift !== undefined ? { lift: body.data.lift } : {}),
        },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'experiment.update',
        resource: 'experiment',
        resourceId: String(updated.id),
        diffJson: { status: updated.status, lift: updated.lift },
      });

      return reply.send({
        ok: true,
        item: {
          id: updated.id,
          name: updated.name,
          hypothesis: updated.hypothesis,
          status: updated.status,
          lift: updated.lift ?? '—',
          createdAt: Number(updated.createdAt),
        },
      });
    } catch (err) {
      if (isPrismaNotFound(err)) {
        return sendError(reply, 404, 'experiment_not_found', 'Experiment not found.');
      }
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Logger.error(`Admin experiment update error: ${msg}`);
      return sendError(reply, 500, 'failed_to_update_experiment', 'Failed to update experiment.');
    }
  });

  // ── 12. Sanitized Export Tasks ─────────────────────────────────────
  fastify.post('/export-tasks', async (req, reply) => {
    const body = ExportTaskCreateSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, 'invalid_export_task_payload', 'Invalid export task payload.');
    }
    const scope = parseExportScope(body.data.scope);
    if (scope === null) {
      return sendError(
        reply,
        400,
        'invalid_export_scope',
        'Export scope must be "all" or "user:<positive integer>".',
      );
    }

    try {
      // Compile the snapshot before creating the task so an invalid export
      // never leaves a pending task behind.
      const compiled = await compileSanitizedExportCsv(body.data.kind, scope);
      const tasks = prisma.exportTask;
      const created = await tasks.create({
        data: {
          kind: body.data.kind,
          scope: scope.canonical,
          status: 'pending',
          createdAt: BigInt(Date.now()),
        },
      });

      const doneTask = await tasks.update({
        where: { id: created.id },
        data: { status: 'done', snapshotCsv: compiled.csv },
      });

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'export_task.create',
        resource: 'export_task',
        resourceId: String(doneTask.id),
        diffJson: { kind: doneTask.kind, scope: doneTask.scope ?? '—', status: doneTask.status },
      });

      return reply.send({
        ok: true,
        limit: EXPORT_ROW_LIMIT,
        truncated: compiled.truncated,
        item: {
          id: doneTask.id,
          kind: doneTask.kind,
          scope: doneTask.scope ?? '—',
          status: doneTask.status,
          at: formatShortAt(doneTask.createdAt),
          createdAt: Number(doneTask.createdAt),
        },
      });
    } catch (err) {
      Logger.error('Admin export task create failed');
      return sendError(reply, 500, 'failed_to_create_export_task', 'Failed to create export task.');
    }
  });

  fastify.get('/export-tasks/:id/download', async (req, reply) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      return sendError(reply, 400, 'invalid_export_task_id', 'Invalid export task id.');
    }

    try {
      const task = await prisma.exportTask.findUnique({ where: { id: params.data.id } });
      if (!task) {
        return sendError(reply, 404, 'export_task_not_found', 'Export task not found.');
      }
      if (!(EXPORT_KINDS as readonly string[]).includes(task.kind)) {
        return sendError(reply, 400, 'unsupported_export_kind', 'Unsupported export kind.');
      }

      const snapshot = typeof task.snapshotCsv === 'string' && task.snapshotCsv !== '' ? task.snapshotCsv : null;
      if (task.status !== 'done' || snapshot === null) {
        return sendError(
          reply,
          409,
          'export_snapshot_unavailable',
          'Export snapshot is unavailable for this task.',
        );
      }
      const age = Date.now() - Number(task.createdAt);
      if (!Number.isFinite(age) || age >= EXPORT_SNAPSHOT_TTL_MS) {
        return sendError(
          reply,
          410,
          'export_snapshot_expired',
          'Export snapshot has expired after 24 hours.',
        );
      }

      recordAdminAudit({
        actorUserId: getAuthUser(req).userId,
        action: 'export_task.download',
        resource: 'export_task',
        resourceId: String(task.id),
        diffJson: { kind: task.kind, scope: task.scope ?? '—' },
      });

      return reply
        .header('cache-control', 'private, no-store')
        .header('content-type', 'text/csv; charset=utf-8')
        .header(
          'content-disposition',
          `attachment; filename="heyta-${task.kind}-${String(task.id)}.csv"`,
        )
        .send(snapshot);
    } catch (err) {
      Logger.error('Admin export download failed');
      return sendError(reply, 500, 'failed_to_download_export', 'Failed to download export.');
    }
  });
};

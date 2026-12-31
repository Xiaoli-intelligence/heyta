/**
 * Client telemetry ingestion and user feedback HTTP routes (`/api/*`).
 * =====================================================================
 *
 * - `POST /telemetry/batch`: accepts scrubbed product telemetry events and
 *   client anomaly reports (supports both authenticated and anonymous boot/crash
 *   reports via optional bearer token resolution).
 * - `POST /feedback`: authenticated user feedback submission.
 * - `GET /feedback/mine`: latest 50 feedback items submitted by the current user.
 */
import type { Prisma } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { qualitySample } from '../admin/sync-quality';
import { sendError } from '../api-error';
import { verifyToken } from '../auth';
import { prisma } from '../db';
import { Logger } from '../logger';
import { authenticate, getAuthUser } from '../middleware';
import {
  sanitizeTelemetryText,
  scrubTelemetryProps,
  stripUrlQuery,
  truncateTelemetryString,
} from './anomaly-recorder';

const TelemetryEventItemSchema = z.object({
  eventName: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(60).default('product'),
  route: z.string().trim().max(400).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  clientOccurredAt: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
});

const ClientAnomalyItemSchema = z.object({
  kind: z.string().trim().min(1).max(60),
  route: z.string().trim().max(400).optional(),
  selector: z.string().trim().max(200).optional(),
  blockingSelector: z.string().trim().max(200).optional(),
  message: z.string().trim().min(1).max(1000),
  errorCode: z.string().trim().max(100).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
  occurredAt: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
});

const TelemetryBatchSchema = z.object({
  platform: z.string().trim().min(1).max(32).optional(),
  appVersion: z.string().trim().min(1).max(64).optional(),
  sessionId: z.string().trim().min(1).max(128).optional(),
  events: z.array(TelemetryEventItemSchema).max(50).optional(),
  anomalies: z.array(ClientAnomalyItemSchema).max(30).optional(),
});

const FeedbackCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  detail: z.string().trim().max(2000).optional(),
  kind: z.enum(['bug', 'feature', 'billing', 'other']).default('other'),
  platform: z.string().trim().min(1).max(32).optional(),
  appVersion: z.string().trim().min(1).max(64).optional(),
});

function serializeFeedbackItem(row: {
  id: number;
  userId: number | null;
  title: string;
  detail: string | null;
  kind: string;
  status: string;
  appVersion: string | null;
  platform: string | null;
  replyNote: string | null;
  createdAt: bigint;
  updatedAt: bigint;
}) {
  return {
    id: row.id,
    userId: row.userId,
    title: row.title,
    detail: row.detail,
    kind: row.kind,
    status: row.status,
    appVersion: row.appVersion,
    platform: row.platform,
    replyNote: row.replyNote,
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
  };
}

/**
 * Resolves `userId` if a valid Bearer JWT is attached, or returns `null` so
 * anonymous boot/crash telemetry never fails with 401.
 */
async function resolveOptionalUserId(req: FastifyRequest): Promise<number | null> {
  if (req.user?.userId !== undefined) return req.user.userId;
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (token === '') return null;
  try {
    const result = await verifyToken(token);
    return result.valid ? result.userId : null;
  } catch {
    return null;
  }
}

export const telemetryRoutes = async (fastify: FastifyInstance): Promise<void> => {
  fastify.post(
    '/telemetry/batch',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = TelemetryBatchSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(reply, 400, 'invalid_telemetry_batch', 'Invalid telemetry batch payload.');
      }

      const userId = await resolveOptionalUserId(req);
      const nowMs = Date.now();
      const receivedAt = BigInt(nowMs);
      const platform = parsed.data.platform ?? 'web';
      const appVersion = parsed.data.appVersion ?? null;
      const sessionId = parsed.data.sessionId ?? null;

      const events = parsed.data.events ?? [];
      const anomalies = parsed.data.anomalies ?? [];

      const eventRows = events.filter(ev => ev.eventName !== 'sync_quality' ||
        (userId !== null && qualitySample(ev.props) !== null)).map((ev) => {
        const quality = ev.eventName === 'sync_quality';
        const scrubbedProps = scrubTelemetryProps(ev.props);
        return {
          userId,
          sessionId: quality ? null : sessionId,
          eventName: truncateTelemetryString(ev.eventName, 120),
          category: quality ? 'sync' : truncateTelemetryString(ev.category, 60),
          platform,
          appVersion,
          route: !quality && ev.route !== undefined ? stripUrlQuery(ev.route) : null,
          ...(scrubbedProps !== undefined ? { propsJson: scrubbedProps as Prisma.InputJsonValue } : {}),
          clientOccurredAt: BigInt(ev.clientOccurredAt ?? nowMs),
          receivedAt,
        };
      });

      const anomalyRows = anomalies.map((an) => {
        const scrubbedMeta = scrubTelemetryProps(an.meta);
        return {
          userId,
          kind: truncateTelemetryString(an.kind, 60),
          platform,
          appVersion,
          route: an.route !== undefined ? stripUrlQuery(an.route) : null,
          selector: an.selector !== undefined ? truncateTelemetryString(an.selector, 200) : null,
          blockingSelector:
            an.blockingSelector !== undefined ? truncateTelemetryString(an.blockingSelector, 200) : null,
          message: sanitizeTelemetryText(an.message, 500) || 'Client anomaly',
          errorCode: an.errorCode !== undefined ? truncateTelemetryString(an.errorCode, 100) : null,
          ...(scrubbedMeta !== undefined ? { metaJson: scrubbedMeta as Prisma.InputJsonValue } : {}),
          occurredAt: BigInt(an.occurredAt ?? nowMs),
          receivedAt,
        };
      });

      try {
        // 同一批混有两类记录时共同提交，避免第二次写入失败导致第一批重复计数。
        const writes = [];
        if (eventRows.length) writes.push(prisma.telemetryEvent.createMany({ data: eventRows }));
        if (anomalyRows.length) writes.push(prisma.clientAnomalyEvent.createMany({ data: anomalyRows }));
        if (writes.length) await prisma.$transaction(writes);
        return reply.send({
          ok: true,
          acceptedEvents: eventRows.length,
          acceptedAnomalies: anomalyRows.length,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unknown error';
        Logger.error(`Telemetry batch ingestion failed: ${msg}`);
        return sendError(reply, 500, 'failed_to_ingest_telemetry', 'Failed to store telemetry batch.');
      }
    },
  );

  fastify.post(
    '/feedback',
    { preHandler: authenticate, config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      const parsed = FeedbackCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(reply, 400, 'invalid_feedback_payload', 'Invalid feedback payload.');
      }

      const { userId } = getAuthUser(req);
      const now = BigInt(Date.now());
      const detail = parsed.data.detail && parsed.data.detail.length > 0 ? parsed.data.detail : null;

      try {
        const created = await prisma.feedback.create({
          data: {
            userId,
            title: parsed.data.title,
            detail,
            kind: parsed.data.kind,
            status: 'open',
            platform: parsed.data.platform ?? null,
            appVersion: parsed.data.appVersion ?? null,
            createdAt: now,
            updatedAt: now,
          },
        });
        const item = serializeFeedbackItem(created);
        return reply.send({ ok: true, id: item.id, item });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unknown error';
        Logger.error(`Feedback submission failed: ${msg}`);
        return sendError(reply, 500, 'failed_to_submit_feedback', 'Failed to submit feedback.');
      }
    },
  );

  fastify.get(
    '/feedback/mine',
    { preHandler: authenticate, config: { rateLimit: { max: 60, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      const { userId } = getAuthUser(req);
      try {
        const rows = await prisma.feedback.findMany({
          where: { userId },
          orderBy: { id: 'desc' },
          take: 50,
        });
        return reply.send({
          items: rows.map(serializeFeedbackItem),
          total: rows.length,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unknown error';
        Logger.error(`Feedback list failed: ${msg}`);
        return sendError(reply, 500, 'failed_to_load_feedback', 'Failed to load your feedback.');
      }
    },
  );
};

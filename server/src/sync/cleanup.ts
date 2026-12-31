import { getSyncService } from './sync.service';
import { Logger } from '../logger';
import { purgeExpiredAiUsageCounters } from '../ai/metering';
import { runBillingReconciliation } from '../billing/reconcile-job';
import { createPrismaSqlExecutor, expireStaleOrders } from '../billing/pricing-store';
import { prisma } from '../db';
import { DEFAULT_SYNC_CONFIG, MS_PER_DAY } from './sync.types';
import { MIN_CHECKPOINT_SAFE_APP_VERSION } from './checkpoint-gate';
import { vaultKeyMigrationService } from './services/vault-key-migration.service';
import { purgeExpiredAutomationEvents } from '../automation/rules';
import { sweepExpiredAccountCredentials } from '../account/credential-sweep';
import { purgeExpiredAutomationEntitlementTicketUses, purgeRetiredAutomationEntitlementClocks } from '../automation/entitlement-ticket';

let cleanupTimer: NodeJS.Timeout | null = null;
let initialCleanupTimer: NodeJS.Timeout | null = null;
const reconcileTimers: Set<NodeJS.Timeout> = new Set();

// Spread post-cleanup reconciles so we never run more than one
// calculateStorageUsage scan per RECONCILE_INTERVAL_MS across the whole pool.
// Bounded by 1h total budget — beyond that, drift is left for the next day.
const RECONCILE_INTERVAL_MS = 5_000;
const RECONCILE_BUDGET_MS = 60 * 60 * 1000;
const INITIAL_CLEANUP_DELAY_MS = 10_000;
// Grace window before an abandoned (never-verified, nothing in flight) account is
// deleted — reuses the unified retention period rather than adding a second knob.
const UNVERIFIED_USER_GRACE_MS = DEFAULT_SYNC_CONFIG.retentionMs;

/**
 * Runs all cleanup tasks in a single daily job.
 * Uses the unified retentionMs for all time-based cleanup.
 */
const runDailyCleanup = async (): Promise<void> => {
  const syncService = getSyncService();
  const cutoffTime = Date.now() - DEFAULT_SYNC_CONFIG.retentionMs;

  // The download handler enforces expiry even when the daily sweep is delayed.
  try {
    await prisma.exportTask.updateMany({
      where: { createdAt: { lte: BigInt(Date.now() - MS_PER_DAY) }, snapshotCsv: { not: null } },
      data: { snapshotCsv: null, status: 'expired' },
    });
    await prisma.telemetryEvent.deleteMany({
      where: { eventName: 'sync_quality', receivedAt: { lt: BigInt(Date.now() - 2 * MS_PER_DAY) } },
    });
  } catch {
    Logger.warn('Admin snapshot or sync quality cleanup deferred');
  }

  // 1. Delete old operations (covered by snapshots)
  try {
    const { totalDeleted, affectedUserIds } =
      await syncService.deleteOldSyncedOpsForAllUsers(cutoffTime);
    // Logged unconditionally, INCLUDING zero. The 2026-08 fleet-wide retention outage was
    // diagnosable only as an absence — an ERROR line with no accompanying "removed N" line
    // — because this was gated on `totalDeleted > 0`, which makes "the sweep ran and had
    // nothing to do" indistinguishable from "the sweep never got that far" in the log.
    Logger.info(
      `Cleanup [old-ops]: removed ${totalDeleted} entries (affected ${affectedUserIds.length} users)`,
    );
    // Storage counter is maintained incrementally on uploads. Doing one full
    // pg_column_size scan per affected user inside this loop was a DoS — but
    // skipping reconcile entirely lets counters drift stale-high forever, so
    // every active user eventually hits the quota-miss reconcile path at the
    // same time. Spread reconciles over RECONCILE_BUDGET_MS instead: at most
    // one scan per RECONCILE_INTERVAL_MS, fire-and-forget.
    scheduleDeferredReconciles(affectedUserIds);
  } catch (error) {
    Logger.error(`Cleanup [old-ops] failed: ${error}`);
  }

  // 2. Delete stale devices (not seen within retention period)
  try {
    const deleted = await syncService.deleteStaleDevices(cutoffTime);
    if (deleted > 0) {
      Logger.info(`Cleanup [stale-devices]: removed ${deleted} entries`);
    }
  } catch (error) {
    Logger.error(`Cleanup [stale-devices] failed: ${error}`);
  }

  // 2b. Checkpoint gate (#9962), read-only. Logged unconditionally: this count
  // is what decides when an automatic client checkpoint cadence can be enabled,
  // and it should be visible falling toward "all safe" run by run.
  try {
    const gate = await syncService.summarizeCheckpointGate(cutoffTime);
    Logger.info(
      `Cleanup [checkpoint-gate]: ${gate.safeAccounts} of ${gate.totalAccounts} account(s) ` +
        `with a device inside retention run only clients >= ${MIN_CHECKPOINT_SAFE_APP_VERSION}; ` +
        `${gate.unversionedDevices} device(s) report no version.`,
    );
  } catch (error) {
    Logger.error(`Cleanup [checkpoint-gate] failed: ${error}`);
  }

  // 3. Clean up expired rate limit counters
  try {
    const deleted = syncService.cleanupExpiredRateLimitCounters();
    if (deleted > 0) {
      Logger.info(`Cleanup [rate-limits]: removed ${deleted} entries`);
    }
  } catch (error) {
    Logger.error(`Cleanup [rate-limits] failed: ${error}`);
  }

  // 4. Clean up expired request deduplication entries
  try {
    const deleted = syncService.cleanupExpiredRequestDedupEntries();
    if (deleted > 0) {
      Logger.info(`Cleanup [request-dedup]: removed ${deleted} entries`);
    }
  } catch (error) {
    Logger.error(`Cleanup [request-dedup] failed: ${error}`);
  }

  // 5. Delete expired pending passkey registrations (expiry is otherwise only
  // checked at read time, so abandoned rows would be retained forever)
  try {
    const deleted = await syncService.deleteExpiredPendingPasskeyRegistrations(
      Date.now(),
    );
    if (deleted > 0) {
      Logger.info(`Cleanup [pending-passkeys]: removed ${deleted} entries`);
    }
  } catch (error) {
    Logger.error(`Cleanup [pending-passkeys] failed: ${error}`);
  }

  // 5b. Release abandoned vault-rotation staging reservations and ciphertext
  // chunks.  This is bounded so a fleet with many interrupted clients cannot
  // turn the daily cleanup into one unbounded transaction.
  try {
    const expired = await vaultKeyMigrationService.cleanupExpired(100, Date.now());
    Logger.info(`Cleanup [vault-migrations]: expired ${expired} staging session(s)`);
  } catch (error) {
    Logger.error(`Cleanup [vault-migrations] failed: ${error}`);
  }

  // 6. Delete abandoned unverified users (never verified, no registration still
  // in flight, older than the grace window; verified users can never match)
  try {
    const deleted = await syncService.deleteAbandonedUnverifiedUsers(
      Date.now() - UNVERIFIED_USER_GRACE_MS,
    );
    if (deleted > 0) {
      Logger.info(`Cleanup [unverified-users]: removed ${deleted} entries`);
    }
  } catch (error) {
    Logger.error(`Cleanup [unverified-users] failed: ${error}`);
  }

  // 7. Backfill billing: settle orders that were paid before the webhook
  // settlement wiring existed. Payment re-delivery cannot help — the event is
  // already in `payment_events`, so the idempotency gate answers 200 and does
  // nothing. Repeatable: the candidate query only sees pending/expired orders,
  // and settling flips them to paid, so a second run finds nothing (and a
  // concurrent duplicate returns `already-paid` without writing).
  // Logged unconditionally (including zero), same reason as [old-ops]: a sweep
  // that ran is indistinguishable from one that never got there otherwise.
  try {
    const report = await runBillingReconciliation({}, Date.now);
    Logger.info(
      `Cleanup [billing-reconcile]: settled ${report.settled} of ${report.scanned} candidate(s) ` +
        `(skipped ${report.skipped}, refused ${report.refused})`,
    );
    for (const outcome of report.outcomes) {
      if (outcome.settlement !== null && outcome.settlement.outcome !== 'granted') {
        // "有一笔钱没能补上权益"的每一条都必须可查，不能只留一个计数。
        Logger.warn('Cleanup [billing-reconcile]: 候选未被授予', {
          orderId: outcome.orderId,
          outTradeNo: outcome.outTradeNo,
          outcome: outcome.settlement.outcome,
        });
      }
    }
  } catch (error) {
    Logger.error(`Cleanup [billing-reconcile] failed: ${error}`);
  }

  // 7b. Release coupon quota from abandoned checkouts and expire stale orders.
  //
  // 🔴 `expireStaleOrders` 此前**没有生产调用方**（崩溃审计 2026-11-08 · U09 #2）。
  // 它自己的注释写着"这是一个**必须真的在跑**的后台任务，不是可选的优化"，
  // 而实际上只有 `.pglite.spec` 调它。后果不是崩溃，是**静默的预算泄漏**：
  // `coupon_redemptions` 的 `reserved` 行永久占着 `maxRedemptions` 名额，
  // 于是"限量 N 张"的券在 N 个人点开收银台后**再也领不到** ——
  // 而那 N 个人可能一个都没付钱。
  //
  // 与 billing-reconcile 同一位置、同一取数方式（都写在 cleanup 的定时里），
  // 同样**无条件打日志含 0**：跑了但扫到 0 与根本没跑，从日志上必须能分开。
  try {
    const swept = await expireStaleOrders(createPrismaSqlExecutor(prisma), { now: Date.now() });
    Logger.info(
      `Cleanup [coupon-expiry]: released ${swept.redemptions} redemption(s), ` +
        `expired ${swept.orders} order(s)`,
    );
  } catch (error) {
    Logger.error(`Cleanup [coupon-expiry] failed: ${error}`);
  }

  // 8. Expire managed-AI usage counters. This is the **only** thing that makes
  // the "retained for N days" line in the AI disclosure true — the number is
  // published in the UI and in the legal texts, so a retention period with no
  // sweep is a promise nothing executes (ADR-0054 §8 named exactly this gap).
  // Logged unconditionally, INCLUDING zero, same reason as [old-ops]: "the sweep
  // ran and had nothing to do" must stay distinguishable from "it never got here".
  try {
    const { deleted } = await purgeExpiredAiUsageCounters();
    Logger.info(`Cleanup [ai-usage-counters]: removed ${deleted} row(s)`);
  } catch (error) {
    Logger.error(`Cleanup [ai-usage-counters] failed: ${error}`);
  }

  try {
    const deleted = await purgeExpiredAutomationEvents(new Date());
    Logger.info(`Cleanup [automation-events]: removed ${deleted} expired ciphertext row(s)`);
  } catch (error) {
    Logger.error(`Cleanup [automation-events] failed: ${error}`);
  }

  try {
    const deleted = await purgeExpiredAutomationEntitlementTicketUses(new Date());
    Logger.info(`Cleanup [automation-entitlement-tickets]: removed ${deleted} replay nonce row(s)`);
  } catch (error) {
    Logger.error(`Cleanup [automation-entitlement-tickets] failed: ${error}`);
  }

  // 时钟高水位：**必须排在 nonce 之后** —— 一台 installation 只要还有票据消费行就还不算退役，
  // 而上一趟刚把过期的 nonce 摘掉，这一趟才看得见那些"最后一引用已消失"的时钟行。
  try {
    const deleted = await purgeRetiredAutomationEntitlementClocks(new Date());
    Logger.info(`Cleanup [automation-entitlement-clocks]: removed ${deleted} retired installation clock row(s)`);
  } catch (error) {
    Logger.error(`Cleanup [automation-entitlement-clocks] failed: ${error}`);
  }

  // 9. 过期的**账号凭据列**、过期/无人在等的换绑请求行、过了 JWT 生命周期的会话行，
  //    以及孤儿会话（未激活 + 无口令的账号身上那些不该存在的 `access_sessions` 行）。
  // 🔴 这一条是"一次性令牌"与"留存 N 天"那两句对外政策的执行者：政策写的是形状
  // （只存 SHA-256、过期即无用），只有这一趟能把 hex 从库里拿掉。没有它，那句"一次性"
  // 说的只是"验证那一步会拒"，而那一串哈希与它的过期时刻会留到备份滚完为止 ——
  // 换绑那一行还多带一份**新邮箱明文**（`pending_email`）。
  // 计数为 0 也记日志（与 [old-ops]、[ai-usage-counters] 同一条理由）。
  // ⚠️ `orphan-sessions` 那一格**正常应当永远是 0**：它不是"清扫在正常工作"的计数量，
  // 而是"又有人在事务外铸了会话"的信号（见 `purgeOrphanSessions` 上面第 ② 段）。
  try {
    const swept = await sweepExpiredAccountCredentials(Date.now());
    Logger.info(
      `Cleanup [account-credentials]: verification=${swept.verificationTokens} ` +
        `reset=${swept.resetTokens} recovery=${swept.recoveryTokens} login=${swept.loginTokens} ` +
        `change-requests=${swept.changeRequests} sessions=${swept.sessions} ` +
        `orphan-sessions=${swept.orphanSessions}`,
    );
  } catch (error) {
    Logger.error(`Cleanup [account-credentials] failed: ${error}`);
  }
};

export const startCleanupJobs = (): void => {
  Logger.info('Starting daily cleanup job...');

  // Brief warmup before the first pass; the per-batch/per-run throttles in
  // deleteOldSyncedOpsForAllUsers keep the work bounded so this delay only
  // needs to cover startup tasks, not the cleanup itself.
  initialCleanupTimer = setTimeout(() => {
    initialCleanupTimer = null;
    void runDailyCleanup();
  }, INITIAL_CLEANUP_DELAY_MS);
  initialCleanupTimer.unref();

  // Schedule recurring daily cleanup
  cleanupTimer = setInterval(() => {
    void runDailyCleanup();
  }, MS_PER_DAY);
  cleanupTimer.unref();

  Logger.info('Daily cleanup job scheduled');
};

export const stopCleanupJobs = (): void => {
  if (initialCleanupTimer) {
    clearTimeout(initialCleanupTimer);
    initialCleanupTimer = null;
  }
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  for (const t of reconcileTimers) clearTimeout(t);
  reconcileTimers.clear();
  Logger.info('Cleanup jobs stopped');
};

const scheduleDeferredReconciles = (userIds: number[]): void => {
  if (userIds.length === 0) return;
  const maxScheduled = Math.min(
    userIds.length,
    Math.floor(RECONCILE_BUDGET_MS / RECONCILE_INTERVAL_MS),
  );
  // S1: `userIds` arrives in a deterministic order (no Math.random), so the
  // tail rolls over to the next pass rather than being reshuffled. It is NOT
  // stalest-first any more: since #9688 the sweep only reads snapshotAt for
  // users still holding a cached snapshot blob, and under the mandatory-E2EE
  // gate that is almost nobody — everyone else ties and drains in userId
  // order. See StorageQuotaService.deleteOldSyncedOpsForAllUsers.
  if (maxScheduled < userIds.length) {
    Logger.warn(
      `Cleanup [reconcile]: budget covers ${maxScheduled}/${userIds.length} users; ` +
        `the remainder rolls over to the next pass`,
    );
  }
  const syncService = getSyncService();
  for (let i = 0; i < maxScheduled; i++) {
    const userId = userIds[i];
    let timer!: NodeJS.Timeout;
    timer = setTimeout(() => {
      reconcileTimers.delete(timer);
      void syncService.updateStorageUsage(userId).catch((err) => {
        Logger.warn(
          `Cleanup [reconcile] user=${userId} failed: ${
            err instanceof Error ? err.message : err
          }`,
        );
      });
    }, i * RECONCILE_INTERVAL_MS);
    timer.unref();
    reconcileTimers.add(timer);
  }
};

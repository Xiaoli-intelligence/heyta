/**
 * 操作日志存储（**适配器无关**）
 * ==============================
 *
 * 实现 {@link OpLogStore}。这是同步系统的本地事实来源。
 *
 * 🔴 **它不属于 IndexedDB。**
 *
 * 它原本叫 `IndexedDbOpLogStore` 并放在 `indexeddb/` 下 —— 但实测它
 * **一行 IndexedDB API 都没用**，只依赖 `DbAdapter` / `DbTx` / `DbKeyRange`。
 * 名字和目录在撒谎，而代价是实质的：任何看代码的人都会以为换到 SQLite
 * 需要**再写一个 op-log store**，于是真的去写第二个实现 ——
 * 而两份同步逻辑实现不可能保持一致，那等于数据损坏（ADR-0003 §3.3）。
 *
 * 现在它按真实能力命名与位置放置：**换任何 `DbAdapter` 实现，op-log 层零改动。**
 * 这是 ADR-0003「同一套接口、同一套测试」最直接的体现。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 两个不能妥协的正确性要求：
 *
 * 1. **`appendBatchSkipDuplicates` 必须原子且幂等。**
 *    同一批里重复的 opId 和"库里已存在的 opId"都必须被跳过。
 *    实现方式：靠 opId 的**唯一索引** + 捕获 ConstraintError，
 *    **不是**先 getAll 再判断 —— 那有 TOCTOU 竞态：两个并发批次
 *    都会查到"不存在"，然后都尝试写入。
 *
 * 2. **seq 必须无空洞。**
 *    seq 是同步游标的基础。若有空洞（比如失败回滚留下 5 却写了 6），
 *    增量同步会永久漏掉中间的操作 —— **静默丢数据**。
 *    因此写 ops 与更新 `lastLocalSeq` 必须在**同一个事务**里。
 * ─────────────────────────────────────────────────────────────────────────
 */

import type {
  Operation,
  RemoteOperationApplyStorePort,
} from '@heyta/sync-core';
import type { EntityType } from '@heyta/shared-schema';

import type { DbAdapter, DbKeyRange, DbTx } from './db.types.js';
import {
  OpLogStoreError,
  OpLogStoreErrorCode,
  type ImportedAppendResult,
  type MaterializedCheckpoint,
  type OpLogStore,
  type OperationSource,
  type StoredOperation,
} from './op-log-store.js';
import { isValidCheckpoint } from './checkpoint.js';
import {
  META_FIELDS,
  META_KEYS,
  OP_FIELDS,
  OP_INDEXES,
  STORES,
} from './stores.js';

const MATERIALIZED_CHECKPOINT_KEY = 'materializedCheckpoint';

/**
 * `appendBatchSkipDuplicates` 的结果类型。
 *
 * ⚠️ **从端口派生，而不是从 sync-core 直接 import。**
 * `RemoteOperationAppendResult` 在 sync-core 里是模块内声明、未从入口导出
 * （直接 import 会报 TS2459）。用 ReturnType 派生还有个好处：
 * 上游改了结果形状我们会**自动跟上**，不会各写一份而漂移。
 */
type RemoteAppendResult<TOperation extends Operation<string>> = Awaited<
  ReturnType<
    RemoteOperationApplyStorePort<TOperation>['appendBatchSkipDuplicates']
  >
>;

/** 一次 appendBatch 的本地结果。 */
export interface AppendBatchResult<TOperation extends Operation<string>> {
  appended: TOperation[];
  skipped: TOperation[];
  seqs: number[];
}

export class DbOpLogStore<TOperation extends Operation<string> = Operation>
  implements OpLogStore<TOperation>
{
  constructor(
    private readonly db: DbAdapter,
    /** 压缩阈值：归档时保留多少个最近 op 在热区。 */
    private readonly archiveKeepRecent = 500,
  ) {}

  // ── 写入 ────────────────────────────────────────────────

  async appendLocal(ops: TOperation[]): Promise<number[]> {
    const result = await this.appendBatch(ops, 'local', {});
    return result.seqs;
  }

  /**
   * 追加导入的 op。
   *
   * `appendBatch` 里 `uploadStatus` 的规则是 `source === 'local' ? 'pending' : 'uploaded'`，
   * 所以这里天然得到"不进上传队列"——**这正是想要的**，理由见接口注释
   * （导入的 op 带着别的设备的 `clientId`，上传会被服务端逐条 `INVALID_CLIENT_ID` 拒绝）。
   * 不要为了"让它也能上传"把 source 改成 'local'。
   */
  async appendImported(ops: TOperation[]): Promise<ImportedAppendResult<TOperation>> {
    const result = await this.appendBatch(ops, 'import', {});
    return { appended: result.appended, skipped: result.skipped, seqs: result.seqs };
  }

  async appendBatchSkipDuplicates(
    ops: TOperation[],
    source: 'remote',
    options: { pendingApply: true },
  ): Promise<RemoteAppendResult<TOperation>> {
    const result = await this.appendBatch(ops, source, {
      pendingApply: options.pendingApply,
    });
    // ⚠️ 字段名必须是 writtenOps，不是 appendedOps ——
    // 这是 sync-core 定义的结果契约，写错编译就过不去。
    return {
      writtenOps: result.appended,
      skippedCount: result.skipped.length,
      seqs: result.seqs,
    };
  }

  /**
   * 统一写入路径。
   *
   * ⚠️ 整批在**一个事务**里完成：要么全写，要么全不写。
   * 分批写会在中途失败时留下"只写了一半"的状态，而崩溃恢复无法区分
   * "这批本来就只有这些"还是"写到一半炸了"。
   */
  private async appendBatch(
    ops: TOperation[],
    source: OperationSource,
    flags: { pendingApply?: boolean },
  ): Promise<AppendBatchResult<TOperation>> {
    if (ops.length === 0) return { appended: [], skipped: [], seqs: [] };

    return this.db.transaction(
      [STORES.OPS, STORES.ARCHIVE, STORES.META],
      'readwrite',
      async (tx) => {
        const appended: TOperation[] = [];
        const skipped: TOperation[] = [];
        const seqs: number[] = [];
        // 批内去重：同一批里出现两次的 opId 只算一次
        const seenInBatch = new Set<string>();

        for (const op of ops) {
          if (seenInBatch.has(op.id)) {
            skipped.push(op);
            continue;
          }
          seenInBatch.add(op.id);
          // Both stores share one logical opId namespace. Locking them in the
          // same transaction makes this check atomic with concurrent archiving.
          if (await tx.getKeyFromIndex(STORES.ARCHIVE, OP_INDEXES.OP_ID, op.id) !== undefined) {
            skipped.push(op);
            continue;
          }

          const record: Omit<StoredOperation<TOperation>, 'seq'> = {
            op,
            source,
            // 字符串而不是布尔 —— IndexedDB 不能索引布尔（见 stores.ts）
            applyStatus: flags.pendingApply === true ? 'pending' : 'applied',
            // 本地 op 等待上传；远程 op 我们本来就收到了，无需上传。
            // 导入的 op 同理不进队列 —— 它的 clientId 属于别的设备，上传必被拒（见 appendImported）。
            uploadStatus: source === 'local' ? 'pending' : 'uploaded',
          };

          // 用 addToleratingDuplicate 而不是 try/catch add：
          // 唯一索引冲突必须在**适配器内部** preventDefault，
          // 否则错误冒泡会中止整个事务，把整批写入都回滚掉。
          // 现在这是接口上的正式能力 —— 不再需要 `as` 强转。
          // 那个强转曾经掩盖了"接口没有表达使用者真实需求"这个事实：
          // 新适配器按接口实现，就会在运行时报 "not a function"。
          const outcome = await tx.addToleratingDuplicate(STORES.OPS, record);

          if (!outcome.ok) {
            // 唯一索引冲突 = 这个 opId 已经存在。这是**正常路径**（同步会重复投递）
            skipped.push(op);
            continue;
          }
          appended.push(op);
          seqs.push(outcome.key);
        }

        // 与写 ops 同一事务更新 lastLocalSeq —— 保证 seq 与游标不会脱节
        if (seqs.length > 0) {
          const maxSeq = Math.max(...seqs);
          const current = await readMetaNumber(tx, META_KEYS.LAST_LOCAL_SEQ);
          if (maxSeq > current) {
            await writeMeta(tx, META_KEYS.LAST_LOCAL_SEQ, maxSeq);
          }
        }

        return { appended, skipped, seqs };
      },
    );
  }

  /** 把本地 op 标记成"已应用"（本地 op 写入时就直接标了，这里用于重试）。 */
  async markApplied(seqs: number[]): Promise<void> {
    if (seqs.length === 0) return;
    await this.db.transaction([STORES.OPS], 'readwrite', async (tx) => {
      for (const seq of seqs) {
        const rec = await tx.get<StoredOperation<TOperation>>(STORES.OPS, seq);
        if (rec === undefined) continue;
        // ⚠️ 不传第三个参数（显式 key）：store 用了 keyPath 'seq'，
        // 而 rec.seq 已经在对象里。put(value, key) 在 keyPath 存在时会抛 DataError。
        await tx.put(STORES.OPS, { ...rec, applyStatus: 'applied' });
      }
    });
  }

  async markFailed(opIds: string[]): Promise<void> {
    if (opIds.length === 0) return;
    await this.db.transaction([STORES.OPS], 'readwrite', async (tx) => {
      for (const opId of opIds) {
        const rec = await tx.getFromIndex<StoredOperation<TOperation>>(
          STORES.OPS,
          OP_INDEXES.OP_ID,
          opId,
        );
        if (rec === undefined) continue;
        await tx.put(STORES.OPS, { ...rec, applyStatus: 'failed' });
      }
    });
  }

  /**
   * 合并远程 op 的向量时钟。
   *
   * ⚠️ 这里**不做冲突判定** —— 那是 sync-core 的职责。
   * 存储层只负责把时钟持久化，保证"收到但还没应用"的 op 的时钟
   * 在崩溃后仍然存在（否则重启后会误判并发而丢更新）。
   */
  async mergeRemoteOpClocks(ops: TOperation[]): Promise<void> {
    if (ops.length === 0) return;
    await this.db.transaction([STORES.META], 'readwrite', async (tx) => {
      await writeMeta(
        tx,
        'pendingRemoteClocks',
        ops.map((op) => op.vectorClock ?? {}),
      );
    });
  }

  async markReducersCommittedAndMergeClocks(
    seqs: number[],
    _ops: TOperation[],
    rejectedOpIds?: string[],
  ): Promise<void> {
    await this.markApplied(seqs);
    if (rejectedOpIds !== undefined && rejectedOpIds.length > 0) {
      await this.markFailed(rejectedOpIds);
    }
  }

  /** 清理"全量状态"操作，只保留最新的。返回被清除的条数。 */
  async clearFullStateOpsExcept(excludeIds: string[]): Promise<number> {
    const exclude = new Set(excludeIds);
    let cleared = 0;

    await this.db.transaction([STORES.OPS, STORES.ARCHIVE, STORES.META], 'readwrite', async (tx) => {
      for (const store of [STORES.OPS, STORES.ARCHIVE]) {
        const all = await tx.getAll<StoredOperation<TOperation>>(store);
        for (const rec of all) {
          if (isFullStateOp(rec.op) && !exclude.has(rec.op.id)) {
            await tx.delete(store, rec.seq);
            cleared += 1;
          }
        }
      }
      // A cached materialization may refer to one of the removed records.
      if (cleared > 0) await tx.delete(STORES.META, MATERIALIZED_CHECKPOINT_KEY);
    });

    return cleared;
  }

  // ── 读取 ────────────────────────────────────────────────

  async getOpsSince(
    sinceSeq: number,
    limit?: number,
    excludeClient?: string,
  ): Promise<StoredOperation<TOperation>[]> {
    const all = await this.getAllOps({ lower: sinceSeq, lowerOpen: true }, excludeClient === undefined ? limit : undefined);
    const filtered = excludeClient === undefined ? all : all.filter((r) => r.op.clientId !== excludeClient);
    return limit === undefined ? filtered : filtered.slice(0, limit);
  }

  async getOpsForEntity(
    entityType: EntityType,
    entityId: string,
  ): Promise<StoredOperation<TOperation>[]> {
    return this.db.transaction([STORES.OPS, STORES.ARCHIVE], 'readonly', async (tx) => {
      const scalar = await tx.getAllFromIndex<StoredOperation<TOperation>>(
        STORES.OPS, OP_INDEXES.ENTITY, [entityType, entityId],
      );
      const batch = await tx.getAllFromIndex<StoredOperation<TOperation>>(
        STORES.OPS, OP_INDEXES.ENTITY_IDS, entityId,
      );
      // The existing archive schema has only an opId index. Cold-history
      // queries deliberately scan it instead of requiring a schema migration.
      const archived = await tx.getAll<StoredOperation<TOperation>>(STORES.ARCHIVE);
      return [...new Map([...scalar, ...batch, ...archived]
        .filter((r) => r.op.entityType === entityType &&
          (r.op.entityId === entityId || r.op.entityIds?.includes(entityId)))
        .map((r) => [r.seq, r])).values()].sort((a, b) => a.seq - b.seq);
    });
  }

  async getOpById(opId: string): Promise<StoredOperation<TOperation> | undefined> {
    return this.db.transaction([STORES.OPS, STORES.ARCHIVE], 'readonly', async (tx) => {
      for (const name of [STORES.OPS, STORES.ARCHIVE]) {
        const key = await tx.getKeyFromIndex(name, OP_INDEXES.OP_ID, opId);
        if (key !== undefined) return tx.get<StoredOperation<TOperation>>(name, key);
      }
      return undefined;
    });
  }

  async getLastLocalSeq(): Promise<number> {
    const value = await this.db.get<{ key: string; value: number }>(
      STORES.META,
      META_KEYS.LAST_LOCAL_SEQ,
    );
    return value?.value ?? 0;
  }

  async getAllOps(range?: DbKeyRange, limit?: number): Promise<StoredOperation<TOperation>[]> {
    // A shared read transaction cannot observe an op both before and after
    // an archive move, or miss it between separate hot/cold reads.
    return this.db.transaction([STORES.OPS, STORES.ARCHIVE], 'readonly', async (tx) => {
      const hot = await tx.getAll<StoredOperation<TOperation>>(STORES.OPS, range, limit);
      const archived = await tx.getAll<StoredOperation<TOperation>>(STORES.ARCHIVE, range, limit);
      const sorted = [...hot, ...archived].sort((a, b) => a.seq - b.seq);
      return limit === undefined ? sorted : sorted.slice(0, limit);
    });
  }

  async countAllOps(): Promise<number> {
    // 🔴 两个 store 都要数。ARCHIVE 里的 op 仍然是这台设备的日志 ——
    // 只数热区会让「还原只允许空库」那条守卫在有归档历史的设备上放行。
    // 与 getAllOps 同一个只读事务 ⇒ 不会看到"移动前后各数一次"或两次之间漏掉。
    return this.db.transaction([STORES.OPS, STORES.ARCHIVE], 'readonly', async (tx) =>
      (await tx.count(STORES.OPS)) + (await tx.count(STORES.ARCHIVE)));
  }

  // ── 崩溃恢复 ────────────────────────────────────────────

  /**
   * 找出所有"已落盘但未应用"的 op。
   *
   * 启动时必须先重放它们，**再**接受新的同步。
   * 否则那个 op 的状态永远不会生效，而它已占用了 seq —— 等于静默丢数据。
   */
  async findPendingApply(): Promise<StoredOperation<TOperation>[]> {
    const rows = await this.db.getAllFromIndex<StoredOperation<TOperation>>(
      STORES.OPS,
      OP_INDEXES.PENDING_APPLY,
      // 查字符串 'pending'。**不能查布尔 true** —— IndexedDB 不索引布尔值，
      // 索引条目会被静默跳过，查询恒为空（踩过的坑）。
      'pending',
    );
    return rows.sort((a, b) => a.seq - b.seq);
  }

  /**
   * 「队列空不空」的便宜版本：走索引计数，不把整条队列（含密文正文）搬进内存。
   *
   * ⚠️ 查询条件与 {@link findPendingApply} 逐字相同（查字符串 `'pending'`，
   * **不能查布尔 `true`** —— IndexedDB 不索引布尔值，索引条目会被静默跳过）。
   */
  async countPendingApply(): Promise<number> {
    return this.db.countFromIndex(STORES.OPS, OP_INDEXES.PENDING_APPLY, 'pending');
  }

  // ── 压缩 / 归档 ──────────────────────────────────────────

  /**
   * 把 `upToSeq` 之前的 op 移入归档。
   *
   * 检查 checkpoint 校验和与实际归档上界（exclusive cutoff - 1）。
   * 未上传/未应用/被拒绝的记录仍留在热区；归档历史仍属于日志。
   */
  async archiveUpTo(upToSeq: number): Promise<number> {
    const cutoff = upToSeq - this.archiveKeepRecent;
    if (cutoff <= 0) return 0;

    return this.db.transaction(
      [STORES.OPS, STORES.ARCHIVE, STORES.META],
      'readwrite',
      async (tx) => {
        const checkpointRecord = await tx.get<{
          key: string;
          value: MaterializedCheckpoint;
        }>(STORES.META, MATERIALIZED_CHECKPOINT_KEY);
        const lastLocalSeq = await readMetaNumber(tx, META_KEYS.LAST_LOCAL_SEQ);
        if (!isValidCheckpoint(checkpointRecord?.value, lastLocalSeq) || checkpointRecord!.value.coveredSeq < cutoff - 1) {
          throw new OpLogStoreError(
            OpLogStoreErrorCode.ARCHIVE_REQUIRES_CHECKPOINT,
            `归档 seq < ${cutoff} 需要一个覆盖至少 ${cutoff - 1} 的有效 checkpoint`,
          );
        }
        const rows = await tx.getAll<StoredOperation<TOperation>>(STORES.OPS, {
          upper: cutoff,
          upperOpen: true,
        });
        const eligible = rows.filter((rec) => rec.applyStatus === 'applied' && rec.uploadStatus === 'uploaded');
        for (const rec of eligible) {
          // Pending uploads, unapplied remote operations and rejected writes
          // remain in the hot store where queues and diagnostics can see them.
          // ARCHIVE 也用 keyPath 'seq'，同样不能传显式 key
          await tx.put(STORES.ARCHIVE, rec);
          await tx.delete(STORES.OPS, rec.seq);
        }
        return eligible.length;
      },
    );
  }

  // ── 簿记 ────────────────────────────────────────────────

  /**
   * 待上传的本地 op（离线队列）。
   *
   * 按 seq 升序 —— 上传顺序必须与本地产出顺序一致，
   * 否则服务端的因果校验会看到"后发生的先到"。
   */
  async findPendingUpload(): Promise<StoredOperation<TOperation>[]> {
    const rows = await this.db.getAllFromIndex<StoredOperation<TOperation>>(
      STORES.OPS,
      OP_INDEXES.PENDING_UPLOAD,
      'pending',
    );
    return rows.sort((a, b) => a.seq - b.seq);
  }

  /**
   * 待上传队列的条数，不物化行（查询条件与 {@link findPendingUpload} 逐字相同）。
   *
   * 🔴 它**没有**再按 `source === 'local'` 收窄，而调用方（引擎的
   * `getPendingUpload()`）收窄了。两者等价的前提是那条写入不变量：
   * `uploadStatus = source === 'local' ? 'pending' : 'uploaded'` ——
   * 只有本地写入会进 pending。它由 `op-log-store` 契约测试钉住，
   * 不是靠这段注释自称成立。
   */
  async countPendingUpload(): Promise<number> {
    return this.db.countFromIndex(STORES.OPS, OP_INDEXES.PENDING_UPLOAD, 'pending');
  }

  /**
   * 「服务端永久拒绝」的条数 —— 与 {@link countPendingUpload} 同一个索引的另一档。
   *
   * 🔴 为什么必须有它，而不是让界面拿 `countPendingUpload()` 当"没上传"：
   * `markRejected` 会把 op **移出** pending 队列（改成 `'rejected'`），所以只看
   * pending 时，一次永久拒绝会让那个读数**下降** —— 界面上是「3 项没上传」
   * 变成「2 项没上传」，而实际上一分数据都没多上去。
   * 没上传 = `pending + rejected`，两个数必须都读得到。
   *
   * SQLite 与待上传计数复用同一索引筛选，仅返回聚合值。
   */
  async countRejectedUpload(): Promise<number> {
    return this.db.countFromIndex(STORES.OPS, OP_INDEXES.PENDING_UPLOAD, 'rejected');
  }

  /**
   * 标记 op 已上传，并记录服务端分配的 seq。
   *
   * ⚠️ 必须同时把 `op.seq` 写成服务端序号：下次上传时
   * `lastKnownServerSeq` 与冲突判定都依赖它。
   */
  async markUploaded(
    serverSeqsByOpId: ReadonlyMap<string, number>,
  ): Promise<number> {
    if (serverSeqsByOpId.size === 0) return 0;

    return this.db.transaction(
      [STORES.OPS],
      'readwrite',
      async (tx) => {
        let updated = 0;
        for (const [opId, serverSeq] of serverSeqsByOpId) {
          // 用已有的 getKeyFromIndex（DbAdapter 没有 getAllKeysFromIndex）
          const key = await tx.getKeyFromIndex(STORES.OPS, OP_INDEXES.OP_ID, opId);
          if (key === undefined) continue;

          const record = await tx.get<StoredOperation<TOperation>>(STORES.OPS, key);
          if (record === undefined) continue;

          // 只改本地元数据，**不碰 op** —— op 是要发给服务端的东西
          await tx.put(STORES.OPS, {
            ...record,
            uploadStatus: 'uploaded',
            serverSeq,
          });
          updated += 1;
        }
        return updated;
      },
    );
  }

  async discardPendingUpload(opIds: string[]): Promise<number> {
    if (opIds.length === 0) return 0;

    return this.db.transaction([STORES.OPS], 'readwrite', async (tx) => {
      let updated = 0;
      for (const opId of opIds) {
        const key = await tx.getKeyFromIndex(STORES.OPS, OP_INDEXES.OP_ID, opId);
        if (key === undefined) continue;
        const record = await tx.get<StoredOperation<TOperation>>(STORES.OPS, key);
        if (record === undefined) continue;
        await tx.put(STORES.OPS, { ...record, uploadStatus: 'uploaded' });
        updated += 1;
      }
      return updated;
    });
  }

  async markRejected(opIds: string[]): Promise<number> {
    if (opIds.length === 0) return 0;

    return this.db.transaction([STORES.OPS], 'readwrite', async (tx) => {
      let updated = 0;
      for (const opId of opIds) {
        const key = await tx.getKeyFromIndex(STORES.OPS, OP_INDEXES.OP_ID, opId);
        if (key === undefined) continue;
        const record = await tx.get<StoredOperation<TOperation>>(STORES.OPS, key);
        if (record === undefined) continue;
        // 与 discard 只差这一个值 —— 而正是这个值让"服务端永久拒绝"可观测。
        // op 本身照旧不动：它是事实来源，删了就解释不了本机曾经是什么值。
        await tx.put(STORES.OPS, { ...record, uploadStatus: 'rejected' });
        updated += 1;
      }
      return updated;
    });
  }

  async getLastServerSeq(): Promise<number> {
    return readMetaNumber(this.db, META_KEYS.LAST_SERVER_SEQ);
  }

  async setLastServerSeq(seq: number): Promise<void> {
    await this.db.transaction([STORES.META], 'readwrite', async (tx) => {
      await writeMeta(tx, META_KEYS.LAST_SERVER_SEQ, seq);
    });
  }

  async readCheckpoint(): Promise<MaterializedCheckpoint | undefined> {
    const record = await this.db.get<{ key: string; value: MaterializedCheckpoint }>(
      STORES.META,
      MATERIALIZED_CHECKPOINT_KEY,
    );
    return record?.value;
  }

  async writeCheckpoint(checkpoint: MaterializedCheckpoint): Promise<void> {
    if (!isValidCheckpoint(checkpoint, await this.getLastLocalSeq())) {
      throw new OpLogStoreError(
        OpLogStoreErrorCode.STORAGE_UNAVAILABLE,
        '拒绝写入无效 materialized checkpoint',
      );
    }
    await this.db.transaction([STORES.META], 'readwrite', async (tx) => {
      await tx.put(STORES.META, { key: MATERIALIZED_CHECKPOINT_KEY, value: checkpoint });
    });
  }

  /** Read the durable server-observed causal frontier, independent of checkpoints. */
  async readObservedClock(): Promise<Record<string, number>> {
    return this.db.transaction([STORES.META], 'readonly', async (tx) => {
      const record = await tx.get<{ key: string; value: unknown }>(
        STORES.META,
        META_KEYS.OBSERVED_CLOCK,
      );
      if (record === undefined) return {};
      return validateObservedClock(record.value);
    });
  }

  /**
   * Persist a component-wise max merge in one META transaction.
   *
   * The read and write intentionally share the same transaction: concurrent
   * callers must never lose a dimension because both read the same old value.
   */
  async mergeObservedClock(clock: Record<string, number>): Promise<void> {
    const incoming = validateObservedClock(clock);
    await this.db.transaction([STORES.META], 'readwrite', async (tx) => {
      const record = await tx.get<{ key: string; value: unknown }>(
        STORES.META,
        META_KEYS.OBSERVED_CLOCK,
      );
      const current = record === undefined ? {} : validateObservedClock(record.value);
      const merged: Record<string, number> = { ...current };
      for (const [clientId, counter] of Object.entries(incoming)) {
        if ((merged[clientId] ?? 0) < counter) {
          Object.defineProperty(merged, clientId, {
            value: counter,
            enumerable: true,
            configurable: true,
            writable: true,
          });
        }
      }
      await tx.put(STORES.META, {
        [META_FIELDS.KEY]: META_KEYS.OBSERVED_CLOCK,
        [META_FIELDS.VALUE]: merged,
      });
    });
  }

  /** Read the one-way history-integrity marker; absent means complete. */
  async hasIncompleteHistory(): Promise<boolean> {
    return this.db.transaction([STORES.META], 'readonly', async (tx) => {
      const record = await tx.get<{ key: string; value: unknown }>(
        STORES.META,
        META_KEYS.HISTORY_INCOMPLETE,
      );
      return record?.value === true;
    });
  }

  /** Set the history-integrity marker. Deliberately no clearing operation exists. */
  async markHistoryIncomplete(): Promise<void> {
    await this.db.transaction([STORES.META], 'readwrite', async (tx) => {
      await tx.put(STORES.META, {
        [META_FIELDS.KEY]: META_KEYS.HISTORY_INCOMPLETE,
        [META_FIELDS.VALUE]: true,
      });
    });
  }

  async getMetaValue(key: string): Promise<string | number | undefined> {
    const rec = await this.db.get<{ key: string; value: string | number }>(STORES.META, key);
    return rec?.value;
  }

  async setMetaValue(key: string, value: string | number): Promise<void> {
    await this.db.transaction([STORES.META], 'readwrite', async (tx) => {
      await writeMeta(tx, key, value);
    });
  }
}

// ─────────────────────────────────────────────────────────────
// 辅助
// ─────────────────────────────────────────────────────────────

/** 是否"全量状态"操作（用于压缩）。按 payload 里的标记判断。 */
function isFullStateOp(op: Operation<string>): boolean {
  const payload = op.payload;
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'isFullState' in payload &&
    (payload as { isFullState?: unknown }).isFullState === true
  );
}

/**
 * 读一个 meta 数字。
 *
 * ⚠️ 参数类型是 `DbAdapter | DbTx` —— 因为**同一个逻辑既要在事务外调用
 * （getLastServerSeq），也要在事务内调用**（appendBatch 里更新游标）。
 * 只接受 DbAdapter 的话，事务内调用会编译失败（我第一版就是这样）。
 */
async function readMetaNumber(
  db: Pick<DbAdapter, 'get'> | Pick<DbTx, 'get'>,
  key: string,
): Promise<number> {
  const rec = await db.get<{ key: string; value: number }>(STORES.META, key);
  return rec?.value ?? 0;
}

async function writeMeta(tx: DbTx, key: string, value: unknown): Promise<void> {
  await tx.put(STORES.META, { [META_FIELDS.KEY]: key, [META_FIELDS.VALUE]: value });
}

/** Validate a persisted or incoming causal frontier before it can affect state. */
function validateObservedClock(value: unknown): Record<string, number> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('observed clock 必须是对象');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('observed clock 必须是普通对象');
  }
  if (Reflect.ownKeys(value).some((key) => typeof key !== 'string')) {
    throw new TypeError('observed clock 的键必须是字符串');
  }
  const clock: Record<string, number> = {};
  for (const [clientId, counter] of Object.entries(value)) {
    if (!Number.isSafeInteger(counter) || counter < 0) {
      throw new RangeError(
        `observed clock「${clientId}」必须是非负安全整数，收到：${String(counter)}`,
      );
    }
    Object.defineProperty(clock, clientId, {
      value: counter,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return clock;
}

export { OpLogStoreError, OpLogStoreErrorCode };
export type { StoredOperation, OperationSource };

/**
 * @deprecated 用 {@link DbOpLogStore}。
 *
 * 保留别名只为不改动既有调用点；它的名字会让人以为这与 IndexedDB 绑定，
 * 而事实并非如此。新代码请用 `DbOpLogStore`。
 */
// ⚠️ 必须用 `export { X as Y }` 而不是 `export const Y = X`：
// 类既是值也是**类型**，而 `const` 声明只提供值 ——
// 用 `const` 会让 `let store: IndexedDbOpLogStore<T>` 直接编译失败。
// 我在第一次改名时就是这么写的，`packages/op-log` 的 typecheck 立刻报
// "'IndexedDbOpLogStore' refers to a value, but is being used as a type here"。
export { DbOpLogStore as IndexedDbOpLogStore };

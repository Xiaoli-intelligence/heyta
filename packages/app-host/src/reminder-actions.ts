/**
 * 提醒动作（宿主无关）
 * =====================
 *
 * 与 `habit-actions.ts`（习惯/打卡）同一个理由：**op 的构造只能有一份**。
 *
 * 这是 B1-1 的**写路径** —— 在此之前 `REMINDER` 是一个合法实体名、
 * 服务端会接受、op 能同步到所有设备，但**没有任何一处能生成它**
 * （`scripts/check-reachability.mjs` 的断言 D 抓的就是这个形状）。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 五个由这里**独占**的语义决定，每一个错了都只在用户那头才看得见：
 *
 * 1. 🔴 **提醒的 id 是 `${taskId}:${triggerAt}`，不是随机 id。**
 *    与 `habitLogId` 同一条推理：同一任务、同一时刻建两次提醒落到**同一个
 *    实体**上，reducer 的 LWW 把它们收敛成一条，而不是两条同时弹通知。
 *    界面上"连点两下保存"是常事，随机 id 会让它变成两条。
 *
 * 2. **建提醒前先校验任务还在。** 给一个已软删除/不存在的任务建提醒，
 *    用户看到的是"提醒建好了"，而任务在回收站里 —— 到点弹一条点进去
 *    什么都没有的通知。所以这里在**写之前**查一次（`taskOf`）。
 *
 * 3. **每任务存活提醒数封顶**（`MAX_REMINDERS_PER_TASK`，单点定义在
 *    `packages/domain/src/reminders.ts`）。不封顶的话，导入或程序化调用可以
 *    在一条任务上挂几千条，调度器每次都要遍历它们。
 *
 * 4. **到期判定不在这一层。** `due()` 只是把 `ctx.getState().reminders`
 *    交给领域层的 `dueReminders()` —— "什么时候算到期"（含 snooze 优先、
 *    fired/dismissed 优先于到点）只有那一份定义。
 *
 * 5. **重复任务的顺延是"重置同一条提醒"，不是新建一条。**
 *    见 `rescheduleForRepeat`：新建会让每个周期留下一个永不过期的实体，
 *    几个周期就撞上上限。
 *
 * ⚠️ 这里的 `firedAt` / `dismissedAt` / `snoozedUntil` 全部走 op（`UPD`），
 * **不写本地状态** —— 只改内存的话，另一端回放不到，"这条提醒已经发过了"
 * 在第二台设备上就变成"再弹一次"（AGENTS.md §3.4）。
 * ─────────────────────────────────────────────────────────────────────────
 */

import { trackProductEvent } from './product-events.js';
import { canNotifyTask } from './reminder-scheduler.js';
import {
  MAX_REMINDERS_PER_TASK,
  aliveReminders,
  dueReminders as dueOf,
  nextTriggerAfterRepeat,
  reminderPhase,
  reminderEffectiveAt,
  reminderIsFired,
  reminderRejection,
  reminderTriggerFromOffset,
  snoozeDeadline,
  type Reminder,
} from '@heyta/domain';
import type { EntityType } from '@heyta/shared-schema';
import { OpType } from '@heyta/sync-core';

import type { ActionContext } from './actions.js';

/** 建提醒时可覆盖的字段。 */
export interface NewReminderFields {
  /**
   * 相对任务 `dueDate` 的提前量（ms）。给了它，任务完成顺延时这条提醒
   * **跟着新的截止走**；不给 = 绝对时刻提醒，不随重复移动。
   * 语义与理由见 `packages/domain/src/reminders.ts` 的 `nextTriggerAfterRepeat`。
   */
  offsetMs?: number;
}

export interface ReminderActionsOptions {
  /** 时间源。默认 `Date.now` —— "到没到点"全部由它决定。 */
  now?: () => number;
}

export interface ReminderActions {
  /**
   * 建一条**绝对时刻**的提醒（`triggerAt` 是 epoch ms）。
   *
   * 幂等：同一任务 + 同一时刻重复调用**不再写 op**，返回同一个 id
   * （见文件头第 1 条）。
   */
  createReminder(taskId: string, triggerAt: number, over?: NewReminderFields): Promise<string>;
  /**
   * 建一条「截止**前** `offsetMs` 提醒」的提醒。
   *
   * 任务没有截止时间时**抛错**而不静默建一条绝对提醒 —— 那会让"提前 30 分钟"
   * 这条规则在没有任何依据的情况下变成一个莫名其妙的时刻。
   */
  createReminderBeforeDue(taskId: string, offsetMs: number): Promise<string>;
  /** 改触发时刻。**不改** `offsetMs`（那是"提前量"语义，不是当前差值）。 */
  rescheduleReminder(entityId: string, triggerAt: number): Promise<void>;
  /**
   * 「稍后提醒」。返回是否真的写入了 op：
   * 已投递 / 已关闭的提醒**不写**（写入也是无效 op，见领域层的判定顺序），
   * 用户的点击由界面负责提示。
   */
  snoozeReminder(entityId: string, untilMs: number): Promise<boolean>;
  /**
   * 「把这一行往后推 `minutes` 分钟」—— 界面按钮要的那个语义。
   *
   * 🔴 基准是**这条提醒此刻的时刻**（`reminderEffectiveAt`），不是墙上时钟：
   * 可及名称念的是「把 10-19 18:44 的提醒推迟 10 分钟」，而按"现在 + 10 分钟"
   * 算会把一条 18:44 的提醒挪到 17:54 —— 按「推迟」得到**提前 50 分钟**
   * （装机态 iOS 四档各复现一次，成因见台账 r142 那一格）。
   * 已过点、还没投递的没有未来时刻可依，仍从现在起算。
   *
   * 推迟量与上限走领域层 `snoozeDeadline`：非正的分钟数**抛**，超过
   * `MAX_SNOOZE_MS` 钳到上限。
   */
  snoozeByMinutes(entityId: string, minutes: number): Promise<boolean>;
  /**
   * 标记已投递。**幂等**：已投递返回 `false` 且不写 op
   * （否则每次进前台都会推高 `updatedAt`，在两端制造假冲突）。
   */
  /**
   * Mark a delivery as fired. When an occurrence time is supplied, the check is
   * repeated inside the op reducer so a queued snooze/reschedule cannot be
   * incorrectly marked fired after this method first observes the old value.
   */
  markReminderFired(entityId: string, expectedTriggerAt?: number): Promise<boolean>;
  /** 用户主动关闭。已关闭返回 `false`。 */
  dismissReminder(entityId: string): Promise<boolean>;
  /** 撤销关闭（清 `dismissedAt`）。未关闭返回 `false`。 */
  undoDismissReminder(entityId: string): Promise<boolean>;
  /** 软删除（`DEL` op）。物理删除会让另一端把它同步回来。 */
  removeReminder(entityId: string): Promise<void>;
  /** 某任务的未删除提醒，按 id 字典序（两端顺序一致）。 */
  listForTask(taskId: string): Reminder[];
  /**
   * 一次遍历得到**全部任务**的未删除提醒（按 `taskId` 归组，组内按 id 字典序）。
   *
   * 🔴 为什么要有这个方法（P0-7）：宿主刷新时本来要"对每个任务各调一次
   * `listForTask`"，而每一次调用都把整张提醒表摊平再滤 ⇒ **任务数 × 提醒数**，
   * 且这条刷新挂在每一条 op 上。归组一遍就够 ⇒ O(提醒数)。
   *
   * ⚠️ 返回的键**只包含有存活提醒的任务**。宿主如果要"每个任务都有一格"
   *   （面板逐行读），要自己去补空数组 —— 把补空放进这里会让这个方法
   *   反过来依赖任务表，两件事就混了。
   */
  listByTask(): Record<string, Reminder[]>;
  /**
   * **已到点、还没投递、且所属任务还活着**的提醒，顺序确定（领域层 `dueReminders`）。
   *
   * 🔴 "任务活着"这一道在本方法里，**不在调用方**：墓碑任务与它的提醒是两条独立
   * 记录，只滤提醒自己会让已删除任务到点照样弹（缺陷 D1）。宿主只管订阅结果。
   */
  due(): Reminder[];
  /**
   * 重复任务顺延：把该任务每条带 `offsetMs` 的提醒重置到**下一个周期**。
   *
   * 一条 `UPD` 同时写 `triggerAt` + 清 `dismissedAt` / `snoozedUntil`；旧的
   * `firedAt` 与 `firedForTriggerAt` 保留为历史事实，由 marker 与新 trigger
   * 的不匹配使旧 occurrence 失效。
   * 不需要顺延的（无 `offsetMs`、无新截止、时刻没变）**不写 op**。
   *
   * 返回真正被顺延的提醒数。
   */
  rescheduleForRepeat(taskId: string, nextDueDate: number | undefined): Promise<number>;
}

/** A validated field patch for one reminder in a repeating occurrence. */
export interface RepeatReminderUpdate {
  id: string;
  triggerAt: number;
  dismissedAt: null;
  snoozedUntil: null;
  firedForTriggerAt?: number;
}

/**
 * 提醒实体的主键：任务 + 触发时刻。
 *
 * 🔴 见文件头第 1 条 —— 这个形状就是"重复建不产生重复通知"的来源，
 * **不要**改成随机 id。也**不要**把 `offsetMs` 放进 key：
 * 同任务的"提前 30 分钟"和"绝对时刻 9:00"若指向同一时刻，那是同一条提醒。
 */
export function reminderId(taskId: string, triggerAt: number): string {
  return `${taskId}:${String(triggerAt)}`;
}

export function createReminderActions(
  ctx: ActionContext,
  options: ReminderActionsOptions = {},
): ReminderActions {
  const now = options.now ?? Date.now;
  /**
   * 建提醒的上限检查与 Create op 必须按任务串行。
   *
   * `writeNew` 先数存活提醒再 dispatch；若同一任务的快速点击并发进入，
   * 每个调用都可能在前一个 op 落库前看到同一个旧计数，短时间内就能越过
   * `MAX_REMINDERS_PER_TASK`。这不是 UI 去重能修的竞态：动作层的上限契约
   * 必须在所有宿主、导入和程序化调用下都成立。
   */
  const createQueues = new Map<string, Promise<void>>();

  function enqueueCreate<T>(taskId: string, run: () => Promise<T>): Promise<T> {
    const previous = createQueues.get(taskId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(run);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    createQueues.set(taskId, tail);
    void tail.then(() => {
      if (createQueues.get(taskId) === tail) createQueues.delete(taskId);
    });
    return next;
  }

  const taskOf = (taskId: string): { id: string; dueDate?: number } | undefined => {
    const task = ctx.getState().tasks[taskId];
    if (task === undefined || task.deletedAt !== undefined) return undefined;
    return task;
  };

  const reminderOf = (entityId: string): Reminder | undefined => {
    const reminder = ctx.getState().reminders[entityId];
    if (reminder === undefined || reminder.deletedAt !== undefined) return undefined;
    return reminder;
  };

  /**
   * 🔴 一次遍历把存活提醒按任务归好组（P0-7）。
   *
   * `aliveReminders` 已经按 id 字典序排过 ⇒ 从这份全局有序序列里依次塞进各桶，
   * **每个桶内部仍是 id 字典序**，与原来"逐任务滤完再排"的结果逐条相同。
   * 这条改动唯一的风险就在"顺序"上，所以判据里有一条专门钉它。
   */
  const aliveByTask = (): Map<string, Reminder[]> => {
    const grouped = new Map<string, Reminder[]>();
    for (const reminder of aliveReminders(Object.values(ctx.getState().reminders))) {
      const bucket = grouped.get(reminder.taskId);
      if (bucket === undefined) grouped.set(reminder.taskId, [reminder]);
      else bucket.push(reminder);
    }
    return grouped;
  };

  const aliveOfTask = (taskId: string): Reminder[] => aliveByTask().get(taskId) ?? [];

  /**
   * 每任务的写链。
   *
   * 🔴 上限判的是"存活数"，而 `ctx.dispatch` 把 op **落到物化状态是异步的** ⇒
   * 并发调用会在同一个旧快照上全部通过检查。实测（真引擎 + 真 SQLite）连点 8 次
   * `createReminder` 会让 **8 条全部落库**，而 `MAX_REMINDERS_PER_TASK` 是 5 ——
   * 界面上则表现为"渲染出 6 条而错误是空的"，看起来像用例超时。
   * 把「读存活数 → dispatch → 状态可见」排在同一条链上，检查与写才是原子的。
   * 链按任务分键，跑完就摘掉，不让这张 Map 变成跨任务的常驻内存。
   */
  const writeChain = new Map<string, Promise<unknown>>();
  const serialize = <T>(taskId: string, fn: () => Promise<T>): Promise<T> => {
    const prev = writeChain.get(taskId) ?? Promise.resolve();
    const result = prev.then(fn, fn);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    writeChain.set(taskId, settled);
    void settled.then(() => {
      if (writeChain.get(taskId) === settled) writeChain.delete(taskId);
    });
    return result;
  };

  const assertTrigger = (triggerAt: number): void => {
    const rejection = reminderRejection(triggerAt, now());
    if (rejection !== undefined) {
      const detail =
        rejection === 'not-a-time'
          ? '不是一个合法的时间戳（应为正整数 epoch ms）'
          : rejection === 'in-the-past'
            ? '已经过去了（提醒不会补发，只会立刻触发）'
            : '超出一年，可能是把秒当成了毫秒';
      throw new Error(`提醒时间不合法：${detail}（收到 ${String(triggerAt)}）`);
    }
  };

  const assertOffset = (offsetMs: number): void => {
    if (!Number.isFinite(offsetMs) || offsetMs < 0) {
      throw new Error(`提前量必须是 0 或正整数毫秒，收到 ${JSON.stringify(offsetMs)}`);
    }
  };

  /**
   * 「稍后提醒」。推迟多少由**调用方**决定（分钟数走 `snoozeByMinutes`，
   * 绝对时刻走 `snoozeReminder`），这一份只负责校验 + 判定顺序 + 写 op。
   */
  async function writeSnoozedUntil(entityId: string, untilMs: number): Promise<boolean> {
    const reminder = reminderOf(entityId);
    if (reminder === undefined) throw new Error(`找不到提醒「${entityId}」`);
    if (!Number.isFinite(untilMs) || untilMs <= now()) {
      throw new Error(`「稍后提醒」的目标时刻必须是未来的有限时间戳（收到 ${String(untilMs)}）`);
    }
    // 已投递 / 已关闭 → 不写。判定顺序（fired/dismissed 优先于到点）在领域层，
    // 这里只是**不为一个必然无效的写入产生 op**。
    const phase = reminderPhase(reminder, now());
    if (phase === 'fired' || phase === 'dismissed') return false;

    await ctx.dispatch({
      entityType: 'REMINDER' as EntityType,
      entityId,
      opType: OpType.Update,
      payload: { snoozedUntil: untilMs },
    });
    trackProductEvent('reminder_snoozed');
    return true;
  }

  async function undoDismissReminder(entityId: string) {
    const reminder = reminderOf(entityId);
    if (reminder === undefined) throw new Error(`找不到提醒「${entityId}」`);
    if (reminder.dismissedAt === undefined) return false;

    await ctx.dispatch({
      entityType: 'REMINDER' as EntityType,
      entityId,
      opType: OpType.Update,
      // 清字段写 `null`：`undefined` 会被 JSON 丢掉，对端既不清除也不设置
      // （同 `actions.ts` 文件头第 2 条）。
      payload: { dismissedAt: null },
    });
    return true;
  }

  async function writeNew(
    taskId: string,
    triggerAt: number,
    over: NewReminderFields,
  ): Promise<string> {
    return serialize(taskId, async () => {
      // The caller checks before enqueueing, but another queued create may have
      // waited while the task was deleted. Re-check at the actual write point so
      // a delayed request cannot create a reminder for a tombstoned task.
      // （🔴 放在 serialize 里面：排队等锁期间任务被删，这里才是最后能挡住它的点。）
      if (taskOf(taskId) === undefined) throw new Error(`找不到任务「${taskId}」`);
      // Rescheduling preserves the entity id, so identity alone cannot tell
      // whether the requested time is already occupied.
      const sameTime = aliveOfTask(taskId).find(r => reminderEffectiveAt(r) === triggerAt);
      if (sameTime) {
        if (sameTime.dismissedAt !== undefined) await undoDismissReminder(sameTime.id);
        return sameTime.id;
      }
      const base = reminderId(taskId, triggerAt);
      let entityId = base;
      for (let version = 2; ctx.getState().reminders[entityId]; ++version) {
        entityId = base + '~' + String(version);
      }

      // 见文件头第 3 条：封顶只数**存活**提醒，墓碑不占名额。
      // 🔴 这一段必须在 `serialize` 里面 —— 检查在旧快照上跑就等于没有上限。
      if (aliveOfTask(taskId).length >= MAX_REMINDERS_PER_TASK) {
        throw new Error(
          `一条任务最多 ${String(MAX_REMINDERS_PER_TASK)} 条提醒（${taskId} 已经到上限）`,
        );
      }

      await ctx.dispatch({
        entityType: 'REMINDER' as EntityType,
        entityId,
        opType: OpType.Create,
        payload: {
          taskId,
          triggerAt,
          // `offsetMs` 只在给定时出现；`undefined` 会被 JSON 丢掉，
          // 而"没有提前量"与"提前量为 0"是两件事（前者不随重复移动）。
          ...(over.offsetMs === undefined ? {} : { offsetMs: over.offsetMs }),
        },
      });
      trackProductEvent('reminder_created');
      return entityId;
    });
  }

  return {
    async createReminder(taskId, triggerAt, over = {}) {
      if (taskOf(taskId) === undefined) throw new Error(`找不到任务「${taskId}」`);
      assertTrigger(triggerAt);
      if (over.offsetMs !== undefined) assertOffset(over.offsetMs);
      return enqueueCreate(taskId, () => writeNew(taskId, triggerAt, over));
    },

    async createReminderBeforeDue(taskId, offsetMs) {
      const task = taskOf(taskId);
      if (task === undefined) throw new Error(`找不到任务「${taskId}」`);
      if (task.dueDate === undefined) {
        throw new Error(`任务「${taskId}」没有截止时间，"提前提醒"没有依据`);
      }
      assertOffset(offsetMs);
      const triggerAt = reminderTriggerFromOffset(task.dueDate, offsetMs);
      assertTrigger(triggerAt);
      return enqueueCreate(taskId, () => writeNew(taskId, triggerAt, { offsetMs }));
    },

    async rescheduleReminder(entityId, triggerAt) {
      const owner = reminderOf(entityId)?.taskId;
      if (!owner) throw new Error(`找不到提醒「${entityId}」`);
      return serialize(owner, async () => {
        const reminder = reminderOf(entityId);
        if (reminder === undefined) throw new Error(`找不到提醒「${entityId}」`);
        assertTrigger(triggerAt);
        if (aliveOfTask(reminder.taskId).some(other =>
          other.id !== entityId && reminderEffectiveAt(other) === triggerAt)) {
          throw new Error('reminder-time-in-use');
        }
        const legacyFiredForTriggerAt = reminder.firedAt !== undefined && reminder.firedForTriggerAt === undefined
          ? reminderEffectiveAt(reminder)
          : undefined;
        await ctx.dispatch({
          entityType: 'REMINDER' as EntityType,
          entityId,
          opType: OpType.Update,
          // 改期会**清掉 snooze**：用户重新挑了个时间，上一次的"稍后"已经没有意义，
          // 留着它会让 `reminderEffectiveAt` 继续返回旧的 snooze 时刻
          // （症状：改完时间却没生效）。
          payload: {
            triggerAt,
            snoozedUntil: null,
            dismissedAt: null,
            ...(legacyFiredForTriggerAt === undefined ? {} : { firedForTriggerAt: legacyFiredForTriggerAt }),
          },
        });
      });
    },

    async snoozeReminder(entityId, untilMs) {
      return writeSnoozedUntil(entityId, untilMs);
    },

    async snoozeByMinutes(entityId, minutes) {
      const reminder = reminderOf(entityId);
      if (reminder === undefined) throw new Error(`找不到提醒「${entityId}」`);
      return writeSnoozedUntil(
        entityId,
        snoozeDeadline(Math.max(now(), reminderEffectiveAt(reminder)), minutes),
      );
    },

    async markReminderFired(entityId, expectedTriggerAt) {
      const reminder = reminderOf(entityId);
      if (reminder === undefined) throw new Error(`找不到提醒「${entityId}」`);
      if (reminderIsFired(reminder)) return false;

      if (expectedTriggerAt !== undefined && reminderEffectiveAt(reminder) !== expectedTriggerAt) {
        return false;
      }

      await ctx.dispatch({
        entityType: 'REMINDER' as EntityType,
        entityId,
        opType: OpType.Update,
        // 时刻写进**载荷**（数据）而不是只依赖 op 的 timestamp（日志元数据）：
        // 两端重放同一条 op 必须得到同一个 `firedAt`（reducer 是纯函数的纪律）。
        payload: {
          firedAt: now(),
          firedForTriggerAt: expectedTriggerAt ?? reminderEffectiveAt(reminder),
        },
      });
      // The reducer re-checks the marker while the op is actually applied. A
      // snooze/reschedule already queued ahead of this op therefore wins and
      // this receipt is treated as stale by the delivery reconciler.
      if (expectedTriggerAt === undefined) return true;
      const after = reminderOf(entityId);
      return after !== undefined && reminderIsFired(after);
    },

    async dismissReminder(entityId) {
      const reminder = reminderOf(entityId);
      if (reminder === undefined) throw new Error(`找不到提醒「${entityId}」`);
      if (reminder.dismissedAt !== undefined) return false;

      await ctx.dispatch({
        entityType: 'REMINDER' as EntityType,
        entityId,
        opType: OpType.Update,
        payload: { dismissedAt: now() },
      });
      return true;
    },

    undoDismissReminder,

    async removeReminder(entityId) {
      if (reminderOf(entityId) === undefined) throw new Error(`找不到提醒「${entityId}」`);
      await ctx.dispatch({
        entityType: 'REMINDER' as EntityType,
        entityId,
        opType: OpType.Delete,
        payload: {},
      });
    },

    listForTask(taskId) {
      return aliveOfTask(taskId);
    },

    listByTask() {
      const grouped = aliveByTask();
      const byTask: Record<string, Reminder[]> = {};
      grouped.forEach((reminders, taskId) => {
        byTask[taskId] = reminders;
      });
      return byTask;
    },

    /**
     * 🔴 **所属任务已进墓碑（或根本不在）的提醒不算到点。**
     *
     * `dueReminders` 只看提醒**自己**的 `deletedAt`，而任务和提醒是两条记录：
     * 把任务丢进回收站只给任务打了 `deletedAt`，那条挂着的提醒仍然是"存活、到点、
     * 没投递过"。症状（缺陷 D1）：删掉任务之后到点照样弹一条，点进去什么都没有。
     *
     * 判"任务在不在"复用同一个 `taskOf`（它对 `deletedAt !== undefined` 返回
     * `undefined`，因此已彻底删除的那条一并被挡住）—— **不在这里另写一遍过滤**，
     * 也不挪到某个投递点去补：`due()` 是这一层唯一交出去"该弹哪些"的地方，
     * 隐藏由层负责，不由调用点各自记得。
     *
     * ⚠️ `taskOf` 顺带挡住了"任务不存在"的那种提醒：通知正文要用任务标题，
     * 任务不在时它说不出任何有用的东西，而界面层原本是靠
     * `task === undefined` 才跳过的 —— 两道门现在口径一致。
     */
    due() {
      const { tasks, reminders } = ctx.getState();
      return dueOf(Object.values(reminders).filter(r => canNotifyTask(tasks[r.taskId])), now());
    },

    async rescheduleForRepeat(taskId, nextDueDate) {
      if (taskOf(taskId) === undefined) throw new Error(`找不到任务「${taskId}」`);
      return rescheduleRemindersForRepeat(ctx, taskId, nextDueDate);
    },
  };
}

/**
 * 重复任务顺延：把某任务的每条带 `offsetMs` 的提醒重置到下一个周期。
 *
 * 🔴 **为什么它是独立函数，而不是只做 `ReminderActions` 的一个方法。**
 *
 * 这一层的唯一调用方本该是"完成一个重复任务"那一刻 —— 而在
 * `createTaskActions` 里那件事发生在 `completeTask`（`actions.ts`），
 * 它**没有** `ReminderActions` 实例（任务动作不该依赖提醒动作的实例，
 * 那会让宿主必须按顺序建两个对象）。
 *
 * 抽出来之前，这个循环只存在于 `rescheduleForRepeat` 方法里，于是
 * **`grep rescheduleForRepeat` 在生产代码里零命中**：领域层的
 * `nextTriggerAfterRepeat` 写了、单测也写了，但"任务顺延时提醒跟着走"
 * 这件事**没有任何一条路径会触发**（`docs/research/dida365-feature-benchmark.md`
 * §3 记的"基础设施做完了、最后一米没接"，又一次同形）。
 *
 * ⇒ 现在 `completeTask` 直接调这个函数，`reminder-actions.ts` 的方法
 * 只是它的**带校验的门面**。两条路径共用同一个循环，所以不会漂移。
 *
 * ⚠️ 调用方**不要**自己再遍历一遍 reminders —— 那正是上面那个缺口的成因。
 */
export async function rescheduleRemindersForRepeat(
  ctx: ActionContext,
  taskId: string,
  nextDueDate: number | undefined,
): Promise<number> {
  const updates = planRepeatReminderUpdates(ctx, taskId, nextDueDate);
  for (const { id, ...payload } of updates) {
    await ctx.dispatch({
      entityType: 'REMINDER' as EntityType,
      entityId: id,
      opType: OpType.Update,
      payload,
    });
  }
  return updates.length;
}

/**
 * Plan the reminder tail once. Repeating task completion uses this shared
 * planner to put task and reminder patches in one versioned operation; the
 * public ReminderActions method above retains its per-reminder write API.
 */
export function planRepeatReminderUpdates(
  ctx: ActionContext,
  taskId: string,
  nextDueDate: number | undefined,
): RepeatReminderUpdate[] {
  const alive = aliveReminders(
    Object.values(ctx.getState().reminders).filter((reminder) => reminder.taskId === taskId),
  );
  const updates: RepeatReminderUpdate[] = [];
  for (const reminder of alive) {
    const next = nextTriggerAfterRepeat(reminder, nextDueDate);
    if (next === undefined) continue;
    if (
      reminder.triggerAt === next &&
      reminder.dismissedAt === undefined &&
      reminder.snoozedUntil === undefined
    ) continue;
    updates.push({
      id: reminder.id,
      triggerAt: next,
      dismissedAt: null,
      snoozedUntil: null,
      ...(reminder.firedAt !== undefined && reminder.firedForTriggerAt === undefined
        ? { firedForTriggerAt: reminderEffectiveAt(reminder) }
        : {}),
    });
  }
  return updates;
}

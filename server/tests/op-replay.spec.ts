import { CURRENT_SCHEMA_VERSION } from '@heyta/shared-schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  _resolveExpectedFirstSeq,
  assertContiguousReplayBatch,
  assertReplayStateSize,
  EncryptedOpsNotSupportedError,
  LegacyRepairReplayUnsupportedError,
  MAX_REPLAY_STATE_SIZE_BYTES,
  replayOpsToState,
  type ReplayOperationRow,
} from '../src/sync/op-replay';

const row = (overrides: Partial<ReplayOperationRow>): ReplayOperationRow => ({
  id: 'op-1',
  serverSeq: 1,
  opType: 'CRT',
  entityType: 'TASK',
  entityId: 'task-1',
  payload: { title: 'Initial' },
  schemaVersion: CURRENT_SCHEMA_VERSION,
  isPayloadEncrypted: false,
  ...overrides,
});

describe('op replay', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the base state for an empty op list', () => {
    const base = { TASK: { 'task-1': { title: 'Existing' } } };

    expect(replayOpsToState([], base)).toEqual(base);
  });

  it('folds CREATE and UPDATE operations into the same entity', () => {
    const state = replayOpsToState([
      row({ id: 'op-1', serverSeq: 1, opType: 'CRT', payload: { title: 'A' } }),
      row({ id: 'op-2', serverSeq: 2, opType: 'UPD', payload: { done: true } }),
    ]);

    expect(state).toEqual({
      TASK: {
        'task-1': {
          title: 'A',
          done: true,
        },
      },
    });
  });

  it('明文客户端的任务、移清单、批量完成与逐项优先级可以混合回放', () => {
    const scope = { entityIds: ['task-2'], opType: 'BATCH' };
    const state = replayOpsToState([
      row({ payload: JSON.stringify({ title: '一', old: 1 }) }),
      row({ entityId: 'task-2', payload: { title: '二' } }),
      row({ opType: 'UPD', payload: JSON.stringify({ old: null, note: '备注' }) }),
      row({ opType: 'MOV', payload: JSON.stringify({ projectId: 'p' }) }),
      row({ ...scope, payload: JSON.stringify({ completedAt: 50 }) }),
      row({ ...scope, payload: JSON.stringify({ heytaTaskPriorityBatch: 1, items: [
        { id: 'task-1', priority: 3 }, { id: 'task-2', priority: 1 },
      ] }) }),
    ]);
    expect(state).toEqual({ TASK: {
      'task-1': { title: '一', note: '备注', projectId: 'p', completedAt: 50, priority: 3 },
      'task-2': { title: '二', completedAt: 50, priority: 1 },
    } });
  });

  it('批量删除同时覆盖首项和附加项，恢复保留原文，未恢复的任务不对外可见', () => {
    const deleted = row({ opType: 'DEL', entityIds: ['task-2'], payload: '{}' });
    const seed = () => [row({}), row({ entityId: 'task-2' }), deleted];
    expect(replayOpsToState(seed())).toEqual({ TASK: {} });
    expect(replayOpsToState([...seed(), row({ opType: 'UPD', payload: '{"deletedAt":null}' })]))
      .toEqual({ TASK: { 'task-1': { title: 'Initial' } } });
  });

  it('同一条重复完成操作分别推进任务和提醒', () => {
    const payload = { heytaTaskRepeatCompletion: 1, task: { dueDate: 20 },
      reminders: [{ id: 'task-1:10', triggerAt: 19, dismissedAt: null, snoozedUntil: null }] };
    expect(replayOpsToState([row({}), row({ opType: 'UPD', payload: JSON.stringify(payload) })]))
      .toEqual({ TASK: { 'task-1': { title: 'Initial', dueDate: 20 } },
        REMINDER: { 'task-1:10': { taskId: 'task-1', triggerAt: 19 } } });
  });

  it('批量创建按事件和成员范围还原，来源序号对应原任务', () => {
    const source = { version: 1, eventId: 'e', ruleId: 'r', ruleVersion: 1, parseVersion: 1, digest: 'a'.repeat(64) };
    const tasks = [0, 1].map(priority => ({ id: 'inbound:e:' + priority, title: '任务', priority }));
    const batch = row({ id: 'inbound:e', entityId: tasks[0].id, entityIds: [tasks[1].id],
      opType: 'BATCH', payload: JSON.stringify({ heytaTaskBatch: 1, source, tasks }) });
    expect(replayOpsToState([batch])).toEqual({ TASK: {
      'inbound:e:0': { title: '任务', priority: 0, automationSource: { ...source, itemIndex: 0 } },
      'inbound:e:1': { title: '任务', priority: 1, automationSource: { ...source, itemIndex: 1 } },
    } });
    expect(() => replayOpsToState([{ ...batch, entityIds: ['other'] }])).toThrow();
  });

  it('明文损坏拒绝回放，不泄露正文，加密行优先拒绝', () => {
    for (const payload of ['invalid sensitive text', 'null', '[]', '"string"']) {
      expect(() => replayOpsToState([row({ payload })])).toThrow(/SNAPSHOT_REPLAY_INCOMPLETE/);
    }
    expect(() => replayOpsToState([row({ payload: 'not json', isPayloadEncrypted: true })]))
      .toThrow(EncryptedOpsNotSupportedError);
  });

  it('deletes entities for DEL operations', () => {
    const state = replayOpsToState(
      [row({ id: 'op-2', serverSeq: 2, opType: 'DEL', payload: {} })],
      { TASK: { 'task-1': { title: 'A' } } },
    );

    expect(state).toEqual({ TASK: {} });
  });

  it('deletes EVERY entity of a multi-entity batch DEL, not just the scalar (#8340)', () => {
    const state = replayOpsToState(
      [
        row({
          id: 'op-2',
          serverSeq: 2,
          opType: 'DEL',
          // deleteTasks stores the full set in entityIds and the scalar = entityIds[0].
          entityId: 'task-1',
          entityIds: ['task-1', 'task-2', 'task-3'],
          payload: {},
        }),
      ],
      {
        TASK: {
          'task-1': { title: 'A' },
          'task-2': { title: 'B' },
          'task-3': { title: 'C' },
          'task-4': { title: 'D' },
        },
      },
    );

    // Before the fix only task-1 (the scalar) was deleted; task-2/task-3 survived.
    expect(state).toEqual({ TASK: { 'task-4': { title: 'D' } } });
  });

  it('falls back to the scalar entityId when a DEL has an empty entityIds array', () => {
    const state = replayOpsToState(
      [
        row({
          id: 'op-2',
          serverSeq: 2,
          opType: 'DEL',
          entityId: 'task-1',
          entityIds: [],
          payload: {},
        }),
      ],
      { TASK: { 'task-1': { title: 'A' }, 'task-2': { title: 'B' } } },
    );

    expect(state).toEqual({ TASK: { 'task-2': { title: 'B' } } });
  });

  it('skips prototype-pollution keys inside a multi-entity DEL set', () => {
    const state = replayOpsToState(
      [
        row({
          id: 'op-2',
          serverSeq: 2,
          opType: 'DEL',
          entityId: 'task-1',
          entityIds: ['task-1', '__proto__', 'task-2'],
          payload: {},
        }),
      ],
      { TASK: { 'task-1': { title: 'A' }, 'task-2': { title: 'B' } } },
    );

    expect(state).toEqual({ TASK: {} });
  });

  it('throws when the replay state exceeds the size guard', () => {
    vi.spyOn(Buffer, 'byteLength').mockReturnValueOnce(MAX_REPLAY_STATE_SIZE_BYTES + 1);

    expect(() => assertReplayStateSize({ TASK: {} })).toThrow(
      'State too large during replay',
    );
  });

  it('rejects encrypted operations', () => {
    expect(() => replayOpsToState([row({ isPayloadEncrypted: true })])).toThrowError(
      EncryptedOpsNotSupportedError,
    );
  });

  it('rejects legacy repairs whose missing causal base makes server replay ambiguous', () => {
    expect(() =>
      replayOpsToState([
        row({
          opType: 'REPAIR',
          entityType: 'ALL',
          entityId: null,
          payload: { appDataComplete: { TASK: {} } },
          repairBaseServerSeq: null,
        }),
      ]),
    ).toThrowError(LegacyRepairReplayUnsupportedError);
  });

  it('replays a repair with an explicit causal base as a full-state operation', () => {
    const state = replayOpsToState([
      row({
        opType: 'REPAIR',
        entityType: 'ALL',
        entityId: null,
        payload: { appDataComplete: { TASK: { repaired: { done: true } } } },
        repairBaseServerSeq: 0,
      }),
    ]);

    expect(state).toEqual({ TASK: { repaired: { done: true } } });
  });

  it('rejects non-contiguous replay batches', () => {
    expect(() =>
      assertContiguousReplayBatch(
        [row({ serverSeq: 1 }), row({ id: 'op-3', serverSeq: 3 })],
        1,
        3,
      ),
    ).toThrow('Expected seq 2 but got 3');
  });

  it('allows a leading gap when the first surviving op is full-state', () => {
    expect(
      _resolveExpectedFirstSeq(
        [
          row({
            id: 'op-10',
            serverSeq: 10,
            opType: 'SYNC_IMPORT',
            entityType: 'ALL',
            entityId: null,
            payload: { appDataComplete: { TASK: {} } },
          }),
        ],
        0,
        0,
        10,
      ),
    ).toBe(10);
  });

  it('rejects a leading gap when the first surviving op is not full-state', () => {
    expect(() => _resolveExpectedFirstSeq([row({ serverSeq: 10 })], 0, 0, 10)).toThrow(
      'Expected operation serverSeq 1 but got 10',
    );
  });

  it('rejects a leading gap at a legacy repair without a causal base', () => {
    expect(() =>
      _resolveExpectedFirstSeq(
        [
          row({
            serverSeq: 10,
            opType: 'REPAIR',
            repairBaseServerSeq: null,
          }),
        ],
        0,
        0,
        10,
      ),
    ).toThrow('Expected operation serverSeq 1 but got 10');
  });
});

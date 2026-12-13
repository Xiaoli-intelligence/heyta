import { describe, it, expect, beforeEach } from 'vitest';
import {
  ValidationService,
  ALLOWED_ENTITY_TYPES,
} from '../src/sync/services/validation.service';
import { DEFAULT_SYNC_CONFIG, SYNC_ERROR_CODES } from '../src/sync/sync.types';

describe('ValidationService', () => {
  let validationService: ValidationService;
  const clientId = 'test-client-123';

  beforeEach(() => {
    validationService = new ValidationService(DEFAULT_SYNC_CONFIG);
  });

  const createValidOp = (overrides: Record<string, unknown> = {}) => ({
    id: 'op-1',
    clientId,
    actionType: '[Task] Add Task',
    opType: 'CRT' as const,
    entityType: 'TASK',
    entityId: 'entity-1',
    payload: { name: 'Test' },
    timestamp: Date.now(),
    schemaVersion: 1,
    vectorClock: { [clientId]: 1 },
    ...overrides,
  });

  describe('validateOp', () => {
    it('should accept a valid operation', () => {
      const op = createValidOp();
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should reject when clientId does not match', () => {
      const op = createValidOp();
      const result = validationService.validateOp(op, 'different-client');
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_CLIENT_ID);
      expect(result.error).toContain('does not match');
    });

    it('should reject missing operation ID', () => {
      const op = createValidOp({ id: '' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_OP_ID);
    });

    it('should reject non-string operation ID', () => {
      const op = createValidOp({ id: 123 });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_OP_ID);
    });

    it('should reject operation ID longer than 255 characters', () => {
      const op = createValidOp({ id: 'x'.repeat(256) });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_OP_ID);
      expect(result.error).toContain('too long');
    });

    it('should reject invalid opType', () => {
      const op = createValidOp({ opType: 'INVALID' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_OP_TYPE);
    });

    it('should reject missing opType', () => {
      const op = createValidOp({ opType: '' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_OP_TYPE);
    });

    it('should reject missing entityType', () => {
      const op = createValidOp({ entityType: '' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_ENTITY_TYPE);
    });

    it('should reject invalid entityType', () => {
      const op = createValidOp({ entityType: 'UNKNOWN_TYPE' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_ENTITY_TYPE);
      expect(result.error).toContain('Invalid entityType');
    });

    it('should accept all allowed entity types', () => {
      for (const entityType of ALLOWED_ENTITY_TYPES) {
        const op = createValidOp({ entityType });
        const result = validationService.validateOp(op, clientId);
        expect(result.valid).toBe(true);
      }
    });

    it('should reject entityId longer than 255 characters', () => {
      const op = createValidOp({ entityId: 'x'.repeat(256) });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_ENTITY_ID);
    });

    it('should reject non-string entityId', () => {
      const op = createValidOp({ entityId: 123 });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_ENTITY_ID);
    });

    // === entityIds (multi-entity batch ops) validation (#8334) ===

    it('should accept a valid entityIds array', () => {
      const op = createValidOp({ entityIds: ['task-1', 'task-2'] });
      expect(validationService.validateOp(op, clientId).valid).toBe(true);
    });

    it('should reject an entityIds element longer than 255 characters', () => {
      const op = createValidOp({ entityIds: ['ok', 'x'.repeat(256)] });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_ENTITY_ID);
    });

    it('should reject a non-string / empty entityIds element', () => {
      expect(
        validationService.validateOp(createValidOp({ entityIds: [123] }), clientId).valid,
      ).toBe(false);
      expect(
        validationService.validateOp(createValidOp({ entityIds: ['  '] }), clientId)
          .valid,
      ).toBe(false);
    });

    it('should reject more than SUPER_SYNC_MAX_ENTITY_IDS_PER_OP entries', () => {
      const op = createValidOp({ entityIds: new Array(1001).fill('id') });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_ENTITY_ID);
    });

    // === entityId validation for regular entity types ===

    it('should reject null entityId for regular entity type (TASK)', () => {
      const op = createValidOp({ entityId: null, opType: 'CRT', entityType: 'TASK' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.MISSING_ENTITY_ID);
      expect(result.error).toContain('requires entityId');
    });

    it('should reject undefined entityId for regular entity type (TAG)', () => {
      const op = createValidOp({ entityId: undefined, opType: 'UPD', entityType: 'TAG' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.MISSING_ENTITY_ID);
    });

    it('should reject missing entityId for DEL operation', () => {
      const op = createValidOp({ opType: 'DEL', entityId: null });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.MISSING_ENTITY_ID);
    });

    it('should accept DEL operation with valid entityId', () => {
      const op = createValidOp({ opType: 'DEL', entityId: 'entity-1' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    // === entityId validation for bulk entity types (ALL, RECOVERY) ===

    it('should accept null entityId for entityType ALL', () => {
      const op = createValidOp({ entityId: null, opType: 'UPD', entityType: 'ALL' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    it('should accept null entityId for entityType RECOVERY', () => {
      const op = createValidOp({
        entityId: null,
        opType: 'BATCH',
        entityType: 'RECOVERY',
      });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    // === entityId validation for full-state operations ===

    it('should accept null entityId for SYNC_IMPORT operation', () => {
      const op = createValidOp({
        entityId: null,
        opType: 'SYNC_IMPORT',
        entityType: 'TASK',
        payload: { appDataComplete: {} },
      });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    it('should accept null entityId for BACKUP_IMPORT operation', () => {
      const op = createValidOp({
        entityId: null,
        opType: 'BACKUP_IMPORT',
        entityType: 'PROJECT',
        payload: { appDataComplete: {} },
      });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    it('should accept null entityId for REPAIR operation', () => {
      const op = createValidOp({
        entityId: null,
        opType: 'REPAIR',
        entityType: 'TAG',
        payload: { appDataComplete: {} },
      });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    // === entityId validation edge cases ===

    it('should reject empty string entityId', () => {
      const op = createValidOp({ entityId: '', opType: 'CRT', entityType: 'TASK' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_ENTITY_ID);
      expect(result.error).toContain('empty');
    });

    it('should reject whitespace-only entityId', () => {
      const op = createValidOp({ entityId: '   ', opType: 'UPD', entityType: 'TASK' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_ENTITY_ID);
      expect(result.error).toContain('empty');
    });

    it('should reject tab and newline-only entityId', () => {
      const op = createValidOp({
        entityId: '\t\n  \r',
        opType: 'CRT',
        entityType: 'PROJECT',
      });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_ENTITY_ID);
    });

    it('should include opType and entityType in error message for missing entityId', () => {
      const op = createValidOp({ entityId: null, opType: 'UPD', entityType: 'PROJECT' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.error).toContain('UPD');
      expect(result.error).toContain('PROJECT');
    });

    it('should reject missing entityId for all regular entity types', () => {
      // 🔧 heyta 改动：上游这里硬编码了 SP 的实体清单。
      // 这里是「需要 entityId 的常规实体」—— 不含 MIGRATION / RECOVERY / ALL，
      // 那三个是系统级实体，本来就没有 entityId。
      const regularEntityTypes = [
        'TASK',
        'PROJECT',
        'TAG',
        'NOTE',
        'GLOBAL_CONFIG',
        'TASK_REPEAT_CFG',
        'REMINDER',
        'HABIT',
        'HABIT_LOG',
        'FOCUS_SESSION',
      ];

      for (const entityType of regularEntityTypes) {
        const op = createValidOp({ entityId: null, opType: 'UPD', entityType });
        const result = validationService.validateOp(op, clientId);
        expect(result.valid).toBe(false);
        expect(result.errorCode).toBe(SYNC_ERROR_CODES.MISSING_ENTITY_ID);
      }
    });

    it('should reject undefined payload', () => {
      const op = createValidOp({ payload: undefined });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_PAYLOAD);
    });

    it('should validate additive task-time payload identity and arithmetic', () => {
      const validPayload = {
        actionPayload: {
          taskId: 'entity-1',
          date: '2024-02-29',
          duration: 5000,
        },
        entityChanges: [],
      };
      expect(
        validationService.validateOp(
          createValidOp({
            actionType: '[TimeTracking] Sync time spent',
            opType: 'UPD',
            payload: validPayload,
          }),
          clientId,
        ).valid,
      ).toBe(true);
      expect(
        validationService.validateOp(
          createValidOp({
            actionType: '[TimeTracking] Sync time spent',
            opType: 'UPD',
            payload: {
              actionPayload: {
                taskId: 'entity-1',
                date: '0099-12-31',
                duration: 5000,
              },
              entityChanges: [],
            },
          }),
          clientId,
        ).valid,
      ).toBe(true);

      for (const actionPayload of [
        { taskId: 'other-task', date: '2024-02-29', duration: 5000 },
        { taskId: 'entity-1', date: '2024-02-30', duration: 5000 },
        { taskId: 'entity-1', date: '2024-02-29', duration: -1 },
      ]) {
        const result = validationService.validateOp(
          createValidOp({
            actionType: '[TimeTracking] Sync time spent',
            opType: 'UPD',
            payload: { actionPayload, entityChanges: [] },
          }),
          clientId,
        );
        expect(result.valid).toBe(false);
        expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_PAYLOAD);
      }
    });

    it('should reject schema version less than 1', () => {
      const op = createValidOp({ schemaVersion: 0 });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_SCHEMA_VERSION);
    });

    it('should reject schema version greater than 100', () => {
      const op = createValidOp({ schemaVersion: 101 });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_SCHEMA_VERSION);
    });

    it('should reject non-integer schema versions', () => {
      const result = validationService.validateOp(
        createValidOp({ schemaVersion: 1.5 }),
        clientId,
      );

      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_SCHEMA_VERSION);
    });

    it('should accept valid schema versions 1-100', () => {
      for (const schemaVersion of [1, 50, 100]) {
        const op = createValidOp({ schemaVersion });
        const result = validationService.validateOp(op, clientId);
        expect(result.valid).toBe(true);
      }
    });

    it('should reject invalid vector clock format', () => {
      const op = createValidOp({ vectorClock: 'invalid' });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_VECTOR_CLOCK);
    });

    it('should reject invalid vector clock entries (non-numeric values)', () => {
      const op = createValidOp({ vectorClock: { client1: '5', client2: 10 } });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_VECTOR_CLOCK);
      expect(op.vectorClock).toEqual({ client1: '5', client2: 10 });
    });

    it('preserves the 4096-entry resource boundary and rejects 4097', () => {
      const acceptedClock = Object.fromEntries(
        Array.from({ length: 4096 }, (_, index) => [`device-${index}`, index + 1]),
      );
      const accepted = validationService.validateOp(
        createValidOp({ vectorClock: acceptedClock }),
        clientId,
      );
      expect(accepted.valid).toBe(true);
      expect(Object.keys(acceptedClock)).toHaveLength(4096);

      const rejectedClock = {
        ...acceptedClock,
        'device-4096': 4097,
      };
      const rejected = validationService.validateOp(
        createValidOp({ vectorClock: rejectedClock }),
        clientId,
      );
      expect(rejected.valid).toBe(false);
      expect(rejected.errorCode).toBe(SYNC_ERROR_CODES.INVALID_VECTOR_CLOCK);
      expect(rejected.error).toContain('max 4096');
    });

    it('should reject deeply nested payloads', () => {
      let payload: Record<string, unknown> = { value: 'leaf' };
      for (let i = 0; i < 25; i++) {
        payload = { nested: payload };
      }
      const op = createValidOp({ payload });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_PAYLOAD);
      expect(result.error).toContain('too complex');
    });

    it('should skip payload complexity check for SYNC_IMPORT', () => {
      let payload: Record<string, unknown> = { value: 'leaf' };
      for (let i = 0; i < 25; i++) {
        payload = { nested: payload };
      }
      const op = createValidOp({ opType: 'SYNC_IMPORT', payload, entityId: null });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    it('should skip payload complexity check for BACKUP_IMPORT', () => {
      let payload: Record<string, unknown> = { value: 'leaf' };
      for (let i = 0; i < 25; i++) {
        payload = { nested: payload };
      }
      const op = createValidOp({ opType: 'BACKUP_IMPORT', payload, entityId: null });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    it('should skip payload complexity check for REPAIR', () => {
      let payload: Record<string, unknown> = { value: 'leaf' };
      for (let i = 0; i < 25; i++) {
        payload = { nested: payload };
      }
      const op = createValidOp({ opType: 'REPAIR', payload, entityId: null });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    it('should reject payloads larger than max size', () => {
      const service = new ValidationService({
        ...DEFAULT_SYNC_CONFIG,
        maxPayloadSizeBytes: 100,
      });
      const op = createValidOp({ payload: { data: 'x'.repeat(200) } });
      const result = service.validateOp(op, clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.PAYLOAD_TOO_LARGE);
    });

    it('should measure the size limit in UTF-8 bytes, not UTF-16 code units', () => {
      // '✓' (U+2713) is one UTF-16 code unit but three UTF-8 bytes.
      // JSON.stringify({ data: '✓'×100 }) is 111 UTF-16 code units but 311 UTF-8
      // bytes. With a 200-byte limit the old String#length check (111) wrongly
      // passed; the UTF-8 byte measure (311) correctly rejects.
      const service = new ValidationService({
        ...DEFAULT_SYNC_CONFIG,
        maxPayloadSizeBytes: 200,
      });
      const payload = { data: '✓'.repeat(100) };
      expect(JSON.stringify(payload).length).toBeLessThanOrEqual(200);
      expect(Buffer.byteLength(JSON.stringify(payload), 'utf8')).toBeGreaterThan(200);
      const result = service.validateOp(createValidOp({ payload }), clientId);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.PAYLOAD_TOO_LARGE);
    });

    it('returns the UTF-8 payload byte size on the valid result', () => {
      const asciiOp = createValidOp({ payload: { name: 'Test' } });
      const asciiResult = validationService.validateOp(asciiOp, clientId);
      expect(asciiResult.valid).toBe(true);
      expect(asciiResult.payloadBytes).toBe(
        Buffer.byteLength(JSON.stringify(asciiOp.payload), 'utf8'),
      );

      // Non-ASCII: byte size exceeds the UTF-16 code-unit count.
      const unicodeOp = createValidOp({ payload: { note: '日本語✓' } });
      const unicodeResult = validationService.validateOp(unicodeOp, clientId);
      expect(unicodeResult.valid).toBe(true);
      expect(unicodeResult.payloadBytes).toBe(
        Buffer.byteLength(JSON.stringify(unicodeOp.payload), 'utf8'),
      );
      expect(unicodeResult.payloadBytes).toBeGreaterThan(
        JSON.stringify(unicodeOp.payload).length,
      );
    });

    it('should accept timestamps in the future (clamping handled during upload)', () => {
      // Future timestamp validation removed - clamping is handled in OperationUploadService.
      const futureTime = Date.now() + 10 * 60 * 1000; // 10 minutes in future
      const op = createValidOp({ timestamp: futureTime });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    it('should accept timestamps older than server retention', () => {
      const oldTime = Date.now() - 50 * 24 * 60 * 60 * 1000; // 50 days ago (beyond 45-day retention)
      const op = createValidOp({ timestamp: oldTime });
      const result = validationService.validateOp(op, clientId);
      expect(result.valid).toBe(true);
    });

    it('should reject a non-integer timestamp that would throw on BigInt persistence', () => {
      const result = validationService.validateOp(
        createValidOp({ timestamp: Date.now() + 0.5 }),
        clientId,
      );
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_TIMESTAMP);
    });

    it('should reject a non-finite timestamp', () => {
      for (const timestamp of [Infinity, NaN]) {
        const result = validationService.validateOp(
          createValidOp({ timestamp }),
          clientId,
        );
        expect(result.valid).toBe(false);
        expect(result.errorCode).toBe(SYNC_ERROR_CODES.INVALID_TIMESTAMP);
      }
    });
  });

  describe('validatePayloadComplexity', () => {
    it('should accept simple objects', () => {
      const result = validationService.validatePayloadComplexity({ a: 1, b: 2 });
      expect(result).toBe(true);
    });

    it('should accept null', () => {
      const result = validationService.validatePayloadComplexity(null);
      expect(result).toBe(true);
    });

    it('should accept primitives', () => {
      expect(validationService.validatePayloadComplexity('string')).toBe(true);
      expect(validationService.validatePayloadComplexity(123)).toBe(true);
      expect(validationService.validatePayloadComplexity(true)).toBe(true);
    });

    it('should accept arrays within limits', () => {
      const result = validationService.validatePayloadComplexity([1, 2, 3, 4, 5]);
      expect(result).toBe(true);
    });

    it('should reject objects exceeding max depth', () => {
      let obj: Record<string, unknown> = { value: 'leaf' };
      for (let i = 0; i < 25; i++) {
        obj = { nested: obj };
      }
      const result = validationService.validatePayloadComplexity(obj);
      expect(result).toBe(false);
    });

    it('should respect custom max depth', () => {
      let obj: Record<string, unknown> = { value: 'leaf' };
      for (let i = 0; i < 5; i++) {
        obj = { nested: obj };
      }
      // 6 levels deep
      expect(validationService.validatePayloadComplexity(obj, 5)).toBe(false);
      expect(validationService.validatePayloadComplexity(obj, 10)).toBe(true);
    });

    it('should reject objects with too many keys', () => {
      const obj: Record<string, number> = {};
      for (let i = 0; i < 25000; i++) {
        obj[`key${i}`] = i;
      }
      const result = validationService.validatePayloadComplexity(obj);
      expect(result).toBe(false);
    });

    it('should respect custom max keys', () => {
      const obj: Record<string, number> = {};
      for (let i = 0; i < 100; i++) {
        obj[`key${i}`] = i;
      }
      expect(validationService.validatePayloadComplexity(obj, 20, 50)).toBe(false);
      expect(validationService.validatePayloadComplexity(obj, 20, 200)).toBe(true);
    });

    it('should count array elements towards key limit', () => {
      const arr = new Array(25000).fill(1);
      const result = validationService.validatePayloadComplexity(arr);
      expect(result).toBe(false);
    });

    it('should handle nested arrays', () => {
      const result = validationService.validatePayloadComplexity([[[[[[1]]]]]]);
      expect(result).toBe(true);
    });
  });

  describe('ALLOWED_ENTITY_TYPES', () => {
    // 🔧 heyta 改动：上游这里断言的是 Super Productivity 的 21 个实体。
    // heyta 的实体清单见 packages/shared-schema/src/entity-types.ts。
    // 服务端的 ALLOWED_ENTITY_TYPES 是 `new Set(ENTITY_TYPES)`，所以这份清单
    // 必须与共享包保持一致 —— 不一致就说明两处脱节了。
    const HEYTA_ENTITY_TYPES = [
      'TASK',
      'PROJECT',
      'TAG',
      'NOTE',
      'TASK_REPEAT_CFG',
      'REMINDER',
      'HABIT',
      'HABIT_LOG',
      'FOCUS_SESSION',
      // 🔴 heyta 新增的 AI 记忆实体。`ALLOWED_ENTITY_TYPES` 直接由
      // `ENTITY_TYPES` 派生，所以这里漏一个，"精确数量"那条断言就会红 ——
      // 这正是它存在的意义：加实体必须是有意识的决定，不能被顺手带过去。
      'AI_FEEDBACK',
      'PREFERENCE_CORRECTION',
      // 用户说过/被确认过的一条陈述记忆（AI 记忆实体的第三个，见 entity-types.ts）。
      // 同样派生自 `ENTITY_TYPES`，漏一个"精确数量"断言就红。
      'USER_MEMORY',
      'GLOBAL_CONFIG',
      'MIGRATION',
      'RECOVERY',
      'ALL',
      // 倒数纪念日 W2 的 `EVENT`。它是**有意识的新增实体**（ADR-0044 那批），
      // 而这条"精确数量"断言存在的意义就是让每一次新增都必须在这里认领一次 ——
      // W2 落地时只跑了 packages/* 的套件，服务端这一侧没人跑过，所以欠到今天。
      'EVENT',
      // 助手会话的一条消息（ADR-0045 D-4 (ii)，2026-10-05 落地）。
      // 🔴 同一条纪律：**服务端必须先于客户端上线** —— 这张白名单派生自
      // `ENTITY_TYPES`，如果生产环境的库里没有它，带 `ASSISTANT_TURN` 的 op 会被
      // 判成 `INVALID_ENTITY_TYPE` 永久拒绝（后果是 §7 第 34/41 条那两个 P0 的形状）。
      'ASSISTANT_TURN',
      // 分享实体的评论（分享/评论线，2026-10-10 并入 main）。同一条纪律。
      'COMMENT',
      // 任务附件的字节（ADR-0083 / `20261103000000_add_attachment_blobs`，2026-11-03）。
      // 🔴 又一条"服务端必须先于客户端上线"：附件上传的 op 走同一张白名单，
      // 生产库里没有它，带 `ATTACHMENT` 的 op 会被判 `INVALID_ENTITY_TYPE` 永久拒绝。
      'ATTACHMENT',
      // 外部日历镜像（只读，ADR-0089）。实体清单见 entity-types.ts。
      'CALENDAR_EVENT',
      // 自定义保存筛选 / 智能清单（ADR-0092）。
      'FILTER',
      // 清单内分组（ADR-0091）。**heyta 自己的实体**，不是 SP 专属 ——
      // 上游 SP 没有分组实体，所以它曾在本文件的 SP 专属清单里被误列，
      // 现已按产品真相移出（EntityModelMap / MODELED_ENTITY_TYPES /
      // local-api/tools/section.ts 均已建模，读侧、写工具都齐）。
      'SECTION',
      // 任务模板（ADR-0093）。实体清单见 entity-types.ts。
      'TASK_TEMPLATE',
    ];

    it('should include all heyta entity types', () => {
      for (const type of HEYTA_ENTITY_TYPES) {
        expect(ALLOWED_ENTITY_TYPES.has(type)).toBe(true);
      }
    });

    it('should have exactly the expected number of entity types', () => {
      expect(ALLOWED_ENTITY_TYPES.size).toBe(HEYTA_ENTITY_TYPES.length);
    });

    it('should NOT accept Super Productivity-only entity types', () => {
      // heyta 已移除上游的产品专属实体。如果它们又被接受，
      // 说明实体清单被上游代码覆盖回去了。
      const spOnly = [
        'TIME_TRACKING',
        'SIMPLE_COUNTER',
        'WORK_CONTEXT',
        'ISSUE_PROVIDER',
        'PLANNER',
        'MENU_TREE',
        'METRIC',
        'BOARD',
        'PLUGIN_USER_DATA',
        'PLUGIN_METADATA',
      ];
      for (const type of spOnly) {
        expect(
          ALLOWED_ENTITY_TYPES.has(type),
          `${type} 是 SP 专属实体，heyta 不应接受`,
        ).toBe(false);
      }
    });
  });
});

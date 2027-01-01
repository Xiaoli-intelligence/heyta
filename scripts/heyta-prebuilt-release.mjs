import { strict as assert } from 'node:assert';

export const MIN_PRODUCTION_FREE_BYTES = 40_000_000_000;
export const DEFAULT_PEAK_MULTIPLIER = 2;
const SHA40 = /^[0-9a-f]{40}$/;
const SHA64 = /^[0-9a-f]{64}$/;

export function validateReleaseIdentity({ sourceCommit, fingerprint, imageRef }) {
  if (!SHA40.test(sourceCommit || '')) throw new Error('source_commit 必须是完整 40 位小写 SHA');
  if (!SHA64.test(fingerprint || '')) throw new Error('fingerprint 必须是完整 64 位小写 SHA');
  const expectedTag = `supersync:heyta-${fingerprint}`;
  if (imageRef !== expectedTag) throw new Error(`镜像引用必须是当前 fingerprint 的不可变受管 tag：${expectedTag}`);
  return { sourceCommit, fingerprint, imageRef };
}

export function validateCapacity({ freeBytes, archiveBytes, minimumFreeBytes = MIN_PRODUCTION_FREE_BYTES, peakMultiplier = DEFAULT_PEAK_MULTIPLIER }) {
  for (const [name, value] of [['freeBytes', freeBytes], ['archiveBytes', archiveBytes]]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} 必须是非负整数`);
  }
  if (!Number.isFinite(peakMultiplier) || peakMultiplier < 1) throw new Error('peakMultiplier 必须 >= 1');
  const required = minimumFreeBytes + Math.ceil(archiveBytes * peakMultiplier);
  if (freeBytes < required) throw new Error(`生产空间不足：free=${freeBytes} required=${required}（保留 ${minimumFreeBytes} 字节门槛并预留构建制品峰值）`);
  return { freeBytes, required, headroom: freeBytes - required };
}

export function assertExpectedCurrent({ actual, expected }) {
  if (!/^sha256:[0-9a-f]{64}$/.test(expected || '')) throw new Error('expected-current-image 必须是完整镜像 digest');
  if (actual !== expected) throw new Error(`现网镜像 CAS 不匹配：actual=${actual} expected=${expected}`);
  return true;
}

export function validateHealthMarker(output, { sourceCommit, fingerprint }) {
  let marker;
  try { marker = JSON.parse(output); } catch { throw new Error('健康检查未返回 JSON 身份标记'); }
  if (!marker || marker.status !== 'ok' || marker.source_commit !== sourceCommit || marker.fingerprint !== fingerprint) throw new Error('健康检查身份标记与制品不一致');
  return marker;
}

export function validateRollbackPlan({ oldImage, rollbackTag }) {
  if (!/^sha256:[0-9a-f]{64}$/.test(oldImage || '')) throw new Error('旧镜像缺少完整 digest，禁止无回退点切换');
  if (!/^supersync:heyta-rollback-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}$/.test(rollbackTag || '')) throw new Error('回退 tag 不是本次受管唯一值');
  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  assert.throws(() => validateCapacity({ freeBytes: MIN_PRODUCTION_FREE_BYTES, archiveBytes: 1 }), /空间不足/);
  assert.throws(() => validateReleaseIdentity({ sourceCommit: 'a'.repeat(40), fingerprint: 'b'.repeat(64), imageRef: 'supersync:local' }), /不可变/);
  assert.throws(() => assertExpectedCurrent({ actual: 'sha256:' + 'a'.repeat(64), expected: 'sha256:' + 'b'.repeat(64) }), /CAS/);
  console.log('heyta-prebuilt-release: 3 negative guards passed');
}

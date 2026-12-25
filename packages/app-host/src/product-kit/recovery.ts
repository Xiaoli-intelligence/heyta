/** 仅给出下一步。调用方按原记录和代次原子认领，安全重试须有业务依据。 */
export type Recovery = Readonly<{
  phase: 'ready' | 'safe' | 'running' | 'unknown' | 'manual' | 'done'
  now: number
  dueAt: number
  attempts: number
  maxAttempts: number
  checks: number
  maxChecks: number
}>

export function decideRecovery(r: Recovery): 'dispatch' | 'lookup' | 'wait' | 'manual' | 'stop' {
  if (!r || ![r.now, r.dueAt, r.attempts, r.maxAttempts, r.checks, r.maxChecks]
    .every(n => Number.isSafeInteger(n) && n >= 0) || r.maxAttempts < 1) return 'manual'
  switch (r.phase) {
    case 'done': return 'stop'
    case 'ready':
    case 'safe':
      if ((r.phase === 'ready' && (r.attempts !== 0 || r.checks !== 0)) ||
          r.attempts >= r.maxAttempts) return 'manual'
      return r.now < r.dueAt ? 'wait' : 'dispatch'
    case 'running':
    case 'unknown':
      if (r.now < r.dueAt) return 'wait'
      return r.checks < r.maxChecks ? 'lookup' : 'manual'
    default: return 'manual'
  }
}

/** 第一次失败后等待 baseMs。只接受正整数毫秒。 */
export function recoveryDelay(attempts: number, baseMs: number, capMs: number): number {
  if (!Number.isSafeInteger(capMs) || capMs < 1) return 0
  if (![attempts, baseMs].every(n => Number.isSafeInteger(n) && n > 0)) return capMs
  return Math.min(capMs, baseMs * 2 ** Math.min(53, attempts - 1))
}

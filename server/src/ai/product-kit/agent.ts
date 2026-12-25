export type ToolRisk = 'read' | 'write' | 'destructive' | 'forbidden';
export function toolDecision(risk: ToolRisk, granted: boolean, mode: 'plan' | 'readonly' | 'managed'): 'execute' | 'confirm' | 'deny' {
  if (granted !== true) return 'deny'; // 未授权一律拒绝
  if (risk !== 'read' && risk !== 'write' && risk !== 'destructive' && risk !== 'forbidden') return 'deny';
  if (mode !== 'plan' && mode !== 'readonly' && mode !== 'managed') return 'deny';
  if (risk === 'forbidden') return 'deny'; // 禁止总拒绝
  if (mode === 'readonly') return risk === 'read' ? 'execute' : 'deny';
  if (risk === 'read' || mode === 'managed') return 'execute';
  return 'confirm'; // plan 下写和可恢复删除需确认
}
export type PlanBinding = { actor: string; tenant: string; tool: string; fingerprint: string; revision: string };
const keys = ['actor', 'tenant', 'tool', 'fingerprint', 'revision'] as const;
const isField = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.trim() === v;
export function matchesPlan(expected: PlanBinding, actual: PlanBinding): boolean {
  if (!expected || !actual || Array.isArray(expected) || Array.isArray(actual)) return false;
  // 逐字段精确比较，不拼接键
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(expected, k) || !Object.prototype.hasOwnProperty.call(actual, k)) return false;
    if (!isField(expected[k]) || !isField(actual[k]) || expected[k] !== actual[k]) return false;
  }
  return true;
}

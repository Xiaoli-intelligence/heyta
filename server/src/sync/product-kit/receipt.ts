/** 已有账本的判定接口。首次占位及条件更新归产品，本函数从不授予执行权。 */
export function decideReceipt(o: {
  allowed: boolean
  match: boolean
  state: string
  receipt: boolean
}): 'blocked' | 'conflict' | 'pending' | 'unknown' | 'replay' | 'rejected' {
  if (o.allowed !== true) return 'blocked'
  if (o.match !== true) return 'conflict'
  if (o.state === 'pending') return 'pending'
  if (o.receipt !== true) return 'unknown'
  if (o.state === 'completed') return 'replay'
  if (o.state === 'rejected') return 'rejected'
  return 'unknown'
}

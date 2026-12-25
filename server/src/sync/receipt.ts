import { decideReceipt } from './product-kit/receipt';

// 复用原序号前，分别确认授权范围、操作内容与持久记录。坏回执不能让客户端清空待传队列。
export function canReplaySequence(owner: number, userId: number, match: boolean, seq: number): boolean {
  const decision = decideReceipt({
    allowed: owner === userId,
    match,
    state: 'completed',
    receipt: Number.isSafeInteger(seq) && seq > 0,
  });
  if (decision === 'unknown') throw new Error('Missing original operation sequence');
  return decision === 'replay';
}

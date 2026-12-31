import { z } from 'zod';

// Only the sequence number shared by an account is needed. No task, op or durable device identifiers.
const sample = z.object({
  probe: z.string().regex(/^[a-z0-9]{12,28}$/),
  phase: z.enum(['pulse', 'away', 'sent', 'applied', 'retry', 'reconnected', 'hint']),
  mode: z.enum(['readable', 'vault', 'password']),
  at: z.number().int().positive().safe(),
  online: z.boolean(),
  hinted: z.boolean(),
  seq: z.number().int().positive().safe().optional(),
}).strict().refine(s => (s.phase === 'sent' || s.phase === 'applied' || s.phase === 'hint') === (s.seq !== undefined));
export function qualitySample(raw: unknown) {
  const result = sample.safeParse(raw);
  return result.success ? result.data : null;
}

type Row = { userId: number | null; platform: string; appVersion: string | null; receivedAt: bigint; propsJson: unknown };
type Point = z.infer<typeof sample> & Pick<Row, 'platform' | 'appVersion'>;
const bin = () => ({
  durations: [] as number[], within: 0, missing: 0, pending: 0, unknown: 0,
  sessions: 0, retrySessions: 0, pulses: 0, online: 0, retries: 0, reconnected: 0, withoutHint: 0, recovered: 0,
});
type Bin = ReturnType<typeof bin>;
function finish({durations, ...counts}: Bin) {
  durations.sort((a,b) => a-b);
  const percentile = (p: number) => durations[Math.ceil(p * durations.length / 100)-1] ?? null;
  return {...counts, arrived: durations.length, p50: percentile(50), p95: percentile(95), p99: percentile(99)};
}

const FRESH_MS = 90_000;
const TIMEOUT_MS = 120_000;
export function summarizeQuality(rows: Row[], now: number) {
  const byUser = new Map<number, Point[]>();
  for (const row of rows) {
    if (row.userId === null) continue;
    const s = qualitySample(row.propsJson);
    if (!s || s.at > Number(row.receivedAt)+1000 || s.at < now-86_400_000) continue;
    const points = byUser.get(row.userId) ?? [];
    points.push({...s, platform:row.platform, appVersion:row.appVersion});
    byUser.set(row.userId, points);
  }
  const total = bin();
  const groups = new Map<string, {platform:string; appVersion:string|null; mode:string; stats:Bin}>();
  function record(p:Point, fn:(b:Bin)=>void) {
    const {platform,appVersion,mode} = p;
    const key = JSON.stringify([platform,appVersion,mode]);
    if (!groups.has(key)) groups.set(key,{platform,appVersion,mode,stats:bin()});
    fn(groups.get(key)!.stats);
    fn(total);
  }
  for (const points of byUser.values()) {
    points.sort((a,b) => a.at-b.at);
    const sessions = new Set<string>();
    const retried = new Set<string>();
    const awaiting = new Set<string>();
    const seen = new Set<string>();
    const applied = new Map<string,Point>();
    const hinted = new Set<string>();
    const observedUntil = new Map<string,number>();
    const present = new Map<string,Point>();
    // Segment foreground sessions. A later bootstrap cannot confirm a previous timeout.
    for (const p of points) {
      const key = p.probe+':'+p.seq;
      if (p.phase === 'applied' && !applied.has(key)) applied.set(key,p);
      if (p.phase === 'hint') hinted.add(key);
      if (p.phase === 'pulse') observedUntil.set(p.probe,p.at);
    }
    for (const p of points) {
      const key = [p.probe,p.phase,p.seq ?? p.at].join(':');
      if (seen.has(key)) continue;
      seen.add(key);
      if (p.phase === 'away') { present.delete(p.probe); continue; }
      if (p.phase === 'pulse') {
        if (!sessions.has(p.probe)) {
          sessions.add(p.probe);
          record(p, b => { b.sessions++; });
        }
        present.set(p.probe,p);
        record(p,b => { b.pulses++; if(p.online) b.online++; });
      }
      if (p.phase === 'retry' && present.has(p.probe)) {
        const first = !retried.has(p.probe);
        retried.add(p.probe);
        awaiting.add(p.probe);
        record(p,b => { b.retries++; if (first) b.retrySessions++; });
      }
      if (p.phase === 'reconnected' && awaiting.delete(p.probe)) record(p,b => { b.reconnected++; });
      if (p.phase !== 'sent') continue;
      for (const [peer,receiver] of present) {
        if (p.at-receiver.at > FRESH_MS) { present.delete(peer); continue; }
        if (peer === p.probe || receiver.mode !== p.mode) continue;
        const ack = applied.get(peer+':'+p.seq);
        record(receiver, b => {
          if (ack) {
            const ms = ack.at-p.at;
            if (ms < 0 || ack.mode !== p.mode) { b.unknown++; return; }
            b.durations.push(ms);
            if (ms <= 1000) b.within++;
            if (!ack.hinted) { b.withoutHint++; b.recovered++; }
          } else if (now-p.at < TIMEOUT_MS) {
            b.pending++;
          } else if ((observedUntil.get(peer) ?? 0) >= p.at+TIMEOUT_MS) {
            b.missing++;
            if (!hinted.has(peer+':'+p.seq)) b.withoutHint++;
          } else {
            b.unknown++;
          }
        });
      }
    }
  }
  return {total:finish(total), groups:Array.from(groups.values(),({stats,...dim})=>({...dim,...finish(stats)}))};
}

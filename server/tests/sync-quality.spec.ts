import { describe, expect, it } from 'vitest';
import { summarizeQuality, qualitySample } from '../src/admin/sync-quality';

const t = 1_800_000_000_000;
function row(peer: string, phase: string, ms: number, seq?: number, online = true, hinted = true) {
  return {userId: 42, platform: 'ios', appVersion: '1.2.3', receivedAt: BigInt(t+ms+1),
    propsJson: {probe:peer.repeat(12), phase, at:t+ms, online, hinted, mode:'vault', ...(seq ? {seq}: {})}};
}

describe('foreground sync quality', () => {
  it('includes stalled peers in the denominator, distinguishes HTTP recovery and ignores retries', () => {
    const data = [row('b','pulse',-1), row('b','pulse',125000,undefined,false),
      row('a','sent',0,1),row('a','sent',0,1),row('a','sent',0,2),row('a','sent',0,3),
      row('b','applied',1000,1),row('b','applied',1100,1),
      row('b','applied',1200,2,true,false),row('b','retry',100),row('b','retry',300),row('b','reconnected',500)];
    const report = summarizeQuality(data.reverse(),t+200000);
    expect(report.total).toMatchObject({arrived:2,missing:1,p50:1000,p95:1200,p99:1200,
      within:1,sessions:1,retrySessions:1,online:1,pulses:2,reconnected:1,retries:2,recovered:1,withoutHint:2});
    expect(report.groups[0]).toMatchObject({platform:'ios',appVersion:'1.2.3',mode:'vault',missing:1});
    expect(JSON.stringify(report)).not.toContain('bbbbbbbbbbbb');
  });
  it('never pairs across accounts, across closed sessions, with the sender or a first bootstrap', () => {
    const data = [row('a','sent',0,1),row('a','pulse',-1),row('b','pulse',-3),row('b','away',-1),
      row('b','applied',100,1),row('c','applied',1,1),{...row('d','pulse',-1),userId:41}];
    expect(summarizeQuality(data,t+200000).total).toMatchObject({arrived:0,missing:0,p95:null});
  });
  it('distinguishes incomplete observation and clock disagreement from a confirmed timeout', () => {
    const data = [row('a','sent',0,1),row('b','pulse',-500),row('b','applied',-1,1),row('c','pulse',-1)];
    expect(summarizeQuality(data,t+200000).total).toMatchObject({missing:0,unknown:2,arrived:0});
    expect(qualitySample({...row('b','pulse',1).propsJson, title:'private'})).toBeNull();
  });
});

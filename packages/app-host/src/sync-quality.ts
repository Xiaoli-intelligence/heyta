import type { OpLogEngine } from '@heyta/op-log';
import { trackSyncQuality, qualityScope } from './product-events.js';

type Mode = 'readable' | 'vault' | 'password';
type Phase = 'pulse' | 'sent' | 'applied' | 'away' | 'retry' | 'reconnected' | 'hint';
const attached = new WeakMap<OpLogEngine, SyncQuality>();
let foreground = true;
let revision = 0;

export function setSyncForeground(value: boolean): void {
  if (foreground !== value) revision++;
  foreground = value;
}

// Ephemeral per foreground session, never a persistent device identifier.
const newProbe = () => Math.random().toString(36).slice(2, 10).padStart(8, '0')
  + Math.random().toString(36).slice(2, 10).padStart(8, '0');

export class SyncQuality {
  private probe = newProbe();
  private session = revision;
  private owner?: string;
  private mode?: Mode;
  private online = false;
  private retrying = false;
  private offset = 0;
  private calibrated = 0;
  private pulseAt = 0;
  private firstAnchor = 0;
  private commits = new Map<string, number>();
  private latestHint = 0;

  private reset(): void {
    this.probe = newProbe();
    this.calibrated = this.latestHint = this.firstAnchor = this.pulseAt = 0;
    this.commits.clear();
    this.retrying = false;
  }

  private enabled(): boolean {
    const scope = qualityScope();
    if (this.session !== revision || scope !== this.owner) {
      this.session = revision;
      this.owner = scope;
      this.reset();
    }
    return foreground && scope !== undefined;
  }

  private send(phase: Phase, seq?: number, at = Date.now()): void {
    if (!this.enabled() || !this.mode || !this.calibrated ||
        Math.abs(Date.now() - this.calibrated) > 90_000) return;
    trackSyncQuality({
      probe: this.probe, mode: this.mode, online: this.online,
      phase, at: at + this.offset, hinted: seq !== undefined && seq <= this.latestHint,
      ...(seq !== undefined ? {seq} : {}),
    });
  }

  // The server stamps the download immediately before responding. The midpoint
  // estimate has uncertainty up to half the request duration. Reject slow clocks.
  clock(mode: Mode, server: number, start: number, end: number): void {
    if (!this.enabled()) return;
    if (end < start || end-start > 400 || !Number.isSafeInteger(server)) {
      this.calibrated = 0;
      return;
    }
    const offset = server - Math.round((start+end)/2);
    if (this.mode !== mode || (this.calibrated && Math.abs(offset-this.offset)>400)) this.reset();
    this.mode = mode;
    this.offset = offset;
    this.calibrated = end;
    if (!this.firstAnchor) this.firstAnchor = server;
    if (end-this.pulseAt >= 50_000) {
      this.send('pulse');
      this.pulseAt = end;
    }
  }

  commit(id?: string): void {
    if (!id || !this.enabled() || !this.calibrated) return;
    if (this.commits.size >= 200) this.commits.delete(this.commits.keys().next().value!);
    this.commits.set(id, Date.now());
  }

  uploaded(seqs: ReadonlyMap<string, number>): void {
    for (const [id, seq] of seqs) {
      const at = this.commits.get(id);
      if (at !== undefined) {
        this.commits.delete(id);
        this.send('sent', seq, at);
      }
    }
  }

  hint(seq: number): void {
    this.latestHint = Math.max(this.latestHint, seq);
    this.send('hint', seq);
  }

  applied(seq: number, receivedAt?: number): void {
    // Historical bootstrap rows cannot match a foreground sender in this session.
    if (receivedAt !== undefined && receivedAt < this.firstAnchor - 1000) return;
    this.send('applied', seq);
  }

  transport(state: 'connected' | 'down' | 'retry' | 'disposed'): void {
    this.online = state === 'connected';
    if (state === 'disposed') { this.send('away'); this.reset(); }
    if (state === 'retry') { this.send('retry'); this.retrying = true; }
    if (state === 'connected' && this.retrying) { this.send('reconnected'); this.retrying = false; }
  }
}

export function observeEngine(engine: OpLogEngine): SyncQuality {
  const existing = attached.get(engine);
  if (existing) return existing;
  const observer = new SyncQuality();
  attached.set(engine, observer);
  engine.onLocalCommit?.(id => observer.commit(id));
  return observer;
}

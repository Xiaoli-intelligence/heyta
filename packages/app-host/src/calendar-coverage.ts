import {
  calendarEventWindowIntersection, parseCalendarEventWindow,
  type CalendarEventWindow,
} from '@heyta/domain';

export function isHubAccount(id: unknown): id is string {
  return typeof id === 'string' && id.trim() === id && !!id &&
    !id.startsWith('ics:') && id !== 'screenshot';
}

export function scopeKey(orgId: string, calendarId: string): string {
  return JSON.stringify([orgId, calendarId]);
}

interface Scope extends CalendarEventWindow {
  orgId: string;
  calendarId: string;
  seen: string[];
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 空列表不证明任何一本日历成功。范围还要裁到实际请求窗口。 */
export function readCoverage(body: unknown, window: CalendarEventWindow, stored = false) {
  const scopes = new Map<string, Scope>();
  if (!record(body) || !Array.isArray(body.coverage) ||
      (body.warnings !== undefined && (!Array.isArray(body.warnings) || body.warnings.length)) ||
      (body.complete !== undefined && body.complete !== true) ||
      (body.hasMore !== undefined && body.hasMore !== false) ||
      body.nextPageToken || body.has_more || body.next_page_token || body.partial) return scopes;
  for (const raw of body.coverage) {
    if (!record(raw) || !isHubAccount(raw.orgId) || typeof raw.calendarId !== 'string' ||
        !raw.calendarId || raw.calendarId.trim() !== raw.calendarId ||
        raw.complete === false || raw.hasMore || raw.partial) return new Map<string, Scope>();
    const claimed = parseCalendarEventWindow(raw);
    const range = stored ? claimed : calendarEventWindowIntersection(claimed, window);
    if (!range) continue;
    const key = scopeKey(raw.orgId, raw.calendarId);
    if (scopes.has(key)) return new Map<string, Scope>();
    const seen = stored && Array.isArray(raw.seen) ? raw.seen.filter((id): id is string =>
      typeof id === 'string') : [];
    scopes.set(key, { ...range, orgId: raw.orgId, calendarId: raw.calendarId, seen });
  }
  return scopes;
}

export function readBaseline(value: unknown, connection: string) {
  if (typeof value !== 'string') return;
  try {
    const raw: unknown = JSON.parse(value);
    const window = parseCalendarEventWindow(raw);
    if (!window || !record(raw) || raw.connection !== connection) return;
    return { window, etag: raw.etag, scopes: readCoverage(raw, window, true) };
  } catch {
    return;
  }
}

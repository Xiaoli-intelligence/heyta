import { Priority, toLocalDate, addDays, localDateTimeToEpoch, type LocalDate } from '@heyta/domain';

/** Text in original image coordinates. Never serialize this structure into chat history. */
export interface ScreenWord { x: number; y: number; w: number; h: number; text: string }
export interface ScreenRaster { width: number; height: number; data: Uint8ClampedArray }
export interface ScreenList { name: string; folder?: string; color?: string }
export interface ScreenRow {
  title: string;
  list?: ScreenList;
  tags: string[];
  note: string;
  priority: Priority;
  clock: string;
  alarm: boolean;
  date?: LocalDate;
  box: boolean;
  x: number;
}
export interface ScreenGroup {
  rows: ScreenRow[];
  lists: ScreenList[];
  tags: ScreenList[];
  truncated: boolean;
}

export function screenshotIntent(text: string): boolean {
  const value = text.trim();
  if (!value) return true;
  if (/禁止|怎么|如何|不要|不用|先别|别导|不导|不[想要]|能否|是否|可以吗|吗[？?]?$|[？?]|总结|解释|仅识别|只[看读]|\b(?:not|never|how|don't|without|summarize|explain)\b/i.test(value)) return false;
  return /导入|录入|迁移|复刻|照搬|添加|加到|帮我建|创建|\bimport\b/i.test(value);
}

// OCR may emit an entire line or separate words. Prefer a complete match
// before taking a prefix, so "12:00 PM" never leaves "PM" in the title.
function edges(pattern: RegExp) {
  return {
    first: new RegExp('^(' + pattern.source + ')(?=\\s|$)', pattern.flags),
    last: new RegExp('(?:^|\\s)(' + pattern.source + ')$', pattern.flags),
  };
}
const dates = edges(/today|tomorrow|yesterday|今天|今日|明天|明日|昨天|昨日|(?:\d{4}[-/.年])?\d{1,2}[-/.月]\d{1,2}日?/iu);
const times = edges(/\d{1,2}[:：]\d{2}(?:\s*[ap]m)?(?:\s*[-–—~至]\s*\d{1,2}[:：]\d{2}(?:\s*[ap]m)?)?/i);
const boxMark = /^(?:□|☐|\[ \])/;
const middle = (b: ScreenWord) => b.y + b.h / 2;
const right = (b: ScreenWord) => b.x + b.w;
const label = (s: string) => s.replace(/^[<〈⌄∨﹀\s]+/u, '').replace(/^[口囗□☐≡三=]\s*/u, '').trim();
const key = (s: string) => s.replace(/\s/g, '').toLowerCase();

function calendarDay(value: string, now: number): LocalDate | undefined {
  const day = toLocalDate(now);
  if (/^(today|今天|今日)$/i.test(value)) return day;
  if (/^(tomorrow|明天|明日)$/i.test(value)) return addDays(day, 1);
  if (/^(yesterday|昨天|昨日)$/i.test(value)) return addDays(day, -1);
  const m = /^(?:(\d{4})[-/.年])?(\d{1,2})[-/.月](\d{1,2})日?$/.exec(value);
  if (!m) return undefined;
  const epoch = localDateTimeToEpoch([m[1] ?? day.slice(0, 4), m[2]!.padStart(2, '0'), m[3]!.padStart(2, '0')].join('-'));
  return epoch === undefined ? undefined : toLocalDate(epoch);
}

function swatch(image: ScreenRaster, x: number, y: number, width: number, height: number): string | undefined {
  let best = 0;
  let color: string | undefined;
  let hits = 0;
  for (let j = Math.max(0, Math.round(y)); j < Math.min(y + height, image.height); ++j) {
    for (let i = Math.max(0, Math.round(x)); i < Math.min(x + width, image.width); ++i) {
      const k = (j * image.width + i) * 4;
      const r = image.data[k]!, g = image.data[k + 1]!, b = image.data[k + 2]!;
      const delta = Math.max(r, g, b) - Math.min(r, g, b);
      if (delta < 55) continue;
      ++hits;
      if (delta > best) {
        best = delta;
        color = '#' + [r, g, b].map(n => n.toString(16).padStart(2, '0')).join('');
      }
    }
  }
  return hits >= 4 ? color : undefined;
}

// Store the nearest semantic palette slot, never a literal screenshot colour.
// Tags and list icons have different palettes. Circular hue distance keeps reds
// near the wrap-around together in both light and dark themes.
function paletteSlot(color: string, tag: boolean): string {
  const [r, g, b] = [1, 3, 5].map(i => Number.parseInt(color.slice(i, i + 2), 16)) as [number, number, number];
  const hue = (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI + 360) % 360;
  const hues = tag ? [0, 40, 155, 198, 222] : [0, 35, 125, 175, 195, 220, 290, 330];
  const distance = (n: number) => Math.min(Math.abs(hue - n), 360 - Math.abs(hue - n));
  const best = hues.reduce((a, b) => distance(a) <= distance(b) ? a : b);
  return String(hues.indexOf(best) + 1);
}

function priority(color: string | undefined): Priority {
  if (!color) return Priority.None;
  const [r, g, b] = [1, 3, 5].map(i => Number.parseInt(color.slice(i, i + 2), 16)) as [number, number, number];
  if (b > r && b > g) return Priority.Low;
  return g > r * 0.43 ? Priority.Medium : Priority.High;
}

/** A hollow control alongside a line of type, independent of resolution or theme.
 * Compare the four edges to the empty interior. No template image or fixed column. */
function checkbox(word: ScreenWord, image: ScreenRaster): Priority | undefined {
  const h = Math.min(word.h, 96);
  const at = (x: number, y: number) => {
    const i = (Math.round(y) * image.width + Math.round(x)) * 4;
    return image.data[i]! + image.data[i + 1]! + image.data[i + 2]!;
  };
  if (boxMark.test(word.text)) return Priority.None;
  const cy = middle(word);
  for (let x = Math.max(0, word.x - 2 * h); x < word.x + h * 0.59; x++) {
    const inside = at(x, cy);
    const line = (dx: number, dy: number) => {
      for (let d = Math.max(1, Math.round(h * 0.18)); d < h * 0.76; d++) {
        if (Math.abs(at(x + dx * d, cy + dy * d) - inside) > 100) return d;
      }
      return 0;
    };
    const a = line(-1, 0), b = line(1, 0);
    if (!a || !b || Math.abs(a - b) > h * 0.12) continue;
    const c = line(0, -1), d = line(0, 1);
    if (!c || !d || Math.abs(a + b - c - d) > h * 0.12 || a + b < h * 0.56) continue;
    let hollow = true;
    const radius = Math.min(a + b, c + d) / 3;
    for (let j = -radius; j <= radius && hollow; j += 2) {
      for (let i = -radius; i <= radius; i += 2) {
        if (Math.abs(at(x + (b - a) / 2 + i, cy + (d - c) / 2 + j) - inside) > 70) {
          hollow = false;
          break;
        }
      }
    }
    if (!hollow) continue;
    return priority(swatch(image, x - a - 2, cy - c - 2, a + b + 5, c + d + 5));
  }
  return undefined;
}

const sections = /^(lists|projects|清单|列表|tags|标签|filters|过滤器|已存视图)$/i;
const isList = /^(lists|projects|清单|列表)$/i;
const isTag = /^(tags|标签)$/i;
const isInbox = /^(inbox|收集箱)$/i;
const countSuffix = /\s+[（(]?(\d+)[）)]?$/;
const plain = (s: string) => s.replace(/^[^\p{L}\d]+/u, '').trim();
const compareLine = (a: ScreenWord, b: ScreenWord) => middle(a) - middle(b) || a.x - b.x;

function readLegend(boxes: ScreenWord[], image: ScreenRaster, unit: number) {
  const lists: ScreenList[] = [], tags: ScreenList[] = [];
  const headers = boxes.filter(b => sections.test(b.text));
  const first = headers.find(b => headers.some(c => b !== c && Math.abs(b.x - c.x) < unit));
  if (!first) return { lists, tags, body: boxes };
  // Estimate the gutter from the first content column after the navigation labels.
  const columns = boxes.filter(b => b.x > first.x + 3 * unit && !/^\d+$/.test(b.text));
  const boundary = Math.min(...columns.map(b => b.x));
  if (!Number.isFinite(boundary)) return { lists, tags, body: boxes };
  const side = boxes.filter(b => right(b) < boundary);
  let section: 'lists' | 'tags' | undefined;
  let parent: ScreenWord | undefined;
  for (const b of side) {
    if (isList.test(b.text)) { section = 'lists'; continue; }
    if (isTag.test(b.text)) { section = 'tags'; continue; }
    if (sections.test(b.text)) { section = undefined; continue; }
    if (!section || /^\d+$/.test(b.text) || b.h < unit * 0.55) continue;
    const name = section === 'lists' ? label(b.text) : b.text.trim();
    if (!name || name.length > 100) continue;
    const counter = side.find(c => c.x > right(b) && /^\d+$/.test(c.text) && Math.abs(middle(b) - middle(c)) < unit / 2);
    const end = counter?.x ?? boundary;
    const dot = swatch(image, right(b), middle(b) - unit / 2, end - right(b), unit);
    if (section === 'lists' && parent && b.x <= parent.x + unit) parent = undefined;
    const item = { name, ...(dot ? { color: paletteSlot(dot, section === 'tags') } : {}) };
    if (section === 'tags') tags.push(item);
    else {
      lists.push(parent ? { ...item, folder: label(parent.text) } : item);
      if (/^[<〈⌄∨﹀口囗]/.test(b.text)) parent = b;
    }
  }
  return { lists, tags, body: boxes.filter(b => b.x >= boundary) };
}

function linesOf(words: ScreenWord[]) {
  const lines: ScreenWord[][] = [];
  for (const b of words) {
    const last = lines.at(-1);
    if (last && Math.abs(middle(last[0]!) - middle(b)) <= Math.min(last[0]!.h, b.h) * 0.65) last.push(b);
    else lines.push([b]);
  }
  return lines.map(line => line.sort((a, b) => a.x - b.x));
}

/** Segmentation proposes evidence, not actions. Both left and right metadata, date
 * sections and unscheduled rows use this path. Coordinates are relative to type size. */
export function readSchedule(words: ScreenWord[], image: ScreenRaster, now: number): ScreenGroup | 'incomplete' | undefined {
  if (!words.length || words.length > 1000) return undefined;
  const boxes = words.filter(b => b.text.trim() && b.w > 0 && b.h > 0 && b.h < image.height / 3)
    .map(b => ({ ...b, text: b.text.trim() })).sort(compareLine);
  if (!boxes.length) return undefined;
  const unit = boxes.map(b => b.h).sort((a, b) => a - b)[Math.floor(boxes.length / 2)]!;
  const { lists, tags, body } = readLegend(boxes, image, unit);
  const lines = linesOf(body);
  // Parallel date headings imply independent reading lanes. An undivided
  // horizontal line containing several tasks is ambiguous and must not be merged.
  const anchors = lines.find(line => line.length > 1 && line.every((b, i) =>
    calendarDay(plain(b.text.replace(countSuffix, '')), now) &&
    (i === 0 || b.x - right(line[i - 1]!) > unit)));
  if (!anchors) return readLane(lines, image, now, unit, lists, tags);
  const lanes = anchors.map((): ScreenWord[] => []);
  for (const item of body) {
    if (middle(item) < middle(anchors[0]!) - unit) continue;
    let lane = 0;
    while (lane + 1 < anchors.length && item.x >= anchors[lane + 1]!.x - unit) lane++;
    lanes[lane]!.push(item);
  }
  const combined: ScreenGroup = { rows: [], lists, tags, truncated: false };
  for (const lane of lanes) {
    const part = readLane(linesOf(lane), image, now, unit, lists, tags);
    if (!part || part === 'incomplete') return 'incomplete';
    combined.rows.push(...part.rows);
    combined.truncated ||= part.truncated;
  }
  return combined.rows.length <= 100 ? combined : 'incomplete';
}

function readLane(lines: ScreenWord[][], image: ScreenRaster, now: number, unit: number,
  lists: ScreenList[], tags: ScreenList[]): ScreenGroup | 'incomplete' | undefined {
  const rows: ScreenRow[] = [];
  let truncated = false;
  let groupDate: LocalDate | undefined;
  let groupCount: number | undefined;
  let groupStart = 0;
  let lastY = -Infinity;
  const complete = () => groupCount === undefined || rows.length - groupStart === groupCount;
  for (const line of lines) {
    const first = line[0]!;
    const y = middle(first);
    const text = line.map(b => b.text).join(' ');
    const count = text.match(countSuffix);
    const header = plain(text.replace(countSuffix, '')).replace(/^三\s+/, '');
    const headerDate = calendarDay(header, now);
    if (headerDate || (count && groupDate && !rows.length && header.length < 16)) {
      if (!complete()) return 'incomplete';
      if (headerDate) groupDate = headerDate;
      groupCount = count ? Number(count[1]) : undefined;
      groupStart = rows.length;
      lastY = -Infinity;
      continue;
    }
    if (/^(?:\+\s*)?(?:add task|添加任务|添加到)/i.test(text) || /^[X×+…]$/.test(text)) continue;
    const matchedTag = tags.find(t => key(t.name) === key(text));
    if (rows.length && (matchedTag || /^#[^\s]+$/.test(text)) && y - lastY < unit * 3) {
      const name = matchedTag?.name ?? text.slice(1);
      if (!matchedTag) tags.push({ name });
      rows.at(-1)!.tags.push(name);
      lastY = y;
      continue;
    }
    let date: LocalDate | undefined;
    let clock = '', alarm = false;
    let list: ScreenList | undefined;
    const titleParts: ScreenWord[] = [];
    const rowTags: string[] = [];
    for (const item of line) {
      let rest = item.text;
      if (/^#[^\s]+$/.test(rest)) {
        const name = rest.slice(1);
        if (!tags.some(t => t.name === name)) tags.push({ name });
        rowTags.push(name);
        continue;
      }
      const leadingDay = rest.match(dates.first);
      if (leadingDay) {
        if (date) return 'incomplete';
        date = calendarDay(leadingDay[1]!, now);
        if (!date) return 'incomplete';
        rest = rest.slice(leadingDay[0].length).trim();
      }
      const leadingTime = rest.match(times.first);
      if (leadingTime) {
        if (clock) return 'incomplete';
        clock = leadingTime[1]!.replaceAll('：', ':');
        rest = rest.slice(leadingTime[0].length).trim();
      }
      const time = rest.match(times.last);
      if (time) {
        if (clock) return 'incomplete';
        clock = time[1]!.replaceAll('：', ':');
        rest = rest.slice(0, time.index).trim();
        const bell = /(?:^|\s)([QC〇○◯O⏰]|闹钟)$/iu;
        alarm = bell.test(rest);
        rest = rest.replace(bell, '').trim();
      }
      const dateMatch = rest.match(dates.last);
      if (dateMatch) {
        if (date) return 'incomplete';
        date = calendarDay(dateMatch[1]!, now);
        if (!date) return 'incomplete';
        rest = rest.slice(0, dateMatch.index).trim();
      }
      if (!rest) continue;
      // Match whole words at metadata boundaries. An adjacent icon may
      // have been read as a single trailing glyph.
      const matches = [...lists, { name: 'Inbox' }, { name: '收集箱' }]
        .filter(l => {
          if (key(rest) === key(l.name)) return true;
          const at = rest.lastIndexOf(l.name);
          return (time || dateMatch) && at >= 0 && (!at || /\s/.test(rest[at - 1]!)) &&
            rest.slice(at + l.name.length).trim().length <= 1;
        }).sort((a, b) => b.name.length - a.name.length);
      const known = matches[0];
      if (known) {
        if (matches.length > 1 && key(matches[1]!.name) === key(known.name)) return 'incomplete';
        if (!isInbox.test(known.name)) list = known;
        rest = key(rest) === key(known.name) ? '' : rest.slice(0, rest.lastIndexOf(known.name)).trim();
      }
      if (rest) titleParts.push({ ...item, text: rest });
    }
    const lead = titleParts[0];
    if (!lead) {
      if (clock || date) return 'incomplete';
      continue;
    }
    if (titleParts.filter(b => boxMark.test(b.text)).length > 1) return 'incomplete';
    const box = checkbox(lead, image);
    const title = titleParts.map(b => b.text).join(' ').replace(/^[①-⑳□☐◻]\s*|^\[ \]\s*/u, '')
      .replace(/^[DO]\s+/i, match => box === undefined ? match : '').replace(/^［([^］]+)］\s*/u, '[$1] ');
    if (!clock && !date && box === undefined && !list && !rowTags.length) {
      if (rows.length && y - lastY < unit * 2 && lead.x >= rows.at(-1)!.x - unit &&
          lead.x < rows.at(-1)!.x + 4 * unit) {
        const prev = rows.at(-1)!;
        prev.note = [prev.note, title].filter(Boolean).join('\n');
        if (/…|\.{3}$/.test(title)) truncated = true;
        lastY = y;
      }
      continue;
    }
    if (!title || title.length > 512) return 'incomplete';
    if (/…|\.{3}$/.test(title) || /[（(][^）)]*$/.test(title)) truncated = true;
    const day = date ?? groupDate;
    if (clock && !day) return 'incomplete';
    rows.push({ title, ...(list ? { list } : {}), tags: rowTags, note: '', clock, alarm,
      ...(day ? { date: day } : {}), box: box !== undefined, x: lead.x, priority: box ?? Priority.None });
    lastY = y;
  }
  if (!complete() || rows.length > 100) return 'incomplete';
  if (!rows.length || !rows.some(r => r.box || r.list || r.clock || r.tags.length)) return undefined;
  return { rows, lists, tags, truncated };
}

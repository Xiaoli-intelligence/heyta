import { createRoutedModelCall, type RoutedModelCallOptions } from './ai-routed-model.js';
import type { ScreenGroup } from './screenshot-layout.js';

export interface TimedRow {
  kind: 'task' | 'event';
  index: number;
  start?: number;
  end?: number;
}

// The planner and its validator share one ordered policy. Every new evidence
// category needs a description for the model and a matching local predicate.
interface Rule {
  cue: string;
  kind: TimedRow['kind'];
  matches: (box: boolean, timeCount: number) => boolean;
}
const rules: readonly Rule[] = [
  { cue: '有任务框，即使有起止区间', kind: 'task', matches: box => box },
  { cue: '没有任务框，且同时有开始、结束两个时刻', kind: 'event', matches: (_, count) => count === 2 },
  { cue: '单个时刻、只有日期或完全没有排期', kind: 'task', matches: (_, count) => count < 2 },
];

/**
 * Candidate evidence is layout-independent. The planner has no tools, raw OCR,
 * contact data, entity IDs or free-form write arguments.
 */
const plannerInstructions = [
  '你是清单迁移规划器。按每行提供的证据判断实体类型，不能照搬相邻行的类型。来源可能是列表、日历或日程表，字段左右顺序和截图语言不限。',
  '每条输入依次为 [来源编号, 有任务框, 日期或null, 时钟文本或null, 有提醒图标, 有清单, 标签数, 有备注]。编号只引用原始行。清单、标签、备注、提醒均附属于该行，不单独建任务。',
  '逐行按以下顺序选取第一条匹配的规则。不能从分组或相邻行推断类型。日期、标签和闹钟均不等于时间区间。',
  ...rules.map(({ cue, kind }, index) => [index + 1, cue, '→', kind].join(' ')),
  '按本地时间换算从零点起的整数分钟。12 AM 是 0 点，12 PM 是 12 点。不要把日期或提醒当成时刻。没有时刻填两个 null，单个时刻填第一格、第二格 null。时间区间填起止两格。',
  '仅返回 JSON 二维数组，格式 [[来源编号,"task"或"event",第一格,第二格],...]。每条输入必须有且只有一条输出，按来源编号原顺序排列。缺乏依据不要创造内容或调用工具。',
].join('\n');

export function screenshotMessages(group: ScreenGroup) {
  return [
    { role: 'system' as const, content: plannerInstructions },
    { role: 'user' as const, content: JSON.stringify(group.rows.map((r, i) =>
      [i + 1, r.box, r.date ?? null, r.clock || null, r.alarm, !!r.list, r.tags.length, !!r.note])) },
  ];
}

function minutes(clock: string): number {
  const m = /^(\d{1,2})[:：](\d{2})\s*(am|pm)?$/i.exec(clock.trim());
  if (!m) return NaN;
  const hour = Number(m[1]), minute = Number(m[2]);
  if (minute >= 60 || (m[3] ? hour < 1 || hour > 12 : hour > 23)) return NaN;
  return (m[3] ? hour % 12 + (m[3].toLowerCase() === 'pm' ? 12 : 0) : hour) * 60 + minute;
}

export function verifyScreenshotPlan(group: ScreenGroup, text: string): TimedRow[] | undefined {
  let plan: unknown;
  try { plan = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')); }
  catch { return undefined; }
  if (!Array.isArray(plan) || plan.length !== group.rows.length) return undefined;
  const result: TimedRow[] = [];
  for (const [index, row] of group.rows.entries()) {
    const item: unknown = plan[index];
    if (!Array.isArray(item) || item.length !== 4 || item[0] !== index + 1) return undefined;
    const parts = row.clock ? row.clock.split(/[-–—~至]/).map(minutes) : [];
    const [start, end] = parts;
    if (parts.length > 2 || parts.some(n => !Number.isFinite(n)) || (end !== undefined && end <= start!)) return undefined;
    const rule = rules.find(r => r.matches(row.box, parts.length));
    if (!rule || item[1] !== rule.kind ||
        item[2] !== (start ?? null) || item[3] !== (end ?? null)) return undefined;
    result.push({ kind: rule.kind, index, ...(start === undefined ? {} : { start }), ...(end === undefined ? {} : { end }) });
  }
  return result;
}

/** Bounded repair. No transcript, raw OCR or previous model output enters either attempt. */
export async function planScreenshot(group: ScreenGroup, options: Pick<RoutedModelCallOptions,
  'routing' | 'consents' | 'deps' | 'invoke'>, isCurrent: () => boolean) {
  const model = createRoutedModelCall({
    routing: options.routing, consents: options.consents,
    ...(options.deps ? { deps: options.deps } : {}),
    ...(options.invoke ? { invoke: options.invoke } : {}),
  });
  const messages = screenshotMessages(group);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!isCurrent()) return undefined;
    const reply = await model({ messages, tools: [] });
    if (!isCurrent() || reply.toolCalls?.length) return undefined;
    const result = verifyScreenshotPlan(group, reply.text ?? '');
    if (result) return result;
    messages[0]!.content += '\n逐行修复：有任务框或无时间区间的只能是 task，event 两个分钟都不能为空；检查 12 小时制、行号、数量和 null 值。';
  }
  return undefined;
}

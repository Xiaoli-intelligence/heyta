import { describe, expect, it } from 'vitest';
import { ALL_TASKS_FILTER, INBOX_FILTER } from '@heyta/domain';
import { rowScheduleText, rowShowsProject, taskNotePreview } from '../src/task-row-context.js';

describe('任务行随所在范围调整信息', () => {
  const day = '2026-12-16';
  const now = new Date(2026, 11, 15, 12).getTime();
  const startDate = new Date(2026, 11, 16, 16, 30).getTime();

  it('只省略标题或列已经解释的归属', () => {
    const project = { kind: 'project', projectId: 'p' } as const;
    expect(rowShowsProject({ projectId: 'p' }, { filter: project })).toBe(false);
    expect(rowShowsProject({ projectId: 'child' }, { filter: project })).toBe(true);
    expect(rowShowsProject({}, { filter: INBOX_FILTER })).toBe(false);
    expect(rowShowsProject({ projectId: 'p' }, { filter: ALL_TASKS_FILTER })).toBe(true);
    expect(rowShowsProject({}, { column: 'project' })).toBe(false);
  });

  it('当天只显示时分，未排期和全天不凭空补时间', () => {
    expect(rowScheduleText({}, now)).toBeNull();
    expect(rowScheduleText({ dueDate: startDate }, now, day)).toBe('16:30');
    expect(rowScheduleText({ dueDate: startDate }, now)).toBe('12-16 16:30');
    expect(rowScheduleText({ dueDateLocal: day }, now, day)).toBeNull();
    expect(rowScheduleText({ startDateLocal: day, dueDateLocal: '2026-12-19' }, now)).toBe('12-16–12-19');
    expect(rowScheduleText({ startDateLocal: day, dueDate: startDate }, now, day)).toBe('16:30');
  });

  it('区分计划时长、午夜终点、跨年和独立截止', () => {
    expect(rowScheduleText({ startDate, durationMinutes: 60 }, now, day)).toBe('16:30–17:30');
    const late = new Date(2026, 11, 31, 23, 30).getTime();
    expect(rowScheduleText({ startDate: late, durationMinutes: 30 }, now)).toBe('12-31 23:30–2027-01-01 00:00');
    expect(rowScheduleText({ startDate: late, durationMinutes: 120 }, now)).toBe('12-31 23:30–2027-01-01 01:30');
    expect(rowScheduleText({ startDate, durationMinutes: 60, dueDateLocal: '2026-12-20' }, now)).toBe('12-20');
  });

  it('备注只显示首行正文，保留链接文字', () => {
    expect(taskNotePreview('\n ## **先看** [原型](https://example.org)\n另起一行')).toBe('先看 原型');
    expect(taskNotePreview('文'.repeat(100))).toBe('文'.repeat(80) + '…');
  });
});

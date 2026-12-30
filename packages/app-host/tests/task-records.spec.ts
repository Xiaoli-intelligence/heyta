import { describe, expect, it, vi } from 'vitest';
import { Priority } from '@heyta/domain';
import { prepareTaskRule, priorityRule, visibleTaskFields } from '../src/task-records.js';

describe('任务字段和优先级规则', () => {
  const rows = [{id:'a', title:'同名', updatedAt:1}, {id:'b', title:'同名', updatedAt:1, priority:Priority.Low}];
  it('只改符合条件的任务，保留必选标题，单批提交一次', async () => {
    expect(visibleTaskFields(['title','priority'])).toEqual(['title','projectId','dueDate']);
    const plan=prepareTaskRule(rows, priorityRule(Priority.High, Priority.None));
    const write=vi.fn(async()=>{});
    await plan.apply(rows,write);
    expect(write).toHaveBeenCalledWith([{id:'a',priority:Priority.High}]);
    await expect(plan.apply(rows,write)).rejects.toThrow(/STALE/);
    expect(write).toHaveBeenCalledTimes(1);
  });
  it('失效、越权、回放和同值不触发操作',async()=>{
    const rule=priorityRule(Priority.Low);
    const plan=prepareTaskRule(rows,rule);
    const write=vi.fn(async()=>{});
    await expect(plan.apply(rows.slice(1),write)).rejects.toThrow();
    await expect(plan.apply(rows.map(row=>({...row,updatedAt:2})),write)).rejects.toThrow();
    expect(()=>prepareTaskRule(rows.map(row=>({...row,deletedAt:1})),rule)).toThrow();
    expect(()=>prepareTaskRule(rows,{...rule,set:{priority:9}})).toThrow();
    expect(()=>prepareTaskRule(rows,{...rule,set:{title:'改名'}})).toThrow();
    expect(prepareTaskRule(rows.slice(1),rule).changes).toHaveLength(0);
    expect(write).not.toHaveBeenCalled();
  });
});

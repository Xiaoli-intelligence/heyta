import { it, expect } from 'vitest'
import { emptyState, applyOperation, type OpIntent, type MaterializedState } from '@heyta/op-log'
import { OpType, type Operation } from '@heyta/sync-core'
import { boardIntent, cellsIntent, taskBoard, taskBoardRow } from '../src/task-board.js'
import { mergeShareView } from '../src/share-view.js'
import { routeShareIdForIntent } from '../src/share-routing.js'
import type { Board } from '../src/product-kit/recordBoard.js'

const config: Board = {
  fields: ['a', 'b', 'c'].map((id) => ({ id: 'f_' + id, name: id, type: 'text' })),
  views: [{ id: 'v_1', name: '本周', layout: 'list', option: 'priority', hidden: ['dueDate'] }],
  rules: [
    {
      id: 'r_1',
      name: '跟进',
      field: 'f_a',
      equals: '新',
      steps: [
        { field: 'f_b', value: '确认' },
        { field: 'f_c', copy: 'f_b' },
      ],
    },
  ],
}
function device(id: string, shared: MaterializedState, shareId = 'team') {
  const local = emptyState()
  Object.assign(local.projects, { [id]: { id, name: '同名', shareId } })
  return mergeShareView(local, { stateFor: (s) => (s === 'team' ? shared : emptyState()) })
}
function replay(state: MaterializedState, intent: OpIntent, n: number) {
  return applyOperation(state, {
    ...intent,
    id: 'change-' + n,
    actionType: 'edit',
    timestamp: n,
    clientId: 'a',
    vectorClock: { a: n },
    schemaVersion: 1,
  } as Operation<string>)
}
it('两个设备的清单编号不同，按同一共享身份同步配置、跨步骤复制值和回放', () => {
  let shared = emptyState()
  const a = device('local-a', shared)
  const before = taskBoard(a, 'local-a')
  const add = boardIntent(a, before, config, '配置')
  expect(routeShareIdForIntent(a, add)).toEqual({ shareId: 'team' })
  shared = replay(shared, add, 1)
  shared = replay(
    shared,
    {
      entityType: 'TASK',
      entityId: 't',
      opType: OpType.Create,
      payload: { title: '任务', projectId: 'local-a' },
    } as OpIntent,
    2,
  )
  const b = device('local-b', shared)
  const board = taskBoard(b, 'local-b')
  expect(board.config).toEqual(config)
  expect(taskBoard(device('other', shared, 'team2'), 'other').config.fields).toEqual([])
  const row = taskBoardRow(b.tasks['t']!)
  const update = cellsIntent(b, board, row, { f_a: '新' })
  expect(routeShareIdForIntent(b, update)).toEqual({ shareId: 'team' })
  shared = replay(shared, update, 3)
  const again = device('local-a', shared)
  expect(taskBoardRow(again.tasks['t']!).cells).toEqual({ f_a: '新', f_b: '确认', f_c: '确认' })
  expect(() => boardIntent(again, before, config, '配置')).toThrow(/STALE/)
  expect(() => cellsIntent(device('local-b', shared), board, row, { f_b: '改写' })).toThrow(/STALE/)
  expect(() => cellsIntent(device('local-b', shared, 'team2'), board, row, { f_a: '新' })).toThrow(/STALE/)
})
it('收集箱看不到项目任务，拒绝未知的排序载荷', () => {
  const state = emptyState()
  Object.assign(state.tasks, { t: { id: 't', title: '任务', projectId: 'other' } })
  const board = taskBoard(state)
  expect(() => cellsIntent(state, board, taskBoardRow(state.tasks['t']!), {})).toThrow(/STALE/)
  expect(() =>
    boardIntent(state, board, { ...config, views: [{ ...config.views[0]!, option: 'unknown' }] }, '配置'),
  ).toThrow()
})

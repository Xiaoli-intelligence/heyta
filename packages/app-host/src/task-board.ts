import type { MaterializedState, OpIntent } from '@heyta/op-log'
import type { EntityType } from '@heyta/shared-schema'
import { OpType } from '@heyta/sync-core'
import { TASK_SORT_KEYS, type Task, type TaskSortKey } from '@heyta/domain'
import { checkBoard, editCells, emptyBoard, type Board, type Cells } from './product-kit/recordBoard.js'
import { taskFields } from './task-records.js'

function stale(): never {
  throw Error('STALE_BOARD')
}
function parseConfig(value: unknown, before: Board) {
  const config = checkBoard(value, before)
  const keys = new Set<string>([...taskFields, ...config.fields.map((f) => f.id)])
  if (
    config.views.some(
      (v) =>
        v.layout !== 'list' ||
        !TASK_SORT_KEYS.includes(v.option as TaskSortKey) ||
        v.hidden.some((k) => !keys.has(k)),
    )
  )
    throw Error('INVALID_BOARD')
  return config
}

// 清单行只属于本机。可见的配置便签和任务一起经 NOTE/TASK 路由、发布和回放。
export function taskBoard(state: MaterializedState, projectId?: string) {
  const project = projectId ? state.projects[projectId] : undefined
  if (projectId && (!project || project.deletedAt !== undefined)) stale()
  const scope = project?.shareId ? 'share-' + project.shareId : projectId ? 'project-' + projectId : 'inbox'
  const matches = Object.values(state.notes).filter(
    (note) => note.projectId === projectId && note.deletedAt === undefined && 'recordBoard' in note,
  )
  if (matches.length > 1) stale()
  const note = matches[0]
  const config = note
    ? parseConfig((note as unknown as { recordBoard: unknown }).recordBoard, emptyBoard())
    : emptyBoard()
  const id = note?.id ?? 'note-record-board-' + scope
  const revision = JSON.stringify([scope, id, note?.updatedAt, config])
  return { config, revision, id, projectId, shared: !!project?.shareId }
}
type Snapshot = ReturnType<typeof taskBoard>
export function taskBoardRow(task: Task) {
  const cells = (task as Task & { recordCells?: Cells }).recordCells ?? {}
  return { id: task.id, title: task.title, cells, version: JSON.stringify([task.updatedAt, cells]) }
}
export function boardIntent(
  state: MaterializedState,
  expected: Snapshot,
  next: Board,
  heading: string,
): OpIntent {
  const current = taskBoard(state, expected.projectId)
  if (current.revision !== expected.revision) stale()
  const old = state.notes[current.id]
  if (
    old &&
    (old.deletedAt !== undefined || old.projectId !== current.projectId || !('recordBoard' in old))
  )
    stale()
  const recordBoard = parseConfig(next, current.config)
  const summary = [
    heading,
    ...recordBoard.fields.map((f) => f.name),
    ...recordBoard.views.map((v) => v.name),
    ...recordBoard.rules.map((r) => r.name),
  ].join(' · ')
  return {
    entityType: 'NOTE' as EntityType,
    entityId: current.id,
    opType: old ? OpType.Update : OpType.Create,
    payload: {
      recordBoard,
      content: summary,
      ...(old ? {} : { projectId: current.projectId ?? null, isPinnedToToday: false }),
    },
  }
}
export function cellsIntent(
  state: MaterializedState,
  expected: Snapshot,
  row: { id: string; version: string },
  changes: Cells,
): OpIntent {
  const current = taskBoard(state, expected.projectId)
  const task = state.tasks[row.id]
  if (
    current.revision !== expected.revision ||
    !task ||
    task.deletedAt !== undefined ||
    task.projectId !== expected.projectId
  )
    stale()
  const fresh = taskBoardRow(task)
  if (fresh.version !== row.version) stale()
  return {
    entityType: 'TASK' as EntityType,
    entityId: row.id,
    opType: OpType.Update,
    payload: { recordCells: editCells(current.config, fresh.cells, changes) },
  }
}

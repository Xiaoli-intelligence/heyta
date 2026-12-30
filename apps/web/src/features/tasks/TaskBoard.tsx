import React from 'react'
import { type Task, type TaskSortKey } from '@heyta/domain'
import { boardIntent, cellsIntent, taskBoard, taskBoardRow, taskFields, boardValue } from '@heyta/app-host'
import { useI18n } from '@heyta/i18n'
import { dispatchChecked } from '../../lib/oplog.js'
import { RecordBoardPanel } from './RecordBoardPanel.js'
import { RecordTable } from './RecordSurface.js'
import { useTaskStore } from './store.js'

export function TaskBoard({
  projectId,
  tasks,
  sort,
  hidden,
  apply,
}: {
  projectId: string | undefined
  tasks: readonly Task[]
  sort: TaskSortKey
  hidden: string[]
  apply: (hidden: string[], sort: TaskSortKey) => void
}) {
  const { t, locale } = useI18n()
  const state = useTaskStore((s) => s.entities)
  let snapshot: ReturnType<typeof taskBoard>
  try {
    snapshot = taskBoard(state, projectId)
  } catch {
    return <p role="alert">{t('web.records.invalid')}</p>
  }
  const rows = tasks
    .filter((task) => task.projectId === projectId && task.deletedAt === undefined)
    .map(taskBoardRow)
  const { config, shared } = snapshot
  const keys = new Set<string>([...taskFields, ...config.fields.map((f) => f.id)])
  const columns = config.fields.filter((f) => !hidden.includes(f.id))
  return (
    <>
      <p className="ht-type-caption">{t(shared ? 'web.records.teamHint' : 'web.records.personalHint')}</p>
      <RecordBoardPanel
        key={snapshot.revision}
        en={locale === 'en'}
        shared={shared}
        board={config}
        rows={rows}
        current={{ layout: 'list', hidden: hidden.filter((key) => keys.has(key)), option: sort }}
        apply={(view) => apply(view.hidden, view.option as TaskSortKey)}
        save={(next) =>
          dispatchChecked((state) => ({
            intent: boardIntent(state, snapshot, next, t('web.records.workspace')),
            value: undefined,
          }))
        }
        edit={(row, changes) =>
          dispatchChecked((state) => ({
            intent: cellsIntent(state, snapshot, row, changes),
            value: undefined,
          }))
        }
      />
      {!!config.fields.length && (
        <>
          <div className="pk-record-actions">
            {config.fields.map((f) => (
              <label key={f.id}>
                <input
                  type="checkbox"
                  aria-label={(locale === 'en' ? 'Show ' : '显示 ') + f.name}
                  checked={!hidden.includes(f.id)}
                  onChange={(e) =>
                    apply(e.target.checked ? hidden.filter((key) => key !== f.id) : [...hidden, f.id], sort)
                  }
                />{' '}
                {f.name}
              </label>
            ))}
          </div>
          <RecordTable
            label={t('web.records.workspace')}
            rows={rows}
            columns={[
              { key: 'title', label: t('web.records.task'), cell: (r) => r.title },
              ...columns.map((f) => ({
                key: f.id,
                label: f.name,
                cell: (r: (typeof rows)[number]) => {
                  const v = r.cells[f.id] ?? ''
                  return boardValue(f.type, v) ? v || '—' : v + ' ' + t('web.records.legacy')
                },
              })),
            ]}
          />
        </>
      )}
    </>
  )
}

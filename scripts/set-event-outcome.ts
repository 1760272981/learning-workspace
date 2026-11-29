import { normalizeProjectUpdate, type ProjectEvent, type ProjectUpdateInput } from '../shared/model.ts'
import { projectUpdateHash } from '../functions/core.ts'
import { createFileDb } from './file-db.mjs'

const [eventId, outcome, localDataFile] = process.argv.slice(2)
if (!eventId || !outcome?.trim()) {
  console.error('用法：node scripts/set-event-outcome.ts <eventId> <outcome文本> [localDataFile]')
  process.exit(1)
}

try {
  const db = createFileDb(localDataFile)
  const rows = await db.dump('lw_events')
  const row = rows.find((item) => item.id === eventId) as {
    id: string
    content_hash: string
    payload: Omit<ProjectEvent, 'acceptance'>
  } | undefined
  if (!row) throw new Error(`未找到事件：${eventId}`)

  const payload = { ...row.payload, outcome: outcome.trim() }
  const input: ProjectUpdateInput = {
    project: payload.project_id,
    task_id: payload.task_id,
    run_id: payload.run_id,
    task_title: payload.task_title,
    source_revision: payload.source_revision,
    agent_report: payload.agent_report,
    changes: payload.changes,
    decisions: payload.decisions,
    verifications: payload.verifications,
    risks: payload.risks,
    learning_candidates: payload.learning_candidates,
    outcome: payload.outcome,
  }
  const contentHash = await projectUpdateHash(input)
  const nextPayload = { ...payload, ...normalizeProjectUpdate(input), content_hash: contentHash }
  const { data, error } = await db.from('lw_events')
    .update({ payload: nextPayload, content_hash: contentHash })
    .eq('id', eventId)
    .select('id')
  if (error || !data || data.length !== 1) throw new Error(error ? '事件更新失败' : `未找到事件：${eventId}`)

  console.log(`事件 ID：${eventId}`)
  console.log(`旧 hash：${row.content_hash}`)
  console.log(`新 hash：${contentHash}`)
  console.log(`outcome：${payload.outcome}`)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

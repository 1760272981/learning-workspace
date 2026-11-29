import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createFileDb, DEFAULT_LOCAL_DATA_FILE } from './file-db.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const input = process.argv[2]?.trim()
if (!input) {
  console.error('用法：npm run demo:b1 -- <非默认数据文件路径>')
  process.exit(2)
}
const dataFile = path.resolve(input)
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
if (samePath(dataFile, DEFAULT_LOCAL_DATA_FILE)) {
  console.error('拒绝写入默认演示/用户数据文件 local-data/lw-local-db.json；请显式提供一个独立路径。')
  process.exit(2)
}
const client = new Client({ name: 'lw-b1-demo-import', version: '0.1.0' })
const call = async (name: string, args: Record<string, unknown>) => {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { type: string; text: string }[])[0]?.text
  if (result.isError) throw new Error(text || `${name} failed`)
  return JSON.parse(text)
}
try {
  const update = JSON.parse(fs.readFileSync(path.join(root, 'evidence/project-update-b1-fix.json'), 'utf8'))
  const learning = JSON.parse(fs.readFileSync(path.join(root, 'evidence/learning-evidence-path.json'), 'utf8'))
  const env = { ...process.env, LW_LOCAL_DATA_FILE: dataFile, LW_API_BASE: '', LW_USER_TOKEN: '', LW_WRITE_KEY: '' }
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'mcp/server.ts')], env }))
  const eventReceipt = await call('submit_project_update', update)
  if (!['accepted', 'duplicate'].includes(eventReceipt.status)) throw new Error(`项目事件未确认：${JSON.stringify(eventReceipt)}`)
  const learningReceipt = await call('submit_learning_block', learning)
  if (!['accepted', 'linked'].includes(learningReceipt.status)) throw new Error(`学习点未确认：${JSON.stringify(learningReceipt)}`)
  const readback = await call('read_project_updates', { project: update.project, task_id: update.task_id, run_id: update.run_id })
  const events = readback.events ?? []
  const expectedEventId = eventReceipt.event_id || events[0]?.id
  const event = events.find((item: { id?: string }) => item.id === expectedEventId)
    ?? events.find((item: { task_id?: string, run_id?: string }) => item.task_id === update.task_id && item.run_id === update.run_id)
  if (!event || event.id !== 'c71fc2a8-70bb-8a74-b447-7d4429121f72'
    || event.project_id !== update.project || event.task_id !== update.task_id || event.run_id !== update.run_id) {
    throw new Error('按 B1 事件 ID、任务和轮次读回核验失败')
  }
  const db = createFileDb(dataFile)
  const concepts = await db.from('lw_concepts').select('*').eq('owner_id', '00000000-0000-4000-8000-000000000001')
    .eq('project_id', update.project).eq('title', learning.title)
  const conceptId = concepts.data?.[0]?.id
  if (typeof conceptId !== 'string') throw new Error('没有找到核验所需的果子')
  const applications = await db.from('lw_applications').select('*').eq('concept_id', conceptId)
    .eq('output_ref', `event:${event.id}`)
  if (concepts.error || applications.error || concepts.data?.length !== 1 || applications.data?.length !== 1) {
    throw new Error('按果子标题和 application.output_ref 读回核验失败')
  }
  console.log(JSON.stringify({
    ok: true, data_file: dataFile,
    event: { id: event.id, task_id: event.task_id, run_id: event.run_id, receipt: eventReceipt.status },
    fruit: { id: concepts.data[0].id, title: concepts.data[0].title, application_id: applications.data[0].id,
      output_ref: applications.data[0].output_ref, receipt: learningReceipt.status },
    note: '仅导入独立演示库；普通安装和默认 local-data 库未被改写。',
  }, null, 2))
} catch (error) {
  console.error(`B1 演示导入失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  await client.close().catch(() => {})
}

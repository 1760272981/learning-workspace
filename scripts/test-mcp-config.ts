// 两种云配置半成品都必须明确失败，绝不静默回落本地写文件。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-config-test-'))
let failed = 0
function check(ok: boolean, label: string, detail?: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failed++
}
async function withClient(name: string, env: Record<string, string>, run: (client: Client, call: (name: string, args?: Record<string, unknown>) => Promise<any>) => Promise<void>) {
  const client = new Client({ name, version: '0.1.0' })
  const inherited = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'mcp', 'server.ts')], env: { ...inherited, ...env } }))
  const call = async (tool: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name: tool, arguments: args })
    return JSON.parse((result.content as { text: string }[])[0]?.text ?? '{}')
  }
  try { await run(client, call) } finally { await client.close() }
}
const scenarios = [
  { name: 'address-only', apiBase: 'https://example.invalid/functions/v1/app', userToken: '', writeKey: '', error: 'cloud_credentials_missing' },
  { name: 'credentials-only', apiBase: '', userToken: 'test-token', writeKey: '', error: 'cloud_api_base_missing' },
]
try {
  for (const scenario of scenarios) {
    const dataPath = path.join(tmp, `${scenario.name}.json`)
    await withClient(`lw-config-${scenario.name}`, { LW_LOCAL_DATA_FILE: dataPath, LW_API_BASE: scenario.apiBase, LW_USER_TOKEN: scenario.userToken, LW_WRITE_KEY: scenario.writeKey }, async (_client, call) => {
      const learning = await call('submit_learning_block', { project: 'p', output_ref: 'v1', title: 't', kind: 'concept', judging: 'j', evidence: 'e', consequence: 'c', verify_action: 'v', sources: [{ title: 's', url: 'https://example.com' }] })
      check(learning.status === 'failed' && learning.error === scenario.error, `${scenario.name} 学习点明确失败`, learning.error)
      const update = await call('submit_project_update', { project: 'p', task_id: 't', run_id: 'r', task_title: 'x', source_revision: { type: 'git-commit', ref: 'abc' }, agent_report: 'a', changes: [{ target: 'f', summary: 's' }], verifications: [{ item: 'i', status: 'unverified' }] })
      check(update.status === 'failed' && update.error === scenario.error, `${scenario.name} 项目更新明确失败`, update.error)
      const read = await call('read_project_updates', {})
      check(read.status === 'failed' && read.error === scenario.error, `${scenario.name} 读取明确失败`, read.error)
      const questions = await call('read_learning_questions', {})
      check(questions.status === 'failed' && questions.error === scenario.error, `${scenario.name} 问答读取不静默本地`, questions.error)
      const runtime = await call('get_local_runtime')
      check(runtime.status === 'failed' && runtime.error === scenario.error, `${scenario.name} 运行状态明确失败`, runtime.error)
      check(!fs.existsSync(dataPath), `${scenario.name} 未创建本地数据文件`)
    })
  }
  await withClient('lw-config-cloud-runtime', { LW_LOCAL_DATA_FILE: path.join(tmp, 'cloud-runtime.json'), LW_API_BASE: 'https://example.invalid/functions/v1/app', LW_USER_TOKEN: 'private-token', LW_WRITE_KEY: '' }, async (_client, call) => {
    const runtime = await call('get_local_runtime')
    check(runtime.mode === 'cloud' && runtime.api_base === 'https://example.invalid/functions/v1/app', '云模式只返回 mode/api_base')
    check(!JSON.stringify(runtime).includes('private-token') && !('data_file' in runtime), '云运行状态不泄露凭证或本地路径')
  })
  const localPath = path.join(tmp, 'local-runtime.json')
  await withClient('lw-config-local', { LW_LOCAL_DATA_FILE: localPath, LW_API_BASE: '', LW_USER_TOKEN: '', LW_WRITE_KEY: '' }, async (_client, call) => {
    const runtime = await call('get_local_runtime')
    check(runtime.mode === 'local' && runtime.data_file === path.resolve(localPath), '本地运行状态返回归一化绝对路径')
    check(!fs.existsSync(localPath), '只读运行状态不创建空数据库')
  })
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log(failed === 0 ? '\nMCP CONFIG GUARD ALL PASS' : `\n${failed} FAIL`)
process.exit(failed === 0 ? 0 : 1)

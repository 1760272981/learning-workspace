import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const webOrigin = process.env.LW_WORKSPACE_WEB_ORIGIN || `http://127.0.0.1:${process.env.LOCAL_PORT || 8787}`
const probePort = process.env.WORKSPACE_PROBE_PORT || 8791
const probeOrigin = `http://127.0.0.1:${probePort}`
for (const origin of [webOrigin, probeOrigin]) {
  let parsed
  try { parsed = new URL(origin) } catch {
    console.error(`FAIL 无效的本地来源 — ${origin}`)
    process.exit(1)
  }
  if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)
    || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    console.error(`FAIL 仅允许回环 HTTP 来源 — ${origin}`)
    process.exit(1)
  }
}
let client
let failed = false
const report = (ok, label, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failed = true
}
async function getJson(origin, route) {
  const response = await fetch(`${origin}${route}`, { signal: AbortSignal.timeout(5000), redirect: 'error' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}
try {
  const [web, probe] = await Promise.all([getJson(webOrigin, '/api/health'), getJson(probeOrigin, '/health')])
  report(web.ok === true && web.mode === 'local', '网页本地健康检查', webOrigin)
  report(probe.ok === true && probe.mode === 'probe', '探针回环健康检查', probeOrigin)
  report(typeof web.data_file === 'string' && path.isAbsolute(web.data_file) && /^[a-f0-9]{12}$/.test(web.data_id || ''),
    '网页返回绝对数据文件与 data_id', web.data_id)
  client = new Client({ name: 'lw-local-setup-check', version: '0.1.0' })
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [path.join(root, 'mcp', 'server.ts')],
    env: { ...process.env, ...(process.env.LW_LOCAL_DATA_FILE ? { LW_LOCAL_DATA_FILE: process.env.LW_LOCAL_DATA_FILE } : {}) },
  }))
  const result = await client.callTool({ name: 'get_local_runtime', arguments: {} })
  const runtime = JSON.parse(result.content[0].text)
  report(runtime.mode === 'local' && typeof runtime.data_file === 'string' && path.isAbsolute(runtime.data_file),
    'MCP stdio 本地运行状态', runtime.error || runtime.mode)
  if (runtime.mode === 'local') {
    report(runtime.data_file === web.data_file && runtime.data_file === probe.data_file,
      '三者 data_file 完全一致', `${web.data_file} | ${probe.data_file} | ${runtime.data_file}`)
  } else {
    report(false, '三者 mode/data_file 一致', 'MCP 未处于本地模式，不能与两个本地进程对账')
  }
} catch (error) {
  report(false, '本地启动一致性检查', error instanceof Error ? error.message : String(error))
} finally {
  await client?.close().catch(() => {})
}
console.log(failed ? 'LOCAL SETUP CHECK FAIL' : 'LOCAL SETUP CHECK PASS')
process.exitCode = failed ? 1 : 0

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { insertEvent } from '../../functions/database.ts'
import { createFileDb, LOCAL_OWNER } from '../../scripts/file-db.mjs'
import { insertAnswer, insertQuestion, listChat } from '../../scripts/chat-store.mjs'
import { createLocalServer } from '../../scripts/local-server.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const serverPath = fileURLToPath(new URL('./server.mjs', import.meta.url))
const appScript = await readFile(new URL('./app.js', import.meta.url), 'utf8')
const b1 = 'c71fc2a8-70bb-8a74-b447-7d4429121f72'
const connectorId = '0b598bd4-d672-89e2-b69d-766d34d78c41'
const otherEventId = '11111111-1111-4111-8111-111111111111'
const fruitId = '388d45aa-f469-8748-aa82-7d57af3b41c1'
const alternateFruitId = '33333333-3333-4333-8333-333333333333'
const scoped = { eventId: b1, conceptId: fruitId }
const title = '一条成功回执，只证明它实际走过的那条路'
const runtimeSession = 'observed-qoder-session'
const configuredSession = 'configured-qoder-session'
const provider = 'qoder-desktop'
const hash = (value) => createHash('sha256').update(value).digest('hex')
const frameNonce = 'a'.repeat(48)
const framePath = `/desktop/${frameNonce}/`
const now = '2026-11-28T10:40:44.263Z'
const fixture = JSON.parse(await readFile(join(root, 'evidence/project-update-b1-fix.json'), 'utf8'))
const b1Event = {
  id: b1, owner_id: LOCAL_OWNER, project_id: fixture.project, task_id: fixture.task_id, run_id: fixture.run_id,
  task_title: fixture.task_title, source_revision: fixture.source_revision, agent_report: fixture.agent_report,
  outcome: fixture.outcome, changes: fixture.changes, decisions: fixture.decisions, verifications: fixture.verifications,
  risks: fixture.risks, learning_candidates: fixture.learning_candidates, content_hash: 'test-b1-hash',
  created_at: now, received_at: now, acceptance: null,
}
const connectorEvent = {
  ...b1Event, id: connectorId, task_id: 'qoder-connector-acceptance', run_id: 'run-2026-11-28-local-qoder-01',
  content_hash: 'test-connector-hash', agent_report: 'UNAPPROVED-CONNECTOR-PAYLOAD',
  verifications: [{ item: '本次新记录提交回执与页面读回', status: 'unverified' }],
}
const chats = { ownerId: LOCAL_OWNER, eventId: b1 }
let temp, db, nativeBridge, workspaceOrigin, probe
let bridgeResponse = { path: framePath }
const bridgeRequests = []
const processes = []

async function startProbe(file, sessionId = '', clockFile = '', readGate = null, webOrigin = workspaceOrigin) {
  let output = ''
  const clockBootstrap = `import fs from 'node:fs'; const realNow = Date.now.bind(Date); Date.now = () => realNow() + Number(fs.readFileSync(process.env.LW_TEST_CLOCK_FILE, 'utf8') || 0);`
  const gateBootstrap = `import fs from 'node:fs'; const realRead = fs.readFileSync; const realRmdir = fs.rmdirSync; let dbReads = 0; let armed = false; fs.readFileSync = function(file, ...args) { if (String(file) === process.env.LW_LOCAL_DATA_FILE && ++dbReads === Number(process.env.LW_B1_TEST_GATE_READ)) armed = true; return realRead.call(this, file, ...args); }; fs.rmdirSync = function(file, ...args) { const result = realRmdir.call(this, file, ...args); if (armed && String(file) === process.env.LW_LOCAL_DATA_FILE + '.lock') { armed = false; fs.writeFileSync(process.env.LW_B1_TEST_GATE_READY, 'ready'); const wait = new Int32Array(new SharedArrayBuffer(4)); while (!fs.existsSync(process.env.LW_B1_TEST_GATE_RELEASE)) Atomics.wait(wait, 0, 0, 10); } return result; };`
  const bootstrap = readGate ? gateBootstrap : clockFile ? clockBootstrap : ''
  const args = bootstrap ? ['--import', `data:text/javascript,${encodeURIComponent(bootstrap)}`, serverPath] : [serverPath]
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: { ...process.env, WORKSPACE_PROBE_PORT: '0', LW_LOCAL_DATA_FILE: file,
      LW_B1_TEACHING_SESSION_ID: sessionId,
      ...(webOrigin === null ? {} : { LW_WORKSPACE_WEB_ORIGIN: webOrigin }),
      ...(clockFile ? { LW_TEST_CLOCK_FILE: clockFile } : {}),
      ...(readGate ? {
        LW_B1_TEST_GATE_READ: String(readGate.read), LW_B1_TEST_GATE_READY: readGate.ready,
        LW_B1_TEST_GATE_RELEASE: readGate.release,
      } : {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const processInfo = { child, get output() { return output } }
  processes.push(processInfo)
  child.stderr.on('data', (chunk) => { output += chunk.toString() })
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`test probe did not start\n${output}`)), 10000)
    child.once('error', (error) => { clearTimeout(timer); reject(error) })
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`test probe exited: ${code}\n${output}`)) })
    child.stdout.on('data', (chunk) => {
      output += chunk.toString()
      const match = output.match(/127\.0\.0\.1:(\d+)/)
      if (match) { clearTimeout(timer); resolve(Number(match[1])) }
    })
  })
  const client = new Client({ name: 'b1-plugin-test', version: '0.1.0' })
  processInfo.client = client
  const url = new URL(`http://127.0.0.1:${port}/mcp`)
  await client.connect(new StreamableHTTPClientTransport(url))
  const invoke = (name, args = {}, sessionId) => client.callTool({
    name, arguments: name === 'prepare_b1_fruit_turn' && !args.requestId ? { ...args, requestId: crypto.randomUUID() } : args,
    ...(sessionId === undefined ? {} : { _meta: { 'com.qoder/turnContext': { sessionId } } }),
  })
  return Object.assign(processInfo, {
    url,
    raw(name, args = {}, sessionId) { return invoke(name, args, sessionId) },
    async call(name, args = {}, sessionId) {
      const result = await invoke(name, args, sessionId)
      assert.notEqual(result.isError, true, result.content?.[0]?.text)
      return result.structuredContent
    },
    async reject(name, args, sessionId) {
      const result = await invoke(name, args, sessionId)
      assert.equal(result.isError, true)
      return result.content?.[0]?.text
    },
  })
}
async function stopProbe(info) {
  await info.client?.close().catch(() => {})
  if (info.child.pid && info.child.exitCode === null && info.child.signalCode === null) {
    const exited = once(info.child, 'exit')
    info.child.kill()
    await exited
  }
}
async function waitForFile(file, timeout = 10000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try { await access(file); return } catch { await new Promise((resolve) => setTimeout(resolve, 10)) }
  }
  throw new Error(`test gate was not reached: ${file}`)
}
async function seedFruit(fileDb, id, { owner = LOCAL_OWNER, project = fixture.project, fruitTitle = title, ref = `event:${b1}` } = {}) {
  const concept = await fileDb.from('lw_concepts').insertIfAbsent({ id, owner_id: owner, project_id: project, title: fruitTitle }, { onConflict: 'id' }).select('id')
  assert.equal(concept.data.length, 1)
  const application = await fileDb.from('lw_applications').insertIfAbsent({
    id: crypto.randomUUID(), concept_id: id, output_ref: ref, judging: 'APP-JUDGING', evidence: 'APP-EVIDENCE',
    consequence: 'APP-CONSEQUENCE', verify_action: 'APP-VERIFY', sources: ['UNAPPROVED-APP-SOURCES'],
  }, { onConflict: 'id' }).select('id')
  assert.equal(application.data.length, 1)
}
async function seedOldThread(conceptId, oldProvider) {
  const saved = await insertQuestion(db, { ...chats, projectId: fixture.project, conceptId, text: 'OLD-QUESTION-SENTINEL', provider: oldProvider })
  await insertAnswer(db, { ownerId: LOCAL_OWNER, questionId: saved.id, text: 'OLD-ANSWER-SENTINEL',
    source: oldProvider === provider ? 'Qoder 桌面教学会话' : 'OLD-SDK', runtime: { provider: oldProvider } })
}
function unpack(prepared) {
  const match = prepared.prompt.match(/资料 JSON：\n(.*)\n本轮写入参数：id=([a-f0-9-]+)，write_key=([a-f0-9]{48})$/)
  assert.ok(match)
  assert.equal(prepared.id, match[2])
  return { context: JSON.parse(match[1]), args: { id: prepared.id, write_key: match[3] } }
}

before(async () => {
  temp = await mkdtemp(join(tmpdir(), 'lw-b1-plugin-test-'))
  const file = join(temp, 'test.json')
  db = createFileDb(file)
  await insertEvent(db, b1Event)
  await insertEvent(db, connectorEvent)
  await insertEvent(db, { ...b1Event, id: otherEventId, task_id: 'unrelated', task_title: 'UNRELATED-SECRET-MARKER' })
  await seedFruit(db, fruitId)
  await seedFruit(db, alternateFruitId)
  await seedOldThread(undefined, 'codex')
  await seedOldThread(fruitId, provider)
  nativeBridge = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    bridgeRequests.push({ method: req.method, url: req.url, headers: req.headers, body: JSON.parse(body) })
    if (bridgeResponse === 'redirect') return res.writeHead(302, { location: `${workspaceOrigin}/not-the-bridge` }).end()
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(bridgeResponse))
  })
  nativeBridge.listen(0, '127.0.0.1')
  await once(nativeBridge, 'listening')
  workspaceOrigin = `http://127.0.0.1:${nativeBridge.address().port}`
  probe = await startProbe(file, runtimeSession)
})
after(async () => {
  for (const { client, child } of processes) {
    await client?.close().catch(() => {})
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
  }
  if (nativeBridge) { nativeBridge.closeAllConnections(); await new Promise((resolve) => nativeBridge.close(resolve)) }
  if (temp) await rm(temp, { recursive: true, force: true })
})

test('thread entry returns workspace mode and resource declares the exact frame origin', async () => {
  const { tools } = await probe.client.listTools()
  const lookup = (name) => tools.find((tool) => tool.name === name)
  const entry = lookup('open_b1_teaching')
  assert.deepEqual(entry._meta['qoder/ui'].entrypoints, [{ type: 'thread' }])
  assert.deepEqual(entry._meta.ui.visibility, ['app'])
  assert.deepEqual(lookup('open_workspace_probe')._meta['qoder/ui'].entrypoints, [{ type: 'global' }])
  const openFrame = lookup('open_workspace_frame')
  assert.deepEqual(openFrame._meta.ui.visibility, ['app'])
  assert.deepEqual(openFrame.inputSchema.properties, {})
  assert.equal(openFrame.inputSchema.additionalProperties, false)
  assert.deepEqual(lookup('prepare_b1_fruit_turn')._meta.ui.visibility, ['app'])
  assert.deepEqual(lookup('return_b1_turn')._meta.ui.visibility, ['model'])
  assert.equal(lookup('prepare_b1_turn'), undefined)
  const resource = (await probe.client.readResource({ uri: 'ui://workspace-host-probe/index.html' })).contents[0]
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app')
  assert.match(resource.text, /<iframe[^>]+id="workspace-frame"[^>]+referrerpolicy="no-referrer"/)
  assert.doesNotMatch(resource.text, /id="b1"|b1-ask|innerHTML|dangerouslySetInnerHTML/)
  assert.deepEqual(resource._meta.ui.csp.frameDomains, [workspaceOrigin])
  assert.equal(resource._meta['qoder/ui'].preferredDisplayMode, 'fullscreen')
  const readOnly = await probe.call('open_b1_teaching', {})
  assert.equal(readOnly.mode, 'workspace')
  assert.equal(readOnly.canAsk, false)
  assert.match(readOnly.readOnlyReason, /历史仅可阅读/)
  assert.equal(readOnly.conversation, undefined)
  assert.deepEqual(await probe.call('open_b1_teaching', {}, runtimeSession), {
    mode: 'workspace', workspaceOrigin, canAsk: true,
    capability: 'send', reason: '当前已配置专用会话，可以发送新问题或追问。',
  })
  assert.match(probe.output, /B1 thread open: trusted_session=no/)
  assert.match(probe.output, /B1 thread open: trusted_session=yes/)
  await probe.reject('prepare_b1_fruit_turn', { ...scoped, question: '没有可信身份不能创建首问。' })
  assert.equal((await db.from('lw_chat').select('id')).data.length, 4)
})

test('frame tool uses a native POST and accepts only a minted same-origin path', async () => {
  assert.deepEqual(await probe.call('open_workspace_frame'), { path: framePath })
  const [request] = bridgeRequests
  assert.deepEqual(request.body, {})
  assert.equal(request.method, 'POST')
  assert.equal(request.url, '/api/desktop/bridge')
  assert.equal(request.headers['content-type'], 'application/json')
  assert.equal(request.headers['x-lw-desktop-bridge'], '1')
  assert.equal(request.headers.origin, undefined)
  assert.equal(request.headers['sec-fetch-site'], undefined)
  assert.match(probe.output, /B1 app frame call: trusted_session=no/)
  await probe.reject('open_workspace_frame', { parentOrigin: 'https://qoder-app.example:1812' })
  assert.equal(bridgeRequests.length, 1)
  try {
    for (const malformed of [`//127.0.0.1${framePath}`, `${workspaceOrigin}${framePath}`, `${framePath}?fake=1`, '/desktop/abc/', null]) {
      bridgeResponse = { path: malformed }
      const error = await probe.reject('open_workspace_frame', {})
      assert.equal(error, '本机 Workspace 返回了无效的桌面路径。')
    }
    bridgeResponse = 'redirect'
    await probe.reject('open_workspace_frame', {})
    assert.ok(bridgeRequests.every(({ url }) => url === '/api/desktop/bridge'))
  } finally { bridgeResponse = { path: framePath } }
})

test('HTTP transport does not admit browser-origin calls', async () => {
  const response = await fetch(probe.url, { method: 'POST', headers: { origin: workspaceOrigin } })
  assert.equal(response.status, 403)
  await response.body.cancel()
})

test('prepare rejects invalid input, other fruit IDs and a canonical fruit with the wrong owner, project or application', async () => {
  const args = { ...scoped, question: '果子的问题' }
  const reject = (params) => probe.reject('prepare_b1_fruit_turn', params, runtimeSession)
  const otherFruit = '44444444-4444-4444-8444-444444444444'
  await seedFruit(db, otherFruit, { ref: `event:${otherEventId}` })
  await reject({ ...args, conceptId: otherFruit })
  await reject({ ...args, conceptId: alternateFruitId })
  for (const [table, where, column, wrong, original] of [
    ['lw_concepts', 'id', 'owner_id', 'other-owner', LOCAL_OWNER],
    ['lw_concepts', 'id', 'project_id', 'other-project', b1Event.project_id],
    ['lw_applications', 'concept_id', 'output_ref', `event:${otherEventId}`, `event:${b1}`],
  ]) {
    assert.equal((await db.from(table).update({ [column]: wrong }).eq(where, fruitId)).error, null)
    try { await reject(args) } finally {
      assert.equal((await db.from(table).update({ [column]: original }).eq(where, fruitId)).error, null)
    }
  }
  await probe.reject('prepare_b1_fruit_turn', { ...scoped, eventId: otherEventId, question: '不是 B1' }, runtimeSession)
  await probe.reject('prepare_b1_fruit_turn', { ...scoped, question: '   ' }, runtimeSession)
  await probe.reject('prepare_b1_fruit_turn', { ...scoped, question: '长'.repeat(2001) }, runtimeSession)
  assert.equal((await db.from('lw_chat').select('id')).data.length, 4)
})

test('renamed canonical fruit binds to the first valid runtime session and follow-up includes matching Q&A only', async () => {
  const renamedTitle = '保存后为什么队友读不到这条记录？'
  assert.equal((await db.from('lw_concepts').update({ title: renamedTitle }).eq('id', fruitId)).error, null)
  const firstQuestion = '  这颗果子的哪条证据是当时的，哪条是后来的？  '
  const first = await probe.call('prepare_b1_fruit_turn', { ...scoped, question: firstQuestion }, runtimeSession)
  const { context, args } = unpack(first)
  assert.equal(context.question, firstQuestion.trim())
  assert.equal(context.record.id, b1)
  assert.equal(context.record.task_id, 'mcp-config-guard')
  assert.equal(context.record.run_id, 'run-2026-11-26-1')
  assert.equal(context.record.source_revision.ref, 'ws-2026-11-26-b1fix')
  assert.equal(context.record.retained_submission.source,
    'docs/handover.md#7-比赛硬信息（2026-11-26 B1 提交与读回段落）；evidence/project-update-b1-fix.json')
  assert.doesNotMatch(context.record.retained_submission.source, /handover\.md:\d+/)
  assert.deepEqual(context.record.verifications.map(({ status }) => status), ['verified', 'verified', 'unverified', 'unverified'])
  assert.deepEqual(context.fruit, { id: fruitId, title: renamedTitle, application: { output_ref: `event:${b1}`, judging: 'APP-JUDGING',
    evidence: 'APP-EVIDENCE', consequence: 'APP-CONSEQUENCE', verify_action: 'APP-VERIFY' } })
  assert.deepEqual(context.wiki.map(({ anchor, lines }) => [anchor, lines]), [['#stdio-entry', '72–83'], ['#cloud-contract', '190–206']])
  assert.ok(context.teaching_principles)
  assert.equal(context.learning_focus.display_question, '为什么我保存成功，队友却看不到？')
  assert.match(context.learning_focus.current_evidence_boundary.production_cloud, /仍未验证/)
  assert.match(first.prompt, /问“还是没懂”时换一种更短的生活化讲法/)
  assert.match(first.prompt, /真实云端仍未验、正常本机模式不受影响/)
  assert.deepEqual(context.recent_messages, [])
  assert.doesNotMatch(first.prompt, /OLD-(QUESTION|ANSWER)-SENTINEL|UNRELATED-SECRET-MARKER|UNAPPROVED-/)
  assert.ok(context.citations.includes('B1-CONNECTOR'))
  assert.match(first.prompt, /\[B1-CONNECTOR\]/)
  const connector = context.later_connector_evidence
  assert.equal(connector.event_id, connectorId)
  assert.equal(connector.task_id, connectorEvent.task_id)
  assert.equal(connector.record_received_at, connectorEvent.received_at)
  assert.equal(connector.evidence_type, '项目事件记录')
  assert.equal(connector.verification_status, 'unverified')
  assert.equal(connector.status, 'receipt_and_readback_pending')
  assert.match(connector.text, /当前本机库可按事件 ID.*读到这条后续项目记录.*标为 unverified.*仓库未附独立原始提交回执.*提交当时的页面读回也待核对/)
  assert.doesNotMatch(first.prompt, /后来独立连接器本机提交与读回单独引用/)
  assert.deepEqual((await listChat(db, { ...chats, conceptId: fruitId })).find(({ id }) => id === first.questionId)?.text, firstQuestion.trim())
  await probe.reject('prepare_b1_fruit_turn', { ...scoped, conversation: first.conversation, question: '前一问仍未完成' }, runtimeSession)
  await probe.reject('prepare_b1_fruit_turn', { ...scoped, conceptId: alternateFruitId, conversation: first.conversation, question: '不能串果子' }, runtimeSession)
  const firstAnswer = 'B1 当时连接器未验证 [B1-V3]；后续本机记录可按 ID 读到，但原始回执与提交当时读回仍待核对 [B1-CONNECTOR]；云端也未通过 [B1-V4]。'
  await probe.reject('return_b1_turn', { ...args, answer: firstAnswer })
  await probe.reject('return_b1_turn', { ...args, answer: firstAnswer }, 'invalid session')
  await probe.reject('return_b1_turn', { ...args, write_key: 'b'.repeat(48), answer: firstAnswer }, runtimeSession)
  await probe.reject('return_b1_turn', { ...args, answer: '这不是证据 [ANYTHING]' }, 'not-bound-yet')
  await probe.reject('return_b1_turn', { ...args, answer: `凭据 ${args.write_key} [B1-V3]` }, runtimeSession)
  const results = await Promise.all(Array.from({ length: 2 }, () => probe.call('return_b1_turn', { ...args, answer: firstAnswer }, runtimeSession)))
  assert.deepEqual(results.map(({ status }) => status).sort(), ['accepted', 'duplicate'])
  assert.ok(results.every(({ question_id }) => question_id === first.questionId))
  await probe.reject('return_b1_turn', { ...args, answer: firstAnswer }, 'different-session')
  await probe.reject('return_b1_turn', { ...args, answer: '覆盖回答 [B1-V3]' }, runtimeSession)
  assert.deepEqual(await probe.call('open_b1_teaching', {}, runtimeSession), {
    mode: 'workspace', workspaceOrigin, canAsk: true, conversation: first.conversation,
    capability: 'send', reason: '当前已绑定专用会话，可以发送新问题或追问。',
  })
  const beforeNoMeta = (await listChat(db, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length
  await probe.reject('prepare_b1_fruit_turn', {
    ...scoped, conversation: first.conversation, question: '页面直接调用没有会话元数据。',
  })
  await probe.reject('prepare_b1_fruit_turn', { ...scoped, question: '没有会话元数据不能恢复续聊。' })
  assert.equal((await listChat(db, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length, beforeNoMeta)
  assert.match(probe.output, /B1 prepare: trusted_session=no/)
  const secondQuestion = '如果回执有了，我怎么确认读回的是同一条？'
  const scopedFollowUp = { ...scoped, conversation: first.conversation, question: secondQuestion }
  await probe.reject('prepare_b1_fruit_turn', scopedFollowUp, 'different-session')
  const second = await probe.call('prepare_b1_fruit_turn', scopedFollowUp, runtimeSession)
  const secondTurn = unpack(second)
  assert.equal(second.conversation, first.conversation)
  assert.notEqual(secondTurn.args.write_key, args.write_key)
  assert.equal(secondTurn.context.question, secondQuestion)
  assert.deepEqual(secondTurn.context.recent_messages, [{ role: 'user', text: firstQuestion.trim() }, { role: 'agent', text: firstAnswer }])
  assert.doesNotMatch(second.prompt, /OLD-(QUESTION|ANSWER)-SENTINEL/)
  const secondAnswer = '先取这次提交自己的回执 ID，再在同一个本地 Workspace 按 ID 和内容核对；后续项目记录存在不代表这一步已经完成 [B1-CONNECTOR]。'
  await probe.reject('return_b1_turn', { ...secondTurn.args, answer: secondAnswer }, 'different-session')
  await probe.call('return_b1_turn', { ...secondTurn.args, answer: secondAnswer }, runtimeSession)
  const thread = await listChat(db, { ...chats, conceptId: fruitId })
  for (const [prepared, answer] of [[first, firstAnswer], [second, secondAnswer]]) {
    assert.ok(thread.some((message) => message.id === prepared.questionId && message.role === 'user' && message.answered))
    assert.ok(thread.some((message) => message.question_id === prepared.questionId && message.role === 'agent' && message.provider === provider && message.text === answer))
  }
  assert.equal((await listChat(db, chats)).length, 2)
  assert.equal((await listChat(db, { ...chats, conceptId: alternateFruitId })).length, 0)
  const stored = (await db.from('lw_events').select('*').eq('id', b1)).data[0]
  assert.equal(stored.acceptance, null)
  assert.deepEqual(stored.payload.verifications, fixture.verifications)
  assert.doesNotMatch(probe.output, /c71fc2a8-70bb-8a74-b447-7d4429121f72|APP-JUDGING|write_key=/)
})

test('completed B1 binding survives run expiry while old tickets stay invalid', async () => {
  const file = join(temp, 'ttl.json')
  const ttlDb = createFileDb(file)
  await insertEvent(ttlDb, b1Event)
  await seedFruit(ttlDb, fruitId)
  const clockFile = join(temp, 'ttl-clock')
  await writeFile(clockFile, '0')
  const ttl = await startProbe(file, runtimeSession, clockFile)
  assert.deepEqual(await ttl.call('open_b1_teaching', {}, runtimeSession), {
    mode: 'workspace', workspaceOrigin, canAsk: true,
    capability: 'send', reason: '当前已配置专用会话，可以发送新问题或追问。',
  })
  const firstQuestion = '超过十五分钟后还能接着问吗？'
  const firstRequestId = crypto.randomUUID()
  const firstArgs = { ...scoped, requestId: firstRequestId, question: firstQuestion }
  const prepared = await Promise.all([
    ttl.raw('prepare_b1_fruit_turn', firstArgs, runtimeSession),
    ttl.raw('prepare_b1_fruit_turn', firstArgs, runtimeSession),
  ])
  const first = prepared.map((item) => item.structuredContent).find((item) => item?.prompt)
  assert.ok(first)
  assert.equal(prepared.filter((item) => !item.isError && item.structuredContent?.prompt).length, 1)
  assert.equal((await listChat(ttlDb, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length, 1)
  const firstTurn = unpack(first)
  const firstAnswer = '可以继续同一果子的问答 [B1-SUBMIT]。'
  await ttl.call('return_b1_turn', { ...firstTurn.args, answer: firstAnswer }, runtimeSession)
  assert.deepEqual(await ttl.call('open_b1_teaching', {}, runtimeSession), {
    mode: 'workspace', workspaceOrigin, canAsk: true, conversation: first.conversation,
    capability: 'send', reason: '当前已绑定专用会话，可以发送新问题或追问。',
  })
  const wrongSessionDuplicate = await ttl.raw('prepare_b1_fruit_turn', {
    ...firstArgs, conversation: first.conversation,
  }, 'different-session')
  assert.equal(wrongSessionDuplicate.isError, true)
  assert.ok(!JSON.stringify(wrongSessionDuplicate).includes(first.questionId))

  await writeFile(clockFile, '900001')
  await ttl.reject('return_b1_turn', { ...firstTurn.args, answer: firstAnswer }, runtimeSession)
  const duplicate = await ttl.call('prepare_b1_fruit_turn', {
    ...scoped, requestId: firstRequestId, question: firstQuestion,
  }, runtimeSession)
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.prompt, undefined)
  assert.equal(duplicate.questionId, first.questionId)
  await ttl.reject('prepare_b1_fruit_turn', {
    ...scoped, requestId: firstRequestId, question: '同一请求 ID 不能换问题。',
  }, runtimeSession)

  const reopened = await ttl.call('open_b1_teaching', {}, runtimeSession)
  assert.equal(reopened.conversation, first.conversation)
  const second = await ttl.call('prepare_b1_fruit_turn', {
    ...scoped, requestId: crypto.randomUUID(), conversation: reopened.conversation, question: '请只复述上一问的结论。',
  }, runtimeSession)
  const secondTurn = unpack(second)
  assert.equal(second.conversation, first.conversation)
  assert.deepEqual(secondTurn.context.recent_messages, [
    { role: 'user', text: firstQuestion }, { role: 'agent', text: firstAnswer },
  ])
  await ttl.reject('prepare_b1_fruit_turn', {
    ...scoped, requestId: crypto.randomUUID(), question: '未知身份不能新建续聊。',
  })
  await ttl.reject('prepare_b1_fruit_turn', {
    ...scoped, requestId: crypto.randomUUID(), conversation: crypto.randomUUID(), question: '未知对话 ID 不能变成新首问。',
  })
  await ttl.reject('prepare_b1_fruit_turn', {
    ...scoped, requestId: crypto.randomUUID(), conversation: crypto.randomUUID(), question: '有会话元数据也不能忽略未知绑定。',
  }, runtimeSession)
  await ttl.reject('prepare_b1_fruit_turn', {
    ...scoped, requestId: crypto.randomUUID(), conversation: first.conversation, question: '不能串会话',
  }, 'different-session')
  await ttl.reject('prepare_b1_fruit_turn', {
    ...scoped, conceptId: alternateFruitId, requestId: crypto.randomUUID(), conversation: first.conversation, question: '不能串果子',
  }, runtimeSession)
  const secondAnswer = '上一问的结论是继续同一果子的问答 [B1-SUBMIT]。'
  await ttl.call('return_b1_turn', { ...secondTurn.args, answer: secondAnswer }, runtimeSession)
  const thread = await listChat(ttlDb, { ...chats, conceptId: fruitId })
  assert.equal(thread.filter(({ role }) => role === 'user').length, 2)
  assert.equal(thread.filter(({ role }) => role === 'agent').length, 2)

  const pendingSession = runtimeSession
  await ttl.call('prepare_b1_fruit_turn', { ...scoped, requestId: crypto.randomUUID(), question: '这一问不会收到回传。' }, pendingSession)
  await writeFile(clockFile, '1800002')
  await ttl.reject('prepare_b1_fruit_turn', {
    ...scoped, requestId: crypto.randomUUID(), question: '不能把未知投递当成新首问。',
  }, pendingSession)
  assert.equal((await listChat(ttlDb, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length, 3)
})

test('B1 request dedup records fail closed at the explicit per-chat limit', async () => {
  const file = join(temp, 'request-limit.json')
  const limitDb = createFileDb(file)
  await insertEvent(limitDb, b1Event)
  await seedFruit(limitDb, fruitId)
  const session = 'request-limit-session'
  const limited = await startProbe(file, session)
  for (let index = 0; index < 128; index++) {
    const prepared = await limited.call('prepare_b1_fruit_turn', {
      ...scoped, question: `防重上限问题 ${index}`,
    }, session)
    const { args } = unpack(prepared)
    await limited.call('return_b1_turn', { ...args, answer: '这是上限测试回答 [B1-SUBMIT]。' }, session)
  }
  await limited.reject('prepare_b1_fruit_turn', { ...scoped, question: '上限后的新问题' }, session)
  assert.equal((await listChat(limitDb, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length, 128)
})

test('connector citation requires the exact event ID, project, task and owner', async () => {
  try {
    const variants = [{ owner_id: 'other-owner' }, { project_id: 'other-project' }, { task_id: 'other-task' }, { id: crypto.randomUUID() }]
    for (const [index, variant] of variants.entries()) {
      const session = runtimeSession
      const file = join(temp, `connector-${index}.json`)
      const variantDb = createFileDb(file)
      await insertEvent(variantDb, b1Event)
      await seedFruit(variantDb, fruitId)
      await insertEvent(variantDb, { ...connectorEvent, ...variant })
      const variantProbe = await startProbe(file, session)
      const prepared = await variantProbe.call('prepare_b1_fruit_turn', { ...scoped, question: '有没有后来的本机测试？' }, session)
      const { context, args } = unpack(prepared)
      assert.equal(context.later_connector_evidence, undefined)
      assert.ok(!context.citations.includes('B1-CONNECTOR'))
      await variantProbe.reject('return_b1_turn', { ...args, answer: '不能引用 [B1-CONNECTOR]' }, session)
    }
  } finally {
    await db.from('lw_events').delete().eq('id', connectorId)
    await insertEvent(db, connectorEvent)
  }
})

test('optional configured session is enforced for the first runtime response', async () => {
  const file = join(temp, 'configured.json')
  const configuredDb = createFileDb(file)
  await insertEvent(configuredDb, b1Event)
  await seedFruit(configuredDb, fruitId)
  const configured = await startProbe(file, configuredSession)
  const wrongThread = await configured.call('open_b1_teaching', {}, runtimeSession)
  assert.equal(wrongThread.canAsk, false)
  assert.match(wrongThread.readOnlyReason, /原专用会话/)
  await configured.reject('begin_b1_desktop_creation', { requestId: crypto.randomUUID(), ...scoped, question: '不能自动新建' }, configuredSession)
  const prepared = await configured.call('prepare_b1_fruit_turn', { ...scoped, question: '仅配置会话可以回答吗？' }, configuredSession)
  const { args } = unpack(prepared)
  const response = { ...args, answer: '先看实际走过的路径 [B1-SUBMIT]。' }
  await configured.reject('return_b1_turn', response, runtimeSession)
  assert.equal((await configured.call('return_b1_turn', response, configuredSession)).status, 'accepted')
})

test('auto creation persists one receipt, requires the trusted new thread and native model confirmation, then reuses the same id', async () => {
  const file = join(temp, 'auto-create.json')
  const autoDb = createFileDb(file)
  await insertEvent(autoDb, b1Event)
  await seedFruit(autoDb, fruitId)
  const oldQuestion = await insertQuestion(autoDb, { ...chats, projectId: fixture.project, conceptId: fruitId, text: 'OLD-B1-HISTORY-SENTINEL', provider })
  await insertAnswer(autoDb, { ownerId: LOCAL_OWNER, questionId: oldQuestion.id, text: 'OLD-B1-ANSWER-SENTINEL', source: 'Qoder 桌面教学会话', runtime: { provider } })
  const sourceSession = 'development-source-session'
  const createdSession = 'auto-created-session'
  const requestId = crypto.randomUUID()
  const question = '首次提问应该在哪条专用会话回答？'
  let auto = await startProbe(file)
  assert.deepEqual((await auto.call('open_b1_teaching', {}, sourceSession)).desktopState, { state: 'unbound' })
  const initial = await auto.call('open_b1_teaching', {}, sourceSession)
  assert.equal(initial.capability, 'create')
  assert.match(initial.reason, /首问会先保存/)
  const beginArgs = { requestId, ...scoped, question }
  const duplicates = await Promise.all([auto.call('begin_b1_desktop_creation', beginArgs, sourceSession), auto.call('begin_b1_desktop_creation', beginArgs, sourceSession)])
  assert.equal(duplicates[0].conversation, duplicates[1].conversation)
  assert.equal(duplicates[0].state, 'creating')
  assert.equal(duplicates.filter((item) => item.shouldCreate === true).length, 1)
  assert.equal(duplicates.filter((item) => item.shouldCreate === false).length, 1)
  const foreignProbe = await auto.raw('begin_b1_desktop_creation', beginArgs, 'foreign-source-session')
  assert.equal(foreignProbe.isError, true)
  assert.ok(!JSON.stringify(foreignProbe).includes(duplicates[0].conversation))
  assert.ok(!JSON.stringify(foreignProbe).includes(question))
  await auto.reject('begin_b1_desktop_creation', { ...beginArgs, requestId: crypto.randomUUID() }, sourceSession)
  assert.equal((await autoDb.from('lw_b1_desktop_chats').select('id')).data.length, 1)
  assert.equal((await autoDb.from('lw_chat').select('id')).data.length, 2)
  await auto.reject('prepare_b1_fruit_turn', { requestId, ...scoped, question }, sourceSession)
  await auto.reject('update_b1_desktop_creation', { requestId, outcome: 'receipt', sessionId: createdSession }, 'wrong-source')
  const created = await auto.call('update_b1_desktop_creation', { requestId, outcome: 'receipt', sessionId: createdSession }, sourceSession)
  assert.equal(created.sessionId, createdSession)
  const sourceView = await auto.call('open_b1_teaching', {}, sourceSession)
  assert.equal(sourceView.canAsk, false)
  assert.equal(sourceView.navigationSessionId, createdSession)
  assert.deepEqual(sourceView.desktopState, { state: 'created' })
  const awaiting = await auto.call('open_b1_teaching', {}, createdSession)
  assert.equal(awaiting.canAsk, true)
  assert.equal(awaiting.capability, 'confirm_model')
  assert.match(awaiting.reason, /先在 Qoder 原生完成模型选择与确认/)
  assert.equal(awaiting.conversation, duplicates[0].conversation)
  assert.deepEqual(awaiting.desktopState, { state: 'awaiting_model', requestId, question })

  await stopProbe(auto)
  auto = await startProbe(file)
  const reopened = await auto.call('open_b1_teaching', {}, createdSession)
  assert.equal(reopened.conversation, duplicates[0].conversation)
  assert.deepEqual(reopened.desktopState, { state: 'awaiting_model', requestId, question })
  await auto.reject('prepare_b1_fruit_turn', { requestId, ...scoped, question, conversation: reopened.conversation }, createdSession)
  await auto.reject('prepare_b1_fruit_turn', {
    requestId, ...scoped, question: '同一请求 ID 偷换问题', conversation: reopened.conversation, confirmNativeModel: true,
  }, createdSession)
  await auto.reject('prepare_b1_fruit_turn', {
    requestId: crypto.randomUUID(), ...scoped, question, conversation: reopened.conversation, confirmNativeModel: true,
  }, createdSession)
  assert.equal((await autoDb.from('lw_b1_desktop_chats').select('*')).data[0].model_confirmed_at, null)
  assert.equal((await listChat(autoDb, { ...chats, conceptId: fruitId })).some((message) => message.text === question), false)
  const first = await auto.call('prepare_b1_fruit_turn', {
    requestId, ...scoped, question, conversation: reopened.conversation, confirmNativeModel: true,
  }, createdSession)
  const firstTurn = unpack(first)
  assert.equal(first.conversation, reopened.conversation)
  await auto.reject('update_b1_delivery', { id: first.id }, sourceSession)
  await auto.call('update_b1_delivery', { id: first.id }, createdSession)
  const firstAnswer = '首问必须落在持久保存的新专用会话 [B1-SUBMIT]。'
  await auto.reject('return_b1_turn', { ...firstTurn.args, answer: firstAnswer }, sourceSession)
  await auto.call('return_b1_turn', { ...firstTurn.args, answer: firstAnswer }, createdSession)

  await stopProbe(auto)
  auto = await startProbe(file)
  const bound = await auto.call('open_b1_teaching', {}, createdSession)
  assert.deepEqual(bound, { mode: 'workspace', workspaceOrigin, canAsk: true, conversation: first.conversation,
    capability: 'send', reason: '当前已绑定专用会话，可以发送新问题或追问。' })
  const devView = await auto.call('open_b1_teaching', {}, sourceSession)
  assert.equal(devView.canAsk, false)
  assert.deepEqual(devView.desktopState, { state: 'bound_elsewhere' })
  assert.match(devView.readOnlyReason, /不会自动跳转或投递/)
  assert.equal(devView.navigationSessionId, undefined)
  const second = await auto.call('prepare_b1_fruit_turn', {
    requestId: crypto.randomUUID(), ...scoped, conversation: bound.conversation, question: '继续追问同一颗果子。',
  }, createdSession)
  const secondTurn = unpack(second)
  assert.equal(second.conversation, first.conversation)
  assert.deepEqual(secondTurn.context.recent_messages, [{ role: 'user', text: question }, { role: 'agent', text: firstAnswer }])
  await auto.call('return_b1_turn', { ...secondTurn.args, answer: '继续使用同一专用会话 [B1-SUBMIT]。' }, createdSession)
  const row = (await autoDb.from('lw_b1_desktop_chats').select('*')).data[0]
  assert.equal(row.creation_kind, 'auto')
  assert.equal(row.session_id, createdSession)
  assert.ok(row.model_confirmed_at)
  const finalThread = await listChat(autoDb, { ...chats, conceptId: fruitId })
  assert.equal(finalThread.filter(({ role }) => role === 'user').length, 3)
  assert.ok(finalThread.some(({ text }) => text === 'OLD-B1-HISTORY-SENTINEL'))
  assert.ok(finalThread.some(({ text }) => text === 'OLD-B1-ANSWER-SENTINEL'))
  assert.equal((await autoDb.from('lw_events').select('*').eq('id', b1)).data[0].acceptance, null)
})

test('ready_to_send discloses only the persisted pending first question', async () => {
  const file = join(temp, 'ready-to-send.json')
  const readyDb = createFileDb(file)
  await insertEvent(readyDb, b1Event)
  await seedFruit(readyDb, fruitId)
  const conversation = crypto.randomUUID(), requestId = crypto.randomUUID(), question = '只投递这一条持久首问'
  const now = new Date().toISOString()
  await readyDb.from('lw_b1_desktop_chats').insertIfAbsent({
    id: conversation, owner_id: LOCAL_OWNER, project_id: fixture.project, event_id: b1, concept_id: fruitId,
    creation_kind: 'auto', status: 'ready', session_id: runtimeSession, receipt_session_id: runtimeSession,
    source_session_id: 'development-source', prepared_session_id: null, creation_request_id: crypto.randomUUID(),
    pending_request_id: requestId, pending_question: question, pending_question_hash: hash(question),
    pending_run_id: null, pending_state: 'awaiting_model', model_confirmed_at: now, created_at: now, updated_at: now,
  }, { onConflict: 'id' })
  const ready = await startProbe(file)
  assert.deepEqual(await ready.call('open_b1_teaching', {}, runtimeSession), {
    mode: 'workspace', workspaceOrigin, canAsk: true, conversation,
    capability: 'send_pending', reason: '原生模型已由你确认；现在只投递这一条待发首问。',
    desktopState: { state: 'ready_to_send', requestId, question },
  })
  await ready.reject('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped, question: '不能借机发送新问题' }, runtimeSession)
})

test('missing creation receipt remains locked across restart without rebuilding or saving the B1 question', async () => {
  for (const outcome of ['crash', 'unknown']) {
    const file = join(temp, `creation-${outcome}.json`)
    const unknownDb = createFileDb(file)
    await insertEvent(unknownDb, b1Event)
    await seedFruit(unknownDb, fruitId)
    const sourceSession = `source-${outcome}`
    const requestId = crypto.randomUUID()
    let creation = await startProbe(file)
    await creation.call('begin_b1_desktop_creation', { requestId, ...scoped, question: '这条问题不能丢失或被重发。' }, sourceSession)
    if (outcome === 'unknown') await creation.call('update_b1_desktop_creation', { requestId, outcome: 'unknown' }, sourceSession)
    await stopProbe(creation)
    creation = await startProbe(file)
    const locked = await creation.call('open_b1_teaching', {}, sourceSession)
    assert.equal(locked.canAsk, false)
    assert.equal(locked.desktopState.state, outcome === 'crash' ? 'creating' : 'creating_unknown')
    await creation.reject('begin_b1_desktop_creation', { requestId: crypto.randomUUID(), ...scoped, question: '不能重建。' }, sourceSession)
    if (outcome === 'unknown') {
      await creation.reject('update_b1_desktop_creation', { requestId, outcome: 'receipt', sessionId: 'late-session' }, sourceSession)
    }
    assert.equal((await unknownDb.from('lw_b1_desktop_chats').select('id')).data.length, 1)
    assert.equal((await unknownDb.from('lw_chat').select('id')).data.length, 0)
  }
})

test('crashed creating state requires host check before unknown recovery, then supports bind or confirm', async () => {
  for (const resolution of ['bind', 'confirm']) {
    const { file, fixtureDb } = await recoveryFixture(`crashed-creation-${resolution}`)
    const source = `crashed-source-${resolution}`, requestId = crypto.randomUUID(), question = `崩溃创建 ${resolution}`
    let instance = await startProbe(file)
    const began = await instance.call('begin_b1_desktop_creation', { requestId, ...scoped, question }, source)
    await stopProbe(instance)
    instance = await startProbe(file)
    const creating = await instance.call('inspect_b1_desktop_state', {}, source)
    assert.equal(creating.state, 'creating')
    assert.deepEqual(creating.suggested_actions, ['mark_creation_unknown'])
    await instance.reject('recover_b1_desktop_state', { conversation: began.conversation,
      action: 'mark_creation_unknown' }, source)
    await instance.reject('recover_b1_desktop_state', { conversation: began.conversation,
      action: 'mark_creation_unknown', confirmUserCheckedHost: true }, 'foreign-session')
    const unknown = await instance.call('recover_b1_desktop_state', { conversation: began.conversation,
      action: 'mark_creation_unknown', confirmUserCheckedHost: true }, source)
    assert.equal(unknown.state, 'creating_unknown')
    assert.deepEqual(unknown.suggested_actions, ['bind_found_session', 'confirm_not_created'])
    await instance.reject('update_b1_desktop_creation', { requestId, outcome: 'receipt', sessionId: 'late-receipt' }, source)
    await instance.reject('recover_b1_desktop_state', { conversation: began.conversation,
      action: 'mark_creation_unknown', confirmUserCheckedHost: true }, source)
    let boundSession
    if (resolution === 'bind') {
      const bound = await instance.call('recover_b1_desktop_state', { conversation: began.conversation,
        action: 'bind_found_session', sessionId: 'found-after-crash', confirmUserCheckedHost: true }, source)
      assert.equal(bound.state, 'awaiting_model')
      boundSession = 'found-after-crash'
    } else {
      const reset = await instance.call('recover_b1_desktop_state', { conversation: began.conversation,
        action: 'confirm_not_created', confirmUserCheckedHost: true }, source)
      assert.equal(reset.state, 'creating')
      const grant = await instance.call('begin_b1_desktop_creation', { requestId, ...scoped, question }, source)
      assert.equal(grant.shouldCreate, true)
      boundSession = 'confirmed-absent-new-session'
      await instance.call('update_b1_desktop_creation', { requestId, outcome: 'receipt', sessionId: boundSession }, source)
    }
    const opened = await instance.call('open_b1_teaching', {}, boundSession)
    assert.equal(opened.canAsk, true)
    assert.equal(opened.capability, 'confirm_model')
    assert.match(opened.reason, /原生完成模型选择与确认/)
    const prepared = await instance.call('prepare_b1_fruit_turn', { requestId, ...scoped, question,
      conversation: began.conversation, confirmNativeModel: true }, boundSession)
    assert.ok(prepared.prompt)
    const row = (await fixtureDb.from('lw_b1_desktop_chats').select('*').eq('id', began.conversation)).data[0]
    assert.deepEqual(row.recovery_audit.map(({ action }) => action),
      resolution === 'bind' ? ['mark_creation_unknown', 'bind_found_session'] : ['mark_creation_unknown', 'confirm_not_created'])
  }
})

test('delivery unknown survives restart and blocks both replay and a new question', async () => {
  const file = join(temp, 'delivery-restart.json')
  const deliveryDb = createFileDb(file)
  await insertEvent(deliveryDb, b1Event)
  await seedFruit(deliveryDb, fruitId)
  let delivery = await startProbe(file, runtimeSession)
  const requestId = crypto.randomUUID()
  const question = '这一问的投递结果未知。'
  const prepared = await delivery.call('prepare_b1_fruit_turn', { requestId, ...scoped, question }, runtimeSession)
  await stopProbe(delivery)
  delivery = await startProbe(file, runtimeSession)
  const locked = await delivery.call('open_b1_teaching', {}, runtimeSession)
  assert.equal(locked.canAsk, false)
  assert.deepEqual(locked.desktopState, { state: 'delivery_unknown' })
  const duplicate = await delivery.call('prepare_b1_fruit_turn', { requestId, ...scoped, question }, runtimeSession)
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.questionId, prepared.questionId)
  assert.equal(duplicate.prompt, undefined)
  await delivery.reject('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped, question: '不能新发。' }, runtimeSession)
  assert.equal((await listChat(deliveryDb, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length, 1)
})

test('reservation crashes remain read-only across restart and never re-save or resend', async () => {
  for (const phase of ['before_question', 'after_run']) {
    const file = join(temp, `reservation-${phase}.json`)
    const reservationDb = createFileDb(file)
    await insertEvent(reservationDb, b1Event)
    await seedFruit(reservationDb, fruitId)
    const sourceSession = `reservation-source-${phase}`, boundSession = `reservation-bound-${phase}`
    const requestId = crypto.randomUUID(), question = `reservation ${phase} question`
    let reservation = await startProbe(file)
    const began = await reservation.call('begin_b1_desktop_creation', { requestId, ...scoped, question }, sourceSession)
    await reservation.call('update_b1_desktop_creation', { requestId, outcome: 'receipt', sessionId: boundSession }, sourceSession)
    await reservation.call('open_b1_teaching', {}, boundSession)
    if (phase === 'after_run') {
      const saved = await insertQuestion(reservationDb, { ...chats, projectId: fixture.project, conceptId: fruitId, text: question, provider })
      await reservationDb.from('lw_b1_desktop_runs').insertIfAbsent({
        id: crypto.randomUUID(), conversation_id: began.conversation, request_id: requestId, event_id: b1, concept_id: fruitId,
        question_id: saved.id, question_hash: hash(question), write_key_hash: hash('write-key'), citations: ['B1-SUBMIT'],
        status: 'delivery_unknown', session_id: boundSession, answer_hash: null, result: null,
        created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 900000).toISOString(),
      }, { onConflict: 'id' })
    }
    await reservationDb.from('lw_b1_desktop_chats').update({
      pending_state: 'saving', pending_request_id: requestId, pending_question: question,
      pending_question_hash: hash(question), pending_run_id: null,
    }).eq('id', began.conversation)
    await stopProbe(reservation)
    reservation = await startProbe(file)
    const locked = await reservation.call('open_b1_teaching', {}, boundSession)
    assert.equal(locked.canAsk, false)
    assert.deepEqual(locked.desktopState, { state: phase === 'after_run' ? 'delivery_unknown' : 'save_unknown' })
    if (phase === 'after_run') {
      const duplicate = await reservation.call('prepare_b1_fruit_turn', {
        requestId, ...scoped, question, conversation: began.conversation, confirmNativeModel: true,
      }, boundSession)
      assert.equal(duplicate.duplicate, true)
      assert.equal(duplicate.prompt, undefined)
    } else {
      await reservation.reject('prepare_b1_fruit_turn', {
        requestId, ...scoped, question, conversation: began.conversation, confirmNativeModel: true,
      }, boundSession)
    }
    await reservation.reject('prepare_b1_fruit_turn', {
      requestId: crypto.randomUUID(), ...scoped, question, conversation: began.conversation, confirmNativeModel: true,
    }, boundSession)
    assert.equal((await listChat(reservationDb, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length,
      phase === 'after_run' ? 1 : 0)
  }
})

test('storage CAS allows only one concurrent reservation across probe processes', async () => {
  const file = join(temp, 'cross-process-cas.json')
  const casDb = createFileDb(file)
  await insertEvent(casDb, b1Event)
  await seedFruit(casDb, fruitId)
  const conversation = crypto.randomUUID(), now = new Date().toISOString()
  await casDb.from('lw_b1_desktop_chats').insertIfAbsent({
    id: conversation, owner_id: LOCAL_OWNER, project_id: fixture.project, event_id: b1, concept_id: fruitId,
    creation_kind: 'legacy', status: 'ready', session_id: null, receipt_session_id: null,
    source_session_id: null, prepared_session_id: runtimeSession, creation_request_id: null,
    pending_request_id: null, pending_question: null, pending_question_hash: null,
    pending_run_id: null, pending_state: null, model_confirmed_at: null, created_at: now, updated_at: now,
  }, { onConflict: 'id' })
  const firstProbe = await startProbe(file, runtimeSession)
  const secondProbe = await startProbe(file, runtimeSession)
  const results = await Promise.all([
    firstProbe.raw('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped, conversation, question: '并发保存一' }, runtimeSession),
    secondProbe.raw('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped, conversation, question: '并发保存二' }, runtimeSession),
  ])
  assert.equal(results.filter((item) => !item.isError && item.structuredContent?.prompt).length, 1)
  assert.equal(results.filter((item) => item.isError).length, 1)
  assert.equal((await listChat(casDb, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length, 1)
})

test('persistent nonce blocks sequential ABA after a full save delivery and writeback cycle', async () => {
  const file = join(temp, 'sequential-aba.json')
  const abaDb = createFileDb(file)
  await insertEvent(abaDb, b1Event)
  await seedFruit(abaDb, fruitId)
  const conversation = crypto.randomUUID(), requestId = crypto.randomUUID(), question = '顺序 ABA 的同一请求'
  const initialNonce = crypto.randomUUID(), now = new Date().toISOString()
  await abaDb.from('lw_b1_desktop_chats').insertIfAbsent({
    id: conversation, owner_id: LOCAL_OWNER, project_id: fixture.project, event_id: b1, concept_id: fruitId,
    creation_kind: 'legacy', status: 'ready', session_id: null, receipt_session_id: null, state_nonce: initialNonce,
    source_session_id: null, prepared_session_id: runtimeSession, creation_request_id: null,
    pending_request_id: null, pending_question: null, pending_question_hash: null,
    pending_run_id: null, pending_state: null, model_confirmed_at: null, created_at: now, updated_at: now,
  }, { onConflict: 'id' })
  const firstProbe = await startProbe(file, runtimeSession)
  const ready = join(temp, 'sequential-aba-ready'), release = join(temp, 'sequential-aba-release')
  const pausedProbe = await startProbe(file, runtimeSession, '', { read: 5, ready, release })
  const paused = pausedProbe.raw('prepare_b1_fruit_turn', { requestId, ...scoped, conversation, question }, runtimeSession)
  try {
    await waitForFile(ready)
    const first = await firstProbe.call('prepare_b1_fruit_turn', { requestId, ...scoped, conversation, question }, runtimeSession)
    const turn = unpack(first)
    await firstProbe.call('update_b1_delivery', { id: first.id }, runtimeSession)
    await firstProbe.call('return_b1_turn', { ...turn.args, answer: '完整走完一轮再释放旧快照 [B1-SUBMIT]。' }, runtimeSession)
    const completed = (await abaDb.from('lw_b1_desktop_chats').select('*').eq('id', conversation)).data[0]
    assert.equal(completed.pending_state, null)
    assert.equal(completed.pending_request_id, null)
    assert.equal(completed.pending_run_id, null)
    assert.notEqual(completed.state_nonce, initialNonce)
  } finally {
    await writeFile(release, 'resume')
  }
  const stale = await paused
  assert.equal(stale.isError, true)
  assert.equal(stale.content?.[0]?.text, '保存状态已变化；没有保存问题，也不会重试。')
  assert.equal((await listChat(abaDb, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length, 1)
  assert.equal((await abaDb.from('lw_b1_desktop_runs').select('id')).data.length, 1)
})

test('legacy chat rows with null or missing nonce initialize safely before reservation', async () => {
  for (const fence of ['null', 'missing']) {
    const file = join(temp, `legacy-nonce-${fence}.json`)
    const legacyDb = createFileDb(file)
    await insertEvent(legacyDb, b1Event)
    await seedFruit(legacyDb, fruitId)
    const conversation = crypto.randomUUID(), now = new Date().toISOString()
    await legacyDb.from('lw_b1_desktop_chats').insertIfAbsent({
      id: conversation, owner_id: LOCAL_OWNER, project_id: fixture.project, event_id: b1, concept_id: fruitId,
      creation_kind: 'legacy', status: 'ready', session_id: null, receipt_session_id: null,
      ...(fence === 'null' ? { state_nonce: null } : {}),
      source_session_id: null, prepared_session_id: runtimeSession, creation_request_id: null,
      pending_request_id: null, pending_question: null, pending_question_hash: null,
      pending_run_id: null, pending_state: null, model_confirmed_at: null, created_at: now, updated_at: now,
    }, { onConflict: 'id' })
    const legacy = await startProbe(file, runtimeSession)
    const prepared = await legacy.call('prepare_b1_fruit_turn', {
      requestId: crypto.randomUUID(), ...scoped, conversation, question: `旧行 ${fence} fence`,
    }, runtimeSession)
    assert.ok(prepared.prompt)
    const row = (await legacyDb.from('lw_b1_desktop_chats').select('*').eq('id', conversation)).data[0]
    assert.match(row.state_nonce, /^[a-f0-9-]{36}$/)
    assert.equal((await listChat(legacyDb, { ...chats, conceptId: fruitId })).filter(({ role }) => role === 'user').length, 1)
  }
})

test('creation receipt CAS rejects a paused late unknown and different receipt ids', async () => {
  const file = join(temp, 'creation-receipt-cas.json')
  const creationDb = createFileDb(file)
  await insertEvent(creationDb, b1Event)
  await seedFruit(creationDb, fruitId)
  const sourceSession = 'creation-cas-source', createdSession = 'creation-cas-created'
  const requestId = crypto.randomUUID(), question = '回执竞态不能丢'
  const firstProbe = await startProbe(file)
  const began = await firstProbe.call('begin_b1_desktop_creation', { requestId, ...scoped, question }, sourceSession)
  assert.equal(began.shouldCreate, true)
  const ready = join(temp, 'creation-cas-ready'), release = join(temp, 'creation-cas-release')
  const pausedProbe = await startProbe(file, '', '', { read: 1, ready, release })
  const paused = pausedProbe.raw('update_b1_desktop_creation', { requestId, outcome: 'unknown' }, sourceSession)
  try {
    await waitForFile(ready)
    const receipt = await firstProbe.call('update_b1_desktop_creation', {
      requestId, outcome: 'receipt', sessionId: createdSession,
    }, sourceSession)
    assert.equal(receipt.sessionId, createdSession)
  } finally {
    await writeFile(release, 'resume')
  }
  const lateUnknown = await paused
  assert.equal(lateUnknown.isError, true)
  assert.equal(lateUnknown.content?.[0]?.text, '已有宿主回执，不能改成未知结果。')
  const row = (await creationDb.from('lw_b1_desktop_chats').select('*').eq('id', began.conversation)).data[0]
  assert.equal(row.status, 'awaiting_model')
  assert.equal(row.receipt_session_id, createdSession)
  const repeated = await firstProbe.call('update_b1_desktop_creation', {
    requestId, outcome: 'receipt', sessionId: createdSession,
  }, sourceSession)
  assert.equal(repeated.sessionId, createdSession)
  await firstProbe.reject('update_b1_desktop_creation', {
    requestId, outcome: 'receipt', sessionId: 'different-created-session',
  }, sourceSession)
  assert.equal((await creationDb.from('lw_chat').select('id')).data.length, 0)
})

test('delivery receipt and answer write use conditional state and cannot clear a newer pending run', async () => {
  const collisionFile = join(temp, 'delivery-collision.json')
  const collisionDb = createFileDb(collisionFile)
  await insertEvent(collisionDb, b1Event)
  await seedFruit(collisionDb, fruitId)
  const collision = await startProbe(collisionFile, runtimeSession)
  const prepared = await collision.call('prepare_b1_fruit_turn', { ...scoped, question: '投递回执与写回相撞。' }, runtimeSession)
  const turn = unpack(prepared)
  const answer = '状态更新不能覆盖已写回答 [B1-SUBMIT]。'
  await Promise.all([
    collision.call('return_b1_turn', { ...turn.args, answer }, runtimeSession),
    collision.call('update_b1_delivery', { id: prepared.id }, runtimeSession),
  ])
  await collision.call('update_b1_delivery', { id: prepared.id }, runtimeSession)
  assert.equal((await collisionDb.from('lw_b1_desktop_runs').select('*').eq('id', prepared.id)).data[0].status, 'answered')
  assert.equal((await collision.call('open_b1_teaching', {}, runtimeSession)).canAsk, true)

  const clearFile = join(temp, 'pending-cas.json')
  const clearDb = createFileDb(clearFile)
  await insertEvent(clearDb, b1Event)
  await seedFruit(clearDb, fruitId)
  const clear = await startProbe(clearFile, runtimeSession)
  const first = await clear.call('prepare_b1_fruit_turn', { ...scoped, question: '旧轮写回不能清新轮。' }, runtimeSession)
  const firstTurn = unpack(first)
  const laterQuestion = await insertQuestion(clearDb, { ...chats, projectId: fixture.project, conceptId: fruitId, text: '后来一轮', provider })
  const laterRunId = crypto.randomUUID(), laterRequestId = crypto.randomUUID()
  await clearDb.from('lw_b1_desktop_runs').insertIfAbsent({
    id: laterRunId, conversation_id: first.conversation, request_id: laterRequestId, event_id: b1, concept_id: fruitId,
    question_id: laterQuestion.id, question_hash: hash('后来一轮'), write_key_hash: hash('later-key'), citations: ['B1-SUBMIT'],
    status: 'delivery_unknown', session_id: runtimeSession, answer_hash: null, result: null,
    created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 900000).toISOString(),
  }, { onConflict: 'id' })
  await clearDb.from('lw_b1_desktop_chats').update({
    pending_run_id: laterRunId, pending_request_id: laterRequestId, pending_state: 'delivery_unknown',
  }).eq('id', first.conversation)
  await clear.call('return_b1_turn', { ...firstTurn.args, answer: '旧轮回答 [B1-SUBMIT]。' }, runtimeSession)
  const chatRow = (await clearDb.from('lw_b1_desktop_chats').select('*').eq('id', first.conversation)).data[0]
  assert.equal(chatRow.pending_run_id, laterRunId)
  assert.equal(chatRow.pending_request_id, laterRequestId)
})

async function recoveryFixture(name) {
  const file = join(temp, `${name}.json`)
  const fixtureDb = createFileDb(file)
  await insertEvent(fixtureDb, b1Event)
  await seedFruit(fixtureDb, fruitId)
  return { file, fixtureDb }
}
async function createUnknown(name, action) {
  const { file, fixtureDb } = await recoveryFixture(name)
  const source = `${name}-source`, requestId = crypto.randomUUID(), question = `${name} 首问`
  const instance = await startProbe(file)
  const began = await instance.call('begin_b1_desktop_creation', { requestId, ...scoped, question }, source)
  await instance.call('update_b1_desktop_creation', { requestId, outcome: 'unknown' }, source)
  return { file, fixtureDb, source, requestId, question, instance, began }
}

test('probe health is loopback-only and reports normalized runtime paths and safe defaults', async () => {
  const { file } = await recoveryFixture('probe-health')
  const instance = await startProbe(file, '', '', null, null)
  const origin = new URL(instance.url).origin
  const response = await fetch(`${origin}/health`)
  assert.equal(response.status, 200)
  const health = await response.json()
  assert.deepEqual(health, { ok: true, mode: 'probe', data_file: file,
    workspace_origin: 'http://127.0.0.1:8787', mcp_url: `${origin}/mcp` })
  assert.match(instance.output, /LW_LOCAL_DATA_FILE=.*probe-health\.json/)
  assert.equal((await fetch(`${origin}/health`, { method: 'POST' })).status, 405)
  const hostStatus = await new Promise((resolve) => {
    const request = http.get(`${origin}/health`, { headers: { host: 'example.invalid' } }, (response) => { response.resume(); resolve(response.statusCode) })
    request.on('error', () => resolve(0))
  })
  assert.equal(hostStatus, 403)
  assert.equal((await fetch(`${origin}/health`, { headers: { origin: 'http://127.0.0.1' } })).status, 403)
  assert.doesNotMatch(JSON.stringify(health), /write_key|token|secret/i)
})

test('creating_unknown inspection and bind recovery preserve the original intent and allow a new first question', async () => {
  const { fixtureDb, source, requestId, question, instance, began } = await createUnknown('bind-creation', 'bind')
  const inspected = await instance.call('inspect_b1_desktop_state', {}, source)
  assert.equal(inspected.state, 'creating_unknown')
  assert.equal(inspected.question_saved, false)
  assert.deepEqual(inspected.suggested_actions, ['bind_found_session', 'confirm_not_created'])
  assert.ok(!JSON.stringify(inspected).includes(question))
  await instance.reject('recover_b1_desktop_state', { conversation: began.conversation, action: 'bind_found_session', sessionId: 'found-session' }, source)
  await instance.reject('inspect_b1_desktop_state', {}, 'foreign-session')
  await instance.reject('recover_b1_desktop_state', { conversation: began.conversation, action: 'bind_found_session', sessionId: 'found-session', confirmUserCheckedHost: true }, 'foreign-session')
  const recovered = await instance.call('recover_b1_desktop_state', { conversation: began.conversation,
    action: 'bind_found_session', sessionId: 'found-session', confirmUserCheckedHost: true }, source)
  assert.equal(recovered.state, 'awaiting_model')
  assert.equal(recovered.pending_request_id, requestId)
  assert.equal((await fixtureDb.from('lw_b1_desktop_chats').select('*')).data[0].recovery_audit.length, 1)
  const opened = await instance.call('open_b1_teaching', {}, 'found-session')
  assert.equal(opened.conversation, began.conversation)
  const first = await instance.call('prepare_b1_fruit_turn', { requestId, ...scoped, question,
    conversation: began.conversation, confirmNativeModel: true }, 'found-session')
  const turn = unpack(first)
  await instance.call('return_b1_turn', { ...turn.args, answer: '绑定恢复后的原首问 [B1-SUBMIT]。' }, 'found-session')
  const next = await instance.call('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped,
    conversation: began.conversation, question: '恢复后的新问题' }, 'found-session')
  assert.ok(next.prompt)
  assert.equal((await listChat(fixtureDb, { ...chats, conceptId: fruitId })).filter((m) => m.role === 'user').length, 2)
})

test('confirm_not_created resets the same creation intent once and requires a fresh host receipt', async () => {
  const { fixtureDb, source, requestId, question, instance, began } = await createUnknown('reset-creation', 'reset')
  const recovered = await instance.call('recover_b1_desktop_state', { conversation: began.conversation,
    action: 'confirm_not_created', confirmUserCheckedHost: true }, source)
  assert.equal(recovered.state, 'creating')
  const restartView = await instance.call('open_b1_teaching', {}, source)
  assert.equal(restartView.canAsk, true)
  assert.deepEqual(restartView.desktopState, { state: 'unbound', requestId, question })
  const grants = await Promise.all([1, 2].map(() => instance.call('begin_b1_desktop_creation', { requestId, ...scoped, question: '原首问' }, source)))
  assert.equal(grants.filter((item) => item.shouldCreate).length, 1)
  await instance.reject('update_b1_desktop_creation', { requestId, outcome: 'receipt', sessionId: 'new-receipt' }, 'foreign-session')
  await instance.call('update_b1_desktop_creation', { requestId, outcome: 'receipt', sessionId: 'new-receipt' }, source)
  await instance.call('open_b1_teaching', {}, 'new-receipt')
  const prepared = await instance.call('prepare_b1_fruit_turn', { requestId, ...scoped, question,
    conversation: began.conversation, confirmNativeModel: true }, 'new-receipt')
  assert.ok(prepared.prompt)
  assert.equal((await fixtureDb.from('lw_b1_desktop_chats').select('*')).data[0].recovery_audit[0].action, 'confirm_not_created')
})

test('save_unknown recovery marks a saved old question abandoned and permits a new question without deleting history', async () => {
  const { file, fixtureDb } = await recoveryFixture('save-recovery')
  const requestId = crypto.randomUUID(), conversation = crypto.randomUUID(), nowIso = new Date().toISOString()
  const saved = await insertQuestion(fixtureDb, { ...chats, projectId: fixture.project, conceptId: fruitId,
    text: '保存结果未知的旧问题', provider, requestId })
  await fixtureDb.from('lw_b1_desktop_chats').insertIfAbsent({
    id: conversation, owner_id: LOCAL_OWNER, project_id: fixture.project, event_id: b1, concept_id: fruitId,
    creation_kind: 'legacy', status: 'ready', session_id: runtimeSession, prepared_session_id: runtimeSession,
    state_nonce: crypto.randomUUID(), pending_state: 'save_unknown', pending_request_id: requestId,
    pending_question_hash: hash('保存结果未知的旧问题'), created_at: nowIso, updated_at: nowIso,
  }, { onConflict: 'id' })
  const instance = await startProbe(file, runtimeSession)
  const inspected = await instance.call('inspect_b1_desktop_state', {}, runtimeSession)
  assert.equal(inspected.question_saved, true)
  assert.deepEqual(inspected.suggested_actions, ['abandon_saved_question'])
  await instance.reject('recover_b1_desktop_state', { conversation, action: 'abandon_saved_question', confirmUserCheckedHost: true }, 'foreign-session')
  const recovered = await instance.call('recover_b1_desktop_state', { conversation, action: 'abandon_saved_question', confirmUserCheckedHost: true }, runtimeSession)
  assert.equal(recovered.pending_request_id, null)
  const old = (await listChat(fixtureDb, { ...chats, conceptId: fruitId })).find((m) => m.id === saved.id)
  assert.equal(old.request_id, requestId)
  assert.equal(old.delivery_state, 'abandoned')
  const next = await instance.call('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped,
    conversation, question: '废弃旧问题后的新问题' }, runtimeSession)
  assert.ok(next.prompt)
  assert.equal((await fixtureDb.from('lw_b1_desktop_chats').select('*')).data[0].recovery_audit.length, 1)
})

test('delivery_unknown and accepted wait can be abandoned while a late in-TTL answer still reaches its original question', async () => {
  for (const accepted of [false, true]) {
    const { file, fixtureDb } = await recoveryFixture(`wait-recovery-${accepted}`)
    const instance = await startProbe(file, runtimeSession)
    const requestId = crypto.randomUUID(), question = `等待恢复 ${accepted}`
    const prepared = await instance.call('prepare_b1_fruit_turn', { requestId, ...scoped, question }, runtimeSession)
    const turn = unpack(prepared)
    if (accepted) await instance.call('update_b1_delivery', { id: prepared.id }, runtimeSession)
    const inspected = await instance.call('inspect_b1_desktop_state', {}, runtimeSession)
    assert.equal(inspected.pending_run_id, prepared.id)
    assert.deepEqual(inspected.suggested_actions, ['abandon_wait'])
    await instance.reject('recover_b1_desktop_state', { conversation: prepared.conversation, action: 'abandon_saved_question', confirmUserCheckedHost: true }, runtimeSession)
    const recovered = await instance.call('recover_b1_desktop_state', { conversation: prepared.conversation,
      action: 'abandon_wait', confirmUserCheckedHost: true }, runtimeSession)
    assert.equal(recovered.pending_run_id, null)
    assert.equal(recovered.question_delivery_state, null)
    const abandonedRun = (await fixtureDb.from('lw_b1_desktop_runs').select('*').eq('id', prepared.id)).data[0]
    assert.equal(abandonedRun.status, 'abandoned')
    assert.ok(abandonedRun.abandoned_at)
    assert.equal(abandonedRun.abandoned_by, runtimeSession)
    const abandonedQuestion = (await listChat(fixtureDb, { ...chats, conceptId: fruitId })).find((m) => m.id === prepared.questionId)
    assert.equal(abandonedQuestion.delivery_state, 'abandoned')
    const nextRequestId = crypto.randomUUID()
    const next = await instance.call('prepare_b1_fruit_turn', { requestId: nextRequestId, ...scoped,
      conversation: prepared.conversation, question: '放弃等待后的新问题' }, runtimeSession)
    const nextTurn = unpack(next)
    await instance.call('return_b1_turn', { ...turn.args, answer: '迟到但仍在 TTL 内的原回答 [B1-SUBMIT]。' }, runtimeSession)
    const row = (await fixtureDb.from('lw_b1_desktop_chats').select('*').eq('id', prepared.conversation)).data[0]
    assert.equal(row.pending_run_id, next.id)
    assert.equal(row.pending_request_id, nextRequestId)
    await instance.call('return_b1_turn', { ...nextTurn.args, answer: '新问题的回答 [B1-SUBMIT]。' }, runtimeSession)
    const thread = await listChat(fixtureDb, { ...chats, conceptId: fruitId })
    assert.equal(thread.filter((m) => m.role === 'user').length, 2)
    assert.equal(thread.filter((m) => m.role === 'agent').length, 2)
    assert.equal((await instance.call('inspect_b1_desktop_state', {}, runtimeSession)).state, 'ready')
  }
})

test('partial wait recovery can be retried and a repeated recovery is audit-idempotent', async () => {
  const { file, fixtureDb } = await recoveryFixture('wait-partial-recovery')
  const instance = await startProbe(file, runtimeSession)
  const prepared = await instance.call('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped,
    question: '恢复中途留下的旧等待' }, runtimeSession)
  await fixtureDb.from('lw_chat').update({ delivery_state: 'abandoned' })
    .eq('id', prepared.questionId).isNull('delivery_state')
  await fixtureDb.from('lw_b1_desktop_runs').update({ status: 'abandoned',
    abandoned_at: new Date().toISOString(), abandoned_by: runtimeSession }).eq('id', prepared.id)
  const inspected = await instance.call('inspect_b1_desktop_state', {}, runtimeSession)
  assert.equal(inspected.pending_run_id, prepared.id)
  assert.deepEqual(inspected.suggested_actions, ['abandon_wait'])
  assert.equal((await instance.call('open_b1_teaching', {}, runtimeSession)).canAsk, true)
  const recovered = await instance.call('recover_b1_desktop_state', { conversation: prepared.conversation,
    action: 'abandon_wait', confirmUserCheckedHost: true }, runtimeSession)
  assert.equal(recovered.pending_run_id, null)
  const repeated = await instance.call('recover_b1_desktop_state', { conversation: prepared.conversation,
    action: 'abandon_wait', confirmUserCheckedHost: true }, runtimeSession)
  assert.equal(repeated.action, 'abandon_wait')
  assert.equal(repeated.pending_run_id, null)
  const row = (await fixtureDb.from('lw_b1_desktop_chats').select('*').eq('id', prepared.conversation)).data[0]
  assert.equal(row.recovery_audit.length, 1)
  assert.equal(row.recovery_audit[0].action, 'abandon_wait')
})

test('only explicitly abandoned runs unblock turns and prepare clears their stale pending with CAS', async () => {
  const { file, fixtureDb } = await recoveryFixture('wait-explicit-abandon')
  const instance = await startProbe(file, runtimeSession)
  const prepared = await instance.call('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped,
    question: '只有显式恢复才能放行的旧等待' }, runtimeSession)
  await fixtureDb.from('lw_b1_desktop_runs').update({ status: 'abandoned' }).eq('id', prepared.id)
  assert.equal((await instance.call('open_b1_teaching', {}, runtimeSession)).canAsk, false)
  await instance.reject('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped,
    conversation: prepared.conversation, question: '裸 abandoned 不能放行' }, runtimeSession)
  await instance.reject('recover_b1_desktop_state', { conversation: prepared.conversation,
    action: 'abandon_wait', confirmUserCheckedHost: true }, runtimeSession)
  await fixtureDb.from('lw_b1_desktop_runs').update({ abandoned_at: new Date().toISOString(), abandoned_by: runtimeSession })
    .eq('id', prepared.id)
  await fixtureDb.from('lw_chat').update({ delivery_state: 'abandoned' })
    .eq('id', prepared.questionId).isNull('delivery_state')
  assert.equal((await instance.call('open_b1_teaching', {}, runtimeSession)).canAsk, true)
  const nextRequestId = crypto.randomUUID()
  const next = await instance.call('prepare_b1_fruit_turn', { requestId: nextRequestId, ...scoped,
    conversation: prepared.conversation, question: '清理旧 pending 后的新问题' }, runtimeSession)
  assert.ok(next.prompt)
  assert.notEqual(next.id, prepared.id)
  const row = (await fixtureDb.from('lw_b1_desktop_chats').select('*').eq('id', prepared.conversation)).data[0]
  assert.equal(row.pending_run_id, next.id)
  assert.equal(row.pending_request_id, nextRequestId)
})

test('expired runs fail closed, can be explicitly abandoned, and never accept a late answer', async () => {
  const { file, fixtureDb } = await recoveryFixture('expired-recovery')
  const clock = join(temp, 'expired-clock')
  await writeFile(clock, '0')
  const instance = await startProbe(file, runtimeSession, clock)
  const prepared = await instance.call('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped, question: '过期问题' }, runtimeSession)
  const turn = unpack(prepared)
  await writeFile(clock, '900001')
  await instance.reject('return_b1_turn', { ...turn.args, answer: '过期回答 [B1-SUBMIT]。' }, runtimeSession)
  const inspected = await instance.call('inspect_b1_desktop_state', {}, runtimeSession)
  assert.equal(inspected.expired, true)
  await instance.call('recover_b1_desktop_state', { conversation: prepared.conversation,
    action: 'abandon_wait', confirmUserCheckedHost: true }, runtimeSession)
  await instance.reject('return_b1_turn', { ...turn.args, answer: '过期回答 [B1-SUBMIT]。' }, runtimeSession)
  assert.equal((await listChat(fixtureDb, { ...chats, conceptId: fruitId })).filter((m) => m.role === 'agent').length, 0)
  const next = await instance.call('prepare_b1_fruit_turn', { requestId: crypto.randomUUID(), ...scoped,
    conversation: prepared.conversation, question: '过期后的新问题' }, runtimeSession)
  assert.ok(next.prompt)
})

test('shell inspection and recovery require separate explicit child requests and never resend', async () => {
  const view = shell()
  const conversation = crypto.randomUUID()
  await view.mount({ canAsk: false, conversation, desktopState: { state: 'delivery_unknown' }, readOnlyReason: '请核对宿主。' })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  assert.equal(view.tools('inspect_b1_desktop_state').length, 0)
  view.childSend({ type: 'lw.desktop.inspect' })
  const [inspect] = view.tools('inspect_b1_desktop_state')
  assert.deepEqual({ ...inspect.params.arguments }, { conversation })
  view.reply(inspect, { structuredContent: { state: 'delivery_unknown', suggested_actions: ['abandon_wait'] } })
  await view.flush()
  assert.equal(view.tools('recover_b1_desktop_state').length, 0)
  assert.equal(view.sends().length, 0)
  assert.equal(view.childMessages.at(-1).data.type, 'lw.desktop.recovery')
  view.childSend({ type: 'lw.desktop.recover', action: 'abandon_wait', confirmUserCheckedHost: true })
  const [recover] = view.tools('recover_b1_desktop_state')
  assert.deepEqual({ ...recover.params.arguments }, { conversation, action: 'abandon_wait', confirmUserCheckedHost: true })
  view.reply(recover, { structuredContent: { state: 'ready' } })
  await view.flush()
  assert.equal(view.sends().length, 0)
})

test('shell renders the checked creation-unknown action and sends its explicit recovery protocol', async () => {
  const view = shell()
  const conversation = crypto.randomUUID()
  await view.mount({ conversation, canAsk: false, desktopState: { state: 'creating' }, readOnlyReason: '请核对宿主。' })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  view.childSend({ type: 'lw.desktop.recovery', inspection: { state: 'creating', suggested_actions: ['mark_creation_unknown'] } })
  const group = view.nodes['#workspace'].children.at(-1)
  const markUnknown = group.children.find((child) => child.textContent === '我已核对：标记创建结果未知')
  assert.ok(markUnknown)
  markUnknown.click()
  const posted = view.childMessages.find(({ data }) => data.type === 'lw.desktop.recover' && data.action === 'mark_creation_unknown')
  assert.ok(posted)
  assert.deepEqual({ ...posted.data }, { type: 'lw.desktop.recover', action: 'mark_creation_unknown', confirmUserCheckedHost: true })
  view.childSend(posted.data)
  await view.flush()
  const [recover] = view.tools('recover_b1_desktop_state')
  assert.deepEqual({ ...recover.params.arguments }, { conversation, action: 'mark_creation_unknown', confirmUserCheckedHost: true })
  assert.equal(view.sends().length, 0)
})

test('shell passes the restart-ready original intent to the child and reuses its request id', async () => {
  const view = shell()
  const conversation = crypto.randomUUID(), requestId = crypto.randomUUID(), question = '确认未创建后的原首问'
  const reason = '已确认宿主未创建。请再次点击发送，按原意图重新创建；不会自动重发。'
  await view.mount({ conversation, canAsk: true, capability: 'create', reason,
    desktopState: { state: 'unbound', requestId, question }, capabilities: {
    openLinks: {},
    experimental: {
      'qoder/message': { sessionReceipt: true, background: true, permissionModes: ['acceptEdits', 'auto'] },
      'qoder/chatOpen': { threadApp: true },
    },
  } })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  const state = view.childMessages.find(({ data }) => data.type === 'lw.desktop.state')
  assert.deepEqual({ ...state.data }, { type: 'lw.desktop.state', state: 'unbound', requestId, question,
    message: '已确认宿主未创建。请再次点击发送，按原意图重新创建；不会自动重发。' })
  view.childSend({ type: 'lw.desktop.ask', requestId, eventId: b1, conceptId: fruitId, question })
  const [begin] = view.tools('begin_b1_desktop_creation')
  assert.equal(begin.params.arguments.requestId, requestId)
  assert.equal(begin.params.arguments.question, question)
  assert.equal(view.sends().length, 0)
})

test('web health supports injected db and check:local compares real web, probe and MCP stdio state', async () => {
  const { file, fixtureDb } = await recoveryFixture('setup-check')
  const instance = await startProbe(file)
  const server = createLocalServer({ db: fixtureDb, dataFile: file, port: 0, agents: {} })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const webOrigin = `http://127.0.0.1:${server.address().port}`
    const health = await (await fetch(`${webOrigin}/api/health`)).json()
    assert.equal(health.mode, 'local')
    assert.equal(health.data_file, file)
    assert.equal(health.data_id, hash(file).slice(0, 12))
    const env = { ...process.env, LW_WORKSPACE_WEB_ORIGIN: webOrigin, WORKSPACE_PROBE_PORT: new URL(instance.url).port,
      LW_LOCAL_DATA_FILE: file, LW_API_BASE: '', LW_USER_TOKEN: '', LW_WRITE_KEY: '' }
    const runCheck = async (checkEnv) => {
      const child = spawn(process.execPath, [join(root, 'scripts/check-local-setup.mjs')], { cwd: root, env: checkEnv })
      let output = ''
      child.stdout.on('data', (chunk) => { output += chunk })
      child.stderr.on('data', (chunk) => { output += chunk })
      const [code] = await once(child, 'exit')
      return { code, output }
    }
    const pass = await runCheck(env)
    assert.equal(pass.code, 0, pass.output)
    assert.match(pass.output, /三者 data_file 完全一致/)
    assert.match(pass.output, /LOCAL SETUP CHECK PASS/)
    const other = await startProbe(join(temp, 'setup-other.json'))
    const mismatch = await runCheck({ ...env, WORKSPACE_PROBE_PORT: new URL(other.url).port })
    assert.notEqual(mismatch.code, 0, mismatch.output)
    assert.match(mismatch.output, /FAIL 三者 data_file 完全一致/)
    assert.match(mismatch.output, /LOCAL SETUP CHECK FAIL/)
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})

test('synthetic MCP probe still supports a first question and same-session follow-up', async () => {
  const globalEntry = await probe.call('open_workspace_probe')
  assert.equal(globalEntry.mode, 'workspace')
  assert.equal(globalEntry.canAsk, false)
  assert.match(globalEntry.readOnlyReason, /全局入口无法验证/)
  const first = await probe.call('prepare_workspace_probe')
  const marker = first.question.match(/ORCHID-[a-f0-9]+/)?.[0]
  assert.ok(marker)
  for (const turn of [first, null]) {
    const prepared = turn ?? await probe.call('prepare_workspace_probe', { conversation: first.conversation })
    const args = { id: prepared.id, write_key: prepared.prompt.match(/write_key=([a-f0-9]{48})/)?.[1], answer: `记住了 ${marker}` }
    if (!turn) await probe.reject('return_workspace_probe', args, 'different-session')
    await probe.call('return_workspace_probe', args, 'synthetic-session')
    assert.equal((await probe.call('read_workspace_probe', { id: prepared.id })).reply, args.answer)
  }
})

// Drive the actual shell with fake windows and transferred ports; no Qoder host or model calls.
function shell(appOrigin = 'null') {
  const hostMessages = [], childMessages = [], transfers = [], attempts = [], channels = []
  const listeners = new Map(), frameListeners = new Map(), timers = new Map()
  const parent = { postMessage: (data) => hostMessages.push(data) }
  let childOrigin = workspaceOrigin
  const child = {
    postMessage(data, origin, ports) {
      const message = { data, origin, ports, target: this }
      attempts.push(message)
      // A mismatched targetOrigin never delivers the connection or the transferred port.
      if (origin === childOrigin || origin === '*') transfers.push(message)
    },
  }
  const iframe = {
    contentWindow: child, hidden: true,
    addEventListener: (type, listener) => frameListeners.set(type, listener),
    removeEventListener: (type) => frameListeners.delete(type),
  }
  class MessageChannel {
    constructor() {
      const port = () => ({ onmessage: null, closed: false, close() { this.closed = true } })
      const port1 = this.port1 = port(), port2 = this.port2 = port()
      port1.postMessage = (data) => {
        if (!port1.closed && !port2.closed) childMessages.push({ data, port: port2 })
      }
      port2.postMessage = (data) => {
        if (!port1.closed && !port2.closed) port1.onmessage?.({ data })
      }
      channels.push(this)
    }
  }
  const workspaceStatus = {}
  const element = () => ({
    children: [], listeners: new Map(), textContent: '',
    append(...children) { this.children.push(...children) },
    addEventListener(type, listener) { this.listeners.set(type, listener) },
    remove() {},
    click() { this.listeners.get('click')?.() },
  })
  const nodes = { '#workspace-frame': iframe, '#workspace-status': workspaceStatus, '#ask': { addEventListener() {} } }
  const window = {
    parent, origin: appOrigin, addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
  }
  runInNewContext(appScript, {
    window, MessageChannel, document: { createElement: element, querySelector: (selector) => nodes[selector] ??= element() },
    setTimeout(fn, delay) { const id = Symbol(); timers.set(id, { fn, delay }); return id },
    clearTimeout(id) { timers.delete(id) },
  })
  const receive = (data, source, origin) => listeners.get('message')?.({ source, origin, data })
  const incoming = (message) => receive({ jsonrpc: '2.0', ...message }, parent)
  const reply = (request, result) => incoming({ id: request.id, result })
  const globalChildSend = (message, origin = workspaceOrigin, source = child) => receive(message, source, origin)
  const childSend = (message, port = transfers.at(-1)?.ports[0]) => { assert.ok(port); port.postMessage(message) }
  const load = (origin = workspaceOrigin) => { childOrigin = origin; frameListeners.get('load')?.() }
  const flush = async () => { await new Promise(setImmediate) }
  const tools = (name) => hostMessages.filter((message) => message.method === 'tools/call' && message.params.name === name)
  const sends = () => hostMessages.filter((message) => message.method === 'ui/message')
  const deliveries = (requestId) => childMessages.filter(({ data }) => data.type === 'lw.desktop.delivery' && data.requestId === requestId)
  const mount = async ({ message = true, serverTools = true, path = framePath, origin = workspaceOrigin, openError, conversation,
    canAsk = true, readOnlyReason = '', capability = 'send', reason = '当前桌面入口已就绪。', desktopState,
    navigationSessionId, capabilities = {} } = {}) => {
    incoming({ method: 'ui/notifications/tool-result', params: { structuredContent: {
      mode: 'workspace', workspaceOrigin: origin, canAsk, ...(readOnlyReason ? { readOnlyReason } : {}),
      capability, reason, ...(conversation ? { conversation } : {}), ...(desktopState ? { desktopState } : {}),
      ...(navigationSessionId ? { navigationSessionId } : {}),
    } } })
    assert.equal(tools('open_workspace_frame').length, 0)
    reply(hostMessages[0], { protocolVersion: '2026-01-26', hostCapabilities: { message, serverTools, ...capabilities } })
    await flush()
    const [open] = tools('open_workspace_frame')
    if (!open) return
    assert.deepEqual({ ...open.params.arguments }, {})
    if (openError) incoming({ id: open.id, error: { message: openError } })
    else reply(open, { structuredContent: { path } })
    await flush()
  }
  const ask = (requestId, overrides = {}) => ({ type: 'lw.desktop.ask', requestId, ...scoped, question: '  我该怎么核对？  ', ...overrides })
  return { mount, ask, iframe, load, childMessages, childSend, globalChildSend, transfers, attempts, channels,
    hostMessages, workspaceStatus, nodes, teardown: () => incoming({ method: 'ui/resource-teardown', id: 'teardown' }), tools, sends, deliveries, reply, flush, timers }
}

test('shell hello discloses unbound creation without a pending question or claimed model readiness', async () => {
  const view = shell()
  const reason = '可以开始创建专用会话；首问会先保存，待你在原生确认模型后再投递。'
  await view.mount({ desktopState: { state: 'unbound' }, capability: 'create', reason, capabilities: {
    openLinks: {},
    experimental: {
      'qoder/message': { sessionReceipt: true, background: true, permissionModes: ['acceptEdits', 'auto'] },
      'qoder/chatOpen': { threadApp: true },
    },
  } })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  assert.deepEqual(view.childMessages.map(({ data }) => ({ ...data })), [
    { type: 'lw.desktop.ready', capability: 'create', state: 'unbound', reason },
    { type: 'lw.desktop.state', state: 'unbound', message: reason },
  ])
  assert.equal(view.tools('begin_b1_desktop_creation').length, 0)
  assert.equal(view.sends().length, 0)
  assert.equal(view.workspaceStatus.hidden, true)
})

test('shell transfers only on iframe load and requires hello and asks over the port', async () => {
  const view = shell()
  await view.mount()
  assert.equal(view.iframe.src, `${workspaceOrigin}${framePath}`)
  assert.equal(view.attempts.length, 0)
  assert.equal(view.channels.length, 0)
  view.load()
  assert.equal(view.transfers.length, 1)
  const [connect] = view.transfers
  assert.equal(connect.target, view.iframe.contentWindow)
  assert.equal(connect.origin, workspaceOrigin)
  assert.deepEqual({ ...connect.data }, { type: 'lw.desktop.connect', nonce: frameNonce })
  assert.equal(connect.ports.length, 1)
  assert.equal(connect.ports[0], view.channels[0].port2)
  view.globalChildSend({ type: 'lw.desktop.hello' })
  assert.equal(view.childMessages.length, 0)
  view.childSend(view.ask('too-early'))
  assert.equal(view.deliveries('too-early')[0].data.state, 'rejected')
  view.childSend({ type: 'lw.desktop.hello' })
  assert.equal(view.childMessages.at(-1).data.type, 'lw.desktop.ready')
  assert.equal(view.childMessages.at(-1).port, connect.ports[0])
  assert.equal(view.workspaceStatus.hidden, true)
  assert.equal(view.timers.size, 0)
  view.globalChildSend(view.ask('not-a-port'))
  view.childSend(view.ask('invalid', { question: '    ' }))
  assert.equal(view.deliveries('invalid')[0].data.state, 'rejected')
  assert.equal(view.tools('prepare_b1_fruit_turn').length, 0)
  assert.equal(view.sends().length, 0)
  assert.equal(view.attempts.length, 1)
})

test('shell rotates ports on navigation, pins the origin, and closes on teardown', async () => {
  const view = shell('qoder-app://sandbox')
  await view.mount()
  view.load()
  const [first] = view.channels
  view.childSend({ type: 'lw.desktop.hello' })
  const staleHandler = first.port1.onmessage
  view.childSend(view.ask('pending'))
  const [prepare] = view.tools('prepare_b1_fruit_turn')
  assert.ok(prepare)
  view.load('https://other.example')
  assert.equal(first.port1.closed, true)
  assert.equal(view.attempts.at(-1).origin, workspaceOrigin)
  assert.equal(view.transfers.length, 1)
  const frameTimeout = [...view.timers.values()].find(({ delay }) => delay === 10000)
  assert.ok(frameTimeout)
  frameTimeout.fn()
  assert.match(view.workspaceStatus.textContent, /没有收到 Workspace 连接确认/)
  assert.ok(!view.workspaceStatus.textContent.includes(frameNonce))
  view.load()
  assert.equal(view.channels[1].port1.closed, true)
  assert.equal(view.transfers.length, 2)
  assert.notEqual(view.transfers[1].ports[0], view.transfers[0].ports[0])
  staleHandler({ data: { type: 'lw.desktop.hello' } })
  assert.equal(view.workspaceStatus.hidden, false)
  view.childSend(view.ask('new-before-hello'))
  assert.equal(view.deliveries('new-before-hello')[0].data.message, '桌面投递尚未就绪。')
  view.childSend({ type: 'lw.desktop.hello' })
  assert.equal(view.childMessages.at(-1).data.type, 'lw.desktop.ready')
  assert.equal(view.childMessages.at(-1).port, view.transfers[1].ports[0])
  view.reply(prepare, { isError: true, content: [{ text: '模拟保存失败' }] })
  await view.flush()
  assert.equal(view.deliveries('pending').length, 0)
  assert.equal(view.tools('prepare_b1_fruit_turn').length, 1)
  assert.equal(view.sends().length, 0)
  view.teardown()
  assert.equal(view.channels[2].port1.closed, true)
  view.load()
  assert.equal(view.channels.length, 3)
  assert.equal(view.timers.size, 0)
})

test('shell sends explicit ask once, reports saved then accepted, and passes conversation on follow-up', async () => {
  const view = shell()
  await view.mount()
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  view.childSend(view.ask('first', { prompt: 'ARBITRARY-CHILD-PROMPT', permissionMode: 'auto' }))
  const [first] = view.tools('prepare_b1_fruit_turn')
  const firstArgs = first.params.arguments
  assert.equal(firstArgs.eventId, b1)
  assert.equal(firstArgs.conceptId, fruitId)
  assert.equal(firstArgs.question, '我该怎么核对？')
  assert.equal(firstArgs.requestId, 'first')
  assert.equal(firstArgs.conversation, undefined)
  assert.equal(firstArgs.prompt, undefined)
  assert.equal(view.sends().length, 0)
  view.childSend(view.ask('overlap'))
  assert.equal(view.deliveries('overlap')[0].data.state, 'rejected')
  assert.equal(view.tools('prepare_b1_fruit_turn').length, 1)
  const conversation = crypto.randomUUID(), questionId = crypto.randomUUID(), runId = crypto.randomUUID()
  view.reply(first, { structuredContent: { id: runId, conversation, questionId, prompt: 'prepared-prompt' } })
  await view.flush()
  const [send] = view.sends()
  assert.equal(send.params.role, 'user')
  assert.equal(send.params.content[0].text, 'prepared-prompt')
  assert.deepEqual({ ...send.params._meta['qoder/message'] }, { target: 'active', send: true })
  assert.deepEqual(view.deliveries('first').map(({ data }) => data.state), ['saved'])
  view.childSend(view.ask('overlap-send'))
  view.childSend(view.ask('first'))
  assert.equal(view.deliveries('overlap-send')[0].data.state, 'rejected')
  assert.equal(view.tools('prepare_b1_fruit_turn').length, 1)
  view.reply(send, {})
  await view.flush()
  const [confirmed] = view.tools('update_b1_delivery')
  assert.ok(confirmed)
  assert.deepEqual({ ...confirmed.params.arguments }, { id: runId })
  view.reply(confirmed, { structuredContent: { accepted: true } })
  await view.flush()
  assert.deepEqual(view.deliveries('first').map(({ data }) => data.state), ['saved', 'accepted'])
  assert.ok(view.deliveries('first').every(({ data, port }) => port === view.transfers[0].ports[0]
    && data.questionId === questionId && !('prompt' in data)))
  view.childSend(view.ask('follow-up', { question: '再问一个实际问题' }))
  const second = view.tools('prepare_b1_fruit_turn').at(-1)
  assert.equal(second.params.arguments.conversation, conversation)
  assert.equal(second.params.arguments.question, '再问一个实际问题')
  view.reply(second, { isError: true, content: [{ text: '上一问还没写回。' }] })
  await view.flush()
  assert.equal(view.deliveries('follow-up')[0].data.state, 'rejected')
  assert.equal(view.sends().length, 1)
})

test('shell restores the conversation returned by the thread entrypoint before asking', async () => {
  const view = shell()
  const conversation = crypto.randomUUID()
  await view.mount({ conversation })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  view.childSend(view.ask('reopened'))
  const [prepare] = view.tools('prepare_b1_fruit_turn')
  assert.equal(prepare.params.arguments.conversation, conversation)
  assert.equal(prepare.params.arguments.requestId, 'reopened')
  assert.equal(view.sends().length, 0)
})

test('shell keeps history readable but blocks asks when thread identity is unavailable', async () => {
  const view = shell()
  await view.mount({ canAsk: false, readOnlyReason: '无法验证专用会话；历史仅可阅读。' })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  assert.equal(view.childMessages.at(-1).data.type, 'lw.desktop.unavailable')
  assert.equal(view.childMessages.at(-1).data.message, '无法验证专用会话；历史仅可阅读。')
  assert.equal(view.workspaceStatus.textContent, '无法验证专用会话；历史仅可阅读。')
  view.childSend(view.ask('read-only'))
  assert.equal(view.deliveries('read-only')[0].data.state, 'rejected')
  assert.equal(view.tools('prepare_b1_fruit_turn').length, 0)
  assert.equal(view.sends().length, 0)
})

test('shell reports unconfirmed delivery after timeout without retry or replay', async () => {
  const view = shell()
  await view.mount()
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  view.childSend(view.ask('unknown'))
  const [prepare] = view.tools('prepare_b1_fruit_turn')
  const questionId = crypto.randomUUID()
  view.reply(prepare, { structuredContent: { conversation: crypto.randomUUID(), questionId, prompt: 'prepared-prompt' } })
  await view.flush()
  const messageTimer = [...view.timers.values()].find(({ delay }) => delay === 120000)
  assert.ok(messageTimer)
  messageTimer.fn()
  await view.flush()
  assert.deepEqual(view.deliveries('unknown').map(({ data }) => [data.state, data.questionId]), [['saved', questionId], ['unconfirmed', questionId]])
  view.childSend(view.ask('unknown'))
  await view.flush()
  assert.equal(view.tools('prepare_b1_fruit_turn').length, 1)
  assert.equal(view.sends().length, 1)
})

test('shell creates one neutral dedicated session and opens the exact receipt target before any B1 delivery', async () => {
  const view = shell()
  await view.mount({ desktopState: { state: 'unbound' }, capabilities: {
    openLinks: {},
    experimental: {
      'qoder/message': { sessionReceipt: true, background: true, permissionModes: ['acceptEdits', 'auto'] },
      'qoder/chatOpen': { threadApp: true },
    },
  } })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  const requestId = crypto.randomUUID()
  view.childSend(view.ask(requestId, { question: 'B1-PRIVATE-QUESTION-SENTINEL' }))
  const [begin] = view.tools('begin_b1_desktop_creation')
  assert.ok(begin)
  assert.deepEqual({ ...begin.params.arguments }, { requestId, ...scoped, question: 'B1-PRIVATE-QUESTION-SENTINEL' })
  assert.equal(view.sends().length, 0)
  const conversation = crypto.randomUUID()
  view.reply(begin, { structuredContent: { state: 'creating', conversation, requestId, shouldCreate: true } })
  await view.flush()
  assert.equal(view.sends().length, 1)
  const [creation] = view.sends()
  assert.deepEqual({ ...creation.params._meta['qoder/message'] }, {
    target: 'new', send: true, background: true, permissionMode: 'acceptEdits',
  })
  assert.doesNotMatch(creation.params.content[0].text, /B1|果子|证据|PRIVATE/)
  assert.equal(view.tools('prepare_b1_fruit_turn').length, 0)
  view.reply(creation, { _meta: { 'qoder/message': { sessionId: 'created-session-id' } } })
  await view.flush()
  const [receipt] = view.tools('update_b1_desktop_creation')
  assert.ok(receipt)
  assert.deepEqual({ ...receipt.params.arguments }, { requestId, outcome: 'receipt', sessionId: 'created-session-id' })
  view.reply(receipt, { structuredContent: { state: 'awaiting_model', conversation, sessionId: 'created-session-id' } })
  await view.flush()
  const [link] = view.hostMessages.filter((message) => message.method === 'ui/open-link')
  assert.equal(link.params.url, 'qoder-cn://chat/open?sessionId=created-session-id&threadApp=open_b1_teaching')
  view.reply(link, {})
  await view.flush()
  assert.deepEqual(view.deliveries(requestId).map(({ data }) => data.state), ['creating', 'created'])
  assert.equal(view.tools('prepare_b1_fruit_turn').length, 0)
})

test('shell requires an explicit create grant and never retries a replayed request id', async () => {
  const capabilities = {
    openLinks: {},
    experimental: {
      'qoder/message': { sessionReceipt: true, background: true, permissionModes: ['acceptEdits'] },
      'qoder/chatOpen': { threadApp: true },
    },
  }
  const requestId = crypto.randomUUID()
  for (const grant of [false, undefined]) {
    const view = shell()
    await view.mount({ desktopState: { state: 'unbound' }, capabilities })
    view.load()
    view.childSend({ type: 'lw.desktop.hello' })
    view.childSend(view.ask(requestId))
    const [begin] = view.tools('begin_b1_desktop_creation')
    view.reply(begin, { structuredContent: { state: 'creating', conversation: crypto.randomUUID(), requestId, shouldCreate: grant } })
    await view.flush()
    assert.equal(view.sends().length, 0)
    assert.equal(view.deliveries(requestId)[0].data.state, 'rejected')
  }
  const winner = shell()
  await winner.mount({ desktopState: { state: 'unbound' }, capabilities })
  winner.load()
  winner.childSend({ type: 'lw.desktop.hello' })
  winner.childSend(winner.ask(requestId))
  const [begin] = winner.tools('begin_b1_desktop_creation')
  winner.reply(begin, { structuredContent: { state: 'creating', conversation: crypto.randomUUID(), requestId, shouldCreate: true } })
  await winner.flush()
  assert.equal(winner.sends().length, 1)
})

test('shell rejects a pending first question without explicit native model confirmation', async () => {
  const view = shell()
  const requestId = crypto.randomUUID(), question = '必须明确确认模型后才能投递。'
  await view.mount({ conversation: crypto.randomUUID(), desktopState: { state: 'awaiting_model', requestId, question } })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  view.childSend(view.ask(requestId, { question }))
  assert.equal(view.tools('prepare_b1_fruit_turn').length, 0)
  assert.equal(view.sends().length, 0)
  assert.match(view.deliveries(requestId)[0].data.message, /明确确认/)
})

test('shell does not write a creation placeholder without safe host capabilities', async () => {
  const view = shell()
  await view.mount({ desktopState: { state: 'unbound' }, capabilities: {
    openLinks: {},
    experimental: {
      'qoder/message': { sessionReceipt: false, background: true, permissionModes: ['acceptEdits'] },
      'qoder/chatOpen': { threadApp: true },
    },
  } })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  const [unavailable] = view.childMessages
  assert.equal(unavailable.data.type, 'lw.desktop.unavailable')
  assert.equal(unavailable.data.capability, 'read_only')
  assert.equal(unavailable.data.state, 'unbound')
  assert.match(unavailable.data.reason, /不能创建专用会话/)
  assert.equal(view.workspaceStatus.hidden, false)
  view.childSend(view.ask('missing-receipt'))
  assert.equal(view.tools('begin_b1_desktop_creation').length, 0)
  assert.equal(view.sends().length, 0)
  assert.match(view.deliveries('missing-receipt')[0].data.message, /尚未就绪/)
})

test('shell resumes the persisted first question only after explicit native Hunger G confirmation', async () => {
  const view = shell()
  const requestId = crypto.randomUUID(), question = '后来本机连接器已经验过了，云端还差什么证据？'
  const conversation = crypto.randomUUID()
  await view.mount({ conversation, capability: 'confirm_model',
    reason: '专用会话已创建；请先在 Qoder 原生完成模型选择与确认，再回来投递已保存的首问。',
    desktopState: { state: 'awaiting_model', requestId, question } })
  view.load()
  view.childSend({ type: 'lw.desktop.hello' })
  assert.equal(view.childMessages[0].data.type, 'lw.desktop.ready')
  assert.equal(view.childMessages[0].data.capability, 'confirm_model')
  const state = view.childMessages.find(({ data }) => data.type === 'lw.desktop.state')?.data
  assert.equal(state.state, 'awaiting_model')
  assert.equal(state.requestId, requestId)
  assert.equal(state.question, question)
  assert.ok(!JSON.stringify(state).includes('session'))
  view.childSend(view.ask(requestId, { question, confirmNativeModel: true }))
  const [prepare] = view.tools('prepare_b1_fruit_turn')
  assert.equal(prepare.params.arguments.conversation, conversation)
  assert.equal(prepare.params.arguments.requestId, requestId)
  assert.equal(prepare.params.arguments.confirmNativeModel, true)
  const runId = crypto.randomUUID(), questionId = crypto.randomUUID()
  view.reply(prepare, { structuredContent: { id: runId, conversation, questionId, prompt: 'prepared-prompt' } })
  await view.flush()
  const [send] = view.sends()
  assert.deepEqual({ ...send.params._meta['qoder/message'] }, { target: 'active', send: true })
  view.reply(send, {})
  await view.flush()
  const [confirmed] = view.tools('update_b1_delivery')
  view.reply(confirmed, { structuredContent: { accepted: true } })
  await view.flush()
  assert.deepEqual(view.deliveries(requestId).map(({ data }) => data.state), ['saved', 'accepted'])
})

test('shell keeps capability and loopback gates and does not expose the ticket in errors', async () => {
  const noMessages = shell()
  await noMessages.mount({ message: false })
  noMessages.load()
  noMessages.childSend({ type: 'lw.desktop.hello' })
  assert.equal(noMessages.childMessages[0].data.type, 'lw.desktop.unavailable')
  assert.equal(noMessages.childMessages[0].port, noMessages.transfers[0].ports[0])
  noMessages.childSend(noMessages.ask('cannot-send'))
  assert.equal(noMessages.tools('prepare_b1_fruit_turn').length, 0)
  assert.equal(noMessages.sends().length, 0)
  for (const options of [{ serverTools: false }, { origin: 'http://localhost:8795' }, { origin: 'http://127.0.0.1:65536' }]) {
    const blocked = shell()
    await blocked.mount(options)
    blocked.load()
    assert.equal(blocked.tools('open_workspace_frame').length, 0)
    assert.equal(blocked.iframe.src, undefined)
    assert.equal(blocked.attempts.length, 0)
  }
  for (const options of [{ path: `//elsewhere.invalid${framePath}` }, { openError: `${framePath} ${'x'.repeat(200)}` }]) {
    const blocked = shell()
    await blocked.mount(options)
    blocked.load()
    assert.equal(blocked.iframe.src, undefined)
    assert.equal(blocked.attempts.length, 0)
    const prefix = '无法打开本机 Workspace 桌面页面：'
    assert.ok(blocked.workspaceStatus.textContent.startsWith(prefix))
    assert.ok(blocked.workspaceStatus.textContent.length <= prefix.length + 140)
    assert.ok(!blocked.workspaceStatus.textContent.includes(frameNonce))
  }
})

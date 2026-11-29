import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createFileDb, LOCAL_OWNER } from './file-db.mjs'
import { insertAnswer, insertQuestion, listChat } from './chat-store.mjs'
import { createLocalServer } from './local-server.mjs'
import { submitProjectUpdate } from '../functions/handler.ts'
import { getChatStatus, type ChatStatusInput } from '../src/components/chat-status.ts'

const temp = mkdtempSync(join(tmpdir(), 'lw-chat-test-'))
const file = join(temp, 'test.json')
const cloudFile = join(temp, 'cloud.json')
const db = createFileDb(file)
const server = createLocalServer({ db, port: 0, agents: {} })
const startClient = (name: string) => new Client({ name, version: '0.1.0' })
const local = startClient('lw-chat-local-test')
const cloud = startClient('lw-chat-cloud-test')
const transport = (file: string, base = '') => new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../mcp/server.ts', import.meta.url))],
  env: { ...process.env, LW_LOCAL_DATA_FILE: file, LW_API_BASE: base,
    LW_USER_TOKEN: base ? 'lw-chat-cloud-test-token' : '', LW_WRITE_KEY: '' },
})
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args })
  assert.equal(result.isError, undefined)
  return JSON.parse((result.content as { text: string }[])[0].text)
}
let checks = 0
const check = (ok: boolean, label: string) => { assert.ok(ok, label); checks++; console.log(`PASS ${label}`) }

try {
  const readyThread: ChatStatusInput['thread'] = {
    messages: [], providers: [{ id: 'qoder', name: 'Qoder CN SDK' }],
    agent: { provider: 'qoder', name: 'Qoder CN SDK', model: 'hmodel', busy: false },
  }
  const baseStatus: ChatStatusInput = {
    desktop: false, hostReady: false, hostCapability: '', hostStatus: '正在连接 Qoder 桌面…', thread: readyThread,
    readError: null, models: [{ id: 'hmodel', label: 'HungerG', cost: null }], connectionError: null,
    sending: false, configuring: false, busy: false, waitingForDesktopReply: false,
    unknownDelivery: false, desktopFlow: '', pendingRequestId: '',
  }
  const status = (patch: Partial<ChatStatusInput> = {}) => getChatStatus({ ...baseStatus, ...patch })
  check(status().canSend && status().text.includes('本机 SDK'), '真实本机 SDK 绑定且模型可用时允许发送')
  check(!status({ thread: null }).canSend && status({ thread: null }).tone === 'loading', '问答加载中不显示为缺失')
  check(!status({ thread: null, readError: '读取失败' }).canSend && status({ thread: null, readError: '读取失败' }).text.includes('读取失败'), '问答读取失败显示实际原因')
  check(!status({ thread: { ...readyThread!, agent: null } }).canSend, '有历史但未绑定 Agent 时禁止发送')
  check(!status({ thread: { ...readyThread!, agent: { ...readyThread!.agent!, model: null } } }).canSend, '已绑定但未选模型时禁止发送')
  check(!status({ models: null }).canSend && status({ models: null }).tone === 'loading', '模型目录加载中不误判为不可用')
  check(!status({ models: [{ id: 'other', label: '其他', cost: null }] }).canSend, '所选模型不在当前目录时禁止发送')
  check(!status({ connectionError: 'Qoder 独立接入尚未认证' }).canSend && status({ connectionError: 'Qoder 独立接入尚未认证' }).text.includes('尚未认证'), 'SDK 未认证时显示实际阻断原因')
  check(!status({ desktop: true, hostReady: false, hostStatus: '全局入口历史仅可阅读' }).canSend
    && status({ desktop: true, hostReady: false, hostStatus: '全局入口历史仅可阅读' }).text.includes('历史仅可阅读'), '桌面全局入口即使有历史也不允许发送')
  check(status({ desktop: true, hostReady: true, hostCapability: 'send', hostStatus: '已绑定' }).canSend, '桌面当前线程实际就绪才允许发送')
  check(!status({ desktop: true, hostReady: true, hostStatus: '已连接' }).canSend, '桌面未披露发送能力时失败封闭')
  const createReason = '可以开始创建专用会话；首问会先保存，待你在原生确认模型后再投递。'
  check(status({ desktop: true, hostReady: true, hostCapability: 'create', desktopFlow: 'unbound', hostStatus: createReason }).canSend
    && status({ desktop: true, hostReady: true, hostCapability: 'create', desktopFlow: 'unbound', hostStatus: createReason }).text.includes('创建专用会话'), '无 pending 的 unbound 只允许开始安全创建')
  check(!status({ desktop: true, hostReady: true, hostCapability: 'send', desktopFlow: 'unbound', hostStatus: '可发送' }).canSend, 'unbound 状态不能冒充已绑定发送')
  check(status({ desktop: true, hostReady: true, hostCapability: 'confirm_model', desktopFlow: 'awaiting_model', pendingRequestId: 'request-1', hostStatus: '待确认' }).canSend, '待原生模型确认时只允许确认后投递原首问')
  check(!status({ desktop: true, hostReady: true, hostCapability: 'confirm_model', desktopFlow: 'awaiting_model', hostStatus: '待确认' }).canSend, '缺少原首问请求 ID 时禁止投递')
  check(status({ desktop: true, hostReady: true, hostCapability: 'send_pending', desktopFlow: 'ready_to_send', pendingRequestId: 'request-1', hostStatus: '待投递' }).canSend, 'ready_to_send 只允许投递已有首问')
  check(!status({ desktop: true, hostReady: true, hostCapability: 'send', desktopFlow: 'ready_to_send', pendingRequestId: 'request-1', hostStatus: '待投递' }).canSend, '待投递首问不能按普通发送放行')
  check(!status({ desktop: true, hostReady: true, hostCapability: 'send', waitingForDesktopReply: true }).canSend, '桌面等待写回时禁止重复发送')
  check(!status({ desktop: true, hostReady: true, hostCapability: 'send', unknownDelivery: true }).canSend, '桌面投递未确认时禁止重复发送')
  check(!status({ busy: true }).canSend, '本机 Agent 回答中时禁止并发发送')

  const event = await submitProjectUpdate(db, LOCAL_OWNER, {
    project: 'p', task_id: 'task', run_id: 'run', task_title: '测试事件',
    source_revision: { type: 'git-commit', ref: 'abc' }, agent_report: '测试记录',
    changes: [{ target: 'app', summary: '示例' }], verifications: [{ item: '未执行', status: 'unverified' }],
  }, new Date().toISOString())
  assert.equal(event.status, 'accepted')
  assert.ok(event.event_id)
  const eventId = event.event_id
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}`
  const ask = (question: string, id = eventId, origin = base) => fetch(`${base}/api/ask`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ event_id: id, question }),
  })
  const chat = async () => (await (await fetch(`${base}/api/chat?event_id=${eventId}`)).json()).messages
  check((await ask('问题', crypto.randomUUID())).status === 404, '不存在的事件不能提问')
  check((await ask(' ')).status === 400, '空消息被拒绝')
  check((await ask('字'.repeat(2001))).status === 400, '超过上限的消息被拒绝')
  check((await ask('问题', eventId, 'http://example.invalid')).status === 403, '其他网页来源不能写入本机问答')
  check((await ask('脚本成功了，为什么连接器还没验证？')).status === 409, '未绑定不得调用模型')
  const { id } = await insertQuestion(db, { ownerId: LOCAL_OWNER, eventId, projectId: 'p', text: '脚本成功了，为什么连接器还没验证？' })
  check((await chat())[0]?.answered === false, '旧版手动问题仍可读回')
  check((await listChat(db, { ownerId: 'other', eventId })).length === 0, '其他用户读不到事件问答')
  await assert.rejects(insertAnswer(db, { ownerId: 'other', questionId: id, text: '越权' }), { code: 'question_not_found' })
  check(true, '其他用户不能回答该问题')
  await local.connect(transport(file))
  const pending = await call(local, 'read_learning_questions', { event_id: eventId })
  check(pending.questions.length === 1 && pending.questions[0].id === id, '真实 MCP stdio 按事件读取网页提问')
  const args = { question_id: id, answer: '这条证据只覆盖脚本实际执行的路径。' }
  const replies = await Promise.all([call(local, 'answer_learning_question', args), call(local, 'answer_learning_question', args)])
  check(replies.map((r) => r.status).sort().join() === 'accepted,duplicate' && replies[0].answer_id === replies[1].answer_id, '两次同时回答只保存一条')
  check((await call(local, 'answer_learning_question', { ...args, answer: '不一样的回答' })).error === 'already_answered', '不同回答不能覆盖原回答')
  check((await call(local, 'answer_learning_question', { ...args, question_id: crypto.randomUUID() })).error === 'question_not_found', '不存在的问题不能答复')
  const thread = await chat()
  check(thread.length === 2 && thread[0].answered && thread[1].question_id === id && thread[1].text === args.answer, '网页按顺序读回同一问题及真实 MCP 写回的回答')
  check((await call(local, 'read_learning_questions', {})).questions.length === 0, '已回答的问题不再待答')
  await insertQuestion(db, { ownerId: LOCAL_OWNER, eventId, projectId: 'p', text: '那云端呢？' })
  const followup = await call(local, 'read_learning_questions', { project: 'p' })
  check(followup.questions[0].recent_messages[1].text === args.answer, '追问附同一事件的前文')
  await cloud.connect(transport(cloudFile, 'https://example.invalid'))
  const cloudRoute = await call(cloud, 'get_local_runtime')
  check(cloudRoute.mode === 'cloud' && cloudRoute.api_base === 'https://example.invalid', '测试云配置包含地址和测试令牌且不联网')
  check((await call(cloud, 'read_learning_questions')).error === 'chat_bridge_local_only', '云配置不读取本地问题')
  check((await call(cloud, 'answer_learning_question', args)).error === 'chat_bridge_local_only' && !existsSync(cloudFile), '云配置不写本地回答或创建本地文件')
  const calls: {
    question: string
    history: { role: string; text: string }[]
    record: { title: string; verifications: { item: string; status: string }[] }
    fruit?: { title: string; judgment: string; supporting_notes: string; consequence: string; verification_action: string }
  }[] = []
  let unblock: () => void = () => {}
  const barrier = new Promise<void>((done) => { unblock = done })
  const auto = createLocalServer({ db, port: 0, agents: { example: {
    name: 'test-agent',
    async listModels() { return [{ id: 'test-model', label: 'Test model' }] },
    async answer(context: typeof calls[number], model: string) {
      calls.push(context)
      if (['暂时失败', '果实暂时失败'].includes(context.question)
        && calls.filter((c) => c.question === context.question).length === 1) throw new Error('agent_timeout')
      if (context.question === '新问题') await barrier
      assert.equal(model, 'test-model')
      return { text: `答：${context.question}`, model: 'reported-test-model' }
    },
  } } })
  auto.listen(0, '127.0.0.1')
  try {
    await once(auto, 'listening')
    const autoAddr = auto.address()
    assert.ok(autoAddr && typeof autoAddr !== 'string')
    const origin = `http://127.0.0.1:${autoAddr.port}`
    const post = (route: string, body: Record<string, unknown>) => fetch(`${origin}/api/${route}`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...body }),
    })
    const getChat = (conceptId?: string) => fetch(`${origin}/api/chat?${new URLSearchParams({
      event_id: eventId, ...(conceptId === undefined ? {} : { concept_id: conceptId }),
    })}`)
    const waitFor = async (predicate: (t: { messages: any[]; agent: { busy: boolean } | null }) => boolean, conceptId?: string) => {
      for (let retry = 0; retry < 80; retry++) {
        const response = await getChat(conceptId)
        assert.equal(response.status, 200)
        const state = await response.json()
        if (predicate(state)) return state
        await delay(25)
      }
      throw new Error('agent state did not settle')
    }
    check((await post('project-agent', { provider: 'codex', model: null })).status === 400, '拒绝未注册的 Agent，不作隐式回落')
    check((await post('project-agent', { provider: 'example', model: 'missing' })).status === 400, '拒绝模型目录没有的模型')
    check((await post('project-agent', { provider: 'example', model: 'test-model' })).status === 200, '项目绑定和模型写入持久化')
    const persisted = await waitFor((t) => Boolean(t.agent))
    check(persisted.agent.provider === 'example' && persisted.agent.model === 'test-model', '再次读取得到项目绑定')
    check((await post('ask', { question: '新问题' })).status === 202, '页面提交直接触发配置的 Agent')
    await waitFor((t) => t.agent?.busy === true && t.messages.some((m) => m.text === '新问题' && m.state === 'running'))
    check((await post('ask', { question: '不应入库' })).status === 409, '生成期间拒绝同机并发提交')
    unblock()
    await waitFor((t) => t.agent?.busy === false && t.messages.some((m) => m.text === '答：新问题' && m.source === 'test-agent'))
    check((await post('ask', { question: '那这一步呢？' })).status === 202, '同一事件继续追问')
    await waitFor((t) => t.agent?.busy === false && t.messages.some((m) => m.text === '答：那这一步呢？'))
    check(calls[1].record.title === '测试事件' && calls[1].history[calls[1].history.length - 1]?.text === '答：新问题'
      && !calls[1].history.some((m) => m.text === '那云端呢？'), '追问带同一记录及已完成的前文，不混入未答问题')
    const failed = await (await post('ask', { question: '暂时失败' })).json()
    await waitFor((t) => t.messages.some((m) => m.id === failed.question_id && m.state === 'failed' && m.error === 'agent_timeout'))
    check((await post('chat/retry', { event_id: crypto.randomUUID(), question_id: failed.question_id })).status === 404, '重试不能跨记录')
    check((await post('chat/retry', { question_id: failed.question_id })).status === 202, '失败后可重试原问题')
    const retried = await waitFor((t) => t.agent?.busy === false && t.messages.some((m) => m.question_id === failed.question_id))
    check(retried.messages.filter((m: { text: string }) => m.text === '暂时失败').length === 1, '重试不复制用户问题')

    const outputRef = `event:${eventId}`
    const latestCall = () => calls[calls.length - 1]
    const addFruit = async (title: string, ownerId: string = LOCAL_OWNER, projectId = 'p', ref = outputRef) => {
      const id = crypto.randomUUID()
      const createdAt = '2026-11-01T00:00:00.000Z'
      const concept = await db.from('lw_concepts').insertIfAbsent({
        id, owner_id: ownerId, project_id: projectId, title, created_at: createdAt,
      }, { onConflict: 'id' }).select('id')
      assert.equal(concept.data?.length, 1)
      const application = await db.from('lw_applications').insertIfAbsent({
        id: crypto.randomUUID(), concept_id: id, output_ref: ref, created_at: createdAt, received_at: createdAt,
        judging: `${title}的判断`, evidence: '学习笔记 https://private.invalid/note?token=test',
        consequence: '影响范围', verify_action: '验'.repeat(750),
        sources: [{ title: '非公开来源', url: 'https://private.invalid/source?token=test' }],
      }, { onConflict: 'id' }).select('id')
      assert.equal(application.data?.length, 1)
      return id
    }
    const fruitA = await addFruit('果实甲')
    const fruitB = await addFruit('果实乙')
    const wrongLink = await addFruit('错误关联', LOCAL_OWNER, 'p', `${outputRef}:extra`)
    const wrongOwner = await addFruit('其他账号', 'other')
    const wrongProject = await addFruit('其他项目', LOCAL_OWNER, 'q')
    const unrelated = await db.from('lw_applications').insertIfAbsent({
      id: crypto.randomUUID(), concept_id: fruitA, output_ref: 'event:another',
      judging: '更新但不相关的判断', created_at: '2026-11-02T00:00:00.000Z',
    }, { onConflict: 'id' }).select('id')
    assert.equal(unrelated.data?.length, 1)
    const callsBeforeDenials = calls.length
    for (const conceptId of [wrongLink, wrongOwner, wrongProject, crypto.randomUUID()]) {
      const denied = await post('ask', { question: '错误范围不入库', concept_id: conceptId })
      const deniedRead = await getChat(conceptId)
      assert.equal(denied.status, 404)
      assert.equal((await denied.json()).error, 'concept_not_linked')
      assert.equal(deniedRead.status, 404)
    }
    const invalidAsk = await post('ask', { question: '错误范围不入库', concept_id: 42 })
    const rejectedRows = await db.from('lw_chat').select('id').eq('text', '错误范围不入库')
    check(invalidAsk.status === 400 && (await getChat(' ')).status === 400
      && calls.length === callsBeforeDenials && rejectedRows.data?.length === 0,
      '拒绝无效范围、非精确关联、跨账号及跨项目知识，不保存问题或调用模型')

    const askFruit = async (conceptId: string, question: string) => {
      const response = await post('ask', { concept_id: conceptId, question, fruit: { title: '伪造标题' }, application: { judging: '伪造判断' } })
      assert.equal(response.status, 202)
      return (await response.json()).question_id as string
    }
    const answered = (questionId: string, conceptId?: string) => waitFor(
      (t) => t.agent?.busy === false && t.messages.some((m) => m.role === 'agent' && m.question_id === questionId), conceptId,
    )
    const a1 = await askFruit(fruitA, '甲的第一问')
    await answered(a1, fruitA)
    const aContext = latestCall()!
    check(aContext.fruit?.title === '果实甲' && aContext.fruit.judgment === '果实甲的判断'
      && aContext.fruit.supporting_notes.startsWith('学习笔记') && aContext.fruit.verification_action.length === 700
      && !JSON.stringify(aContext).includes('private.invalid') && !JSON.stringify(aContext).includes('非公开来源')
      && aContext.record.verifications[0].status === 'unverified'
      && aContext.history.length === 0, '果实上下文取精确匹配的库内应用，限制长度，不发送来源链接或继承主线程历史')
    const b1 = await askFruit(fruitB, '乙的第一问')
    const bThread = await answered(b1, fruitB)
    check(latestCall()?.fruit?.title === '果实乙' && latestCall()?.history.length === 0
      && bThread.messages.map((m: { id: string }) => m.id).join() === `${b1},answer:${b1}`, '同一事件的另一果实只有自己的上下文及问答')
    const a2 = await askFruit(fruitA, '甲的第二问')
    const aThread = await answered(a2, fruitA)
    check(latestCall()?.fruit?.title === '果实甲'
      && latestCall()?.history.map((m) => m.text).join() === '甲的第一问,答：甲的第一问'
      && aThread.messages.map((m: { id: string }) => m.id).join() === `${a1},answer:${a1},${a2},answer:${a2}`,
      '果实追问只继承同一果实的已答问答，读取时两条问答均成对返回')

    const otherProvider = await insertQuestion(db, { ownerId: LOCAL_OWNER, eventId, projectId: 'p', conceptId: fruitA, provider: 'other', text: '另一提供方的问题' })
    await insertAnswer(db, { ownerId: LOCAL_OWNER, questionId: otherProvider.id, text: '另一提供方的回答', runtime: { provider: 'other', model: 'other-model' } })
    const fruitFailed = await askFruit(fruitA, '果实暂时失败')
    await waitFor((t) => t.messages.some((m) => m.id === fruitFailed && m.state === 'failed'), fruitA)
    const failureContext = latestCall()!
    const deniedRetry = await post('chat/retry', { concept_id: fruitB, question_id: fruitFailed })
    check(deniedRetry.status === 404 && (await deniedRetry.json()).error === 'question_not_found'
      && (await post('chat/retry', { concept_id: fruitA, question_id: failed.question_id })).status === 404,
      '重试拒绝替换原问题的范围，包括把主线程问题移入果实')
    const update = await db.from('lw_applications').update({ output_ref: 'event:removed', judging: '甲的已更新判断' })
      .eq('concept_id', fruitA).eq('output_ref', outputRef).select('id')
    assert.equal(update.data?.length, 1)
    check((await post('chat/retry', { question_id: fruitFailed })).status === 404, '重试重新校验存储的果实关联')
    const restored = await db.from('lw_applications').update({ output_ref: outputRef })
      .eq('concept_id', fruitA).eq('output_ref', 'event:removed').select('id')
    assert.equal(restored.data?.length, 1)
    check((await post('chat/retry', { question_id: fruitFailed, question: '伪造的重试问题' })).status === 202, '重试可省略果实 ID，从原问题恢复范围')
    const fruitRetried = await answered(fruitFailed, fruitA)
    const retryContext = latestCall()!
    check(retryContext.question === '果实暂时失败' && retryContext.fruit?.judgment === '甲的已更新判断'
      && failureContext.history.map((m) => m.text).join() === '甲的第一问,答：甲的第一问,甲的第二问,答：甲的第二问'
      && JSON.stringify(failureContext.history) === JSON.stringify(retryContext.history)
      && fruitRetried.messages.filter((m: { id: string; question_id: string }) => m.id === fruitFailed || m.question_id === fruitFailed).length === 2
      && (await post('chat/retry', { concept_id: fruitA, question_id: fruitFailed })).status === 200,
      '重试加载最新的存储上下文及同提供方前文，保留原始问题且不重复写入')

    const ordinary = await post('ask', { question: '回到事件主线程' })
    assert.equal(ordinary.status, 202)
    const ordinaryThread = await answered((await ordinary.json()).question_id)
    check(!latestCall()?.fruit && latestCall()?.history.map((m) => m.text).join()
      === '新问题,答：新问题,那这一步呢？,答：那这一步呢？,暂时失败,答：暂时失败'
      && !ordinaryThread.messages.some((m: { id: string; question_id: string }) => [a1, a2, b1, fruitFailed, otherProvider.id].some((fruitId) =>
        m.id === fruitId || m.question_id === fruitId)), '事件主线程读写和模型历史不混入果实问答')
    const manual = await insertQuestion(db, { ownerId: LOCAL_OWNER, eventId, projectId: 'p', text: '人工问题' })
    const manualPending = await call(local, 'read_learning_questions', { event_id: eventId })
    const manualHistory = manualPending.questions.find((q: { id: string }) => q.id === manual.id)?.recent_messages
    check(manualHistory?.at(-1)?.text === '答：回到事件主线程' && !manualHistory.some((m: { text: string }) => /甲的|乙的|果实|另一提供方/.test(m.text)),
      'MCP 手动问题仍可读取，不混入果实前文')
  } finally {
    unblock()
    await new Promise<void>((done) => auto.close(() => done()))
  }
  console.log(`\n${checks} PASS`)
} finally {
  await Promise.all([local.close(), cloud.close()])
  if (server.listening) await new Promise<void>((done) => server.close(() => done()))
  rmSync(temp, { recursive: true, force: true })
}

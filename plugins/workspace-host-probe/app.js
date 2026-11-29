const probeSection = document.querySelector('#probe')
const button = document.querySelector('#ask')
const status = document.querySelector('#status')
const history = document.querySelector('#history')
const workspaceSection = document.querySelector('#workspace')
const workspaceStatus = document.querySelector('#workspace-status')
const iframe = document.querySelector('#workspace-frame')
const pending = new Map()
let sequence = 0
let step = 0
let conversation
let mode
let closed = false
let initialized = false
let serverTools = false
let ready = false
let busy = false
let checkPending
let poll
let lastToolResult
let workspaceOrigin
let workspaceNonce
let frameTimer
let framePort
let childReady = false
let workspaceConversation
let workspaceCanAsk = true
let workspaceReadOnlyReason = ''
let workspaceCapability = ''
let workspaceReason = ''
let hostCapabilities
let workspaceDesktopState
let workspacePendingQuestion
let workspacePendingRequestId
let workspaceNavigationSessionId
let sendPending = false
const creationBootstrap = '这是一个专用问答会话。请只回复“就绪”，不执行工具、不读取或修改文件，也不改任何设置。'
const seenRequestIds = new Set()
const framePathPattern = /^\/desktop\/([a-f0-9]{48})\/$/
const workspaceOriginPattern = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const sessionPattern = /^[a-zA-Z0-9_-]{1,128}$/
const send = (message) => window.parent.postMessage({ jsonrpc: '2.0', ...message }, '*')
const tell = (text) => { status.textContent = text }
const tellWorkspace = (text) => { workspaceStatus.textContent = text; workspaceStatus.hidden = !text }

function request(method, params, timeout = 9000) {
  const id = `workspace-${++sequence}`
  return new Promise((resolve, reject) => {
    if (closed) { reject(new Error('页面已关闭')); return }
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('宿主未确认')) }, timeout)
    pending.set(id, { timer, resolve, reject })
    send({ id, method, params })
  })
}
function receive(event) {
  if (event.source !== window.parent || event.data?.jsonrpc !== '2.0') return
  const { id, method, result, error } = event.data
  if (!method && pending.has(id)) {
    const task = pending.get(id)
    clearTimeout(task.timer)
    pending.delete(id)
    if (error) task.reject(new Error(String(error.message || '宿主拒绝请求').slice(0, 180)))
    else task.resolve(result)
  } else if (method === 'ui/notifications/tool-result') {
    lastToolResult = event.data.params
    if (initialized) applyToolResult(lastToolResult)
  } else if (method === 'ping') send({ id, result: {} })
  else if (method === 'ui/resource-teardown') { send({ id, result: {} }); dispose() }
}
function dispose() {
  closed = true
  clearTimeout(poll)
  clearTimeout(frameTimer)
  iframe.removeEventListener('load', connectWorkspace)
  closeFramePort()
  workspaceNonce = undefined
  window.removeEventListener('message', receive)
  for (const task of pending.values()) { clearTimeout(task.timer); task.reject(new Error('页面已关闭')) }
  pending.clear()
}
async function tool(name, args = {}) {
  const result = await request('tools/call', { name, arguments: args })
  if (result?.isError || !result?.structuredContent) throw new Error(result?.content?.[0]?.text || '连通性测试工具没有返回结果')
  return result.structuredContent
}
function line(label, text, group) {
  const p = document.createElement('p')
  const name = document.createElement('strong')
  name.textContent = `${label}：`
  p.append(name, text)
  group.append(p)
}
function updateProbeControls() {
  button.disabled = !ready || busy || step >= 2
  button.textContent = step === 0 ? '发送首问' : step === 1 ? '在同一会话追问' : '已完成两轮'
}
function showProbe() {
  mode = 'synthetic'
  probeSection.hidden = false
  workspaceSection.hidden = true
  updateProbeControls()
  tell(ready ? '宿主已连接；只有点发送才会提交问题。' : '此视图未声明宿主投递或 MCP 工具能力，无法开始测试。')
}
function applyToolResult(result) {
  if (mode) return
  const data = result?.structuredContent
  if (result?.isError) tellWorkspace(result.content?.[0]?.text || '宿主工具返回失败。')
  else if (data?.mode === 'synthetic') showProbe()
  else if (data?.mode === 'workspace') {
    if (data.conversation !== undefined && !uuidPattern.test(data.conversation ?? '')) {
      tellWorkspace('宿主返回的问答绑定无效；没有打开 Workspace。')
      return
    }
    workspaceConversation = data.conversation
    workspaceCanAsk = data.canAsk !== false
    workspaceReadOnlyReason = workspaceCanAsk ? '' : (typeof data.readOnlyReason === 'string' ? data.readOnlyReason.slice(0, 180) : '当前会话仅可阅读历史。')
    workspaceCapability = typeof data.capability === 'string' ? data.capability.slice(0, 40) : ''
    workspaceReason = typeof data.reason === 'string' ? data.reason.slice(0, 180) : ''
    workspaceDesktopState = data.desktopState && typeof data.desktopState.state === 'string'
      ? data.desktopState.state.slice(0, 40) : undefined
    workspacePendingRequestId = uuidPattern.test(data.desktopState?.requestId ?? '') ? data.desktopState.requestId : undefined
    workspacePendingQuestion = typeof data.desktopState?.question === 'string' && data.desktopState.question.trim()
      && data.desktopState.question.length <= 2000 ? data.desktopState.question : undefined
    workspaceNavigationSessionId = sessionPattern.test(data.navigationSessionId ?? '') ? data.navigationSessionId : undefined
    mode = 'workspace'
    void openWorkspace(data.workspaceOrigin)
    if (workspaceNavigationSessionId) void openCreatedSession(workspaceNavigationSessionId)
  }
}
async function openWorkspace(origin) {
  if (!serverTools) { tellWorkspace('此视图未声明 MCP 工具能力，无法打开本机 Workspace。'); return }
  const port = typeof origin === 'string' && origin.match(workspaceOriginPattern)?.[1]
  if (!port || Number(port) > 65535) { tellWorkspace('本机 Workspace 来源无效。'); return }
  tellWorkspace('正在打开本机 Workspace…')
  try {
    const { path } = await tool('open_workspace_frame')
    if (closed) return
    const nonce = typeof path === 'string' && path.match(framePathPattern)?.[1]
    if (!nonce) throw new Error('无效桌面路径')
    workspaceOrigin = origin
    workspaceNonce = nonce
    waitForWorkspace()
    iframe.addEventListener('load', connectWorkspace)
    iframe.src = `${workspaceOrigin}${path}`
    iframe.hidden = false
  } catch (error) {
    const detail = error instanceof Error ? error.message.replace(/[a-f0-9]{48}/gi, '[已隐藏]').slice(0, 140) : '宿主未提供原因。'
    if (!closed) tellWorkspace(`无法打开本机 Workspace 桌面页面：${detail}`)
  }
}
function canCreateB1Session() {
  const message = hostCapabilities?.experimental?.['qoder/message']
  return Boolean(ready && serverTools && message?.sessionReceipt && message?.background
    && Array.isArray(message.permissionModes) && message.permissionModes.includes('acceptEdits')
    && hostCapabilities?.openLinks && hostCapabilities?.experimental?.['qoder/chatOpen']?.threadApp)
}
async function openCreatedSession(sessionId) {
  if (!hostCapabilities?.openLinks || !hostCapabilities?.experimental?.['qoder/chatOpen']?.threadApp) {
    tellWorkspace('宿主不支持自动打开已创建会话；请在 Qoder 会话列表核对，不要重复创建。')
    return
  }
  try {
    const result = await request('ui/open-link', {
      url: `qoder-cn://chat/open?sessionId=${encodeURIComponent(sessionId)}&threadApp=open_b1_teaching`,
    })
    if (result?.isError) tellWorkspace('宿主没有打开已创建会话；请核对会话列表，不要重复创建。')
  } catch {
    tellWorkspace('无法确认是否打开已创建会话；请核对宿主，不要重复创建或重发。')
  }
}
function waitForWorkspace() {
  clearTimeout(frameTimer)
  tellWorkspace('正在打开本机 Workspace…')
  frameTimer = setTimeout(() => tellWorkspace('没有收到 Workspace 连接确认；请检查本机 Workspace 是否可从桌面视图打开。'), 10000)
}
function closeFramePort() {
  if (framePort) {
    framePort.onmessage = null
    framePort.close()
    framePort = undefined
  }
  childReady = false
}
function connectWorkspace() {
  if (closed || !workspaceNonce) return
  closeFramePort()
  waitForWorkspace()
  const child = iframe.contentWindow
  if (!child) return
  let channel
  try {
    channel = new MessageChannel()
    const { port1, port2 } = channel
    framePort = port1
    port1.onmessage = ({ data }) => {
      if (!closed && port1 === framePort) void receiveWorkspace(port1, data)
    }
    // The parent may have an opaque origin. Only the pinned child can receive this port.
    child.postMessage({ type: 'lw.desktop.connect', nonce: workspaceNonce }, workspaceOrigin, [port2])
  } catch {
    channel?.port2.close()
    closeFramePort()
    clearTimeout(frameTimer)
    tellWorkspace('无法建立 Workspace 桌面连接。')
  }
}
function postToWorkspace(port, data) {
  if (!closed && port === framePort) port.postMessage(data)
}
async function receiveWorkspace(port, data) {
  if (data?.type === 'lw.desktop.hello') {
    clearTimeout(frameTimer)
    const desktopState = workspaceDesktopState || ''
    const creationBlocked = desktopState === 'unbound' && !canCreateB1Session()
    const unavailableReason = !ready ? '此视图未声明宿主投递能力，不能发送桌面问答。'
      : !workspaceCanAsk ? workspaceReadOnlyReason || '当前会话仅可阅读历史。'
        : creationBlocked ? '宿主未声明安全创建回执、后台保留、原生询问和准确跳转能力；不能创建专用会话，也不会发送 B1 问题。'
          : ''
    childReady = ready && workspaceCanAsk && !creationBlocked
    const capability = childReady ? workspaceCapability || (desktopState === 'unbound' ? 'create' : 'send') : 'read_only'
    const reason = childReady ? workspaceReason || '当前桌面入口已就绪。' : unavailableReason
    const pending = workspacePendingRequestId && workspacePendingQuestion
      ? { requestId: workspacePendingRequestId, question: workspacePendingQuestion } : {}
    tellWorkspace(childReady ? '' : unavailableReason)
    postToWorkspace(port, childReady
      ? { type: 'lw.desktop.ready', capability, state: desktopState, reason, ...pending }
      : { type: 'lw.desktop.unavailable', capability, state: desktopState, reason, message: unavailableReason })
    if (childReady && ['awaiting_model', 'ready_to_send', 'unbound'].includes(desktopState)) {
      postToWorkspace(port, {
        type: 'lw.desktop.state', state: desktopState, ...pending,
        message: workspaceReason || (desktopState === 'awaiting_model'
          ? '专用会话已创建。请先在 Qoder 原生完成模型选择与确认，再回来投递这一条首问。'
          : desktopState === 'unbound'
            ? '可以开始创建专用会话；首问会先保存，不会自动重发。'
            : '现在只投递这一条待发首问。'),
      })
    }
  } else if (data?.type === 'lw.desktop.inspect') {
    void inspectDesktop(port)
  } else if (data?.type === 'lw.desktop.recover') {
    await recoverDesktop(port, data)
  } else if (data?.type === 'lw.desktop.recovery') renderDesktopRecovery(data)
  else if (data?.type === 'lw.desktop.unavailable' && ['creating', 'creating_unknown', 'save_unknown', 'delivery_unknown'].includes(workspaceDesktopState)) {
    renderDesktopRecovery({ inspection: { state: workspaceDesktopState, suggested_actions: [] } })
  }
  else if (data?.type === 'lw.desktop.ask') void askWorkspace(port, data)
}
async function inspectDesktop(port) {
  if (!workspaceConversation) return
  try {
    const result = await tool('inspect_b1_desktop_state', { conversation: workspaceConversation })
    postToWorkspace(port, { type: 'lw.desktop.recovery', inspection: result })
  } catch (error) {
    postToWorkspace(port, { type: 'lw.desktop.recovery', error: error instanceof Error ? error.message : '状态核对失败。' })
  }
}
async function recoverDesktop(port, data) {
  const action = ['mark_creation_unknown', 'bind_found_session', 'confirm_not_created', 'abandon_saved_question', 'abandon_wait'].includes(data?.action) ? data.action : null
  if (!action || !workspaceConversation || data?.confirmUserCheckedHost !== true) return
  if (action === 'bind_found_session' && !sessionPattern.test(data?.sessionId ?? '')) {
    postToWorkspace(port, { type: 'lw.desktop.recovery', error: '请填写已在宿主找到的有效新会话 ID。' })
    return
  }
  try {
    const result = await tool('recover_b1_desktop_state', {
      conversation: workspaceConversation, action, confirmUserCheckedHost: true,
      ...(action === 'bind_found_session' ? { sessionId: data.sessionId } : {}),
    })
    postToWorkspace(port, { type: 'lw.desktop.recovery', recovered: result, inspection: result })
  } catch (error) {
    postToWorkspace(port, { type: 'lw.desktop.recovery', error: error instanceof Error ? error.message : '恢复未确认，请重新核对。' })
  }
}
function renderDesktopRecovery(data) {
  const group = document.createElement('div')
  const message = document.createElement('p')
  message.textContent = data.error || (data.recovered ? '恢复已记录。请重新打开入口核对；本页不会自动重发。'
    : '请先在 Qoder 宿主核对创建、保存和投递，再选择操作。')
  const inspect = document.createElement('button')
  inspect.type = 'button'
  inspect.textContent = '核对桌面状态'
  inspect.addEventListener('click', () => postToWorkspace(framePort, { type: 'lw.desktop.inspect' }))
  group.append(message, inspect)
  if (data.inspection?.suggested_actions?.includes('mark_creation_unknown')) {
    const markUnknown = document.createElement('button')
    markUnknown.type = 'button'
    markUnknown.textContent = '我已核对：标记创建结果未知'
    markUnknown.addEventListener('click', () => postToWorkspace(framePort, {
      type: 'lw.desktop.recover', action: 'mark_creation_unknown', confirmUserCheckedHost: true,
    }))
    group.append(markUnknown)
  }
  if (data.inspection?.suggested_actions?.includes('bind_found_session')) {
    const input = document.createElement('input')
    input.placeholder = '已找到的新会话 ID'
    const bind = document.createElement('button')
    bind.type = 'button'
    bind.textContent = '我已核对：绑定新会话'
    bind.addEventListener('click', () => postToWorkspace(framePort, {
      type: 'lw.desktop.recover', action: 'bind_found_session', sessionId: input.value.trim(), confirmUserCheckedHost: true,
    }))
    const absent = document.createElement('button')
    absent.type = 'button'
    absent.textContent = '我已核对：宿主确认未创建'
    absent.addEventListener('click', () => postToWorkspace(framePort, {
      type: 'lw.desktop.recover', action: 'confirm_not_created', confirmUserCheckedHost: true,
    }))
    group.append(input, bind, absent)
  }
  for (const [action, label] of [['abandon_saved_question', '我已核对：废弃未投递旧问题'], ['abandon_wait', '我已核对：放弃等待旧回答']]) {
    if (!data.inspection?.suggested_actions?.includes(action)) continue
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.addEventListener('click', () => postToWorkspace(framePort, { type: 'lw.desktop.recover', action, confirmUserCheckedHost: true }))
    group.append(button)
  }
  group.id = 'desktop-recovery'
  document.querySelector('#desktop-recovery')?.remove?.()
  document.querySelector('#workspace')?.append?.(group)
}
async function askWorkspace(port, { requestId, eventId, conceptId, question, confirmNativeModel }) {
  if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 128 || seenRequestIds.has(requestId)) return
  seenRequestIds.add(requestId)
  let questionId
  const delivery = (state, message) => postToWorkspace(port, {
    type: 'lw.desktop.delivery', requestId, state, ...(questionId ? { questionId } : {}), ...(message ? { message } : {}),
  })
  if (!workspaceCanAsk) { delivery('rejected', workspaceReadOnlyReason || '当前会话仅可阅读历史。'); return }
  if (!childReady || closed) { delivery('rejected', '桌面投递尚未就绪。'); return }
  if (sendPending) { delivery('rejected', '上一问仍在投递；不会发送重叠请求。'); return }
  const text = typeof question === 'string' ? question.trim() : ''
  if (typeof eventId !== 'string' || !uuidPattern.test(eventId) || typeof conceptId !== 'string' || !uuidPattern.test(conceptId)
    || !text || text.length > 2000) {
    delivery('rejected', '问题或果子范围无效。')
    return
  }
  if (workspaceDesktopState === 'creating' || workspaceDesktopState === 'creating_unknown'
    || workspaceDesktopState === 'delivery_unknown' || workspaceDesktopState === 'save_unknown') {
    delivery('rejected', workspaceReadOnlyReason || '创建或投递状态尚未确认；不能重建或重发。')
    return
  }
  if (workspaceDesktopState === 'unbound') {
    if (!canCreateB1Session()) {
      delivery('rejected', '宿主未声明安全创建回执、后台保留、原生询问和准确跳转能力；没有创建占位，也没有发送 B1 问题。')
      return
    }
    sendPending = true
    try {
      const began = await tool('begin_b1_desktop_creation', { requestId, eventId, conceptId, question: text })
      if (began?.shouldCreate !== true || !uuidPattern.test(began?.conversation ?? '')) {
        delivery('rejected', '本次创建没有取得唯一宿主投递许可；不会发送，也不会自动重试。')
        return
      }
      workspaceConversation = began.conversation
      delivery('creating', '正在创建一条独立专用会话；B1 问题尚未投递。')
      let receipt
      try {
        receipt = await request('ui/message', {
          role: 'user', content: [{ type: 'text', text: creationBootstrap }],
          _meta: { 'qoder/message': { target: 'new', send: true, background: true, permissionMode: 'acceptEdits' } },
        }, 120000)
      } catch {
        await tool('update_b1_desktop_creation', { requestId, outcome: 'unknown' }).catch(() => {})
        delivery('unconfirmed', '无法确认专用会话是否创建；请核对宿主，不能重建或重发。')
        return
      }
      const createdSessionId = receipt?._meta?.['qoder/message']?.sessionId
      if (receipt?.isError || !sessionPattern.test(createdSessionId ?? '')) {
        await tool('update_b1_desktop_creation', { requestId, outcome: 'unknown' }).catch(() => {})
        delivery('unconfirmed', '宿主没有返回可信新会话回执；创建结果已锁定，不能重建或重发。')
        return
      }
      try {
        await tool('update_b1_desktop_creation', { requestId, outcome: 'receipt', sessionId: createdSessionId })
      } catch {
        await tool('update_b1_desktop_creation', { requestId, outcome: 'unknown' }).catch(() => {})
        delivery('unconfirmed', '新会话回执未能持久保存；没有投递 B1 问题，也不能重建。')
        return
      }
      workspaceNavigationSessionId = createdSessionId
      delivery('created', '专用会话已创建并保存回执，正在打开；B1 问题仍待你确认原生 Hunger G 后投递。')
      await openCreatedSession(createdSessionId)
    } catch {
      delivery('unconfirmed', '无法确认创建结果；没有投递 B1 问题，也不会重试。')
    } finally {
      sendPending = false
    }
    return
  }
  if (workspaceDesktopState === 'awaiting_model' || workspaceDesktopState === 'ready_to_send') {
    if (requestId !== workspacePendingRequestId || text !== workspacePendingQuestion?.trim() || !workspaceConversation) {
      delivery('rejected', '待投递问题与持久化创建意图不一致；不会覆盖或重发。')
      return
    }
    if (workspaceDesktopState === 'awaiting_model' && confirmNativeModel !== true) {
      delivery('rejected', '请先在新会话原生选择 Hunger G，并从当前卡片明确确认后继续。')
      return
    }
    confirmNativeModel = workspaceDesktopState === 'awaiting_model'
  }
  sendPending = true
  try {
    const result = await request('tools/call', { name: 'prepare_b1_fruit_turn', arguments: {
      requestId, eventId, conceptId, question: text, ...(workspaceConversation ? { conversation: workspaceConversation } : {}),
      ...(confirmNativeModel ? { confirmNativeModel: true } : {}),
    } })
    if (closed) return
    if (result?.isError) {
      delivery('rejected', result.content?.[0]?.text || '本机未能整理此果子的问题。')
      return
    }
    const prepared = result?.structuredContent
    if (!uuidPattern.test(prepared?.questionId ?? '') || !uuidPattern.test(prepared?.conversation ?? '')
      || typeof prepared?.prompt !== 'string' || !prepared.prompt) {
      delivery('unconfirmed', '本机保存状态未确认；没有投递到会话。请先核对果子问答。')
      return
    }
    questionId = prepared.questionId
    workspaceConversation = prepared.conversation
    delivery('saved')
    const receipt = await request('ui/message', {
      role: 'user', content: [{ type: 'text', text: prepared.prompt }],
      _meta: { 'qoder/message': { target: 'active', send: true } },
    }, 120000)
    if (receipt?.isError || !receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
      delivery('unconfirmed', '宿主拒绝或未确认本次投递；已保存原问题，不会重发。')
      return
    }
    try {
      await tool('update_b1_delivery', { id: prepared.id })
      delivery('accepted')
    } catch {
      delivery('unconfirmed', '宿主已返回投递结果，但持久确认未完成；请核对原问题，不会重发。')
    }
  } catch {
    delivery('unconfirmed', questionId ? '无法确认投递；请检查当前 Qoder 会话，不会重发。'
      : '无法确认问题是否保存；没有投递到会话，也不会重试。')
  } finally {
    sendPending = false
  }
}
async function observe(id, group, deadline) {
  if (closed) return
  let state
  try { state = await tool('read_workspace_probe', { id }) }
  catch { tell('暂未读到回传状态；页面将继续对账，不会重发。') }
  if (closed) return
  if (state?.reply) {
    line('Qoder 写回', state.reply, group)
    line('运行证据', `会话 ${state.session}; 模型 ${state.model || '宿主未在 MCP 回传中披露'}`, group)
    step += 1
    checkPending = undefined
    busy = false
    updateProbeControls()
    tell(step === 1 ? '已收到首答，可在这里追问。' : '已收到两轮 MCP 写回；仍需与宿主运行记录核对模型。')
    return
  }
  if (Date.now() < deadline) poll = setTimeout(() => void observe(id, group, deadline), 1200)
  else {
    busy = false
    checkPending = () => observe(id, group, Date.now() + 30_000)
    updateProbeControls()
    button.textContent = '检查本轮回传'
    tell('没有收到 MCP 回传。可以检查原问题的回传状态，不会再次投递。')
  }
}
async function ask() {
  if (mode !== 'synthetic' || !ready || busy || step >= 2) return
  busy = true
  button.disabled = true
  if (checkPending) {
    tell('正在检查本轮回传，不会再次投递…')
    await checkPending()
    return
  }
  let prepared
  try { prepared = await tool('prepare_workspace_probe', { ...(conversation ? { conversation } : {}) }) }
  catch (error) { tell(`尚未发给宿主：${error.message}`); busy = false; button.disabled = false; return }
  conversation = prepared.conversation
  const group = document.createElement('li')
  line('你', prepared.question, group)
  history.append(group)
  tell('等待宿主接收…')
  try {
    await request('ui/message', {
      role: 'user', content: [{ type: 'text', text: prepared.prompt }],
      _meta: { 'qoder/message': { target: 'active', send: true } },
    }, 120000)
    tell('宿主已接收，正在等 MCP 回传，不是答复完成。')
  } catch (error) {
    tell(`投递未确认：${error.message}。只检查回传，不自动重发。`)
  }
  void observe(prepared.id, group, Date.now() + 90_000)
}
window.addEventListener('message', receive)
window.addEventListener('pagehide', dispose, { once: true })
button.addEventListener('click', () => void ask())
if (window.parent === window) {
  tellWorkspace('请从 Qoder 打开此插件页。')
} else request('ui/initialize', {
  protocolVersion: '2026-01-26',
  appInfo: { name: 'workspace-host-probe', version: '0.2.0' },
  appCapabilities: { availableDisplayModes: ['fullscreen'] },
}).then((result) => {
  if (closed) return
  send({ method: 'ui/notifications/initialized', params: {} })
  initialized = true
  serverTools = Boolean(result?.protocolVersion === '2026-01-26' && result?.hostCapabilities?.serverTools)
  hostCapabilities = result?.hostCapabilities
  ready = Boolean(serverTools && hostCapabilities?.message)
  if (lastToolResult) applyToolResult(lastToolResult)
}).catch((error) => {
  if (!closed) tellWorkspace(`无法初始化宿主：${error.message}`)
})

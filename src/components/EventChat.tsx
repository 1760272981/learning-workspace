import { useState, useEffect, useRef, useCallback, useId } from 'react'
import { CloudError, askQuestion, bindProjectAgent, fetchAgentModels, fetchChat, retryQuestion, type AgentModel, type ChatThread } from '../api'
import { B1CitationText, B1_DESKTOP_PROVIDER, B1_EVENT_ID } from './B1Evidence'
import { B1_FRUIT_ID } from './b1-identity'
import { getChatStatus } from './chat-status'

const failures: Record<string, string> = {
  agent_unavailable: '本机 Agent 无法启动，请检查配置。',
  agent_timeout: 'Agent 没有在规定时间内返回。',
  agent_auth_required: 'Qoder 独立接入尚未认证，请完成登录后重试。',
  agent_network: 'Qoder 无法连接模型服务。',
  agent_rate_limited: '模型服务限流，请稍后重试。',
  agent_billing: '该账号的额度不足或无法使用所选模型。',
  agent_failed: 'Agent 未返回有效答复，请检查登录和网络后重试。',
}

const desktopTicket = /^\/desktop\/([a-f0-9]{48})\//.exec(window.location.pathname)?.[1]
let desktopPort: MessagePort | null = null
const desktopConnections = new Set<(port: MessagePort) => void>()
if (desktopTicket && window.parent !== window) {
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.data?.type !== 'lw.desktop.connect'
      || event.data.nonce !== desktopTicket || event.ports.length !== 1) return
    desktopPort?.close()
    desktopPort = event.ports[0]
    desktopPort.start()
    if (!desktopConnections.size) desktopPort.postMessage({ type: 'lw.desktop.hello' })
    for (const connect of desktopConnections) connect(desktopPort)
  })
}

export function EventChat({ eventId, conceptId, desktopFruit = false, open: controlledOpen, onOpenChange, connectorAvailable = false }: {
  eventId: string
  conceptId?: string
  desktopFruit?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  connectorAvailable?: boolean
}) {
  const fieldId = useId()
  const [internalOpen, setInternalOpen] = useState(() => new URLSearchParams(window.location.search).get('ask') === '1')
  const open = controlledOpen ?? internalOpen
  const setOpen = (value: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(value)
    onOpenChange?.(value)
  }
  const toggleOpen = () => setOpen(!open)
  const [thread, setThread] = useState<ChatThread | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const [models, setModels] = useState<AgentModel[] | null>(null)
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const [configuring, setConfiguring] = useState(false)
  const desktop = Boolean(desktopTicket && desktopFruit && conceptId === B1_FRUIT_ID && eventId === B1_EVENT_ID)
  const [hostReady, setHostReady] = useState(false)
  const [hostCapability, setHostCapability] = useState('')
  const [hostStatus, setHostStatus] = useState('正在连接 Qoder 桌面…')
  const [desktopFlow, setDesktopFlow] = useState('')
  const [pendingRequestId, setPendingRequestId] = useState('')
  const [unknownDelivery, setUnknownDelivery] = useState(false)
  const portRef = useRef<MessagePort | null>(null)
  const delivery = useRef<{ id: string; timer: number } | null>(null)
  const seqRef = useRef(0)
  const logRef = useRef<HTMLOListElement>(null)
  const messages = thread?.messages ?? []
  const desktopThread = eventId === B1_EVENT_ID && messages.some((message) =>
    message.role === 'agent' && message.provider === B1_DESKTOP_PROVIDER)
  const messageCount = messages.length
  useEffect(() => {
    if (open && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [messageCount, open])

  const refresh = useCallback(async () => {
    const seq = ++seqRef.current
    try {
      const result = await fetchChat(eventId, conceptId)
      if (seq !== seqRef.current) return
      setThread(result)
      setReadError(null)
    } catch (cause) {
      if (seq === seqRef.current) setReadError(cause instanceof CloudError ? cause.message : '读取问答失败')
    }
  }, [eventId, conceptId])

  useEffect(() => {
    if (!desktop) return
    const unavailable = '果子页面未连到 Qoder 桌面宿主。请从 Qoder 的 Workspace 入口打开。'
    const connectionTimer = window.setTimeout(() => setHostStatus(unavailable), 8000)
    const receive = (event: MessageEvent) => {
      const data = event.data
      if (data?.type === 'lw.desktop.ready' || data?.type === 'lw.desktop.unavailable') {
        window.clearTimeout(connectionTimer)
        const state = typeof data.state === 'string' ? data.state.slice(0, 40) : ''
        const requestId = typeof data.requestId === 'string' && data.requestId.length <= 128 ? data.requestId : ''
        const question = typeof data.question === 'string' && data.question.length <= 2000 ? data.question : ''
        setHostReady(data.type === 'lw.desktop.ready')
        setHostCapability(typeof data.capability === 'string' ? data.capability.slice(0, 40) : data.type === 'lw.desktop.ready' ? '' : 'read_only')
        setHostStatus(data.type === 'lw.desktop.ready'
          ? typeof data.reason === 'string' && data.reason ? data.reason.slice(0, 180) : '当前桌面入口已就绪。'
          : typeof data.message === 'string' && data.message ? data.message.slice(0, 180) : unavailable)
        if (state) setDesktopFlow(state)
        if (requestId) setPendingRequestId(requestId)
        if (question) setDraft(question)
        return
      }
      if (data?.type === 'lw.desktop.state') {
        const state = typeof data.state === 'string' ? data.state.slice(0, 40) : ''
        const question = typeof data.question === 'string' && data.question.length <= 2000 ? data.question : ''
        const requestId = typeof data.requestId === 'string' && data.requestId.length <= 128 ? data.requestId : ''
        setDesktopFlow(state)
        setPendingRequestId(requestId)
        if (question) setDraft(question)
        setSending(false)
        if (typeof data.capability === 'string') setHostCapability(data.capability.slice(0, 40))
        setHostStatus(typeof data.message === 'string' && data.message ? data.message.slice(0, 180) : '请核对专用会话状态。')
        void refresh()
        return
      }
      if (data?.type !== 'lw.desktop.delivery' || !delivery.current || data.requestId !== delivery.current.id) return
      if (data.state === 'creating' || data.state === 'created') {
        setDesktopFlow(data.state)
        setSending(true)
        setHostStatus(typeof data.message === 'string' && data.message ? data.message.slice(0, 180) : '正在创建专用会话。')
        if (data.state === 'created') setDraft('')
        return
      }
      if (data.state === 'saved' || data.state === 'accepted') {
        setDraft('')
        setDesktopFlow('')
      }
      if (data.state === 'saved') {
        setHostStatus('问题已保存，正在等待 Qoder 接收或授权。')
        void refresh()
        return
      }
      window.clearTimeout(delivery.current.timer)
      delivery.current = null
      setSending(false)
      setDesktopFlow('')
      setUnknownDelivery(data.state === 'unconfirmed')
      setHostStatus(data.state === 'accepted' ? 'Qoder 已接收，正在等待回答写回。'
        : data.state === 'rejected' ? '问题未交给 Qoder。' : '发送结果未确认，请查看原问题，不要重复发送。')
      if (data.state !== 'accepted' && typeof data.message === 'string') setSendError(data.message.slice(0, 250))
      void refresh()
    }
    const connect = (port: MessagePort) => {
      portRef.current?.removeEventListener('message', receive)
      portRef.current = port
      setHostReady(false)
      setHostCapability('')
      setDesktopFlow('')
      setPendingRequestId('')
      port.addEventListener('message', receive)
      port.postMessage({ type: 'lw.desktop.hello' })
    }
    desktopConnections.add(connect)
    if (desktopPort) connect(desktopPort)
    return () => {
      desktopConnections.delete(connect)
      portRef.current?.removeEventListener('message', receive)
      portRef.current = null
      window.clearTimeout(connectionTimer)
      if (delivery.current) window.clearTimeout(delivery.current.timer)
      delivery.current = null
    }
  }, [desktop, refresh])

  const busy = !desktop && (thread?.agent?.busy ?? false)
  const waitingForDesktopReply = messages.some((message) =>
    message.role === 'user' && !message.answered && message.provider === B1_DESKTOP_PROVIDER
    && message.state !== 'abandoned' && message.delivery_state !== 'abandoned')
  useEffect(() => {
    if (open || conceptId) void refresh()
    return () => { seqRef.current += 1 }
  }, [open, conceptId, refresh])

  useEffect(() => {
    if (!open || (!busy && !waitingForDesktopReply)) return
    const timer = setInterval(() => { void refresh() }, 2400)
    return () => clearInterval(timer)
  }, [open, busy, waitingForDesktopReply, refresh])

  const provider = thread?.agent?.provider
  const selectedModel = thread?.agent?.model
  const loadModels = useCallback(async (live = false) => {
    setConnectionError(null)
    try { setModels(await fetchAgentModels(eventId, live)) }
    catch (error) {
      setModels([])
      setConnectionError(error instanceof Error ? error.message : '读取模型失败')
    }
  }, [eventId])
  useEffect(() => {
    if ((open || conceptId) && provider && !desktop) void loadModels()
  }, [open, conceptId, provider, desktop, loadModels])
  const saveBinding = async (key: string, model: string | null) => {
    setConfiguring(true)
    setSendError(null)
    try { await bindProjectAgent(eventId, key, model); await refresh() }
    catch (error) { setSendError(error instanceof Error ? error.message : '保存绑定失败') }
    finally { setConfiguring(false) }
  }
  const chatStatus = getChatStatus({
    desktop, hostReady, hostCapability, hostStatus, thread, readError, models, connectionError,
    sending, configuring, busy, waitingForDesktopReply, unknownDelivery, desktopFlow, pendingRequestId,
  })
  const canSend = chatStatus.canSend
  const sendToDesktop = (question: string, options: { requestId?: string; confirmNativeModel?: boolean } = {}) => {
    const port = portRef.current
    if (!conceptId || !port || delivery.current) return
    const id = options.requestId || crypto.randomUUID()
    delivery.current = { id, timer: window.setTimeout(() => {
      delivery.current = null
      setSending(false)
      setDesktopFlow('')
      setUnknownDelivery(true)
      setHostStatus('投递或回传状态未确认，请刷新原问题，不要重复发送。')
      void refresh()
    }, 140000) }
    setSending(true)
    setSendError(null)
    setHostStatus(options.confirmNativeModel ? '已记录你的原生模型确认，正在投递这一条首问…'
      : desktopFlow === 'unbound' ? options.requestId
        ? '正在按原意图重新创建专用会话；不会自动重发。'
        : '正在创建专用会话并保存首问；尚未投递。'
        : '正在把当前问题交给 Qoder 桌面…')
    port.postMessage({ type: 'lw.desktop.ask', requestId: id, eventId, conceptId, question,
      ...(options.confirmNativeModel ? { confirmNativeModel: true } : {}) })
  }
  const send = async (questionId?: string) => {
    const text = draft.trim()
    if (!canSend || (!questionId && !text)) return
    if (desktop) {
      if (!questionId) {
        const restartCreation = desktopFlow === 'unbound' && Boolean(pendingRequestId)
        const resume = desktopFlow === 'awaiting_model' || desktopFlow === 'ready_to_send'
        sendToDesktop(text, restartCreation ? { requestId: pendingRequestId }
          : resume ? { requestId: pendingRequestId, confirmNativeModel: desktopFlow === 'awaiting_model' } : {})
      }
      return
    }
    setSending(true)
    setSendError(null)
    try {
      if (questionId) await retryQuestion(eventId, questionId, conceptId)
      else {
        await askQuestion(eventId, text, conceptId)
        setDraft('')
      }
    } catch (cause) {
      setSendError(cause instanceof CloudError ? cause.message : '无法确认发送结果，请查看问答记录。')
    } finally {
      await refresh()
      setSending(false)
    }
  }

  const questions = messages.filter((m) => m.role === 'user')
  const answers = new Map(messages.filter((m) => m.role === 'agent').map((m) => [m.question_id, m]))
  const isFollowup = messages.some((m) => m.role === 'agent' && (desktop ? m.provider === B1_DESKTOP_PROVIDER : m.provider !== B1_DESKTOP_PROVIDER))

  return (
    <section className="mt-3 rounded-xl border border-leaf-200 bg-white/80" aria-label={conceptId ? '果子问答' : '项目记录问答'}>
      <button type="button" onClick={toggleOpen} aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-semibold text-leaf-800">
        <span>{conceptId ? '这颗果子的问答' : '项目记录问答'}</span>
        <span className="text-xs font-normal text-leaf-700">{open ? '收起' : conceptId ? '查看状态' : '展开'}</span>
      </button>
      {!open && conceptId && (
        <div className="px-3 pb-3 text-xs leading-relaxed">
          <p role="status" className={chatStatus.tone === 'blocked' ? 'text-slate-700' : chatStatus.tone === 'ready' ? 'text-leaf-800' : 'text-leaf-700'}>{chatStatus.text}</p>
          {messages.length > 0 && <p className="mt-1 text-leaf-700">已有问答历史可阅读；历史存在不代表当前可以发新问题。</p>}
          {readError && <button type="button" onClick={() => void refresh()} className="mt-1 text-leaf-800 underline underline-offset-2">刷新记录</button>}
        </div>
      )}
      {open && (
        <div className="px-3 pb-3">
          {thread ? (
            <>
            <p className="mb-2 text-xs leading-relaxed text-leaf-800" role="status">{chatStatus.text}</p>
            {!conceptId && <p className="mb-2 text-xs leading-relaxed text-leaf-700">这里问的是整条项目记录，不是某颗果子的专属问答；没有自身关联学习点时，也不会借用其他果子的上下文。</p>}
            {messages.length > 0 && <p className="mb-2 text-xs leading-relaxed text-leaf-700">已保存历史保留当时表述；当前能否发新问题以上方状态和项目记录为准。</p>}
            {desktop ? <details className="rounded-xl bg-leaf-50 px-3 py-2 text-xs leading-relaxed text-leaf-800">
              <summary className="cursor-pointer font-semibold">问答设置</summary>
              <p>沿用当前 Qoder 桌面会话的登录、模型和授权。发送只会交给 Qoder 当前问题及相关果子、证据和问答；回答不是新的验证。</p>
            </details> : <details className="rounded-xl bg-leaf-50 px-3 py-2 text-xs leading-relaxed text-leaf-800">
              <summary className="cursor-pointer font-semibold">问答设置</summary>
              <strong>项目 Agent：{thread.agent?.name ?? '未绑定'}</strong>
              {desktopThread && <p className="mt-1 font-semibold">本线程已收到 Qoder 桌面教学问答；下方 SDK 接入状态不影响这些回答。</p>}
              <p>MCP 提交：Workspace 已提供接口，此绑定的客户端实连尚未确认。</p>
              <p>页内问答：{provider && selectedModel && models?.some((m) => m.id === selectedModel) ? '已选模型，可发起提问' : provider ? '待认证并选择模型' : '请先绑定 Agent'}</p>
              {!provider && thread.providers.map((entry) => (
                <button key={entry.id} type="button" disabled={configuring} onClick={() => void saveBinding(entry.id, null)} className="mr-2 mt-1 underline">绑定 {entry.name}</button>
              ))}
              {thread.agent && (
                <>
                  <p>{provider === 'qoder' ? '使用独立 Qoder 会话，不跟随桌面模型；此接入不提供 HungerG。' : '使用此接入单独选择的模型。'}</p>
                  {selectedModel && <p>当前选定：{models?.find((m) => m.id === selectedModel)?.label ?? selectedModel}</p>}
                  {models && models.length > 0 && (
                    <label className="mr-2">教学模型 <select disabled={configuring || busy} value={models.some((m) => m.id === selectedModel) ? selectedModel ?? '' : ''}
                      onChange={(e) => { if (provider) void saveBinding(provider, e.target.value || null) }} className="rounded border bg-white px-1">
                      <option value="">请选择</option>
                      {models.map((m) => <option key={m.id} value={m.id}>{m.label}{m.cost === null ? '' : `（${m.cost}×）`}</option>)}
                    </select></label>
                  )}
                  <button type="button" disabled={configuring || busy} onClick={() => void loadModels(true)} className="underline">刷新接入模型列表</button>
                  {!models && !connectionError && <p role="status">正在查询接入支持的模型…</p>}
                  {connectionError && !desktopThread && <p role="alert" className="text-red-700">{connectionError}</p>}
                  {models?.length === 0 && !connectionError && <p>当前账号没有可用的教学模型。</p>}
                  <p className="mt-1">发送会将问题、当前记录的证据摘要和同接入的近期问答交给在线模型；回复不是新增验证。</p>
                </>
              )}
            </details>}
            </>
          ) : !readError ? <p className="text-xs text-leaf-700" role="status">正在读取问答…</p> : null}
          {(readError || sendError) && (
            <div role="alert" className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
              <span>{readError || sendError}</span>
              <button type="button" onClick={() => { setSendError(null); void refresh() }} className="shrink-0 underline">刷新记录</button>
            </div>
          )}
          {!questions.length && thread && <p className="mt-3 text-xs text-leaf-700/70">看不懂哪项验证，或不确定它能说明什么？可以从这里问。</p>}
          {questions.length > 0 && (
            <ol ref={logRef} className="mt-3 max-h-80 space-y-4 overflow-y-auto pr-1" aria-label="问答记录" aria-live="polite">
              {conceptId && questions.length > 2 && (
                <li><button type="button" aria-expanded={showHistory} onClick={() => setShowHistory((value) => !value)} className="text-xs text-leaf-800 underline underline-offset-2">{showHistory ? '收起较早问答' : `查看较早问答（${questions.length - 2}）`}</button></li>
              )}
              {(conceptId && !showHistory ? questions.slice(-2) : questions).map((question) => {
                const reply = answers.get(question.id)
                const abandoned = question.state === 'abandoned' || question.delivery_state === 'abandoned'
                return (
                  <li key={question.id} className="space-y-1.5">
                    <div className="ml-auto max-w-[92%] rounded-xl border border-leaf-100 bg-leaf-50 px-3 py-2 text-sm">
                      <span className="block text-xs font-semibold text-leaf-700">你</span>
                      <p className="mt-0.5 whitespace-pre-wrap break-words">{question.text}</p>
                    </div>
                    {abandoned && <div className="px-1 text-xs text-leaf-700" role="status">已确认废弃，不会自动重发</div>}
                    {reply ? (
                      <div className="max-w-[96%] rounded-xl border border-leaf-100 bg-white px-3 py-2 text-sm leading-relaxed">
                        <span className="block text-xs font-semibold text-leaf-700">{reply.source || 'MCP 手动写回（来源未验证）'}{reply.model ? ` · ${reply.model}` : ''}</span>
                        {reply.requested_model && reply.requested_model !== reply.model && <p className="text-xs text-leaf-700">选择：{reply.requested_model}；上方为 SDK 实际返回的模型标识。</p>}
                        <p className="mt-0.5 whitespace-pre-wrap break-words">{eventId === B1_EVENT_ID && reply.provider === B1_DESKTOP_PROVIDER
                          ? <B1CitationText text={reply.text} fromFruit={Boolean(conceptId)} connectorAvailable={connectorAvailable} /> : reply.text}</p>
                      </div>
                    ) : abandoned ? null : (
                      <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-leaf-700" role="status">
                        {question.state === 'running' ? '本机 Agent 正在回答…' : (
                          <>
                            <span>{question.state === 'failed' ? failures[question.error ?? ''] || failures.agent_failed
                              : question.provider === B1_DESKTOP_PROVIDER ? '等待 Qoder 桌面教学回传…' : '问题已保存，尚未收到答复。'}</span>
                            {!desktop && provider && question.provider === provider && <button type="button" onClick={() => void send(question.id)} disabled={!canSend} className="underline disabled:opacity-40">重试这条问题</button>}
                          </>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>
          )}
          {(thread?.agent || (desktop && thread)) && (
            <form className="mt-3" onSubmit={(e) => { e.preventDefault(); void send() }}>
              <label htmlFor={fieldId} className="text-xs font-semibold text-leaf-800">{isFollowup ? '接着问' : conceptId ? '想问这颗果子的什么？' : '你想弄明白什么？'}</label>
              <textarea id={fieldId} value={draft} onChange={(e) => setDraft(e.target.value)} rows={2} maxLength={2000}
                readOnly={sending || desktopFlow === 'awaiting_model' || desktopFlow === 'ready_to_send'}
                placeholder={isFollowup ? '可以直接接着上一轮问' : '例如：这条证据为什么只覆盖这一步？'}
                className="mt-1 block w-full rounded-xl border border-leaf-200 bg-white px-3 py-2 text-sm focus:border-leaf-500 focus:outline-none" />
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <button type="button" onClick={(e) => {
                  const panel = e.currentTarget.closest('section')
                  setOpen(false)
                  panel?.querySelector('button')?.focus({ preventScroll: true })
                  panel?.scrollIntoView({ block: 'end' })
                }} className="text-xs text-leaf-700 underline underline-offset-2">收起问答，回看证据</button>
                <button type="submit" disabled={!canSend || !draft.trim()}
                  className="rounded-full bg-leaf-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-leaf-700 disabled:opacity-40">
                  {sending ? '正在发送…' : busy ? 'Agent 回答中…' : desktopFlow === 'awaiting_model' ? '确认原生模型后投递首问'
                    : desktopFlow === 'ready_to_send' ? '投递待发首问'
                      : desktopFlow === 'unbound' ? pendingRequestId ? '重新创建专用会话' : '创建专用会话'
                        : isFollowup ? '发送追问' : '发送提问'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  )
}

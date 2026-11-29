import type { AgentModel, ChatThread } from '../api'

export interface ChatStatusInput {
  desktop: boolean
  hostReady: boolean
  hostCapability: string
  hostStatus: string
  thread: ChatThread | null
  readError: string | null
  models: AgentModel[] | null
  connectionError: string | null
  sending: boolean
  configuring: boolean
  busy: boolean
  waitingForDesktopReply: boolean
  unknownDelivery: boolean
  desktopFlow: string
  pendingRequestId: string
}

export interface ChatStatus {
  canSend: boolean
  tone: 'loading' | 'ready' | 'busy' | 'blocked'
  text: string
}

export function getChatStatus(input: ChatStatusInput): ChatStatus {
  const {
    desktop, hostReady, hostCapability, hostStatus, thread, readError, models, connectionError,
    sending, configuring, busy, waitingForDesktopReply, unknownDelivery, desktopFlow, pendingRequestId,
  } = input
  if (!thread) {
    return readError
      ? { canSend: false, tone: 'blocked', text: `暂时无法确认能否发问：${readError}` }
      : { canSend: false, tone: 'loading', text: '正在读取问答与接入状态…' }
  }
  if (desktop) {
    if (!hostReady) return { canSend: false, tone: 'blocked', text: hostStatus }
    if (waitingForDesktopReply) return { canSend: false, tone: 'busy', text: '已保存桌面问题，正在等待回答写回；请不要重复发送。' }
    if (unknownDelivery) return { canSend: false, tone: 'blocked', text: '上一轮桌面投递结果未确认，请先核对原问题，不要重复发送。' }
    if (sending || desktopFlow === 'creating' || desktopFlow === 'created') {
      return { canSend: false, tone: 'busy', text: hostStatus || '正在处理当前桌面问题…' }
    }
    if (desktopFlow === 'unbound') {
      return hostCapability === 'create'
        ? { canSend: true, tone: 'ready', text: hostStatus || '可以开始创建专用会话；首问会先保存，待你确认原生模型后再投递。' }
        : { canSend: false, tone: 'blocked', text: hostStatus || '当前宿主不能安全创建专用会话，也不能发送 B1 问题。' }
    }
    if (desktopFlow === 'awaiting_model') {
      return hostCapability === 'confirm_model' && pendingRequestId
        ? { canSend: true, tone: 'ready', text: hostStatus || '请先在 Qoder 原生完成模型选择与确认，再投递已保存的首问。' }
        : { canSend: false, tone: 'blocked', text: hostStatus || '首问已保存，但原生模型尚未确认，不能投递。' }
    }
    if (desktopFlow === 'ready_to_send') {
      return hostCapability === 'send_pending' && pendingRequestId
        ? { canSend: true, tone: 'ready', text: hostStatus || '原生模型已由你确认；现在只投递这一条待发首问。' }
        : { canSend: false, tone: 'blocked', text: hostStatus || '待发首问状态不完整，不能投递。' }
    }
    if (hostCapability === 'send') {
      return { canSend: true, tone: 'ready', text: hostStatus || '当前已绑定专用会话，可以发送新问题或追问。' }
    }
    return { canSend: false, tone: 'blocked', text: hostStatus || '宿主未披露可发送能力，当前只能查看历史。' }
  }
  if (busy || sending) return { canSend: false, tone: 'busy', text: '本机问答 Agent 正在处理问题，请稍候。' }
  if (connectionError) return { canSend: false, tone: 'blocked', text: `现在还不能发问：${connectionError}` }
  if (!thread.agent) return { canSend: false, tone: 'blocked', text: '当前未绑定本机问答 Agent，不能发新问题。' }
  if (!thread.agent.model) return { canSend: false, tone: 'blocked', text: '已绑定本机问答 Agent，但还没有选择模型，不能发新问题。' }
  if (!models) return { canSend: false, tone: 'loading', text: '正在检查所选模型当前是否可用…' }
  if (!models.some((model) => model.id === thread.agent?.model)) {
    return { canSend: false, tone: 'blocked', text: models.length === 0 ? '当前账号没有可用的教学模型，不能发新问题。' : '所选模型当前不在可用列表中，请刷新接入或重新选择。' }
  }
  if (configuring) return { canSend: false, tone: 'busy', text: '正在保存问答绑定，请稍候。' }
  return { canSend: true, tone: 'ready', text: '本机 SDK 已绑定且所选模型可用，可以在原果子提问。' }
}

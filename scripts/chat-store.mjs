// 页面问答桥（仅本地）：lw_chat 行结构与读写规则的单一来源。
// 纯 JS，供 scripts/local-server.mjs 与 mcp/local.ts 共用；类型声明见 chat-store.d.mts。
// 行结构：{id, owner_id, project_id, event_id, role:'user'|'agent', question_id, text, created_at}
//   - 用户行 question_id=null，可带 concept_id；agent 行通过 question_id 继承问题的范围。
//   - 一条用户问题最多一条 agent 回答；重复同文回答返回 duplicate，不产生新行。

export const QUESTION_MAX_LENGTH = 2000

export class ChatBusinessError extends Error {
  constructor(code) {
    super(code)
    this.name = 'ChatBusinessError'
    this.code = code
  }
}

function nonEmpty(v) {
  return typeof v === 'string' && v.trim() !== ''
}

async function readRows(db, filters) {
  let builder = db.from('lw_chat').select('*')
  for (const [key, value] of filters) builder = builder.eq(key, value)
  const { data, error } = await builder
  if (error || !Array.isArray(data)) throw new Error('database_request_failed')
  return data
}

export async function insertQuestion(db, { ownerId, projectId, eventId, text, provider, conceptId, requestId }) {
  if (!nonEmpty(ownerId) || !nonEmpty(projectId) || !nonEmpty(eventId)
    || (conceptId !== undefined && !nonEmpty(conceptId))) throw new ChatBusinessError('invalid_input')
  if (!nonEmpty(text) || text.trim().length > QUESTION_MAX_LENGTH) throw new ChatBusinessError('invalid_question')
  const row = {
    id: crypto.randomUUID(),
    owner_id: ownerId,
    project_id: projectId,
    event_id: eventId,
    role: 'user',
    question_id: null,
    ...(provider ? { provider } : {}),
    ...(conceptId ? { concept_id: conceptId } : {}),
    ...(requestId ? { request_id: requestId } : {}),
    text: text.trim(),
    created_at: new Date().toISOString(),
  }
  const { data, error } = await db.from('lw_chat').insertIfAbsent(row, { onConflict: 'id' }).select('id')
  if (error || !Array.isArray(data) || data.length !== 1) throw new Error('database_request_failed')
  return row
}

export async function insertAnswer(db, { ownerId, questionId, text, source, runtime }) {
  if (!nonEmpty(ownerId) || !nonEmpty(questionId)) throw new ChatBusinessError('invalid_input')
  if (!nonEmpty(text) || text.trim().length > 6000) throw new ChatBusinessError('invalid_answer')
  const matches = [['question_id', questionId], ['owner_id', ownerId], ['role', 'agent']]
  const questions = await readRows(db, [['id', questionId], ['owner_id', ownerId], ['role', 'user']])
  if (questions.length !== 1) throw new ChatBusinessError('question_not_found')
  const question = questions[0]
  if (question.provider && runtime?.provider !== question.provider) throw new ChatBusinessError('question_bound_to_agent')
  const row = {
    id: `answer:${questionId}`,
    owner_id: ownerId,
    project_id: question.project_id,
    event_id: question.event_id,
    role: 'agent',
    question_id: questionId,
    text: text.trim(),
    created_at: new Date().toISOString(),
    ...(source ? { source } : {}),
    ...(runtime ?? {}),
  }
  const { data, error } = await db.from('lw_chat').insertIfAbsent(row, { onConflict: 'id' }).select('id')
  if (error || !Array.isArray(data)) throw new Error('database_request_failed')
  if (data.length === 1) return { status: 'accepted', answer_id: row.id, question_id: questionId }
  const [existing] = await readRows(db, matches)
  if (!existing) throw new Error('database_request_failed')
  if (existing.text !== row.text) throw new ChatBusinessError('already_answered')
  return { status: 'duplicate', answer_id: existing.id, question_id: questionId }
}

export async function findChatQuestion(db, { ownerId, eventId, questionId }) {
  const scope = [['owner_id', ownerId], ['event_id', eventId]]
  const [question] = await readRows(db, [...scope, ['role', 'user'], ['id', questionId]])
  if (!question) return null
  const replies = await readRows(db, [...scope, ['role', 'agent'], ['question_id', question.id]])
  return { ...question, answered: replies.length > 0 }
}

// 用户核对宿主后显式废弃旧问题；只允许从未标记状态迁移，不删除问题或回答。
export async function abandonChatQuestion(db, { ownerId, eventId, questionId, requestId }) {
  const question = await findChatQuestion(db, { ownerId, eventId, questionId })
  if (!question || question.request_id !== requestId) throw new ChatBusinessError('question_not_found')
  if (question.delivery_state === 'abandoned') return { status: 'duplicate', question_id: questionId }
  if (question.delivery_state) throw new ChatBusinessError('question_state_conflict')
  const { data, error } = await db.from('lw_chat').update({ delivery_state: 'abandoned' })
    .eq('id', questionId).eq('owner_id', ownerId).eq('event_id', eventId).eq('role', 'user')
    .isNull('delivery_state').select('id')
  if (error || !Array.isArray(data)) throw new Error('database_request_failed')
  if (data.length === 1) return { status: 'accepted', question_id: questionId }
  const latest = await findChatQuestion(db, { ownerId, eventId, questionId })
  if (latest?.delivery_state === 'abandoned') return { status: 'duplicate', question_id: questionId }
  throw new ChatBusinessError('question_state_conflict')
}

// 无 conceptId 时只读事件主线程；回答的范围由原问题决定。
export async function listChat(db, { ownerId, eventId, conceptId }) {
  if (!nonEmpty(ownerId) || !nonEmpty(eventId)
    || (conceptId !== undefined && !nonEmpty(conceptId))) throw new ChatBusinessError('invalid_input')
  const rows = await readRows(db, [['owner_id', ownerId], ['event_id', eventId]])
  const questions = rows.filter((r) => r.role === 'user' && (r.concept_id ?? undefined) === conceptId)
  const questionIds = new Set(questions.map((r) => r.id))
  const replies = rows.filter((r) => r.role === 'agent' && questionIds.has(r.question_id))
  const answeredIds = new Set(replies.map((r) => r.question_id))
  return [...questions, ...replies]
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))
      || (a.role === b.role ? 0 : a.role === 'user' ? -1 : 1)
      || String(a.id).localeCompare(String(b.id)))
    .map((r) => ({
      id: r.id,
      role: r.role,
      question_id: r.role === 'agent' ? r.question_id : null,
      text: r.text,
      created_at: r.created_at,
      ...(r.provider ? { provider: r.provider } : {}),
      ...(r.role === 'user' ? {
        answered: answeredIds.has(r.id),
        ...(r.request_id ? { request_id: r.request_id } : {}),
        ...(r.delivery_state ? { delivery_state: r.delivery_state } : {}),
      } : {
        ...(r.source ? { source: r.source } : {}),
        ...(r.model ? { model: r.model, requested_model: r.requested_model, request_id: r.request_id } : {}),
      }),
    }))
}

// 无 agent 回答的用户行（待答问题），可按项目/事件过滤。
export async function listPendingQuestions(db, { ownerId, projectId, eventId }) {
  if (!nonEmpty(ownerId)) throw new ChatBusinessError('invalid_input')
  const filters = [['owner_id', ownerId], ['role', 'user']]
  if (nonEmpty(projectId)) filters.push(['project_id', projectId])
  if (nonEmpty(eventId)) filters.push(['event_id', eventId])
  const questions = await readRows(db, filters)
  const answers = await readRows(db, [['owner_id', ownerId], ['role', 'agent']])
  const answeredIds = new Set(answers.map((r) => r.question_id))
  return questions
    .filter((q) => !q.concept_id && !q.provider && !answeredIds.has(q.id))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)))
    .map((q) => ({
      id: q.id,
      project_id: q.project_id,
      event_id: q.event_id,
      text: q.text,
      created_at: q.created_at,
    }))
}
import { useState, type MouseEventHandler } from 'react'
import { motion } from 'framer-motion'
import type { Concept, MarkStatus, ProjectEvent } from '../types'
import { isHttpUrl } from '../types'
import { B1FruitLesson, B1FruitSources, b1FruitDisplayTitle, isB1 } from './B1Evidence'
import { findB1Application } from './b1-identity'
import { EventChat } from './EventChat'

interface NodeDetailProps {
  concept: Concept | null
  projectId: string
  onOpenSource: MouseEventHandler<HTMLElement>
  markStatus: MarkStatus | undefined
  sourceEvent?: ProjectEvent
  sourceLoading: boolean
  sourceLoaded: boolean
  sourceError: string | null
  connectorEvent?: ProjectEvent
  chatEnabled: boolean
  onClose: () => void
  onMark: (id: string, status: MarkStatus) => Promise<boolean>
  onVerify: (id: string, text: string) => Promise<boolean>
  onDelete: (id: string) => Promise<boolean>
}

const kindLabel = { concept: '概念', operation: '操作', fact: '事实' }
const kindColor = {
  concept: 'bg-blue-100 text-blue-700 border-blue-200',
  operation: 'bg-violet-100 text-violet-700 border-violet-200',
  fact: 'bg-teal-100 text-teal-700 border-teal-200',
}

const item = { hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0 } }

export function NodeDetail({ concept, projectId, onOpenSource, markStatus, sourceEvent, sourceLoading, sourceLoaded, sourceError, connectorEvent, chatEnabled, onClose, onMark, onVerify, onDelete }: NodeDetailProps) {
  const [askOpen, setAskOpen] = useState(() => new URLSearchParams(window.location.search).get('ask') === '1')
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [verifyText, setVerifyText] = useState('')
  const [pending, setPending] = useState<string | null>(null)

  if (!concept) {
    return (
      <div className="h-full flex items-center justify-center text-leaf-700/60 text-sm p-6">
        点击树上的果实查看知识详情
      </div>
    )
  }

  const b1Event = sourceEvent && isB1(sourceEvent) ? sourceEvent : undefined
  const b1Application = findB1Application(concept, projectId)
  const b1Fruit = Boolean(b1Application)
  const latest = b1Application ?? (sourceEvent && [...concept.applications].reverse().find((app) => app.output_ref === `event:${sourceEvent.id}`)) ?? concept.applications[concept.applications.length - 1]
  const verifications = concept.verifications || []
  const sourceCount = latest?.sources.length ?? 0
  const validSourceCount = latest?.sources.filter((source) => isHttpUrl(source.url)).length ?? 0
  const initialSourceLoading = sourceLoading && !sourceLoaded && !sourceEvent
  const sourceStatus = sourceEvent ? `来源状态：已关联可读项目记录“${sourceEvent.task_title}”${sourceCount ? `，另有 ${sourceCount} 条应用资料` : ''}。`
    : initialSourceLoading ? '来源状态：正在核对项目记录关联…'
      : sourceError ? `来源状态：项目记录读取失败（${sourceError}）${sourceCount ? '；应用资料仍可查看' : ''}。`
        : validSourceCount ? `来源状态：有 ${validSourceCount} 条可点击应用资料；未关联可读项目记录。`
          : sourceCount ? `来源状态：有 ${sourceCount} 条应用资料，但链接无效，仅保留文本；未关联可读项目记录。`
            : '来源状态：暂无可打开资料。'
  const askBlockReason = !sourceEvent && initialSourceLoading ? '正在核对项目记录关联，加载完成后才能判断能否发问。'
    : sourceError && !sourceEvent ? `项目记录读取失败：${sourceError}${sourceCount ? '；应用资料仍可查看' : ''}`
      : !sourceEvent ? `这颗果子还没关联可读的项目记录，暂不能提问${sourceCount ? '；应用资料仍可查看' : '；当前也没有可打开的应用资料'}。`
        : !chatEnabled ? '网页版还不能从这里向本机 Qoder 发问；项目记录和应用资料仍可阅读。'
          : null
  const hasSourceContent = Boolean(sourceEvent || sourceCount)

  const submitVerify = async () => {
    const t = verifyText.trim()
    if (!t || pending) return
    setPending('verify')
    const ok = await onVerify(concept.id, t)
    if (ok) setVerifyText('')
    setPending(null)
  }

  const runAction = async (name: string, action: () => Promise<boolean>) => {
    if (pending) return
    setPending(name)
    await action()
    setPending(null)
  }

  return (
    <motion.div
      className="panel-scroll h-full overflow-y-auto p-4 space-y-3 bg-cream"
      initial="hidden"
      animate="visible"
      variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.06 } } }}
    >
      <motion.div variants={item} className="flex items-start justify-between">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold text-ink leading-snug">{b1Fruit ? b1FruitDisplayTitle : concept.title}</h2>
          {b1Fruit && <p className="mt-1 text-xs leading-relaxed text-leaf-700/70">原题：{concept.title}</p>}
          <div className="flex items-center gap-2 mt-2">
            <span className={`text-xs px-2 py-0.5 rounded-full border ${kindColor[concept.kind]}`}>{kindLabel[concept.kind]}</span>
            <span className="text-xs text-leaf-700/70">{concept.branch}</span>
          </div>
        </div>
        <button autoFocus onClick={onClose} aria-label="关闭详情" className="text-leaf-700/50 hover:text-ink text-2xl leading-none ml-2 rounded-full w-8 h-8 flex items-center justify-center hover:bg-leaf-100">×</button>
      </motion.div>

      <motion.section variants={item} className="space-y-3 rounded-2xl border border-leaf-100 bg-white/80 p-3 sm:p-4" aria-label="果子概览">
        {b1Event && b1Application ? <B1FruitLesson eventId={b1Event.id} /> : <p className="text-sm leading-relaxed text-ink">{latest?.judging || '这颗果子还没有记录判断说明。'}</p>}
        <p className="text-xs leading-relaxed text-leaf-700" role="status">{sourceStatus}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {askBlockReason ? (
            <span role="status" className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-600">暂时不能提问</span>
          ) : (
            <button type="button" aria-expanded={askOpen} onClick={() => { setAskOpen((value) => !value); setSourcesOpen(false) }}
              className="rounded-full border border-leaf-300 bg-white px-3 py-1.5 font-semibold text-leaf-800 hover:bg-leaf-50">{askOpen ? '收起问答' : '查看问答'}</button>
          )}
          {hasSourceContent && <button type="button" aria-expanded={sourcesOpen} onClick={() => setSourcesOpen((value) => !value)}
            className="rounded-full border border-leaf-200 bg-white px-3 py-1.5 font-semibold text-leaf-800 hover:bg-leaf-50">查看来源</button>}
        </div>
        {askBlockReason && <p role="status" className="text-sm leading-relaxed text-leaf-800">{askBlockReason}</p>}
        {!askBlockReason && sourceEvent && (
          <EventChat key={`${concept.id}:${sourceEvent.id}`} eventId={sourceEvent.id} conceptId={concept.id}
            desktopFruit={Boolean(b1Event && b1Application)} open={askOpen} onOpenChange={setAskOpen}
            connectorAvailable={Boolean(connectorEvent)} />
        )}
        {sourcesOpen && hasSourceContent && (
          b1Event && b1Application ? <B1FruitSources event={b1Event} connectorEvent={connectorEvent} onOpenSource={onOpenSource} /> : (
            <div className="text-sm text-leaf-800">
              {sourceEvent && <a href={`?event=${encodeURIComponent(sourceEvent.id)}`} className="underline underline-offset-2">{sourceEvent.task_title}</a>}
              {latest?.sources.length ? <ul className="mt-1 space-y-1">{latest.sources.map((item, i) => (
                <li key={i}>{isHttpUrl(item.url) ? <a href={item.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{item.title}</a> : <span>{item.title}（链接无效，仅保留文本）</span>}</li>
              ))}</ul> : !sourceEvent && <p>还没有可打开的来源。</p>}
            </div>
          )
        )}
      </motion.section>

      <details className="rounded-2xl border border-leaf-100 bg-white/60 px-3 py-2">
        <summary className="cursor-pointer text-sm font-semibold text-leaf-800">判断详解、历史与管理</summary>
        <div className="mt-3 space-y-4">
      {latest && (
        <>
          <motion.section variants={item} className="space-y-3 rounded-2xl bg-white/70 border border-leaf-100 p-4 shadow-card">
            <div>
              <h3 className="text-xs font-semibold text-leaf-700/70 mb-1">判断什么</h3>
              <p className="text-sm text-honey-600 leading-relaxed">{latest.judging}</p>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-leaf-700/70 mb-1">依据是什么</h3>
              <p className="text-sm text-ink/80 leading-relaxed">{latest.evidence}</p>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-leaf-700/70 mb-1">不掌握会怎样</h3>
              <p className="text-sm text-ink/60 leading-relaxed">{latest.consequence}</p>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-leaf-700/70 mb-1">怎么验证掌握了</h3>
              <p className="text-sm text-leaf-700 leading-relaxed">{latest.verify_action}</p>
            </div>
          </motion.section>

          {latest.sources.length > 0 && (
            <motion.section variants={item}>
              <h3 className="text-xs font-semibold text-leaf-700/70 mb-2">来源</h3>
              <ul className="space-y-1.5">
                {latest.sources.map((s, i) =>
                  isHttpUrl(s.url) ? (
                    <li key={i}>
                      <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 hover:text-blue-500 underline decoration-blue-200 underline-offset-2">
                        {s.title}
                      </a>
                    </li>
                  ) : (
                    <li key={i} className="text-sm text-ink/50">{s.title}（链接无效）</li>
                  )
                )}
              </ul>
            </motion.section>
          )}
        </>
      )}

      {/* 验收记录：产品核心动作 */}
      <motion.section variants={item} className="rounded-2xl bg-leaf-50 border border-leaf-200 p-4">
        <h3 className="text-sm font-display font-semibold text-leaf-800 mb-1">我用它检查了什么</h3>
        <p className="text-xs text-leaf-700/70 mb-3">把一次真实的验收动作记下来，这条知识才算真正长在你身上。</p>
        {verifications.length > 0 && (
          <ul className="space-y-2 mb-3">
            {verifications.map((v) => (
              <li key={v.id} className="text-sm text-ink/80 bg-white/80 rounded-xl px-3 py-2 border border-leaf-100">
                <p className="leading-relaxed">{v.text}</p>
                <span className="text-[10px] text-leaf-700/50">{v.created_at.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        )}
        <textarea
          value={verifyText}
          onChange={(e) => setVerifyText(e.target.value)}
          rows={2}
          placeholder="例如：用隐身窗口打开公网链接，确认未登录也能访问…"
          aria-label="记录一次验收动作"
          className="w-full text-sm rounded-xl border border-leaf-200 bg-white px-3 py-2 text-ink placeholder:text-leaf-700/40 focus:border-leaf-500 focus:outline-none resize-none"
        />
        <button
          onClick={submitVerify}
          disabled={!verifyText.trim() || pending !== null}
          className="mt-2 px-3 py-1.5 text-sm rounded-full bg-leaf-600 text-white font-semibold hover:bg-leaf-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {pending === 'verify' ? '正在保存…' : '保存验收记录'}
        </button>
      </motion.section>

      {concept.applications.length > 1 && (
        <motion.section variants={item}>
          <h3 className="text-xs font-semibold text-leaf-700/70 mb-2">应用记录（{concept.applications.length}）</h3>
          <ul className="space-y-2">
            {concept.applications.map((app, i) => (
              <li key={i} className="border-l-2 border-leaf-300 pl-3">
                <p className="text-xs text-ink/80">{app.judging}</p>
                <span className="text-[10px] text-leaf-700/50">{app.output_ref} · {app.created_at.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        </motion.section>
      )}

      <motion.div variants={item} className="flex items-center gap-2 pt-3 border-t border-leaf-100">
        <button
          onClick={() => void runAction('understood', () => onMark(concept.id, 'understood'))}
          disabled={pending !== null}
          className={`px-3 py-1.5 text-sm rounded-full border font-semibold transition-colors ${
            markStatus === 'understood' ? 'bg-honey-400 text-white border-honey-500' : 'bg-honey-100 text-honey-600 border-honey-300 hover:bg-honey-300/60'
          }`}
        >
          我理解了
        </button>
        <button
          onClick={() => void runAction('skipped', () => onMark(concept.id, 'skipped'))}
          disabled={pending !== null}
          className={`px-3 py-1.5 text-sm rounded-full border transition-colors ${
            markStatus === 'skipped' ? 'bg-slate-500 text-white border-slate-500' : 'bg-white text-ink/60 border-leaf-200 hover:bg-leaf-50'
          }`}
        >
          暂时跳过
        </button>
        <button
          onClick={() => void runAction('delete', () => onDelete(concept.id))}
          disabled={pending !== null}
          aria-label="删除这条知识"
          className="ml-auto px-3 py-1.5 text-sm rounded-full border border-red-200 text-red-500 hover:bg-red-50 transition-colors"
        >
          删除
        </button>
      </motion.div>
        </div>
      </details>
    </motion.div>
  )
}

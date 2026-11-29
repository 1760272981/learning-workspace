import { useEffect, useMemo, useRef } from 'react'
import type { Concept, MarkStatus } from '../types'
import { b1FruitDisplayTitle } from './B1Evidence'
import { findB1Application } from './b1-identity'

interface Props {
  concepts: Concept[]
  marks: Record<string, MarkStatus>
  activeId: string | null
  projectId: string
  onNodeClick: (id: string) => void
}

const kindStyle: Record<Concept['kind'], string> = {
  concept: 'border-blue-200 bg-blue-50 text-blue-700',
  operation: 'border-violet-200 bg-violet-50 text-violet-700',
  fact: 'border-teal-200 bg-teal-50 text-teal-700',
}
const kindLabel = { concept: '概念', operation: '操作', fact: '事实' }

function statusLabel(status?: MarkStatus) {
  if (status === 'understood') return '已理解'
  if (status === 'skipped') return '已跳过'
  return '未标记'
}

export function KnowledgeTree({ concepts, marks, activeId, projectId, onNodeClick }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const previousActive = useRef<string | null>(null)
  const trigger = useRef<{ id: string; scrollTop: number } | null>(null)

  const groups = useMemo(() => {
    const grouped = new Map<string, Concept[]>()
    for (const concept of concepts) {
      const group = grouped.get(concept.branch) ?? []
      group.push(concept)
      grouped.set(concept.branch, group)
    }
    return Array.from(grouped, ([branch, items]) => ({ branch, items }))
  }, [concepts])

  useEffect(() => {
    if (activeId) {
      previousActive.current = activeId
      return
    }
    const id = previousActive.current
    const origin = trigger.current?.id === id ? trigger.current : null
    previousActive.current = null
    trigger.current = null
    if (!id) return
    let restoreTimer: number | undefined
    let resizeObserver: ResizeObserver | undefined
    const frame = requestAnimationFrame(() => {
      const button = buttons.current.get(id)
      if (!button) return
      button.focus({ preventScroll: true })
      if (origin && scrollRef.current) {
        const restore = () => { if (scrollRef.current) scrollRef.current.scrollTop = origin.scrollTop }
        restore()
        resizeObserver = new ResizeObserver(restore)
        resizeObserver.observe(scrollRef.current)
        restoreTimer = window.setTimeout(() => {
          restore()
          resizeObserver?.disconnect()
        }, 1000)
        return
      }
      const container = scrollRef.current
      if (!container) return
      const containerRect = container.getBoundingClientRect()
      const buttonRect = button.getBoundingClientRect()
      if (buttonRect.top < containerRect.top || buttonRect.bottom > containerRect.bottom) {
        button.scrollIntoView({ block: 'nearest', behavior: 'auto' })
      }
    })
    return () => {
      cancelAnimationFrame(frame)
      resizeObserver?.disconnect()
      if (restoreTimer !== undefined) window.clearTimeout(restoreTimer)
    }
  }, [activeId])

  return (
    <div ref={scrollRef} className="vine-scroll h-full overflow-y-auto overflow-x-hidden px-4 pb-8 pt-4 sm:px-6">
      <div className="mx-auto max-w-5xl">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-leaf-700/70">按已有分支整理</p>
            <h2 className="mt-0.5 font-display text-xl font-semibold text-ink">从问题进入，按分支回看</h2>
          </div>
          <p className="text-xs text-leaf-700/70">点击卡片打开详情，关闭后回到原位置</p>
        </div>
        {groups.map(({ branch, items }, groupIndex) => (
          <section key={branch} aria-labelledby={`branch-${groupIndex}`} className="mb-5 border-l-2 border-leaf-300 pl-3 sm:pl-4">
            <div className="mb-2 flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-leaf-500" aria-hidden="true" />
              <h3 id={`branch-${groupIndex}`} className="text-sm font-semibold text-leaf-800">{branch}</h3>
              <span className="text-[11px] text-leaf-700/60">{items.length} 颗</span>
            </div>
            <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
              {items.map((concept) => {
                const status = marks[concept.id]
                const verified = (concept.verifications || []).length
                const b1Application = findB1Application(concept, projectId)
                const b1Fruit = Boolean(b1Application)
                const latest = b1Application ?? concept.applications[concept.applications.length - 1]
                const displayTitle = b1Fruit ? b1FruitDisplayTitle : concept.title
                const active = activeId === concept.id
                return (
                  <button
                    key={concept.id}
                    ref={(button) => {
                      if (button) buttons.current.set(concept.id, button)
                      else buttons.current.delete(concept.id)
                    }}
                    type="button"
                    data-concept-id={concept.id}
                    aria-pressed={active}
                    aria-label={`${displayTitle}，${statusLabel(status)}，查看详情`}
                    onClick={() => {
                      trigger.current = { id: concept.id, scrollTop: scrollRef.current?.scrollTop ?? 0 }
                      onNodeClick(concept.id)
                    }}
                    className={`tree-node min-w-0 rounded-2xl border bg-white/85 p-3 text-left shadow-card transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-honey-500 focus-visible:ring-offset-2 ${
                      active ? 'border-honey-400 ring-1 ring-honey-300' : 'border-leaf-200 hover:border-leaf-400 hover:bg-white'
                    }`}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 text-sm font-semibold leading-snug text-ink break-words">{displayTitle}</span>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${kindStyle[concept.kind]}`}>{kindLabel[concept.kind]}</span>
                    </span>
                    {b1Fruit && <span className="mt-1 block text-[11px] leading-relaxed text-leaf-700/65">原题：{concept.title}</span>}
                    {latest?.judging && <span className="mt-2 block text-xs leading-relaxed text-ink/70">{latest.judging}</span>}
                    <span className="mt-3 flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className={`rounded-full border px-2 py-0.5 ${status === 'understood' ? 'border-honey-300 bg-honey-100 text-honey-700' : status === 'skipped' ? 'border-slate-300 bg-slate-100 text-slate-600' : 'border-leaf-200 bg-leaf-50 text-leaf-700'}`}>{statusLabel(status)}</span>
                      {verified > 0 && <span className="rounded-full border border-leaf-300 bg-leaf-100 px-2 py-0.5 text-leaf-800">验收 {verified}</span>}
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

import { useEffect, type ReactNode } from 'react'
import type { ProjectEvent } from '../types'

export const b1FruitTitle = '一条成功回执，只证明它实际走过的那条路'
export const B1_EVENT_ID = 'c71fc2a8-70bb-8a74-b447-7d4429121f72'
export const B1_DESKTOP_PROVIDER = 'qoder-desktop'
export const B1_CONNECTOR_EVENT_ID = '0b598bd4-d672-89e2-b69d-766d34d78c41'
const wikiVersion = '17e2188'
const wikiPage = './repo-wiki-b1.html'
const citationTargets = {
  'B1-V1': 'b1-citation-b1-v1',
  'B1-V2': 'b1-citation-b1-v2',
  'B1-V3': 'b1-citation-b1-v3',
  'B1-V4': 'b1-citation-b1-v4',
  'B1-SUBMIT': 'b1-citation-b1-submit',
  'WIKI-STDIO': 'b1-citation-wiki-stdio',
  'WIKI-CLOUD': 'b1-citation-wiki-cloud',
} as const

export function isB1(event: ProjectEvent) {
  return event.project_id === 'learning-workspace' && event.task_id === 'mcp-config-guard'
    && event.run_id === 'run-2026-11-26-1' && event.source_revision?.ref === 'ws-2026-11-26-b1fix'
}

export function B1CitationText({ text, fromFruit }: { text: string; fromFruit?: boolean }) {
  const parts: ReactNode[] = []
  const pattern = /\[(B1-V[1-4]|B1-SUBMIT|B1-CONNECTOR|WIKI-STDIO|WIKI-CLOUD)\]/g
  let cursor = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    if (index > cursor) parts.push(text.slice(cursor, index))
    const id = match[1]
    const href = id === 'B1-CONNECTOR' ? `?event=${B1_CONNECTOR_EVENT_ID}`
      : id === 'WIKI-STDIO' ? `${wikiPage}#stdio-entry`
        : id === 'WIKI-CLOUD' ? `${wikiPage}#cloud-contract`
          : `${fromFruit ? `?event=${B1_EVENT_ID}` : ''}#${citationTargets[id as keyof typeof citationTargets]}`
    parts.push(<a key={`${id}-${index}`} href={href} className="font-medium text-leaf-800 underline underline-offset-2">{match[0]}</a>)
    cursor = index + match[0].length
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return <>{parts}</>
}

export function B1WikiLinks() {
  return (
    <div className="text-xs text-leaf-800">
      <p className="font-semibold">Repo Wiki · 机制说明，不是本次运行证据</p>
      <p className="mt-1 leading-relaxed">原文说明 MCP 服务入口和云端提交契约如何设计；本次待验的是真实 Qoder 连接器提交与云端读回，原文不能证明这两条路已经走通。</p>
      <ul className="mt-1 space-y-1 leading-relaxed">
        <li><a className="underline underline-offset-2" href={`${wikiPage}#stdio-entry`}>《MCP 集成与工具参考》 › 标准协议与服务入口</a> · {wikiVersion} · 原文 72–83 行</li>
        <li><a className="underline underline-offset-2" href={`${wikiPage}#cloud-contract`}>《测试与验证》 › 云端提交契约测试</a> · {wikiVersion} · 原文 190–206 行</li>
      </ul>
    </div>
  )
}

export function B1CitationMap() {
  useEffect(() => {
    const reveal = () => {
      const id = window.location.hash.slice(1)
      if (!id.startsWith('b1-citation-')) return
      const target = document.getElementById(id)
      if (!target) return
      const disclosure = target.closest('details')
      if (disclosure) disclosure.open = true
      target.scrollIntoView({ block: 'center' })
      target.focus({ preventScroll: true })
    }
    reveal()
    window.addEventListener('hashchange', reveal)
    return () => window.removeEventListener('hashchange', reveal)
  }, [])

  return (
    <section className="mt-2 rounded-xl border border-leaf-200 bg-white/70 p-3 text-xs leading-relaxed text-ink" aria-label="B1 回答引用对照">
      <p className="font-semibold text-leaf-800">回答引用对照</p>
      <p className="mt-1 text-leaf-700">方括号编号只链接到这里列出的可信来源；模型自报的链接仍按普通文本显示。</p>
      <ul className="mt-2 space-y-2">
        <li id="b1-citation-b1-v1" tabIndex={-1} className="scroll-mt-24 rounded-lg bg-leaf-50 p-2">
          <strong>[B1-V1] 配置守卫回归 · 已验证</strong>
          <p><code>npm run test:mcp-config</code>：三工具缺凭证明确报错，且未静默创建本地文件，共 4 项。证据：MCP CONFIG GUARD ALL PASS，EXIT=0。</p>
        </li>
        <li id="b1-citation-b1-v2" tabIndex={-1} className="scroll-mt-24 rounded-lg bg-leaf-50 p-2">
          <strong>[B1-V2] MCP 回归 · 已验证</strong>
          <p><code>npm run test:mcp</code>：学习点 MCP 21 项自测通过。证据：ALL PASS，EXIT=0。</p>
        </li>
        <li id="b1-citation-b1-v3" tabIndex={-1} className="scroll-mt-24 rounded-lg bg-leaf-50 p-2">
          <strong>[B1-V3] Qoder 连接器实连提交 · 未验证</strong>
          <p>本会话未加载 learning-workspace 连接器；收尾使用 <code>scripts/submit-update.ts</code> 脚本直连真实 MCP stdio，不等于连接器实连。</p>
        </li>
        <li id="b1-citation-b1-v4" tabIndex={-1} className="scroll-mt-24 rounded-lg bg-leaf-50 p-2">
          <strong>[B1-V4] 云端真实提交与读回 · 未验证</strong>
          <p><code>lw_events</code> 尚未做云端迁移；云端路径目前只有 fetch mock 契约测试。</p>
        </li>
        <li id="b1-citation-b1-submit" tabIndex={-1} className="scroll-mt-24 rounded-lg bg-leaf-50 p-2">
          <strong>[B1-SUBMIT] 留存的提交与同 ID 读回说明</strong>
          <p>2026-11-26 由 <code>scripts/submit-update.ts</code> 脚本直连真实 MCP stdio 提交 B1；重复提交返回原事件；MCP、网页 API、页面刷新按同一事件 ID 读回一致。来源：<code>docs/handover.md:159</code>。</p>
          <p className="text-leaf-700">没有单独的原始回执文件；这是留存的提交/同 ID 读回记录，不是重新提交。</p>
        </li>
        <li id="b1-citation-wiki-stdio" tabIndex={-1} className="scroll-mt-24 rounded-lg bg-leaf-50 p-2">
          <strong>[WIKI-STDIO] 标准协议与服务入口</strong>
          <p>Repo Wiki {wikiVersion} · 原文 72–83 行 · <a className="underline underline-offset-2" href={`${wikiPage}#stdio-entry`}>打开准确原文 #stdio-entry</a></p>
        </li>
        <li id="b1-citation-wiki-cloud" tabIndex={-1} className="scroll-mt-24 rounded-lg bg-leaf-50 p-2">
          <strong>[WIKI-CLOUD] 云端提交契约测试</strong>
          <p>Repo Wiki {wikiVersion} · 原文 190–206 行 · <a className="underline underline-offset-2" href={`${wikiPage}#cloud-contract`}>打开准确原文 #cloud-contract</a></p>
        </li>
      </ul>
    </section>
  )
}

export function B1NextChecks({ hasConnectorEvidence, onOpenFruit }: { hasConnectorEvidence: boolean; onOpenFruit?: () => void }) {
  return (
    <section className="mt-4 space-y-3" aria-label="B1 证据与下一步">
      <div>
        <h4 className="text-sm font-semibold text-leaf-800">证据与下一步</h4>
        <p className="mt-1 text-sm leading-snug">脚本的回执只证明脚本自己跑通了，不能替连接器或云端作证。</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <article className="rounded-xl border border-leaf-200 bg-white/85 p-3 text-xs leading-relaxed">
          <h5 className="text-sm font-semibold text-leaf-800">本机脚本与回归</h5>
          <p className="mt-1"><strong>当时已实测：</strong>配置守卫 4 项、MCP 回归 21 项通过；脚本直连后从本地按同 ID 读回。</p>
          <a href="#b1-citation-b1-submit" className="mt-1 inline-block font-medium text-leaf-800 underline underline-offset-2">查看回执出处</a>
        </article>
        <article className="rounded-xl border border-leaf-200 bg-white/85 p-3 text-xs leading-relaxed">
          <h5 className="text-sm font-semibold text-leaf-800">Qoder 连接器</h5>
          {hasConnectorEvidence ? (
            <>
              <p className="mt-1">B1 当时未验证；后来在真实 Qoder 会话中已提交一条独立本机测试，并在同一个 Workspace 按新 ID 读回。</p>
              <a href={`?event=${B1_CONNECTOR_EVENT_ID}`} className="mt-1 inline-block font-medium text-leaf-800 underline underline-offset-2">查看后来本机实测</a>
            </>
          ) : (
            <p className="mt-1">维护者留存陈述：后来据称有过独立本机连接器提交与读回，但当前库未附对应记录，本页不能核验。</p>
          )}
          <p className="mt-1">复验时也用连接器提交，再按回执 ID 核对，不用脚本代跑。</p>
        </article>
        <article className="rounded-xl border border-honey-300 bg-white/85 p-3 text-xs leading-relaxed">
          <h5 className="text-sm font-semibold text-ink">云端提交与读回 · 仍待验</h5>
          <p className="mt-1">当时只有模拟请求。下一步：在目标云环境真实提交，再从同一云端按回执 ID 核对内容；本机回执不算。</p>
        </article>
      </div>
      {onOpenFruit && <button type="button" onClick={onOpenFruit} className="text-sm font-medium text-leaf-800 underline underline-offset-2">打开果子：{b1FruitTitle}</button>}
      <details className="rounded-xl border border-leaf-200 bg-white/70 px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-leaf-800">引用对照与 Repo Wiki</summary>
        <div className="mt-2"><B1WikiLinks /></div>
        <B1CitationMap />
      </details>
    </section>
  )
}

export function B1FruitSources({ event }: { event: ProjectEvent }) {
  return (
    <section className="space-y-2 rounded-xl border border-leaf-200 bg-white/80 p-3 text-xs leading-relaxed text-ink">
      <p><strong>本次运行证据：</strong>来自项目记录 <a href={`?event=${encodeURIComponent(event.id)}`} className="text-leaf-800 underline underline-offset-2">{event.task_title}</a>（记录版本 {event.source_revision?.ref}）。点击回看测试结果和未验证项。</p>
      <B1WikiLinks />
    </section>
  )
}

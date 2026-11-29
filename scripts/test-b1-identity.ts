import assert from 'node:assert/strict'
import type { Application, Concept, ProjectEvent } from '../src/types'
import { B1_EVENT_ID, findB1Application, isB1Concept, isB1Event } from '../src/components/b1-identity.ts'

const application = (output_ref: string, judging = output_ref): Application => ({
  output_ref,
  judging,
  evidence: 'evidence',
  consequence: 'consequence',
  verify_action: 'verify',
  sources: [],
  created_at: '2026-11-26T00:00:00.000Z',
})
const concept = (applications: Application[], project_id?: string): Concept => ({
  id: 'concept-1',
  title: '一条成功回执，只证明它实际走过的那条路',
  kind: 'concept',
  branch: '发布与验收',
  created_at: '2026-11-26T00:00:00.000Z',
  applications,
  ...(project_id ? { project_id } : {}),
} as Concept & { project_id?: string })
const event = (): ProjectEvent => ({
  id: B1_EVENT_ID,
  owner_id: '00000000-0000-4000-8000-000000000001',
  project_id: 'learning-workspace',
  task_id: 'mcp-config-guard',
  run_id: 'run-2026-11-26-1',
  task_title: 'B1',
  source_revision: { type: 'workspace-snapshot', ref: 'ws-2026-11-26-b1fix' },
  agent_report: '',
  changes: [],
  decisions: [],
  verifications: [],
  risks: [],
  learning_candidates: [],
  outcome: '',
  content_hash: 'test-hash',
  acceptance: null,
  created_at: '2026-11-26T00:00:00.000Z',
  received_at: '2026-11-26T00:00:00.000Z',
})

const b1 = application(`event:${B1_EVENT_ID}`, 'B1 application')
assert.equal(findB1Application(concept([b1]), 'learning-workspace')?.judging, 'B1 application')
assert.equal(isB1Concept(concept([b1]), 'learning-workspace'), true)
assert.equal(findB1Application(concept([b1]), undefined), undefined)
assert.equal(findB1Application(concept([b1]), 'other-project'), undefined)
assert.equal(findB1Application(concept([b1], 'other-project'), 'learning-workspace'), undefined)
assert.equal(findB1Application(concept([b1], 'learning-workspace'), 'other-project')?.judging, 'B1 application')
assert.equal(isB1Concept(concept([application('event:other')]), 'learning-workspace'), false)
assert.equal(isB1Concept(concept([]), 'learning-workspace'), false)
assert.equal(findB1Application(concept([application('event:other'), b1]), 'learning-workspace')?.judging, 'B1 application')
assert.equal(isB1Event(event()), true)
assert.equal(isB1Event({ ...event(), id: '11111111-1111-4111-8111-111111111111' }), false)
assert.equal(isB1Event({ ...event(), project_id: 'other-project' }), false)
console.log('B1 IDENTITY 12 PASS')

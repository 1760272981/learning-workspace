import type { Concept, ProjectEvent } from '../types'

export const B1_EVENT_ID = 'c71fc2a8-70bb-8a74-b447-7d4429121f72'
const B1_PROJECT_ID = 'learning-workspace'

export function isB1Event(event: ProjectEvent) {
  return event.id === B1_EVENT_ID && event.project_id === B1_PROJECT_ID
    && event.task_id === 'mcp-config-guard' && event.run_id === 'run-2026-11-26-1'
    && event.source_revision?.ref === 'ws-2026-11-26-b1fix'
}

export function findB1Application(concept: Concept, currentProjectId?: string) {
  const ownProjectId = (concept as Concept & { project_id?: unknown }).project_id
  const projectId = typeof ownProjectId === 'string' && ownProjectId ? ownProjectId : currentProjectId
  if (projectId !== B1_PROJECT_ID) return undefined
  return [...concept.applications].reverse().find((application) => application.output_ref === `event:${B1_EVENT_ID}`)
}

export function isB1Concept(concept: Concept, currentProjectId?: string) {
  return Boolean(findB1Application(concept, currentProjectId))
}

import type { Concept, ProjectEvent } from '../types'

export const B1_EVENT_ID = 'c71fc2a8-70bb-8a74-b447-7d4429121f72'
export const B1_PROJECT_ID = 'learning-workspace'
export const B1_FRUIT_ID = '388d45aa-f469-8748-aa82-7d57af3b41c1'
export const B1_OUTPUT_REF = `event:${B1_EVENT_ID}`

export function isB1Event(event: ProjectEvent) {
  return event.id === B1_EVENT_ID && event.project_id === B1_PROJECT_ID
    && event.task_id === 'mcp-config-guard' && event.run_id === 'run-2026-11-26-1'
    && event.source_revision?.ref === 'ws-2026-11-26-b1fix'
}

export function isB1FruitReference(conceptId: string, projectId: string | undefined, outputRef: string) {
  return conceptId === B1_FRUIT_ID && projectId === B1_PROJECT_ID && outputRef === B1_OUTPUT_REF
}

export function findB1Application(concept: Concept & { project_id?: string }, currentProjectId?: string) {
  if (concept.project_id && currentProjectId && concept.project_id !== currentProjectId) return undefined
  return [...concept.applications].reverse().find((application) =>
    isB1FruitReference(concept.id, concept.project_id || currentProjectId, application.output_ref))
}

export function isB1Concept(concept: Concept, currentProjectId?: string) {
  return Boolean(findB1Application(concept, currentProjectId))
}

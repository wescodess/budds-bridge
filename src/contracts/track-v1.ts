import { z } from 'zod'

export const BUDDS_TRACK_SCHEMA_VERSION = 'budds.track.v1' as const

export const OPEN_TRACK_LICENSES = [
  'CC-BY-4.0',
  'CC-BY-SA-4.0',
  'CC0-1.0',
  'MIT',
  'Apache-2.0',
  'Public-Domain',
  'Open-Educational-Link-Only',
] as const

const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const httpsUrlSchema = z.string().url().refine(
  url => url.startsWith('https://'),
  { message: 'Source URLs must use https://' },
)

export const trackSourceSchema = z.object({
  id: z.string().regex(/^src-[a-z0-9-]+$/, 'Source id must start with src- and use lowercase kebab-case'),
  title: z.string().min(2).max(200),
  authorOrOrg: z.string().min(2).max(160),
  url: httpsUrlSchema,
  license: z.enum(OPEN_TRACK_LICENSES),
  ingestionMode: z.enum(['full_text_permitted', 'link_and_summary_only']),
  notes: z.string().max(500).optional(),
})

export const trackMilestoneSchema = z.object({
  key: z.string().regex(slugRegex, 'Milestone key must be lowercase kebab-case').max(64),
  order: z.number().int().min(0).max(20),
  title: z.string().min(2).max(200),
  summary: z.string().min(8).max(500),
})

export const trackObjectiveSchema = z.object({
  key: z.string().regex(slugRegex, 'Objective key must be lowercase kebab-case').max(64),
  milestoneKey: z.string().regex(slugRegex).max(64),
  order: z.number().int().min(0).max(60),
  title: z.string().min(3).max(200),
  capability: z.string().min(10).max(500),
  estimatedMinutes: z.number().int().min(15).max(240),
  depth: z.enum(['foundational', 'working', 'advanced']),
  prerequisiteObjectiveKeys: z.array(z.string().regex(slugRegex).max(64)).max(12),
  sourceIds: z.array(z.string().regex(/^src-[a-z0-9-]+$/)).min(1).max(8),
  assessmentFormat: z.enum(['short_explanation', 'worked_problem', 'code_lab_plus_defense', 'synthesis_memo']),
  transferPromptIdea: z.string().min(10).max(400),
})

export const buddsTrackV1Schema = z.object({
  schemaVersion: z.literal(BUDDS_TRACK_SCHEMA_VERSION),
  slug: z.string().regex(slugRegex, 'Track slug must be lowercase kebab-case').max(80),
  title: z.string().min(3).max(160),
  subtitle: z.string().min(8).max(280),
  domain: z.string().min(2).max(64),
  license: z.enum(OPEN_TRACK_LICENSES),
  maintainers: z.array(z.object({
    name: z.string().min(1).max(120),
    handle: z.string().min(1).max(80).optional(),
  })).min(1).max(10),
  recommendedWeeklyHours: z.number().min(1).max(40),
  estimatedTotalHours: z.number().min(1).max(500),
  sources: z.array(trackSourceSchema).min(1).max(50),
  milestones: z.array(trackMilestoneSchema).min(3).max(12),
  objectives: z.array(trackObjectiveSchema).min(6).max(60),
})

export type BuddsTrackV1 = z.infer<typeof buddsTrackV1Schema>

export interface TrackValidationResult {
  valid: boolean
  track?: BuddsTrackV1
  errors: string[]
  stats?: {
    sourceCount: number
    milestoneCount: number
    objectiveCount: number
    totalObjectiveMinutes: number
    topologicalOrder: string[]
  }
}

/**
 * Validates both structural Zod schema and semantic invariants:
 * unique keys, valid milestone/source references, and acyclic prerequisite DAG.
 */
export function validateBuddsTrackV1(input: unknown): TrackValidationResult {
  const parsed = buddsTrackV1Schema.safeParse(input)
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map(issue => `${issue.path.join('.') || '$'}: ${issue.message}`),
    }
  }

  const track = parsed.data
  const errors: string[] = []

  const sourceIds = new Set<string>()
  for (const source of track.sources) {
    if (sourceIds.has(source.id)) errors.push(`Duplicate source id: ${source.id}`)
    sourceIds.add(source.id)
  }

  const milestoneKeys = new Set<string>()
  for (const milestone of track.milestones) {
    if (milestoneKeys.has(milestone.key)) errors.push(`Duplicate milestone key: ${milestone.key}`)
    milestoneKeys.add(milestone.key)
  }

  const objectiveKeys = new Set<string>()
  for (const objective of track.objectives) {
    if (objectiveKeys.has(objective.key)) errors.push(`Duplicate objective key: ${objective.key}`)
    objectiveKeys.add(objective.key)
    if (!milestoneKeys.has(objective.milestoneKey)) {
      errors.push(`Objective "${objective.key}" references unknown milestoneKey "${objective.milestoneKey}"`)
    }
    for (const srcId of objective.sourceIds) {
      if (!sourceIds.has(srcId)) {
        errors.push(`Objective "${objective.key}" references unknown sourceId "${srcId}"`)
      }
    }
  }

  // Build prerequisite DAG and run Kahn's topological sort
  const adjacency = new Map<string, string[]>()
  const inDegree = new Map<string, number>()
  for (const key of objectiveKeys) {
    adjacency.set(key, [])
    inDegree.set(key, 0)
  }

  for (const objective of track.objectives) {
    const seenPrereqs = new Set<string>()
    for (const prereq of objective.prerequisiteObjectiveKeys) {
      if (prereq === objective.key) {
        errors.push(`Objective "${objective.key}" cannot depend on itself`)
        continue
      }
      if (!objectiveKeys.has(prereq)) {
        errors.push(`Objective "${objective.key}" references unknown prerequisite "${prereq}"`)
        continue
      }
      if (seenPrereqs.has(prereq)) {
        errors.push(`Objective "${objective.key}" duplicates prerequisite "${prereq}"`)
        continue
      }
      seenPrereqs.add(prereq)
      adjacency.get(prereq)!.push(objective.key)
      inDegree.set(objective.key, (inDegree.get(objective.key) ?? 0) + 1)
    }
  }

  const queue: string[] = [...objectiveKeys].filter(key => inDegree.get(key) === 0).sort()
  const topologicalOrder: string[] = []
  while (queue.length > 0) {
    const current = queue.shift()!
    topologicalOrder.push(current)
    for (const next of adjacency.get(current) ?? []) {
      const remaining = (inDegree.get(next) ?? 1) - 1
      inDegree.set(next, remaining)
      if (remaining === 0) {
        queue.push(next)
        queue.sort()
      }
    }
  }

  if (topologicalOrder.length !== objectiveKeys.size) {
    const cycleNodes = [...objectiveKeys].filter(key => (inDegree.get(key) ?? 0) > 0)
    errors.push(`Prerequisite DAG contains a cycle involving: ${cycleNodes.join(', ')}`)
  }

  if (errors.length > 0) {
    return { valid: false, errors }
  }

  return {
    valid: true,
    track,
    errors: [],
    stats: {
      sourceCount: track.sources.length,
      milestoneCount: track.milestones.length,
      objectiveCount: track.objectives.length,
      totalObjectiveMinutes: track.objectives.reduce((sum, obj) => sum + obj.estimatedMinutes, 0),
      topologicalOrder,
    },
  }
}

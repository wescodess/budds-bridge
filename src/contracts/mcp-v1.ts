import { z } from 'zod'

export const BUDDS_HARNESS_MCP_CONTRACT_VERSION = 'budds.harness-mcp.v1' as const

/**
 * Learn Standard #20: External AI clients (ChatGPT, Claude, Codex, Ollama, ACP agents)
 * are untrusted tutoring/presentation peers. Sealed assessment internals must never
 * cross the client-facing MCP boundary.
 */
export const FORBIDDEN_SEALED_ASSESSMENT_KEYS = [
  'answerKey',
  'answer_key',
  'rubricWeights',
  'rubric_weights',
  'weightPercent',
  'weight_percent',
  'scoringThreshold',
  'scoring_threshold',
  'passingScorePercent',
  'passing_score_percent',
  'hiddenDelayedCheckPool',
  'hidden_delayed_check_pool',
  'internalMasteryFormula',
  'internal_mastery_formula',
  'rawRubric',
  'raw_rubric',
] as const

const FORBIDDEN_KEY_SET = new Set<string>(FORBIDDEN_SEALED_ASSESSMENT_KEYS)

export class SealedAssessmentLeakError extends Error {
  readonly leakedPaths: string[]

  constructor(leakedPaths: string[]) {
    super(`Blocked MCP payload violating Learn Standard #20 (sealed assessment keys: ${leakedPaths.join(', ')})`)
    this.name = 'SealedAssessmentLeakError'
    this.leakedPaths = leakedPaths
  }
}

export function findSealedAssessmentLeaks(value: unknown, path = '$', found: string[] = []): string[] {
  if (value === null || value === undefined || typeof value !== 'object') return found
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      findSealedAssessmentLeaks(value[i], `${path}[${i}]`, found)
    }
    return found
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = `${path}.${key}`
    if (FORBIDDEN_KEY_SET.has(key)) {
      found.push(nextPath)
    }
    findSealedAssessmentLeaks(nested, nextPath, found)
  }
  return found
}

export function assertNoSealedAssessmentLeak<T>(payload: T): T {
  const leaks = findSealedAssessmentLeaks(payload)
  if (leaks.length > 0) throw new SealedAssessmentLeakError(leaks)
  return payload
}

// ---------------------------------------------------------------------------
// Shared domain enums & primitives
// ---------------------------------------------------------------------------

export const energyLevelSchema = z.enum(['low', 'normal', 'high'])
export const hintTierSchema = z.enum(['H1_question', 'H2_strategy', 'H3_partial_example', 'H4_worked_solution'])
export const masteryRungSchema = z.enum(['not_started', 'introduced', 'guided', 'independent', 'retained'])
export const provenanceTierSchema = z.enum(['T0_primary_source', 'T1_verified_oer', 'T2_exploratory'])
export const assessmentModeSchema = z.enum(['standard_guided', 'sealed_in_app_preferred'])
export const subjectActionSchema = z.enum(['enroll_proposal', 'pause', 'resume', 'maintenance', 'archive', 'set_priority'])
export const sessionPhaseSchema = z.enum([
  'retrieval',
  'objective',
  'cold_attempt',
  'explanation',
  'worked_example',
  'faded_example',
  'independent_application',
  'confidence_teach_back',
  'misconception_feedback',
  'next_review',
])

const idempotencyKeySchema = z.string().min(8).max(128)
const revisionSchema = z.number().int().nonnegative()

// ---------------------------------------------------------------------------
// 1. budds_start_day
// ---------------------------------------------------------------------------
export const startDayInputSchema = z.object({
  energy: energyLevelSchema.optional().default('normal'),
  availableMinutes: z.number().int().min(10).max(240).optional(),
  timezone: z.string().min(1).max(64).optional(),
})

export const startDayOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  dateIso: z.string(),
  energy: energyLevelSchema,
  minimumDayOption: z.object({
    estimatedMinutes: z.number().int().min(10).max(30),
    summary: z.string(),
  }),
  overdueReviewCount: z.number().int().nonnegative(),
  activeSubjects: z.array(z.object({
    subjectId: z.string(),
    title: z.string(),
    status: z.enum(['active', 'maintenance']),
    priorityRank: z.number().int().positive(),
    nextObjectiveId: z.string().nullable(),
    nextObjectiveTitle: z.string().nullable(),
    overdueReviews: z.number().int().nonnegative(),
    estimatedMinutes: z.number().int().positive(),
    assessmentMode: assessmentModeSchema,
    inAppDeepLink: z.string().url().optional(),
  })),
  recommendedSession: z.object({
    sessionId: z.string(),
    subjectId: z.string(),
    objectiveTitle: z.string(),
    estimatedMinutes: z.number().int().positive(),
    assessmentMode: assessmentModeSchema,
    inAppDeepLink: z.string().url().optional(),
  }).nullable(),
})

// ---------------------------------------------------------------------------
// 2. budds_get_session_context
// ---------------------------------------------------------------------------
export const getSessionContextInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  idempotencyKey: idempotencyKeySchema,
})

export const getSessionContextOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  sessionId: z.string(),
  sessionRevision: revisionSchema,
  subjectTitle: z.string(),
  objectiveId: z.string(),
  objectiveTitle: z.string(),
  capabilityStatement: z.string(),
  currentPhase: sessionPhaseSchema,
  assessmentMode: assessmentModeSchema,
  inAppDeepLink: z.string().url().optional(),
  priorLearnerDraft: z.string().nullable(),
  hintsRecordedCount: z.number().int().nonnegative(),
  permittedExcerpts: z.array(z.object({
    alias: z.string(),
    provenanceTier: provenanceTierSchema,
    title: z.string(),
    excerpt: z.string(),
  })),
  learnerBrief: z.object({
    knowledgeSummary: z.string(),
    supportPreferences: z.array(z.string()),
    activeMisconceptions: z.array(z.string()),
  }),
})

// ---------------------------------------------------------------------------
// 3. budds_record_hint
// ---------------------------------------------------------------------------
export const recordHintInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  expectedSessionRevision: revisionSchema,
  tier: hintTierSchema,
  conceptTag: z.string().min(1).max(96).optional(),
  idempotencyKey: idempotencyKeySchema,
})

export const recordHintOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  sessionId: z.string(),
  sessionRevision: revisionSchema,
  tierRecorded: hintTierSchema,
  assistanceAttribution: z.enum(['guided', 'solution_revealed']),
  totalHintsInSession: z.number().int().positive(),
})

// ---------------------------------------------------------------------------
// 4. budds_submit_attempt
// ---------------------------------------------------------------------------
export const submitAttemptInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  expectedSessionRevision: revisionSchema,
  learnerResponse: z.string().min(1).max(12_000),
  confidenceRating: z.number().int().min(1).max(5),
  elapsedSeconds: z.number().int().min(1).max(14_400).optional(),
  idempotencyKey: idempotencyKeySchema,
})

export const submitAttemptOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  sessionId: z.string(),
  sessionRevision: revisionSchema,
  attemptId: z.string(),
  outcome: z.enum(['passed_independent', 'passed_guided', 'needs_revision', 'sealed_in_app_required']),
  masteryRung: masteryRungSchema,
  disclosureFeedback: z.array(z.string()),
  misconceptionTags: z.array(z.string()),
  nextReviewDateIso: z.string().nullable(),
  inAppDeepLink: z.string().url().optional(),
})

// ---------------------------------------------------------------------------
// 5. budds_log_misconception
// ---------------------------------------------------------------------------
export const logMisconceptionInputSchema = z.object({
  subjectId: z.string().min(1).max(128),
  conceptId: z.string().min(1).max(128),
  pattern: z.string().min(4).max(300),
  triggerContext: z.string().min(4).max(500),
  idempotencyKey: idempotencyKeySchema,
})

export const logMisconceptionOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  entryId: z.string(),
  advisoryOnly: z.literal(true),
  recordedAtIso: z.string(),
})

// ---------------------------------------------------------------------------
// 6. budds_save_session_draft
// ---------------------------------------------------------------------------
export const saveSessionDraftInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  expectedSessionRevision: revisionSchema,
  phase: sessionPhaseSchema,
  draftText: z.string().max(12_000),
  elapsedMinutes: z.number().int().min(0).max(240),
  idempotencyKey: idempotencyKeySchema,
})

export const saveSessionDraftOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  sessionId: z.string(),
  sessionRevision: revisionSchema,
  savedAtIso: z.string(),
  resumeUrl: z.string().url(),
})

// ---------------------------------------------------------------------------
// 7. budds_manage_subject
// ---------------------------------------------------------------------------
export const manageSubjectInputSchema = z.object({
  action: subjectActionSchema,
  subjectId: z.string().min(1).max(128).optional(),
  proposedTitle: z.string().min(2).max(160).optional(),
  targetPriorityRank: z.number().int().min(1).max(20).optional(),
  confirmationToken: z.string().min(8).max(128).optional(),
  idempotencyKey: idempotencyKeySchema,
})

export const manageSubjectOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  status: z.enum(['preview_requires_confirmation', 'applied']),
  action: subjectActionSchema,
  confirmationToken: z.string().optional(),
  feasibilityImpactSummary: z.string(),
  weeklyHoursBefore: z.number().nonnegative(),
  weeklyHoursAfter: z.number().nonnegative(),
})

// ---------------------------------------------------------------------------
// 8. budds_reflow_week
// ---------------------------------------------------------------------------
export const reflowWeekInputSchema = z.object({
  mode: z.enum(['preview', 'accept']),
  previewRevision: z.string().min(4).max(128).optional(),
  missedMinutes: z.number().int().min(0).max(1200).optional(),
  idempotencyKey: idempotencyKeySchema,
})

export const reflowWeekOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  mode: z.enum(['preview', 'accept']),
  previewRevision: z.string(),
  committed: z.boolean(),
  changes: z.array(z.object({
    subjectId: z.string(),
    sessionId: z.string(),
    previousSlotIso: z.string().nullable(),
    proposedSlotIso: z.string(),
    reason: z.string(),
  })),
  feasibilityWarning: z.string().nullable(),
})

// ---------------------------------------------------------------------------
// Tool registry & JSON Schemas for MCP `tools/list`
// ---------------------------------------------------------------------------

export type BuddsMcpToolName =
  | 'budds_start_day'
  | 'budds_get_session_context'
  | 'budds_record_hint'
  | 'budds_submit_attempt'
  | 'budds_log_misconception'
  | 'budds_save_session_draft'
  | 'budds_manage_subject'
  | 'budds_reflow_week'

export interface BuddsMcpToolDefinition {
  name: BuddsMcpToolName
  mode: 'read' | 'read_admit' | 'write' | 'write_score' | 'read_write'
  idempotent: boolean
  description: string
  inputSchema: z.ZodTypeAny
  outputSchema: z.ZodTypeAny
  jsonInputSchema: Record<string, unknown>
}

export const BUDDS_MCP_TOOLS: readonly BuddsMcpToolDefinition[] = [
  {
    name: 'budds_start_day',
    mode: 'read',
    idempotent: true,
    description: 'Return today’s energy-aware Personal University briefing: active/maintenance subjects, overdue FSRS-7 reviews, priority next session, and 15-minute Minimum Day option.',
    inputSchema: startDayInputSchema,
    outputSchema: startDayOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        energy: { type: 'string', enum: ['low', 'normal', 'high'] },
        availableMinutes: { type: 'integer', minimum: 10, maximum: 240 },
        timezone: { type: 'string' },
      },
    },
  },
  {
    name: 'budds_get_session_context',
    mode: 'read_admit',
    idempotent: true,
    description: 'Admit or resume a ready study session, returning objective capability, rights-permitted T0/T1 source excerpts, prior draft, and bounded Learner Brief. Never returns answer keys or grading rubrics.',
    inputSchema: getSessionContextInputSchema,
    outputSchema: getSessionContextOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId', 'idempotencyKey'],
      properties: {
        sessionId: { type: 'string', minLength: 1, maxLength: 128 },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
      },
    },
  },
  {
    name: 'budds_record_hint',
    mode: 'write',
    idempotent: true,
    description: 'Record honest assistance attribution (H1–H4) before revealing a hint or worked solution so Budds distinguishes guided vs. independent mastery.',
    inputSchema: recordHintInputSchema,
    outputSchema: recordHintOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId', 'expectedSessionRevision', 'tier', 'idempotencyKey'],
      properties: {
        sessionId: { type: 'string' },
        expectedSessionRevision: { type: 'integer', minimum: 0 },
        tier: { type: 'string', enum: ['H1_question', 'H2_strategy', 'H3_partial_example', 'H4_worked_solution'] },
        conceptTag: { type: 'string' },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
      },
    },
  },
  {
    name: 'budds_submit_attempt',
    mode: 'write_score',
    idempotent: true,
    description: 'Submit the learner’s response and 1–5 confidence rating to Budds’ authoritative server-side scorer. Returns disclosure-permitted feedback, updated mastery rung, misconception tags, and next FSRS-7 review date.',
    inputSchema: submitAttemptInputSchema,
    outputSchema: submitAttemptOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId', 'expectedSessionRevision', 'learnerResponse', 'confidenceRating', 'idempotencyKey'],
      properties: {
        sessionId: { type: 'string' },
        expectedSessionRevision: { type: 'integer', minimum: 0 },
        learnerResponse: { type: 'string', minLength: 1, maxLength: 12000 },
        confidenceRating: { type: 'integer', minimum: 1, maximum: 5 },
        elapsedSeconds: { type: 'integer', minimum: 1, maximum: 14400 },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
      },
    },
  },
  {
    name: 'budds_log_misconception',
    mode: 'write',
    idempotent: true,
    description: 'Append an advisory tutoring observation to the learner’s Misconception Register. Cannot directly mutate authoritative Knowledge or Mastery state.',
    inputSchema: logMisconceptionInputSchema,
    outputSchema: logMisconceptionOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['subjectId', 'conceptId', 'pattern', 'triggerContext', 'idempotencyKey'],
      properties: {
        subjectId: { type: 'string' },
        conceptId: { type: 'string' },
        pattern: { type: 'string', minLength: 4, maxLength: 300 },
        triggerContext: { type: 'string', minLength: 4, maxLength: 500 },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
      },
    },
  },
  {
    name: 'budds_save_session_draft',
    mode: 'write',
    idempotent: true,
    description: 'Save partial session progress (phase, draft text, elapsed minutes) for seamless END SESSION handoff to Budds Web or Mobile.',
    inputSchema: saveSessionDraftInputSchema,
    outputSchema: saveSessionDraftOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId', 'expectedSessionRevision', 'phase', 'draftText', 'elapsedMinutes', 'idempotencyKey'],
      properties: {
        sessionId: { type: 'string' },
        expectedSessionRevision: { type: 'integer', minimum: 0 },
        phase: {
          type: 'string',
          enum: [
            'retrieval', 'objective', 'cold_attempt', 'explanation', 'worked_example',
            'faded_example', 'independent_application', 'confidence_teach_back',
            'misconception_feedback', 'next_review',
          ],
        },
        draftText: { type: 'string', maxLength: 12000 },
        elapsedMinutes: { type: 'integer', minimum: 0, maximum: 240 },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
      },
    },
  },
  {
    name: 'budds_manage_subject',
    mode: 'write',
    idempotent: true,
    description: 'Propose or confirm explicit learner-approved subject changes (enroll, pause, resume, maintenance, archive, priority) with feasibility impact preview. Requires confirmationToken to mutate.',
    inputSchema: manageSubjectInputSchema,
    outputSchema: manageSubjectOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'idempotencyKey'],
      properties: {
        action: { type: 'string', enum: ['enroll_proposal', 'pause', 'resume', 'maintenance', 'archive', 'set_priority'] },
        subjectId: { type: 'string' },
        proposedTitle: { type: 'string' },
        targetPriorityRank: { type: 'integer', minimum: 1, maximum: 20 },
        confirmationToken: { type: 'string' },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
      },
    },
  },
  {
    name: 'budds_reflow_week',
    mode: 'read_write',
    idempotent: true,
    description: 'Preview or commit a deterministic missed-session weekly schedule reflow across active subjects.',
    inputSchema: reflowWeekInputSchema,
    outputSchema: reflowWeekOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['mode', 'idempotencyKey'],
      properties: {
        mode: { type: 'string', enum: ['preview', 'accept'] },
        previewRevision: { type: 'string' },
        missedMinutes: { type: 'integer', minimum: 0, maximum: 1200 },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
      },
    },
  },
] as const

export const BUDDS_MCP_TOOL_MAP = new Map<BuddsMcpToolName, BuddsMcpToolDefinition>(
  BUDDS_MCP_TOOLS.map(tool => [tool.name, tool]),
)

import { z } from 'zod'

/**
 * Frozen Milestone M3 Budds Harness MCP Contract (`budds.harness-mcp.v1`).
 *
 * Pure TypeScript + Zod contract module with ZERO private SaaS/Convex imports
 * and ZERO side effects so it stays 100% aligned across all 4 lanes:
 * - Lane 1 (`web_open_weight`) — Budds Cloud open-weight default
 * - Lane 2 (`budds_bridge`) — Open-source MIT local companion / ACP bridge
 * - Lane 3 (`remote_mcp`) — Hosted Remote HTTPS MCP (`https://mcp.budds.app/v1`)
 * - Lane 4 (`byok_openrouter`) — BYOK / OpenRouter OAuth PKCE
 *
 * Governing invariants:
 * - Server-authoritative mastery (`ADR-0006`) & T0/T1/T2 provenance (`ADR-0009`)
 * - Learn Standard `#12` (caller-supplied identity rejection)
 * - Learn Standard `#20` (fail-closed structural & canary output isolation)
 */

export const BUDDS_HARNESS_MCP_CONTRACT_VERSION = 'budds.harness-mcp.v1' as const
export const BUDDS_REMOTE_MCP_ENDPOINT_URL = 'https://mcp.budds.app/v1' as const
export const BUDDS_SEALED_TODAY_DEEP_LINK_BASE = 'https://budds.app/app/learn/today' as const
export const LEARN_HARNESS_MCP_FEATURE_FLAG_ENV_KEY = 'LEARN_HARNESS_MCP_ENABLED' as const

export const BUDDS_HARNESS_MCP_TOOLS = Object.freeze([
  'budds_start_day',
  'budds_get_session_context',
  'budds_record_hint',
  'budds_submit_attempt',
  'budds_log_misconception',
  'budds_save_session_draft',
  'budds_manage_subject',
  'budds_reflow_week',
] as const)

export type BuddsHarnessMcpToolName = typeof BUDDS_HARNESS_MCP_TOOLS[number]
export type BuddsMcpToolName = BuddsHarnessMcpToolName

export const BUDDS_HARNESS_MCP_MUTATING_TOOLS = Object.freeze([
  'budds_record_hint',
  'budds_submit_attempt',
  'budds_log_misconception',
  'budds_save_session_draft',
  'budds_manage_subject',
  'budds_reflow_week',
] as const)

export type BuddsHarnessMcpMutatingToolName = typeof BUDDS_HARNESS_MCP_MUTATING_TOOLS[number]

export const BUDDS_HARNESS_LANES = Object.freeze([
  'web_open_weight',
  'budds_bridge',
  'remote_mcp',
  'byok_openrouter',
] as const)

export type BuddsHarnessLane = typeof BUDDS_HARNESS_LANES[number]

export interface BuddsHarnessLaneDescriptor {
  readonly lane: BuddsHarnessLane
  readonly laneNumber: 1 | 2 | 3 | 4
  readonly displayName: string
  readonly transport: 'budds_cloud_web' | 'local_stdio_acp_bridge' | 'remote_https_mcp' | 'byok_openrouter_pkce'
  readonly authoritativeBackend: 'convex_learn_v2'
  readonly supportsLocalLabSummary: boolean
}

export const BUDDS_HARNESS_LANE_DESCRIPTORS: Readonly<Record<BuddsHarnessLane, BuddsHarnessLaneDescriptor>> = Object.freeze({
  web_open_weight: Object.freeze({
    lane: 'web_open_weight',
    laneNumber: 1,
    displayName: 'Budds Cloud Open-Weight Default',
    transport: 'budds_cloud_web',
    authoritativeBackend: 'convex_learn_v2',
    supportsLocalLabSummary: false,
  }),
  budds_bridge: Object.freeze({
    lane: 'budds_bridge',
    laneNumber: 2,
    displayName: 'Budds Local Companion / ACP Bridge (MIT)',
    transport: 'local_stdio_acp_bridge',
    authoritativeBackend: 'convex_learn_v2',
    supportsLocalLabSummary: true,
  }),
  remote_mcp: Object.freeze({
    lane: 'remote_mcp',
    laneNumber: 3,
    displayName: 'Budds Hosted Remote HTTPS MCP',
    transport: 'remote_https_mcp',
    authoritativeBackend: 'convex_learn_v2',
    supportsLocalLabSummary: false,
  }),
  byok_openrouter: Object.freeze({
    lane: 'byok_openrouter',
    laneNumber: 4,
    displayName: 'BYOK / OpenRouter OAuth PKCE',
    transport: 'byok_openrouter_pkce',
    authoritativeBackend: 'convex_learn_v2',
    supportsLocalLabSummary: false,
  }),
})

export interface BuddsHarnessToolDescriptor {
  readonly name: BuddsHarnessMcpToolName
  readonly mode: 'read' | 'read_admit' | 'write' | 'write_score' | 'read_write'
  readonly requiresIdempotencyKey: 'never' | 'optional' | 'always' | 'on_accept'
  readonly requiresConfirmationTokenOnConfirm: boolean
  readonly mutatesKnowledgeLayer: boolean
  readonly canAwardMastery: boolean
}

export const BUDDS_HARNESS_TOOL_MANIFEST: Readonly<Record<BuddsHarnessMcpToolName, BuddsHarnessToolDescriptor>> = Object.freeze({
  budds_start_day: Object.freeze({
    name: 'budds_start_day',
    mode: 'read',
    requiresIdempotencyKey: 'never',
    requiresConfirmationTokenOnConfirm: false,
    mutatesKnowledgeLayer: false,
    canAwardMastery: false,
  }),
  budds_get_session_context: Object.freeze({
    name: 'budds_get_session_context',
    mode: 'read_admit',
    requiresIdempotencyKey: 'optional',
    requiresConfirmationTokenOnConfirm: false,
    mutatesKnowledgeLayer: false,
    canAwardMastery: false,
  }),
  budds_record_hint: Object.freeze({
    name: 'budds_record_hint',
    mode: 'write',
    requiresIdempotencyKey: 'always',
    requiresConfirmationTokenOnConfirm: false,
    mutatesKnowledgeLayer: false,
    canAwardMastery: false,
  }),
  budds_submit_attempt: Object.freeze({
    name: 'budds_submit_attempt',
    mode: 'write_score',
    requiresIdempotencyKey: 'always',
    requiresConfirmationTokenOnConfirm: false,
    mutatesKnowledgeLayer: true,
    canAwardMastery: true,
  }),
  budds_log_misconception: Object.freeze({
    name: 'budds_log_misconception',
    mode: 'write',
    requiresIdempotencyKey: 'always',
    requiresConfirmationTokenOnConfirm: false,
    mutatesKnowledgeLayer: false,
    canAwardMastery: false,
  }),
  budds_save_session_draft: Object.freeze({
    name: 'budds_save_session_draft',
    mode: 'write',
    requiresIdempotencyKey: 'always',
    requiresConfirmationTokenOnConfirm: false,
    mutatesKnowledgeLayer: false,
    canAwardMastery: false,
  }),
  budds_manage_subject: Object.freeze({
    name: 'budds_manage_subject',
    mode: 'write',
    requiresIdempotencyKey: 'always',
    requiresConfirmationTokenOnConfirm: true,
    mutatesKnowledgeLayer: false,
    canAwardMastery: false,
  }),
  budds_reflow_week: Object.freeze({
    name: 'budds_reflow_week',
    mode: 'read_write',
    requiresIdempotencyKey: 'on_accept',
    requiresConfirmationTokenOnConfirm: false,
    mutatesKnowledgeLayer: false,
    canAwardMastery: false,
  }),
})

// ============================================================================
// Shared Enums, Bounds & Format Patterns (Frozen `budds.harness-mcp.v1`)
// ============================================================================

export const M3_HARNESS_ENERGY_MODES = Object.freeze([
  'full_45',
  'standard_25',
  'minimum_15',
] as const)
export type M3HarnessEnergyMode = typeof M3_HARNESS_ENERGY_MODES[number]

export const M3_HARNESS_HINT_TIER_CODES = Object.freeze([
  'H1_question',
  'H2_strategy',
  'H3_partial_example',
  'H4_worked_solution',
] as const)
export type M3HarnessHintTierCode = typeof M3_HARNESS_HINT_TIER_CODES[number]

export const M3_HARNESS_PROVENANCE_TIERS = Object.freeze([
  'T0',
  'T1',
  'T2',
] as const)
export type M3HarnessProvenanceTier = typeof M3_HARNESS_PROVENANCE_TIERS[number]

export const M3_HARNESS_T2_REQUIRED_LABEL = 'not source-checked' as const

export const M3_HARNESS_T2_TEACHING_USES = Object.freeze([
  'analogy',
  'example',
  'prerequisite_bridge',
  'practice_prompt',
  'simulation',
] as const)
export type M3HarnessT2TeachingUse = typeof M3_HARNESS_T2_TEACHING_USES[number]

export const M3_HARNESS_ASSESSMENT_MODES = Object.freeze([
  'guided_or_practice',
  'sealed_in_app_preferred',
] as const)
export type M3HarnessAssessmentMode = typeof M3_HARNESS_ASSESSMENT_MODES[number]

export const M3_HARNESS_SESSION_PHASES = Object.freeze([
  'orient',
  'guided_practice',
  'independent_check',
  'paused_partial',
] as const)
export type M3HarnessSessionPhase = typeof M3_HARNESS_SESSION_PHASES[number]

export const M3_HARNESS_SUBJECT_LIFECYCLES = Object.freeze([
  'active',
  'maintenance',
  'paused',
  'archived',
] as const)
export type M3HarnessSubjectLifecycle = typeof M3_HARNESS_SUBJECT_LIFECYCLES[number]

export const M3_HARNESS_SUBJECT_PRIORITIES = Object.freeze([
  'high',
  'medium',
  'low',
] as const)
export type M3HarnessSubjectPriority = typeof M3_HARNESS_SUBJECT_PRIORITIES[number]

export const M3_HARNESS_SUBJECT_ACTIONS = Object.freeze([
  'enroll_proposal',
  'pause',
  'resume',
  'maintenance',
  'archive',
  'set_priority',
] as const)
export type M3HarnessSubjectAction = typeof M3_HARNESS_SUBJECT_ACTIONS[number]

export const M3_HARNESS_MASTERY_RUNGS = Object.freeze([
  'unseen',
  'practising',
  'independent',
  'retained',
  'needs_review',
] as const)
export type M3HarnessMasteryRung = typeof M3_HARNESS_MASTERY_RUNGS[number]

export const M3_HARNESS_LOCAL_LAB_RUNNERS = Object.freeze([
  'python',
  'javascript',
  'typescript',
  'sql',
  'git',
] as const)
export type M3HarnessLocalLabRunner = typeof M3_HARNESS_LOCAL_LAB_RUNNERS[number]

export const M3_HARNESS_ERROR_CODES = Object.freeze([
  'invalid_input',
  'invalid_output',
  'forbidden_identity_field',
  'learn_standard_20_violation',
  't2_mastery_forbidden',
  'sealed_assessment_in_app_required',
  'confirmation_token_required',
  'confirmation_token_invalid',
  'confirmation_token_expired',
  'idempotency_key_conflict',
  'revision_conflict',
  'preview_revision_mismatch',
  'local_lab_lane_unsupported',
  'capability_disabled',
  'not_found',
] as const)
export type M3HarnessErrorCode = typeof M3_HARNESS_ERROR_CODES[number]

export const M3_HARNESS_LIMITS = Object.freeze({
  maxActiveSubjects: 24,
  maxExcerpts: 16,
  maxExcerptChars: 2_400,
  maxT2Scaffolds: 8,
  maxT2ScaffoldChars: 2_000,
  maxDraftChars: 12_000,
  maxResponseChars: 12_000,
  maxFeedbackChars: 4_000,
  maxBriefingSummaryChars: 2_000,
  maxLearnerBriefSummaryChars: 1_200,
  maxExplicitPreferences: 12,
  maxExplicitPreferenceChars: 200,
  maxMisconceptionTags: 12,
  maxMisconceptionTagChars: 80,
  maxMisconceptionPatternChars: 300,
  maxMisconceptionTriggerChars: 1_000,
  maxReflowChanges: 64,
  maxActiveStudySeconds: 86_400,
  maxObjectScanDepth: 24,
} as const)

export const M3_HARNESS_SAFE_ID_RE = /^[A-Za-z0-9_-]{8,96}$/u
export const M3_HARNESS_STEP_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u
export const M3_HARNESS_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/u
export const M3_HARNESS_CITATION_ALIAS_RE = /^src_[a-z0-9][a-z0-9_-]{3,47}$/u
export const M3_HARNESS_CONFIRMATION_TOKEN_RE = /^cnf_[A-Za-z0-9_-]{16,128}$/u
export const M3_HARNESS_LAB_SIGNATURE_RE = /^sig_[A-Za-z0-9_-]{32,256}$/u
export const M3_HARNESS_SHA256_HEX_RE = /^[a-f0-9]{64}$/u
export const M3_HARNESS_ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u

// Prohibited C0 control chars (excluding TAB, LF, CR), DEL, C1 controls, and bidi overrides.
// eslint-disable-next-line no-control-regex
const PROHIBITED_CONTROL_OR_BIDI_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/u

function hasUnpairedSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true
      i++
    }
    else if (code >= 0xDC00 && code <= 0xDFFF) {
      return true
    }
  }
  return false
}

export function isSafeHarnessText(value: string): boolean {
  return !hasUnpairedSurrogate(value) && !PROHIBITED_CONTROL_OR_BIDI_RE.test(value)
}

function safeTextSchema(min: number, max: number) {
  return z
    .string()
    .min(min)
    .max(max)
    .refine(isSafeHarnessText, 'Text contains prohibited control, bidi, or unpaired surrogate characters')
}

export function isValidBuddsSealedDeepLinkUrl(rawUrl: string): boolean {
  if (!isSafeHarnessText(rawUrl) || rawUrl.length > 512) return false
  if (rawUrl.includes('#')) return false
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  }
  catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.origin !== 'https://budds.app') return false
  if (parsed.username !== '' || parsed.password !== '') return false
  if (parsed.pathname !== '/app/learn/today') return false
  if (parsed.hash !== '') return false

  let sessionIdValue: string | null = null
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key !== 'sessionId') return false
    if (sessionIdValue !== null) return false
    if (!M3_HARNESS_SAFE_ID_RE.test(value)) return false
    sessionIdValue = value
  }
  if (sessionIdValue !== null) {
    if (parsed.search !== `?sessionId=${sessionIdValue}`) return false
  }
  else if (parsed.search !== '' || rawUrl.includes('?')) {
    return false
  }
  return true
}

const safeIdSchema = z.string().regex(M3_HARNESS_SAFE_ID_RE, 'Identifier must match safe Budds ID format (8..96 chars)')
const idempotencyKeySchema = z.string().regex(M3_HARNESS_IDEMPOTENCY_KEY_RE, 'idempotencyKey must be 8..128 safe characters')
const isoDateSchema = z.string().regex(M3_HARNESS_ISO_DATE_RE, 'Date must be YYYY-MM-DD')
const sealedDeepLinkUrlSchema = z
  .string()
  .refine(isValidBuddsSealedDeepLinkUrl, `sealedDeepLinkUrl must be a valid ${BUDDS_SEALED_TODAY_DEEP_LINK_BASE} URL`)

export const buddsHarnessLaneSchema = z.enum(BUDDS_HARNESS_LANES)
export const buddsHarnessMcpToolNameSchema = z.enum(BUDDS_HARNESS_MCP_TOOLS)

export const buddsHarnessMcpErrorSchema = z.object({
  code: z.enum(M3_HARNESS_ERROR_CODES),
  message: safeTextSchema(1, 500),
  retryable: z.boolean(),
}).strict()

export type BuddsHarnessMcpError = z.infer<typeof buddsHarnessMcpErrorSchema>

export class BuddsHarnessContractError extends Error {
  readonly code: M3HarnessErrorCode
  readonly retryable: boolean
  readonly contractError: BuddsHarnessMcpError

  constructor(error: BuddsHarnessMcpError) {
    super(error.message)
    this.name = 'BuddsHarnessContractError'
    this.code = error.code
    this.retryable = error.retryable
    this.contractError = error
  }
}

// ============================================================================
// Learn Standard #12: Caller-Supplied Identity Field Rejection
// ============================================================================

function normalizeForbiddenKeyName(key: string): string {
  return key.replace(/[_-]/gu, '').toLowerCase()
}

export const LEARN_STANDARD_12_FORBIDDEN_INPUT_KEYS = Object.freeze([
  'userId',
  'ownerId',
  'tenantId',
  'tokenIdentifier',
  'ownerUserId',
  'actorUserId',
  'callerUserId',
  'subjectUserId',
  'accountId',
  'clerkUserId',
  'learnerId',
  'subjectOwnerId',
  'actorId',
  'user_id',
  'owner_id',
  'tenant_id',
  'token_identifier',
] as const)

const FORBIDDEN_IDENTITY_KEY_SET: ReadonlySet<string> = new Set(
  LEARN_STANDARD_12_FORBIDDEN_INPUT_KEYS.map(normalizeForbiddenKeyName),
)

export interface ForbiddenIdentityKeyMatch {
  readonly path: string
  readonly key: string
}

/**
 * Recursively detects caller-supplied identity fields (`userId`, `ownerId`,
 * `tenantId`, `tokenIdentifier`, etc.) anywhere in a tool input payload (Learn Standard `#12`).
 * Fails closed if nesting exceeds `M3_HARNESS_LIMITS.maxObjectScanDepth`.
 */
export function detectForbiddenCallerIdentityKeys(
  payload: unknown,
  maxDepth: number = M3_HARNESS_LIMITS.maxObjectScanDepth,
): ForbiddenIdentityKeyMatch[] {
  const matches: ForbiddenIdentityKeyMatch[] = []
  const seen = new WeakSet<object>()

  function walk(value: unknown, path: string, depth: number): void {
    if (value === null || value === undefined || typeof value !== 'object') return
    if (depth > maxDepth) {
      matches.push({ path, key: '<max_depth_exceeded>' })
      return
    }
    if (seen.has(value)) return
    seen.add(value)

    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        walk(value[i], `${path}[${i}]`, depth + 1)
      }
      return
    }

    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = path ? `${path}.${key}` : key
      if (FORBIDDEN_IDENTITY_KEY_SET.has(normalizeForbiddenKeyName(key))) {
        matches.push({ path: nextPath, key })
      }
      walk(entry, nextPath, depth + 1)
    }
  }

  walk(payload, '$', 0)
  return matches
}

// ============================================================================
// Learn Standard #20: Forbidden Keys & Deep Canary Non-Leak Isolation
// ============================================================================

export const M3_LEARN_STANDARD_20_FORBIDDEN_KEYS = Object.freeze([
  'assessmentContract',
  'assessmentRubricSnapshot',
  'rubric',
  'rubricCriteria',
  'rubricSnapshot',
  'rubricWeights',
  'rawRubric',
  'criteria',
  'criteriaKeys',
  'criterionResults',
  'criterionWeights',
  'essentialCriterionKeys',
  'passingScorePercent',
  'passThreshold',
  'scoringThreshold',
  'weightPercent',
  'answerKey',
  'answer_key',
  'correctAnswer',
  'correct_answer',
  'expectedAnswer',
  'expected_answer',
  'modelAnswer',
  'model_answer',
  'gradingCriteria',
  'grading_criteria',
  'gradingGuide',
  'grading_guide',
  'scoringPrompt',
  'scoring_prompt',
  'scoringBinding',
  'scoringSpec',
  'scorerNotes',
  'heldOutPrompt',
  'held_out_prompt',
  'heldOutAssessment',
  'heldOutQuestion',
  'heldOutItem',
  'heldOutItems',
  'hiddenDelayedCheckPool',
  'unseenPrompt',
  'internalModelProbabilities',
  'internal_model_probabilities',
  'internalMasteryFormula',
  'rawFolderSecret',
  'raw_folder_secret',
  'caseAlias',
  'generatorVersion',
  'providerRequestId',
  'providerModel',
  'modelRoutingVersion',
  'teachingExecutionRef',
  'verificationReceipt',
  'remediationManifestJson',
  'bindingManifestJson',
] as const)

/** Backwards-compatible alias for Learn Standard #20 forbidden sealed assessment keys. */
export const FORBIDDEN_SEALED_ASSESSMENT_KEYS = M3_LEARN_STANDARD_20_FORBIDDEN_KEYS

const FORBIDDEN_OUTPUT_KEY_NORMALIZED_SET: ReadonlySet<string> = new Set(
  M3_LEARN_STANDARD_20_FORBIDDEN_KEYS.map(normalizeForbiddenKeyName),
)

// Ordinary English words that remain forbidden as object keys, quoted JSON keys, or `key=value`,
// but are allowed as unquoted prose before a colon (e.g., "Filter rows using these criteria: age >= 18.").
const UNQUOTED_COLON_PROSE_ALLOWLIST: ReadonlySet<string> = new Set(['criteria'])

// Detects forbidden key names embedded inside serialized JSON (including backslash-escaped quotes)
// or unquoted `key: value` / `key=value` snippets inside string fields.
const EMBEDDED_JSON_KEY_RE = /(?:\\*(["'])([A-Za-z_][A-Za-z0-9_-]{2,64})\\*\1|\b([A-Za-z_][A-Za-z0-9_-]{2,64}))\s*([:=])/gu

const NON_SPACE_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const NON_ASCII_SYMBOL_RE = /[^\x20-\x7E]/u

function normalizeForCanaryScan(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

function compactForCanaryScan(value: string): string {
  return normalizeForCanaryScan(value).replace(/\s+/gu, '')
}

export interface LearnStandard20OutputViolation {
  readonly path: string
  readonly kind:
    | 'forbidden_key'
    | 'forbidden_json_string_key'
    | 'canary_leak'
    | 'concatenated_canary_leak'
    | 'max_depth_exceeded'
  /** Opaque diagnostic detail — never echoes raw secret canary strings. */
  readonly detail: string
}

export type LearnStandard20OutputValidationResult =
  | { readonly ok: true, readonly violations: readonly [] }
  | { readonly ok: false, readonly violations: readonly LearnStandard20OutputViolation[] }

interface CompiledCanary {
  readonly index: number
  readonly normalized: string
  readonly compact: string | null
}

function compileCanaries(canaries: readonly string[]): CompiledCanary[] {
  const compiled: CompiledCanary[] = []
  for (let i = 0; i < canaries.length; i++) {
    const raw = canaries[i]
    if (typeof raw !== 'string') continue
    const normalized = normalizeForCanaryScan(raw)
    if (normalized.length < 2) continue
    const compact = compactForCanaryScan(raw)
    const needsCompact = NON_SPACE_SCRIPT_RE.test(normalized)
      || NON_ASCII_SYMBOL_RE.test(compact)
      || !/[a-z0-9]/iu.test(compact)
    compiled.push({
      index: i,
      normalized,
      compact: needsCompact && compact.length >= 2 ? compact : null,
    })
  }
  return compiled
}

function tryExtractEmbeddedJsonValues(text: string): unknown[] {
  const results: unknown[] = []
  const trimmed = text.trim()
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      results.push(JSON.parse(trimmed))
      return results
    }
    catch {
      // Fall through to embedded block scan
    }
  }
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      results.push(JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)))
    }
    catch {
      // Malformed snippet handled by EMBEDDED_JSON_KEY_RE scan
    }
  }
  return results
}

/**
 * Recursive, fail-closed Learn Standard `#20` output isolation validator.
 *
 * Checks every tool output across:
 * 1. All object keys (root & arbitrarily nested, case/separator normalized).
 * 2. JSON-encoded string values (parsed recursively AND scanned for embedded JSON/escaped keys).
 * 3. Every string field against secret rubric/answer-key/held-out-prompt canaries
 *    (including CJK/non-space-delimited and symbol-only canaries).
 * 4. Cross-field concatenated strings (split-payload exfiltration guard).
 */
export function validateLearnStandard20OutputIsolation(
  payload: unknown,
  options: {
    readonly canaries?: readonly string[]
    readonly maxDepth?: number
  } = {},
): LearnStandard20OutputValidationResult {
  const maxDepth = options.maxDepth ?? M3_HARNESS_LIMITS.maxObjectScanDepth
  const compiledCanaries = compileCanaries(options.canaries ?? [])
  const violations: LearnStandard20OutputViolation[] = []
  const collectedStrings: string[] = []
  const seen = new WeakSet<object>()

  function checkStringForCanariesAndJsonKeys(text: string, path: string, depth: number): void {
    if (text.length === 0) return
    collectedStrings.push(text)

    // 1. Scan for forbidden JSON or key[:=] tokens even in escaped/partial strings.
    EMBEDDED_JSON_KEY_RE.lastIndex = 0
    let match: RegExpExecArray | null = EMBEDDED_JSON_KEY_RE.exec(text)
    while (match !== null) {
      const quotedKey = match[2]
      const unquotedKey = match[3]
      const separator = match[4]
      const candidateKey = quotedKey ?? unquotedKey
      const normalizedCandidate = candidateKey ? normalizeForbiddenKeyName(candidateKey) : ''
      const skipUnquotedProse = !quotedKey && separator === ':' && UNQUOTED_COLON_PROSE_ALLOWLIST.has(normalizedCandidate)
      if (candidateKey && !skipUnquotedProse && FORBIDDEN_OUTPUT_KEY_NORMALIZED_SET.has(normalizedCandidate)) {
        violations.push({
          path,
          kind: 'forbidden_json_string_key',
          detail: `Forbidden Learn #20 key "${candidateKey}" detected inside serialized string`,
        })
      }
      match = EMBEDDED_JSON_KEY_RE.exec(text)
    }

    // 2. Recursively inspect valid JSON embedded inside string fields.
    if (depth < maxDepth && (text.includes('{') || text.includes('['))) {
      for (const parsed of tryExtractEmbeddedJsonValues(text)) {
        if (parsed !== null && typeof parsed === 'object') {
          walk(parsed, `${path}<json>`, depth + 1, true)
        }
      }
    }

    // 3. Scan string against secret canaries (never reflecting secret string in detail).
    if (compiledCanaries.length > 0) {
      const normalizedText = normalizeForCanaryScan(text)
      const compactText = compactForCanaryScan(text)
      for (const canary of compiledCanaries) {
        if (
          normalizedText.includes(canary.normalized)
          || (canary.compact !== null && compactText.includes(canary.compact))
        ) {
          violations.push({
            path,
            kind: 'canary_leak',
            detail: `Secret Learn #20 canary[${canary.index}] matched in output string`,
          })
        }
      }
    }
  }

  function walk(value: unknown, path: string, depth: number, fromJsonString: boolean): void {
    if (value === null || value === undefined) return
    if (typeof value === 'string') {
      checkStringForCanariesAndJsonKeys(value, path, depth)
      return
    }
    if (typeof value !== 'object') return

    if (depth > maxDepth) {
      violations.push({
        path,
        kind: 'max_depth_exceeded',
        detail: `Output object exceeded max scan depth (${maxDepth})`,
      })
      return
    }

    if (seen.has(value)) return
    seen.add(value)

    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        walk(value[i], `${path}[${i}]`, depth + 1, fromJsonString)
      }
      return
    }

    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = `${path}.${key}`
      if (FORBIDDEN_OUTPUT_KEY_NORMALIZED_SET.has(normalizeForbiddenKeyName(key))) {
        violations.push({
          path: nextPath,
          kind: fromJsonString ? 'forbidden_json_string_key' : 'forbidden_key',
          detail: `Forbidden Learn #20 key "${key}" present in output`,
        })
      }
      walk(entry, nextPath, depth + 1, fromJsonString)
    }
  }

  walk(payload, '$', 0, false)

  // 4. Cross-field concatenation check for split-across-field canary exfiltration.
  if (compiledCanaries.length > 0 && collectedStrings.length > 1) {
    const combinedSpaced = normalizeForCanaryScan(collectedStrings.join(' '))
    const combinedJoined = normalizeForCanaryScan(collectedStrings.join(''))
    const combinedCompact = compactForCanaryScan(collectedStrings.join(''))
    for (const canary of compiledCanaries) {
      const alreadyReported = violations.some(
        v => v.kind === 'canary_leak' && v.detail.includes(`canary[${canary.index}]`),
      )
      if (alreadyReported) continue
      if (
        combinedSpaced.includes(canary.normalized)
        || combinedJoined.includes(canary.normalized)
        || (canary.compact !== null && combinedCompact.includes(canary.compact))
      ) {
        violations.push({
          path: '$<concatenated>',
          kind: 'concatenated_canary_leak',
          detail: `Secret Learn #20 canary[${canary.index}] matched across concatenated output fields`,
        })
      }
    }
  }

  if (violations.length > 0) {
    return { ok: false, violations }
  }
  return { ok: true, violations: [] }
}

export class SealedAssessmentLeakError extends BuddsHarnessContractError {
  readonly leakedPaths: string[]
  readonly violations: readonly LearnStandard20OutputViolation[]

  constructor(violations: readonly LearnStandard20OutputViolation[]) {
    const leakedPaths = violations.map(v => v.path)
    const detail = violations[0]?.detail ?? 'Sealed assessment violation'
    super({
      code: 'learn_standard_20_violation',
      message: `Blocked MCP payload violating Learn Standard #20 (${detail})`,
      retryable: false,
    })
    this.name = 'SealedAssessmentLeakError'
    this.leakedPaths = leakedPaths
    this.violations = violations
  }
}

export function findSealedAssessmentLeaks(
  value: unknown,
  options: { readonly canaries?: readonly string[], readonly maxDepth?: number } = {},
): string[] {
  const result = validateLearnStandard20OutputIsolation(value, options)
  return result.ok ? [] : result.violations.map(v => v.path)
}

export function assertNoSealedAssessmentLeak<T>(
  payload: T,
  options: { readonly canaries?: readonly string[], readonly maxDepth?: number } = {},
): T {
  const result = validateLearnStandard20OutputIsolation(payload, options)
  if (!result.ok) {
    throw new SealedAssessmentLeakError(result.violations)
  }
  return payload
}

// ============================================================================
// Tool 1: `budds_start_day`
// ============================================================================

export const buddsStartDayInputSchema = z.object({
  energyMode: z.enum(M3_HARNESS_ENERGY_MODES).optional(),
  timezone: safeTextSchema(1, 80).optional(),
  localDate: isoDateSchema.optional(),
}).strict()

export type BuddsStartDayInput = z.infer<typeof buddsStartDayInputSchema>

const startDaySubjectSummarySchema = z.object({
  learningVoidId: safeIdSchema,
  title: safeTextSchema(1, 160),
  lifecycle: z.enum(M3_HARNESS_SUBJECT_LIFECYCLES),
  priority: z.enum(M3_HARNESS_SUBJECT_PRIORITIES),
  overdueFsrs7ReviewsCount: z.number().int().min(0).max(10_000),
  nextObjectiveId: safeIdSchema.nullable(),
  nextObjectiveTitle: safeTextSchema(1, 200).nullable(),
}).strict()

const startDayPrioritySessionSchema = z.object({
  studySessionId: safeIdSchema,
  learningVoidId: safeIdSchema,
  objectiveId: safeIdSchema,
  objectiveTitle: safeTextSchema(1, 200),
  estimatedMinutes: z.number().int().min(5).max(120),
  assessmentMode: z.enum(M3_HARNESS_ASSESSMENT_MODES),
  sealedDeepLinkUrl: sealedDeepLinkUrlSchema.nullable(),
}).strict().superRefine((data, ctx) => {
  if (data.assessmentMode === 'sealed_in_app_preferred' && data.sealedDeepLinkUrl === null) {
    ctx.addIssue({
      code: 'custom',
      path: ['sealedDeepLinkUrl'],
      message: 'sealedDeepLinkUrl is required when prioritySession is sealed_in_app_preferred',
    })
  }
  if (data.assessmentMode === 'guided_or_practice' && data.sealedDeepLinkUrl !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['sealedDeepLinkUrl'],
      message: 'sealedDeepLinkUrl must be null when assessmentMode is guided_or_practice',
    })
  }
})

export const buddsStartDayOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  energyMode: z.enum(M3_HARNESS_ENERGY_MODES),
  recommendedDurationMinutes: z.number().int().min(15).max(120),
  briefingSummary: safeTextSchema(1, M3_HARNESS_LIMITS.maxBriefingSummaryChars),
  activeSubjects: z.array(startDaySubjectSummarySchema).max(M3_HARNESS_LIMITS.maxActiveSubjects),
  overdueFsrs7ReviewsCount: z.number().int().min(0).max(10_000),
  prioritySession: startDayPrioritySessionSchema.nullable(),
  minimumDayOption: z.object({
    energyMode: z.literal('minimum_15'),
    durationMinutes: z.literal(15),
    studySessionId: safeIdSchema.nullable(),
    summary: safeTextSchema(1, 500),
  }).strict(),
  hasHighStakesSealedCheck: z.boolean(),
  sealedInAppPreferredSignal: z.object({
    required: z.boolean(),
    reason: safeTextSchema(1, 500).nullable(),
    sealedDeepLinkUrl: sealedDeepLinkUrlSchema.nullable(),
  }).strict(),
}).strict().superRefine((data, ctx) => {
  if (data.prioritySession?.assessmentMode === 'sealed_in_app_preferred' && !data.hasHighStakesSealedCheck) {
    ctx.addIssue({
      code: 'custom',
      path: ['hasHighStakesSealedCheck'],
      message: 'hasHighStakesSealedCheck must be true when prioritySession is sealed_in_app_preferred',
    })
  }
  if (data.hasHighStakesSealedCheck !== data.sealedInAppPreferredSignal.required) {
    ctx.addIssue({
      code: 'custom',
      path: ['sealedInAppPreferredSignal', 'required'],
      message: 'sealedInAppPreferredSignal.required must match hasHighStakesSealedCheck',
    })
  }
  if (data.sealedInAppPreferredSignal.required) {
    if (data.sealedInAppPreferredSignal.sealedDeepLinkUrl === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['sealedInAppPreferredSignal', 'sealedDeepLinkUrl'],
        message: 'sealedDeepLinkUrl is required when sealedInAppPreferredSignal.required is true',
      })
    }
    if (data.sealedInAppPreferredSignal.reason === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['sealedInAppPreferredSignal', 'reason'],
        message: 'reason is required when sealedInAppPreferredSignal.required is true',
      })
    }
  }
  else if (data.sealedInAppPreferredSignal.sealedDeepLinkUrl !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['sealedInAppPreferredSignal', 'sealedDeepLinkUrl'],
      message: 'sealedDeepLinkUrl must be null when sealedInAppPreferredSignal.required is false',
    })
  }
})

export type BuddsStartDayOutput = z.infer<typeof buddsStartDayOutputSchema>

// ============================================================================
// Tool 2: `budds_get_session_context`
// ============================================================================

export const buddsGetSessionContextInputSchema = z.object({
  studySessionId: safeIdSchema,
  idempotencyKey: idempotencyKeySchema.optional(),
  includePriorDraft: z.boolean().optional(),
}).strict()

export type BuddsGetSessionContextInput = z.infer<typeof buddsGetSessionContextInputSchema>

const permittedExcerptSchema = z.object({
  citationAlias: z.string().regex(M3_HARNESS_CITATION_ALIAS_RE, 'citationAlias must be an opaque src_* alias'),
  provenanceTier: z.enum(['T0', 'T1']),
  rightsStatus: z.literal('permitted'),
  sourceTitle: safeTextSchema(1, 240),
  excerptText: safeTextSchema(1, M3_HARNESS_LIMITS.maxExcerptChars),
}).strict()

const t2ExploratoryScaffoldSchema = z.object({
  provenanceTier: z.literal('T2'),
  provenanceLabel: z.literal(M3_HARNESS_T2_REQUIRED_LABEL),
  t2TeachingUse: z.enum(M3_HARNESS_T2_TEACHING_USES),
  awardsMastery: z.literal(false),
  countsAsT0Evidence: z.literal(false),
  text: safeTextSchema(1, M3_HARNESS_LIMITS.maxT2ScaffoldChars),
}).strict()

const priorSessionDraftSchema = z.object({
  phase: z.enum(M3_HARNESS_SESSION_PHASES),
  draftText: safeTextSchema(0, M3_HARNESS_LIMITS.maxDraftChars),
  activeStudySeconds: z.number().int().min(0).max(M3_HARNESS_LIMITS.maxActiveStudySeconds),
  savedAt: z.number().int().min(0),
}).strict()

const boundedLearnerBriefSchema = z.object({
  knowledgeSummary: safeTextSchema(1, M3_HARNESS_LIMITS.maxLearnerBriefSummaryChars),
  supportSummary: safeTextSchema(1, M3_HARNESS_LIMITS.maxLearnerBriefSummaryChars),
  explicitPreferences: z
    .array(safeTextSchema(1, M3_HARNESS_LIMITS.maxExplicitPreferenceChars))
    .max(M3_HARNESS_LIMITS.maxExplicitPreferences),
}).strict()

export const buddsGetSessionContextOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  studySessionId: safeIdSchema,
  learningVoidId: safeIdSchema,
  sessionRevision: z.number().int().min(1),
  assessmentRevision: z.number().int().min(1),
  objectiveId: safeIdSchema,
  objectiveCapability: safeTextSchema(1, 1_000),
  currentPhase: z.enum(M3_HARNESS_SESSION_PHASES),
  assessmentMode: z.enum(M3_HARNESS_ASSESSMENT_MODES),
  sealedDeepLinkUrl: sealedDeepLinkUrlSchema.nullable(),
  externalHintDeliveryAllowed: z.boolean(),
  permittedExcerpts: z.array(permittedExcerptSchema).max(M3_HARNESS_LIMITS.maxExcerpts),
  t2ExploratoryScaffolds: z.array(t2ExploratoryScaffoldSchema).max(M3_HARNESS_LIMITS.maxT2Scaffolds).optional(),
  priorDraft: priorSessionDraftSchema.nullable(),
  learnerBrief: boundedLearnerBriefSchema,
}).strict().superRefine((data, ctx) => {
  if (data.assessmentMode === 'sealed_in_app_preferred') {
    if (data.sealedDeepLinkUrl === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['sealedDeepLinkUrl'],
        message: 'sealedDeepLinkUrl is required when assessmentMode is sealed_in_app_preferred',
      })
    }
    if (data.externalHintDeliveryAllowed) {
      ctx.addIssue({
        code: 'custom',
        path: ['externalHintDeliveryAllowed'],
        message: 'externalHintDeliveryAllowed must be false when assessmentMode is sealed_in_app_preferred',
      })
    }
  }
  else if (data.sealedDeepLinkUrl !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['sealedDeepLinkUrl'],
      message: 'sealedDeepLinkUrl must be null when assessmentMode is guided_or_practice',
    })
  }
})

export type BuddsGetSessionContextOutput = z.infer<typeof buddsGetSessionContextOutputSchema>

// ============================================================================
// Tool 3: `budds_record_hint`
// ============================================================================

export const buddsRecordHintInputSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  studySessionId: safeIdSchema,
  expectedSessionRevision: z.number().int().min(1),
  hintTierCode: z.enum(M3_HARNESS_HINT_TIER_CODES),
  stepKey: z.string().regex(M3_HARNESS_STEP_KEY_RE, 'Invalid stepKey').optional(),
}).strict()

export type BuddsRecordHintInput = z.infer<typeof buddsRecordHintInputSchema>

export const buddsRecordHintOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  studySessionId: safeIdSchema,
  sessionRevision: z.number().int().min(1),
  hintTierCode: z.enum(M3_HARNESS_HINT_TIER_CODES),
  currentHintTier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  attemptMode: z.literal('guided'),
  awardsMastery: z.literal(false),
  idempotentReplay: z.boolean(),
}).strict()

export type BuddsRecordHintOutput = z.infer<typeof buddsRecordHintOutputSchema>

// ============================================================================
// Tool 4: `budds_submit_attempt`
// ============================================================================

export const localLabSummarySchema = z.object({
  runner: z.enum(M3_HARNESS_LOCAL_LAB_RUNNERS),
  passedCount: z.number().int().min(0).max(10_000),
  failedCount: z.number().int().min(0).max(10_000),
  stdoutSha256: z.string().regex(M3_HARNESS_SHA256_HEX_RE, 'stdoutSha256 must be a 64-char lowercase hex SHA-256 digest'),
  diffStats: z.object({
    filesChanged: z.number().int().min(0).max(500),
    insertions: z.number().int().min(0).max(100_000),
    deletions: z.number().int().min(0).max(100_000),
  }).strict(),
  signature: z.string().regex(M3_HARNESS_LAB_SIGNATURE_RE, 'signature must be a valid signed local lab receipt'),
  signedAt: z.number().int().min(1),
}).strict()

export type LocalLabSummary = z.infer<typeof localLabSummarySchema>

export const buddsSubmitAttemptInputSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  studySessionId: safeIdSchema,
  expectedSessionRevision: z.number().int().min(1),
  expectedAssessmentRevision: z.number().int().min(1),
  response: safeTextSchema(1, M3_HARNESS_LIMITS.maxResponseChars),
  confidence: z.number().int().min(1).max(5),
  provenanceBasis: z.enum(M3_HARNESS_PROVENANCE_TIERS).optional(),
  localLabSummary: localLabSummarySchema.optional(),
}).strict()

export type BuddsSubmitAttemptInput = z.infer<typeof buddsSubmitAttemptInputSchema>

export const buddsSubmitAttemptOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  studySessionId: safeIdSchema,
  submissionId: safeIdSchema,
  sessionRevision: z.number().int().min(1),
  attemptMode: z.enum(['independent', 'guided']),
  provenanceTier: z.enum(M3_HARNESS_PROVENANCE_TIERS),
  awardsMastery: z.boolean(),
  satisfiesT0Mastery: z.boolean(),
  disclosurePermittedFeedback: safeTextSchema(1, M3_HARNESS_LIMITS.maxFeedbackChars),
  updatedMasteryRung: z.enum(M3_HARNESS_MASTERY_RUNGS),
  misconceptionTags: z
    .array(safeTextSchema(1, M3_HARNESS_LIMITS.maxMisconceptionTagChars))
    .max(M3_HARNESS_LIMITS.maxMisconceptionTags),
  nextFsrs7ReviewDate: isoDateSchema.nullable(),
  idempotentReplay: z.boolean(),
}).strict().superRefine((data, ctx) => {
  if (data.provenanceTier !== 'T0') {
    if (data.awardsMastery) {
      ctx.addIssue({
        code: 'custom',
        path: ['awardsMastery'],
        message: `Provenance tier ${data.provenanceTier} cannot award mastery (ADR-0009 requires T0)`,
      })
    }
    if (data.satisfiesT0Mastery) {
      ctx.addIssue({
        code: 'custom',
        path: ['satisfiesT0Mastery'],
        message: `Provenance tier ${data.provenanceTier} cannot satisfy T0 mastery (ADR-0009 requires T0)`,
      })
    }
  }
  if (data.attemptMode === 'guided') {
    if (data.awardsMastery) {
      ctx.addIssue({
        code: 'custom',
        path: ['awardsMastery'],
        message: 'Guided attempts cannot award mastery',
      })
    }
    if (data.satisfiesT0Mastery) {
      ctx.addIssue({
        code: 'custom',
        path: ['satisfiesT0Mastery'],
        message: 'Guided attempts cannot satisfy T0 mastery',
      })
    }
  }
  if (data.awardsMastery && !data.satisfiesT0Mastery) {
    ctx.addIssue({
      code: 'custom',
      path: ['satisfiesT0Mastery'],
      message: 'Mastery awards require satisfiesT0Mastery to be true',
    })
  }
})

export type BuddsSubmitAttemptOutput = z.infer<typeof buddsSubmitAttemptOutputSchema>

// ============================================================================
// Tool 5: `budds_log_misconception`
// ============================================================================

export const buddsLogMisconceptionInputSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  studySessionId: safeIdSchema,
  conceptId: safeIdSchema,
  pattern: safeTextSchema(1, M3_HARNESS_LIMITS.maxMisconceptionPatternChars),
  triggerContext: safeTextSchema(1, M3_HARNESS_LIMITS.maxMisconceptionTriggerChars),
}).strict()

export type BuddsLogMisconceptionInput = z.infer<typeof buddsLogMisconceptionInputSchema>

export const buddsLogMisconceptionOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  observationId: safeIdSchema,
  conceptId: safeIdSchema,
  layer: z.literal('support_advisory'),
  awardsMastery: z.literal(false),
  mutatesKnowledgeLayer: z.literal(false),
  idempotentReplay: z.boolean(),
}).strict()

export type BuddsLogMisconceptionOutput = z.infer<typeof buddsLogMisconceptionOutputSchema>

// ============================================================================
// Tool 6: `budds_save_session_draft`
// ============================================================================

export const buddsSaveSessionDraftInputSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  studySessionId: safeIdSchema,
  expectedSessionRevision: z.number().int().min(1),
  phase: z.enum(M3_HARNESS_SESSION_PHASES),
  draftText: safeTextSchema(0, M3_HARNESS_LIMITS.maxDraftChars),
  activeStudySeconds: z.number().int().min(0).max(M3_HARNESS_LIMITS.maxActiveStudySeconds),
}).strict()

export type BuddsSaveSessionDraftInput = z.infer<typeof buddsSaveSessionDraftInputSchema>

export const buddsSaveSessionDraftOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  studySessionId: safeIdSchema,
  sessionRevision: z.number().int().min(1),
  phase: z.enum(M3_HARNESS_SESSION_PHASES),
  activeStudySeconds: z.number().int().min(0).max(M3_HARNESS_LIMITS.maxActiveStudySeconds),
  handoffReady: z.literal(true),
  savedAt: z.number().int().min(1),
  idempotentReplay: z.boolean(),
}).strict()

export type BuddsSaveSessionDraftOutput = z.infer<typeof buddsSaveSessionDraftOutputSchema>

// ============================================================================
// Tool 7: `budds_manage_subject`
// ============================================================================

export const buddsManageSubjectInputSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  stage: z.enum(['propose', 'confirm']),
  action: z.enum(M3_HARNESS_SUBJECT_ACTIONS),
  learningVoidId: safeIdSchema.optional(),
  subjectTitle: safeTextSchema(1, 160).optional(),
  priority: z.enum(M3_HARNESS_SUBJECT_PRIORITIES).optional(),
  targetWeeklyMinutes: z.number().int().min(15).max(2_400).optional(),
  confirmationToken: z.string().regex(M3_HARNESS_CONFIRMATION_TOKEN_RE, 'Invalid confirmationToken format').optional(),
}).strict().superRefine((data, ctx) => {
  if (data.stage === 'confirm' && (!data.confirmationToken || data.confirmationToken.trim().length === 0)) {
    ctx.addIssue({
      code: 'custom',
      path: ['confirmationToken'],
      message: 'confirmationToken is strictly required when stage is confirm',
    })
  }
  if (data.stage === 'propose' && data.confirmationToken !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['confirmationToken'],
      message: 'confirmationToken must not be supplied when stage is propose',
    })
  }
  if (data.action === 'enroll_proposal' && !data.subjectTitle) {
    ctx.addIssue({
      code: 'custom',
      path: ['subjectTitle'],
      message: 'subjectTitle is required for enroll_proposal',
    })
  }
  if (data.action !== 'enroll_proposal' && !data.learningVoidId) {
    ctx.addIssue({
      code: 'custom',
      path: ['learningVoidId'],
      message: `learningVoidId is required for ${data.action}`,
    })
  }
  if (data.action === 'set_priority' && !data.priority) {
    ctx.addIssue({
      code: 'custom',
      path: ['priority'],
      message: 'priority is required for set_priority',
    })
  }
})

export type BuddsManageSubjectInput = z.infer<typeof buddsManageSubjectInputSchema>

const buddsManageSubjectProposeOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  stage: z.literal('propose'),
  action: z.enum(M3_HARNESS_SUBJECT_ACTIONS),
  mutated: z.literal(false),
  feasibilityPreview: z.object({
    feasible: z.boolean(),
    projectedWeeklyMinutes: z.number().int().min(0).max(2_400),
    availableWeeklyBudgetMinutes: z.number().int().min(0).max(2_400),
    impactedSubjectIds: z.array(safeIdSchema).max(M3_HARNESS_LIMITS.maxActiveSubjects),
    summary: safeTextSchema(1, 1_000),
  }).strict(),
  confirmationToken: z.string().regex(M3_HARNESS_CONFIRMATION_TOKEN_RE, 'confirmationToken must be an opaque cnf_* token'),
  expiresAt: z.number().int().min(1),
  idempotentReplay: z.boolean(),
}).strict()

const buddsManageSubjectConfirmOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  stage: z.literal('confirm'),
  action: z.enum(M3_HARNESS_SUBJECT_ACTIONS),
  mutated: z.literal(true),
  learningVoidId: safeIdSchema,
  resultingLifecycle: z.enum(M3_HARNESS_SUBJECT_LIFECYCLES),
  resultingPriority: z.enum(M3_HARNESS_SUBJECT_PRIORITIES),
  confirmedAt: z.number().int().min(1),
  idempotentReplay: z.boolean(),
}).strict()

export const buddsManageSubjectOutputSchema = z.discriminatedUnion('stage', [
  buddsManageSubjectProposeOutputSchema,
  buddsManageSubjectConfirmOutputSchema,
])

export type BuddsManageSubjectOutput = z.infer<typeof buddsManageSubjectOutputSchema>

// ============================================================================
// Tool 8: `budds_reflow_week`
// ============================================================================

export const buddsReflowWeekInputSchema = z.object({
  mode: z.enum(['preview', 'accept']),
  idempotencyKey: idempotencyKeySchema.optional(),
  previewRevision: z.number().int().min(1).optional(),
  weekStartLocalDate: isoDateSchema.optional(),
  reason: safeTextSchema(1, 240).optional(),
}).strict().superRefine((data, ctx) => {
  if (data.mode === 'accept') {
    if (!data.idempotencyKey) {
      ctx.addIssue({
        code: 'custom',
        path: ['idempotencyKey'],
        message: 'idempotencyKey is strictly required when mode is accept',
      })
    }
    if (data.previewRevision === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['previewRevision'],
        message: 'previewRevision is strictly required when mode is accept',
      })
    }
  }
  else if (data.previewRevision !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['previewRevision'],
      message: 'previewRevision must not be supplied when mode is preview',
    })
  }
})

export type BuddsReflowWeekInput = z.infer<typeof buddsReflowWeekInputSchema>

const reflowChangeItemSchema = z.object({
  studySessionId: safeIdSchema,
  learningVoidId: safeIdSchema,
  fromLocalDate: isoDateSchema.nullable(),
  toLocalDate: isoDateSchema,
  durationMinutes: z.number().int().min(15).max(120),
  changeKind: z.enum(['moved', 'shortened', 'scheduled', 'preserved_retention']),
}).strict()

const buddsReflowWeekPreviewOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  mode: z.literal('preview'),
  committed: z.literal(false),
  previewRevision: z.number().int().min(1),
  weekStartLocalDate: isoDateSchema,
  changes: z.array(reflowChangeItemSchema).max(M3_HARNESS_LIMITS.maxReflowChanges),
  calendarProjectionUpdated: z.literal(false),
}).strict()

const buddsReflowWeekAcceptOutputSchema = z.object({
  contractVersion: z.literal(BUDDS_HARNESS_MCP_CONTRACT_VERSION),
  lane: buddsHarnessLaneSchema,
  mode: z.literal('accept'),
  committed: z.literal(true),
  acceptedPreviewRevision: z.number().int().min(1),
  weekStartLocalDate: isoDateSchema,
  appliedChangeCount: z.number().int().min(0).max(M3_HARNESS_LIMITS.maxReflowChanges),
  calendarProjectionUpdated: z.boolean(),
  idempotentReplay: z.boolean(),
}).strict()

export const buddsReflowWeekOutputSchema = z.discriminatedUnion('mode', [
  buddsReflowWeekPreviewOutputSchema,
  buddsReflowWeekAcceptOutputSchema,
])

export type BuddsReflowWeekOutput = z.infer<typeof buddsReflowWeekOutputSchema>

// ============================================================================
// Unified Tool Schema Registry & Fail-Closed Validators
// ============================================================================

export const BUDDS_HARNESS_MCP_TOOL_SCHEMAS = Object.freeze({
  budds_start_day: Object.freeze({
    input: buddsStartDayInputSchema,
    output: buddsStartDayOutputSchema,
  }),
  budds_get_session_context: Object.freeze({
    input: buddsGetSessionContextInputSchema,
    output: buddsGetSessionContextOutputSchema,
  }),
  budds_record_hint: Object.freeze({
    input: buddsRecordHintInputSchema,
    output: buddsRecordHintOutputSchema,
  }),
  budds_submit_attempt: Object.freeze({
    input: buddsSubmitAttemptInputSchema,
    output: buddsSubmitAttemptOutputSchema,
  }),
  budds_log_misconception: Object.freeze({
    input: buddsLogMisconceptionInputSchema,
    output: buddsLogMisconceptionOutputSchema,
  }),
  budds_save_session_draft: Object.freeze({
    input: buddsSaveSessionDraftInputSchema,
    output: buddsSaveSessionDraftOutputSchema,
  }),
  budds_manage_subject: Object.freeze({
    input: buddsManageSubjectInputSchema,
    output: buddsManageSubjectOutputSchema,
  }),
  budds_reflow_week: Object.freeze({
    input: buddsReflowWeekInputSchema,
    output: buddsReflowWeekOutputSchema,
  }),
})

export interface BuddsHarnessMcpToolInputMap {
  budds_start_day: BuddsStartDayInput
  budds_get_session_context: BuddsGetSessionContextInput
  budds_record_hint: BuddsRecordHintInput
  budds_submit_attempt: BuddsSubmitAttemptInput
  budds_log_misconception: BuddsLogMisconceptionInput
  budds_save_session_draft: BuddsSaveSessionDraftInput
  budds_manage_subject: BuddsManageSubjectInput
  budds_reflow_week: BuddsReflowWeekInput
}

export interface BuddsHarnessMcpToolOutputMap {
  budds_start_day: BuddsStartDayOutput
  budds_get_session_context: BuddsGetSessionContextOutput
  budds_record_hint: BuddsRecordHintOutput
  budds_submit_attempt: BuddsSubmitAttemptOutput
  budds_log_misconception: BuddsLogMisconceptionOutput
  budds_save_session_draft: BuddsSaveSessionDraftOutput
  budds_manage_subject: BuddsManageSubjectOutput
  budds_reflow_week: BuddsReflowWeekOutput
}

export type HarnessToolValidationResult<T> =
  | { readonly ok: true, readonly data: T }
  | { readonly ok: false, readonly error: BuddsHarnessMcpError }

/**
 * Validates raw tool input against Learn Standard `#12` (rejects caller-supplied
 * identity fields recursively) and the tool's strict Zod contract schema.
 */
export function validateHarnessMcpToolInput<T extends BuddsHarnessMcpToolName>(
  toolName: T,
  rawInput: unknown,
): HarnessToolValidationResult<BuddsHarnessMcpToolInputMap[T]> {
  const identityMatches = detectForbiddenCallerIdentityKeys(rawInput)
  if (identityMatches.length > 0) {
    return {
      ok: false,
      error: {
        code: 'forbidden_identity_field',
        message: `Caller-supplied identity field rejected at ${identityMatches[0]!.path} (Learn Standard #12)`,
        retryable: false,
      },
    }
  }

  if (
    toolName === 'budds_manage_subject'
    && rawInput !== null
    && typeof rawInput === 'object'
    && (rawInput as Record<string, unknown>).stage === 'confirm'
  ) {
    const token = (rawInput as Record<string, unknown>).confirmationToken
    if (typeof token !== 'string' || token.trim().length === 0) {
      return {
        ok: false,
        error: {
          code: 'confirmation_token_required',
          message: 'budds_manage_subject stage "confirm" requires a non-empty confirmationToken',
          retryable: false,
        },
      }
    }
  }

  const schema = BUDDS_HARNESS_MCP_TOOL_SCHEMAS[toolName].input
  const parsed = schema.safeParse(rawInput)
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]
    const issuePath = firstIssue && firstIssue.path.length > 0 ? `${firstIssue.path.join('.')}: ` : ''
    return {
      ok: false,
      error: {
        code: 'invalid_input',
        message: `${toolName} input rejected: ${issuePath}${firstIssue?.message ?? 'schema validation failed'}`,
        retryable: false,
      },
    }
  }

  return {
    ok: true,
    data: parsed.data as BuddsHarnessMcpToolInputMap[T],
  }
}

/**
 * Validates raw tool output against Learn Standard `#20` structural isolation
 * (forbidden keys, embedded JSON/escaped string keys, and secret canaries) AND
 * the tool's strict Zod allowlist output schema.
 */
export function validateHarnessMcpToolOutput<T extends BuddsHarnessMcpToolName>(
  toolName: T,
  rawOutput: unknown,
  options: { readonly canaries?: readonly string[] } = {},
): HarnessToolValidationResult<BuddsHarnessMcpToolOutputMap[T]> {
  const isolation = validateLearnStandard20OutputIsolation(rawOutput, options)
  if (!isolation.ok) {
    return {
      ok: false,
      error: {
        code: 'learn_standard_20_violation',
        message: `${toolName} output failed Learn Standard #20 isolation: ${isolation.violations[0]!.detail}`,
        retryable: false,
      },
    }
  }

  const schema = BUDDS_HARNESS_MCP_TOOL_SCHEMAS[toolName].output
  const parsed = schema.safeParse(rawOutput)
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]
    const issuePath = firstIssue && firstIssue.path.length > 0 ? `${firstIssue.path.join('.')}: ` : ''
    const isT2MasteryViolation = firstIssue?.message.includes('ADR-0009')
    return {
      ok: false,
      error: {
        code: isT2MasteryViolation ? 't2_mastery_forbidden' : 'invalid_output',
        message: `${toolName} output rejected: ${issuePath}${firstIssue?.message ?? 'schema validation failed'}`,
        retryable: false,
      },
    }
  }

  return {
    ok: true,
    data: parsed.data as BuddsHarnessMcpToolOutputMap[T],
  }
}

// ============================================================================
// MCP `tools/list` Registry & Strict JSON Schemas (`budds.harness-mcp.v1`)
// ============================================================================

export interface BuddsMcpToolDefinition {
  readonly name: BuddsHarnessMcpToolName
  readonly mode: BuddsHarnessToolDescriptor['mode']
  readonly requiresIdempotencyKey: BuddsHarnessToolDescriptor['requiresIdempotencyKey']
  readonly description: string
  readonly inputSchema: z.ZodTypeAny
  readonly outputSchema: z.ZodTypeAny
  readonly jsonInputSchema: Record<string, unknown>
}

export const BUDDS_MCP_TOOLS: readonly BuddsMcpToolDefinition[] = Object.freeze([
  {
    name: 'budds_start_day',
    mode: BUDDS_HARNESS_TOOL_MANIFEST.budds_start_day.mode,
    requiresIdempotencyKey: BUDDS_HARNESS_TOOL_MANIFEST.budds_start_day.requiresIdempotencyKey,
    description: 'Return today’s energy-aware Personal University briefing: active/maintenance subjects, overdue FSRS-7 reviews, priority next session, 15-minute Minimum Day option, and any sealed in-app retention check signal.',
    inputSchema: buddsStartDayInputSchema,
    outputSchema: buddsStartDayOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        energyMode: { type: 'string', enum: [...M3_HARNESS_ENERGY_MODES] },
        timezone: { type: 'string', minLength: 1, maxLength: 80 },
        localDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
    },
  },
  {
    name: 'budds_get_session_context',
    mode: BUDDS_HARNESS_TOOL_MANIFEST.budds_get_session_context.mode,
    requiresIdempotencyKey: BUDDS_HARNESS_TOOL_MANIFEST.budds_get_session_context.requiresIdempotencyKey,
    description: 'Admit or resume a ready study session, returning objective capability, rights-permitted T0/T1 source excerpts (with opaque citation aliases), optional T2 exploratory scaffolds, prior draft, and bounded Learner Brief. Never returns answer keys or grading rubrics.',
    inputSchema: buddsGetSessionContextInputSchema,
    outputSchema: buddsGetSessionContextOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['studySessionId'],
      properties: {
        studySessionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,96}$' },
        idempotencyKey: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' },
        includePriorDraft: { type: 'boolean' },
      },
    },
  },
  {
    name: 'budds_record_hint',
    mode: BUDDS_HARNESS_TOOL_MANIFEST.budds_record_hint.mode,
    requiresIdempotencyKey: BUDDS_HARNESS_TOOL_MANIFEST.budds_record_hint.requiresIdempotencyKey,
    description: 'Record honest assistance attribution (H1_question..H4_worked_solution) against expectedSessionRevision before delivering a hint or worked solution. Fails closed during sealed_in_app_preferred delayed retention checks.',
    inputSchema: buddsRecordHintInputSchema,
    outputSchema: buddsRecordHintOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['idempotencyKey', 'studySessionId', 'expectedSessionRevision', 'hintTierCode'],
      properties: {
        idempotencyKey: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' },
        studySessionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,96}$' },
        expectedSessionRevision: { type: 'integer', minimum: 1 },
        hintTierCode: { type: 'string', enum: [...M3_HARNESS_HINT_TIER_CODES] },
        stepKey: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$' },
      },
    },
  },
  {
    name: 'budds_submit_attempt',
    mode: BUDDS_HARNESS_TOOL_MANIFEST.budds_submit_attempt.mode,
    requiresIdempotencyKey: BUDDS_HARNESS_TOOL_MANIFEST.budds_submit_attempt.requiresIdempotencyKey,
    description: 'Submit the learner’s response and 1–5 confidence rating against pinned session and assessment revisions for authoritative server-side scoring. Supports optional signed localLabSummary on budds_bridge. Returns disclosure-permitted feedback only.',
    inputSchema: buddsSubmitAttemptInputSchema,
    outputSchema: buddsSubmitAttemptOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['idempotencyKey', 'studySessionId', 'expectedSessionRevision', 'expectedAssessmentRevision', 'response', 'confidence'],
      properties: {
        idempotencyKey: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' },
        studySessionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,96}$' },
        expectedSessionRevision: { type: 'integer', minimum: 1 },
        expectedAssessmentRevision: { type: 'integer', minimum: 1 },
        response: { type: 'string', minLength: 1, maxLength: M3_HARNESS_LIMITS.maxResponseChars },
        confidence: { type: 'integer', minimum: 1, maximum: 5 },
        provenanceBasis: { type: 'string', enum: [...M3_HARNESS_PROVENANCE_TIERS] },
        localLabSummary: {
          type: 'object',
          additionalProperties: false,
          required: ['runner', 'passedCount', 'failedCount', 'stdoutSha256', 'diffStats', 'signature', 'signedAt'],
          properties: {
            runner: { type: 'string', enum: [...M3_HARNESS_LOCAL_LAB_RUNNERS] },
            passedCount: { type: 'integer', minimum: 0, maximum: 10_000 },
            failedCount: { type: 'integer', minimum: 0, maximum: 10_000 },
            stdoutSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
            diffStats: {
              type: 'object',
              additionalProperties: false,
              required: ['filesChanged', 'insertions', 'deletions'],
              properties: {
                filesChanged: { type: 'integer', minimum: 0, maximum: 500 },
                insertions: { type: 'integer', minimum: 0, maximum: 100_000 },
                deletions: { type: 'integer', minimum: 0, maximum: 100_000 },
              },
            },
            signature: { type: 'string', pattern: '^sig_[A-Za-z0-9_-]{32,256}$' },
            signedAt: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
  },
  {
    name: 'budds_log_misconception',
    mode: BUDDS_HARNESS_TOOL_MANIFEST.budds_log_misconception.mode,
    requiresIdempotencyKey: BUDDS_HARNESS_TOOL_MANIFEST.budds_log_misconception.requiresIdempotencyKey,
    description: 'Append an advisory tutoring observation to the learner’s Misconception Register (Layer 2 support_advisory only; cannot mutate authoritative Knowledge or Mastery).',
    inputSchema: buddsLogMisconceptionInputSchema,
    outputSchema: buddsLogMisconceptionOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['idempotencyKey', 'studySessionId', 'conceptId', 'pattern', 'triggerContext'],
      properties: {
        idempotencyKey: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' },
        studySessionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,96}$' },
        conceptId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,96}$' },
        pattern: { type: 'string', minLength: 1, maxLength: M3_HARNESS_LIMITS.maxMisconceptionPatternChars },
        triggerContext: { type: 'string', minLength: 1, maxLength: M3_HARNESS_LIMITS.maxMisconceptionTriggerChars },
      },
    },
  },
  {
    name: 'budds_save_session_draft',
    mode: BUDDS_HARNESS_TOOL_MANIFEST.budds_save_session_draft.mode,
    requiresIdempotencyKey: BUDDS_HARNESS_TOOL_MANIFEST.budds_save_session_draft.requiresIdempotencyKey,
    description: 'Save partial session progress (phase, draftText, activeStudySeconds) against expectedSessionRevision for seamless END SESSION handoff to Budds Web or Mobile.',
    inputSchema: buddsSaveSessionDraftInputSchema,
    outputSchema: buddsSaveSessionDraftOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['idempotencyKey', 'studySessionId', 'expectedSessionRevision', 'phase', 'draftText', 'activeStudySeconds'],
      properties: {
        idempotencyKey: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' },
        studySessionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,96}$' },
        expectedSessionRevision: { type: 'integer', minimum: 1 },
        phase: { type: 'string', enum: [...M3_HARNESS_SESSION_PHASES] },
        draftText: { type: 'string', maxLength: M3_HARNESS_LIMITS.maxDraftChars },
        activeStudySeconds: { type: 'integer', minimum: 0, maximum: M3_HARNESS_LIMITS.maxActiveStudySeconds },
      },
    },
  },
  {
    name: 'budds_manage_subject',
    mode: BUDDS_HARNESS_TOOL_MANIFEST.budds_manage_subject.mode,
    requiresIdempotencyKey: BUDDS_HARNESS_TOOL_MANIFEST.budds_manage_subject.requiresIdempotencyKey,
    description: 'Two-step propose/confirm subject lifecycle and priority manager with weekly feasibility preview. Stage "confirm" strictly requires an unexpired, parameter-bound confirmationToken minted by stage "propose".',
    inputSchema: buddsManageSubjectInputSchema,
    outputSchema: buddsManageSubjectOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['idempotencyKey', 'stage', 'action'],
      properties: {
        idempotencyKey: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' },
        stage: { type: 'string', enum: ['propose', 'confirm'] },
        action: { type: 'string', enum: [...M3_HARNESS_SUBJECT_ACTIONS] },
        learningVoidId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,96}$' },
        subjectTitle: { type: 'string', minLength: 1, maxLength: 160 },
        priority: { type: 'string', enum: [...M3_HARNESS_SUBJECT_PRIORITIES] },
        targetWeeklyMinutes: { type: 'integer', minimum: 15, maximum: 2_400 },
        confirmationToken: { type: 'string', pattern: '^cnf_[A-Za-z0-9_-]{16,128}$' },
      },
    },
  },
  {
    name: 'budds_reflow_week',
    mode: BUDDS_HARNESS_TOOL_MANIFEST.budds_reflow_week.mode,
    requiresIdempotencyKey: BUDDS_HARNESS_TOOL_MANIFEST.budds_reflow_week.requiresIdempotencyKey,
    description: 'Preview (mode="preview") or commit (mode="accept") a deterministic weekly schedule reflow across active subjects. Accept pins both previewRevision and weekStartLocalDate and requires idempotencyKey.',
    inputSchema: buddsReflowWeekInputSchema,
    outputSchema: buddsReflowWeekOutputSchema,
    jsonInputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['mode'],
      properties: {
        mode: { type: 'string', enum: ['preview', 'accept'] },
        idempotencyKey: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' },
        previewRevision: { type: 'integer', minimum: 1 },
        weekStartLocalDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        reason: { type: 'string', minLength: 1, maxLength: 240 },
      },
    },
  },
])

export const BUDDS_MCP_TOOL_MAP = new Map<BuddsHarnessMcpToolName, BuddsMcpToolDefinition>(
  BUDDS_MCP_TOOLS.map(tool => [tool.name, tool]),
)

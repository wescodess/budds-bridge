import {
  BUDDS_HARNESS_LANE_DESCRIPTORS,
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_MCP_TOOL_MAP,
  BUDDS_REMOTE_MCP_ENDPOINT_URL,
  BUDDS_SEALED_TODAY_DEEP_LINK_BASE,
  BuddsHarnessContractError,
  M3_HARNESS_T2_REQUIRED_LABEL,
  SealedAssessmentLeakError,
  buddsHarnessMcpErrorSchema,
  isSafeHarnessText,
  validateHarnessMcpToolInput,
  validateHarnessMcpToolOutput,
  validateLearnStandard20OutputIsolation,
  type BuddsHarnessLane,
  type BuddsHarnessMcpToolInputMap,
  type BuddsHarnessMcpToolName,
  type BuddsHarnessMcpToolOutputMap,
  type M3HarnessHintTierCode,
  type M3HarnessMasteryRung,
  type M3HarnessProvenanceTier,
  type M3HarnessSessionPhase,
  type M3HarnessSubjectAction,
  type M3HarnessSubjectLifecycle,
  type M3HarnessSubjectPriority,
} from '../contracts/mcp-v1.js'

export interface BuddsMcpCallContext {
  readonly nowMs?: number
}

export interface BuddsMcpTransport {
  readonly mode: 'http' | 'mock'
  readonly lane: BuddsHarnessLane
  callTool(
    toolName: BuddsHarnessMcpToolName,
    args: Record<string, unknown>,
    context?: BuddsMcpCallContext,
  ): Promise<unknown>
  reset?(): void
}

export type BuddsTransportErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'token_revoked'
  | 'source_withdrawn'
  | 'rate_limited'
  | 'upstream_unavailable'
  | 'upstream_error'
  | 'timeout'
  | 'invalid_response'

export class BuddsTransportError extends Error {
  readonly code: BuddsTransportErrorCode
  readonly status?: number
  readonly retryable: boolean
  readonly retryAfterSeconds?: number

  constructor(options: {
    code: BuddsTransportErrorCode
    message: string
    retryable: boolean
    status?: number
    retryAfterSeconds?: number
  }) {
    super(options.message)
    this.name = 'BuddsTransportError'
    this.code = options.code
    this.retryable = options.retryable
    this.status = options.status
    this.retryAfterSeconds = options.retryAfterSeconds
  }
}

export const DEFAULT_MAX_HTTP_RESPONSE_BYTES = 1024 * 1024

export interface HttpTransportOptions {
  /** Remote MCP base URL (defaults to `https://mcp.budds.app/v1`). */
  endpointUrl?: string
  /** Scoped short-lived OAuth bearer token (prefer `getAccessToken` for OS keychain / PKCE refresh). */
  accessToken?: string
  /** Dynamic bearer token provider (e.g., OS keychain / PKCE token manager). Never logged. */
  getAccessToken?: () => Promise<string> | string
  /** Lane identifier reported to Budds Cloud (defaults to `budds_bridge`). */
  lane?: BuddsHarnessLane
  timeoutMs?: number
  /** Maximum allowed HTTP response body size in bytes before JSON parsing (default: 1 MiB). */
  maxResponseBytes?: number
  fetchImpl?: typeof fetch
  /** Optional Learn Standard #20 canary strings to enforce fail-closed on upstream responses. */
  canaries?: readonly string[]
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]'])

/**
 * Validates and normalizes a Budds MCP endpoint URL.
 * Enforces `https://` for all remote hosts and permits `http://` strictly on
 * loopback (`127.0.0.1`, `localhost`, `[::1]`) for local PKCE / dev loops.
 * Rejects embedded credentials, query strings, fragments, and control characters.
 */
export function validateBuddsMcpEndpointUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed || !isSafeHarnessText(trimmed) || trimmed.length > 512) {
    throw new Error('BUDDS_MCP_URL must be a safe, non-empty URL')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  }
  catch {
    throw new Error('BUDDS_MCP_URL is not a valid URL')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('BUDDS_MCP_URL must not contain embedded credentials')
  }
  if (trimmed.includes('?') || trimmed.includes('#') || parsed.search !== '' || parsed.hash !== '') {
    throw new Error('BUDDS_MCP_URL must not contain query parameters or fragments')
  }
  const isHttps = parsed.protocol === 'https:'
  const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
  if (!isHttps && !isLoopbackHttp) {
    throw new Error('BUDDS_MCP_URL must use https:// (or loopback http://127.0.0.1 / http://localhost for local development)')
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/u, '')}`
}

/**
 * Sanitizes a raw `BUDDS_MCP_URL` for CLI status/diagnostic display so embedded
 * credentials, query parameters, fragments, or unsafe characters are never printed.
 */
export function sanitizeBuddsMcpEndpointForDisplay(rawUrl: string): string {
  try {
    return validateBuddsMcpEndpointUrl(rawUrl)
  }
  catch {
    const trimmed = rawUrl.trim()
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const sanitizedPath = parsed.pathname.replace(/\/+$/u, '')
        if (
          sanitizedPath.length <= 256
          && isSafeHarnessText(parsed.origin)
          && isSafeHarnessText(sanitizedPath)
        ) {
          return `${parsed.origin}${sanitizedPath} (invalid BUDDS_MCP_URL)`
        }
      }
    }
    catch {
      // Unparseable URL — fall through to opaque placeholder
    }
    return '<invalid BUDDS_MCP_URL>'
  }
}

function containsBearerToken(text: string, token: string): boolean {
  if (!token) return false
  if (text.includes(token)) return true
  const normalizedToken = token.normalize('NFKC').toLowerCase()
  if (normalizedToken.length >= 4 && text.normalize('NFKC').toLowerCase().includes(normalizedToken)) {
    return true
  }
  return false
}

function containsBearerTokenInValue(
  value: unknown,
  token: string,
  seen: WeakSet<object> = new WeakSet(),
): boolean {
  if (!token || value === null || value === undefined) return false
  if (typeof value === 'string') {
    return containsBearerToken(value, token)
  }
  if (typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      if (containsBearerTokenInValue(item, token, seen)) return true
    }
    return false
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (containsBearerToken(key, token) || containsBearerTokenInValue(entry, token, seen)) {
      return true
    }
  }
  return false
}

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers.get('content-length')
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader.trim())
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel?.().catch(() => {})
      throw new BuddsTransportError({
        code: 'invalid_response',
        status: response.status,
        message: `Budds Cloud MCP response exceeded maximum allowed size of ${maxBytes} bytes.`,
        retryable: false,
      })
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let totalBytes = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        totalBytes += value.byteLength
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new BuddsTransportError({
            code: 'invalid_response',
            status: response.status,
            message: `Budds Cloud MCP response exceeded maximum allowed size of ${maxBytes} bytes.`,
            retryable: false,
          })
        }
        chunks.push(value)
      }
    }
    finally {
      reader.releaseLock()
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8')
  }

  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new BuddsTransportError({
      code: 'invalid_response',
      status: response.status,
      message: `Budds Cloud MCP response exceeded maximum allowed size of ${maxBytes} bytes.`,
      retryable: false,
    })
  }
  return text
}

function tryParseStructuredContractError(body: unknown) {
  if (!body || typeof body !== 'object') return null
  const candidate = 'error' in (body as Record<string, unknown>)
    ? (body as Record<string, unknown>).error
    : body
  const parsed = buddsHarnessMcpErrorSchema.safeParse(candidate)
  return parsed.success ? parsed.data : null
}

function extractRemoteReasonText(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const record = body as Record<string, unknown>
  const nested = record.error && typeof record.error === 'object'
    ? (record.error as Record<string, unknown>)
    : record
  const parts = [nested.code, nested.reason, nested.error, nested.message]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  return parts.join(' ').toLowerCase()
}

function parseRetryAfterHeader(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined
  const numeric = Number(headerValue.trim())
  if (Number.isInteger(numeric) && numeric >= 0 && numeric <= 86_400) {
    return numeric
  }
  return undefined
}

/**
 * Proxies authenticated `budds.harness-mcp.v1` tool calls over HTTPS to Budds Cloud.
 *
 * Security & remote-authority guarantees:
 * - Fail-closed pre-dispatch validation (Learn Standard `#12` + strict Zod input schema)
 * - Passes server-issued `idempotencyKey`, `confirmationToken`, and `previewRevision` verbatim
 * - Never mints mastery, never grades locally, never weakens `provenanceBasis`
 * - Fail-closed post-response validation (Learn Standard `#20` + T2 non-mastery + strict Zod output schema)
 */
export class HttpBuddsMcpTransport implements BuddsMcpTransport {
  readonly mode = 'http' as const
  readonly lane: BuddsHarnessLane
  private readonly endpointUrl: string
  private readonly resolveAccessToken: () => Promise<string> | string
  private readonly timeoutMs: number
  private readonly maxResponseBytes: number
  private readonly fetchImpl: typeof fetch
  private readonly canaries?: readonly string[]

  constructor(options: HttpTransportOptions) {
    this.endpointUrl = validateBuddsMcpEndpointUrl(options.endpointUrl ?? BUDDS_REMOTE_MCP_ENDPOINT_URL)
    if (options.getAccessToken) {
      this.resolveAccessToken = options.getAccessToken
    }
    else if (typeof options.accessToken === 'string' && options.accessToken.trim().length > 0) {
      const rawToken = options.accessToken
      this.resolveAccessToken = () => rawToken
    }
    else {
      throw new Error('BUDDS_ACCESS_TOKEN (or getAccessToken provider) is required for HTTP transport')
    }
    if (
      options.maxResponseBytes !== undefined
      && (!Number.isInteger(options.maxResponseBytes) || options.maxResponseBytes <= 0)
    ) {
      throw new RangeError('maxResponseBytes must be a positive integer')
    }
    this.lane = options.lane ?? 'budds_bridge'
    this.timeoutMs = options.timeoutMs ?? 30_000
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_HTTP_RESPONSE_BYTES
    this.fetchImpl = options.fetchImpl ?? fetch
    this.canaries = options.canaries
  }

  async callTool(toolName: BuddsHarnessMcpToolName, args: Record<string, unknown>): Promise<unknown> {
    if (!BUDDS_MCP_TOOL_MAP.has(toolName)) {
      throw new BuddsHarnessContractError({
        code: 'invalid_input',
        message: `Unknown Budds MCP tool: ${toolName}`,
        retryable: false,
      })
    }

    // Fail-closed pre-dispatch validation (Learn Standard #12 + strict frozen schema)
    const validatedInput = validateHarnessMcpToolInput(toolName, args)
    if (!validatedInput.ok) {
      throw new BuddsHarnessContractError(validatedInput.error)
    }

    let rawToken: unknown
    try {
      rawToken = await this.resolveAccessToken()
    }
    catch {
      throw new BuddsTransportError({
        code: 'unauthorized',
        status: 401,
        message: 'Failed to resolve Budds OAuth access token; re-authenticate with Budds Cloud.',
        retryable: false,
      })
    }
    if (typeof rawToken !== 'string' || /[\r\n]/u.test(rawToken)) {
      throw new BuddsTransportError({
        code: 'unauthorized',
        status: 401,
        message: 'Budds OAuth access token is invalid; re-authenticate with Budds Cloud.',
        retryable: false,
      })
    }
    const token = rawToken.trim()
    if (!token) {
      throw new BuddsTransportError({
        code: 'unauthorized',
        status: 401,
        message: 'Budds OAuth access token is missing or empty; re-authenticate with Budds Cloud.',
        retryable: false,
      })
    }

    const controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(new DOMException('Request timed out', 'AbortError')),
      this.timeoutMs,
    )

    try {
      const response = await this.fetchImpl(`${this.endpointUrl}/tools/${encodeURIComponent(toolName)}`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Budds-Contract': BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          'X-Budds-Lane': this.lane,
        },
        body: JSON.stringify(validatedInput.data),
        signal: controller.signal,
      })

      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel?.().catch(() => {})
        throw new BuddsTransportError({
          code: 'upstream_error',
          status: response.status,
          message: `Budds Cloud MCP call "${toolName}" received disallowed HTTP ${response.status} redirect.`,
          retryable: false,
        })
      }

      const rawBodyText = await readBoundedResponseText(response, this.maxResponseBytes)
      let body: unknown = null
      if (rawBodyText.trim().length > 0) {
        try {
          body = JSON.parse(rawBodyText)
        }
        catch {
          body = null
        }
      }

      if (!response.ok) {
        const contractError = tryParseStructuredContractError(body)
        if (contractError) {
          if (
            containsBearerToken(rawBodyText, token)
            || containsBearerTokenInValue(body, token)
            || containsBearerTokenInValue(contractError, token)
          ) {
            throw new BuddsTransportError({
              code: 'invalid_response',
              status: response.status,
              message: `Budds Cloud MCP call "${toolName}" returned an unsafe error response (HTTP ${response.status}).`,
              retryable: false,
            })
          }
          const isolation = validateLearnStandard20OutputIsolation(contractError, { canaries: this.canaries })
          if (!isolation.ok) {
            throw new SealedAssessmentLeakError(isolation.violations)
          }
          throw new BuddsHarnessContractError(contractError)
        }
        throw this.mapHttpError(toolName, response.status, body, response.headers)
      }

      if (body === null || typeof body !== 'object') {
        throw new BuddsTransportError({
          code: 'invalid_response',
          status: response.status,
          message: `Budds Cloud MCP call "${toolName}" returned a non-JSON or empty response`,
          retryable: false,
        })
      }

      // Fail-closed bearer token non-reflection across raw text and parsed response structure
      // BEFORE Learn #20 or Zod schema validation so neither output nor validation errors can echo it.
      if (containsBearerToken(rawBodyText, token) || containsBearerTokenInValue(body, token)) {
        throw new BuddsTransportError({
          code: 'invalid_response',
          status: response.status,
          message: `Budds Cloud MCP call "${toolName}" returned an unsafe response (HTTP ${response.status}).`,
          retryable: false,
        })
      }

      // Learn Standard #20 fail-closed output isolation check
      const isolation = validateLearnStandard20OutputIsolation(body, { canaries: this.canaries })
      if (!isolation.ok) {
        throw new SealedAssessmentLeakError(isolation.violations)
      }

      // Full frozen output contract + T2 non-mastery + sealed deep-link validation
      const validatedOutput = validateHarnessMcpToolOutput(toolName, body, { canaries: this.canaries })
      if (!validatedOutput.ok) {
        throw new BuddsHarnessContractError(validatedOutput.error)
      }

      // Belt-and-suspenders bearer non-reflection check on validated output payload
      if (
        containsBearerTokenInValue(validatedOutput.data, token)
        || containsBearerToken(JSON.stringify(validatedOutput.data), token)
      ) {
        throw new BuddsTransportError({
          code: 'invalid_response',
          status: response.status,
          message: `Budds Cloud MCP call "${toolName}" returned an unsafe response (HTTP ${response.status}).`,
          retryable: false,
        })
      }
      return validatedOutput.data
    }
    catch (error) {
      if (error instanceof BuddsHarnessContractError || error instanceof BuddsTransportError) {
        throw error
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new BuddsTransportError({
          code: 'timeout',
          message: `Budds Cloud MCP call "${toolName}" timed out after ${this.timeoutMs}ms`,
          retryable: true,
        })
      }
      throw new BuddsTransportError({
        code: 'upstream_error',
        message: `Budds Cloud MCP call "${toolName}" failed due to a network error`,
        retryable: true,
      })
    }
    finally {
      clearTimeout(timer)
    }
  }

  private mapHttpError(
    toolName: BuddsHarnessMcpToolName,
    status: number,
    body: unknown,
    headers: Headers,
  ): BuddsTransportError | BuddsHarnessContractError {
    const reasonText = extractRemoteReasonText(body)

    if (status === 401) {
      return new BuddsTransportError({
        code: 'unauthorized',
        status,
        message: `Budds Cloud rejected "${toolName}" (401 Unauthorized): access token is missing, expired, or invalid.`,
        retryable: false,
      })
    }

    if (status === 403) {
      if (reasonText.includes('revok')) {
        return new BuddsTransportError({
          code: 'token_revoked',
          status,
          message: `Budds Cloud rejected "${toolName}" (403 Forbidden): OAuth token has been revoked; re-authenticate.`,
          retryable: false,
        })
      }
      if (reasonText.includes('withdraw') || reasonText.includes('suppress') || reasonText.includes('rights')) {
        return new BuddsTransportError({
          code: 'source_withdrawn',
          status,
          message: `Budds Cloud blocked "${toolName}" (403 Forbidden): referenced source has been withdrawn or suppressed.`,
          retryable: false,
        })
      }
      return new BuddsTransportError({
        code: 'forbidden',
        status,
        message: `Budds Cloud denied "${toolName}" (403 Forbidden): insufficient OAuth scope or learner access.`,
        retryable: false,
      })
    }

    if (status === 410 || status === 451) {
      return new BuddsTransportError({
        code: 'source_withdrawn',
        status,
        message: `Budds Cloud blocked "${toolName}" (HTTP ${status}): source rights withdrawn or unavailable.`,
        retryable: false,
      })
    }

    if (status === 429) {
      const retryAfterSeconds = parseRetryAfterHeader(headers.get('retry-after'))
      return new BuddsTransportError({
        code: 'rate_limited',
        status,
        retryAfterSeconds,
        message: retryAfterSeconds !== undefined
          ? `Budds Cloud rate-limited "${toolName}" (429 Too Many Requests); retry after ${retryAfterSeconds}s.`
          : `Budds Cloud rate-limited "${toolName}" (429 Too Many Requests); retry later.`,
        retryable: true,
      })
    }

    if (status === 503) {
      if (reasonText.includes('capability') || reasonText.includes('disabled')) {
        return new BuddsHarnessContractError({
          code: 'capability_disabled',
          message: `Budds Cloud MCP endpoint is currently disabled for "${toolName}" (503).`,
          retryable: false,
        })
      }
      return new BuddsTransportError({
        code: 'upstream_unavailable',
        status,
        message: `Budds Cloud MCP endpoint is temporarily unavailable for "${toolName}" (503).`,
        retryable: true,
      })
    }

    return new BuddsTransportError({
      code: 'upstream_error',
      status,
      message: `Budds Cloud MCP call "${toolName}" failed with HTTP ${status}.`,
      retryable: status >= 500,
    })
  }
}

// ============================================================================
// Deterministic Mock Transport (Full Frozen `budds.harness-mcp.v1` Reference)
// ============================================================================

export const MOCK_BASE_NOW_MS = 1_797_264_000_000 // 2026-12-14T16:00:00.000Z

export const MOCK_FIXTURE_IDS = Object.freeze({
  learningVoidId: 'void_python_0001',
  secondaryVoidId: 'void_sql_000002',
  objectiveId: 'obj_recursion_01',
  sealedObjectiveId: 'obj_delayed_0001',
  t2ObjectiveId: 'obj_analogy_0001',
  conceptId: 'conc_recursion_01',
  guidedSessionId: 'sess_guided_0001',
  independentSessionId: 'sess_indep_00001',
  sealedSessionId: 'sess_sealed_0001',
  t2PracticeSessionId: 'sess_t2only_0001',
  localDate: '2026-12-14',
  weekStartLocalDate: '2026-12-14',
  timezone: 'America/Toronto',
} as const)

const HINT_CODE_TO_NUMBER: Readonly<Record<M3HarnessHintTierCode, 1 | 2 | 3 | 4>> = Object.freeze({
  H1_question: 1,
  H2_strategy: 2,
  H3_partial_example: 3,
  H4_worked_solution: 4,
})

const PROVENANCE_TIER_RANK: Readonly<Record<M3HarnessProvenanceTier, 0 | 1 | 2>> = Object.freeze({
  T0: 0,
  T1: 1,
  T2: 2,
})

function canonicalStableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalStableStringify(item)).join(',')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStableStringify(v)}`).join(',')}}`
}

interface MockSessionState {
  studySessionId: string
  learningVoidId: string
  objectiveId: string
  objectiveCapability: string
  sessionRevision: number
  assessmentRevision: number
  currentPhase: M3HarnessSessionPhase
  assessmentMode: 'guided_or_practice' | 'sealed_in_app_preferred'
  sealedDeepLinkUrl: string | null
  currentHintTier: 0 | 1 | 2 | 3 | 4
  assisted: boolean
  defaultProvenanceTier: M3HarnessProvenanceTier
  masteryRung: M3HarnessMasteryRung
  priorDraft: {
    phase: M3HarnessSessionPhase
    draftText: string
    activeStudySeconds: number
    savedAt: number
  } | null
}

interface MockSubjectState {
  learningVoidId: string
  title: string
  lifecycle: M3HarnessSubjectLifecycle
  priority: M3HarnessSubjectPriority
  targetWeeklyMinutes: number
  overdueFsrs7ReviewsCount: number
}

interface PendingSubjectProposal {
  token: string
  action: M3HarnessSubjectAction
  learningVoidId: string
  subjectTitle?: string
  priority?: M3HarnessSubjectPriority
  targetWeeklyMinutes?: number
  expiresAt: number
  consumed: boolean
}

interface IdempotencyRecord {
  payloadHash: string
  result: Record<string, unknown>
}

export interface MockTransportOptions {
  lane?: BuddsHarnessLane
}

/**
 * Deterministic in-memory mock transport implementing the frozen `budds.harness-mcp.v1`
 * contract for local development, CI, and offline testing of MCP/ACP clients before
 * connecting to Budds Cloud.
 */
export class MockBuddsMcpTransport implements BuddsMcpTransport {
  readonly mode = 'mock' as const
  readonly lane: BuddsHarnessLane

  private sessions = new Map<string, MockSessionState>()
  private subjects = new Map<string, MockSubjectState>()
  private proposals = new Map<string, PendingSubjectProposal>()
  private idempotencyCache = new Map<string, IdempotencyRecord>()
  private currentPreviewRevision = 0
  private activePreview: {
    revision: number
    weekStartLocalDate: string
    changes: Extract<BuddsHarnessMcpToolOutputMap['budds_reflow_week'], { mode: 'preview' }>['changes']
  } | null = null
  private sequenceCounter = 1

  constructor(options: MockTransportOptions = {}) {
    this.lane = options.lane ?? 'budds_bridge'
    this.reset()
  }

  reset(): void {
    this.sessions = new Map<string, MockSessionState>([
      [
        MOCK_FIXTURE_IDS.guidedSessionId,
        {
          studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
          learningVoidId: MOCK_FIXTURE_IDS.learningVoidId,
          objectiveId: MOCK_FIXTURE_IDS.objectiveId,
          objectiveCapability: 'Trace recursive call stacks and identify terminating base cases.',
          sessionRevision: 1,
          assessmentRevision: 1,
          currentPhase: 'guided_practice',
          assessmentMode: 'guided_or_practice',
          sealedDeepLinkUrl: null,
          currentHintTier: 0,
          assisted: false,
          defaultProvenanceTier: 'T0',
          masteryRung: 'practising',
          priorDraft: null,
        },
      ],
      [
        MOCK_FIXTURE_IDS.independentSessionId,
        {
          studySessionId: MOCK_FIXTURE_IDS.independentSessionId,
          learningVoidId: MOCK_FIXTURE_IDS.learningVoidId,
          objectiveId: MOCK_FIXTURE_IDS.objectiveId,
          objectiveCapability: 'Write an unassisted recursive function with a proven base case.',
          sessionRevision: 1,
          assessmentRevision: 1,
          currentPhase: 'independent_check',
          assessmentMode: 'guided_or_practice',
          sealedDeepLinkUrl: null,
          currentHintTier: 0,
          assisted: false,
          defaultProvenanceTier: 'T0',
          masteryRung: 'practising',
          priorDraft: null,
        },
      ],
      [
        MOCK_FIXTURE_IDS.sealedSessionId,
        {
          studySessionId: MOCK_FIXTURE_IDS.sealedSessionId,
          learningVoidId: MOCK_FIXTURE_IDS.learningVoidId,
          objectiveId: MOCK_FIXTURE_IDS.sealedObjectiveId,
          objectiveCapability: 'Complete a delayed retention transfer check without external hints.',
          sessionRevision: 1,
          assessmentRevision: 1,
          currentPhase: 'independent_check',
          assessmentMode: 'sealed_in_app_preferred',
          sealedDeepLinkUrl: `${BUDDS_SEALED_TODAY_DEEP_LINK_BASE}?sessionId=${MOCK_FIXTURE_IDS.sealedSessionId}`,
          currentHintTier: 0,
          assisted: false,
          defaultProvenanceTier: 'T0',
          masteryRung: 'independent',
          priorDraft: null,
        },
      ],
      [
        MOCK_FIXTURE_IDS.t2PracticeSessionId,
        {
          studySessionId: MOCK_FIXTURE_IDS.t2PracticeSessionId,
          learningVoidId: MOCK_FIXTURE_IDS.secondaryVoidId,
          objectiveId: MOCK_FIXTURE_IDS.t2ObjectiveId,
          objectiveCapability: 'Explore SQL join analogies before accepted T0 source verification.',
          sessionRevision: 1,
          assessmentRevision: 1,
          currentPhase: 'guided_practice',
          assessmentMode: 'guided_or_practice',
          sealedDeepLinkUrl: null,
          currentHintTier: 0,
          assisted: false,
          defaultProvenanceTier: 'T2',
          masteryRung: 'practising',
          priorDraft: null,
        },
      ],
    ])

    this.subjects = new Map<string, MockSubjectState>([
      [
        MOCK_FIXTURE_IDS.learningVoidId,
        {
          learningVoidId: MOCK_FIXTURE_IDS.learningVoidId,
          title: 'Python Foundations',
          lifecycle: 'active',
          priority: 'high',
          targetWeeklyMinutes: 120,
          overdueFsrs7ReviewsCount: 2,
        },
      ],
      [
        MOCK_FIXTURE_IDS.secondaryVoidId,
        {
          learningVoidId: MOCK_FIXTURE_IDS.secondaryVoidId,
          title: 'Relational SQL',
          lifecycle: 'maintenance',
          priority: 'medium',
          targetWeeklyMinutes: 45,
          overdueFsrs7ReviewsCount: 1,
        },
      ],
    ])

    this.proposals = new Map()
    this.idempotencyCache = new Map()
    this.currentPreviewRevision = 0
    this.activePreview = null
    this.sequenceCounter = 1
  }

  private checkIdempotency(
    tool: BuddsHarnessMcpToolName,
    idempotencyKey: string,
    payload: unknown,
  ):
    | { readonly hit: true, readonly result: Record<string, unknown> }
    | { readonly hit: false, readonly conflict: true }
    | { readonly hit: false, readonly conflict: false, readonly cacheKey: string, readonly payloadHash: string } {
    const cacheKey = `${tool}:${idempotencyKey}`
    const payloadHash = canonicalStableStringify(payload)
    const existing = this.idempotencyCache.get(cacheKey)
    if (!existing) {
      return { hit: false, conflict: false, cacheKey, payloadHash }
    }
    if (existing.payloadHash !== payloadHash) {
      return { hit: false, conflict: true }
    }
    return {
      hit: true,
      result: { ...existing.result, idempotentReplay: true },
    }
  }

  private storeIdempotency(cacheKey: string, payloadHash: string, result: Record<string, unknown>): void {
    this.idempotencyCache.set(cacheKey, {
      payloadHash,
      result: { ...result, idempotentReplay: false },
    })
  }

  private nextStableId(prefix: string): string {
    const id = `${prefix}_${String(this.sequenceCounter).padStart(6, '0')}`
    this.sequenceCounter += 1
    return id
  }

  async callTool(
    toolName: BuddsHarnessMcpToolName,
    rawArgs: Record<string, unknown>,
    context: BuddsMcpCallContext = {},
  ): Promise<unknown> {
    if (!BUDDS_MCP_TOOL_MAP.has(toolName)) {
      throw new BuddsHarnessContractError({
        code: 'invalid_input',
        message: `Unknown Budds MCP tool: ${toolName}`,
        retryable: false,
      })
    }

    const validatedInput = validateHarnessMcpToolInput(toolName, rawArgs)
    if (!validatedInput.ok) {
      throw new BuddsHarnessContractError(validatedInput.error)
    }

    const nowMs = context.nowMs ?? MOCK_BASE_NOW_MS
    const output = this.execute(toolName, validatedInput.data, nowMs)
    const validatedOutput = validateHarnessMcpToolOutput(toolName, output)
    if (!validatedOutput.ok) {
      throw new BuddsHarnessContractError(validatedOutput.error)
    }
    return validatedOutput.data
  }

  private execute(
    toolName: BuddsHarnessMcpToolName,
    data: BuddsHarnessMcpToolInputMap[BuddsHarnessMcpToolName],
    nowMs: number,
  ): unknown {
    const lane = this.lane

    switch (toolName) {
      case 'budds_start_day': {
        const input = data as BuddsHarnessMcpToolInputMap['budds_start_day']
        const energyMode = input.energyMode ?? 'standard_25'
        const recommendedDurationMinutes = energyMode === 'full_45' ? 45 : energyMode === 'minimum_15' ? 15 : 25
        const activeSubjects = [...this.subjects.values()].map(subject => ({
          learningVoidId: subject.learningVoidId,
          title: subject.title,
          lifecycle: subject.lifecycle,
          priority: subject.priority,
          overdueFsrs7ReviewsCount: subject.overdueFsrs7ReviewsCount,
          nextObjectiveId: MOCK_FIXTURE_IDS.objectiveId,
          nextObjectiveTitle: 'Recursive base cases',
        }))
        const sealedSession = this.sessions.get(MOCK_FIXTURE_IDS.sealedSessionId)!
        const output: BuddsHarnessMcpToolOutputMap['budds_start_day'] = {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          lane,
          energyMode,
          recommendedDurationMinutes,
          briefingSummary: `Today has ${activeSubjects.length} active or maintenance subjects and 1 delayed retention check ready in Budds.`,
          activeSubjects,
          overdueFsrs7ReviewsCount: activeSubjects.reduce((sum, s) => sum + s.overdueFsrs7ReviewsCount, 0),
          prioritySession: {
            studySessionId: sealedSession.studySessionId,
            learningVoidId: sealedSession.learningVoidId,
            objectiveId: sealedSession.objectiveId,
            objectiveTitle: 'Delayed retention transfer check',
            estimatedMinutes: recommendedDurationMinutes,
            assessmentMode: 'sealed_in_app_preferred',
            sealedDeepLinkUrl: sealedSession.sealedDeepLinkUrl,
          },
          minimumDayOption: {
            energyMode: 'minimum_15',
            durationMinutes: 15,
            studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
            summary: 'Complete a calm 15-minute minimum review block to keep momentum.',
          },
          hasHighStakesSealedCheck: true,
          sealedInAppPreferredSignal: {
            required: true,
            reason: 'A delayed retention check is due and should be completed unassisted inside Budds.',
            sealedDeepLinkUrl: sealedSession.sealedDeepLinkUrl,
          },
        }
        return output
      }

      case 'budds_get_session_context': {
        const input = data as BuddsHarnessMcpToolInputMap['budds_get_session_context']
        const session = this.sessions.get(input.studySessionId)
        if (!session) {
          throw new BuddsHarnessContractError({
            code: 'not_found',
            message: `Study session ${input.studySessionId} was not found`,
            retryable: false,
          })
        }
        const includePriorDraft = input.includePriorDraft ?? true
        const output: BuddsHarnessMcpToolOutputMap['budds_get_session_context'] = {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          lane,
          studySessionId: session.studySessionId,
          learningVoidId: session.learningVoidId,
          sessionRevision: session.sessionRevision,
          assessmentRevision: session.assessmentRevision,
          objectiveId: session.objectiveId,
          objectiveCapability: session.objectiveCapability,
          currentPhase: session.currentPhase,
          assessmentMode: session.assessmentMode,
          sealedDeepLinkUrl: session.sealedDeepLinkUrl,
          externalHintDeliveryAllowed: session.assessmentMode !== 'sealed_in_app_preferred',
          permittedExcerpts: [
            {
              citationAlias: 'src_openstax_py01',
              provenanceTier: 'T0',
              rightsStatus: 'permitted',
              sourceTitle: 'OpenStax Introduction to Python',
              excerptText: 'Every recursive function requires a base case that terminates recursion and a recursive step moving toward that base case.',
            },
            {
              citationAlias: 'src_mdn_calls02',
              provenanceTier: 'T1',
              rightsStatus: 'permitted',
              sourceTitle: 'MDN Call Stack Overview',
              excerptText: 'Each nested function invocation pushes a stack frame until the base condition returns.',
            },
          ],
          t2ExploratoryScaffolds: [
            {
              provenanceTier: 'T2',
              provenanceLabel: M3_HARNESS_T2_REQUIRED_LABEL,
              t2TeachingUse: 'analogy',
              awardsMastery: false,
              countsAsT0Evidence: false,
              text: 'Think of Russian nesting dolls where opening the smallest doll stops the process.',
            },
          ],
          priorDraft: includePriorDraft ? session.priorDraft : null,
          learnerBrief: {
            knowledgeSummary: 'Solid grasp of iterative loops; practicing base-case invariants in recursive functions.',
            supportSummary: 'Benefits from concise step-by-step call stack traces before writing code.',
            explicitPreferences: ['Prefer short explanations', 'Show one worked trace before asking'],
          },
        }
        return output
      }

      case 'budds_record_hint': {
        const input = data as BuddsHarnessMcpToolInputMap['budds_record_hint']
        const idem = this.checkIdempotency(toolName, input.idempotencyKey, input)
        if (idem.hit) return idem.result
        if (idem.conflict) {
          throw new BuddsHarnessContractError({
            code: 'idempotency_key_conflict',
            message: 'idempotencyKey was already used with a different budds_record_hint payload',
            retryable: false,
          })
        }

        const session = this.sessions.get(input.studySessionId)
        if (!session) {
          throw new BuddsHarnessContractError({
            code: 'not_found',
            message: 'Study session not found',
            retryable: false,
          })
        }
        if (session.assessmentMode === 'sealed_in_app_preferred') {
          throw new BuddsHarnessContractError({
            code: 'sealed_assessment_in_app_required',
            message: 'External hint delivery is refused during a sealed in-app delayed retention check',
            retryable: false,
          })
        }
        if (input.expectedSessionRevision !== session.sessionRevision) {
          throw new BuddsHarnessContractError({
            code: 'revision_conflict',
            message: `Expected sessionRevision ${session.sessionRevision}, received ${input.expectedSessionRevision}`,
            retryable: true,
          })
        }

        const requestedTier = HINT_CODE_TO_NUMBER[input.hintTierCode]
        if (requestedTier > session.currentHintTier + 1) {
          throw new BuddsHarnessContractError({
            code: 'invalid_input',
            message: `Cannot skip hint tiers from ${session.currentHintTier} to ${input.hintTierCode}`,
            retryable: false,
          })
        }

        session.currentHintTier = Math.max(session.currentHintTier, requestedTier) as 1 | 2 | 3 | 4
        session.assisted = true
        session.sessionRevision += 1

        const output: BuddsHarnessMcpToolOutputMap['budds_record_hint'] = {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          lane,
          studySessionId: session.studySessionId,
          sessionRevision: session.sessionRevision,
          hintTierCode: input.hintTierCode,
          currentHintTier: session.currentHintTier,
          attemptMode: 'guided',
          awardsMastery: false,
          idempotentReplay: false,
        }
        this.storeIdempotency(idem.cacheKey, idem.payloadHash, output)
        return output
      }

      case 'budds_submit_attempt': {
        const input = data as BuddsHarnessMcpToolInputMap['budds_submit_attempt']
        const idem = this.checkIdempotency(toolName, input.idempotencyKey, input)
        if (idem.hit) return idem.result
        if (idem.conflict) {
          throw new BuddsHarnessContractError({
            code: 'idempotency_key_conflict',
            message: 'idempotencyKey was already used with a different budds_submit_attempt payload',
            retryable: false,
          })
        }

        if (input.localLabSummary && !BUDDS_HARNESS_LANE_DESCRIPTORS[lane].supportsLocalLabSummary) {
          throw new BuddsHarnessContractError({
            code: 'local_lab_lane_unsupported',
            message: `Lane ${lane} does not accept signed localLabSummary receipts (budds_bridge only)`,
            retryable: false,
          })
        }

        const session = this.sessions.get(input.studySessionId)
        if (!session) {
          throw new BuddsHarnessContractError({
            code: 'not_found',
            message: 'Study session not found',
            retryable: false,
          })
        }
        if (session.assessmentMode === 'sealed_in_app_preferred') {
          throw new BuddsHarnessContractError({
            code: 'sealed_assessment_in_app_required',
            message: 'Sealed delayed retention checks must be submitted inside Budds Web/Mobile',
            retryable: false,
          })
        }
        if (
          input.expectedSessionRevision !== session.sessionRevision
          || input.expectedAssessmentRevision !== session.assessmentRevision
        ) {
          throw new BuddsHarnessContractError({
            code: 'revision_conflict',
            message: 'Session or assessment revision conflict on budds_submit_attempt',
            retryable: true,
          })
        }

        // ADR-0006 / ADR-0009: untrusted callers may monotonically downgrade provenance (e.g. T0 -> T2),
        // but MUST NEVER upgrade a session's authoritative provenance tier (e.g. T2 -> T0 or T1 -> T0).
        const requestedProvenance = input.provenanceBasis ?? session.defaultProvenanceTier
        const effectiveProvenance: M3HarnessProvenanceTier =
          PROVENANCE_TIER_RANK[requestedProvenance] > PROVENANCE_TIER_RANK[session.defaultProvenanceTier]
            ? requestedProvenance
            : session.defaultProvenanceTier
        const attemptMode = session.assisted ? 'guided' : 'independent'
        const canAwardMastery = effectiveProvenance === 'T0' && attemptMode === 'independent'

        session.sessionRevision += 1
        if (canAwardMastery) {
          session.masteryRung = 'independent'
        }

        const output: BuddsHarnessMcpToolOutputMap['budds_submit_attempt'] = {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          lane,
          studySessionId: session.studySessionId,
          submissionId: this.nextStableId('subm_m3'),
          sessionRevision: session.sessionRevision,
          attemptMode,
          provenanceTier: effectiveProvenance,
          awardsMastery: canAwardMastery,
          satisfiesT0Mastery: canAwardMastery,
          disclosurePermittedFeedback: canAwardMastery
            ? 'Clear recursive base case and terminating step verified against accepted source evidence.'
            : effectiveProvenance === 'T2'
              ? 'Exploratory practice recorded (not source-checked). Complete an accepted T0 check to earn mastery.'
              : 'Guided attempt recorded. Try a fresh independent problem without hints to earn mastery.',
          updatedMasteryRung: session.masteryRung,
          misconceptionTags: canAwardMastery ? [] : ['missing_base_case_boundary'],
          nextFsrs7ReviewDate: canAwardMastery ? '2026-12-17' : '2026-12-15',
          idempotentReplay: false,
        }
        this.storeIdempotency(idem.cacheKey, idem.payloadHash, output)
        return output
      }

      case 'budds_log_misconception': {
        const input = data as BuddsHarnessMcpToolInputMap['budds_log_misconception']
        const idem = this.checkIdempotency(toolName, input.idempotencyKey, input)
        if (idem.hit) return idem.result
        if (idem.conflict) {
          throw new BuddsHarnessContractError({
            code: 'idempotency_key_conflict',
            message: 'idempotencyKey was already used with a different budds_log_misconception payload',
            retryable: false,
          })
        }

        const output: BuddsHarnessMcpToolOutputMap['budds_log_misconception'] = {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          lane,
          observationId: this.nextStableId('misc_m3'),
          conceptId: input.conceptId,
          layer: 'support_advisory',
          awardsMastery: false,
          mutatesKnowledgeLayer: false,
          idempotentReplay: false,
        }
        this.storeIdempotency(idem.cacheKey, idem.payloadHash, output)
        return output
      }

      case 'budds_save_session_draft': {
        const input = data as BuddsHarnessMcpToolInputMap['budds_save_session_draft']
        const idem = this.checkIdempotency(toolName, input.idempotencyKey, input)
        if (idem.hit) return idem.result
        if (idem.conflict) {
          throw new BuddsHarnessContractError({
            code: 'idempotency_key_conflict',
            message: 'idempotencyKey was already used with a different budds_save_session_draft payload',
            retryable: false,
          })
        }

        const session = this.sessions.get(input.studySessionId)
        if (!session) {
          throw new BuddsHarnessContractError({
            code: 'not_found',
            message: 'Study session not found',
            retryable: false,
          })
        }
        if (input.expectedSessionRevision !== session.sessionRevision) {
          throw new BuddsHarnessContractError({
            code: 'revision_conflict',
            message: `Expected sessionRevision ${session.sessionRevision}, received ${input.expectedSessionRevision}`,
            retryable: true,
          })
        }

        session.sessionRevision += 1
        session.currentPhase = input.phase
        session.priorDraft = {
          phase: input.phase,
          draftText: input.draftText,
          activeStudySeconds: input.activeStudySeconds,
          savedAt: nowMs,
        }

        const output: BuddsHarnessMcpToolOutputMap['budds_save_session_draft'] = {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          lane,
          studySessionId: session.studySessionId,
          sessionRevision: session.sessionRevision,
          phase: input.phase,
          activeStudySeconds: input.activeStudySeconds,
          handoffReady: true,
          savedAt: nowMs,
          idempotentReplay: false,
        }
        this.storeIdempotency(idem.cacheKey, idem.payloadHash, output)
        return output
      }

      case 'budds_manage_subject': {
        const input = data as BuddsHarnessMcpToolInputMap['budds_manage_subject']
        const idem = this.checkIdempotency(toolName, input.idempotencyKey, input)
        if (idem.hit) return idem.result
        if (idem.conflict) {
          throw new BuddsHarnessContractError({
            code: 'idempotency_key_conflict',
            message: 'idempotencyKey was already used with a different budds_manage_subject payload',
            retryable: false,
          })
        }

        if (input.stage === 'propose') {
          const targetVoidId = input.learningVoidId ?? this.nextStableId('void_new')
          const token = `cnf_${String(this.sequenceCounter).padStart(8, '0')}_0000000000000001`
          this.sequenceCounter += 1
          const expiresAt = nowMs + 5 * 60_000
          this.proposals.set(token, {
            token,
            action: input.action,
            learningVoidId: targetVoidId,
            subjectTitle: input.subjectTitle,
            priority: input.priority,
            targetWeeklyMinutes: input.targetWeeklyMinutes,
            expiresAt,
            consumed: false,
          })

          const currentAllocated = [...this.subjects.values()].reduce((sum, s) => sum + s.targetWeeklyMinutes, 0)
          const output: BuddsHarnessMcpToolOutputMap['budds_manage_subject'] = {
            contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
            lane,
            stage: 'propose',
            action: input.action,
            mutated: false,
            feasibilityPreview: {
              feasible: true,
              projectedWeeklyMinutes: currentAllocated,
              availableWeeklyBudgetMinutes: 240,
              impactedSubjectIds: [...this.subjects.keys()],
              summary: `Proposed ${input.action} stays within your 240-minute weekly availability budget.`,
            },
            confirmationToken: token,
            expiresAt,
            idempotentReplay: false,
          }
          this.storeIdempotency(idem.cacheKey, idem.payloadHash, output)
          return output
        }

        // stage === 'confirm'
        const token = input.confirmationToken
        if (!token) {
          throw new BuddsHarnessContractError({
            code: 'confirmation_token_required',
            message: 'confirmationToken is required to confirm subject changes',
            retryable: false,
          })
        }
        const proposal = this.proposals.get(token)
        if (!proposal || proposal.consumed) {
          throw new BuddsHarnessContractError({
            code: 'confirmation_token_invalid',
            message: 'confirmationToken is unknown or already consumed',
            retryable: false,
          })
        }
        if (nowMs > proposal.expiresAt) {
          throw new BuddsHarnessContractError({
            code: 'confirmation_token_expired',
            message: 'confirmationToken has expired; run stage "propose" again',
            retryable: false,
          })
        }
        if (
          proposal.action !== input.action
          || (input.learningVoidId !== undefined && proposal.learningVoidId !== input.learningVoidId)
          || proposal.priority !== input.priority
          || proposal.subjectTitle !== input.subjectTitle
          || proposal.targetWeeklyMinutes !== input.targetWeeklyMinutes
        ) {
          throw new BuddsHarnessContractError({
            code: 'confirmation_token_invalid',
            message: 'confirmationToken does not match the proposed action, subject, or parameters',
            retryable: false,
          })
        }

        proposal.consumed = true
        let subject = this.subjects.get(proposal.learningVoidId)
        if (!subject) {
          subject = {
            learningVoidId: proposal.learningVoidId,
            title: proposal.subjectTitle ?? 'New Subject',
            lifecycle: 'active',
            priority: proposal.priority ?? 'medium',
            targetWeeklyMinutes: proposal.targetWeeklyMinutes ?? 60,
            overdueFsrs7ReviewsCount: 0,
          }
          this.subjects.set(subject.learningVoidId, subject)
        }
        if (input.action === 'pause') subject.lifecycle = 'paused'
        else if (input.action === 'resume') subject.lifecycle = 'active'
        else if (input.action === 'maintenance') subject.lifecycle = 'maintenance'
        else if (input.action === 'archive') subject.lifecycle = 'archived'
        else if (input.action === 'set_priority' && input.priority) subject.priority = input.priority

        const output: BuddsHarnessMcpToolOutputMap['budds_manage_subject'] = {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          lane,
          stage: 'confirm',
          action: input.action,
          mutated: true,
          learningVoidId: subject.learningVoidId,
          resultingLifecycle: subject.lifecycle,
          resultingPriority: subject.priority,
          confirmedAt: nowMs,
          idempotentReplay: false,
        }
        this.storeIdempotency(idem.cacheKey, idem.payloadHash, output)
        return output
      }

      case 'budds_reflow_week': {
        const input = data as BuddsHarnessMcpToolInputMap['budds_reflow_week']
        const weekStartLocalDate = input.weekStartLocalDate ?? MOCK_FIXTURE_IDS.weekStartLocalDate

        if (input.mode === 'preview') {
          const previewChanges: Extract<BuddsHarnessMcpToolOutputMap['budds_reflow_week'], { mode: 'preview' }>['changes'] = [
            {
              studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
              learningVoidId: MOCK_FIXTURE_IDS.learningVoidId,
              fromLocalDate: weekStartLocalDate,
              toLocalDate: '2026-12-15',
              durationMinutes: 25,
              changeKind: 'moved',
            },
            {
              studySessionId: MOCK_FIXTURE_IDS.sealedSessionId,
              learningVoidId: MOCK_FIXTURE_IDS.learningVoidId,
              fromLocalDate: weekStartLocalDate,
              toLocalDate: weekStartLocalDate,
              durationMinutes: 20,
              changeKind: 'preserved_retention',
            },
          ]
          this.currentPreviewRevision += 1
          this.activePreview = {
            revision: this.currentPreviewRevision,
            weekStartLocalDate,
            changes: previewChanges,
          }
          const output: BuddsHarnessMcpToolOutputMap['budds_reflow_week'] = {
            contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
            lane,
            mode: 'preview',
            committed: false,
            previewRevision: this.activePreview.revision,
            weekStartLocalDate: this.activePreview.weekStartLocalDate,
            changes: previewChanges,
            calendarProjectionUpdated: false,
          }
          return output
        }

        // mode === 'accept'
        const idem = this.checkIdempotency(toolName, input.idempotencyKey!, input)
        if (idem.hit) return idem.result
        if (idem.conflict) {
          throw new BuddsHarnessContractError({
            code: 'idempotency_key_conflict',
            message: 'idempotencyKey was already used with a different budds_reflow_week accept payload',
            retryable: false,
          })
        }
        if (
          this.activePreview === null
          || input.previewRevision !== this.activePreview.revision
          || (input.weekStartLocalDate !== undefined && input.weekStartLocalDate !== this.activePreview.weekStartLocalDate)
        ) {
          throw new BuddsHarnessContractError({
            code: 'preview_revision_mismatch',
            message: 'Reflow accept does not match the active preview revision and week',
            retryable: true,
          })
        }

        const acceptedPreview = this.activePreview
        this.activePreview = null

        const output: BuddsHarnessMcpToolOutputMap['budds_reflow_week'] = {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          lane,
          mode: 'accept',
          committed: true,
          acceptedPreviewRevision: acceptedPreview.revision,
          weekStartLocalDate: acceptedPreview.weekStartLocalDate,
          appliedChangeCount: acceptedPreview.changes.length,
          calendarProjectionUpdated: true,
          idempotentReplay: false,
        }
        this.storeIdempotency(idem.cacheKey, idem.payloadHash, output)
        return output
      }
    }
  }
}

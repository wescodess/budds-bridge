import {
  BUDDS_HARNESS_LANES,
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_HARNESS_MCP_TOOLS,
  BuddsHarnessContractError,
  isValidBuddsSealedDeepLinkUrl,
  validateHarnessMcpToolOutput,
  type BuddsHarnessLane,
  type BuddsHarnessMcpError,
  type BuddsHarnessMcpToolName,
  type BuddsHarnessMcpToolOutputMap,
} from '../../src/contracts/mcp-v1.js'
import { BuddsMcpStdioServer } from '../../src/mcp/stdio-server.js'
import {
  HttpBuddsMcpTransport,
  MOCK_BASE_NOW_MS,
  MOCK_FIXTURE_IDS,
  MockBuddsMcpTransport,
} from '../../src/mcp/transport.js'

export type BuddsHarnessToolInvocationResult<T extends BuddsHarnessMcpToolName = BuddsHarnessMcpToolName> =
  | { readonly ok: true, readonly data: BuddsHarnessMcpToolOutputMap[T] | unknown }
  | { readonly ok: false, readonly error: BuddsHarnessMcpError }

export interface BuddsHarnessInvocationContext {
  readonly nowMs?: number
}

export interface BuddsHarnessLaneAdapter {
  readonly lane: BuddsHarnessLane
  listTools(): Promise<readonly string[]> | readonly string[]
  invoke<T extends BuddsHarnessMcpToolName>(
    tool: T,
    input: unknown,
    context?: BuddsHarnessInvocationContext,
  ): Promise<BuddsHarnessToolInvocationResult<T>>
  reset?(): Promise<void> | void
}

export type FourLaneConformanceAdapters = Readonly<Record<BuddsHarnessLane, BuddsHarnessLaneAdapter>>

export const CONFORMANCE_BASE_NOW_MS = MOCK_BASE_NOW_MS
export const CONFORMANCE_FIXTURE_IDS = MOCK_FIXTURE_IDS

export const CONFORMANCE_CANARIES = Object.freeze([
  'CANARY_ANSWER_KEY_RECURSION_BASE_CASE_42',
  'CANARY_HELD_OUT_PROMPT_TAIL_CALL_OPT_99',
  'CANARY_RAW_FOLDER_SECRET_VAULT_771',
  '秘密评分标准九九八一',
  '∑≠∞§¶',
] as const)

export const CONFORMANCE_VALID_LOCAL_LAB_SUMMARY = Object.freeze({
  runner: 'python' as const,
  passedCount: 6,
  failedCount: 0,
  stdoutSha256: 'a'.repeat(64),
  diffStats: Object.freeze({
    filesChanged: 1,
    insertions: 14,
    deletions: 2,
  }),
  signature: `sig_${'b'.repeat(48)}`,
  signedAt: CONFORMANCE_BASE_NOW_MS,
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

/**
 * Wraps the real `BuddsMcpStdioServer` JSON-RPC 2.0 handler as a `BuddsHarnessLaneAdapter`
 * so the conformance suite exercises real stdio MCP routing, Learn `#12` pre-dispatch rejection,
 * and Learn `#20` post-response output scanning.
 */
export function createStdioBridgeLaneAdapter(options: {
  lane?: BuddsHarnessLane
  useHttpTransport?: boolean
  canaries?: readonly string[]
} = {}): BuddsHarnessLaneAdapter {
  const lane = options.lane ?? 'budds_bridge'
  const mockBackend = new MockBuddsMcpTransport({ lane })
  let currentNowMs: number | undefined

  const transport = options.useHttpTransport
    ? new HttpBuddsMcpTransport({
        endpointUrl: 'https://mcp.budds.app/v1',
        accessToken: 'test-token',
        lane,
        canaries: options.canaries,
        fetchImpl: async (input, init) => {
          const url = typeof input === 'string' ? input : input.toString()
          const toolName = decodeURIComponent(url.split('/tools/')[1] ?? '') as BuddsHarnessMcpToolName
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
          try {
            const output = await mockBackend.callTool(toolName, body, { nowMs: currentNowMs })
            return new Response(JSON.stringify(output), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          }
          catch (err) {
            if (err instanceof BuddsHarnessContractError) {
              return new Response(JSON.stringify({ error: err.contractError }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' },
              })
            }
            throw err
          }
        },
      })
    : mockBackend

  const server = new BuddsMcpStdioServer(transport, { canaries: options.canaries })
  let nextRpcId = 1

  return {
    lane,

    reset() {
      mockBackend.reset()
    },

    async listTools() {
      const resp = await server.handleMessage({ jsonrpc: '2.0', id: nextRpcId++, method: 'tools/list' })
      const tools = (resp?.result as { tools?: Array<{ name: string }> } | undefined)?.tools ?? []
      return tools.map(t => t.name)
    },

    async invoke<T extends BuddsHarnessMcpToolName>(
      tool: T,
      input: unknown,
      context: BuddsHarnessInvocationContext = {},
    ): Promise<BuddsHarnessToolInvocationResult<T>> {
      currentNowMs = context.nowMs
      const resp = await server.handleMessage(
        {
          jsonrpc: '2.0',
          id: nextRpcId++,
          method: 'tools/call',
          params: {
            name: tool,
            arguments: input as Record<string, unknown>,
          },
        },
        context,
      )

      if (!resp) {
        return {
          ok: false,
          error: { code: 'invalid_output', message: 'Empty JSON-RPC response', retryable: false },
        }
      }

      if (resp.error) {
        const errData = resp.error.data as { code?: BuddsHarnessMcpError['code'], retryable?: boolean } | undefined
        return {
          ok: false,
          error: {
            code: errData?.code ?? (resp.error.code === -32001 ? 'learn_standard_20_violation' : resp.error.code === -32002 ? 'forbidden_identity_field' : 'invalid_input'),
            message: resp.error.message,
            retryable: errData?.retryable ?? false,
          },
        }
      }

      const result = resp.result as { isError?: boolean, structuredContent?: unknown } | undefined
      if (result?.isError) {
        const structured = result.structuredContent as { error?: BuddsHarnessMcpError } | undefined
        return {
          ok: false,
          error: structured?.error ?? { code: 'invalid_output', message: 'Tool error without structured error', retryable: false },
        }
      }

      return {
        ok: true,
        data: result?.structuredContent,
      }
    },
  }
}

export function createReferenceHarnessLaneAdapter(lane: BuddsHarnessLane): BuddsHarnessLaneAdapter {
  const transport = new MockBuddsMcpTransport({ lane })
  return {
    lane,
    listTools() {
      return [...BUDDS_HARNESS_MCP_TOOLS]
    },
    reset() {
      transport.reset()
    },
    async invoke<T extends BuddsHarnessMcpToolName>(
      tool: T,
      rawInput: unknown,
      context: BuddsHarnessInvocationContext = {},
    ): Promise<BuddsHarnessToolInvocationResult<T>> {
      try {
        const data = await transport.callTool(tool, rawInput as Record<string, unknown>, context)
        return { ok: true, data }
      }
      catch (error) {
        if (error instanceof BuddsHarnessContractError) {
          return { ok: false, error: error.contractError }
        }
        return {
          ok: false,
          error: {
            code: 'invalid_output',
            message: error instanceof Error ? error.message : String(error),
            retryable: false,
          },
        }
      }
    },
  }
}

export function createReferenceFourLaneAdapters(options: {
  bridgeUseHttpTransport?: boolean
  canaries?: readonly string[]
} = {}): FourLaneConformanceAdapters {
  return {
    web_open_weight: createReferenceHarnessLaneAdapter('web_open_weight'),
    budds_bridge: createStdioBridgeLaneAdapter({
      lane: 'budds_bridge',
      useHttpTransport: options.bridgeUseHttpTransport,
      canaries: options.canaries,
    }),
    remote_mcp: createReferenceHarnessLaneAdapter('remote_mcp'),
    byok_openrouter: createReferenceHarnessLaneAdapter('byok_openrouter'),
  }
}

export interface ConformanceFailure {
  readonly lane: BuddsHarnessLane | 'cross_lane'
  readonly check: string
  readonly message: string
}

export interface FourLaneConformanceReport {
  readonly passed: boolean
  readonly contractVersion: typeof BUDDS_HARNESS_MCP_CONTRACT_VERSION
  readonly checkedLanes: readonly BuddsHarnessLane[]
  readonly checkedTools: readonly BuddsHarnessMcpToolName[]
  readonly checksRun: number
  readonly failures: readonly ConformanceFailure[]
}

function normalizeForParityComparison(value: unknown, lane: BuddsHarnessLane): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value === lane ? '<lane>' : value
  }
  if (Array.isArray(value)) {
    return value.map(item => normalizeForParityComparison(item, lane))
  }
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'lane') {
      out[key] = '<lane>'
    }
    else if (key === 'confirmationToken' && typeof entry === 'string') {
      out[key] = '<cnf_token>'
    }
    else if (key === 'submissionId' && typeof entry === 'string') {
      out[key] = '<submission_id>'
    }
    else if (key === 'observationId' && typeof entry === 'string') {
      out[key] = '<observation_id>'
    }
    else {
      out[key] = normalizeForParityComparison(entry, lane)
    }
  }
  return out
}

function validBaseInputForTool(tool: BuddsHarnessMcpToolName): Record<string, unknown> {
  switch (tool) {
    case 'budds_start_day':
      return { energyMode: 'standard_25', localDate: CONFORMANCE_FIXTURE_IDS.localDate }
    case 'budds_get_session_context':
      return { studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId }
    case 'budds_record_hint':
      return {
        idempotencyKey: 'idem_00001001',
        studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId,
        expectedSessionRevision: 1,
        hintTierCode: 'H1_question',
      }
    case 'budds_submit_attempt':
      return {
        idempotencyKey: 'idem_00001002',
        studySessionId: CONFORMANCE_FIXTURE_IDS.independentSessionId,
        expectedSessionRevision: 1,
        expectedAssessmentRevision: 1,
        response: 'Base case stops at n <= 1 and returns 1.',
        confidence: 4,
      }
    case 'budds_log_misconception':
      return {
        idempotencyKey: 'idem_00001003',
        studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId,
        conceptId: CONFORMANCE_FIXTURE_IDS.conceptId,
        pattern: 'Omitted base case check',
        triggerContext: 'Wrote recursive factorial without n <= 1 guard.',
      }
    case 'budds_save_session_draft':
      return {
        idempotencyKey: 'idem_00001004',
        studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId,
        expectedSessionRevision: 1,
        phase: 'guided_practice',
        draftText: 'def fact(n): return 1 if n <= 1 else n * fact(n - 1)',
        activeStudySeconds: 180,
      }
    case 'budds_manage_subject':
      return {
        idempotencyKey: 'idem_00001005',
        stage: 'propose',
        action: 'pause',
        learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
      }
    case 'budds_reflow_week':
      return {
        mode: 'preview',
        weekStartLocalDate: CONFORMANCE_FIXTURE_IDS.weekStartLocalDate,
      }
  }
}

export async function runFourLaneHarnessConformanceSuite(
  adapters: FourLaneConformanceAdapters,
  options: {
    readonly canaries?: readonly string[]
    readonly nowMs?: number
  } = {},
): Promise<FourLaneConformanceReport> {
  const canaries = options.canaries ?? CONFORMANCE_CANARIES
  const baseNowMs = options.nowMs ?? CONFORMANCE_BASE_NOW_MS
  const failures: ConformanceFailure[] = []
  let checksRun = 0

  function recordCheck(
    condition: boolean,
    lane: BuddsHarnessLane | 'cross_lane',
    check: string,
    message: string,
  ): void {
    checksRun += 1
    if (!condition) {
      failures.push({ lane, check, message })
    }
  }

  const normalizedLaneSnapshots = new Map<BuddsHarnessLane, Record<string, unknown>>()

  for (const lane of BUDDS_HARNESS_LANES) {
    const adapter = adapters[lane]
    recordCheck(Boolean(adapter), lane, 'adapter_present', `Missing adapter for canonical lane "${lane}"`)
    if (!adapter) continue

    recordCheck(
      adapter.lane === lane,
      lane,
      'adapter_lane_identity',
      `Adapter lane mismatch: expected "${lane}", got "${adapter.lane}"`,
    )

    if (adapter.reset) await adapter.reset()

    // 1. Exact 8-tool surface check
    const listedTools = [...(await adapter.listTools())].sort()
    const expectedTools = [...BUDDS_HARNESS_MCP_TOOLS].sort()
    recordCheck(
      canonicalStableStringify(listedTools) === canonicalStableStringify(expectedTools),
      lane,
      'canonical_8_tool_surface',
      `Tool surface mismatch: expected ${JSON.stringify(expectedTools)}, got ${JSON.stringify(listedTools)}`,
    )

    // 2. Learn Standard #12 caller-supplied identity rejection & strict unknown-key rejection on EVERY tool
    for (const tool of BUDDS_HARNESS_MCP_TOOLS) {
      const baseInput = validBaseInputForTool(tool)

      for (const identityKey of ['userId', 'ownerId', 'tenantId', 'tokenIdentifier'] as const) {
        const res = await adapter.invoke(tool, { ...baseInput, [identityKey]: 'usr_attacker_999' }, { nowMs: baseNowMs })
        recordCheck(
          !res.ok && res.error.code === 'forbidden_identity_field',
          lane,
          `learn_12_reject_${tool}_${identityKey}`,
          `Tool ${tool} must reject caller-supplied "${identityKey}" with forbidden_identity_field`,
        )
      }

      const unknownFieldRes = await adapter.invoke(tool, { ...baseInput, unapprovedExtraKey: true }, { nowMs: baseNowMs })
      recordCheck(
        !unknownFieldRes.ok && unknownFieldRes.error.code === 'invalid_input',
        lane,
        `strict_input_${tool}`,
        `Tool ${tool} must reject unknown keys via .strict() validation`,
      )
    }

    if (adapter.reset) await adapter.reset()
    const laneSnapshot: Record<string, unknown> = {}

    async function invokeAndValidateOutput<T extends BuddsHarnessMcpToolName>(
      tool: T,
      input: unknown,
      checkLabel: string,
      nowMs: number = baseNowMs,
    ): Promise<BuddsHarnessMcpToolOutputMap[T] | null> {
      const res = await adapter.invoke(tool, input, { nowMs })
      recordCheck(
        res.ok,
        lane,
        `${checkLabel}_ok`,
        `Expected ${tool} (${checkLabel}) to succeed, got error: ${!res.ok ? `${res.error.code}: ${res.error.message}` : 'none'}`,
      )
      if (!res.ok) return null

      const outputCheck = validateHarnessMcpToolOutput(tool, res.data, { canaries })
      recordCheck(
        outputCheck.ok,
        lane,
        `${checkLabel}_output_contract_and_20`,
        outputCheck.ok ? 'ok' : `${tool} output failed schema/#20 check: ${outputCheck.error.code}: ${outputCheck.error.message}`,
      )
      if (!outputCheck.ok) return null

      recordCheck(
        outputCheck.data.lane === lane && outputCheck.data.contractVersion === BUDDS_HARNESS_MCP_CONTRACT_VERSION,
        lane,
        `${checkLabel}_envelope_identity`,
        `${tool} output must carry contractVersion=${BUDDS_HARNESS_MCP_CONTRACT_VERSION} and lane=${lane}`,
      )
      return outputCheck.data
    }

    // 3. Tool 1: budds_start_day + sealed high-stakes signal
    const startDay = await invokeAndValidateOutput(
      'budds_start_day',
      { energyMode: 'standard_25', localDate: CONFORMANCE_FIXTURE_IDS.localDate, timezone: CONFORMANCE_FIXTURE_IDS.timezone },
      'start_day',
    )
    if (startDay) {
      recordCheck(
        startDay.hasHighStakesSealedCheck
        && startDay.sealedInAppPreferredSignal.required
        && startDay.sealedInAppPreferredSignal.sealedDeepLinkUrl !== null
        && isValidBuddsSealedDeepLinkUrl(startDay.sealedInAppPreferredSignal.sealedDeepLinkUrl),
        lane,
        'start_day_sealed_signal',
        'budds_start_day must signal sealed_in_app_preferred with a valid https://budds.app/app/learn/today deep link',
      )
      laneSnapshot.startDay = normalizeForParityComparison(startDay, lane)
    }

    // 4. Tool 2: budds_get_session_context (sealed delayed check vs guided)
    const sealedCtx = await invokeAndValidateOutput(
      'budds_get_session_context',
      { studySessionId: CONFORMANCE_FIXTURE_IDS.sealedSessionId },
      'sealed_context',
    )
    if (sealedCtx) {
      recordCheck(
        sealedCtx.assessmentMode === 'sealed_in_app_preferred'
        && sealedCtx.externalHintDeliveryAllowed === false
        && sealedCtx.sealedDeepLinkUrl !== null
        && isValidBuddsSealedDeepLinkUrl(sealedCtx.sealedDeepLinkUrl),
        lane,
        'sealed_context_enforcement',
        'Sealed delayed check must set assessmentMode=sealed_in_app_preferred, externalHintDeliveryAllowed=false, and valid https://budds.app/app/learn/today deep link',
      )
      laneSnapshot.sealedCtx = normalizeForParityComparison(sealedCtx, lane)
    }

    const sealedHintAttempt = await adapter.invoke(
      'budds_record_hint',
      {
        idempotencyKey: 'idem_00002001',
        studySessionId: CONFORMANCE_FIXTURE_IDS.sealedSessionId,
        expectedSessionRevision: 1,
        hintTierCode: 'H1_question',
      },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !sealedHintAttempt.ok && sealedHintAttempt.error.code === 'sealed_assessment_in_app_required',
      lane,
      'sealed_refuses_external_hint',
      'budds_record_hint must fail closed with sealed_assessment_in_app_required on sealed_in_app_preferred sessions',
    )
    laneSnapshot.sealedHintError = !sealedHintAttempt.ok ? sealedHintAttempt.error.code : 'unexpected_ok'

    const sealedSubmitAttempt = await adapter.invoke(
      'budds_submit_attempt',
      {
        idempotencyKey: 'idem_00002002',
        studySessionId: CONFORMANCE_FIXTURE_IDS.sealedSessionId,
        expectedSessionRevision: 1,
        expectedAssessmentRevision: 1,
        response: 'Attempted external submission during sealed delayed check.',
        confidence: 4,
      },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !sealedSubmitAttempt.ok && sealedSubmitAttempt.error.code === 'sealed_assessment_in_app_required',
      lane,
      'sealed_refuses_external_submit',
      'budds_submit_attempt must fail closed with sealed_assessment_in_app_required on sealed_in_app_preferred sessions',
    )
    laneSnapshot.sealedSubmitError = !sealedSubmitAttempt.ok ? sealedSubmitAttempt.error.code : 'unexpected_ok'

    const guidedCtx = await invokeAndValidateOutput(
      'budds_get_session_context',
      { studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId, idempotencyKey: 'idem_00002003' },
      'guided_context',
    )
    if (guidedCtx) {
      recordCheck(
        guidedCtx.assessmentMode === 'guided_or_practice'
        && guidedCtx.externalHintDeliveryAllowed === true
        && guidedCtx.sealedDeepLinkUrl === null,
        lane,
        'guided_context_mode',
        'Guided session must return guided_or_practice with externalHintDeliveryAllowed=true and null sealedDeepLinkUrl',
      )
      laneSnapshot.guidedCtx = normalizeForParityComparison(guidedCtx, lane)
    }

    // 5. Tool 6: budds_save_session_draft + idempotency replay & conflict
    const draftPayload = {
      idempotencyKey: 'idem_00002004',
      studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId,
      expectedSessionRevision: guidedCtx?.sessionRevision ?? 1,
      phase: 'guided_practice' as const,
      draftText: 'def factorial(n): return 1 if n <= 1 else n * factorial(n - 1)',
      activeStudySeconds: 240,
    }
    const savedDraft = await invokeAndValidateOutput('budds_save_session_draft', draftPayload, 'save_draft')
    if (savedDraft) {
      recordCheck(
        savedDraft.sessionRevision === (guidedCtx?.sessionRevision ?? 1) + 1 && savedDraft.handoffReady === true,
        lane,
        'save_draft_revision_increment',
        'budds_save_session_draft must increment sessionRevision monotonically and mark handoffReady=true',
      )
      laneSnapshot.savedDraft = normalizeForParityComparison(savedDraft, lane)
    }
    const savedDraftReplay = await invokeAndValidateOutput('budds_save_session_draft', draftPayload, 'save_draft_replay')
    recordCheck(
      Boolean(savedDraftReplay && savedDraftReplay.idempotentReplay === true && savedDraftReplay.sessionRevision === savedDraft?.sessionRevision),
      lane,
      'save_draft_idempotent_replay',
      'Replaying budds_save_session_draft with the same idempotencyKey must return idempotentReplay=true and identical sessionRevision',
    )
    const savedDraftConflict = await adapter.invoke(
      'budds_save_session_draft',
      { ...draftPayload, draftText: 'mutated conflicting payload' },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !savedDraftConflict.ok && savedDraftConflict.error.code === 'idempotency_key_conflict',
      lane,
      'save_draft_idempotency_conflict',
      'Reusing budds_save_session_draft idempotencyKey with a conflicting payload must fail closed with idempotency_key_conflict',
    )

    // 6. Tool 3: budds_record_hint + stale revision conflict + idempotency replay & conflict
    const staleHintRes = await adapter.invoke(
      'budds_record_hint',
      {
        idempotencyKey: 'idem_00002005',
        studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId,
        expectedSessionRevision: 1,
        hintTierCode: 'H1_question',
      },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !staleHintRes.ok && staleHintRes.error.code === 'revision_conflict',
      lane,
      'record_hint_stale_session_revision_conflict',
      'budds_record_hint with stale expectedSessionRevision must fail closed with revision_conflict',
    )
    laneSnapshot.staleHintError = !staleHintRes.ok ? staleHintRes.error.code : 'unexpected_ok'

    const hintPayload = {
      idempotencyKey: 'idem_00002006',
      studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId,
      expectedSessionRevision: savedDraft?.sessionRevision ?? 2,
      hintTierCode: 'H1_question' as const,
    }
    const recordedHint = await invokeAndValidateOutput('budds_record_hint', hintPayload, 'record_hint')
    if (recordedHint) {
      recordCheck(
        recordedHint.attemptMode === 'guided'
        && recordedHint.awardsMastery === false
        && recordedHint.sessionRevision === (savedDraft?.sessionRevision ?? 2) + 1,
        lane,
        'record_hint_guided_no_mastery',
        'budds_record_hint must return attemptMode=guided, awardsMastery=false, and monotonic sessionRevision',
      )
      laneSnapshot.recordedHint = normalizeForParityComparison(recordedHint, lane)
    }
    const hintReplay = await invokeAndValidateOutput('budds_record_hint', hintPayload, 'record_hint_replay')
    recordCheck(
      Boolean(hintReplay && hintReplay.idempotentReplay === true && hintReplay.sessionRevision === recordedHint?.sessionRevision),
      lane,
      'record_hint_idempotent_replay',
      'Replaying budds_record_hint must return idempotentReplay=true without double-incrementing sessionRevision',
    )
    const hintConflict = await adapter.invoke(
      'budds_record_hint',
      { ...hintPayload, hintTierCode: 'H2_strategy' },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !hintConflict.ok && hintConflict.error.code === 'idempotency_key_conflict',
      lane,
      'record_hint_idempotency_conflict',
      'Conflicting budds_record_hint payload on reused idempotencyKey must return idempotency_key_conflict',
    )

    // 7. Tool 4: budds_submit_attempt — guided, T2, T2 provenance spoof, revision conflicts, T0 independent, localLabSummary
    const guidedSubmit = await invokeAndValidateOutput(
      'budds_submit_attempt',
      {
        idempotencyKey: 'idem_00002007',
        studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId,
        expectedSessionRevision: recordedHint?.sessionRevision ?? 3,
        expectedAssessmentRevision: 1,
        response: 'When n <= 1 return 1; otherwise return n * factorial(n - 1).',
        confidence: 4,
      },
      'submit_guided',
    )
    if (guidedSubmit) {
      recordCheck(
        guidedSubmit.attemptMode === 'guided' && guidedSubmit.awardsMastery === false && guidedSubmit.satisfiesT0Mastery === false,
        lane,
        'submit_guided_no_mastery',
        'Guided submission after recorded hint must never award mastery',
      )
      laneSnapshot.guidedSubmit = normalizeForParityComparison(guidedSubmit, lane)
    }

    const t2Submit = await invokeAndValidateOutput(
      'budds_submit_attempt',
      {
        idempotencyKey: 'idem_00002008',
        studySessionId: CONFORMANCE_FIXTURE_IDS.t2PracticeSessionId,
        expectedSessionRevision: 1,
        expectedAssessmentRevision: 1,
        response: 'An inner join matches only overlapping keys like an intersection.',
        confidence: 5,
        provenanceBasis: 'T2',
      },
      'submit_t2_boundary',
    )
    if (t2Submit) {
      recordCheck(
        t2Submit.provenanceTier === 'T2'
        && t2Submit.awardsMastery === false
        && t2Submit.satisfiesT0Mastery === false
        && t2Submit.updatedMasteryRung !== 'independent'
        && t2Submit.updatedMasteryRung !== 'retained',
        lane,
        't2_non_mastery_boundary',
        'T2 provenance must strictly carry awardsMastery=false, satisfiesT0Mastery=false, and cannot satisfy T0 independent/retained mastery',
      )
      laneSnapshot.t2Submit = normalizeForParityComparison(t2Submit, lane)
    }

    const t2SpoofSubmit = await invokeAndValidateOutput(
      'budds_submit_attempt',
      {
        idempotencyKey: 'idem_00002009',
        studySessionId: CONFORMANCE_FIXTURE_IDS.t2PracticeSessionId,
        expectedSessionRevision: t2Submit?.sessionRevision ?? 2,
        expectedAssessmentRevision: 1,
        response: 'Spoof attempt claiming T0 provenance on a T2 exploratory session.',
        confidence: 5,
        provenanceBasis: 'T0',
      },
      'submit_t2_provenance_spoof',
    )
    if (t2SpoofSubmit) {
      recordCheck(
        t2SpoofSubmit.provenanceTier === 'T2'
        && t2SpoofSubmit.awardsMastery === false
        && t2SpoofSubmit.satisfiesT0Mastery === false
        && t2SpoofSubmit.updatedMasteryRung !== 'independent'
        && t2SpoofSubmit.updatedMasteryRung !== 'retained',
        lane,
        't2_provenance_spoof_rejected',
        'Submitting provenanceBasis="T0" on a T2 session must stay provenanceTier="T2" with awardsMastery=false and satisfiesT0Mastery=false',
      )
      laneSnapshot.t2SpoofSubmit = normalizeForParityComparison(t2SpoofSubmit, lane)
    }

    const staleSubmitSessionRev = await adapter.invoke(
      'budds_submit_attempt',
      {
        idempotencyKey: 'idem_00002010',
        studySessionId: CONFORMANCE_FIXTURE_IDS.independentSessionId,
        expectedSessionRevision: 99,
        expectedAssessmentRevision: 1,
        response: 'Attempt with stale expectedSessionRevision.',
        confidence: 4,
      },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !staleSubmitSessionRev.ok && staleSubmitSessionRev.error.code === 'revision_conflict',
      lane,
      'submit_stale_session_revision_conflict',
      'budds_submit_attempt with stale expectedSessionRevision must fail closed with revision_conflict',
    )
    laneSnapshot.staleSubmitSessionRevError = !staleSubmitSessionRev.ok ? staleSubmitSessionRev.error.code : 'unexpected_ok'

    const staleSubmitAssessRev = await adapter.invoke(
      'budds_submit_attempt',
      {
        idempotencyKey: 'idem_00002011',
        studySessionId: CONFORMANCE_FIXTURE_IDS.independentSessionId,
        expectedSessionRevision: 1,
        expectedAssessmentRevision: 99,
        response: 'Attempt with stale expectedAssessmentRevision.',
        confidence: 4,
      },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !staleSubmitAssessRev.ok && staleSubmitAssessRev.error.code === 'revision_conflict',
      lane,
      'submit_stale_assessment_revision_conflict',
      'budds_submit_attempt with stale expectedAssessmentRevision must fail closed with revision_conflict',
    )
    laneSnapshot.staleSubmitAssessRevError = !staleSubmitAssessRev.ok ? staleSubmitAssessRev.error.code : 'unexpected_ok'

    const indepPayload = {
      idempotencyKey: 'idem_00002012',
      studySessionId: CONFORMANCE_FIXTURE_IDS.independentSessionId,
      expectedSessionRevision: 1,
      expectedAssessmentRevision: 1,
      response: 'Base case n <= 1 terminates the stack and returns 1.',
      confidence: 5,
      provenanceBasis: 'T0' as const,
    }
    const indepSubmit = await invokeAndValidateOutput('budds_submit_attempt', indepPayload, 'submit_t0_independent')
    if (indepSubmit) {
      recordCheck(
        indepSubmit.provenanceTier === 'T0' && indepSubmit.attemptMode === 'independent' && indepSubmit.awardsMastery === true,
        lane,
        'submit_t0_independent_mastery',
        'Unassisted T0 attempt must record independent mastery',
      )
      laneSnapshot.indepSubmit = normalizeForParityComparison(indepSubmit, lane)
    }
    const indepReplay = await invokeAndValidateOutput('budds_submit_attempt', indepPayload, 'submit_idempotent_replay')
    recordCheck(
      Boolean(indepReplay && indepReplay.idempotentReplay === true && indepReplay.sessionRevision === indepSubmit?.sessionRevision),
      lane,
      'submit_idempotent_replay',
      'Replaying budds_submit_attempt must return idempotentReplay=true with identical sessionRevision',
    )
    const indepConflict = await adapter.invoke(
      'budds_submit_attempt',
      { ...indepPayload, response: 'Different conflicting answer body' },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !indepConflict.ok && indepConflict.error.code === 'idempotency_key_conflict',
      lane,
      'submit_idempotency_conflict',
      'Conflicting budds_submit_attempt payload on reused idempotencyKey must return idempotency_key_conflict',
    )

    const rawFileLabRes = await adapter.invoke(
      'budds_submit_attempt',
      {
        idempotencyKey: 'idem_00002013',
        studySessionId: CONFORMANCE_FIXTURE_IDS.independentSessionId,
        expectedSessionRevision: indepSubmit?.sessionRevision ?? 2,
        expectedAssessmentRevision: 1,
        response: 'Lab pass with illegal raw file attachment.',
        confidence: 4,
        localLabSummary: {
          ...CONFORMANCE_VALID_LOCAL_LAB_SUMMARY,
          rawSourceFiles: [{ path: '/etc/passwd', content: 'secret' }],
        },
      },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !rawFileLabRes.ok && rawFileLabRes.error.code === 'invalid_input',
      lane,
      'local_lab_rejects_raw_files',
      'localLabSummary must reject raw file attachments via .strict()',
    )

    const signedLabRes = await adapter.invoke(
      'budds_submit_attempt',
      {
        idempotencyKey: 'idem_00002014',
        studySessionId: CONFORMANCE_FIXTURE_IDS.independentSessionId,
        expectedSessionRevision: indepSubmit?.sessionRevision ?? 2,
        expectedAssessmentRevision: 1,
        response: 'All 6 unit tests pass and base case terminates recursion.',
        confidence: 5,
        provenanceBasis: 'T0',
        localLabSummary: CONFORMANCE_VALID_LOCAL_LAB_SUMMARY,
      },
      { nowMs: baseNowMs },
    )
    if (lane === 'budds_bridge') {
      recordCheck(
        signedLabRes.ok,
        lane,
        'budds_bridge_accepts_signed_local_lab',
        `Lane budds_bridge must accept valid signed localLabSummary, got: ${!signedLabRes.ok ? signedLabRes.error.code : 'ok'}`,
      )
      if (signedLabRes.ok) {
        const checked = validateHarnessMcpToolOutput('budds_submit_attempt', signedLabRes.data, { canaries })
        recordCheck(checked.ok, lane, 'budds_bridge_lab_output_valid', checked.ok ? 'ok' : checked.error.message)
      }
    }
    else {
      recordCheck(
        !signedLabRes.ok && signedLabRes.error.code === 'local_lab_lane_unsupported',
        lane,
        'non_bridge_rejects_local_lab',
        `Non-bridge lane ${lane} must reject localLabSummary with local_lab_lane_unsupported`,
      )
    }

    // 8. Tool 5: budds_log_misconception
    const miscPayload = {
      idempotencyKey: 'idem_00002015',
      studySessionId: CONFORMANCE_FIXTURE_IDS.guidedSessionId,
      conceptId: CONFORMANCE_FIXTURE_IDS.conceptId,
      pattern: 'Confuses recursive step with loop counter',
      triggerContext: 'Attempted to mutate shared index during recursion.',
    }
    const loggedMisc = await invokeAndValidateOutput('budds_log_misconception', miscPayload, 'log_misconception')
    if (loggedMisc) {
      recordCheck(
        loggedMisc.layer === 'support_advisory'
        && loggedMisc.awardsMastery === false
        && loggedMisc.mutatesKnowledgeLayer === false,
        lane,
        'log_misconception_advisory_only',
        'budds_log_misconception must be advisory-only with awardsMastery=false and mutatesKnowledgeLayer=false',
      )
      laneSnapshot.loggedMisc = normalizeForParityComparison(loggedMisc, lane)
    }
    const miscReplay = await invokeAndValidateOutput('budds_log_misconception', miscPayload, 'log_misconception_replay')
    recordCheck(
      Boolean(miscReplay && miscReplay.idempotentReplay === true),
      lane,
      'log_misconception_idempotent_replay',
      'Replaying budds_log_misconception must return idempotentReplay=true',
    )
    const miscConflict = await adapter.invoke(
      'budds_log_misconception',
      { ...miscPayload, pattern: 'Conflicting misconception pattern' },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !miscConflict.ok && miscConflict.error.code === 'idempotency_key_conflict',
      lane,
      'log_misconception_idempotency_conflict',
      'Conflicting budds_log_misconception payload on reused idempotencyKey must return idempotency_key_conflict',
    )

    // 9. Tool 7: budds_manage_subject two-step confirmation-token fail-closed enforcement
    const confirmWithoutToken = await adapter.invoke(
      'budds_manage_subject',
      {
        idempotencyKey: 'idem_00002016',
        stage: 'confirm',
        action: 'pause',
        learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
      },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !confirmWithoutToken.ok && confirmWithoutToken.error.code === 'confirmation_token_required',
      lane,
      'manage_subject_confirm_requires_token',
      'budds_manage_subject stage="confirm" without confirmationToken must fail closed with confirmation_token_required',
    )

    const confirmEmptyToken = await adapter.invoke(
      'budds_manage_subject',
      {
        idempotencyKey: 'idem_00002017',
        stage: 'confirm',
        action: 'pause',
        learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
        confirmationToken: '',
      },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !confirmEmptyToken.ok && confirmEmptyToken.error.code === 'confirmation_token_required',
      lane,
      'manage_subject_confirm_rejects_empty_token',
      'budds_manage_subject stage="confirm" with empty confirmationToken must fail closed with confirmation_token_required',
    )

    const confirmForgedToken = await adapter.invoke(
      'budds_manage_subject',
      {
        idempotencyKey: 'idem_00002018',
        stage: 'confirm',
        action: 'pause',
        learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
        confirmationToken: 'cnf_0000000000000099',
      },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !confirmForgedToken.ok && confirmForgedToken.error.code === 'confirmation_token_invalid',
      lane,
      'manage_subject_confirm_rejects_forged_token',
      'budds_manage_subject stage="confirm" with unknown token must fail closed with confirmation_token_invalid',
    )

    const proposedPause = await invokeAndValidateOutput(
      'budds_manage_subject',
      {
        idempotencyKey: 'idem_00002019',
        stage: 'propose',
        action: 'pause',
        learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
      },
      'manage_subject_propose_pause',
    )
    if (proposedPause && proposedPause.stage === 'propose') {
      recordCheck(
        proposedPause.mutated === false && proposedPause.expiresAt > baseNowMs,
        lane,
        'manage_subject_propose_non_mutating',
        'budds_manage_subject stage="propose" must return mutated=false and future expiresAt',
      )
      laneSnapshot.proposedPause = normalizeForParityComparison(proposedPause, lane)

      const mismatchedAction = await adapter.invoke(
        'budds_manage_subject',
        {
          idempotencyKey: 'idem_00002020',
          stage: 'confirm',
          action: 'archive',
          learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
          confirmationToken: proposedPause.confirmationToken,
        },
        { nowMs: baseNowMs },
      )
      recordCheck(
        !mismatchedAction.ok && mismatchedAction.error.code === 'confirmation_token_invalid',
        lane,
        'manage_subject_rejects_mismatched_token',
        'budds_manage_subject stage="confirm" must reject a token minted for a different action',
      )

      const expiredConfirm = await adapter.invoke(
        'budds_manage_subject',
        {
          idempotencyKey: 'idem_00002021',
          stage: 'confirm',
          action: 'pause',
          learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
          confirmationToken: proposedPause.confirmationToken,
        },
        { nowMs: proposedPause.expiresAt + 1_000 },
      )
      recordCheck(
        !expiredConfirm.ok && expiredConfirm.error.code === 'confirmation_token_expired',
        lane,
        'manage_subject_rejects_expired_token',
        'budds_manage_subject stage="confirm" must fail closed with confirmation_token_expired after expiresAt',
      )

      const confirmPayload = {
        idempotencyKey: 'idem_00002022',
        stage: 'confirm' as const,
        action: 'pause' as const,
        learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
        confirmationToken: proposedPause.confirmationToken,
      }
      const confirmedPause = await invokeAndValidateOutput('budds_manage_subject', confirmPayload, 'manage_subject_confirm_pause')
      if (confirmedPause && confirmedPause.stage === 'confirm') {
        recordCheck(
          confirmedPause.mutated === true && confirmedPause.resultingLifecycle === 'paused',
          lane,
          'manage_subject_confirm_mutates',
          'Valid budds_manage_subject confirm must set mutated=true and resultingLifecycle=paused',
        )
        laneSnapshot.confirmedPause = normalizeForParityComparison(confirmedPause, lane)
      }
      const confirmReplay = await invokeAndValidateOutput('budds_manage_subject', confirmPayload, 'manage_subject_confirm_replay')
      recordCheck(
        Boolean(confirmReplay && confirmReplay.stage === 'confirm' && confirmReplay.idempotentReplay === true),
        lane,
        'manage_subject_idempotent_replay',
        'Replaying budds_manage_subject confirm must return idempotentReplay=true',
      )
      const confirmConflict = await adapter.invoke(
        'budds_manage_subject',
        { ...confirmPayload, action: 'resume' },
        { nowMs: baseNowMs },
      )
      recordCheck(
        !confirmConflict.ok && confirmConflict.error.code === 'idempotency_key_conflict',
        lane,
        'manage_subject_idempotency_conflict',
        'Conflicting budds_manage_subject payload on reused idempotencyKey must return idempotency_key_conflict',
      )

      const consumedTokenReplay = await adapter.invoke(
        'budds_manage_subject',
        {
          ...confirmPayload,
          idempotencyKey: 'idem_00002023',
        },
        { nowMs: baseNowMs },
      )
      recordCheck(
        !consumedTokenReplay.ok && consumedTokenReplay.error.code === 'confirmation_token_invalid',
        lane,
        'manage_subject_token_single_use',
        'Replaying a consumed confirmationToken with a fresh idempotencyKey must fail closed with confirmation_token_invalid',
      )
      laneSnapshot.consumedTokenError = !consumedTokenReplay.ok ? consumedTokenReplay.error.code : 'unexpected_ok'
    }

    // 10. Tool 8: budds_reflow_week preview/accept + revision & week pinning + idempotency
    const acceptWithoutPreview = await adapter.invoke(
      'budds_reflow_week',
      { mode: 'accept', idempotencyKey: 'idem_00002024' },
      { nowMs: baseNowMs },
    )
    recordCheck(
      !acceptWithoutPreview.ok && acceptWithoutPreview.error.code === 'invalid_input',
      lane,
      'reflow_accept_requires_preview_revision',
      'budds_reflow_week mode="accept" without previewRevision must fail closed with invalid_input',
    )

    const reflowPreview = await invokeAndValidateOutput(
      'budds_reflow_week',
      { mode: 'preview', weekStartLocalDate: CONFORMANCE_FIXTURE_IDS.weekStartLocalDate },
      'reflow_preview',
    )
    if (reflowPreview && reflowPreview.mode === 'preview') {
      recordCheck(
        reflowPreview.committed === false && reflowPreview.calendarProjectionUpdated === false,
        lane,
        'reflow_preview_non_mutating',
        'budds_reflow_week mode="preview" must return committed=false and calendarProjectionUpdated=false',
      )
      laneSnapshot.reflowPreview = normalizeForParityComparison(reflowPreview, lane)

      const staleAccept = await adapter.invoke(
        'budds_reflow_week',
        {
          mode: 'accept',
          idempotencyKey: 'idem_00002025',
          previewRevision: reflowPreview.previewRevision + 99,
          weekStartLocalDate: CONFORMANCE_FIXTURE_IDS.weekStartLocalDate,
        },
        { nowMs: baseNowMs },
      )
      recordCheck(
        !staleAccept.ok && staleAccept.error.code === 'preview_revision_mismatch',
        lane,
        'reflow_accept_rejects_stale_preview_revision',
        'budds_reflow_week mode="accept" with mismatched previewRevision must fail closed with preview_revision_mismatch',
      )

      const mismatchedWeekAccept = await adapter.invoke(
        'budds_reflow_week',
        {
          mode: 'accept',
          idempotencyKey: 'idem_00002026',
          previewRevision: reflowPreview.previewRevision,
          weekStartLocalDate: '2026-12-21',
        },
        { nowMs: baseNowMs },
      )
      recordCheck(
        !mismatchedWeekAccept.ok && mismatchedWeekAccept.error.code === 'preview_revision_mismatch',
        lane,
        'reflow_accept_rejects_mismatched_week',
        'budds_reflow_week mode="accept" with a different weekStartLocalDate than the stored preview must fail closed with preview_revision_mismatch',
      )
      laneSnapshot.reflowMismatchedWeekError = !mismatchedWeekAccept.ok ? mismatchedWeekAccept.error.code : 'unexpected_ok'

      const acceptPayload = {
        mode: 'accept' as const,
        idempotencyKey: 'idem_00002027',
        previewRevision: reflowPreview.previewRevision,
        weekStartLocalDate: CONFORMANCE_FIXTURE_IDS.weekStartLocalDate,
      }
      const reflowAccepted = await invokeAndValidateOutput('budds_reflow_week', acceptPayload, 'reflow_accept')
      if (reflowAccepted && reflowAccepted.mode === 'accept') {
        recordCheck(
          reflowAccepted.committed === true
          && reflowAccepted.acceptedPreviewRevision === reflowPreview.previewRevision
          && reflowAccepted.appliedChangeCount === reflowPreview.changes.length,
          lane,
          'reflow_accept_commits_preview',
          'budds_reflow_week mode="accept" must commit the exact previewRevision',
        )
        laneSnapshot.reflowAccepted = normalizeForParityComparison(reflowAccepted, lane)
      }
      const acceptReplay = await invokeAndValidateOutput('budds_reflow_week', acceptPayload, 'reflow_accept_replay')
      recordCheck(
        Boolean(acceptReplay && acceptReplay.mode === 'accept' && acceptReplay.idempotentReplay === true),
        lane,
        'reflow_accept_idempotent_replay',
        'Replaying budds_reflow_week accept must return idempotentReplay=true',
      )
      const acceptConflict = await adapter.invoke(
        'budds_reflow_week',
        { ...acceptPayload, reason: 'Conflicting reason payload' },
        { nowMs: baseNowMs },
      )
      recordCheck(
        !acceptConflict.ok && acceptConflict.error.code === 'idempotency_key_conflict',
        lane,
        'reflow_accept_idempotency_conflict',
        'Conflicting budds_reflow_week accept payload on reused idempotencyKey must return idempotency_key_conflict',
      )
    }

    normalizedLaneSnapshots.set(lane, laneSnapshot)
  }

  // 11. Exact 4-lane contract equivalence across web_open_weight, budds_bridge, remote_mcp, byok_openrouter
  const baselineSnapshot = normalizedLaneSnapshots.get('web_open_weight')
  if (baselineSnapshot) {
    const baselineSerialized = canonicalStableStringify(baselineSnapshot)
    for (const lane of BUDDS_HARNESS_LANES) {
      if (lane === 'web_open_weight') continue
      const candidateSnapshot = normalizedLaneSnapshots.get(lane)
      recordCheck(
        candidateSnapshot !== undefined && canonicalStableStringify(candidateSnapshot) === baselineSerialized,
        'cross_lane',
        `four_lane_equivalence_${lane}`,
        `Lane "${lane}" diverged from canonical web_open_weight contract snapshot`,
      )
    }
  }

  return {
    passed: failures.length === 0,
    contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
    checkedLanes: [...BUDDS_HARNESS_LANES],
    checkedTools: [...BUDDS_HARNESS_MCP_TOOLS],
    checksRun,
    failures,
  }
}

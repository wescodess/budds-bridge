import {
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_MCP_TOOL_MAP,
  assertNoSealedAssessmentLeak,
  type BuddsMcpToolName,
} from '../contracts/mcp-v1.js'

export interface BuddsMcpTransport {
  readonly mode: 'http' | 'mock'
  callTool(toolName: BuddsMcpToolName, args: Record<string, unknown>): Promise<unknown>
}

export interface HttpTransportOptions {
  endpointUrl: string
  accessToken: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

/**
 * Proxies authenticated `budds.harness-mcp.v1` tool calls over HTTPS to Budds Cloud.
 * Every response is validated against the public output schema and Learn Standard #20
 * before returning to the local agent.
 */
export class HttpBuddsMcpTransport implements BuddsMcpTransport {
  readonly mode = 'http' as const
  private readonly endpointUrl: string
  private readonly accessToken: string
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch

  constructor(options: HttpTransportOptions) {
    if (!options.endpointUrl.startsWith('https://') && !options.endpointUrl.startsWith('http://127.0.0.1') && !options.endpointUrl.startsWith('http://localhost')) {
      throw new Error('BUDDS_MCP_URL must use https:// (or localhost/127.0.0.1 for local development)')
    }
    if (!options.accessToken.trim()) {
      throw new Error('BUDDS_ACCESS_TOKEN is required for HTTP transport')
    }
    this.endpointUrl = options.endpointUrl.replace(/\/$/, '')
    this.accessToken = options.accessToken.trim()
    this.timeoutMs = options.timeoutMs ?? 30_000
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  async callTool(toolName: BuddsMcpToolName, args: Record<string, unknown>): Promise<unknown> {
    const def = BUDDS_MCP_TOOL_MAP.get(toolName)
    if (!def) throw new Error(`Unknown Budds MCP tool: ${toolName}`)

    const validatedArgs = def.inputSchema.parse(args)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)

    try {
      const response = await this.fetchImpl(`${this.endpointUrl}/tools/${encodeURIComponent(toolName)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
          'X-Budds-Contract': BUDDS_HARNESS_MCP_CONTRACT_VERSION,
        },
        body: JSON.stringify(validatedArgs),
        signal: controller.signal,
      })

      if (!response.ok) {
        throw new Error(`Budds Cloud MCP call "${toolName}" failed with HTTP ${response.status}`)
      }

      const payload = await response.json()
      assertNoSealedAssessmentLeak(payload)
      return def.outputSchema.parse(payload)
    } finally {
      clearTimeout(timer)
    }
  }
}

interface MockSessionState {
  sessionId: string
  subjectId: string
  subjectTitle: string
  objectiveId: string
  objectiveTitle: string
  capabilityStatement: string
  revision: number
  phase: 'retrieval' | 'objective' | 'cold_attempt' | 'explanation' | 'worked_example' | 'faded_example' | 'independent_application' | 'confidence_teach_back' | 'misconception_feedback' | 'next_review'
  hintsRecorded: number
  solutionRevealed: boolean
  draftText: string | null
  assessmentMode: 'standard_guided' | 'sealed_in_app_preferred'
}

/**
 * Deterministic in-memory mock transport for local development, CI, and
 * offline testing of MCP/ACP clients before connecting to Budds Cloud.
 */
export class MockBuddsMcpTransport implements BuddsMcpTransport {
  readonly mode = 'mock' as const
  private readonly idempotencyCache = new Map<string, unknown>()
  private readonly confirmationTokens = new Map<string, string>()
  private readonly sessions = new Map<string, MockSessionState>()
  private weeklyHours = 6

  constructor() {
    this.sessions.set('sess_async_js_01', {
      sessionId: 'sess_async_js_01',
      subjectId: 'subj_cs_foundations',
      subjectTitle: 'CS Foundations (Open Track)',
      objectiveId: 'obj_event_loop_microtasks',
      objectiveTitle: 'Trace JavaScript Microtask vs. Macrotask Execution Order',
      capabilityStatement: 'Predict execution order across call stack, Promise microtasks, and setTimeout macrotasks.',
      revision: 1,
      phase: 'cold_attempt',
      hintsRecorded: 0,
      solutionRevealed: false,
      draftText: null,
      assessmentMode: 'standard_guided',
    })

    this.sessions.set('sess_delayed_check_02', {
      sessionId: 'sess_delayed_check_02',
      subjectId: 'subj_stats_bayes',
      subjectTitle: 'Bayesian Reasoning & Statistics',
      objectiveId: 'obj_base_rate_neglect',
      objectiveTitle: 'Delayed Retention Proof: Base-Rate Updating',
      capabilityStatement: 'Compute posterior probabilities from prior base rates without base-rate neglect.',
      revision: 1,
      phase: 'independent_application',
      hintsRecorded: 0,
      solutionRevealed: false,
      draftText: null,
      assessmentMode: 'sealed_in_app_preferred',
    })
  }

  async callTool(toolName: BuddsMcpToolName, rawArgs: Record<string, unknown>): Promise<unknown> {
    const def = BUDDS_MCP_TOOL_MAP.get(toolName)
    if (!def) throw new Error(`Unknown Budds MCP tool: ${toolName}`)

    const args = def.inputSchema.parse(rawArgs) as Record<string, unknown>
    const idempotencyKey = typeof args.idempotencyKey === 'string' ? `${toolName}:${args.idempotencyKey}` : null
    if (idempotencyKey && this.idempotencyCache.has(idempotencyKey)) {
      return this.idempotencyCache.get(idempotencyKey)
    }

    const result = this.execute(toolName, args)
    assertNoSealedAssessmentLeak(result)
    const validated = def.outputSchema.parse(result)

    if (idempotencyKey) {
      this.idempotencyCache.set(idempotencyKey, validated)
    }
    return validated
  }

  private execute(toolName: BuddsMcpToolName, args: Record<string, unknown>): unknown {
    const nowIso = '2026-12-08T17:00:00.000Z'

    switch (toolName) {
      case 'budds_start_day': {
        const energy = (args.energy as 'low' | 'normal' | 'high') ?? 'normal'
        const sess = this.sessions.get('sess_async_js_01')!
        const delayed = this.sessions.get('sess_delayed_check_02')!
        return {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          dateIso: '2026-12-08',
          energy,
          minimumDayOption: {
            estimatedMinutes: 15,
            summary: 'Complete 1 overdue FSRS-7 retrieval check + 1 short microtask trace to keep momentum intact.',
          },
          overdueReviewCount: 2,
          activeSubjects: [
            {
              subjectId: sess.subjectId,
              title: sess.subjectTitle,
              status: 'active',
              priorityRank: 1,
              nextObjectiveId: sess.objectiveId,
              nextObjectiveTitle: sess.objectiveTitle,
              overdueReviews: 1,
              estimatedMinutes: energy === 'low' ? 15 : 25,
              assessmentMode: sess.assessmentMode,
            },
            {
              subjectId: delayed.subjectId,
              title: delayed.subjectTitle,
              status: 'active',
              priorityRank: 2,
              nextObjectiveId: delayed.objectiveId,
              nextObjectiveTitle: delayed.objectiveTitle,
              overdueReviews: 1,
              estimatedMinutes: 15,
              assessmentMode: delayed.assessmentMode,
              inAppDeepLink: 'https://budds.app/app/learn/today',
            },
          ],
          recommendedSession: {
            sessionId: sess.sessionId,
            subjectId: sess.subjectId,
            objectiveTitle: sess.objectiveTitle,
            estimatedMinutes: energy === 'low' ? 15 : 25,
            assessmentMode: sess.assessmentMode,
          },
        }
      }

      case 'budds_get_session_context': {
        const sessionId = String(args.sessionId)
        const sess = this.sessions.get(sessionId)
        if (!sess) throw new Error(`Session not found: ${sessionId}`)
        return {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          sessionId: sess.sessionId,
          sessionRevision: sess.revision,
          subjectTitle: sess.subjectTitle,
          objectiveId: sess.objectiveId,
          objectiveTitle: sess.objectiveTitle,
          capabilityStatement: sess.capabilityStatement,
          currentPhase: sess.phase,
          assessmentMode: sess.assessmentMode,
          ...(sess.assessmentMode === 'sealed_in_app_preferred'
            ? { inAppDeepLink: 'https://budds.app/app/learn/today' }
            : {}),
          priorLearnerDraft: sess.draftText,
          hintsRecordedCount: sess.hintsRecorded,
          permittedExcerpts: [
            {
              alias: 'source-001',
              provenanceTier: 'T1_verified_oer',
              title: 'MDN Event Loop & Microtasks',
              excerpt: 'Microtasks (such as Promise.then callbacks and queueMicrotask) drain completely after the current call stack clears and before the next macrotask (such as setTimeout) runs.',
            },
          ],
          learnerBrief: {
            knowledgeSummary: 'Solid on synchronous call stacks; occasionally reverses Promise.then and setTimeout(fn, 0) order.',
            supportPreferences: ['Concise concrete examples first', 'Prefer Socratic H1/H2 hints before worked solutions'],
            activeMisconceptions: ['Assuming setTimeout(fn, 0) runs ahead of resolved Promise callbacks'],
          },
        }
      }

      case 'budds_record_hint': {
        const sessionId = String(args.sessionId)
        const expectedRevision = Number(args.expectedSessionRevision)
        const tier = args.tier as 'H1_question' | 'H2_strategy' | 'H3_partial_example' | 'H4_worked_solution'
        const sess = this.sessions.get(sessionId)
        if (!sess) throw new Error(`Session not found: ${sessionId}`)
        if (sess.revision !== expectedRevision) {
          throw new Error(`Session revision conflict: expected ${expectedRevision}, current is ${sess.revision}`)
        }
        sess.revision += 1
        sess.hintsRecorded += 1
        if (tier === 'H4_worked_solution') sess.solutionRevealed = true
        return {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          sessionId: sess.sessionId,
          sessionRevision: sess.revision,
          tierRecorded: tier,
          assistanceAttribution: sess.solutionRevealed ? 'solution_revealed' : 'guided',
          totalHintsInSession: sess.hintsRecorded,
        }
      }

      case 'budds_submit_attempt': {
        const sessionId = String(args.sessionId)
        const expectedRevision = Number(args.expectedSessionRevision)
        const responseText = String(args.learnerResponse)
        const sess = this.sessions.get(sessionId)
        if (!sess) throw new Error(`Session not found: ${sessionId}`)
        if (sess.revision !== expectedRevision) {
          throw new Error(`Session revision conflict: expected ${expectedRevision}, current is ${sess.revision}`)
        }
        if (sess.assessmentMode === 'sealed_in_app_preferred') {
          return {
            contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
            sessionId: sess.sessionId,
            sessionRevision: sess.revision,
            attemptId: `att_sealed_${sess.revision}`,
            outcome: 'sealed_in_app_required',
            masteryRung: 'independent',
            disclosureFeedback: ['Delayed retention checks run inside Budds’ sealed Session Void for unassisted verification.'],
            misconceptionTags: [],
            nextReviewDateIso: null,
            inAppDeepLink: 'https://budds.app/app/learn/today',
          }
        }

        sess.revision += 1
        const mentionsMicrotaskBeforeMacrotask = /microtask|promise/i.test(responseText) && /before|first|drain/i.test(responseText)
        if (!mentionsMicrotaskBeforeMacrotask) {
          return {
            contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
            sessionId: sess.sessionId,
            sessionRevision: sess.revision,
            attemptId: `att_${sess.revision}`,
            outcome: 'needs_revision',
            masteryRung: 'guided',
            disclosureFeedback: ['Trace which queue drains immediately after the call stack empties before timers execute.'],
            misconceptionTags: ['incorrect_sequence'],
            nextReviewDateIso: '2026-12-09',
          }
        }

        const guided = sess.hintsRecorded > 0
        return {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          sessionId: sess.sessionId,
          sessionRevision: sess.revision,
          attemptId: `att_${sess.revision}`,
          outcome: guided ? 'passed_guided' : 'passed_independent',
          masteryRung: guided ? 'guided' : 'independent',
          disclosureFeedback: [
            guided
              ? 'Core execution order verified with recorded guidance. One unassisted check will unlock Independent mastery.'
              : 'Core execution order verified unassisted. Scheduled for delayed FSRS-7 retention check.',
          ],
          misconceptionTags: [],
          nextReviewDateIso: guided ? '2026-12-10' : '2026-12-12',
        }
      }

      case 'budds_log_misconception': {
        return {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          entryId: `misc_${Math.abs(hashString(String(args.pattern))).toString(36)}`,
          advisoryOnly: true,
          recordedAtIso: nowIso,
        }
      }

      case 'budds_save_session_draft': {
        const sessionId = String(args.sessionId)
        const expectedRevision = Number(args.expectedSessionRevision)
        const sess = this.sessions.get(sessionId)
        if (!sess) throw new Error(`Session not found: ${sessionId}`)
        if (sess.revision !== expectedRevision) {
          throw new Error(`Session revision conflict: expected ${expectedRevision}, current is ${sess.revision}`)
        }
        sess.revision += 1
        sess.phase = args.phase as MockSessionState['phase']
        sess.draftText = String(args.draftText)
        return {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          sessionId: sess.sessionId,
          sessionRevision: sess.revision,
          savedAtIso: nowIso,
          resumeUrl: `https://budds.app/app/learn/session/${encodeURIComponent(sess.sessionId)}`,
        }
      }

      case 'budds_manage_subject': {
        const action = args.action as 'enroll_proposal' | 'pause' | 'resume' | 'maintenance' | 'archive' | 'set_priority'
        const providedToken = typeof args.confirmationToken === 'string' ? args.confirmationToken : undefined
        const deltaHours = action === 'enroll_proposal' ? 2.5 : action === 'pause' || action === 'archive' ? -2 : 0
        const nextHours = Math.max(0, this.weeklyHours + deltaHours)

        if (!providedToken) {
          const token = `confirm_${action}_${Math.abs(hashString(JSON.stringify(args))).toString(36)}`
          this.confirmationTokens.set(token, action)
          return {
            contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
            status: 'preview_requires_confirmation',
            action,
            confirmationToken: token,
            feasibilityImpactSummary: `Preview: ${action} shifts weekly load from ${this.weeklyHours}h to ${nextHours}h. Confirm explicitly with confirmationToken to commit.`,
            weeklyHoursBefore: this.weeklyHours,
            weeklyHoursAfter: nextHours,
          }
        }

        if (this.confirmationTokens.get(providedToken) !== action) {
          throw new Error('Invalid or expired confirmationToken for budds_manage_subject')
        }
        const before = this.weeklyHours
        this.weeklyHours = nextHours
        this.confirmationTokens.delete(providedToken)
        return {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          status: 'applied',
          action,
          feasibilityImpactSummary: `Applied ${action}. Weekly study load updated from ${before}h to ${this.weeklyHours}h.`,
          weeklyHoursBefore: before,
          weeklyHoursAfter: this.weeklyHours,
        }
      }

      case 'budds_reflow_week': {
        const mode = args.mode as 'preview' | 'accept'
        const previewRevision = 'reflow_2026_w50_r1'
        if (mode === 'accept' && args.previewRevision !== previewRevision) {
          throw new Error('budds_reflow_week mode="accept" requires the matching previewRevision returned by mode="preview"')
        }
        return {
          contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
          mode,
          previewRevision,
          committed: mode === 'accept',
          changes: [
            {
              subjectId: 'subj_cs_foundations',
              sessionId: 'sess_async_js_01',
              previousSlotIso: '2026-12-08T18:00:00.000Z',
              proposedSlotIso: '2026-12-09T18:00:00.000Z',
              reason: 'Shifted cleanly after missed window without crowding overdue FSRS-7 retention check.',
            },
          ],
          feasibilityWarning: null,
        }
      }
    }
  }
}

function hashString(input: string): number {
  let hash = 0
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) - hash) + input.charCodeAt(i)
    hash |= 0
  }
  return hash
}

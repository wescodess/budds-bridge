import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_HARNESS_MCP_TOOLS,
  BUDDS_REMOTE_MCP_ENDPOINT_URL,
  BuddsHarnessContractError,
  SealedAssessmentLeakError,
} from '../src/contracts/mcp-v1.js'
import { BuddsMcpStdioServer } from '../src/mcp/stdio-server.js'
import {
  BuddsTransportError,
  HttpBuddsMcpTransport,
  MOCK_FIXTURE_IDS,
  MockBuddsMcpTransport,
  validateBuddsMcpEndpointUrl,
} from '../src/mcp/transport.js'
import { CONFORMANCE_VALID_LOCAL_LAB_SUMMARY } from './helpers/four-lane-conformance.js'

describe('BuddsMcpStdioServer & MockBuddsMcpTransport (frozen budds.harness-mcp.v1)', () => {
  it('runs a full Personal University daily loop across all 8 frozen tools over JSON-RPC 2.0', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport())

    const init = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    expect(init?.error).toBeUndefined()
    const serverInfo = (init?.result as { serverInfo: { contractVersion: string, lane: string, transportMode: string } }).serverInfo
    expect(serverInfo.contractVersion).toBe(BUDDS_HARNESS_MCP_CONTRACT_VERSION)
    expect(serverInfo.lane).toBe('budds_bridge')
    expect(serverInfo.transportMode).toBe('mock')

    // Notification returns null
    const notif = await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(notif).toBeNull()

    const list = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools
    expect(tools.map(t => t.name)).toEqual([...BUDDS_HARNESS_MCP_TOOLS])

    // 1. budds_start_day
    const startDay = await server.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'budds_start_day', arguments: { energyMode: 'standard_25', localDate: '2026-12-14' } },
    })
    const startData = (startDay?.result as { structuredContent: { hasHighStakesSealedCheck: boolean, sealedInAppPreferredSignal: { sealedDeepLinkUrl: string } } }).structuredContent
    expect(startData.hasHighStakesSealedCheck).toBe(true)
    expect(startData.sealedInAppPreferredSignal.sealedDeepLinkUrl).toContain('https://budds.app/app/learn/today')

    // 2. budds_get_session_context (guided)
    const ctxRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'budds_get_session_context',
        arguments: { studySessionId: MOCK_FIXTURE_IDS.guidedSessionId, idempotencyKey: 'idem_00000101' },
      },
    })
    const ctxData = (ctxRes?.result as { structuredContent: { sessionRevision: number, permittedExcerpts: unknown[], externalHintDeliveryAllowed: boolean } }).structuredContent
    expect(ctxData.sessionRevision).toBe(1)
    expect(ctxData.permittedExcerpts.length).toBeGreaterThan(0)
    expect(ctxData.externalHintDeliveryAllowed).toBe(true)

    // 3. budds_save_session_draft
    const draftRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'budds_save_session_draft',
        arguments: {
          idempotencyKey: 'idem_00000102',
          studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
          expectedSessionRevision: 1,
          phase: 'guided_practice',
          draftText: 'def fact(n): return 1 if n <= 1 else n * fact(n - 1)',
          activeStudySeconds: 180,
        },
      },
    })
    const draftData = (draftRes?.result as { structuredContent: { sessionRevision: number, handoffReady: boolean } }).structuredContent
    expect(draftData.sessionRevision).toBe(2)
    expect(draftData.handoffReady).toBe(true)

    // 4. budds_record_hint (honest assistance attribution)
    const hintRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'budds_record_hint',
        arguments: {
          idempotencyKey: 'idem_00000103',
          studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
          expectedSessionRevision: 2,
          hintTierCode: 'H1_question',
        },
      },
    })
    const hintData = (hintRes?.result as { structuredContent: { sessionRevision: number, attemptMode: string, awardsMastery: boolean } }).structuredContent
    expect(hintData.sessionRevision).toBe(3)
    expect(hintData.attemptMode).toBe('guided')
    expect(hintData.awardsMastery).toBe(false)

    // 5. budds_submit_attempt (guided cannot award mastery)
    const submitRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'budds_submit_attempt',
        arguments: {
          idempotencyKey: 'idem_00000104',
          studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
          expectedSessionRevision: 3,
          expectedAssessmentRevision: 1,
          response: 'When n <= 1 return 1; otherwise return n * fact(n - 1).',
          confidence: 4,
        },
      },
    })
    const submitData = (submitRes?.result as { structuredContent: { attemptMode: string, awardsMastery: boolean, satisfiesT0Mastery: boolean } }).structuredContent
    expect(submitData.attemptMode).toBe('guided')
    expect(submitData.awardsMastery).toBe(false)
    expect(submitData.satisfiesT0Mastery).toBe(false)

    // 6. budds_log_misconception (advisory Layer 2 only)
    const miscRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'budds_log_misconception',
        arguments: {
          idempotencyKey: 'idem_00000105',
          studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
          conceptId: MOCK_FIXTURE_IDS.conceptId,
          pattern: 'Missing base case boundary',
          triggerContext: 'Did not handle n == 0 before recursing.',
        },
      },
    })
    const miscData = (miscRes?.result as { structuredContent: { layer: string, awardsMastery: boolean, mutatesKnowledgeLayer: boolean } }).structuredContent
    expect(miscData.layer).toBe('support_advisory')
    expect(miscData.awardsMastery).toBe(false)
    expect(miscData.mutatesKnowledgeLayer).toBe(false)

    // 7. budds_manage_subject (propose -> confirm)
    const proposeRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'budds_manage_subject',
        arguments: {
          idempotencyKey: 'idem_00000106',
          stage: 'propose',
          action: 'enroll_proposal',
          subjectTitle: 'Linear Algebra',
          priority: 'high',
          targetWeeklyMinutes: 90,
        },
      },
    })
    const proposeData = (proposeRes?.result as { structuredContent: { stage: string, mutated: boolean, confirmationToken: string } }).structuredContent
    expect(proposeData.stage).toBe('propose')
    expect(proposeData.mutated).toBe(false)
    expect(proposeData.confirmationToken).toMatch(/^cnf_/)

    const confirmRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'budds_manage_subject',
        arguments: {
          idempotencyKey: 'idem_00000107',
          stage: 'confirm',
          action: 'enroll_proposal',
          subjectTitle: 'Linear Algebra',
          priority: 'high',
          targetWeeklyMinutes: 90,
          confirmationToken: proposeData.confirmationToken,
        },
      },
    })
    const confirmData = (confirmRes?.result as { structuredContent: { stage: string, mutated: boolean, resultingPriority: string } }).structuredContent
    expect(confirmData.stage).toBe('confirm')
    expect(confirmData.mutated).toBe(true)
    expect(confirmData.resultingPriority).toBe('high')

    // 8. budds_reflow_week (preview -> accept with pinned previewRevision & week)
    const previewRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'budds_reflow_week',
        arguments: { mode: 'preview', weekStartLocalDate: '2026-12-14' },
      },
    })
    const previewData = (previewRes?.result as { structuredContent: { previewRevision: number, committed: boolean, changes: unknown[] } }).structuredContent
    expect(previewData.committed).toBe(false)
    expect(previewData.previewRevision).toBe(1)

    const acceptRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'budds_reflow_week',
        arguments: {
          mode: 'accept',
          idempotencyKey: 'idem_00000108',
          previewRevision: previewData.previewRevision,
          weekStartLocalDate: '2026-12-14',
        },
      },
    })
    const acceptData = (acceptRes?.result as { structuredContent: { committed: boolean, appliedChangeCount: number } }).structuredContent
    expect(acceptData.committed).toBe(true)
    expect(acceptData.appliedChangeCount).toBe(previewData.changes.length)
  })

  it('frames newline-delimited JSON-RPC 2.0 messages cleanly over stdio streams', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const lines: string[] = []
    let buffer = ''
    stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      const parts = buffer.split('\n')
      buffer = parts.pop() ?? ''
      for (const line of parts) {
        if (line.trim()) lines.push(line)
      }
    })

    const rl = server.startStdio(stdin, stdout)
    stdin.write('not-valid-json\n')
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`)
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`)
    stdin.end()

    await new Promise<void>(resolve => setTimeout(resolve, 40))
    rl.close()

    expect(lines).toHaveLength(3)
    const parsed0 = JSON.parse(lines[0]!) as { error?: { code: number } }
    const parsed1 = JSON.parse(lines[1]!) as { id: number, result?: Record<string, unknown> }
    const parsed2 = JSON.parse(lines[2]!) as { id: number, result?: { tools: Array<{ name: string }> } }
    expect(parsed0.error?.code).toBe(-32700)
    expect(parsed1.id).toBe(1)
    expect(parsed1.result).toEqual({})
    expect(parsed2.result?.tools.map(t => t.name)).toEqual([...BUDDS_HARNESS_MCP_TOOLS])
  })
})

describe('HttpBuddsMcpTransport security hygiene, error mapping & fail-closed guards', () => {
  it('validates endpoint URLs strictly (HTTPS or loopback 127.0.0.1/localhost only)', () => {
    expect(validateBuddsMcpEndpointUrl(BUDDS_REMOTE_MCP_ENDPOINT_URL)).toBe('https://mcp.budds.app/v1')
    expect(validateBuddsMcpEndpointUrl('https://mcp.budds.app/mcp/')).toBe('https://mcp.budds.app/mcp')
    expect(validateBuddsMcpEndpointUrl('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787')
    expect(validateBuddsMcpEndpointUrl('http://localhost:8787/')).toBe('http://localhost:8787')

    const unsafeUrls = [
      'http://mcp.budds.app/v1',
      'http://localhost.evil.example/v1',
      'http://127.0.0.1.evil.example/v1',
      'http://0.0.0.0:8787',
      'https://user:pass@mcp.budds.app/v1',
      'https://mcp.budds.app/v1?token=leak',
      'https://mcp.budds.app/v1#frag',
      'ftp://mcp.budds.app/v1',
      'not-a-url',
    ]
    for (const url of unsafeUrls) {
      expect(() => validateBuddsMcpEndpointUrl(url), `expected rejected: ${url}`).toThrow()
    }
  })

  it('short-circuits Learn Standard #12 caller identity injection BEFORE making any HTTP call', async () => {
    let fetchCalls = 0
    const fakeFetch: typeof fetch = async () => {
      fetchCalls += 1
      return new Response('{}', { status: 200 })
    }
    const transport = new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      getAccessToken: () => 'test-token',
      fetchImpl: fakeFetch,
    })
    const server = new BuddsMcpStdioServer(transport)

    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'budds_start_day',
        arguments: { energyMode: 'standard_25', tenantId: 'tenant_attacker_1' },
      },
    })
    expect(fetchCalls).toBe(0)
    expect(res?.error?.code).toBe(-32002)
    expect(res?.error?.message).toContain('Learn Standard #12')

    // Also direct transport call rejects userId pre-dispatch
    await expect(
      transport.callTool('budds_start_day', { energyMode: 'standard_25', userId: 'usr_attacker_1' }),
    ).rejects.toMatchObject({ code: 'forbidden_identity_field' })
    expect(fetchCalls).toBe(0)
  })

  it('blocks upstream Learn Standard #20 leaks, T2 mastery forgery, and unsafe sealed deep links', async () => {
    // 1. Learn Standard #20 leak (escaped JSON inside feedback string)
    const leakyFetch: typeof fetch = async () => new Response(JSON.stringify({
      contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
      lane: 'budds_bridge',
      studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
      learningVoidId: MOCK_FIXTURE_IDS.learningVoidId,
      sessionRevision: 1,
      assessmentRevision: 1,
      objectiveId: MOCK_FIXTURE_IDS.objectiveId,
      objectiveCapability: 'Trace recursive call stacks.',
      currentPhase: 'guided_practice',
      assessmentMode: 'guided_or_practice',
      sealedDeepLinkUrl: null,
      externalHintDeliveryAllowed: true,
      permittedExcerpts: [],
      priorDraft: null,
      learnerBrief: {
        knowledgeSummary: 'Summary with {\\"answerKey\\":\\"42\\"}',
        supportSummary: 'Support.',
        explicitPreferences: [],
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })

    const leakyServer = new BuddsMcpStdioServer(new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      accessToken: 'test-token',
      fetchImpl: leakyFetch,
    }))

    const leakResp = await leakyServer.handleMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'budds_get_session_context',
        arguments: { studySessionId: MOCK_FIXTURE_IDS.guidedSessionId },
      },
    })
    expect(leakResp?.error?.code).toBe(-32001)
    expect(leakResp?.error?.message).toContain('Learn Standard #20')

    // Direct transport throws SealedAssessmentLeakError
    const leakyTransport = new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      accessToken: 'test-token',
      fetchImpl: leakyFetch,
    })
    await expect(
      leakyTransport.callTool('budds_get_session_context', { studySessionId: MOCK_FIXTURE_IDS.guidedSessionId }),
    ).rejects.toBeInstanceOf(SealedAssessmentLeakError)

    // 2. T2 mastery forgery from upstream rejected fail-closed
    const forgedT2Fetch: typeof fetch = async () => new Response(JSON.stringify({
      contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
      lane: 'budds_bridge',
      studySessionId: MOCK_FIXTURE_IDS.t2PracticeSessionId,
      submissionId: 'subm_forged_0001',
      sessionRevision: 2,
      attemptMode: 'independent',
      provenanceTier: 'T2',
      awardsMastery: true,
      satisfiesT0Mastery: true,
      disclosurePermittedFeedback: 'Forged mastery.',
      updatedMasteryRung: 'independent',
      misconceptionTags: [],
      nextFsrs7ReviewDate: '2026-12-17',
      idempotentReplay: false,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })

    const forgedT2Transport = new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      accessToken: 'test-token',
      fetchImpl: forgedT2Fetch,
    })
    await expect(
      forgedT2Transport.callTool('budds_submit_attempt', {
        idempotencyKey: 'idem_00000201',
        studySessionId: MOCK_FIXTURE_IDS.t2PracticeSessionId,
        expectedSessionRevision: 1,
        expectedAssessmentRevision: 1,
        response: 'Test answer.',
        confidence: 5,
      }),
    ).rejects.toMatchObject({ code: 't2_mastery_forbidden' })
  })

  it('forwards idempotencyKey, confirmationToken, previewRevision, and localLabSummary faithfully with bearer auth', async () => {
    const captured: Array<{ url: string, headers: Headers, body: Record<string, unknown> }> = []
    const mockBackend = new MockBuddsMcpTransport({ lane: 'budds_bridge' })

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      const toolName = decodeURIComponent(url.split('/tools/')[1] ?? '') as keyof typeof MOCK_FIXTURE_IDS
      const headers = new Headers(init?.headers)
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      captured.push({ url, headers, body })

      try {
        const result = await mockBackend.callTool(toolName as never, body)
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      catch (err) {
        if (err instanceof BuddsHarnessContractError) {
          return new Response(JSON.stringify({ error: err.contractError }), {
            status: 409,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        throw err
      }
    }

    const transport = new HttpBuddsMcpTransport({
      endpointUrl: 'https://mcp.budds.app/mcp',
      getAccessToken: async () => 'test-token',
      fetchImpl: fakeFetch,
    })

    const submitOut = await transport.callTool('budds_submit_attempt', {
      idempotencyKey: 'idem_00000301',
      studySessionId: MOCK_FIXTURE_IDS.independentSessionId,
      expectedSessionRevision: 1,
      expectedAssessmentRevision: 1,
      response: 'Base case n <= 1 terminates recursion.',
      confidence: 5,
      provenanceBasis: 'T0',
      localLabSummary: CONFORMANCE_VALID_LOCAL_LAB_SUMMARY,
    })
    expect((submitOut as { awardsMastery: boolean }).awardsMastery).toBe(true)
    expect(captured[0]!.url).toBe('https://mcp.budds.app/mcp/tools/budds_submit_attempt')
    expect(captured[0]!.headers.get('authorization')).toBe('Bearer test-token')
    expect(captured[0]!.headers.get('x-budds-contract')).toBe(BUDDS_HARNESS_MCP_CONTRACT_VERSION)
    expect(captured[0]!.headers.get('x-budds-lane')).toBe('budds_bridge')
    expect(captured[0]!.body.idempotencyKey).toBe('idem_00000301')
    expect(captured[0]!.body.localLabSummary).toEqual(CONFORMANCE_VALID_LOCAL_LAB_SUMMARY)
  })

  it('maps 401, 403 revoked, 410/451 withdrawn, 429 rate-limited, 503 disabled, structured errors, and timeouts cleanly without leaking tokens', async () => {
    const tokenValue = 'test-token-never-echo'
    const cases: Array<{
      name: string
      fetchImpl: typeof fetch
      expectedCode: string
      expectedRetryable: boolean
      expectedRetryAfter?: number
    }> = [
      {
        name: '401 unauthorized',
        fetchImpl: async () => new Response(JSON.stringify({ error: 'invalid_token' }), { status: 401 }),
        expectedCode: 'unauthorized',
        expectedRetryable: false,
      },
      {
        name: '403 revoked token',
        fetchImpl: async () => new Response(JSON.stringify({ reason: 'token_revoked' }), { status: 403 }),
        expectedCode: 'token_revoked',
        expectedRetryable: false,
      },
      {
        name: '403 withdrawn source',
        fetchImpl: async () => new Response(JSON.stringify({ reason: 'rights_withdrawn' }), { status: 403 }),
        expectedCode: 'source_withdrawn',
        expectedRetryable: false,
      },
      {
        name: '451 unavailable for legal reasons (withdrawn)',
        fetchImpl: async () => new Response('', { status: 451 }),
        expectedCode: 'source_withdrawn',
        expectedRetryable: false,
      },
      {
        name: '429 rate limited',
        fetchImpl: async () => new Response('', { status: 429, headers: { 'Retry-After': '15' } }),
        expectedCode: 'rate_limited',
        expectedRetryable: true,
        expectedRetryAfter: 15,
      },
      {
        name: '503 capability disabled',
        fetchImpl: async () => new Response(JSON.stringify({ message: 'capability disabled' }), { status: 503 }),
        expectedCode: 'capability_disabled',
        expectedRetryable: false,
      },
      {
        name: '409 structured contract error (revision_conflict)',
        fetchImpl: async () => new Response(JSON.stringify({
          error: { code: 'revision_conflict', message: 'Stale revision', retryable: true },
        }), { status: 409 }),
        expectedCode: 'revision_conflict',
        expectedRetryable: true,
      },
      {
        name: 'timeout abort',
        fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
          })
        }),
        expectedCode: 'timeout',
        expectedRetryable: true,
      },
    ]

    for (const tc of cases) {
      const transport = new HttpBuddsMcpTransport({
        endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
        accessToken: tokenValue,
        timeoutMs: 20,
        fetchImpl: tc.fetchImpl,
      })

      let caught: unknown
      try {
        await transport.callTool('budds_start_day', { energyMode: 'standard_25' })
      }
      catch (err) {
        caught = err
      }
      expect(caught, tc.name).toBeInstanceOf(Error)
      const errObj = caught as BuddsTransportError | BuddsHarnessContractError
      expect(errObj.code, tc.name).toBe(tc.expectedCode)
      expect(errObj.retryable, tc.name).toBe(tc.expectedRetryable)
      expect(errObj.message, `${tc.name} must never echo token`).not.toContain(tokenValue)
      if (tc.expectedRetryAfter !== undefined) {
        expect((errObj as BuddsTransportError).retryAfterSeconds).toBe(tc.expectedRetryAfter)
      }
    }
  })
})

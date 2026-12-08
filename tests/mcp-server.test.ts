import { describe, expect, it } from 'vitest'
import { BuddsMcpStdioServer } from '../src/mcp/stdio-server.js'
import { HttpBuddsMcpTransport, MockBuddsMcpTransport } from '../src/mcp/transport.js'

describe('BuddsMcpStdioServer & transports', () => {
  it('runs a full Personal University daily loop over JSON-RPC 2.0 in mock mode', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport())

    const init = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    expect(init?.error).toBeUndefined()
    expect((init?.result as { serverInfo: { contractVersion: string } }).serverInfo.contractVersion).toBe('budds.harness-mcp.v1')

    const list = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools
    expect(tools).toHaveLength(8)

    // 1. Start day
    const startDay = await server.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'budds_start_day', arguments: { energy: 'normal' } },
    })
    const startData = (startDay?.result as { structuredContent: { recommendedSession: { sessionId: string } } }).structuredContent
    expect(startData.recommendedSession.sessionId).toBe('sess_async_js_01')

    // 2. Admit session context
    const ctxRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'budds_get_session_context',
        arguments: { sessionId: 'sess_async_js_01', idempotencyKey: 'idem_ctx_0001' },
      },
    })
    const ctxData = (ctxRes?.result as { structuredContent: { sessionRevision: number; permittedExcerpts: unknown[] } }).structuredContent
    expect(ctxData.sessionRevision).toBe(1)
    expect(ctxData.permittedExcerpts.length).toBeGreaterThan(0)

    // 3. Record H2 hint (honest assistance attribution)
    const hintRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'budds_record_hint',
        arguments: {
          sessionId: 'sess_async_js_01',
          expectedSessionRevision: 1,
          tier: 'H2_strategy',
          idempotencyKey: 'idem_hint_0001',
        },
      },
    })
    const hintData = (hintRes?.result as { structuredContent: { sessionRevision: number; assistanceAttribution: string } }).structuredContent
    expect(hintData.sessionRevision).toBe(2)
    expect(hintData.assistanceAttribution).toBe('guided')

    // 4. Submit attempt -> passes as guided (cannot bypass recorded hint!)
    const submitRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'budds_submit_attempt',
        arguments: {
          sessionId: 'sess_async_js_01',
          expectedSessionRevision: 2,
          learnerResponse: 'Promise microtasks drain completely right after the call stack clears and before the next setTimeout macrotask runs.',
          confidenceRating: 4,
          idempotencyKey: 'idem_attempt_0001',
        },
      },
    })
    const submitData = (submitRes?.result as { structuredContent: { outcome: string; masteryRung: string; sessionRevision: number } }).structuredContent
    expect(submitData.outcome).toBe('passed_guided')
    expect(submitData.masteryRung).toBe('guided')

    // 5. Delayed retention check stays sealed in-app
    const sealedRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'budds_submit_attempt',
        arguments: {
          sessionId: 'sess_delayed_check_02',
          expectedSessionRevision: 1,
          learnerResponse: 'Posterior is 0.16.',
          confidenceRating: 5,
          idempotencyKey: 'idem_sealed_0001',
        },
      },
    })
    const sealedData = (sealedRes?.result as { structuredContent: { outcome: string; inAppDeepLink: string } }).structuredContent
    expect(sealedData.outcome).toBe('sealed_in_app_required')
    expect(sealedData.inAppDeepLink).toContain('budds.app')

    // 6. Subject change requires explicit two-step confirmation
    const previewSubj = await server.handleMessage({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'budds_manage_subject',
        arguments: { action: 'enroll_proposal', proposedTitle: 'Linear Algebra', idempotencyKey: 'idem_subj_prev_01' },
      },
    })
    const previewData = (previewSubj?.result as { structuredContent: { status: string; confirmationToken: string } }).structuredContent
    expect(previewData.status).toBe('preview_requires_confirmation')
    expect(previewData.confirmationToken).toBeTruthy()

    const applySubj = await server.handleMessage({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'budds_manage_subject',
        arguments: {
          action: 'enroll_proposal',
          proposedTitle: 'Linear Algebra',
          confirmationToken: previewData.confirmationToken,
          idempotencyKey: 'idem_subj_apply_01',
        },
      },
    })
    const applyData = (applySubj?.result as { structuredContent: { status: string; weeklyHoursAfter: number } }).structuredContent
    expect(applyData.status).toBe('applied')
    expect(applyData.weeklyHoursAfter).toBe(8.5)
  })

  it('blocks upstream HTTP responses that leak sealed assessment internals (Learn Standard #20)', async () => {
    const fakeFetch: typeof fetch = async () => new Response(JSON.stringify({
      contractVersion: 'budds.harness-mcp.v1',
      sessionId: 'sess_1',
      answerKey: 'SECRET_ANSWER_SHOULD_NEVER_LEAK',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })

    const transport = new HttpBuddsMcpTransport({
      endpointUrl: 'https://mcp.budds.app/v1',
      accessToken: 'test-token',
      fetchImpl: fakeFetch,
    })
    const server = new BuddsMcpStdioServer(transport)

    const response = await server.handleMessage({
      jsonrpc: '2.0',
      id: 99,
      method: 'tools/call',
      params: {
        name: 'budds_get_session_context',
        arguments: { sessionId: 'sess_1', idempotencyKey: 'idem_leak_test_01' },
      },
    })

    expect(response?.error?.code).toBe(-32001)
    expect(response?.error?.message).toContain('Learn Standard #20')
  })
})

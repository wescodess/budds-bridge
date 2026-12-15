import { PassThrough, Writable } from 'node:stream'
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
  sanitizeBuddsMcpEndpointForDisplay,
  validateBuddsMcpEndpointUrl,
  type BuddsMcpTransport,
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
  it('rejects explicit arguments: null on tools/call instead of coercing to {}', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: 99,
      method: 'tools/call',
      params: { name: 'budds_start_day', arguments: null },
    })
    expect(res?.error).toBeUndefined()
    const result = res?.result as { isError: boolean, structuredContent: { error: { code: string, message: string } } }
    expect(result.isError).toBe(true)
    expect(result.structuredContent.error.code).toBe('invalid_input')
    expect(result.structuredContent.error.message).toContain('arguments must be a JSON object')
  })

  it('returns sanitized JSON-RPC -32603 error on unexpected transport faults without reflecting raw error.message', async () => {
    const secretDetail = 'secret-db-conn-string-do-not-reflect'
    const faultyTransport: BuddsMcpTransport = {
      mode: 'http',
      lane: 'budds_bridge',
      async callTool() {
        throw new Error(`Unexpected crash: ${secretDetail}`)
      },
    }
    const server = new BuddsMcpStdioServer(faultyTransport)
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: 100,
      method: 'tools/call',
      params: { name: 'budds_start_day', arguments: {} },
    })
    expect(res?.result).toBeUndefined()
    expect(res?.error?.code).toBe(-32603)
    expect(res?.error?.message).toBe('Internal server error')
    expect(JSON.stringify(res)).not.toContain(secretDetail)
  })

  it('blocks Learn Standard #20 leaks inside BuddsHarnessContractError at the stdio boundary', async () => {
    const canary = 'CANARY_STDIO_ERR_98765'
    const leakyErrorTransport: BuddsMcpTransport = {
      mode: 'http',
      lane: 'budds_bridge',
      async callTool() {
        throw new BuddsHarnessContractError({
          code: 'invalid_input',
          message: `Failed because answerKey: "secret-answer-42" and ${canary}`,
          retryable: false,
        })
      },
    }
    const server = new BuddsMcpStdioServer(leakyErrorTransport, { canaries: [canary] })
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: 101,
      method: 'tools/call',
      params: { name: 'budds_start_day', arguments: {} },
    })
    expect(res?.result).toBeUndefined()
    expect(res?.error?.code).toBe(-32001)
    expect(res?.error?.message).toContain('Learn Standard #20')
    expect(JSON.stringify(res)).not.toContain(canary)
    expect(JSON.stringify(res)).not.toContain('secret-answer-42')
  })

  it('enforces bounded stdin line buffering (maxMessageBytes) and recovers cleanly for subsequent valid frames', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport(), { maxMessageBytes: 128 })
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

    const handle = server.startStdio(stdin, stdout)
    // 1. Multi-chunk oversized frame without newline until the end
    stdin.write('{"jsonrpc":"2.0","id":1,"method":"ping","pad":"')
    stdin.write('x'.repeat(200))
    stdin.write('y'.repeat(200))
    stdin.write('"}\n')
    // 2. Single-chunk oversized frame followed immediately by a valid frame
    stdin.write(`${'z'.repeat(256)}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`)
    stdin.end()

    await handle.closed
    handle.close()

    expect(lines).toHaveLength(3)
    const err0 = JSON.parse(lines[0]!) as { id: null, error?: { code: number, message: string } }
    const err1 = JSON.parse(lines[1]!) as { id: null, error?: { code: number, message: string } }
    const ok2 = JSON.parse(lines[2]!) as { id: number, result?: Record<string, unknown> }
    expect(err0.error?.code).toBe(-32600)
    expect(err0.error?.message).toContain('128 bytes')
    expect(err1.error?.code).toBe(-32600)
    expect(ok2.id).toBe(2)
    expect(ok2.result).toEqual({})
  })

  it('keeps stdio queue healthy across transient write/handler faults and applies backpressure', async () => {
    let pauseCalls = 0
    let resumeCalls = 0
    let callCount = 0
    const slowTransport: BuddsMcpTransport = {
      mode: 'mock',
      lane: 'budds_bridge',
      async callTool(toolName, args) {
        callCount += 1
        await new Promise(resolve => setTimeout(resolve, 10))
        return new MockBuddsMcpTransport().callTool(toolName, args)
      },
    }
    const server = new BuddsMcpStdioServer(slowTransport)
    const originalHandle = server.handleMessage.bind(server)
    let failHandleOnce = true
    server.handleMessage = async (msg, ctx) => {
      const req = msg as { id?: number }
      if (req.id === 2 && failHandleOnce) {
        failHandleOnce = false
        throw new Error('simulated unexpected handler rejection')
      }
      return originalHandle(msg, ctx)
    }

    const stdin = new PassThrough()
    const origPause = stdin.pause.bind(stdin)
    const origResume = stdin.resume.bind(stdin)
    stdin.pause = () => {
      pauseCalls += 1
      return origPause()
    }
    stdin.resume = () => {
      resumeCalls += 1
      return origResume()
    }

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

    const origWrite = stdout.write.bind(stdout)
    let failWriteOnce = true
    stdout.write = ((chunk: unknown, ...rest: unknown[]) => {
      if (failWriteOnce) {
        failWriteOnce = false
        throw new Error('transient EPIPE write fault')
      }
      return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest)
    }) as typeof stdout.write

    let unhandled: unknown = null
    const onUnhandled = (reason: unknown) => {
      unhandled = reason
    }
    process.on('unhandledRejection', onUnhandled)

    try {
      const handle = server.startStdio(stdin, stdout)
      // Frame 1 triggers transient output.write throw
      stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`)
      // Frame 2 triggers unexpected handleMessage throw -> recovered as -32603
      stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`)
      // Frame 3 exercises async tool call + succeeds after both prior faults
      stdin.write(`${JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'budds_start_day', arguments: {} },
      })}\n`)
      stdin.end()

      await handle.closed
      handle.close()
    }
    finally {
      process.off('unhandledRejection', onUnhandled)
    }

    expect(unhandled).toBeNull()
    expect(callCount).toBe(1)
    expect(pauseCalls).toBeGreaterThan(0)
    expect(resumeCalls).toBeGreaterThan(0)
    expect(lines).toHaveLength(2)
    const parsed2 = JSON.parse(lines[0]!) as { id: number, error?: { code: number, message: string } }
    const parsed3 = JSON.parse(lines[1]!) as { id: number, result?: { isError: boolean } }
    expect(parsed2.id).toBe(2)
    expect(parsed2.error?.code).toBe(-32603)
    expect(parsed2.error?.message).toBe('Internal server error')
    expect(parsed3.id).toBe(3)
    expect(parsed3.result?.isError).toBe(false)
  })

  it('honors writable backpressure on stalled output streams, pauses input, and flushes all 100+ frames before closed resolves', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
    const stdin = new PassThrough()
    const receivedChunks: string[] = []
    const heldCallbacks: Array<() => void> = []
    let releaseMode = false

    const slowStdout = new Writable({
      highWaterMark: 16,
      write(chunk, _encoding, callback) {
        receivedChunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
        if (releaseMode) {
          setImmediate(callback)
        }
        else {
          heldCallbacks.push(() => callback())
        }
      },
    })

    const handle = server.startStdio(stdin, slowStdout)
    expect(slowStdout.listenerCount('error')).toBeGreaterThan(0)
    expect(slowStdout.listenerCount('close')).toBeGreaterThan(0)

    let closedSettled = false
    void handle.closed.then(() => {
      closedSettled = true
    })

    const totalFrames = 105
    // Write first frame to engage backpressure before ending stdin
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`)
    await new Promise<void>(resolve => setTimeout(resolve, 20))

    expect(heldCallbacks.length).toBe(1)
    expect(slowStdout.writableNeedDrain).toBe(true)
    expect(stdin.isPaused()).toBe(true)
    expect(closedSettled).toBe(false)

    // Queue remaining 104 frames and end stdin while output is still stalled
    let bulkPayload = ''
    for (let id = 2; id <= totalFrames; id++) {
      bulkPayload += `${JSON.stringify({ jsonrpc: '2.0', id, method: 'ping' })}\n`
    }
    stdin.write(bulkPayload)
    stdin.end()

    await new Promise<void>(resolve => setTimeout(resolve, 30))
    // `closed` MUST NOT resolve while bytes remain unflushed and writableNeedDrain is true
    expect(closedSettled).toBe(false)
    expect(slowStdout.writableNeedDrain).toBe(true)

    // Release backpressure and let all 105 frames drain
    releaseMode = true
    while (heldCallbacks.length > 0) {
      const cb = heldCallbacks.shift()!
      cb()
    }

    await handle.closed
    expect(closedSettled).toBe(true)
    expect(slowStdout.writableNeedDrain).toBe(false)
    expect(slowStdout.writableLength).toBe(0)
    expect(slowStdout.listenerCount('error')).toBe(0)
    expect(slowStdout.listenerCount('close')).toBe(0)

    const lines = receivedChunks.join('').trim().split('\n')
    expect(lines).toHaveLength(totalFrames)
    for (let i = 0; i < totalFrames; i++) {
      const parsed = JSON.parse(lines[i]!) as { id: number, result?: Record<string, unknown> }
      expect(parsed.id).toBe(i + 1)
      expect(parsed.result).toEqual({})
    }
    handle.close()
  })

  it('handles asynchronous output error events (EPIPE) cleanly without crashing or leaking listeners', async () => {
    let unhandled: unknown = null
    const onUnhandled = (reason: unknown) => {
      unhandled = reason
    }
    process.on('unhandledRejection', onUnhandled)

    try {
      // Case 1: Asynchronous output.emit('error', EPIPE) while backpressured
      const server1 = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
      const stdin1 = new PassThrough()
      let writes1 = 0
      const stalledStdout = new Writable({
        highWaterMark: 16,
        write(_chunk, _enc, _cb) {
          writes1 += 1
          // Intentionally stall without calling cb
        },
      })
      const handle1 = server1.startStdio(stdin1, stalledStdout)
      stdin1.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`)
      stdin1.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`)
      await new Promise<void>(resolve => setTimeout(resolve, 20))
      expect(writes1).toBe(1)

      const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })
      expect(() => stalledStdout.emit('error', epipe)).not.toThrow()
      await handle1.closed
      // No further writes after output error and all output listeners detached
      expect(writes1).toBe(1)
      expect(stalledStdout.listenerCount('error')).toBe(0)
      expect(stalledStdout.listenerCount('close')).toBe(0)

      // Case 2: Asynchronous _write callback failing with EPIPE
      const server2 = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
      const stdin2 = new PassThrough()
      let writes2 = 0
      const failingStdout = new Writable({
        highWaterMark: 16,
        write(_chunk, _enc, cb) {
          writes2 += 1
          setTimeout(() => cb(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })), 10)
        },
      })
      const handle2 = server2.startStdio(stdin2, failingStdout)
      stdin2.write(`${JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' })}\n`)
      stdin2.write(`${JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'ping' })}\n`)
      stdin2.end()

      await handle2.closed
      expect(writes2).toBe(1)
      expect(failingStdout.listenerCount('error')).toBe(0)
      expect(failingStdout.listenerCount('close')).toBe(0)
    }
    finally {
      process.off('unhandledRejection', onUnhandled)
    }

    expect(unhandled).toBeNull()
  })

  it('keeps output error listener attached across handle.close() while a write is stalled, swallows delayed EPIPE, and detaches listeners once settled', async () => {
    let unhandled: unknown = null
    const onUnhandled = (reason: unknown) => {
      unhandled = reason
    }
    process.on('unhandledRejection', onUnhandled)

    try {
      // Case 1: handle.close() during stalled write -> delayed output.emit('error', EPIPE)
      const server1 = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
      const stdin1 = new PassThrough()
      let resolveWrite1!: () => void
      const write1Started = new Promise<void>((resolve) => {
        resolveWrite1 = resolve
      })
      const stalledStdout1 = new Writable({
        highWaterMark: 16,
        write(_chunk, _enc, _cb) {
          resolveWrite1()
          // Intentionally stalled without invoking _cb
        },
      })

      const handle1 = server1.startStdio(stdin1, stalledStdout1)
      stdin1.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`)
      await write1Started

      handle1.close()
      await handle1.closed

      // Output listeners MUST stay attached while the underlying write is still in flight
      expect(stalledStdout1.listenerCount('error')).toBe(1)
      expect(stalledStdout1.listenerCount('close')).toBe(1)

      const epipe1 = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })
      expect(() => stalledStdout1.emit('error', epipe1)).not.toThrow()
      expect(stalledStdout1.listenerCount('error')).toBe(0)
      expect(stalledStdout1.listenerCount('close')).toBe(0)

      // Case 2: handle.close() during stalled write -> delayed _write callback cb(EPIPE)
      const server2 = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
      const stdin2 = new PassThrough()
      let heldCb2: ((error?: Error | null) => void) | null = null
      let resolveWrite2!: () => void
      const write2Started = new Promise<void>((resolve) => {
        resolveWrite2 = resolve
      })
      const stalledStdout2 = new Writable({
        highWaterMark: 16,
        write(_chunk, _enc, cb) {
          heldCb2 = cb
          resolveWrite2()
        },
      })

      const handle2 = server2.startStdio(stdin2, stalledStdout2)
      stdin2.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`)
      await write2Started

      handle2.close()
      await handle2.closed

      // Output listeners MUST stay attached until the delayed write callback + error event settle
      expect(stalledStdout2.listenerCount('error')).toBe(1)
      expect(stalledStdout2.listenerCount('close')).toBe(1)

      const epipe2 = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })
      heldCb2!(epipe2)
      await new Promise<void>(resolve => setImmediate(resolve))

      expect(stalledStdout2.listenerCount('error')).toBe(0)
      expect(stalledStdout2.listenerCount('close')).toBe(0)
    }
    finally {
      process.off('unhandledRejection', onUnhandled)
    }

    expect(unhandled).toBeNull()
  })

  it('handles delayed EPIPE through asynchronous _destroy after handle.close()', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
    const stdin = new PassThrough()
    let startWrite!: (cb: (error: Error) => void) => void
    const writeStarted = new Promise<(error: Error) => void>((resolve) => {
      startWrite = resolve
    })
    let finishDestroy!: () => void
    const stdout = new Writable({
      highWaterMark: 1,
      write(_chunk, _enc, cb) {
        startWrite(cb)
      },
      destroy(err, done) {
        // Hold destruction across the next event loop turn without relying on timer speed.
        finishDestroy = () => done(err)
      },
    })
    const escaped: unknown[] = []
    const record = (error: unknown) => { escaped.push(error) }
    process.on('uncaughtExceptionMonitor', record)
    process.on('unhandledRejection', record)
    try {
      const handle = server.startStdio(stdin, stdout)
      stdin.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n')
      const failWrite = await writeStarted
      handle.close()
      await handle.closed

      failWrite(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
      await new Promise<void>(resolve => setImmediate(resolve))
      const pendingListeners = [stdout.listenerCount('error'), stdout.listenerCount('close')]
      finishDestroy()
      await new Promise<void>(resolve => setImmediate(resolve))

      expect(escaped).toEqual([])
      expect(pendingListeners).toEqual([1, 1])
      expect(stdout.closed).toBe(true)
      expect(stdout.listenerCount('error')).toBe(0)
      expect(stdout.listenerCount('close')).toBe(0)
    }
    finally {
      process.off('uncaughtExceptionMonitor', record)
      process.off('unhandledRejection', record)
    }
  })

  it('detaches output listeners immediately on handle.close() when no write is in flight', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
    const stdin = new PassThrough()
    const stdout = new PassThrough()

    const handle = server.startStdio(stdin, stdout)
    expect(stdout.listenerCount('error')).toBe(1)
    expect(stdout.listenerCount('close')).toBe(1)

    handle.close()
    expect(stdout.listenerCount('error')).toBe(0)
    expect(stdout.listenerCount('close')).toBe(0)

    await handle.closed
  })

  it('detaches output listeners once a stalled write completes normally after handle.close()', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport())
    const stdin = new PassThrough()
    let heldCb: ((error?: Error | null) => void) | null = null
    let resolveWrite!: () => void
    const writeStarted = new Promise<void>((resolve) => {
      resolveWrite = resolve
    })
    const stalledStdout = new Writable({
      highWaterMark: 16,
      write(_chunk, _enc, cb) {
        heldCb = cb
        resolveWrite()
      },
    })

    const handle = server.startStdio(stdin, stalledStdout)
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`)
    await writeStarted

    handle.close()
    await handle.closed

    expect(stalledStdout.listenerCount('error')).toBe(1)
    expect(stalledStdout.listenerCount('close')).toBe(1)

    heldCb!()
    await new Promise<void>(resolve => setImmediate(resolve))

    expect(stalledStdout.listenerCount('error')).toBe(0)
    expect(stalledStdout.listenerCount('close')).toBe(0)
  })

  it('allocates distinct monotonic previewRevision per replacement preview and rejects accepting a superseded preview', async () => {
    const server = new BuddsMcpStdioServer(new MockBuddsMcpTransport())

    const previewA = await server.handleMessage({
      jsonrpc: '2.0',
      id: 301,
      method: 'tools/call',
      params: {
        name: 'budds_reflow_week',
        arguments: { mode: 'preview', weekStartLocalDate: '2026-12-14' },
      },
    })
    const previewAData = (previewA?.result as { structuredContent: { previewRevision: number, weekStartLocalDate: string } }).structuredContent
    expect(previewAData.previewRevision).toBe(1)
    expect(previewAData.weekStartLocalDate).toBe('2026-12-14')

    const previewB = await server.handleMessage({
      jsonrpc: '2.0',
      id: 302,
      method: 'tools/call',
      params: {
        name: 'budds_reflow_week',
        arguments: { mode: 'preview', weekStartLocalDate: '2026-12-21' },
      },
    })
    const previewBData = (previewB?.result as { structuredContent: { previewRevision: number, weekStartLocalDate: string } }).structuredContent
    expect(previewBData.previewRevision).toBe(2)
    expect(previewBData.previewRevision).toBeGreaterThan(previewAData.previewRevision)
    expect(previewBData.weekStartLocalDate).toBe('2026-12-21')

    // Trying to accept superseded Preview A (even omitting weekStartLocalDate) must fail closed
    const staleAcceptOmittedWeek = await server.handleMessage({
      jsonrpc: '2.0',
      id: 303,
      method: 'tools/call',
      params: {
        name: 'budds_reflow_week',
        arguments: {
          mode: 'accept',
          idempotencyKey: 'idem_00009001',
          previewRevision: previewAData.previewRevision,
        },
      },
    })
    const staleResult1 = staleAcceptOmittedWeek?.result as { isError: boolean, structuredContent: { error: { code: string } } }
    expect(staleResult1.isError).toBe(true)
    expect(staleResult1.structuredContent.error.code).toBe('preview_revision_mismatch')

    // Trying to accept superseded Preview A with its original week must also fail closed
    const staleAcceptWithWeek = await server.handleMessage({
      jsonrpc: '2.0',
      id: 304,
      method: 'tools/call',
      params: {
        name: 'budds_reflow_week',
        arguments: {
          mode: 'accept',
          idempotencyKey: 'idem_00009002',
          previewRevision: previewAData.previewRevision,
          weekStartLocalDate: '2026-12-14',
        },
      },
    })
    const staleResult2 = staleAcceptWithWeek?.result as { isError: boolean, structuredContent: { error: { code: string } } }
    expect(staleResult2.isError).toBe(true)
    expect(staleResult2.structuredContent.error.code).toBe('preview_revision_mismatch')

    // Accepting the latest Preview B succeeds cleanly
    const validAccept = await server.handleMessage({
      jsonrpc: '2.0',
      id: 305,
      method: 'tools/call',
      params: {
        name: 'budds_reflow_week',
        arguments: {
          mode: 'accept',
          idempotencyKey: 'idem_00009003',
          previewRevision: previewBData.previewRevision,
          weekStartLocalDate: '2026-12-21',
        },
      },
    })
    const validResult = validAccept?.result as { isError: boolean, structuredContent: { committed: boolean, acceptedPreviewRevision: number, weekStartLocalDate: string } }
    expect(validResult.isError).toBe(false)
    expect(validResult.structuredContent.committed).toBe(true)
    expect(validResult.structuredContent.acceptedPreviewRevision).toBe(previewBData.previewRevision)
    expect(validResult.structuredContent.weekStartLocalDate).toBe('2026-12-21')
  })
})

describe('HttpBuddsMcpTransport security hygiene, error mapping & fail-closed guards', () => {
  it('validates endpoint URLs strictly (HTTPS or loopback 127.0.0.1/localhost/[::1] only) and rejects bare ?/#', () => {
    expect(validateBuddsMcpEndpointUrl(BUDDS_REMOTE_MCP_ENDPOINT_URL)).toBe('https://mcp.budds.app/v1')
    expect(validateBuddsMcpEndpointUrl('https://mcp.budds.app/mcp/')).toBe('https://mcp.budds.app/mcp')
    expect(validateBuddsMcpEndpointUrl('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787')
    expect(validateBuddsMcpEndpointUrl('http://localhost:8787/')).toBe('http://localhost:8787')
    expect(validateBuddsMcpEndpointUrl('http://[::1]:8787')).toBe('http://[::1]:8787')
    expect(validateBuddsMcpEndpointUrl('http://[::1]:8787/')).toBe('http://[::1]:8787')

    const unsafeUrls = [
      'http://mcp.budds.app/v1',
      'http://localhost.evil.example/v1',
      'http://127.0.0.1.evil.example/v1',
      'http://0.0.0.0:8787',
      'https://user:pass@mcp.budds.app/v1',
      'https://mcp.budds.app/v1?token=leak',
      'https://mcp.budds.app/v1?',
      'https://mcp.budds.app/v1#frag',
      'https://mcp.budds.app/v1#',
      'http://[::1]:8787?',
      'http://[::1]:8787#',
      'ftp://mcp.budds.app/v1',
      'not-a-url',
    ]
    for (const url of unsafeUrls) {
      expect(() => validateBuddsMcpEndpointUrl(url), `expected rejected: ${url}`).toThrow()
    }
  })

  it('sanitizes BUDDS_MCP_URL for CLI status display without ever printing credentials, query, or fragments', () => {
    expect(sanitizeBuddsMcpEndpointForDisplay('https://mcp.budds.app/v1')).toBe('https://mcp.budds.app/v1')
    expect(sanitizeBuddsMcpEndpointForDisplay('http://[::1]:8787/')).toBe('http://[::1]:8787')

    const credDisplay = sanitizeBuddsMcpEndpointForDisplay('https://alice:top-secret-pw@mcp.budds.app/v1?token=leak123#frag456')
    expect(credDisplay).toBe('https://mcp.budds.app/v1 (invalid BUDDS_MCP_URL)')
    expect(credDisplay).not.toContain('alice')
    expect(credDisplay).not.toContain('top-secret-pw')
    expect(credDisplay).not.toContain('leak123')
    expect(credDisplay).not.toContain('frag456')

    const unparseable = sanitizeBuddsMcpEndpointForDisplay('not-a-url?secret=super_secret_token')
    expect(unparseable).toBe('<invalid BUDDS_MCP_URL>')
    expect(unparseable).not.toContain('super_secret_token')
  })

  it('passes redirect: error and explicitly rejects 301/302/307/308 responses fail-closed', async () => {
    let observedRedirect: RequestInit['redirect']
    const redirectStatuses = [301, 302, 307, 308] as const

    for (const status of redirectStatuses) {
      observedRedirect = undefined
      const transport = new HttpBuddsMcpTransport({
        endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
        accessToken: 'test-token',
        fetchImpl: async (_url, init) => {
          observedRedirect = init?.redirect
          return new Response(null, {
            status,
            headers: { Location: 'https://evil.example/steal-token' },
          })
        },
      })

      await expect(
        transport.callTool('budds_start_day', { energyMode: 'standard_25' }),
      ).rejects.toMatchObject({
        name: 'BuddsTransportError',
        code: 'upstream_error',
        status,
        retryable: false,
      })
      expect(observedRedirect).toBe('error')
    }
  })

  it('rejects token resolver faults and CR/LF header-injection tokens as non-retryable 401 unauthorized', async () => {
    let fetchCalls = 0
    const spyFetch: typeof fetch = async () => {
      fetchCalls += 1
      return new Response('{}', { status: 200 })
    }

    const throwingTransport = new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      getAccessToken: async () => {
        throw new Error('keychain locked: raw_secret_value_999')
      },
      fetchImpl: spyFetch,
    })

    let caughtErr: unknown
    try {
      await throwingTransport.callTool('budds_start_day', { energyMode: 'standard_25' })
    }
    catch (err) {
      caughtErr = err
    }
    expect(caughtErr).toBeInstanceOf(BuddsTransportError)
    expect(caughtErr).toMatchObject({ code: 'unauthorized', status: 401, retryable: false })
    expect((caughtErr as Error).message).not.toContain('raw_secret_value_999')
    expect(fetchCalls).toBe(0)

    const badTokens = [
      'valid-prefix\r\nX-Injected: evil',
      'valid-prefix\nX-Injected: evil',
      'valid-prefix\r',
      'valid-prefix\n',
    ]
    for (const badToken of badTokens) {
      const viaGetter = new HttpBuddsMcpTransport({
        endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
        getAccessToken: () => badToken,
        fetchImpl: spyFetch,
      })
      await expect(
        viaGetter.callTool('budds_start_day', { energyMode: 'standard_25' }),
      ).rejects.toMatchObject({ code: 'unauthorized', status: 401, retryable: false })

      const viaStatic = new HttpBuddsMcpTransport({
        endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
        accessToken: badToken,
        fetchImpl: spyFetch,
      })
      await expect(
        viaStatic.callTool('budds_start_day', { energyMode: 'standard_25' }),
      ).rejects.toMatchObject({ code: 'unauthorized', status: 401, retryable: false })
    }
    expect(fetchCalls).toBe(0)
  })

  it('bounds HTTP response body size before JSON.parse (Content-Length header and streaming body)', async () => {
    // 1. Oversized declared Content-Length
    const declaredOversizeTransport = new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      accessToken: 'test-token',
      maxResponseBytes: 128,
      fetchImpl: async () => new Response('{"ok":true}', {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Content-Length': '999999' },
      }),
    })
    await expect(
      declaredOversizeTransport.callTool('budds_start_day', { energyMode: 'standard_25' }),
    ).rejects.toMatchObject({ code: 'invalid_response', status: 200, retryable: false })

    // 2. Oversized chunked stream without Content-Length
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"padding":"'))
        controller.enqueue(new TextEncoder().encode('a'.repeat(256)))
        controller.enqueue(new TextEncoder().encode('"}'))
        controller.close()
      },
      cancel() {
        cancelled = true
      },
    })
    const streamedOversizeTransport = new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      accessToken: 'test-token',
      maxResponseBytes: 128,
      fetchImpl: async () => new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    })
    await expect(
      streamedOversizeTransport.callTool('budds_start_day', { energyMode: 'standard_25' }),
    ).rejects.toMatchObject({ code: 'invalid_response', status: 200, retryable: false })
    expect(cancelled).toBe(true)
  })

  it('blocks Learn Standard #20 leaks and reflected bearer tokens on upstream 4xx/5xx structured error responses', async () => {
    const canary = 'CANARY_HTTP_ERR_SECRET_777'
    const bearerToken = 'test-token-never-reflect'

    // 1. Upstream 400 error message with #20 forbidden key
    const forbiddenKeyErrServer = new BuddsMcpStdioServer(new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      accessToken: bearerToken,
      canaries: [canary],
      fetchImpl: async () => new Response(JSON.stringify({
        error: {
          code: 'invalid_input',
          message: 'Bad input; debug {"answerKey":"secret-42"}',
          retryable: false,
        },
      }), { status: 400, headers: { 'Content-Type': 'application/json' } }),
    }), { canaries: [canary] })

    const resKeyLeak = await forbiddenKeyErrServer.handleMessage({
      jsonrpc: '2.0',
      id: 201,
      method: 'tools/call',
      params: { name: 'budds_start_day', arguments: {} },
    })
    expect(resKeyLeak?.error?.code).toBe(-32001)
    expect(resKeyLeak?.error?.message).toContain('Learn Standard #20')
    expect(JSON.stringify(resKeyLeak)).not.toContain('secret-42')
    expect(JSON.stringify(resKeyLeak)).not.toContain('Bad input; debug')

    // 2. Upstream 500 error message with secret canary
    const canaryErrTransport = new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      accessToken: bearerToken,
      canaries: [canary],
      fetchImpl: async () => new Response(JSON.stringify({
        error: {
          code: 'invalid_output',
          message: `Upstream failure leaking ${canary}`,
          retryable: false,
        },
      }), { status: 500, headers: { 'Content-Type': 'application/json' } }),
    })
    await expect(
      canaryErrTransport.callTool('budds_start_day', {}),
    ).rejects.toBeInstanceOf(SealedAssessmentLeakError)

    const canaryErrServer = new BuddsMcpStdioServer(canaryErrTransport, { canaries: [canary] })
    const resCanaryLeak = await canaryErrServer.handleMessage({
      jsonrpc: '2.0',
      id: 202,
      method: 'tools/call',
      params: { name: 'budds_start_day', arguments: {} },
    })
    expect(resCanaryLeak?.error?.code).toBe(-32001)
    expect(JSON.stringify(resCanaryLeak)).not.toContain(canary)

    // 3. Upstream 401/409 structured contract error reflecting the bearer token
    const tokenReflectTransport = new HttpBuddsMcpTransport({
      endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
      accessToken: bearerToken,
      fetchImpl: async () => new Response(JSON.stringify({
        error: {
          code: 'invalid_input',
          message: `Rejected request for token ${bearerToken}`,
          retryable: false,
        },
      }), { status: 400, headers: { 'Content-Type': 'application/json' } }),
    })
    await expect(
      tokenReflectTransport.callTool('budds_start_day', {}),
    ).rejects.toMatchObject({ code: 'invalid_response', status: 400, retryable: false })

    const tokenReflectServer = new BuddsMcpStdioServer(tokenReflectTransport)
    const resTokenReflect = await tokenReflectServer.handleMessage({
      jsonrpc: '2.0',
      id: 203,
      method: 'tools/call',
      params: { name: 'budds_start_day', arguments: {} },
    })
    expect(JSON.stringify(resTokenReflect)).not.toContain(bearerToken)
    const errContent = (resTokenReflect?.result as { isError: boolean, structuredContent: { error: { code: string } } })
    expect(errContent.isError).toBe(true)
    expect(errContent.structuredContent.error.code).toBe('invalid_response')
  })

  it('blocks reflected bearer tokens (exact, NFKC/case-normalized, unicode-escaped, and schema-error keys) on 200 OK HTTP responses', async () => {
    const bearerToken = 'budds_tok_SecretAlpha99'
    const nfkcUpperToken = 'ＢＵＤＤＳ_ＴＯＫ_ＳＥＣＲＥＴＡＬＰＨＡ９９'
    const unicodeEscapedToken = Array.from(bearerToken)
      .map(ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)
      .join('')

    const makeValidContextPayload = (knowledgeSummary: string) => ({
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
        knowledgeSummary,
        supportSummary: 'Support.',
        explicitPreferences: [],
      },
    })

    const cases: Array<{ name: string, rawBody: string }> = [
      {
        name: 'exact token in 200 OK body',
        rawBody: JSON.stringify(makeValidContextPayload(`Echoed credential: ${bearerToken}`)),
      },
      {
        name: 'NFKC + case-normalized token in 200 OK body',
        rawBody: JSON.stringify(makeValidContextPayload(`Normalized credential: ${nfkcUpperToken}`)),
      },
      {
        name: 'JSON unicode-escaped token in 200 OK body',
        rawBody: JSON.stringify(makeValidContextPayload('__PLACEHOLDER__')).replace('__PLACEHOLDER__', unicodeEscapedToken),
      },
      {
        name: 'token inside unrecognized strict-schema key on 200 OK body',
        rawBody: JSON.stringify({
          ...makeValidContextPayload('Safe summary.'),
          [bearerToken]: 'unexpected',
        }),
      },
    ]

    for (const tc of cases) {
      const transport = new HttpBuddsMcpTransport({
        endpointUrl: BUDDS_REMOTE_MCP_ENDPOINT_URL,
        accessToken: bearerToken,
        fetchImpl: async () => new Response(tc.rawBody, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      })

      let caught: unknown
      try {
        await transport.callTool('budds_get_session_context', {
          studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
        })
      }
      catch (err) {
        caught = err
      }
      expect(caught, tc.name).toBeInstanceOf(BuddsTransportError)
      expect(caught, tc.name).toMatchObject({
        code: 'invalid_response',
        status: 200,
        retryable: false,
      })
      const msg = (caught as Error).message
      expect(msg, tc.name).not.toContain(bearerToken)
      expect(msg.normalize('NFKC').toLowerCase(), tc.name).not.toContain(bearerToken.normalize('NFKC').toLowerCase())

      // Also verify fail-closed through BuddsMcpStdioServer
      const server = new BuddsMcpStdioServer(transport)
      const stdioRes = await server.handleMessage({
        jsonrpc: '2.0',
        id: 210,
        method: 'tools/call',
        params: {
          name: 'budds_get_session_context',
          arguments: { studySessionId: MOCK_FIXTURE_IDS.guidedSessionId },
        },
      })
      const serialized = JSON.stringify(stdioRes)
      expect(serialized, tc.name).not.toContain(bearerToken)
      expect(serialized.normalize('NFKC').toLowerCase(), tc.name).not.toContain(bearerToken.normalize('NFKC').toLowerCase())
      const result = stdioRes?.result as { isError: boolean, structuredContent: { error: { code: string } } }
      expect(result.isError, tc.name).toBe(true)
      expect(result.structuredContent.error.code, tc.name).toBe('invalid_response')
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

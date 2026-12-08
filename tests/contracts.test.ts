import { describe, expect, it } from 'vitest'
import {
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_MCP_TOOLS,
  SealedAssessmentLeakError,
  assertNoSealedAssessmentLeak,
  findSealedAssessmentLeaks,
} from '../src/contracts/mcp-v1.js'

describe('budds.harness-mcp.v1 contracts', () => {
  it('exposes the exact 8 canonical Personal University tools', () => {
    expect(BUDDS_HARNESS_MCP_CONTRACT_VERSION).toBe('budds.harness-mcp.v1')
    expect(BUDDS_MCP_TOOLS.map(t => t.name)).toEqual([
      'budds_start_day',
      'budds_get_session_context',
      'budds_record_hint',
      'budds_submit_attempt',
      'budds_log_misconception',
      'budds_save_session_draft',
      'budds_manage_subject',
      'budds_reflow_week',
    ])
  })

  it('passes clean client-safe payloads through Learn Standard #20 guard', () => {
    const safePayload = {
      sessionId: 'sess_1',
      objectiveTitle: 'Trace Event Loop',
      permittedExcerpts: [{ alias: 'source-001', excerpt: 'Microtasks drain before macrotasks.' }],
      disclosureFeedback: ['Good explanation of microtask draining.'],
    }
    expect(findSealedAssessmentLeaks(safePayload)).toEqual([])
    expect(() => assertNoSealedAssessmentLeak(safePayload)).not.toThrow()
  })

  it('blocks sealed assessment keys anywhere in nested objects or arrays (Learn Standard #20)', () => {
    const leakyPayload = {
      sessionId: 'sess_1',
      nested: {
        criteria: [
          { key: 'k1', weightPercent: 40 },
        ],
        hiddenDelayedCheckPool: ['secret-prompt-1'],
        answerKey: 'Microtasks always run first',
      },
    }
    const leaks = findSealedAssessmentLeaks(leakyPayload)
    expect(leaks).toEqual([
      '$.nested.criteria[0].weightPercent',
      '$.nested.hiddenDelayedCheckPool',
      '$.nested.answerKey',
    ])
    expect(() => assertNoSealedAssessmentLeak(leakyPayload)).toThrow(SealedAssessmentLeakError)
  })
})

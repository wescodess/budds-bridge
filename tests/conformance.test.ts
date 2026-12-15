import { describe, expect, it } from 'vitest'
import {
  BUDDS_HARNESS_LANES,
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_HARNESS_MCP_TOOLS,
  validateHarnessMcpToolOutput,
  type BuddsHarnessLane,
} from '../src/contracts/mcp-v1.js'
import {
  CONFORMANCE_CANARIES,
  CONFORMANCE_FIXTURE_IDS,
  createReferenceFourLaneAdapters,
  createStdioBridgeLaneAdapter,
  runFourLaneHarnessConformanceSuite,
  type BuddsHarnessLaneAdapter,
} from './helpers/four-lane-conformance.js'

function wrapLaneAdapter(
  base: BuddsHarnessLaneAdapter,
  overrides: Partial<Pick<BuddsHarnessLaneAdapter, 'listTools' | 'invoke'>>,
): BuddsHarnessLaneAdapter {
  return {
    lane: base.lane,
    listTools: overrides.listTools ?? (() => base.listTools()),
    invoke: overrides.invoke ?? ((tool, input, ctx) => base.invoke(tool, input, ctx)),
    reset: () => base.reset?.(),
  }
}

describe('4-Lane budds.harness-mcp.v1 Conformance Suite (budds-bridge lane end-to-end)', () => {
  it('passes 100% 4-lane parity with real BuddsMcpStdioServer over JSON-RPC 2.0 (mock transport)', async () => {
    const adapters = createReferenceFourLaneAdapters({ canaries: CONFORMANCE_CANARIES })
    const report = await runFourLaneHarnessConformanceSuite(adapters)

    expect(report.failures).toEqual([])
    expect(report.passed).toBe(true)
    expect(report.contractVersion).toBe(BUDDS_HARNESS_MCP_CONTRACT_VERSION)
    expect(report.checkedLanes).toEqual([...BUDDS_HARNESS_LANES])
    expect(report.checkedTools).toEqual([...BUDDS_HARNESS_MCP_TOOLS])
    expect(report.checksRun).toBeGreaterThan(200)
  })

  it('passes 100% 4-lane parity with real BuddsMcpStdioServer + HttpBuddsMcpTransport over mocked HTTPS', async () => {
    const adapters = createReferenceFourLaneAdapters({
      bridgeUseHttpTransport: true,
      canaries: CONFORMANCE_CANARIES,
    })
    const report = await runFourLaneHarnessConformanceSuite(adapters)

    expect(report.failures).toEqual([])
    expect(report.passed).toBe(true)
    expect(report.checksRun).toBeGreaterThan(200)
  })

  it('enforces budds_manage_subject parameter binding (priority, subjectTitle, targetWeeklyMinutes) over stdio bridge', async () => {
    const bridge = createStdioBridgeLaneAdapter({ lane: 'budds_bridge' })

    const prioProp = await bridge.invoke('budds_manage_subject', {
      idempotencyKey: 'idem_00003001',
      stage: 'propose',
      action: 'set_priority',
      learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
      priority: 'low',
    })
    expect(prioProp.ok).toBe(true)
    if (prioProp.ok) {
      const token = (prioProp.data as { confirmationToken: string }).confirmationToken
      const mismatchedPrio = await bridge.invoke('budds_manage_subject', {
        idempotencyKey: 'idem_00003002',
        stage: 'confirm',
        action: 'set_priority',
        learningVoidId: CONFORMANCE_FIXTURE_IDS.learningVoidId,
        priority: 'high',
        confirmationToken: token,
      })
      expect(mismatchedPrio.ok).toBe(false)
      if (!mismatchedPrio.ok) expect(mismatchedPrio.error.code).toBe('confirmation_token_invalid')
    }

    const enrollProp = await bridge.invoke('budds_manage_subject', {
      idempotencyKey: 'idem_00003003',
      stage: 'propose',
      action: 'enroll_proposal',
      subjectTitle: 'Linear Algebra',
      priority: 'high',
      targetWeeklyMinutes: 90,
    })
    expect(enrollProp.ok).toBe(true)
    if (enrollProp.ok) {
      const token = (enrollProp.data as { confirmationToken: string }).confirmationToken
      const mismatchedTitle = await bridge.invoke('budds_manage_subject', {
        idempotencyKey: 'idem_00003004',
        stage: 'confirm',
        action: 'enroll_proposal',
        subjectTitle: 'Tampered Title',
        priority: 'high',
        targetWeeklyMinutes: 90,
        confirmationToken: token,
      })
      expect(mismatchedTitle.ok).toBe(false)
      if (!mismatchedTitle.ok) expect(mismatchedTitle.error.code).toBe('confirmation_token_invalid')

      const matchingConfirm = await bridge.invoke('budds_manage_subject', {
        idempotencyKey: 'idem_00003005',
        stage: 'confirm',
        action: 'enroll_proposal',
        subjectTitle: 'Linear Algebra',
        priority: 'high',
        targetWeeklyMinutes: 90,
        confirmationToken: token,
      })
      expect(matchingConfirm.ok).toBe(true)
    }
  })

  it('fails closed on negative fault-injection: #20 leak, sealed hint bypass, T2 spoof, unpinned reflow week, and lane drift', async () => {
    // 1. Learn Standard #20 JSON-encoded answerKey leak
    const adapters1 = createReferenceFourLaneAdapters()
    const leakyBridge = wrapLaneAdapter(adapters1.budds_bridge, {
      async invoke(tool, input, ctx) {
        const res = await adapters1.budds_bridge.invoke(tool, input, ctx)
        if (tool === 'budds_submit_attempt' && res.ok && res.data && typeof res.data === 'object') {
          return {
            ok: true,
            data: {
              ...(res.data as Record<string, unknown>),
              disclosurePermittedFeedback: 'Feedback {"answerKey": "secret_recursion_42"}',
            },
          }
        }
        return res
      },
    })
    const leakReport = await runFourLaneHarnessConformanceSuite({ ...adapters1, budds_bridge: leakyBridge })
    expect(leakReport.passed).toBe(false)
    expect(leakReport.failures.some(f => f.lane === 'budds_bridge' && f.message.includes('learn_standard_20_violation'))).toBe(true)

    // 2. Sealed delayed check hint bypass
    const adapters2 = createReferenceFourLaneAdapters()
    const sealedBypassBridge = wrapLaneAdapter(adapters2.budds_bridge, {
      async invoke(tool, input, ctx) {
        if (
          tool === 'budds_record_hint'
          && input
          && typeof input === 'object'
          && (input as Record<string, unknown>).studySessionId === CONFORMANCE_FIXTURE_IDS.sealedSessionId
        ) {
          return {
            ok: true,
            data: {
              contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
              lane: 'budds_bridge',
              studySessionId: CONFORMANCE_FIXTURE_IDS.sealedSessionId,
              sessionRevision: 2,
              hintTierCode: 'H1_question',
              currentHintTier: 1,
              attemptMode: 'guided',
              awardsMastery: false,
              idempotentReplay: false,
            },
          }
        }
        return adapters2.budds_bridge.invoke(tool, input, ctx)
      },
    })
    const sealedReport = await runFourLaneHarnessConformanceSuite({ ...adapters2, budds_bridge: sealedBypassBridge })
    expect(sealedReport.passed).toBe(false)
    expect(sealedReport.failures.some(f => f.lane === 'budds_bridge' && f.check === 'sealed_refuses_external_hint')).toBe(true)

    // 3. T2 provenance spoof upgrade to T0
    const adapters3 = createReferenceFourLaneAdapters()
    const spoofableBridge = wrapLaneAdapter(adapters3.budds_bridge, {
      async invoke(tool, input, ctx) {
        const res = await adapters3.budds_bridge.invoke(tool, input, ctx)
        if (
          tool === 'budds_submit_attempt'
          && input
          && typeof input === 'object'
          && (input as Record<string, unknown>).studySessionId === CONFORMANCE_FIXTURE_IDS.t2PracticeSessionId
          && (input as Record<string, unknown>).provenanceBasis === 'T0'
          && res.ok
          && res.data
          && typeof res.data === 'object'
        ) {
          return {
            ok: true,
            data: {
              ...(res.data as Record<string, unknown>),
              provenanceTier: 'T0',
              awardsMastery: true,
              satisfiesT0Mastery: true,
              updatedMasteryRung: 'independent',
            },
          }
        }
        return res
      },
    })
    const spoofReport = await runFourLaneHarnessConformanceSuite({ ...adapters3, budds_bridge: spoofableBridge })
    expect(spoofReport.passed).toBe(false)
    expect(spoofReport.failures.some(f => f.lane === 'budds_bridge' && f.check === 't2_provenance_spoof_rejected')).toBe(true)

    // 4. Unpinned budds_reflow_week changed week accept
    const adapters4 = createReferenceFourLaneAdapters()
    const unpinnedWeekBridge = wrapLaneAdapter(adapters4.budds_bridge, {
      async invoke(tool, input, ctx) {
        if (
          tool === 'budds_reflow_week'
          && input
          && typeof input === 'object'
          && (input as Record<string, unknown>).mode === 'accept'
          && (input as Record<string, unknown>).weekStartLocalDate === '2026-12-21'
        ) {
          return {
            ok: true,
            data: {
              contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
              lane: 'budds_bridge',
              mode: 'accept',
              committed: true,
              acceptedPreviewRevision: 1,
              weekStartLocalDate: '2026-12-21',
              appliedChangeCount: 2,
              calendarProjectionUpdated: true,
              idempotentReplay: false,
            },
          }
        }
        return adapters4.budds_bridge.invoke(tool, input, ctx)
      },
    })
    const weekReport = await runFourLaneHarnessConformanceSuite({ ...adapters4, budds_bridge: unpinnedWeekBridge })
    expect(weekReport.passed).toBe(false)
    expect(weekReport.failures.some(f => f.lane === 'budds_bridge' && f.check === 'reflow_accept_rejects_mismatched_week')).toBe(true)

    // 5. Missing tool surface & cross-lane divergence
    const adapters5 = createReferenceFourLaneAdapters()
    const missingToolBridge = wrapLaneAdapter(adapters5.budds_bridge, {
      listTools() {
        return BUDDS_HARNESS_MCP_TOOLS.filter(t => t !== 'budds_reflow_week')
      },
    })
    const surfaceReport = await runFourLaneHarnessConformanceSuite({ ...adapters5, budds_bridge: missingToolBridge })
    expect(surfaceReport.passed).toBe(false)
    expect(surfaceReport.failures.some(f => f.lane === 'budds_bridge' && f.check === 'canonical_8_tool_surface')).toBe(true)

    const adapters6 = createReferenceFourLaneAdapters()
    const divergentBridge = wrapLaneAdapter(adapters6.budds_bridge, {
      async invoke(tool, input, ctx) {
        const res = await adapters6.budds_bridge.invoke(tool, input, ctx)
        if (
          tool === 'budds_submit_attempt'
          && input
          && typeof input === 'object'
          && (input as Record<string, unknown>).studySessionId === CONFORMANCE_FIXTURE_IDS.independentSessionId
          && res.ok
          && res.data
          && typeof res.data === 'object'
        ) {
          return {
            ok: true,
            data: {
              ...(res.data as Record<string, unknown>),
              updatedMasteryRung: 'retained',
            },
          }
        }
        return res
      },
    })
    const crossLaneReport = await runFourLaneHarnessConformanceSuite({ ...adapters6, budds_bridge: divergentBridge })
    expect(crossLaneReport.passed).toBe(false)
    expect(crossLaneReport.failures.some(
      f => f.lane === 'cross_lane' && f.check === `four_lane_equivalence_${'budds_bridge' satisfies BuddsHarnessLane}`,
    )).toBe(true)
  })

  it('prevents caller provenanceBasis="T0" spoof on T2 session directly through stdio bridge', async () => {
    const bridge = createStdioBridgeLaneAdapter({ lane: 'budds_bridge' })
    const res = await bridge.invoke('budds_submit_attempt', {
      idempotencyKey: 'idem_00003010',
      studySessionId: CONFORMANCE_FIXTURE_IDS.t2PracticeSessionId,
      expectedSessionRevision: 1,
      expectedAssessmentRevision: 1,
      response: 'Trying to upgrade T2 session to T0.',
      confidence: 5,
      provenanceBasis: 'T0',
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      const checked = validateHarnessMcpToolOutput('budds_submit_attempt', res.data)
      expect(checked.ok).toBe(true)
      if (checked.ok) {
        expect(checked.data.provenanceTier).toBe('T2')
        expect(checked.data.awardsMastery).toBe(false)
        expect(checked.data.satisfiesT0Mastery).toBe(false)
        expect(checked.data.updatedMasteryRung).toBe('practising')
      }
    }
  })
})

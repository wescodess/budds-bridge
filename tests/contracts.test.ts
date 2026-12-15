import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BUDDS_HARNESS_LANES,
  BUDDS_HARNESS_LANE_DESCRIPTORS,
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_HARNESS_MCP_TOOLS,
  BUDDS_HARNESS_MCP_TOOL_SCHEMAS,
  BUDDS_HARNESS_TOOL_MANIFEST,
  BUDDS_MCP_TOOLS,
  BUDDS_REMOTE_MCP_ENDPOINT_URL,
  BUDDS_SEALED_TODAY_DEEP_LINK_BASE,
  LEARN_STANDARD_12_FORBIDDEN_INPUT_KEYS,
  M3_HARNESS_T2_REQUIRED_LABEL,
  M3_LEARN_STANDARD_20_FORBIDDEN_KEYS,
  SealedAssessmentLeakError,
  assertNoSealedAssessmentLeak,
  detectForbiddenCallerIdentityKeys,
  findSealedAssessmentLeaks,
  isValidBuddsSealedDeepLinkUrl,
  validateHarnessMcpToolInput,
  validateHarnessMcpToolOutput,
  validateLearnStandard20OutputIsolation,
  type BuddsHarnessMcpToolName,
} from '../src/contracts/mcp-v1.js'
import { MOCK_FIXTURE_IDS } from '../src/mcp/transport.js'
import { CONFORMANCE_CANARIES, CONFORMANCE_VALID_LOCAL_LAB_SUMMARY } from './helpers/four-lane-conformance.js'

describe('budds.harness-mcp.v1 frozen contract purity & surface', () => {
  it('freezes the exact 8 canonical tools, 4 lanes, remote URL, and pure Zod-only module', () => {
    expect(BUDDS_HARNESS_MCP_CONTRACT_VERSION).toBe('budds.harness-mcp.v1')
    expect(BUDDS_REMOTE_MCP_ENDPOINT_URL).toBe('https://mcp.budds.app/v1')
    expect(BUDDS_SEALED_TODAY_DEEP_LINK_BASE).toBe('https://budds.app/app/learn/today')

    expect(BUDDS_HARNESS_MCP_TOOLS).toEqual([
      'budds_start_day',
      'budds_get_session_context',
      'budds_record_hint',
      'budds_submit_attempt',
      'budds_log_misconception',
      'budds_save_session_draft',
      'budds_manage_subject',
      'budds_reflow_week',
    ])
    expect(BUDDS_MCP_TOOLS.map(t => t.name)).toEqual([...BUDDS_HARNESS_MCP_TOOLS])
    expect(Object.keys(BUDDS_HARNESS_MCP_TOOL_SCHEMAS)).toEqual([...BUDDS_HARNESS_MCP_TOOLS])
    expect(Object.keys(BUDDS_HARNESS_TOOL_MANIFEST)).toEqual([...BUDDS_HARNESS_MCP_TOOLS])

    expect(BUDDS_HARNESS_LANES).toEqual([
      'web_open_weight',
      'budds_bridge',
      'remote_mcp',
      'byok_openrouter',
    ])
    expect(BUDDS_HARNESS_LANE_DESCRIPTORS.budds_bridge.supportsLocalLabSummary).toBe(true)
    expect(BUDDS_HARNESS_LANE_DESCRIPTORS.web_open_weight.supportsLocalLabSummary).toBe(false)
    expect(BUDDS_HARNESS_LANE_DESCRIPTORS.remote_mcp.supportsLocalLabSummary).toBe(false)
    expect(BUDDS_HARNESS_LANE_DESCRIPTORS.byok_openrouter.supportsLocalLabSummary).toBe(false)

    // Verify pure TS + Zod contract module has ZERO private/external runtime imports
    const contractSource = fs.readFileSync(path.resolve(process.cwd(), 'src/contracts/mcp-v1.ts'), 'utf8')
    const importMatches = [...contractSource.matchAll(/^\s*import\s+.+?\s+from\s+['"]([^'"]+)['"]/gmu)].map(m => m[1])
    expect(importMatches).toEqual(['zod'])
  })
})

describe('Learn Standard #12 caller-supplied identity rejection & strict schemas', () => {
  const validInputs: Record<BuddsHarnessMcpToolName, Record<string, unknown>> = {
    budds_start_day: { energyMode: 'minimum_15', localDate: '2026-12-14' },
    budds_get_session_context: { studySessionId: MOCK_FIXTURE_IDS.guidedSessionId },
    budds_record_hint: {
      idempotencyKey: 'idem_00000001',
      studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
      expectedSessionRevision: 1,
      hintTierCode: 'H1_question',
    },
    budds_submit_attempt: {
      idempotencyKey: 'idem_00000002',
      studySessionId: MOCK_FIXTURE_IDS.independentSessionId,
      expectedSessionRevision: 1,
      expectedAssessmentRevision: 1,
      response: 'The base case terminates when n <= 1.',
      confidence: 4,
    },
    budds_log_misconception: {
      idempotencyKey: 'idem_00000003',
      studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
      conceptId: MOCK_FIXTURE_IDS.conceptId,
      pattern: 'Missing base case',
      triggerContext: 'Infinite recursion on zero input',
    },
    budds_save_session_draft: {
      idempotencyKey: 'idem_00000004',
      studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
      expectedSessionRevision: 1,
      phase: 'paused_partial',
      draftText: 'Partial explanation before END SESSION.',
      activeStudySeconds: 420,
    },
    budds_manage_subject: {
      idempotencyKey: 'idem_00000005',
      stage: 'propose',
      action: 'enroll_proposal',
      subjectTitle: 'Linear Algebra',
      priority: 'high',
      targetWeeklyMinutes: 90,
    },
    budds_reflow_week: {
      mode: 'preview',
      weekStartLocalDate: '2026-12-14',
    },
  }

  it('rejects caller-supplied identity keys (root, nested, separator-normalized) and unknown fields on all 8 tools', () => {
    for (const tool of BUDDS_HARNESS_MCP_TOOLS) {
      const base = validInputs[tool]
      expect(validateHarnessMcpToolInput(tool, base).ok, `${tool} base input should pass`).toBe(true)

      for (const forbiddenKey of LEARN_STANDARD_12_FORBIDDEN_INPUT_KEYS) {
        const res = validateHarnessMcpToolInput(tool, { ...base, [forbiddenKey]: 'usr_other_999' })
        expect(res.ok).toBe(false)
        if (!res.ok) {
          expect(res.error.code).toBe('forbidden_identity_field')
        }
      }

      const extraRes = validateHarnessMcpToolInput(tool, { ...base, arbitraryExtraField: 123 })
      expect(extraRes.ok).toBe(false)
      if (!extraRes.ok) {
        expect(extraRes.error.code).toBe('invalid_input')
      }
    }

    // Nested identity smuggling inside localLabSummary is caught recursively
    const nested = validateHarnessMcpToolInput('budds_submit_attempt', {
      ...validInputs.budds_submit_attempt,
      localLabSummary: {
        ...CONFORMANCE_VALID_LOCAL_LAB_SUMMARY,
        diffStats: {
          ...CONFORMANCE_VALID_LOCAL_LAB_SUMMARY.diffStats,
          ownerId: 'usr_smuggled_1',
        },
      },
    })
    expect(nested.ok).toBe(false)
    if (!nested.ok) expect(nested.error.code).toBe('forbidden_identity_field')

    // Separator-normalized identity aliases (camelCase, snake_case, kebab-case) including tenantId
    for (const variantKey of [
      'tenantId',
      'tenant_id',
      'tenant-id',
      'clerkUserId',
      'clerk_user_id',
      'clerk-user-id',
      'learnerId',
      'learner_id',
      'learner-id',
      'owner-id',
      'subjectOwnerId',
      'subject_owner_id',
      'actorId',
      'actor-id',
    ]) {
      const aliasRes = validateHarnessMcpToolInput('budds_start_day', {
        ...validInputs.budds_start_day,
        [variantKey]: 'usr_alias_999',
      })
      expect(aliasRes.ok, `expected ${variantKey} to be rejected`).toBe(false)
      if (!aliasRes.ok) expect(aliasRes.error.code).toBe('forbidden_identity_field')
    }

    // Excessive recursion depth fails closed
    let deep: Record<string, unknown> = { ok: true }
    for (let i = 0; i < 30; i++) deep = { child: deep }
    expect(detectForbiddenCallerIdentityKeys(deep).length).toBeGreaterThan(0)
  })

  it('rejects prohibited control characters, bidi overrides, and unpaired surrogates', () => {
    const bidiRes = validateHarnessMcpToolInput('budds_submit_attempt', {
      ...validInputs.budds_submit_attempt,
      response: 'Safe prefix \u202E reversed',
    })
    expect(bidiRes.ok).toBe(false)

    const surrogateRes = validateHarnessMcpToolInput('budds_save_session_draft', {
      ...validInputs.budds_save_session_draft,
      draftText: 'Broken surrogate \uD800 end',
    })
    expect(surrogateRes.ok).toBe(false)
  })
})

describe('Learn Standard #20 structural isolation & canary non-leak validation', () => {
  const requiredForbiddenKeys = [
    'assessmentContract',
    'assessmentRubricSnapshot',
    'rubric',
    'rubricCriteria',
    'rubricSnapshot',
    'criterionResults',
    'answerKey',
    'expectedAnswer',
    'gradingCriteria',
    'scorerNotes',
    'heldOutPrompt',
    'heldOutItem',
    'heldOutItems',
    'scoringPrompt',
    'passThreshold',
    'criterionWeights',
    'internalModelProbabilities',
    'rawFolderSecret',
  ] as const

  it('passes clean client-safe payloads through Learn Standard #20 guard and blocks nested/JSON/escaped leaks', () => {
    const safePayload = {
      studySessionId: MOCK_FIXTURE_IDS.guidedSessionId,
      objectiveCapability: 'Trace recursive call stacks.',
      permittedExcerpts: [{ citationAlias: 'src_openstax_py01', excerptText: 'Every recursive function needs a base case.' }],
      disclosurePermittedFeedback: 'Filter rows using these criteria: age >= 18 and status = "active".',
    }
    expect(findSealedAssessmentLeaks(safePayload)).toEqual([])
    expect(() => assertNoSealedAssessmentLeak(safePayload)).not.toThrow()

    for (const key of requiredForbiddenKeys) {
      expect(M3_LEARN_STANDARD_20_FORBIDDEN_KEYS).toContain(key)
      expect(validateLearnStandard20OutputIsolation({ ok: true, [key]: 'secret' }).ok, `direct ${key}`).toBe(false)
      expect(validateLearnStandard20OutputIsolation({ items: [{ wrapper: { [key]: { inner: 1 } } }] }).ok, `nested ${key}`).toBe(false)
      expect(validateLearnStandard20OutputIsolation({
        disclosurePermittedFeedback: JSON.stringify({ note: 'hint', [key]: 'hidden_value' }),
      }).ok, `json ${key}`).toBe(false)
      expect(validateLearnStandard20OutputIsolation({
        briefingSummary: `Debug trace: {"${key}": "leaked"} end.`,
      }).ok, `prose-json ${key}`).toBe(false)
    }

    // Backslash-escaped JSON, unquoted key=value, and scorerNotes/heldOutItem prose leaks
    expect(validateLearnStandard20OutputIsolation({
      disclosurePermittedFeedback: 'Trace payload {\\"answerKey\\":\\"42\\"}',
    }).ok).toBe(false)
    expect(validateLearnStandard20OutputIsolation({
      disclosurePermittedFeedback: 'Debug dump answerKey=42 leaked',
    }).ok).toBe(false)
    expect(validateLearnStandard20OutputIsolation({
      disclosurePermittedFeedback: 'Internal trace: scorerNotes: learner skipped edge check.',
    }).ok).toBe(false)
    expect(validateLearnStandard20OutputIsolation({
      disclosurePermittedFeedback: 'Prompt preview: heldOutItem: delayed recursion proof',
    }).ok).toBe(false)
    expect(validateLearnStandard20OutputIsolation({
      disclosurePermittedFeedback: '{"criteria":["must cite natural frequencies"]}',
    }).ok).toBe(false)
    expect(validateLearnStandard20OutputIsolation({
      disclosurePermittedFeedback: 'criteria=hidden_rubric_weight',
    }).ok).toBe(false)
    expect(validateLearnStandard20OutputIsolation({
      disclosurePermittedFeedback: 'gradingCriteria: award 2 points for mentioning base rate',
    }).ok).toBe(false)

    // Backwards-compatible assertNoSealedAssessmentLeak throws SealedAssessmentLeakError
    expect(() => assertNoSealedAssessmentLeak({ nested: { answerKey: '42' } })).toThrow(SealedAssessmentLeakError)
  })

  it('catches English, CJK, symbol-only, and split-across-field secret canaries without echoing raw canary text', () => {
    for (const canary of CONFORMANCE_CANARIES) {
      const res = validateLearnStandard20OutputIsolation(
        { disclosurePermittedFeedback: `Summary: ${canary}` },
        { canaries: CONFORMANCE_CANARIES },
      )
      expect(res.ok, `canary must be caught`).toBe(false)
      if (!res.ok) {
        for (const v of res.violations) {
          expect(v.detail).not.toContain(canary)
        }
      }
    }

    const splitRes = validateLearnStandard20OutputIsolation(
      {
        knowledgeSummary: 'Part one: CANARY_ANSWER_KEY_RECURSION_',
        supportSummary: 'BASE_CASE_42 is split across fields.',
      },
      { canaries: CONFORMANCE_CANARIES },
    )
    expect(splitRes.ok).toBe(false)
    if (!splitRes.ok) {
      expect(splitRes.violations.some(v => v.kind === 'concatenated_canary_leak')).toBe(true)
    }

    const splitCjk = validateLearnStandard20OutputIsolation(
      { fieldA: '说明 秘密评分', fieldB: '标准九九八一 结束' },
      { canaries: CONFORMANCE_CANARIES },
    )
    expect(splitCjk.ok).toBe(false)
  })
})

describe('T2 non-mastery boundary, sealed deep-link allowlist & reflow/subject input guards', () => {
  it('enforces T2 non-mastery and guided satisfiesT0Mastery: false guards on outputs', () => {
    const baseSubmit = {
      contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
      lane: 'budds_bridge' as const,
      studySessionId: MOCK_FIXTURE_IDS.t2PracticeSessionId,
      submissionId: 'subm_test_00001',
      sessionRevision: 2,
      attemptMode: 'independent' as const,
      provenanceTier: 'T2' as const,
      awardsMastery: false,
      satisfiesT0Mastery: false,
      disclosurePermittedFeedback: 'Exploratory practice recorded (not source-checked).',
      updatedMasteryRung: 'practising' as const,
      misconceptionTags: [],
      nextFsrs7ReviewDate: '2026-12-16',
      idempotentReplay: false,
    }
    expect(validateHarnessMcpToolOutput('budds_submit_attempt', baseSubmit).ok).toBe(true)

    const t2Award = validateHarnessMcpToolOutput('budds_submit_attempt', {
      ...baseSubmit,
      awardsMastery: true,
      satisfiesT0Mastery: true,
    })
    expect(t2Award.ok).toBe(false)
    if (!t2Award.ok) expect(t2Award.error.code).toBe('t2_mastery_forbidden')

    const guidedSatisfiesT0 = validateHarnessMcpToolOutput('budds_submit_attempt', {
      ...baseSubmit,
      provenanceTier: 'T0' as const,
      attemptMode: 'guided' as const,
      awardsMastery: false,
      satisfiesT0Mastery: true,
    })
    expect(guidedSatisfiesT0.ok).toBe(false)
    if (!guidedSatisfiesT0.ok) expect(guidedSatisfiesT0.error.code).toBe('invalid_output')

    expect(M3_HARNESS_T2_REQUIRED_LABEL).toBe('not source-checked')
  })

  it('strictly validates sealed_in_app_preferred deep-link URLs against origin, path, and query allowlist', () => {
    expect(isValidBuddsSealedDeepLinkUrl('https://budds.app/app/learn/today')).toBe(true)
    expect(isValidBuddsSealedDeepLinkUrl('https://budds.app/app/learn/today?sessionId=sess_sealed_0001')).toBe(true)

    const invalidUrls = [
      'http://budds.app/app/learn/today',
      'https://evil.budds.app/app/learn/today',
      'https://budds.app.evil.example/app/learn/today',
      'https://user:pass@budds.app/app/learn/today',
      'https://budds.app/app/learn/other',
      'https://budds.app/app/learn/today?redirect=https://evil.example',
      'https://budds.app/app/learn/today?sessionId=sess_sealed_0001&sessionId=sess_sealed_0002',
      'https://budds.app/app/learn/today?sessionId=<script>',
      'https://budds.app/app/learn/today#frag',
      'https://budds.app/app/learn/today?',
      'javascript:alert(1)',
    ]
    for (const url of invalidUrls) {
      expect(isValidBuddsSealedDeepLinkUrl(url), `expected invalid: ${url}`).toBe(false)
    }
  })

  it('enforces budds_manage_subject two-step tokens and budds_reflow_week previewRevision rules', () => {
    const missingToken = validateHarnessMcpToolInput('budds_manage_subject', {
      idempotencyKey: 'idem_00000006',
      stage: 'confirm',
      action: 'pause',
      learningVoidId: MOCK_FIXTURE_IDS.learningVoidId,
    })
    expect(missingToken.ok).toBe(false)
    if (!missingToken.ok) expect(missingToken.error.code).toBe('confirmation_token_required')

    const strayProposeToken = validateHarnessMcpToolInput('budds_manage_subject', {
      idempotencyKey: 'idem_00000007',
      stage: 'propose',
      action: 'pause',
      learningVoidId: MOCK_FIXTURE_IDS.learningVoidId,
      confirmationToken: 'cnf_0000000000000001',
    })
    expect(strayProposeToken.ok).toBe(false)

    const reflowAcceptNoIdem = validateHarnessMcpToolInput('budds_reflow_week', {
      mode: 'accept',
      previewRevision: 1,
    })
    expect(reflowAcceptNoIdem.ok).toBe(false)

    const reflowAcceptNoRev = validateHarnessMcpToolInput('budds_reflow_week', {
      mode: 'accept',
      idempotencyKey: 'idem_00000009',
    })
    expect(reflowAcceptNoRev.ok).toBe(false)

    const reflowPreviewWithRev = validateHarnessMcpToolInput('budds_reflow_week', {
      mode: 'preview',
      previewRevision: 1,
    })
    expect(reflowPreviewWithRev.ok).toBe(false)
  })
})

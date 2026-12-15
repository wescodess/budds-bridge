# `budds-bridge`

**Open-source local companion, ACP provider bridge, stdio MCP proxy, and Open Learning Track standard (`budds.track.v1`) for the [Budds](https://budds.app) Personal University Open Education Harness.**

`budds-bridge` implements **Lane 2 (`budds_bridge`)** of the frozen **`budds.harness-mcp.v1`** contract. It lets learners pair **their own local AI tools and models** (Ollama, OpenAI Codex CLI, Claude CLI, Gemini CLI, OpenCode, or any Agent Client Protocol agent) with Budds’ authoritative learning engine — keeping evidence grounding, honest assistance attribution, server-authoritative mastery scoring, and FSRS-7 spaced repetition intact while keeping local provider credentials strictly on your own machine.

---

## Architecture: The 4-Lane Personal University Harness

All four Budds Harness lanes share the exact same frozen 8-tool `budds.harness-mcp.v1` contract and converge on Budds Cloud as the single authoritative mastery and FSRS-7 state engine:

| Lane | Key | Surface | Authoritative State & Scoring |
|---|---|---|---|
| **Lane 1** | `web_open_weight` | Budds Cloud open-weight default | Budds Cloud (Learn V2) |
| **Lane 2** | `budds_bridge` | Open-source MIT local companion / stdio ACP bridge (**this repo**) | Budds Cloud (Learn V2) |
| **Lane 3** | `remote_mcp` | Hosted Remote HTTPS MCP (`https://mcp.budds.app/v1`) for ChatGPT & Claude | Budds Cloud (Learn V2) |
| **Lane 4** | `byok_openrouter` | BYOK / OpenRouter OAuth PKCE | Budds Cloud (Learn V2) |

```text
                    +---------------------------------------------------+
                    |           Budds Cloud (budds.app)                 |
                    |  Authoritative Mastery Ledger · FSRS-7 Scheduler  |
                    |  Evidence Vault (Folders + OER T0/T1) · Scoring   |
                    +-------------------------+-------------------------+
                                              |
                             Versioned HTTPS + OAuth 2.1 PKCE
                                (`budds.harness-mcp.v1`)
                                              |
               +------------------------------+------------------------------+
               |                                                             |
               v                                                             v
+----------------------------------+                         +-----------------------------------+
| Lane 3: Remote MCP (Zero-Install)|                         | Lane 2: `budds-bridge` (MIT Repo) |
| https://mcp.budds.app/v1         |                         | Local Companion & Stdio MCP Proxy |
| - ChatGPT Apps / Connectors      |                         | - Spawns / attaches local CLI &   |
| - Claude Remote MCP Connectors   |                         |   ACP agents (codex, ollama, ...) |
| - Web, iOS, Android ready        |                         | - Exposes 8 frozen MCP tools      |
+----------------------------------+                         | - Validates open `budds.track.v1` |
                                                             +-----------------------------------+
```

## Non-Negotiable Pedagogical & Security Invariants

1. **Learn Standard #12 (Zero Caller-Supplied Identity):** Tool inputs fail closed (`forbidden_identity_field`) if any caller-supplied identity key (`userId`, `ownerId`, `tenantId`, `tokenIdentifier`, and camelCase/snake_case/kebab-case variants) appears at root or nested paths before any remote request is sent. Learner identity is derived exclusively from the server-verified OAuth token.
2. **Learn Standard #20 (Fail-Closed Structural & Canary Output Isolation):** Every MCP tool response is validated by `validateLearnStandard20OutputIsolation()` and strict `.strict()` Zod output schemas. Answer keys, rubric criteria/weights, `scorerNotes`, `criterionResults`, held-out prompts/items, embedded JSON/escaped snippets, and secret canaries are blocked fail-closed.
3. **Server-Authoritative Mastery & `T2` Non-Mastery Boundary:** `budds-bridge` never grades assessments locally, never mints mastery, and never upgrades `provenanceBasis` (`T2` exploratory practice cannot satisfy `T0` mastery; guided attempts always carry `awardsMastery: false` and `satisfiesT0Mastery: false`).
4. **Honest Assistance Attribution & Sealed Retention Checks:** Calling `budds_record_hint` before giving a hint keeps `guided` vs. `independent` attribution honest. High-stakes delayed retention checks (`assessmentMode: "sealed_in_app_preferred"`) refuse external hints and submissions, returning a strictly validated `https://budds.app/app/learn/today` deep link.
5. **Two-Step Subject Confirmation & Pinned Weekly Reflows:** `budds_manage_subject` requires a two-step `propose` → `confirm` flow with a server-minted, time-bounded `cnf_*` `confirmationToken`. `budds_reflow_week` `mode: "accept"` pins both `previewRevision` and `weekStartLocalDate` alongside an `idempotencyKey`.
6. **Transport & Credential Hygiene:** `HttpBuddsMcpTransport` enforces `https://` for remote endpoints (permitting `http://` strictly on loopback `127.0.0.1` / `localhost` for local PKCE dev loops), supports dynamic bearer token providers (`getAccessToken` for OS keychain / PKCE refresh), never logs tokens, and keeps all local CLI/Ollama credentials strictly on your machine.
7. **Transparent Provider Policy:** When using Claude with third-party tooling, use an Anthropic Console API key (or connect Budds Remote MCP directly inside Claude’s first-party app) where consumer subscription terms restrict third-party GUI wrapping.

---

## Quickstart

```bash
pnpm install --frozen-lockfile
pnpm check
```

### CLI Commands

```bash
# Inspect bridge configuration and detected local providers
npx budds-bridge status
npx budds-bridge providers

# Validate an open-licensed Learning Track (`budds.track.v1`)
npx budds-bridge validate-track ./examples/tracks/cs-foundations.track.json

# Start the stdio MCP server in deterministic offline mock mode (great for local dev)
npx budds-bridge mcp --mock

# Start the stdio MCP server connected to Budds Cloud
BUDDS_ACCESS_TOKEN="<scoped-oauth-token>" npx budds-bridge mcp
```

### Example MCP Client Configuration (Claude Desktop / Cursor / Codex / ACP)

```json
{
  "mcpServers": {
    "budds": {
      "command": "npx",
      "args": ["-y", "budds-bridge", "mcp"],
      "env": {
        "BUDDS_MCP_URL": "https://mcp.budds.app/v1",
        "BUDDS_ACCESS_TOKEN": "<your-scoped-budds-oauth-token>"
      }
    }
  }
}
```

---

## Frozen `budds.harness-mcp.v1` Tool Surface (8 Tools)

| Tool | Mode | Idempotency | Purpose |
|---|---|---|---|
| `budds_start_day` | Read | N/A | Energy-aware daily briefing (`full_45` / `standard_25` / `minimum_15`), overdue FSRS-7 reviews, priority session, 15-min Minimum Day option, and sealed retention check signal |
| `budds_get_session_context` | Read / Admit | Optional | Admits or resumes a session with objective capability, rights-permitted `T0`/`T1` excerpts (`src_*` aliases), optional `T2` scaffolds (`not source-checked`), prior draft, and bounded Learner Brief |
| `budds_record_hint` | Write | Required | Records `H1_question`–`H4_worked_solution` against `expectedSessionRevision`; fails closed on `sealed_in_app_preferred` sessions |
| `budds_submit_attempt` | Write + Score | Required | Submits learner `response` + `1–5` `confidence` against pinned `expectedSessionRevision` & `expectedAssessmentRevision` (plus optional signed `localLabSummary` on `budds_bridge`); returns disclosure-safe feedback & next FSRS-7 review date |
| `budds_log_misconception` | Write | Required | Appends an advisory Layer 2 tutoring observation (`support_advisory`, `awardsMastery: false`, `mutatesKnowledgeLayer: false`) |
| `budds_save_session_draft` | Write | Required | Saves partial session state (`phase`, `draftText`, `activeStudySeconds`) against `expectedSessionRevision` for seamless `END SESSION` handoff |
| `budds_manage_subject` | Write | Required | Two-step `propose` / `confirm` subject manager (`enroll_proposal`, `pause`, `resume`, `maintenance`, `archive`, `set_priority`) with feasibility preview and parameter-bound `confirmationToken` |
| `budds_reflow_week` | Read / Write | On `accept` | Deterministic weekly schedule reflow: `mode: "preview"` returns diff & `previewRevision`; `mode: "accept"` commits the pinned `previewRevision` and `weekStartLocalDate` |

---

## 4-Lane Conformance Suite

`tests/conformance.test.ts` runs the full 4-lane `budds.harness-mcp.v1` conformance suite (`runFourLaneHarnessConformanceSuite`), driving the real `BuddsMcpStdioServer` over JSON-RPC 2.0 (in both mock and mocked-HTTPS `HttpBuddsMcpTransport` modes) alongside the reference `web_open_weight`, `remote_mcp`, and `byok_openrouter` lanes.

---

## Open Learning Track Standard (`budds.track.v1`)

Community contributors and educators can publish open-licensed syllabi (MIT OCW, OpenStax, MDN, Khan Academy, CS50, Pro Git) as portable JSON DAGs validated by `budds-bridge validate-track`. See [`examples/tracks/cs-foundations.track.json`](./examples/tracks/cs-foundations.track.json).

---

## License

MIT — see [`LICENSE`](./LICENSE).

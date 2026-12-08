# `budds-bridge`

**Open-source local companion, ACP provider bridge, stdio MCP proxy, and Open Learning Track standard (`budds.track.v1`) for the [Budds](https://budds.app) Open Education Harness.**

`budds-bridge` lets learners pair **their own local AI tools and models** (Ollama, OpenAI Codex CLI, Claude CLI, Gemini CLI, OpenCode, or any Agent Client Protocol agent) with Budds’ authoritative learning engine — keeping evidence grounding, honest assistance attribution, server-authoritative mastery scoring, and FSRS-7 spaced repetition intact while keeping local provider credentials strictly on your own machine.

---

## Architecture: The 4-Lane Open Education Harness

```text
                    +---------------------------------------------------+
                    |           Budds Cloud (budds.app)                 |
                    |  Authoritative Mastery Ledger · FSRS-7 Scheduler  |
                    |  Evidence Vault (Folders + OER T0/T1) · Scoring   |
                    +-------------------------+-------------------------+
                                              |
                             Versioned HTTPS + OAuth API
                               (`budds.harness-mcp.v1`)
                                              |
               +------------------------------+------------------------------+
               |                                                             |
               v                                                             v
+----------------------------------+                         +-----------------------------------+
| Remote MCP (Zero-Install)        |                         | `budds-bridge` (This MIT Repo)    |
| https://mcp.budds.app/v1         |                         | Local Companion & Stdio MCP Proxy |
| - ChatGPT Apps / Connectors      |                         | - Spawns / attaches local CLI &   |
| - Claude Remote MCP Connectors   |                         |   ACP agents (codex, ollama, ...) |
| - Web, iOS, Android ready        |                         | - Exposes 8 MCP tools over stdio  |
+----------------------------------+                         | - Validates open `budds.track.v1` |
                                                             +-----------------------------------+
```

## Non-Negotiable Pedagogical & Security Invariants

1. **Learn Standard #20 (Zero Answer-Key or Rubric Leakage):** Every MCP response is strictly checked by `assertNoSealedAssessmentLeak()`. Answer keys, rubric criterion weights, scoring thresholds, and hidden delayed-check item pools never leave Budds Cloud.
2. **Server-Authoritative Mastery:** External models can teach, deliver graduated hints (`H1–H4`), and submit learner responses — they can never self-award `Independent` or `Retained` mastery or override FSRS-7 intervals.
3. **Honest Assistance Attribution:** Calling `budds_record_hint` before giving a hint keeps `Guided` vs. `Independent` mastery honest. Delayed retention checks (`assessmentMode: "sealed_in_app_preferred"`) route back to Budds’ sealed Session Void.
4. **Local Credentials Stay Local:** `budds-bridge` never uploads local CLI auth, API keys, or subscription tokens to Budds Cloud.
5. **Transparent Provider Policy:** When using Claude with third-party tooling, use an Anthropic Console API key (or connect Budds Remote MCP directly inside Claude’s first-party app) where consumer subscription terms restrict third-party GUI wrapping.

---

## Quickstart

```bash
pnpm install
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
        "BUDDS_ACCESS_TOKEN": "YOUR_SCOPED_BUDDS_OAUTH_TOKEN"
      }
    }
  }
}
```

---

## `budds.harness-mcp.v1` Tool Surface (8 Tools)

| Tool | Mode | Purpose |
|---|---|---|
| `budds_start_day` | Read | Energy-aware daily briefing, overdue FSRS-7 reviews, priority session, and 15-min Minimum Day |
| `budds_get_session_context` | Read / Admit | Objective capability, rights-permitted `T0`/`T1` excerpts, prior draft, and bounded Learner Brief |
| `budds_record_hint` | Write | Records `H1–H4` assistance tier against optimistic `sessionRevision` |
| `budds_submit_attempt` | Write + Score | Submits response + 1–5 confidence to Budds’ authoritative scorer; returns disclosure-safe feedback & next review date |
| `budds_log_misconception` | Write | Appends an advisory tutoring observation to the Misconception Register |
| `budds_save_session_draft` | Write | Saves partial session state for seamless `END SESSION` handoff to Budds Web/Mobile |
| `budds_manage_subject` | Write | Proposes or confirms learner-approved subject changes with feasibility impact preview (`confirmationToken` required) |
| `budds_reflow_week` | Read / Write | Previews (`mode: "preview"`) or commits (`mode: "accept"`) deterministic missed-session weekly schedule reflows |

---

## Open Learning Track Standard (`budds.track.v1`)

Community contributors and educators can publish open-licensed syllabi (MIT OCW, OpenStax, MDN, Khan Academy, CS50, Pro Git) as portable JSON DAGs validated by `budds-bridge validate-track`. See [`examples/tracks/cs-foundations.track.json`](./examples/tracks/cs-foundations.track.json).

---

## License

MIT — see [`LICENSE`](./LICENSE).

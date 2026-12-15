#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import {
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_MCP_TOOLS,
  BUDDS_REMOTE_MCP_ENDPOINT_URL,
} from './contracts/mcp-v1.js'
import { validateBuddsTrackV1 } from './contracts/track-v1.js'
import { BRIDGE_SERVER_VERSION, BuddsMcpStdioServer } from './mcp/stdio-server.js'
import {
  HttpBuddsMcpTransport,
  MockBuddsMcpTransport,
  sanitizeBuddsMcpEndpointForDisplay,
} from './mcp/transport.js'
import { detectLocalProviders } from './providers/registry.js'

const DEFAULT_MCP_URL = BUDDS_REMOTE_MCP_ENDPOINT_URL

function printHelp(): void {
  console.log(`budds-bridge v${BRIDGE_SERVER_VERSION} — Open Education Harness Local Companion & MCP Proxy

Usage:
  budds-bridge status                       Show bridge config, contract version, and local providers
  budds-bridge providers [--json]           Detect locally installed ACP/CLI/Ollama providers
  budds-bridge mcp [--mock]                 Start the stdio MCP server (${BUDDS_HARNESS_MCP_CONTRACT_VERSION})
  budds-bridge validate-track <file.json>   Validate a budds.track.v1 open Learning Track file
  budds-bridge --help | --version           Show help or version

Environment Variables (HTTP MCP mode):
  BUDDS_MCP_URL        Budds Cloud Remote MCP base URL (default: ${DEFAULT_MCP_URL})
  BUDDS_ACCESS_TOKEN   Scoped OAuth access token for Budds Cloud (never logged)
  BUDDS_ACP_COMMAND    Optional custom ACP-compliant local agent command
  OLLAMA_HOST          Optional Ollama endpoint (default: http://127.0.0.1:11434)`)
}

async function runCli(argv: string[]): Promise<number> {
  const [command, ...rest] = argv

  if (!command || command === '--help' || command === '-h' || command === 'help') {
    printHelp()
    return 0
  }

  if (command === '--version' || command === '-v') {
    console.log(BRIDGE_SERVER_VERSION)
    return 0
  }

  if (command === 'providers') {
    const asJson = rest.includes('--json')
    const providers = await detectLocalProviders()
    if (asJson) {
      console.log(JSON.stringify({ contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION, providers }, null, 2))
      return 0
    }
    console.log('Detected Local Providers (Lane 2 — Credentials Stay Local):\n')
    for (const provider of providers) {
      const badge = provider.available ? '[AVAILABLE]' : '[not found]'
      console.log(`  ${badge.padEnd(12)} ${provider.displayName} (${provider.id})`)
      if (provider.note) console.log(`               ${provider.note}`)
      if (provider.models && provider.models.length > 0) {
        console.log(`               Models: ${provider.models.slice(0, 6).join(', ')}`)
      }
      console.log(`               ToS/Policy: ${provider.tosGuidance}\n`)
    }
    return 0
  }

  if (command === 'status') {
    const endpoint = sanitizeBuddsMcpEndpointForDisplay(process.env.BUDDS_MCP_URL ?? DEFAULT_MCP_URL)
    const hasToken = Boolean(process.env.BUDDS_ACCESS_TOKEN?.trim())
    const providers = await detectLocalProviders()
    const available = providers.filter(p => p.available).map(p => p.id)
    console.log(`budds-bridge v${BRIDGE_SERVER_VERSION}`)
    console.log(`Contract:    ${BUDDS_HARNESS_MCP_CONTRACT_VERSION} (${BUDDS_MCP_TOOLS.length} tools)`)
    console.log(`Endpoint:    ${endpoint}`)
    console.log(`Cloud Auth:  ${hasToken ? 'configured (BUDDS_ACCESS_TOKEN present)' : 'not configured (use --mock for offline testing)'}`)
    console.log(`Providers:   ${available.length > 0 ? available.join(', ') : 'none detected locally'}`)
    return 0
  }

  if (command === 'validate-track') {
    const fileArg = rest[0]
    if (!fileArg) {
      console.error('Error: missing track file path. Usage: budds-bridge validate-track <file.json>')
      return 1
    }
    const resolved = path.resolve(fileArg)
    let raw: unknown
    try {
      raw = JSON.parse(fs.readFileSync(resolved, 'utf8'))
    }
    catch (error) {
      console.error(`Failed to read/parse JSON at ${resolved}: ${error instanceof Error ? error.message : String(error)}`)
      return 1
    }

    const result = validateBuddsTrackV1(raw)
    if (!result.valid) {
      console.error(`INVALID budds.track.v1 (${result.errors.length} error(s)):`)
      for (const err of result.errors) console.error(`  - ${err}`)
      return 1
    }

    console.log(`VALID budds.track.v1: ${result.track!.title} (${result.track!.slug})`)
    console.log(`  License:     ${result.track!.license}`)
    console.log(`  Sources:     ${result.stats!.sourceCount}`)
    console.log(`  Milestones:  ${result.stats!.milestoneCount}`)
    console.log(`  Objectives:  ${result.stats!.objectiveCount} (${result.stats!.totalObjectiveMinutes} min total)`)
    console.log(`  DAG Order:   ${result.stats!.topologicalOrder.join(' -> ')}`)
    return 0
  }

  if (command === 'mcp') {
    const useMock = rest.includes('--mock')
    const endpointUrl = process.env.BUDDS_MCP_URL ?? DEFAULT_MCP_URL
    const accessToken = process.env.BUDDS_ACCESS_TOKEN?.trim()

    if (!useMock && !accessToken) {
      console.error('Error: BUDDS_ACCESS_TOKEN is not set. Provide BUDDS_ACCESS_TOKEN for Budds Cloud HTTPS mode, or run `budds-bridge mcp --mock` for local offline mode.')
      return 1
    }

    const transport = useMock
      ? new MockBuddsMcpTransport()
      : new HttpBuddsMcpTransport({ endpointUrl, accessToken: accessToken! })

    const server = new BuddsMcpStdioServer(transport)
    // Keep stdout strictly clean for JSON-RPC frames; log diagnostics only to stderr
    console.error(`[budds-bridge] MCP stdio server ready (${BUDDS_HARNESS_MCP_CONTRACT_VERSION}, lane=${transport.lane}, mode=${transport.mode})`)
    server.startStdio()
    return 0
  }

  console.error(`Unknown command: ${command}\nRun \`budds-bridge --help\` for usage.`)
  return 1
}

runCli(process.argv.slice(2)).then((code) => {
  if (code !== 0) process.exit(code)
}).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})

import readline from 'node:readline'
import {
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_MCP_TOOLS,
  BUDDS_MCP_TOOL_MAP,
  SealedAssessmentLeakError,
  assertNoSealedAssessmentLeak,
  type BuddsMcpToolName,
} from '../contracts/mcp-v1.js'
import type { BuddsMcpTransport } from './transport.js'

export const MCP_PROTOCOL_VERSION = '2024-11-05'
export const BRIDGE_SERVER_NAME = 'budds-bridge'
export const BRIDGE_SERVER_VERSION = '0.1.0'

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: {
    code: number
    message: string
    data?: unknown
  }
}

export class BuddsMcpStdioServer {
  private readonly transport: BuddsMcpTransport

  constructor(transport: BuddsMcpTransport) {
    this.transport = transport
  }

  async handleMessage(message: unknown): Promise<JsonRpcResponse | null> {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request object' },
      }
    }

    const req = message as Partial<JsonRpcRequest>
    const hasId = req.id !== undefined
    const id = req.id ?? null

    if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 envelope' },
      }
    }

    // Notifications carry no `id` and expect no response
    if (!hasId && req.method.startsWith('notifications/')) {
      return null
    }

    try {
      switch (req.method) {
        case 'initialize':
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: MCP_PROTOCOL_VERSION,
              capabilities: { tools: {} },
              serverInfo: {
                name: BRIDGE_SERVER_NAME,
                version: BRIDGE_SERVER_VERSION,
                contractVersion: BUDDS_HARNESS_MCP_CONTRACT_VERSION,
                transportMode: this.transport.mode,
              },
            },
          }

        case 'ping':
          return { jsonrpc: '2.0', id, result: {} }

        case 'tools/list':
          return {
            jsonrpc: '2.0',
            id,
            result: {
              tools: BUDDS_MCP_TOOLS.map(tool => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.jsonInputSchema,
              })),
            },
          }

        case 'tools/call': {
          const params = req.params ?? {}
          const toolName = params.name
          const rawArgs = (params.arguments ?? {}) as Record<string, unknown>

          if (typeof toolName !== 'string' || !BUDDS_MCP_TOOL_MAP.has(toolName as BuddsMcpToolName)) {
            return {
              jsonrpc: '2.0',
              id,
              error: { code: -32602, message: `Unknown tool: ${String(toolName)}` },
            }
          }

          const output = await this.transport.callTool(toolName as BuddsMcpToolName, rawArgs)
          assertNoSealedAssessmentLeak(output)

          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(output, null, 2),
                },
              ],
              structuredContent: output,
              isError: false,
            },
          }
        }

        default:
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Method not found: ${req.method}` },
          }
      }
    } catch (error) {
      if (error instanceof SealedAssessmentLeakError) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32001,
            message: error.message,
            data: { standard: 'Learn Standard #20', leakedPaths: error.leakedPaths },
          },
        }
      }
      const messageText = error instanceof Error ? error.message : String(error)
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: messageText }],
          isError: true,
        },
      }
    }
  }

  startStdio(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): void {
    const rl = readline.createInterface({ input, crlfDelay: Infinity })
    rl.on('line', async (line) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        const parseErr: JsonRpcResponse = {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: expected newline-delimited JSON-RPC 2.0 message' },
        }
        output.write(`${JSON.stringify(parseErr)}\n`)
        return
      }
      const response = await this.handleMessage(parsed)
      if (response !== null) {
        output.write(`${JSON.stringify(response)}\n`)
      }
    })
  }
}

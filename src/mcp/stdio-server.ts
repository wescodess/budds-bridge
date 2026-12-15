import readline from 'node:readline'
import {
  BUDDS_HARNESS_MCP_CONTRACT_VERSION,
  BUDDS_MCP_TOOLS,
  BUDDS_MCP_TOOL_MAP,
  BuddsHarnessContractError,
  SealedAssessmentLeakError,
  validateHarnessMcpToolInput,
  validateHarnessMcpToolOutput,
  validateLearnStandard20OutputIsolation,
  type BuddsHarnessMcpToolName,
} from '../contracts/mcp-v1.js'
import {
  BuddsTransportError,
  type BuddsMcpCallContext,
  type BuddsMcpTransport,
} from './transport.js'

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

export interface BuddsMcpStdioServerOptions {
  /** Optional Learn Standard #20 secret canaries enforced fail-closed at the stdio boundary. */
  canaries?: readonly string[]
}

export class BuddsMcpStdioServer {
  private readonly transport: BuddsMcpTransport
  private readonly canaries?: readonly string[]

  constructor(transport: BuddsMcpTransport, options: BuddsMcpStdioServerOptions = {}) {
    this.transport = transport
    this.canaries = options.canaries
  }

  async handleMessage(
    message: unknown,
    context?: BuddsMcpCallContext,
  ): Promise<JsonRpcResponse | null> {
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
                lane: this.transport.lane,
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
          const rawArgs = params.arguments ?? {}

          if (typeof toolName !== 'string' || !BUDDS_MCP_TOOL_MAP.has(toolName as BuddsHarnessMcpToolName)) {
            return {
              jsonrpc: '2.0',
              id,
              error: { code: -32602, message: `Unknown tool: ${String(toolName)}` },
            }
          }

          if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
            return this.formatToolError(id, {
              code: 'invalid_input',
              message: `${toolName} arguments must be a JSON object`,
              retryable: false,
            })
          }

          const canonicalTool = toolName as BuddsHarnessMcpToolName

          // Fail-closed pre-dispatch validation (Learn Standard #12 + strict frozen input schema)
          const validatedInput = validateHarnessMcpToolInput(canonicalTool, rawArgs)
          if (!validatedInput.ok) {
            if (validatedInput.error.code === 'forbidden_identity_field') {
              return {
                jsonrpc: '2.0',
                id,
                error: {
                  code: -32002,
                  message: validatedInput.error.message,
                  data: {
                    standard: 'Learn Standard #12',
                    code: validatedInput.error.code,
                    retryable: false,
                  },
                },
              }
            }
            return this.formatToolError(id, validatedInput.error)
          }

          const rawOutput = await this.transport.callTool(
            canonicalTool,
            validatedInput.data as Record<string, unknown>,
            context,
          )

          // Fail-closed post-response Learn Standard #20 isolation & frozen output contract check
          const isolation = validateLearnStandard20OutputIsolation(rawOutput, { canaries: this.canaries })
          if (!isolation.ok) {
            throw new SealedAssessmentLeakError(isolation.violations)
          }

          const validatedOutput = validateHarnessMcpToolOutput(canonicalTool, rawOutput, { canaries: this.canaries })
          if (!validatedOutput.ok) {
            return this.formatToolError(id, validatedOutput.error)
          }

          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(validatedOutput.data, null, 2),
                },
              ],
              structuredContent: validatedOutput.data,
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
    }
    catch (error) {
      if (error instanceof SealedAssessmentLeakError) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32001,
            message: error.message,
            data: {
              standard: 'Learn Standard #20',
              code: error.code,
              leakedPaths: error.leakedPaths,
              retryable: false,
            },
          },
        }
      }
      if (error instanceof BuddsHarnessContractError) {
        if (error.code === 'forbidden_identity_field') {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32002,
              message: error.message,
              data: {
                standard: 'Learn Standard #12',
                code: error.code,
                retryable: false,
              },
            },
          }
        }
        return this.formatToolError(id, error.contractError)
      }
      if (error instanceof BuddsTransportError) {
        return this.formatToolError(id, {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
          ...(error.status !== undefined ? { status: error.status } : {}),
          ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
        })
      }
      const messageText = error instanceof Error ? error.message : String(error)
      return this.formatToolError(id, {
        code: 'upstream_error',
        message: messageText,
        retryable: false,
      })
    }
  }

  private formatToolError(
    id: string | number | null,
    error: {
      code: string
      message: string
      retryable: boolean
      status?: number
      retryAfterSeconds?: number
    },
  ): JsonRpcResponse {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: error.message }],
        structuredContent: { error },
        isError: true,
      },
    }
  }

  startStdio(
    input: NodeJS.ReadableStream = process.stdin,
    output: NodeJS.WritableStream = process.stdout,
  ): readline.Interface {
    const rl = readline.createInterface({ input, crlfDelay: Infinity })
    let queue: Promise<void> = Promise.resolve()

    rl.on('line', (line) => {
      queue = queue.then(async () => {
        const trimmed = line.trim()
        if (!trimmed) return
        let parsed: unknown
        try {
          parsed = JSON.parse(trimmed)
        }
        catch {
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
    })

    return rl
  }
}

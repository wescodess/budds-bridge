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
export const DEFAULT_MAX_STDIO_MESSAGE_BYTES = 512 * 1024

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
  /** Maximum allowed byte size for a single newline-delimited JSON-RPC frame (default: 512 KiB). */
  maxMessageBytes?: number
}

export interface BuddsMcpStdioHandle {
  close(): void
  readonly closed: Promise<void>
}

export class BuddsMcpStdioServer {
  private readonly transport: BuddsMcpTransport
  private readonly canaries?: readonly string[]
  private readonly maxMessageBytes: number

  constructor(transport: BuddsMcpTransport, options: BuddsMcpStdioServerOptions = {}) {
    if (
      options.maxMessageBytes !== undefined
      && (!Number.isInteger(options.maxMessageBytes) || options.maxMessageBytes <= 0)
    ) {
      throw new RangeError('maxMessageBytes must be a positive integer')
    }
    this.transport = transport
    this.canaries = options.canaries
    this.maxMessageBytes = options.maxMessageBytes ?? DEFAULT_MAX_STDIO_MESSAGE_BYTES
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
          if (params === null || typeof params !== 'object' || Array.isArray(params)) {
            return {
              jsonrpc: '2.0',
              id,
              error: { code: -32602, message: 'Invalid params: expected JSON object' },
            }
          }
          const toolName = params.name
          const rawArgs = params.arguments === undefined ? {} : params.arguments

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
        return this.formatSealedAssessmentLeakError(id, error)
      }
      if (error instanceof BuddsHarnessContractError) {
        const isolation = validateLearnStandard20OutputIsolation(error.contractError, { canaries: this.canaries })
        if (!isolation.ok) {
          return this.formatSealedAssessmentLeakError(id, new SealedAssessmentLeakError(isolation.violations))
        }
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
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: 'Internal server error',
        },
      }
    }
  }

  private formatSealedAssessmentLeakError(
    id: string | number | null,
    error: SealedAssessmentLeakError,
  ): JsonRpcResponse {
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
  ): BuddsMcpStdioHandle {
    let chunks: Buffer[] = []
    let bufferedBytes = 0
    let discardingOversized = false
    let isClosed = false
    let inputEnded = false
    let outputClosed = false
    let outputEventTerminated = false
    let awaitingOutputErrorEvent = false
    let closedResolved = false
    let pendingCount = 0
    let inFlightOutputWrites = 0
    let pendingErrorCleanupTimer: ReturnType<typeof setImmediate> | null = null
    let queue: Promise<void> = Promise.resolve()
    let cancelActiveWrite: (() => void) | null = null

    let resolveClosed!: () => void
    const closed = new Promise<void>((resolve) => {
      resolveClosed = resolve
    })

    const isOutputUnavailable = (): boolean => {
      if (outputClosed) return true
      const writable = output as NodeJS.WritableStream & {
        destroyed?: boolean
        writableEnded?: boolean
        writableFinished?: boolean
        errored?: Error | null
      }
      return Boolean(
        !output.writable
        || writable.destroyed
        || writable.writableEnded
        || writable.writableFinished
        || writable.errored,
      )
    }

    const cleanupInputListeners = (): void => {
      input.removeListener('data', onData)
      input.removeListener('end', onEnd)
      input.removeListener('error', onError)
      input.removeListener('close', onClose)
    }

    const cleanupOutputListeners = (): void => {
      if (pendingErrorCleanupTimer) {
        clearImmediate(pendingErrorCleanupTimer)
        pendingErrorCleanupTimer = null
      }
      output.removeListener('error', onOutputError)
      output.removeListener('close', onOutputClose)
    }

    const maybeCleanupOutputListeners = (): void => {
      if (!closedResolved) return
      if (!outputEventTerminated && (inFlightOutputWrites > 0 || awaitingOutputErrorEvent)) return
      cleanupOutputListeners()
    }

    const finalizeClosed = (): void => {
      if (closedResolved) return
      closedResolved = true
      cleanupInputListeners()
      maybeCleanupOutputListeners()
      resolveClosed()
    }

    const scheduleClose = (): void => {
      void queue.finally(() => {
        finalizeClosed()
      })
    }

    const handleOutputTerminated = (): void => {
      outputClosed = true
      isClosed = true
      chunks = []
      bufferedBytes = 0
      discardingOversized = false
      cleanupInputListeners()
      input.pause()
      cancelActiveWrite?.()
      if (!closedResolved) {
        scheduleClose()
      }
    }

    const writeResponse = async (response: JsonRpcResponse): Promise<void> => {
      if (isClosed || isOutputUnavailable()) {
        if (!isClosed) {
          handleOutputTerminated()
        }
        return
      }

      const line = `${JSON.stringify(response)}\n`

      await new Promise<void>((resolve, reject) => {
        let settled = false
        let writeReturned = false
        let writeDone = false
        let needsDrain = false
        let drained = false

        const cleanup = (): void => {
          output.removeListener('drain', onDrain)
          output.removeListener('error', onWriteError)
          output.removeListener('close', onWriteClose)
          if (cancelActiveWrite === cancel) {
            cancelActiveWrite = null
          }
        }

        const settle = (err?: Error | null): void => {
          if (settled) return
          settled = true
          cleanup()
          if (err) {
            reject(err)
          }
          else {
            resolve()
          }
        }

        const maybeComplete = (): void => {
          if (writeReturned && writeDone && (!needsDrain || drained)) {
            settle()
          }
        }

        const onDrain = (): void => {
          drained = true
          maybeComplete()
        }

        const onWriteError = (): void => {
          settle()
        }

        const onWriteClose = (): void => {
          settle()
        }

        const cancel = (): void => {
          settle()
        }

        cancelActiveWrite = cancel
        output.once('drain', onDrain)
        output.once('error', onWriteError)
        output.once('close', onWriteClose)

        let writeCallbackSettled = false
        inFlightOutputWrites += 1

        let ok: boolean
        try {
          ok = output.write(line, 'utf8', (err?: Error | null) => {
            if (!writeCallbackSettled) {
              writeCallbackSettled = true
              inFlightOutputWrites = Math.max(0, inFlightOutputWrites - 1)
            }
            writeDone = true
            if (err) {
              if (!outputEventTerminated) {
                awaitingOutputErrorEvent = true
                // A Writable can defer 'error' and 'close' until async _destroy completes.
                // Only fall back to timed cleanup for outputs without a stream lifecycle.
                const hasStreamLifecycle = 'destroy' in output || 'destroyed' in output || 'closed' in output
                if (!hasStreamLifecycle && !pendingErrorCleanupTimer) {
                  pendingErrorCleanupTimer = setImmediate(() => {
                    pendingErrorCleanupTimer = null
                    awaitingOutputErrorEvent = false
                    maybeCleanupOutputListeners()
                  })
                  pendingErrorCleanupTimer.unref?.()
                }
              }
              handleOutputTerminated()
              settle(err)
              maybeCleanupOutputListeners()
              return
            }
            maybeComplete()
            maybeCleanupOutputListeners()
          })
        }
        catch (err) {
          if (!writeCallbackSettled) {
            writeCallbackSettled = true
            inFlightOutputWrites = Math.max(0, inFlightOutputWrites - 1)
          }
          settle(err instanceof Error ? err : new Error(String(err)))
          maybeCleanupOutputListeners()
          return
        }

        writeReturned = true
        if (!ok) {
          needsDrain = true
        }
        maybeComplete()
      })
    }

    const enqueue = (task: () => Promise<void>): void => {
      pendingCount += 1
      if (!isClosed && !inputEnded) {
        input.pause()
      }
      queue = queue
        .then(async () => {
          if (isClosed || outputClosed) return
          await task()
        })
        .catch(() => {
          // Guard the serialized promise chain so a transient write or handler fault
          // never triggers an unhandledRejection or poisons subsequent frames.
        })
        .finally(() => {
          pendingCount -= 1
          if (pendingCount === 0 && !isClosed && !inputEnded && !outputClosed) {
            input.resume()
          }
        })
    }

    const enqueueOversizedError = (): void => {
      enqueue(async () => {
        await writeResponse({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: `Invalid Request: JSON-RPC message exceeded maximum size of ${this.maxMessageBytes} bytes`,
          },
        })
      })
    }

    const enqueueLine = (line: string): void => {
      enqueue(async () => {
        const trimmed = line.trim()
        if (!trimmed) return
        let parsed: unknown
        try {
          parsed = JSON.parse(trimmed)
        }
        catch {
          await writeResponse({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error: expected newline-delimited JSON-RPC 2.0 message' },
          })
          return
        }
        let response: JsonRpcResponse | null
        try {
          response = await this.handleMessage(parsed)
        }
        catch {
          const rawId = (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'id' in parsed)
            ? (parsed as { id?: unknown }).id
            : null
          const safeId = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null
          response = {
            jsonrpc: '2.0',
            id: safeId,
            error: { code: -32603, message: 'Internal server error' },
          }
        }
        if (response !== null) {
          await writeResponse(response)
        }
      })
    }

    const onData = (rawChunk: Buffer | string): void => {
      if (isClosed || outputClosed) return
      const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(String(rawChunk), 'utf8')
      let offset = 0

      while (offset < buf.length) {
        const nlIdx = buf.indexOf(0x0a, offset)
        if (nlIdx !== -1) {
          const rawSegment = buf.subarray(offset, nlIdx)
          offset = nlIdx + 1

          if (discardingOversized) {
            discardingOversized = false
            continue
          }

          const segment = rawSegment.length > 0 && rawSegment[rawSegment.length - 1] === 0x0d
            ? rawSegment.subarray(0, rawSegment.length - 1)
            : rawSegment

          if (bufferedBytes + segment.length > this.maxMessageBytes) {
            chunks = []
            bufferedBytes = 0
            enqueueOversizedError()
            continue
          }

          if (segment.length > 0) {
            chunks.push(Buffer.from(segment))
            bufferedBytes += segment.length
          }
          const line = bufferedBytes > 0 ? Buffer.concat(chunks, bufferedBytes).toString('utf8') : ''
          chunks = []
          bufferedBytes = 0
          enqueueLine(line)
        }
        else {
          const remaining = buf.subarray(offset)
          offset = buf.length

          if (discardingOversized) {
            continue
          }

          if (bufferedBytes + remaining.length > this.maxMessageBytes) {
            chunks = []
            bufferedBytes = 0
            discardingOversized = true
            enqueueOversizedError()
            continue
          }

          chunks.push(Buffer.from(remaining))
          bufferedBytes += remaining.length
        }
      }
    }

    const onEnd = (): void => {
      if (inputEnded) return
      inputEnded = true
      if (!isClosed && !outputClosed && !discardingOversized && bufferedBytes > 0) {
        const line = Buffer.concat(chunks, bufferedBytes).toString('utf8')
        chunks = []
        bufferedBytes = 0
        enqueueLine(line)
      }
      else {
        chunks = []
        bufferedBytes = 0
        discardingOversized = false
      }
      cleanupInputListeners()
      scheduleClose()
    }

    const onError = (): void => {
      if (inputEnded) return
      inputEnded = true
      chunks = []
      bufferedBytes = 0
      discardingOversized = false
      cleanupInputListeners()
      scheduleClose()
    }

    const onClose = (): void => {
      if (inputEnded) return
      inputEnded = true
      chunks = []
      bufferedBytes = 0
      discardingOversized = false
      cleanupInputListeners()
      scheduleClose()
    }

    const handleOutputStreamEvent = (): void => {
      outputEventTerminated = true
      awaitingOutputErrorEvent = false
      inFlightOutputWrites = 0
      if (pendingErrorCleanupTimer) {
        clearImmediate(pendingErrorCleanupTimer)
        pendingErrorCleanupTimer = null
      }
      handleOutputTerminated()
      maybeCleanupOutputListeners()
    }

    const onOutputError = (): void => {
      handleOutputStreamEvent()
    }

    const onOutputClose = (): void => {
      handleOutputStreamEvent()
    }

    output.on('error', onOutputError)
    output.on('close', onOutputClose)
    input.on('data', onData)
    input.on('end', onEnd)
    input.on('error', onError)
    input.on('close', onClose)
    input.resume()

    return {
      close: () => {
        if (isClosed) return
        isClosed = true
        chunks = []
        bufferedBytes = 0
        discardingOversized = false
        cleanupInputListeners()
        input.pause()
        cancelActiveWrite?.()
        if (pendingCount === 0) {
          finalizeClosed()
        }
        else {
          scheduleClose()
        }
      },
      closed,
    }
  }
}

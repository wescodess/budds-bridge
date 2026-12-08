import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export type LocalProviderId = 'acp' | 'codex' | 'claude' | 'gemini' | 'opencode' | 'ollama'

export interface LocalProviderDescriptor {
  id: LocalProviderId
  displayName: string
  protocol: 'acp' | 'cli' | 'http-local'
  binary?: string
  defaultEndpoint?: string
  credentialPolicy: string
  tosGuidance: string
}

export interface DetectedLocalProvider extends LocalProviderDescriptor {
  available: boolean
  resolvedPath?: string
  models?: string[]
  note?: string
}

export const LOCAL_PROVIDER_REGISTRY: readonly LocalProviderDescriptor[] = [
  {
    id: 'acp',
    displayName: 'Agent Client Protocol (ACP)',
    protocol: 'acp',
    credentialPolicy: 'Managed locally by the learner’s ACP-compatible agent. Never uploaded to Budds Cloud.',
    tosGuidance: 'Open interoperability protocol; works with any ACP-compliant local agent.',
  },
  {
    id: 'codex',
    displayName: 'OpenAI Codex CLI',
    protocol: 'cli',
    binary: 'codex',
    credentialPolicy: 'Uses your local Codex CLI authentication on your machine. Credentials stay local.',
    tosGuidance: 'Runs the official local Codex CLI binary with Budds MCP injected over stdio.',
  },
  {
    id: 'claude',
    displayName: 'Claude CLI',
    protocol: 'cli',
    binary: 'claude',
    credentialPolicy: 'Uses local Claude CLI auth or ANTHROPIC_API_KEY locally. Credentials stay local.',
    tosGuidance: 'Use an Anthropic Console API key (or Budds Remote MCP inside Claude’s first-party app) where consumer subscription terms restrict third-party GUI wrapping.',
  },
  {
    id: 'gemini',
    displayName: 'Gemini CLI',
    protocol: 'cli',
    binary: 'gemini',
    credentialPolicy: 'Uses your local Gemini CLI authentication on your machine. Credentials stay local.',
    tosGuidance: 'Runs the official local Gemini CLI binary with Budds MCP attached over stdio.',
  },
  {
    id: 'opencode',
    displayName: 'OpenCode CLI',
    protocol: 'cli',
    binary: 'opencode',
    credentialPolicy: 'Uses your locally configured OpenCode provider keys. Credentials stay local.',
    tosGuidance: 'Open-source local coding & study agent supporting OpenRouter, Ollama, and BYOK.',
  },
  {
    id: 'ollama',
    displayName: 'Ollama (Local Open-Weight Models)',
    protocol: 'http-local',
    binary: 'ollama',
    defaultEndpoint: 'http://127.0.0.1:11434',
    credentialPolicy: '100% local inference — zero external API keys or subscription required.',
    tosGuidance: 'Runs open-weight models locally (e.g., Qwen3, DeepSeek, Llama, Mistral) at $0 inference cost.',
  },
] as const

export interface ProviderDetectionHooks {
  whichBinary?: (binary: string) => Promise<string | null>
  probeOllama?: (endpoint: string) => Promise<{ reachable: boolean; models: string[] }>
  acpCommand?: string | null
}

async function defaultWhichBinary(binary: string): Promise<string | null> {
  const cmd = process.platform === 'win32' ? 'where' : 'which'
  try {
    const { stdout } = await execFileAsync(cmd, [binary], { timeout: 2_000 })
    const first = stdout.trim().split(/\r?\n/)[0]?.trim()
    return first ? first : null
  } catch {
    return null
  }
}

async function defaultProbeOllama(endpoint: string): Promise<{ reachable: boolean; models: string[] }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1_500)
  try {
    const res = await fetch(`${endpoint.replace(/\/$/, '')}/api/tags`, { signal: controller.signal })
    if (!res.ok) return { reachable: false, models: [] }
    const data = await res.json() as { models?: Array<{ name?: string }> }
    const models = (data.models ?? [])
      .map(item => item.name)
      .filter((name): name is string => typeof name === 'string' && name.length > 0)
    return { reachable: true, models }
  } catch {
    return { reachable: false, models: [] }
  } finally {
    clearTimeout(timer)
  }
}

export async function detectLocalProviders(hooks: ProviderDetectionHooks = {}): Promise<DetectedLocalProvider[]> {
  const whichBinary = hooks.whichBinary ?? defaultWhichBinary
  const probeOllama = hooks.probeOllama ?? defaultProbeOllama
  const acpCommand = hooks.acpCommand ?? process.env.BUDDS_ACP_COMMAND ?? null
  const ollamaEndpoint = process.env.OLLAMA_HOST ?? 'http://127.0.0.1:11434'

  return Promise.all(
    LOCAL_PROVIDER_REGISTRY.map(async (descriptor): Promise<DetectedLocalProvider> => {
      if (descriptor.id === 'acp') {
        return {
          ...descriptor,
          available: Boolean(acpCommand),
          resolvedPath: acpCommand ?? undefined,
          note: acpCommand
            ? `Configured via BUDDS_ACP_COMMAND (${acpCommand})`
            : 'Set BUDDS_ACP_COMMAND to connect any custom ACP-compliant agent',
        }
      }

      if (descriptor.id === 'ollama') {
        const [binPath, probe] = await Promise.all([
          whichBinary('ollama'),
          probeOllama(ollamaEndpoint),
        ])
        return {
          ...descriptor,
          defaultEndpoint: ollamaEndpoint,
          available: probe.reachable,
          resolvedPath: binPath ?? undefined,
          models: probe.models,
          note: probe.reachable
            ? `${probe.models.length} local model(s) loaded at ${ollamaEndpoint}`
            : binPath
              ? `ollama binary found at ${binPath}, daemon not currently listening on ${ollamaEndpoint}`
              : 'Ollama not installed',
        }
      }

      const binPath = descriptor.binary ? await whichBinary(descriptor.binary) : null
      return {
        ...descriptor,
        available: Boolean(binPath),
        resolvedPath: binPath ?? undefined,
        note: binPath ? `Detected at ${binPath}` : `${descriptor.binary} CLI not found on PATH`,
      }
    }),
  )
}

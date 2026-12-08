import { describe, expect, it } from 'vitest'
import { LOCAL_PROVIDER_REGISTRY, detectLocalProviders } from '../src/providers/registry.js'

describe('local provider detection registry', () => {
  it('registers ACP, Codex, Claude, Gemini, OpenCode, and Ollama with explicit ToS guidance', () => {
    expect(LOCAL_PROVIDER_REGISTRY.map(p => p.id)).toEqual([
      'acp',
      'codex',
      'claude',
      'gemini',
      'opencode',
      'ollama',
    ])
    const claude = LOCAL_PROVIDER_REGISTRY.find(p => p.id === 'claude')!
    expect(claude.tosGuidance).toMatch(/API key/i)
  })

  it('detects available binaries, custom ACP command, and running Ollama models deterministically', async () => {
    const detected = await detectLocalProviders({
      acpCommand: 'my-acp-agent --stdio',
      whichBinary: async (bin) => (bin === 'codex' || bin === 'ollama' ? `/usr/local/bin/${bin}` : null),
      probeOllama: async () => ({ reachable: true, models: ['qwen3:32b', 'deepseek-r1:14b'] }),
    })

    const byId = Object.fromEntries(detected.map(p => [p.id, p]))
    expect(byId.acp?.available).toBe(true)
    expect(byId.codex?.available).toBe(true)
    expect(byId.claude?.available).toBe(false)
    expect(byId.ollama?.available).toBe(true)
    expect(byId.ollama?.models).toEqual(['qwen3:32b', 'deepseek-r1:14b'])
  })
})

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { validateBuddsTrackV1 } from '../src/contracts/track-v1.js'

function loadExampleTrack(): Record<string, unknown> {
  const file = path.resolve(process.cwd(), 'examples/tracks/cs-foundations.track.json')
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
}

describe('budds.track.v1 schema & DAG validator', () => {
  it('accepts the bundled open CS Foundations track and returns topological order', () => {
    const result = validateBuddsTrackV1(loadExampleTrack())
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.stats?.milestoneCount).toBe(3)
    expect(result.stats?.objectiveCount).toBe(6)
    const order = result.stats!.topologicalOrder
    expect(order.indexOf('event-loop-microtasks')).toBeLessThan(order.indexOf('promise-error-propagation'))
    expect(order.indexOf('http-cache-freshness')).toBeLessThan(order.indexOf('http-etag-revalidation'))
  })

  it('rejects circular prerequisite dependencies in the objective DAG', () => {
    const track = loadExampleTrack() as { objectives: Array<{ key: string; prerequisiteObjectiveKeys: string[] }> }
    track.objectives[0]!.prerequisiteObjectiveKeys = ['promise-error-propagation']
    const result = validateBuddsTrackV1(track)
    expect(result.valid).toBe(false)
    expect(result.errors.some(err => err.includes('cycle'))).toBe(true)
  })

  it('rejects unknown sourceIds and non-HTTPS source URLs', () => {
    const track = loadExampleTrack() as {
      sources: Array<{ url: string }>
      objectives: Array<{ sourceIds: string[] }>
    }
    track.sources[0]!.url = 'http://insecure.example.com/notes'
    track.objectives[0]!.sourceIds = ['src-nonexistent']
    const result = validateBuddsTrackV1(track)
    expect(result.valid).toBe(false)
    expect(result.errors.some(err => err.includes('https://'))).toBe(true)
  })
})

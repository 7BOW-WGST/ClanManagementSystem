import { describe, expect, test } from 'bun:test'
import { loadConfig, type StatusConfig } from './config'
import { openStatusDatabase } from './db'
import { pollStatusOnce } from './poller'
import type { SquadronSnapshot } from './sources'
import type { SquadronTarget } from './squadrons'

async function testConfig(): Promise<StatusConfig> {
  return {
    ...(await loadConfig({ dbPath: ':memory:', eventsPath: '' })),
    requestDelayMs: 0,
  }
}

function snapshot(target: SquadronTarget, source: 'thunderapi' | 'public'): SquadronSnapshot {
  return {
    code: target.code,
    clanId: target.id,
    name: target.name,
    tag: target.code,
    status: 'active',
    memberCount: 1,
    mlimit: 128,
    rating: 30000,
    activity: 360,
    activityCurrent: 360,
    leaderboardPos: 79,
    battles: 100,
    wins: 50,
    akills: 10,
    gkills: 20,
    deaths: 5,
    ftime: 1000,
    seasonId: 1,
    source,
    members: [
      {
        memberKey: '1',
        uid: '1',
        nickname: 'A',
        rank: 5,
        role: 'Private',
        joinedAt: '2025-05-07T00:00:00.000Z',
        personalRating: 1000,
        activity: 360,
        activityCurrent: 360,
        activityTotal: 1200,
        activityHistory: {},
        expActivity: {},
      },
    ],
  }
}

describe('pollStatusOnce', () => {
  test('falls back to public snapshot when ThunderAPI fails', async () => {
    const config = await testConfig()
    const db = openStatusDatabase(':memory:')
    try {
      const calls: string[] = []
      const result = await pollStatusOnce(db, config, {
        fetchThunder: async (target) => {
          calls.push(`thunder:${target.code}`)
          if (target.code === '7BOW') {
            throw new Error('503 unavailable')
          }
          return snapshot(target, 'thunderapi')
        },
        fetchFallback: async (target) => {
          calls.push(`public:${target.code}`)
          return snapshot(target, 'public')
        },
        appendEvents: () => {},
      })
      expect(result.ok).toBe(true)
      expect(result.squadronsOk).toBe(3)
      expect(calls).toContain('thunder:7BOW')
      expect(calls).toContain('public:7BOW')
      expect(calls).not.toContain('public:7BOWs')
    } finally {
      db.close()
    }
  })

  test('reports error when both ThunderAPI and fallback fail', async () => {
    const config = await testConfig()
    const db = openStatusDatabase(':memory:')
    try {
      const result = await pollStatusOnce(db, config, {
        fetchThunder: async (target) => {
          if (target.code === '7BOWs') throw new Error('thunder down')
          return snapshot(target, 'thunderapi')
        },
        fetchFallback: async () => {
          throw new Error('public down')
        },
        appendEvents: () => {},
      })
      expect(result.ok).toBe(false)
      expect(result.squadronsOk).toBe(2)
      expect(result.errors.some((error) => error.includes('7BOWs'))).toBe(true)
    } finally {
      db.close()
    }
  })
})

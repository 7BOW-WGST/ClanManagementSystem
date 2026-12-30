import { describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { openStatusDatabase } from './db'
import { loadRecentEvents, recordStatusPoll } from './record'
import type { MemberSnapshot, SquadronSnapshot } from './sources'

function member(overrides: Partial<MemberSnapshot> & { uid: string; nickname: string }): MemberSnapshot {
  return {
    memberKey: overrides.uid,
    rank: 5,
    role: 'Private',
    joinedAt: '2025-05-07T00:00:00.000Z',
    personalRating: 1000,
    activity: 120,
    activityCurrent: 360,
    activityTotal: 1200,
    activityHistory: {},
    expActivity: {},
    ...overrides,
  }
}

function squadron(
  overrides: Partial<SquadronSnapshot> & { clanId: string; members: MemberSnapshot[] },
): SquadronSnapshot {
  return {
    code: '7BOW',
    name: '7 Brygada Obrony Wybrzeza',
    tag: '7BOW',
    status: 'active',
    memberCount: overrides.members.length,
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
    source: 'thunderapi',
    ...overrides,
  }
}

function withDb(run: (db: Database) => void): void {
  const db = openStatusDatabase(':memory:')
  try {
    run(db)
  } finally {
    db.close()
  }
}

describe('recordStatusPoll', () => {
  test('first poll stores baseline without events', () => {
    withDb((db) => {
      const result = recordStatusPoll(db, {
        startedAt: '2026-12-30T10:00:00.000Z',
        capturedAt: '2026-12-30T10:00:01.000Z',
        snapshots: [squadron({ clanId: '1039903', members: [member({ uid: '1', nickname: 'A' })] })],
      })
      expect(result.ok).toBe(true)
      expect(result.events).toHaveLength(0)
    })
  })

  test('detects rating, activity, role, nickname and joined_at changes with decimal precision', () => {
    withDb((db) => {
      recordStatusPoll(db, {
        startedAt: '2026-12-30T10:00:00.000Z',
        capturedAt: '2026-12-30T10:00:01.000Z',
        snapshots: [
          squadron({
            clanId: '1039903',
            members: [member({ uid: '1', nickname: 'A', personalRating: 1000.5, activity: 120 })],
          }),
        ],
      })
      const result = recordStatusPoll(db, {
        startedAt: '2026-12-30T10:10:00.000Z',
        capturedAt: '2026-12-30T10:10:01.000Z',
        snapshots: [
          squadron({
            clanId: '1039903',
            rating: 30010.25,
            leaderboardPos: 78,
            members: [
              member({
                uid: '1',
                nickname: 'A2',
                rank: 3,
                role: 'Officer',
                joinedAt: '2025-05-08T00:00:00.000Z',
                personalRating: 1012.75,
                activity: 130,
              }),
            ],
          }),
        ],
      })
      const types = result.events.map((event) => event.event_type).sort()
      expect(types).toEqual(
        [
          'activity_changed',
          'joined_at_changed',
          'nickname_changed',
          'rating_changed',
          'role_changed',
          'squadron_stats_changed',
        ].sort(),
      )
      const rating = result.events.find((event) => event.event_type === 'rating_changed')
      expect(rating?.details).toEqual({ before: 1000.5, after: 1012.75, delta: 12.25 })
      const stats = result.events.find((event) => event.event_type === 'squadron_stats_changed')
      expect((stats?.details.changes as Record<string, unknown>).rating).toEqual({
        before: 30000,
        after: 30010.25,
      })
      expect((stats?.details.changes as Record<string, unknown>).leaderboard_pos).toEqual({
        before: 79,
        after: 78,
      })
    })
  })

  test('ignores sub-epsilon decimal noise', () => {
    withDb((db) => {
      const base = squadron({ clanId: '1039903', members: [member({ uid: '1', nickname: 'A', personalRating: 1000.1234 })] })
      recordStatusPoll(db, {
        startedAt: 't1',
        capturedAt: 't1',
        snapshots: [base],
      })
      const next = squadron({
        clanId: '1039903',
        members: [member({ uid: '1', nickname: 'A', personalRating: 1000.12341 })],
      })
      const result = recordStatusPoll(db, { startedAt: 't2', capturedAt: 't2', snapshots: [next] })
      expect(result.events).toHaveLength(0)
    })
  })

  test('detects joins, leaves and cross-squadron transfers by UID', () => {
    withDb((db) => {
      const a = squadron({
        clanId: '1039903',
        code: '7BOW',
        members: [member({ uid: '1', nickname: 'A' }), member({ uid: '2', nickname: 'B' })],
      })
      const b = squadron({
        clanId: '1093515',
        code: '7BOWs',
        members: [member({ uid: '3', nickname: 'C' })],
      })
      recordStatusPoll(db, { startedAt: 't1', capturedAt: 't1', snapshots: [a, b] })

      const nextA = squadron({
        clanId: '1039903',
        code: '7BOW',
        members: [member({ uid: '1', nickname: 'A' })],
      })
      const nextB = squadron({
        clanId: '1093515',
        code: '7BOWs',
        members: [
          member({ uid: '2', nickname: 'B' }),
          member({ uid: '3', nickname: 'C' }),
          member({ uid: '4', nickname: 'D' }),
        ],
      })
      const result = recordStatusPoll(db, {
        startedAt: 't2',
        capturedAt: 't2',
        snapshots: [nextA, nextB],
      })
      const transfer = result.events.find((event) => event.event_type === 'member_transferred')
      expect(transfer?.uid).toBe('2')
      expect(transfer?.details).toMatchObject({
        from_squadron_id: '1039903',
        to_squadron_id: '1093515',
      })
      expect(result.events.some((event) => event.event_type === 'member_left' && event.uid === '2')).toBe(false)
      expect(result.events.some((event) => event.event_type === 'member_joined' && event.uid === '2')).toBe(false)
      const join = result.events.find((event) => event.event_type === 'member_joined')
      expect(join?.uid).toBe('4')
    })
  })

  test('records leave when member disappears without reappearing elsewhere', () => {
    withDb((db) => {
      recordStatusPoll(db, {
        startedAt: 't1',
        capturedAt: 't1',
        snapshots: [squadron({ clanId: '1039903', members: [member({ uid: '1', nickname: 'A' })] })],
      })
      const result = recordStatusPoll(db, {
        startedAt: 't2',
        capturedAt: 't2',
        snapshots: [squadron({ clanId: '1039903', members: [] })],
      })
      const left = result.events.find((event) => event.event_type === 'member_left')
      expect(left?.uid).toBe('1')
      expect(left?.nickname).toBe('A')
    })
  })

  test('detects season reset', () => {
    withDb((db) => {
      recordStatusPoll(db, {
        startedAt: 't1',
        capturedAt: 't1',
        snapshots: [squadron({ clanId: '1039903', seasonId: 1, members: [] })],
      })
      const result = recordStatusPoll(db, {
        startedAt: 't2',
        capturedAt: 't2',
        snapshots: [squadron({ clanId: '1039903', seasonId: 2, rating: 0, members: [] })],
      })
      expect(result.events.some((event) => event.event_type === 'season_reset')).toBe(true)
    })
  })

  test('source switch resets metric baseline without false rating/activity events', () => {
    withDb((db) => {
      recordStatusPoll(db, {
        startedAt: 't1',
        capturedAt: 't1',
        snapshots: [
          squadron({
            clanId: '1039903',
            source: 'thunderapi',
            rating: 30000.5,
            members: [member({ uid: '1', nickname: 'A', personalRating: 1000.7, activity: 360 })],
          }),
        ],
      })
      const result = recordStatusPoll(db, {
        startedAt: 't2',
        capturedAt: 't2',
        snapshots: [
          squadron({
            clanId: '1039903',
            source: 'public',
            rating: 30001,
            leaderboardPos: null,
            members: [
              member({
                uid: '1',
                nickname: 'A',
                personalRating: 1001,
                activity: 500,
                joinedAt: '2025-05-07T00:00:00.000Z',
              }),
            ],
          }),
        ],
      })
      const types = result.events.map((event) => event.event_type)
      expect(types).toEqual(['source_changed'])
    })
  })

  test('records failed poll with errors', () => {
    withDb((db) => {
      const result = recordStatusPoll(db, {
        startedAt: 't1',
        capturedAt: 't1',
        snapshots: [],
        errors: ['7BOW: boom'],
      })
      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(['7BOW: boom'])
      const events = loadRecentEvents(db)
      expect(events).toHaveLength(0)
    })
  })
})

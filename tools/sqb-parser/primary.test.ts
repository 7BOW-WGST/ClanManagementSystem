import { describe, expect, test } from 'bun:test'
import { openSqbDatabase, type PollRunRow, type SqbBattleRow, type SqbEventRow } from './db'
import { pollOnce } from './poller'
import { recordSnapshot, type SnapshotInput } from './snapshot'
import {
  TARGET_CLAN_ID,
  makeClanPage,
  makeMember,
  makeRow,
  testConfig,
} from './test-helpers'
import type { SqBClanPage } from './clan-page'
import type { LeaderboardRow } from './leaderboard'

function thunderPage(
  rating: number,
  memberRating: number,
  stats: {
    battles: number
    wins: number
    akills?: number
    gkills?: number
    deaths?: number
    ftime?: number
    pos?: number
  },
): SqBClanPage {
  return {
    ...makeClanPage([makeMember('Alice', memberRating, { uid: '1' })], rating),
    battles: stats.battles,
    wins: stats.wins,
    akills: stats.akills ?? 100,
    gkills: stats.gkills ?? 200,
    deaths: stats.deaths ?? 50,
    ftime: stats.ftime ?? 1000,
    leaderboardPos: stats.pos ?? 80,
  }
}

function officialRow(overrides: Partial<LeaderboardRow> = {}): LeaderboardRow {
  return makeRow({
    clan_id: TARGET_CLAN_ID,
    pos: 79,
    rating: 1000,
    battles: 10,
    wins: 5,
    akills: 100,
    gkills: 200,
    deaths: 50,
    ftime: 1000,
    transactions: ['1'],
    ...overrides,
  })
}

function snapshotInput(
  capturedAt: string,
  clanPage: SqBClanPage,
  target: LeaderboardRow,
  nearby: LeaderboardRow[] = [target],
): SnapshotInput {
  return {
    startedAt: capturedAt,
    capturedAt,
    clanPage,
    targetRow: target,
    nearbyRows: nearby,
    pagesFetched: 1,
    source: 'thunderapi',
  }
}

describe('ThunderAPI primary event creation', () => {
  test('emits battle event immediately while official leaderboard lags, then enriches later without duplicate', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const baseClan = thunderPage(1000, 1000, { battles: 10, wins: 5 })
      const baseTarget = officialRow()
      const baseline = recordSnapshot(db, snapshotInput('2026-12-30T18:00:00.000Z', baseClan, baseTarget))
      expect(baseline.baseline).toBe(true)

      // ThunderAPI advances; official leaderboard is still stale.
      const afterClan = thunderPage(1010, 1012.5, {
        battles: 11,
        wins: 6,
        akills: 102,
        gkills: 203,
        deaths: 51,
        ftime: 1020,
        pos: 78,
      })
      const primary = recordSnapshot(
        db,
        snapshotInput('2026-12-30T18:01:00.000Z', afterClan, baseTarget),
      )
      expect(primary.events).toHaveLength(1)
      expect(primary.pendingClanObservations).toBe(0)
      expect(primary.pendingLeaderboardObservations).toBe(0)
      const event = primary.events[0]!
      expect(event.event).toMatchObject({
        event_type: 'battle',
        battles_delta: 1,
        wins_delta: 1,
        losses_delta: 0,
        rating_before: 1000,
        rating_after: 1010,
        rating_delta: 10,
        akills_delta: 2,
        gkills_delta: 3,
        deaths_delta: 1,
        ftime_delta: 20,
        leaderboard_pos_before: 80,
        leaderboard_pos_after: 78,
        source: 'thunderapi',
        confidence: 'single_battle',
        leaderboard_observation_count: 0,
      })
      expect(event.members[0]).toMatchObject({
        username: 'Alice',
        rating_before: 1000,
        rating_after: 1012.5,
        rating_delta: 12.5,
        participated: 1,
      })
      expect(event.battles).toHaveLength(1)
      expect(event.battles[0]).toMatchObject({
        result: 'win',
        rating_before: 1000,
        rating_after: 1010,
        rating_delta: 10,
      })

      // Official leaderboard catches up later with transaction + opponent.
      const opponent = makeRow({
        clan_id: '200',
        pos: 78,
        name: 'Opponent',
        tag: 'OPP',
        rating: 1020,
        battles: 11,
        wins: 6,
        transactions: ['9', '2'],
      })
      const caughtUpTarget = officialRow({
        rating: 1010,
        battles: 11,
        wins: 6,
        akills: 102,
        gkills: 203,
        deaths: 51,
        ftime: 1020,
        transactions: ['1', '2'],
      })
      const enriched = recordSnapshot(
        db,
        snapshotInput(
          '2026-12-30T18:05:00.000Z',
          afterClan,
          caughtUpTarget,
          [caughtUpTarget, opponent],
        ),
      )
      expect(enriched.events).toEqual([])
      expect(enriched.pendingLeaderboardObservations).toBe(0)
      const events = db.query<SqbEventRow, []>('SELECT * FROM sqb_events').all()
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        leaderboard_observation_count: 1,
        new_transaction_count: 1,
        matched_opponent_count: 1,
      })
      const battles = db.query<SqbBattleRow, []>('SELECT * FROM sqb_battles').all()
      expect(battles).toHaveLength(1)
      expect(battles[0]).toMatchObject({
        opponent_clan_id: '200',
        opponent_name: 'Opponent',
        opponent_resolution: 'transaction_ring',
      })
      const transactions = db
        .query<{ transaction_id: string; resolution_status: string }, []>(
          'SELECT transaction_id, resolution_status FROM sqb_event_transactions',
        )
        .all()
      expect(transactions).toEqual([{ transaction_id: '2', resolution_status: 'resolved' }])
    } finally {
      db.close()
    }
  })

  test('attaches a late official observation chain to the matching primary events without regrouping them', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const target = officialRow()
      recordSnapshot(
        db,
        snapshotInput('2026-12-30T18:00:00.000Z', thunderPage(1000, 1000, { battles: 10, wins: 5 }), target),
      )
      const first = recordSnapshot(
        db,
        snapshotInput(
          '2026-12-30T18:01:00.000Z',
          thunderPage(1015, 1010, { battles: 11, wins: 6 }),
          target,
        ),
      )
      const second = recordSnapshot(
        db,
        snapshotInput(
          '2026-12-30T18:02:00.000Z',
          thunderPage(1030, 1020, { battles: 12, wins: 7 }),
          target,
        ),
      )
      expect(first.events).toHaveLength(1)
      expect(second.events).toHaveLength(1)

      const caughtUp = officialRow({
        rating: 1030,
        battles: 12,
        wins: 7,
        transactions: ['1', '2', '3'],
      })
      const enriched = recordSnapshot(
        db,
        snapshotInput(
          '2026-12-30T18:07:00.000Z',
          thunderPage(1030, 1020, { battles: 12, wins: 7 }),
          caughtUp,
          [caughtUp],
        ),
      )
      expect(enriched.events).toEqual([])
      expect(enriched.pendingLeaderboardObservations).toBe(0)
      const events = db.query<SqbEventRow, []>('SELECT * FROM sqb_events ORDER BY id').all()
      expect(events).toHaveLength(2)
      expect(events[1]).toMatchObject({
        battles_delta: 1,
        confidence: 'single_battle',
        leaderboard_observation_count: 1,
        new_transaction_count: 2,
      })
      // Aggregate chain transactions are not split one-per-battle placeholder.
      const battles = db.query<SqbBattleRow, []>('SELECT * FROM sqb_battles ORDER BY id').all()
      expect(battles).toHaveLength(2)
      expect(battles[1]?.opponent_clan_id).toBeNull()
    } finally {
      db.close()
    }
  })

  test('official leaderboard failure does not block ThunderAPI primary events', async () => {
    const db = openSqbDatabase(':memory:')
    const config = testConfig({ opponentRatingWindow: 0, autoResolvePendingThreshold: 10 })
    let rating = 1000
    let memberRating = 1000
    let battles = 10
    let wins = 5
    let clock = new Date('2026-12-30T18:00:00.000Z')
    try {
      const deps = {
        fetchThunderClanPage: async () =>
          thunderPage(rating, memberRating, { battles, wins }),
        fetchPage: async (): Promise<LeaderboardRow[]> => {
          throw new Error('official leaderboard down')
        },
        now: () => clock,
        appendEvents: () => {},
      }
      const baseline = await pollOnce(db, config, deps)
      expect(baseline.baseline).toBe(true)
      expect(baseline.pagesFetched).toBe(0)

      clock = new Date('2026-12-30T18:01:00.000Z')
      rating = 1010
      memberRating = 1012.5
      battles = 11
      wins = 6
      const result = await pollOnce(db, config, deps)
      expect(result.events).toHaveLength(1)
      expect(result.events[0]?.event).toMatchObject({
        event_type: 'battle',
        battles_delta: 1,
        wins_delta: 1,
        rating_delta: 10,
        source: 'thunderapi',
        confidence: 'single_battle',
      })
      const poll = db
        .query<PollRunRow, []>('SELECT * FROM poll_runs ORDER BY id DESC LIMIT 1')
        .get()
      expect(poll?.ok).toBe(1)
      expect(poll?.source).toBe('thunderapi')
      expect(poll?.pages_fetched).toBe(0)
    } finally {
      db.close()
    }
  })
})

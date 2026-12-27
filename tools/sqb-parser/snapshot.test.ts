import { describe, expect, test } from 'bun:test'
import {
  openSqbDatabase,
  type SqbEventMemberRow,
  type SqbEventRow,
  type SqbEventTransactionRow,
} from './db'
import type { LeaderboardRow } from './leaderboard'
import { loadEventDetails, recordSnapshot, type SnapshotInput } from './snapshot'
import {
  TARGET_CLAN_ID,
  makeClanPage,
  makeMember,
  makeRow,
} from './test-helpers'

function count(db: ReturnType<typeof openSqbDatabase>, table: string): number {
  const row = db.query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`).get()
  return row?.count ?? 0
}

function targetRow(overrides: Partial<LeaderboardRow>): ReturnType<typeof makeRow> {
  return makeRow({
    pos: 101,
    name: '7 Brygada Obrony Wybrzeza',
    tag: '┾7BOW┿',
    members_cnt: 124,
    ...overrides,
    clan_id: TARGET_CLAN_ID,
  })
}

function snapshot(
  capturedAt: string,
  members: ReturnType<typeof makeMember>[],
  target: ReturnType<typeof makeRow>,
  nearby: ReturnType<typeof makeRow>[],
  rating = target.rating,
): SnapshotInput {
  return {
    startedAt: capturedAt,
    capturedAt,
    clanPage: makeClanPage(members, rating),
    targetRow: target,
    nearbyRows: nearby,
    pagesFetched: 2,
  }
}

describe('recordSnapshot', () => {
  test('creates a baseline without an event and records poll/state rows', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const target = targetRow({
        rating: 29057,
        battles: 622,
        wins: 275,
        akills: 1408,
        gkills: 2133,
        deaths: 3887,
        ftime: 13307,
        transactions: ['1001', '1002'],
      })
      const opponent = makeRow({
        clan_id: '200',
        pos: 110,
        name: 'Opponent',
        tag: 'OPP',
        rating: 30000,
        battles: 100,
        wins: 50,
        transactions: ['1001', '1002'],
      })
      const result = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          [makeMember('Alice', 1431, { squadronRole: 'Commander' }), makeMember('Bob', 0)],
          target,
          [target, opponent],
        ),
      )
      expect(result).toMatchObject({
        baseline: true,
        events: [],
        resolvedPending: [],
        pendingCount: 0,
        pendingClanObservations: 0,
        pendingLeaderboardObservations: 0,
        pagesFetched: 2,
      })
      expect(count(db, 'sqb_events')).toBe(0)
      expect(count(db, 'leaderboard_clans')).toBe(2)
      expect(count(db, 'member_state')).toBe(2)
      expect(count(db, 'poll_runs')).toBe(1)
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })

  test('records a battle win, participants, and a matched opponent with deltas', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const membersBefore = [
        makeMember('Alice', 1431, { squadronRole: 'Commander' }),
        makeMember('Bob', 0),
        makeMember('Carol', 500),
      ]
      const targetBefore = targetRow({
        rating: 29057,
        battles: 622,
        wins: 275,
        akills: 1408,
        gkills: 2133,
        deaths: 3887,
        ftime: 13307,
        transactions: ['1001', '1002'],
      })
      const opponentBefore = makeRow({
        clan_id: '200',
        pos: 110,
        name: 'Opponent',
        tag: 'OPP',
        rating: 30000,
        battles: 100,
        wins: 50,
        akills: 500,
        gkills: 600,
        deaths: 700,
        ftime: 5000,
        transactions: ['1001', '1002', '2001'],
      })
      recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          membersBefore,
          targetBefore,
          [targetBefore, opponentBefore],
        ),
      )

      const targetAfter = targetRow({
        rating: 29068,
        battles: 623,
        wins: 276,
        akills: 1411,
        gkills: 2138,
        deaths: 3890,
        ftime: 13607,
        transactions: ['1002', '9007199254740993123'],
      })
      const opponentAfter = makeRow({
        clan_id: '200',
        pos: 111,
        name: 'Opponent',
        tag: 'OPP',
        rating: 29990,
        battles: 101,
        wins: 50,
        akills: 501,
        gkills: 600,
        deaths: 701,
        ftime: 5200,
        transactions: ['1002', '2001', '9007199254740993123'],
      })
      const result = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [makeMember('Alice', 1443), makeMember('Bob', 32), makeMember('Carol', 500)],
          targetAfter,
          [targetAfter, opponentAfter],
        ),
      )

      expect(result.baseline).toBe(false)
      expect(result.pendingCount).toBe(0)
      const event = result.events[0]
      expect(event).toBeDefined()
      if (event === undefined) {
        return
      }
      expect(event.event).toMatchObject({
        event_type: 'battle',
        battles_delta: 1,
        wins_delta: 1,
        losses_delta: 0,
        rating_before: 29057,
        rating_after: 29068,
        rating_delta: 11,
        akills_delta: 3,
        gkills_delta: 5,
        deaths_delta: 3,
        ftime_delta: 300,
        leaderboard_pos_before: 101,
        leaderboard_pos_after: 101,
        new_transaction_count: 1,
        matched_opponent_count: 1,
        previous_snapshot_at: '2026-12-27T14:00:00.000Z',
      })
      expect(event.transactions).toHaveLength(1)
      expect(event.transactions[0]).toMatchObject({
        transaction_id: '9007199254740993123',
        resolution_status: 'resolved',
        resolution_method: 'poll',
        opponent_clan_id: '200',
        opponent_name: 'Opponent',
        opponent_tag: 'OPP',
        opponent_rating_before: 30000,
        opponent_rating_after: 29990,
        opponent_rating_delta: -10,
        opponent_battles_delta: 1,
        opponent_wins_delta: 0,
        opponent_akills_delta: 1,
        opponent_gkills_delta: 0,
        opponent_deaths_delta: 1,
        opponent_ftime_delta: 200,
      })
      const participants = event.members.filter((member) => member.participated === 1)
      expect(participants.map((member) => member.username)).toEqual(['Alice', 'Bob'])
      expect(participants.map((member) => member.participated)).toEqual([1, 1])
      expect(event.members.some((member) => member.username === 'Carol')).toBe(false)
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })

  test('loss leaves 0-rated members out of participants and marks unmatched opponent pending', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const targetBefore = targetRow({ rating: 1000, battles: 10, wins: 5, transactions: ['1'] })
      recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          [makeMember('Alice', 100), makeMember('Bob', 0)],
          targetBefore,
          [targetBefore],
        ),
      )

      const targetAfter = targetRow({
        rating: 992,
        battles: 11,
        wins: 5,
        transactions: ['1', '2'],
      })
      const result = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [makeMember('Alice', 99), makeMember('Bob', 0)],
          targetAfter,
          [targetAfter],
        ),
      )
      const event = result.events[0]
      expect(event).toBeDefined()
      if (event === undefined) {
        return
      }
      expect(event.event).toMatchObject({
        event_type: 'battle',
        battles_delta: 1,
        wins_delta: 0,
        losses_delta: 1,
        rating_delta: -8,
        matched_opponent_count: 0,
      })
      expect(event.members).toHaveLength(1)
      expect(event.members[0]).toMatchObject({
        username: 'Alice',
        rating_before: 100,
        rating_after: 99,
        rating_delta: -1,
        participated: 1,
      })
      expect(event.members.some((member) => member.username === 'Bob')).toBe(false)
      expect(event.transactions).toHaveLength(1)
      expect(event.transactions[0]).toMatchObject({
        transaction_id: '2',
        resolution_status: 'pending',
        opponent_clan_id: null,
      })
      expect(result.pendingCount).toBe(1)

      const candidate = makeRow({
        clan_id: '300',
        name: 'Later Opponent',
        tag: 'LATE',
        transactions: ['777', '2'],
      })
      const resolved = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:02:00.000Z',
          [makeMember('Alice', 99), makeMember('Bob', 0)],
          targetAfter,
          [targetAfter, candidate],
        ),
      )
      expect(resolved.events).toEqual([])
      expect(resolved.pendingCount).toBe(0)
      expect(resolved.resolvedPending).toHaveLength(1)
      expect(resolved.resolvedPending[0]?.transaction).toMatchObject({
        transaction_id: '2',
        resolution_status: 'resolved',
        resolution_method: 'retry',
        opponent_clan_id: '300',
        opponent_name: 'Later Opponent',
        opponent_tag: 'LATE',
        opponent_rating_delta: null,
      })
      const stored = db
        .query<SqbEventTransactionRow, []>(
          "SELECT * FROM sqb_event_transactions WHERE transaction_id = '2'",
        )
        .get()
      expect(stored?.resolution_status).toBe('resolved')
      expect(stored?.resolution_method).toBe('retry')
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })

  test('records multiple battles in one poll window and resolves both opponents', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const targetBefore = targetRow({
        rating: 1000,
        battles: 10,
        wins: 5,
        transactions: ['1'],
      })
      const oppABefore = makeRow({
        clan_id: '201',
        name: 'Opponent A',
        tag: 'A',
        rating: 1200,
        battles: 20,
        wins: 10,
        transactions: ['a1'],
      })
      const oppBBefore = makeRow({
        clan_id: '202',
        name: 'Opponent B',
        tag: 'B',
        rating: 1100,
        battles: 30,
        wins: 15,
        transactions: ['b1'],
      })
      recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          [makeMember('Alice', 100)],
          targetBefore,
          [targetBefore, oppABefore, oppBBefore],
        ),
      )

      const targetAfter = targetRow({
        rating: 1015,
        battles: 12,
        wins: 6,
        transactions: ['1', '2001', '2002'],
      })
      const oppAAfter = makeRow({
        clan_id: '201',
        name: 'Opponent A',
        tag: 'A',
        rating: 1190,
        battles: 21,
        wins: 11,
        transactions: ['a1', '2001'],
      })
      const oppBAfter = makeRow({
        clan_id: '202',
        name: 'Opponent B',
        tag: 'B',
        rating: 1110,
        battles: 31,
        wins: 15,
        transactions: ['b1', '2002'],
      })
      const result = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [makeMember('Alice', 110)],
          targetAfter,
          [targetAfter, oppAAfter, oppBAfter],
        ),
      )
      const event = result.events[0]
      expect(event).toBeDefined()
      if (event === undefined) {
        return
      }
      expect(event.event).toMatchObject({
        event_type: 'battle',
        battles_delta: 2,
        wins_delta: 1,
        losses_delta: 1,
        new_transaction_count: 2,
        matched_opponent_count: 2,
      })
      expect(
        event.transactions.map((transaction) => [
          transaction.transaction_id,
          transaction.opponent_clan_id,
          transaction.opponent_rating_delta,
        ]),
      ).toEqual([
        ['2001', '201', -10],
        ['2002', '202', 10],
      ])
    } finally {
      db.close()
    }
  })

  test('records a season reset separately from battles', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const before = targetRow({
        rating: 29057,
        battles: 622,
        wins: 275,
        transactions: ['1'],
      })
      recordSnapshot(
        db,
        snapshot('2026-12-27T14:00:00.000Z', [makeMember('Alice', 1431)], before, [before]),
      )
      const after = targetRow({ rating: 0, battles: 0, wins: 0, transactions: ['1'] })
      const result = recordSnapshot(
        db,
        snapshot('2026-12-27T14:01:00.000Z', [makeMember('Alice', 0)], after, [after]),
      )
      const event = result.events[0]
      expect(event).toBeDefined()
      if (event === undefined) {
        return
      }
      expect(event.event).toMatchObject({
        event_type: 'season_reset',
        battles_delta: -622,
        wins_delta: -275,
        rating_delta: -29057,
        new_transaction_count: 0,
      })
      expect(event.members).toHaveLength(1)
      expect(event.members[0]).toMatchObject({
        username: 'Alice',
        rating_delta: -1431,
        is_rating_change: 1,
        participated: 0,
      })
      expect(event.transactions).toEqual([])
    } finally {
      db.close()
    }
  })

  test('records roster and role changes without marking participants', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const target = targetRow({ rating: 1000, battles: 10, wins: 5, transactions: ['1'] })
      recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          [
            makeMember('Alice', 100, {
              squadronRole: 'Commander',
              squadronJoinedAt: '2020-04-28T00:00:00.000Z',
            }),
            makeMember('Bob', 50),
          ],
          target,
          [target],
        ),
      )
      const result = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [
            makeMember('Alice', 100, {
              squadronRole: 'Officer',
              squadronJoinedAt: '2020-04-28T00:00:00.000Z',
            }),
            makeMember('Carol', 75, { squadronJoinedAt: '2024-01-02T00:00:00.000Z' }),
          ],
          target,
          [target],
        ),
      )
      const event = result.events[0]
      expect(event).toBeDefined()
      if (event === undefined) {
        return
      }
      expect(event.event.event_type).toBe('roster_change')
      expect(event.event.battles_delta).toBe(0)
      expect(event.members).toHaveLength(3)
      const byName = new Map(event.members.map((member) => [member.username, member]))
      expect(byName.get('Alice')).toMatchObject({
        role_before: 'Commander',
        role_after: 'Officer',
        role_changed: 1,
        participated: 0,
      })
      expect(byName.get('Bob')?.is_roster_leave).toBe(1)
      expect(byName.get('Carol')?.is_roster_join).toBe(1)
      expect(event.members.every((member) => member.participated === 0)).toBe(true)
      expect(event.transactions).toEqual([])
    } finally {
      db.close()
    }
  })

  test('records rating adjustments without battle counters as non-participant changes', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const target = targetRow({ rating: 1000, battles: 10, wins: 5, transactions: ['1'] })
      recordSnapshot(
        db,
        snapshot('2026-12-27T14:00:00.000Z', [makeMember('Alice', 100)], target, [target]),
      )
      const adjusted = targetRow({ rating: 995, battles: 10, wins: 5, transactions: ['1'] })
      const result = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [makeMember('Alice', 95)],
          adjusted,
          [adjusted],
        ),
      )
      const event = result.events[0]
      expect(event).toBeDefined()
      if (event === undefined) {
        return
      }
      expect(event.event.event_type).toBe('rating_adjustment')
      expect(event.event.rating_delta).toBe(-5)
      expect(event.members[0]).toMatchObject({
        username: 'Alice',
        rating_delta: -5,
        is_rating_change: 1,
        participated: 0,
      })
      expect(event.transactions).toEqual([])
    } finally {
      db.close()
    }
  })

  test('does not duplicate events on an unchanged poll', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const target = targetRow({ rating: 1000, battles: 10, wins: 5, transactions: ['1'] })
      recordSnapshot(
        db,
        snapshot('2026-12-27T14:00:00.000Z', [makeMember('Alice', 100)], target, [target]),
      )
      const result = recordSnapshot(
        db,
        snapshot('2026-12-27T14:01:00.000Z', [makeMember('Alice', 100)], target, [target]),
      )
      expect(result).toMatchObject({ baseline: false, events: [], resolvedPending: [] })
      expect(count(db, 'sqb_events')).toBe(0)
      expect(count(db, 'poll_runs')).toBe(2)
      const eventRows = db.query<SqbEventRow, []>('SELECT * FROM sqb_events').all()
      expect(eventRows).toEqual([])
      const memberRows = db.query<SqbEventMemberRow, []>('SELECT * FROM sqb_event_members').all()
      expect(memberRows).toEqual([])
    } finally {
      db.close()
    }
  })

  test('loadEventDetails returns inserted event with members and transactions', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const before = targetRow({ rating: 1000, battles: 10, wins: 5, transactions: ['1'] })
      recordSnapshot(
        db,
        snapshot('2026-12-27T14:00:00.000Z', [makeMember('Alice', 100)], before, [before]),
      )
      const after = targetRow({
        rating: 1010,
        battles: 11,
        wins: 6,
        transactions: ['1', '2'],
      })
      const result = recordSnapshot(
        db,
        snapshot('2026-12-27T14:01:00.000Z', [makeMember('Alice', 112)], after, [after]),
      )
      expect(result.events[0]).toBeDefined()
      const id = result.events[0]?.event.id
      expect(id).toBeDefined()
      const loaded = id === undefined ? null : loadEventDetails(db, id)
      expect(loaded?.event.event_type).toBe('battle')
      expect(loaded?.members[0]?.username).toBe('Alice')
      expect(loaded?.transactions[0]?.transaction_id).toBe('2')
    } finally {
      db.close()
    }
  })

  test('reconciles clan page ahead of leaderboard without failing', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const targetBefore = targetRow({
        rating: 1000,
        battles: 10,
        wins: 5,
        transactions: ['1'],
      })
      recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          [makeMember('Alice', 100), makeMember('Bob', 0)],
          targetBefore,
          [targetBefore],
        ),
      )

      const clanAhead = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [makeMember('Alice', 90), makeMember('Bob', 0)],
          targetBefore,
          [targetBefore],
          990,
        ),
      )
      expect(clanAhead.events).toEqual([])
      expect(clanAhead.pendingClanObservations).toBe(1)
      expect(clanAhead.pendingLeaderboardObservations).toBe(0)

      const targetAfter = targetRow({
        rating: 990,
        battles: 11,
        wins: 5,
        transactions: ['1', '2'],
      })
      const matched = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:02:00.000Z',
          [makeMember('Alice', 90), makeMember('Bob', 0)],
          targetAfter,
          [targetAfter],
          990,
        ),
      )
      expect(matched.events).toHaveLength(1)
      expect(matched.pendingClanObservations).toBe(0)
      expect(matched.pendingLeaderboardObservations).toBe(0)
      const event = matched.events[0]
      expect(event?.event).toMatchObject({
        event_type: 'battle',
        rating_before: 1000,
        rating_after: 990,
        rating_delta: -10,
        battles_delta: 1,
        wins_delta: 0,
        losses_delta: 1,
        clan_observation_count: 1,
        leaderboard_observation_count: 1,
      })
      expect(event?.members).toHaveLength(1)
      expect(event?.members[0]).toMatchObject({
        username: 'Alice',
        rating_before: 100,
        rating_after: 90,
        rating_delta: -10,
        participated: 1,
      })
    } finally {
      db.close()
    }
  })

  test('reconciles leaderboard ahead of clan page when clan page catches up', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const targetBefore = targetRow({
        rating: 1000,
        battles: 10,
        wins: 5,
        transactions: ['1'],
      })
      recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          [makeMember('Alice', 100)],
          targetBefore,
          [targetBefore],
        ),
      )

      const targetAfter = targetRow({
        rating: 990,
        battles: 11,
        wins: 5,
        transactions: ['1', '2'],
      })
      const leaderboardAhead = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [makeMember('Alice', 100)],
          targetAfter,
          [targetAfter],
          1000,
        ),
      )
      expect(leaderboardAhead.events).toEqual([])
      expect(leaderboardAhead.pendingClanObservations).toBe(0)
      expect(leaderboardAhead.pendingLeaderboardObservations).toBe(1)

      const matched = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:02:00.000Z',
          [makeMember('Alice', 90)],
          targetAfter,
          [targetAfter],
          990,
        ),
      )
      expect(matched.events).toHaveLength(1)
      expect(matched.pendingLeaderboardObservations).toBe(0)
      expect(matched.events[0]?.event).toMatchObject({
        event_type: 'battle',
        rating_delta: -10,
        battles_delta: 1,
        wins_delta: 0,
        clan_observation_count: 1,
        leaderboard_observation_count: 1,
      })
      expect(matched.events[0]?.members[0]).toMatchObject({
        username: 'Alice',
        rating_before: 100,
        rating_after: 90,
        participated: 1,
      })
    } finally {
      db.close()
    }
  })

  test('merges a chain of clan observations into one aggregated leaderboard observation', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const targetBefore = targetRow({
        rating: 1000,
        battles: 10,
        wins: 5,
        transactions: ['1'],
      })
      recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          [makeMember('Alice', 100)],
          targetBefore,
          [targetBefore],
        ),
      )

      const firstClan = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [makeMember('Alice', 90)],
          targetBefore,
          [targetBefore],
          990,
        ),
      )
      expect(firstClan.pendingClanObservations).toBe(1)

      const secondClan = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:02:00.000Z',
          [makeMember('Alice', 80)],
          targetBefore,
          [targetBefore],
          980,
        ),
      )
      expect(secondClan.events).toEqual([])
      expect(secondClan.pendingClanObservations).toBe(2)

      const targetAfter = targetRow({
        rating: 980,
        battles: 12,
        wins: 6,
        transactions: ['1', '2', '3'],
      })
      const matched = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:03:00.000Z',
          [makeMember('Alice', 80)],
          targetAfter,
          [targetAfter],
          980,
        ),
      )
      expect(matched.events).toHaveLength(1)
      expect(matched.pendingClanObservations).toBe(0)
      expect(matched.events[0]?.event).toMatchObject({
        event_type: 'battle',
        rating_before: 1000,
        rating_after: 980,
        rating_delta: -20,
        battles_delta: 2,
        wins_delta: 1,
        losses_delta: 1,
        clan_observation_count: 2,
        leaderboard_observation_count: 1,
      })
      expect(matched.events[0]?.members[0]).toMatchObject({
        username: 'Alice',
        rating_before: 100,
        rating_after: 80,
        rating_delta: -20,
        participated: 1,
      })
    } finally {
      db.close()
    }
  })

  test('merges a chain of leaderboard observations into one aggregated clan observation', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const targetBefore = targetRow({
        rating: 1000,
        battles: 10,
        wins: 5,
        transactions: ['1'],
      })
      recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          [makeMember('Alice', 100)],
          targetBefore,
          [targetBefore],
        ),
      )

      const firstLeaderboard = targetRow({
        rating: 990,
        battles: 11,
        wins: 5,
        transactions: ['1', '2'],
      })
      const first = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [makeMember('Alice', 100)],
          firstLeaderboard,
          [firstLeaderboard],
          1000,
        ),
      )
      expect(first.pendingLeaderboardObservations).toBe(1)

      const secondLeaderboard = targetRow({
        rating: 980,
        battles: 12,
        wins: 5,
        transactions: ['1', '2', '3'],
      })
      const second = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:02:00.000Z',
          [makeMember('Alice', 100)],
          secondLeaderboard,
          [secondLeaderboard],
          1000,
        ),
      )
      expect(second.events).toEqual([])
      expect(second.pendingLeaderboardObservations).toBe(2)

      const matched = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:03:00.000Z',
          [makeMember('Alice', 80)],
          secondLeaderboard,
          [secondLeaderboard],
          980,
        ),
      )
      expect(matched.events).toHaveLength(1)
      expect(matched.pendingLeaderboardObservations).toBe(0)
      expect(matched.events[0]?.event).toMatchObject({
        event_type: 'battle',
        rating_before: 1000,
        rating_after: 980,
        rating_delta: -20,
        battles_delta: 2,
        wins_delta: 0,
        losses_delta: 2,
        clan_observation_count: 1,
        leaderboard_observation_count: 2,
      })
      expect(matched.events[0]?.members[0]).toMatchObject({
        username: 'Alice',
        rating_before: 100,
        rating_after: 80,
        rating_delta: -20,
        participated: 1,
      })
    } finally {
      db.close()
    }
  })

  test('resolves a pending observation transaction before its observation is matched', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const targetBefore = targetRow({
        rating: 1000,
        battles: 10,
        wins: 5,
        transactions: ['1'],
      })
      recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:00:00.000Z',
          [makeMember('Alice', 100)],
          targetBefore,
          [targetBefore],
        ),
      )

      const targetAfter = targetRow({
        rating: 990,
        battles: 11,
        wins: 5,
        transactions: ['1', '2'],
      })
      const pending = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:01:00.000Z',
          [makeMember('Alice', 100)],
          targetAfter,
          [targetAfter],
          1000,
        ),
      )
      expect(pending.pendingLeaderboardObservations).toBe(1)
      expect(pending.pendingCount).toBe(1)

      const opponent = makeRow({
        clan_id: '300',
        name: 'Delayed Opponent',
        tag: 'DLY',
        rating: 950,
        transactions: ['777', '2'],
      })
      const resolved = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:02:00.000Z',
          [makeMember('Alice', 100)],
          targetAfter,
          [targetAfter, opponent],
          1000,
        ),
      )
      expect(resolved.events).toEqual([])
      expect(resolved.pendingLeaderboardObservations).toBe(1)
      expect(resolved.pendingCount).toBe(0)
      expect(resolved.resolvedPending).toHaveLength(1)
      expect(resolved.resolvedPending[0]).toMatchObject({
        scope: 'leaderboard_observation',
        observation_id: 1,
        transaction: {
          transaction_id: '2',
          resolution_status: 'resolved',
          resolution_method: 'retry',
          opponent_name: 'Delayed Opponent',
        },
      })

      const matched = recordSnapshot(
        db,
        snapshot(
          '2026-12-27T14:03:00.000Z',
          [makeMember('Alice', 90)],
          targetAfter,
          [targetAfter],
          990,
        ),
      )
      expect(matched.events).toHaveLength(1)
      expect(matched.events[0]?.event.matched_opponent_count).toBe(1)
      expect(matched.events[0]?.transactions[0]).toMatchObject({
        transaction_id: '2',
        resolution_status: 'resolved',
        opponent_name: 'Delayed Opponent',
        opponent_tag: 'DLY',
        opponent_rating_delta: null,
      })
    } finally {
      db.close()
    }
  })
})

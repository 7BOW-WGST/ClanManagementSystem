import { describe, expect, test } from 'bun:test'
import {
  openSqbDatabase,
  type SqbBattleRow,
  type SqbEventRow,
} from './db'
import { parseLeaderboardResponse } from './leaderboard'
import { pollOnce } from './poller'
import { loadEventDetails, recordSnapshot, type SnapshotInput } from './snapshot'
import {
  TARGET_CLAN_ID,
  makeClanPage,
  makeMember,
  makeRow,
  testConfig,
} from './test-helpers'
import {
  parseThunderSqbDetails,
  roleFromRank,
  thunderDetailsToClanPage,
} from './thunderapi'

function snapshotInput(
  capturedAt: string,
  clanPage: ReturnType<typeof makeClanPage>,
  target: ReturnType<typeof makeRow>,
  options: Partial<SnapshotInput> = {},
): SnapshotInput {
  return {
    startedAt: capturedAt,
    capturedAt,
    clanPage,
    targetRow: target,
    nearbyRows: [target],
    pagesFetched: 1,
    ...options,
  }
}

function targetRow(overrides: Partial<ReturnType<typeof makeRow>> = {}) {
  return makeRow({
    clan_id: TARGET_CLAN_ID,
    pos: 78,
    rating: 1000,
    battles: 10,
    wins: 5,
    ...overrides,
  })
}

describe('ThunderAPI integration', () => {
  test('parses decimal member ratings, rank roles, and UTC joined dates', () => {
    const details = parseThunderSqbDetails({
      id: '1039903',
      name: '7 Brygada Obrony Wybrzeza',
      tag: '7BOW',
      members_count: 2,
      members: [
        { uid: '1', nickname: 'WOJTEK885', rank: 1, joined_at: Date.UTC(2020, 3, 28) / 1000 },
        { uid: '2', nickname: 'ToXic_Kojot', rank: 5, joined_at: Date.UTC(2025, 4, 7) / 1000 },
      ],
      member_ratings: {
        '1': { dr_era5_hist: 1531.4836 },
      },
      astat: {
        dr_era5_hist: 30707,
        battles_hist: 693,
        wins_hist: 313,
        akills_hist: 1,
        gkills_hist: 2,
        deaths_hist: 3,
        ftime_hist: 4,
      },
    })
    const page = thunderDetailsToClanPage(details)
    expect(page.clanName).toBe('7 Brygada Obrony Wybrzeza')
    expect(page.squadronRating).toBe(30707)
    expect(page.members[0]?.personalClanRating).toBe(1531.4836)
    expect(page.members[0]?.squadronRole).toBe('Commander')
    expect(page.members[0]?.squadronJoinedAt).toBe('2020-04-28T00:00:00.000Z')
    expect(page.members[0]?.uid).toBe('1')
    expect(page.members[1]?.personalClanRating).toBe(0)
    expect(roleFromRank(3)).toBe('Officer')
  })

  test('source switch resets baseline and then diffs decimal ThunderAPI member ratings', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const publicBase = makeClanPage([makeMember('Alice', 1000, { squadronRole: 'Private' })], 1000)
      recordSnapshot(
        db,
        snapshotInput('2026-12-30T14:00:00.000Z', publicBase, targetRow({ battles: 10, wins: 5 }), {
          source: 'public',
        }),
      )

      // Switch to ThunderAPI decimals: no observation / event should be emitted.
      const thunderBase = makeClanPage(
        [makeMember('Alice', 1000.7, { squadronRole: 'Private', uid: '1' })],
        1000,
      )
      const switched = recordSnapshot(
        db,
        snapshotInput('2026-12-30T14:01:00.000Z', thunderBase, targetRow({ battles: 10, wins: 5 }), {
          source: 'thunderapi',
        }),
      )
      expect(switched.events).toEqual([])
      expect(switched.pendingClanObservations).toBe(0)
      const state = db
        .query<{ source: string; rating: number }, []>('SELECT source, rating FROM clan_page_state')
        .get()
      expect(state).toEqual({ source: 'thunderapi', rating: 1000 })

      // ThunderAPI battle: decimal personal rating delta on a single battle.
      const thunderAfter = makeClanPage(
        [makeMember('Alice', 1012.25, { squadronRole: 'Private', uid: '1' })],
        990,
      )
      const after = targetRow({
        rating: 990,
        battles: 11,
        wins: 6,
        transactions: ['1', '2'],
      })
      const battle = recordSnapshot(
        db,
        snapshotInput('2026-12-30T14:02:00.000Z', thunderAfter, after, {
          source: 'thunderapi',
        }),
      )
      expect(battle.events).toHaveLength(1)
      const event = battle.events[0]!
      expect(event.event.provenance).toBe('observed_window')
      expect(event.event.source).toBe('thunderapi')
      expect(event.event.confidence).toBe('single_battle')
      expect(event.battles).toHaveLength(1)
      expect(event.battles[0]).toMatchObject({
        result: 'win',
        rating_before: 1000,
        rating_after: 990,
        rating_delta: -10,
      })
      const alice = event.members.find((member) => member.username === 'Alice')
      expect(alice?.rating_delta).toBeCloseTo(11.55, 6)
    } finally {
      db.close()
    }
  })

  test('materializes one placeholder per battle without inventing outcomes or splits', () => {
    const db = openSqbDatabase(':memory:')
    try {
      const base = makeClanPage([makeMember('Alice', 1000)], 1000)
      recordSnapshot(
        db,
        snapshotInput('2026-12-30T14:00:00.000Z', base, targetRow({ battles: 10, wins: 5 })),
      )
      const next = makeClanPage([makeMember('Alice', 1020)], 980)
      const result = recordSnapshot(
        db,
        snapshotInput(
          '2026-12-30T14:01:00.000Z',
          next,
          targetRow({ rating: 980, battles: 12, wins: 6, transactions: ['1', '2', '3'] }),
        ),
      )
      expect(result.events).toHaveLength(1)
      const event = result.events[0]!
      expect(event.event.battles_delta).toBe(2)
      expect(event.event.confidence).toBe('aggregate_window')
      expect(event.battles).toHaveLength(2)
      const rows = db
        .query<SqbBattleRow, [number]>('SELECT * FROM sqb_battles WHERE event_id = ? ORDER BY battle_index')
        .all(event.event.id)
      expect(rows).toHaveLength(2)
      for (const row of rows) {
        expect(row.result).toBeNull()
        expect(row.rating_before).toBeNull()
        expect(row.rating_after).toBeNull()
        expect(row.rating_delta).toBeNull()
        expect(row.opponent_clan_id).toBeNull()
        expect(row.provenance).toBe('observed_window')
        expect(row.confidence).toBe('aggregate_window')
      }
      // Aggregate member delta remains stored once on the event member row.
      const alice = event.members.find((member) => member.username === 'Alice')
      expect(alice?.rating_delta).toBe(20)
      const reloaded = loadEventDetails(db, event.event.id)
      expect(reloaded?.battles).toHaveLength(2)
    } finally {
      db.close()
    }
  })
})

describe('poller ThunderAPI primary and fallback', () => {
  function fixtureHtml(rating: number, username: string, memberRating: number): string {
    return `
      <div class="squadrons-info__title">[7BOW] 7 Brygada Obrony Wybrzeza</div>
      <div class="squadrons-info__meta-item">Number of players: 1</div>
      <div class="squadrons-counter__item">
        <div class="squadrons-counter__count-icon squadrons-counter__count-icon--stat">
          <svg><use href="logo-squadrons-stat.svg#logo-squadrons-stat" /></svg>
        </div>
        <div class="squadrons-counter__value"> ${rating} </div>
      </div>
      <div class="squadrons-members__grid-item">1</div>
      <div class="squadrons-members__grid-item">
        <a href="en/community/userinfo/?nick=${encodeURIComponent(username)}">${username}</a>
      </div>
      <div class="squadrons-members__grid-item">${memberRating}</div>
      <div class="squadrons-members__grid-item">0</div>
      <div class="squadrons-members__grid-item global__mobile-hidden">Private</div>
      <div class="squadrons-members__grid-item global__mobile-hidden">01.01.2024</div>
    `
  }

  test('uses ThunderAPI when available and falls back to public page on failure', async () => {
    const db = openSqbDatabase(':memory:')
    const config = testConfig({ opponentRatingWindow: 0, autoResolvePendingThreshold: 10 })
    try {
      const thunderPage = makeClanPage(
        [makeMember('Alice', 1000.5, { uid: '1' })],
        1000,
      )
      const rows = [targetRow({ pos: 0, rating: 1000, battles: 10, wins: 5, transactions: ['1'] })]
      const baseDeps = {
        fetchThunderClanPage: async () => thunderPage,
        fetchClanHtml: async () => fixtureHtml(1000, 'Alice', 1000),
        fetchPage: async (page: number) => (page === 1 ? rows : []),
        now: () => new Date('2026-12-30T14:00:00.000Z'),
        appendEvents: () => {},
      }
      const first = await pollOnce(db, config, baseDeps)
      expect(first.baseline).toBe(true)
      const state = db
        .query<{ source: string }, []>('SELECT source FROM clan_page_state')
        .get()
      expect(state?.source).toBe('thunderapi')

      const failing = await pollOnce(db, config, {
        ...baseDeps,
        fetchThunderClanPage: async () => {
          throw new Error('503 unavailable')
        },
        now: () => new Date('2026-12-30T14:01:00.000Z'),
      })
      expect(failing.pendingClanObservations).toBe(0)
      const fallbackState = db
        .query<{ source: string }, []>('SELECT source FROM clan_page_state')
        .get()
      expect(fallbackState?.source).toBe('public')
    } finally {
      db.close()
    }
  })

  test('automatically scans wider pages when pending transactions accumulate', async () => {
    const db = openSqbDatabase(':memory:')
    const config = testConfig({
      opponentRatingWindow: 0,
      maxOpponentPages: 1,
      autoResolvePendingThreshold: 1,
      autoResolveMaxPages: 5,
      resolveRadiusPages: 5,
    })
    const thunderBase = makeClanPage([makeMember('Alice', 1000, { uid: '1' })], 1000)
    const thunderAfter = makeClanPage([makeMember('Alice', 1010, { uid: '1' })], 990)
    let phase = 0
    const opponent = makeRow({
      clan_id: '200',
      pos: 90,
      name: 'Opponent',
      tag: 'OPP',
      rating: 1010,
      battles: 11,
      wins: 6,
      transactions: ['9', '2'],
    })
    const targetBefore = targetRow({ pos: 0, rating: 1000, battles: 10, wins: 5, transactions: ['1'] })
    const targetAfter = targetRow({
      pos: 0,
      rating: 990,
      battles: 11,
      wins: 5,
      transactions: ['1', '2'],
    })
    const appended: unknown[] = []
    try {
      const deps = {
        fetchThunderClanPage: async () => (phase === 0 ? thunderBase : thunderAfter),
        fetchClanHtml: async () => fixtureHtml(990, 'Alice', 1010),
        fetchPage: async (page: number) => {
          if (page === 1) return [phase === 0 ? targetBefore : targetAfter]
          if (page === 2) return [opponent]
          return []
        },
        now: () => new Date(`2026-12-30T14:0${phase}:00.000Z`),
        appendEvents: (records: readonly unknown[]) => appended.push(...records),
      }
      await pollOnce(db, config, deps)
      phase = 1
      const result = await pollOnce(db, config, deps)
      expect(result.events).toHaveLength(1)
      expect(result.pendingCount).toBe(0)
      expect(result.resolvedPending).toHaveLength(1)
      const event = db.query<SqbEventRow, []>('SELECT * FROM sqb_events').get()
      expect(event?.battles_delta).toBe(1)
      expect(event?.matched_opponent_count).toBe(1)
      const resolution = appended.find(
        (record) => typeof record === 'object' && record !== null && (record as { type?: string }).type === 'opponent_resolved',
      )
      expect(resolution).toMatchObject({ transaction_id: '2', scope: 'event' })
      // Opponent row itself stays intact in leaderboard state.
      const rows = parseLeaderboardResponse(
        JSON.stringify({
          status: 'ok',
          data: [
            {
              _id: '200',
              pos: 90,
              name: 'Opponent',
              tag: 'OPP',
              astat: { dr_era5_hist: 1010 },
              transactions: [9, 2],
            },
          ],
        }),
      )
      expect(rows[0]?.transactions).toEqual(['9', '2'])
    } finally {
      db.close()
    }
  })
})

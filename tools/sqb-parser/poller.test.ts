import { describe, expect, test } from 'bun:test'
import { openSqbDatabase, type PollRunRow } from './db'
import { pollOnce } from './poller'
import { TARGET_CLAN_ID, makeRow, testConfig } from './test-helpers'

function memberRow(username: string, rating: number): string {
  return `
    <div class="squadrons-members__grid-item">1</div>
    <div class="squadrons-members__grid-item">
      <a href="en/community/userinfo/?nick=${encodeURIComponent(username)}">${username}</a>
    </div>
    <div class="squadrons-members__grid-item">${rating}</div>
    <div class="squadrons-members__grid-item">0</div>
    <div class="squadrons-members__grid-item global__mobile-hidden">Private</div>
    <div class="squadrons-members__grid-item global__mobile-hidden">01.01.2024</div>
  `
}

function fixtureHtml(rating: number, members: Array<[string, number]>): string {
  return `
    <div class="squadrons-info__title">[┾7BOW┿] 7 Brygada Obrony Wybrzeza</div>
    <div class="squadrons-info__meta-item">Number of players: ${members.length}</div>
    <div class="squadrons-counter__item">
      <div class="squadrons-counter__count-icon squadrons-counter__count-icon--stat">
        <svg><use href="logo-squadrons-stat.svg#logo-squadrons-stat" /></svg>
      </div>
      <div class="squadrons-counter__value"> ${rating} </div>
    </div>
    ${members.map(([username, memberRating]) => memberRow(username, memberRating)).join('')}
  `
}

describe('pollOnce', () => {
  test('baselines, records a battle, retries pending opponent, and preserves state on failure', async () => {
    const db = openSqbDatabase(':memory:')
    const config = testConfig({ opponentRatingWindow: 0 })
    let now = new Date('2026-12-27T14:00:00.000Z')
    let html = fixtureHtml(1000, [['Alice', 100]])
    let rows: ReturnType<typeof makeRow>[] = [
      makeRow({
        clan_id: TARGET_CLAN_ID,
        pos: 0,
        rating: 1000,
        battles: 10,
        wins: 5,
        transactions: ['1'],
      }),
    ]
    const appended: unknown[] = []
    const deps = {
      fetchClanHtml: async (): Promise<string> => html,
      fetchPage: async (page: number): Promise<ReturnType<typeof makeRow>[]> =>
        page === 1 ? rows : [],
      now: (): Date => now,
      appendEvents: (records: readonly unknown[]): void => {
        appended.push(...records)
      },
    }

    try {
      const baseline = await pollOnce(db, config, deps)
      expect(baseline.baseline).toBe(true)
      expect(appended).toEqual([])

      now = new Date('2026-12-27T14:01:00.000Z')
      html = fixtureHtml(1010, [['Alice', 112]])
      rows = [
        makeRow({
          clan_id: TARGET_CLAN_ID,
          pos: 0,
          rating: 1010,
          battles: 11,
          wins: 6,
          transactions: ['1', '2'],
        }),
      ]
      const battle = await pollOnce(db, config, deps)
      expect(battle.events[0]?.event.event_type).toBe('battle')
      expect(battle.pendingCount).toBe(1)
      expect(appended).toHaveLength(1)
      const firstRecord = appended[0]
      expect(firstRecord).toMatchObject({ type: 'sqb_event', event_type: 'battle' })
      expect(JSON.stringify(firstRecord)).not.toContain('activity')

      now = new Date('2026-12-27T14:02:00.000Z')
      const failingDeps = {
        ...deps,
        fetchClanHtml: async (): Promise<string> => {
          throw new Error('network down')
        },
      }
      await expect(pollOnce(db, config, failingDeps)).rejects.toThrow('network down')
      const latestPoll = db
        .query<PollRunRow, []>('SELECT * FROM poll_runs ORDER BY id DESC LIMIT 1')
        .get()
      expect(latestPoll?.ok).toBe(0)
      expect(latestPoll?.error).toBe('network down')
      const stored = db
        .query<{ rating: number; battles: number }, [string]>(
          'SELECT rating, battles FROM leaderboard_clans WHERE clan_id = ?',
        )
        .get(TARGET_CLAN_ID)
      expect(stored).toEqual({ rating: 1010, battles: 11 })
      expect(db.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM sqb_events').get()?.count).toBe(1)

      now = new Date('2026-12-27T14:03:00.000Z')
      rows = [
        ...rows,
        makeRow({
          clan_id: '200',
          pos: 21,
          name: 'Resolved Opponent',
          tag: 'RES',
          rating: 990,
          transactions: ['777', '2'],
        }),
      ]
      const resolved = await pollOnce(db, config, deps)
      expect(resolved.events).toEqual([])
      expect(resolved.pendingCount).toBe(0)
      expect(resolved.resolvedPending).toHaveLength(1)
      expect(appended).toHaveLength(2)
      const secondRecord = appended[1]
      expect(secondRecord).toMatchObject({ type: 'opponent_resolved', transaction_id: '2' })
    } finally {
      db.close()
    }
  })

  test('records baseline states when clan page and leaderboard ratings differ', async () => {
    const db = openSqbDatabase(':memory:')
    const config = testConfig({ opponentRatingWindow: 0 })
    const now = new Date('2026-12-27T14:00:00.000Z')
    const rows = [
      makeRow({
        clan_id: TARGET_CLAN_ID,
        pos: 0,
        rating: 1010,
        battles: 10,
        wins: 5,
        transactions: ['1'],
      }),
    ]
    try {
      const result = await pollOnce(db, config, {
        fetchClanHtml: async (): Promise<string> =>
          fixtureHtml(1000, [['Alice', 100]]),
        fetchPage: async (page: number): Promise<ReturnType<typeof makeRow>[]> =>
          page === 1 ? rows : [],
        now: (): Date => now,
        appendEvents: (): void => {},
      })
      expect(result.baseline).toBe(true)
      expect(result.events).toEqual([])
      const latestPoll = db
        .query<PollRunRow, []>('SELECT * FROM poll_runs ORDER BY id DESC LIMIT 1')
        .get()
      expect(latestPoll?.ok).toBe(1)
      expect(latestPoll?.error).toBeNull()
      const clanState = db
        .query<{ rating: number }, []>('SELECT rating FROM clan_page_state')
        .get()
      expect(clanState?.rating).toBe(1000)
      const leaderboard = db
        .query<{ rating: number }, [string]>(
          'SELECT rating FROM leaderboard_clans WHERE clan_id = ?',
        )
        .get(TARGET_CLAN_ID)
      expect(leaderboard?.rating).toBe(1010)
    } finally {
      db.close()
    }
  })
})

import { describe, expect, test } from 'bun:test'
import { deriveClanJoinDates } from './clan-join-dates'
import { openMemberDatabase } from './db'

function insertMember(
  db: ReturnType<typeof openMemberDatabase>,
  memberId: number,
  nickname: string,
  joinedAt: string | null,
  source: 'discord_placeholder' | 'warthunder_squadron' | 'manual' = 'discord_placeholder',
): void {
  db.run(
    `INSERT INTO members (member_id, nickname, joined_at, is_former, joined_at_source)
     VALUES (?, ?, ?, 0, ?)`,
    [memberId, nickname, joinedAt, source],
  )
}

function insertDiscord(
  db: ReturnType<typeof openMemberDatabase>,
  memberId: number,
  discordId: string,
  joinedAt: string,
): void {
  db.run(
    `INSERT INTO discord_accounts (
       discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
     ) VALUES (?, ?, ?, NULL, NULL, ?, 1)`,
    [discordId, memberId, `user${memberId}`, joinedAt],
  )
  db.run(
    `INSERT INTO discord_group_events (
       message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
     ) VALUES (?, ?, 'join', ?, NULL, 'carl_bot_embed', 'auto', ?)`,
    [`join${discordId}`, discordId, joinedAt, '2026-01-01T00:00:00.000Z'],
  )
}

function insertSquadron(
  db: ReturnType<typeof openMemberDatabase>,
  memberId: number,
  wtId: string,
  joinedAt: string,
): void {
  db.run(
    `INSERT INTO warthunder_accounts (
       wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
     ) VALUES (?, ?, ?, 'main', '7BOW', 'Private', ?)`,
    [wtId, memberId, `wt${memberId}`, joinedAt],
  )
}

function setupDatabase() {
  const db = openMemberDatabase(':memory:')
  // 1: same day match
  insertMember(db, 1, 'SameDay', '2024-05-01T10:00:00.000Z')
  insertDiscord(db, 1, '101', '2024-05-01T10:00:00.000Z')
  insertSquadron(db, 1, 'w1', '2024-05-01T00:00:00.000Z')
  // 2: next day match
  insertMember(db, 2, 'NextDay', '2024-05-01T10:00:00.000Z')
  insertDiscord(db, 2, '102', '2024-05-01T10:00:00.000Z')
  insertSquadron(db, 2, 'w2', '2024-05-02T00:00:00.000Z')
  // 3: two days after -> placeholder
  insertMember(db, 3, 'TwoDays', '2024-05-01T10:00:00.000Z')
  insertDiscord(db, 3, '103', '2024-05-01T10:00:00.000Z')
  insertSquadron(db, 3, 'w3', '2024-05-03T00:00:00.000Z')
  // 4: squadron before discord join -> placeholder
  insertMember(db, 4, 'Before', '2024-05-02T10:00:00.000Z')
  insertDiscord(db, 4, '104', '2024-05-02T10:00:00.000Z')
  insertSquadron(db, 4, 'w4', '2024-05-01T00:00:00.000Z')
  // 5: no WT, remains placeholder
  insertMember(db, 5, 'NoWT', '2024-05-01T10:00:00.000Z')
  insertDiscord(db, 5, '105', '2024-05-01T10:00:00.000Z')
  // 6: manual date is preserved even if WT matches
  insertMember(db, 6, 'Manual', '2020-01-01T00:00:00.000Z', 'manual')
  insertDiscord(db, 6, '106', '2024-05-01T10:00:00.000Z')
  insertSquadron(db, 6, 'w6', '2024-05-01T00:00:00.000Z')
  // 7: multiple WT rows -> earliest matching row selected
  insertMember(db, 7, 'MultipleWT', '2024-05-01T10:00:00.000Z')
  insertDiscord(db, 7, '107', '2024-05-01T10:00:00.000Z')
  insertSquadron(db, 7, 'w7a', '2024-05-02T00:00:00.000Z')
  insertSquadron(db, 7, 'w7b', '2024-05-01T00:00:00.000Z')
  return db
}

describe('deriveClanJoinDates', () => {
  test('confirms matching WT squadron dates, preserves manual rows, and is idempotent', () => {
    const db = setupDatabase()
    try {
      const dry = deriveClanJoinDates(db, { dryRun: true })
      expect(dry).toMatchObject({
        processed: 7,
        confirmed: 3,
        unconfirmed: 3,
        manualSkipped: 1,
        updated: 3,
        unchanged: 3,
        dryRun: true,
      })
      expect(dry.matches.map((match) => [match.member_id, match.wt_id, match.day_offset])).toEqual([
        [1, 'w1', 0],
        [2, 'w2', 1],
        [7, 'w7b', 0],
      ])
      expect(
        db
          .query<{ joined_at_source: string }, [number]>(
            'SELECT joined_at_source FROM members WHERE member_id = ?',
          )
          .get(1),
      ).toEqual({ joined_at_source: 'discord_placeholder' })

      const applied = deriveClanJoinDates(db, { dryRun: false })
      expect(applied.updated).toBe(3)
      const rows = db
        .query<
          {
            member_id: number
            joined_at: string | null
            joined_at_source: string
          },
          []
        >('SELECT member_id, joined_at, joined_at_source FROM members ORDER BY member_id')
        .all()
      expect(rows).toEqual([
        {
          member_id: 1,
          joined_at: '2024-05-01T00:00:00.000Z',
          joined_at_source: 'warthunder_squadron',
        },
        {
          member_id: 2,
          joined_at: '2024-05-02T00:00:00.000Z',
          joined_at_source: 'warthunder_squadron',
        },
        {
          member_id: 3,
          joined_at: '2024-05-01T10:00:00.000Z',
          joined_at_source: 'discord_placeholder',
        },
        {
          member_id: 4,
          joined_at: '2024-05-02T10:00:00.000Z',
          joined_at_source: 'discord_placeholder',
        },
        {
          member_id: 5,
          joined_at: '2024-05-01T10:00:00.000Z',
          joined_at_source: 'discord_placeholder',
        },
        {
          member_id: 6,
          joined_at: '2020-01-01T00:00:00.000Z',
          joined_at_source: 'manual',
        },
        {
          member_id: 7,
          joined_at: '2024-05-01T00:00:00.000Z',
          joined_at_source: 'warthunder_squadron',
        },
      ])
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])

      const rerun = deriveClanJoinDates(db, { dryRun: false })
      expect(rerun).toMatchObject({
        confirmed: 3,
        unconfirmed: 3,
        updated: 0,
        unchanged: 6,
        manualSkipped: 1,
      })
    } finally {
      db.close()
    }
  })

  test('resets previously confirmed rows to the Discord placeholder if the match disappears', () => {
    const db = openMemberDatabase(':memory:')
    try {
      insertMember(db, 1, 'ResetMe', '2024-05-01T00:00:00.000Z', 'warthunder_squadron')
      insertDiscord(db, 1, '101', '2024-05-01T10:00:00.000Z')
      const result = deriveClanJoinDates(db, { dryRun: false })
      expect(result).toMatchObject({ confirmed: 0, unconfirmed: 1, updated: 1 })
      expect(
        db
          .query<{ joined_at: string | null; joined_at_source: string }, [number]>(
            'SELECT joined_at, joined_at_source FROM members WHERE member_id = ?',
          )
          .get(1),
      ).toEqual({
        joined_at: '2024-05-01T10:00:00.000Z',
        joined_at_source: 'discord_placeholder',
      })
    } finally {
      db.close()
    }
  })
})

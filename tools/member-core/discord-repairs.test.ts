import { describe, expect, test } from 'bun:test'
import { openMemberDatabase } from './db'
import { addMissingLeaveEvents, syntheticLeaveMessageId } from './discord-repairs'

const INCIDENT_AT = '2021-04-23T03:40:10.750Z'

function insertAccount(
  db: ReturnType<typeof openMemberDatabase>,
  discordId: string,
  username: string | null,
): void {
  db.run(
    `INSERT INTO discord_accounts (
       discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
     ) VALUES (?, NULL, ?, NULL, NULL, NULL, 0)`,
    [discordId, username],
  )
}

function insertEvent(
  db: ReturnType<typeof openMemberDatabase>,
  input: {
    message_id: string
    discord_id: string
    event_type: 'join' | 'leave' | 'ban'
    event_at: string
    username?: string | null
    source_format?: string
  },
): void {
  db.run(
    `INSERT INTO discord_group_events (
       message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'auto', ?)`,
    [
      input.message_id,
      input.discord_id,
      input.event_type,
      input.event_at,
      input.username ?? null,
      input.source_format ?? 'carl_bot_plain',
      '2026-01-01T00:00:00.000Z',
    ],
  )
}

describe('addMissingLeaveEvents', () => {
  test('inserts synthetic leaves for rejoiners and accounts with no later events', () => {
    const db = openMemberDatabase(':memory:')
    try {
      insertAccount(db, '100', 'Rejoiner')
      insertAccount(db, '200', 'NeverRejoined')
      insertAccount(db, '300', 'LeftBefore')
      insertAccount(db, '400', 'LeftAfter')
      insertAccount(db, '500', 'BannedAfter')
      insertAccount(db, '600', 'JoinedAfterOnly')

      insertEvent(db, {
        message_id: '1',
        discord_id: '100',
        event_type: 'join',
        event_at: '2020-05-01T00:00:00.000Z',
        username: 'Rejoiner',
      })
      insertEvent(db, {
        message_id: '2',
        discord_id: '100',
        event_type: 'join',
        event_at: '2021-04-23T06:00:00.000Z',
        username: 'RejoinerNew',
      })
      insertEvent(db, {
        message_id: '3',
        discord_id: '200',
        event_type: 'join',
        event_at: '2020-06-01T00:00:00.000Z',
        username: 'NeverRejoined',
      })
      insertEvent(db, {
        message_id: '4',
        discord_id: '300',
        event_type: 'join',
        event_at: '2020-07-01T00:00:00.000Z',
      })
      insertEvent(db, {
        message_id: '5',
        discord_id: '300',
        event_type: 'leave',
        event_at: '2021-04-23T03:00:00.000Z',
      })
      insertEvent(db, {
        message_id: '6',
        discord_id: '300',
        event_type: 'join',
        event_at: '2021-05-01T00:00:00.000Z',
      })
      insertEvent(db, {
        message_id: '7',
        discord_id: '400',
        event_type: 'join',
        event_at: '2020-08-01T00:00:00.000Z',
      })
      insertEvent(db, {
        message_id: '8',
        discord_id: '400',
        event_type: 'leave',
        event_at: '2021-04-23T13:15:54.922Z',
      })
      insertEvent(db, {
        message_id: '9',
        discord_id: '500',
        event_type: 'join',
        event_at: '2021-02-12T10:31:16.960Z',
      })
      insertEvent(db, {
        message_id: '10',
        discord_id: '500',
        event_type: 'ban',
        event_at: '2021-04-23T13:15:54.922Z',
      })
      insertEvent(db, {
        message_id: '11',
        discord_id: '600',
        event_type: 'join',
        event_at: '2021-04-23T06:00:00.000Z',
      })

      const dry = addMissingLeaveEvents(db, {
        incidentAt: INCIDENT_AT,
        sourceFormat: 'security_breach_repair',
        dryRun: true,
      })
      expect(dry.candidates.map((candidate) => candidate.discord_id)).toEqual(['100', '200'])
      expect(dry.inserted).toBe(2)
      expect(
        db
          .query<{ n: number }, []>(
            "SELECT COUNT(*) AS n FROM discord_group_events WHERE source_format = 'security_breach_repair'",
          )
          .get()?.n,
      ).toBe(0)

      const applied = addMissingLeaveEvents(db, {
        incidentAt: INCIDENT_AT,
        sourceFormat: 'security_breach_repair',
        dryRun: false,
      })
      expect(applied.inserted).toBe(2)
      expect(applied.candidates[0]).toEqual({
        discord_id: '100',
        username: 'Rejoiner',
        last_join_at: '2020-05-01T00:00:00.000Z',
        next_event_type: 'join',
        next_event_at: '2021-04-23T06:00:00.000Z',
        message_id: syntheticLeaveMessageId(INCIDENT_AT, '100'),
      })
      expect(applied.candidates[1]).toMatchObject({
        discord_id: '200',
        next_event_type: null,
        next_event_at: null,
      })

      const synthetic = db
        .query<
          {
            message_id: string
            discord_id: string
            event_type: string
            event_at: string
            username: string | null
            source_format: string
            source: string
          },
          []
        >(
          `SELECT message_id, discord_id, event_type, event_at, username, source_format, source
           FROM discord_group_events
           WHERE source_format = 'security_breach_repair'
           ORDER BY discord_id`,
        )
        .all()
      expect(synthetic).toEqual([
        {
          message_id: syntheticLeaveMessageId(INCIDENT_AT, '100'),
          discord_id: '100',
          event_type: 'leave',
          event_at: INCIDENT_AT,
          username: 'Rejoiner',
          source_format: 'security_breach_repair',
          source: 'auto',
        },
        {
          message_id: syntheticLeaveMessageId(INCIDENT_AT, '200'),
          discord_id: '200',
          event_type: 'leave',
          event_at: INCIDENT_AT,
          username: 'NeverRejoined',
          source_format: 'security_breach_repair',
          source: 'auto',
        },
      ])

      const rerun = addMissingLeaveEvents(db, {
        incidentAt: INCIDENT_AT,
        sourceFormat: 'security_breach_repair',
        dryRun: false,
      })
      expect(rerun.candidates).toEqual([])
      expect(rerun.inserted).toBe(0)
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })
})

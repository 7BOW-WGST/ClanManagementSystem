import { describe, expect, test } from 'bun:test'
import { openMemberDatabase } from './db'
import {
  parseServerMembers,
  resolveKickDiscordLinks,
  syntheticKickLeaveMessageId,
} from './kick-discord-links'

function insertAccount(
  db: ReturnType<typeof openMemberDatabase>,
  discordId: string,
): void {
  db.run(
    `INSERT INTO discord_accounts (
       discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
     ) VALUES (?, NULL, NULL, NULL, NULL, NULL, 0)`,
    [discordId],
  )
}

function insertKick(
  db: ReturnType<typeof openMemberDatabase>,
  messageId: string,
  discordId: string,
  eventAt: string,
): void {
  db.run(
    `INSERT INTO member_lifecycle_events (
       event_key, message_id, discord_id, event_type, event_at, reason, kick_category,
       source_format, source, recorded_at
     ) VALUES (?, ?, ?, 'kick', ?, 'za brak aktywności', 'inactivity', 'plac_apelowy_kick', 'auto', ?)`,
    [
      `plac_apelowy:${messageId}:kick:${discordId}`,
      messageId,
      discordId,
      eventAt,
      '2026-01-01T00:00:00.000Z',
    ],
  )
}

function insertEvent(
  db: ReturnType<typeof openMemberDatabase>,
  input: {
    message_id: string
    discord_id: string
    event_type: 'join' | 'leave' | 'ban'
    event_at: string
    source_format?: string
  },
): void {
  db.run(
    `INSERT INTO discord_group_events (
       message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
     ) VALUES (?, ?, ?, ?, NULL, ?, 'auto', ?)`,
    [
      input.message_id,
      input.discord_id,
      input.event_type,
      input.event_at,
      input.source_format ?? 'carl_bot_embed',
      '2026-01-01T00:00:00.000Z',
    ],
  )
}

describe('parseServerMembers', () => {
  test('returns unique current server member IDs and snapshot metadata', () => {
    const snapshot = parseServerMembers({
      meta: { fetched_at: '2026-12-27T00:00:00.000Z' },
      members: [{ discord_id: '1' }, { discord_id: '2' }, { discord_id: '1' }],
    })
    expect(snapshot.ids).toEqual(new Set(['1', '2']))
    expect(snapshot.memberCount).toBe(2)
    expect(snapshot.fetchedAt).toBe('2026-12-27T00:00:00.000Z')
    expect(() => parseServerMembers({ members: [{ discord_id: 'bad' }] })).toThrow(
      'members[0].discord_id must be numeric',
    )
  })
})

describe('resolveKickDiscordLinks', () => {
  test('resolves linked, synthetic, and no-Discord-leave cases and is rebuild-safe', () => {
    const db = openMemberDatabase(':memory:')
    try {
      const ids = ['1', '2', '3', '4', '5', '6', '7', '8']
      for (const id of ids) {
        insertAccount(db, id)
      }

      const kickTime = '2024-01-01T10:00:00.000Z'
      for (const id of ['1', '2', '3', '4', '5', '6', '7']) {
        insertKick(db, '1000', id, kickTime)
      }
      insertKick(db, '2000', '8', '2024-01-01T12:00:00.000Z')

      // 1: real leave shortly before the kick announcement.
      insertEvent(db, {
        message_id: '9001',
        discord_id: '1',
        event_type: 'leave',
        event_at: '2024-01-01T09:59:00.000Z',
      })
      // 2: real leave before the next kick message.
      insertEvent(db, {
        message_id: '9002',
        discord_id: '2',
        event_type: 'leave',
        event_at: '2024-01-01T11:00:00.000Z',
      })
      // 3: real leave only after the next kick message appeared.
      insertEvent(db, {
        message_id: '9003',
        discord_id: '3',
        event_type: 'leave',
        event_at: '2024-01-01T13:00:00.000Z',
      })
      // 4: later join without a leave -> missing leave.
      insertEvent(db, {
        message_id: '9004',
        discord_id: '4',
        event_type: 'join',
        event_at: '2024-01-01T10:30:00.000Z',
      })
      // 6: not on server, no later event -> missing leave.
      // 7: security breach synthetic leave must not be linked.
      insertEvent(db, {
        message_id: '9007',
        discord_id: '7',
        event_type: 'leave',
        event_at: '2024-01-01T10:10:00.000Z',
        source_format: 'security_breach_repair',
      })

      const serverMembers = new Set(['5', '8'])
      const dry = resolveKickDiscordLinks(db, serverMembers, { dryRun: true })
      expect(dry.totalKicks).toBe(8)
      expect(dry.linked).toBe(2)
      expect(dry.syntheticLeave).toBe(3)
      expect(dry.noDiscordLeave).toBe(3)
      expect(dry.methods).toEqual({
        pre_kick_window: 1,
        before_next_kick_message: 1,
        left_after_next_kick_message: 1,
        missing_leave_later_join: 1,
        still_on_server: 2,
        missing_leave_not_on_server: 2,
      })
      expect(
        db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM member_kick_discord_links').get()?.n,
      ).toBe(0)

      const applied = resolveKickDiscordLinks(db, serverMembers, { dryRun: false })
      expect(applied.syntheticLeave).toBe(3)

      const resolutions = db
        .query<
          {
            kick_event_key: string
            resolution: string
            discord_event_message_id: string | null
            time_delta_seconds: number | null
            match_method: string
          },
          []
        >(
          `SELECT kick_event_key, resolution, discord_event_message_id, time_delta_seconds, match_method
           FROM member_kick_discord_links
           WHERE kick_event_key IN (
             'plac_apelowy:1000:kick:1',
             'plac_apelowy:1000:kick:2',
             'plac_apelowy:1000:kick:3',
             'plac_apelowy:1000:kick:4',
             'plac_apelowy:1000:kick:5',
             'plac_apelowy:1000:kick:6',
             'plac_apelowy:1000:kick:7',
             'plac_apelowy:2000:kick:8'
           )
           ORDER BY kick_event_key`,
        )
        .all()
      const byKey = new Map(resolutions.map((row) => [row.kick_event_key, row]))
      expect(byKey.get('plac_apelowy:1000:kick:1')).toEqual({
        kick_event_key: 'plac_apelowy:1000:kick:1',
        resolution: 'linked',
        discord_event_message_id: '9001',
        time_delta_seconds: -60,
        match_method: 'pre_kick_window',
      })
      expect(byKey.get('plac_apelowy:1000:kick:2')).toEqual({
        kick_event_key: 'plac_apelowy:1000:kick:2',
        resolution: 'linked',
        discord_event_message_id: '9002',
        time_delta_seconds: 3600,
        match_method: 'before_next_kick_message',
      })
      expect(byKey.get('plac_apelowy:1000:kick:3')).toEqual({
        kick_event_key: 'plac_apelowy:1000:kick:3',
        resolution: 'no_discord_leave',
        discord_event_message_id: null,
        time_delta_seconds: null,
        match_method: 'left_after_next_kick_message',
      })
      expect(byKey.get('plac_apelowy:1000:kick:4')).toEqual({
        kick_event_key: 'plac_apelowy:1000:kick:4',
        resolution: 'synthetic_leave',
        discord_event_message_id: syntheticKickLeaveMessageId('1000', '4'),
        time_delta_seconds: 0,
        match_method: 'missing_leave_later_join',
      })
      expect(byKey.get('plac_apelowy:1000:kick:5')).toMatchObject({
        resolution: 'no_discord_leave',
        match_method: 'still_on_server',
      })
      expect(byKey.get('plac_apelowy:1000:kick:6')).toMatchObject({
        resolution: 'synthetic_leave',
        match_method: 'missing_leave_not_on_server',
      })
      expect(byKey.get('plac_apelowy:1000:kick:7')).toMatchObject({
        resolution: 'synthetic_leave',
        match_method: 'missing_leave_not_on_server',
      })

      const synthetic = db
        .query<
          {
            message_id: string
            discord_id: string
            event_type: string
            event_at: string
            source_format: string
            source: string
          },
          []
        >(
          `SELECT message_id, discord_id, event_type, event_at, source_format, source
           FROM discord_group_events
           WHERE source_format = 'plac_apelowy_kick_repair'
           ORDER BY discord_id`,
        )
        .all()
      expect(synthetic).toEqual([
        {
          message_id: syntheticKickLeaveMessageId('1000', '4'),
          discord_id: '4',
          event_type: 'leave',
          event_at: kickTime,
          source_format: 'plac_apelowy_kick_repair',
          source: 'auto',
        },
        {
          message_id: syntheticKickLeaveMessageId('1000', '6'),
          discord_id: '6',
          event_type: 'leave',
          event_at: kickTime,
          source_format: 'plac_apelowy_kick_repair',
          source: 'auto',
        },
        {
          message_id: syntheticKickLeaveMessageId('1000', '7'),
          discord_id: '7',
          event_type: 'leave',
          event_at: kickTime,
          source_format: 'plac_apelowy_kick_repair',
          source: 'auto',
        },
      ])
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])

      const rerun = resolveKickDiscordLinks(db, serverMembers, { dryRun: false })
      expect(rerun).toMatchObject({
        totalKicks: 8,
        linked: 2,
        syntheticLeave: 3,
        noDiscordLeave: 3,
      })
      expect(
        db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM member_kick_discord_links').get()?.n,
      ).toBe(8)
      expect(
        db
          .query<{ n: number }, []>(
            "SELECT COUNT(*) AS n FROM discord_group_events WHERE source_format = 'plac_apelowy_kick_repair'",
          )
          .get()?.n,
      ).toBe(3)
    } finally {
      db.close()
    }
  })
})

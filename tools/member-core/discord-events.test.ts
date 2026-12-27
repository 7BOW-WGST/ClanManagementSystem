import { describe, expect, test } from 'bun:test'
import { openMemberDatabase } from './db'
import { importDiscordEvents, parseDiscordEvents } from './discord-events'
import { importDiscordRoster, type RosterMember } from './discord-roster'

function event(
  input: Partial<{
    message_id: string
    discord_id: string
    username: string | null
    type: 'join' | 'leave' | 'ban'
    event_at: string
    source_format: string
  }> = {},
) {
  return {
    message_id: '900000000000000001',
    discord_id: '200',
    username: 'Event User',
    type: 'join' as const,
    event_at: '2026-01-01T00:00:00.000Z',
    source_format: 'carl_bot_embed',
    ...input,
  }
}

function payload(events: unknown[]): unknown {
  return { meta: {}, events, unparsed: [] }
}

function rosterMember(discordId: string, username: string): RosterMember {
  return {
    discord_id: discordId,
    username,
    global_name: null,
    server_name: null,
    joined_at: '2026-01-01T00:00:00.000Z',
    matched_role_ids: [],
  }
}

describe('parseDiscordEvents', () => {
  test('validates required fields, event types, timestamps, and duplicates', () => {
    expect(parseDiscordEvents(payload([event()]))).toEqual([
      {
        message_id: '900000000000000001',
        discord_id: '200',
        username: 'Event User',
        event_type: 'join',
        event_at: '2026-01-01T00:00:00.000Z',
        source_format: 'carl_bot_embed',
      },
    ])
    expect(() => parseDiscordEvents({})).toThrow('events array')
    expect(() => parseDiscordEvents(payload([event({ type: 'kick' as 'join' })]))).toThrow(
      'events[0].type must be one of join, leave, ban',
    )
    expect(() => parseDiscordEvents(payload([event({ event_at: 'bad' })]))).toThrow(
      'Invalid events[0].event_at',
    )
    expect(() =>
      parseDiscordEvents(
        payload([
          event({ message_id: '1' }),
          event({ message_id: '1', discord_id: '201' }),
        ]),
      ),
    ).toThrow('Duplicate message_id')
  })
})

describe('importDiscordEvents', () => {
  test('dry-runs, links existing accounts, creates unlinked accounts, and is idempotent', () => {
    const db = openMemberDatabase(':memory:')
    try {
      db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (1, ?, ?)', [
        'Member One',
        '2024-01-01T00:00:00.000Z',
      ])
      db.run(
        `INSERT INTO discord_accounts (
           discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
         ) VALUES (?, ?, ?, NULL, NULL, ?, 1)`,
        ['100', 1, 'member_one', '2024-01-01T00:00:00.000Z'],
      )

      const events = payload([
        event({ message_id: '1001', discord_id: '100', username: 'Member One', type: 'join' }),
        event({
          message_id: '1002',
          discord_id: '200',
          username: 'Visitor',
          type: 'leave',
          event_at: '2026-01-02T00:00:00.000Z',
        }),
        event({
          message_id: '1003',
          discord_id: '200',
          username: null,
          type: 'ban',
          event_at: '2026-01-03T00:00:00.000Z',
        }),
      ])

      const dryRun = importDiscordEvents(db, events, { dryRun: true })
      expect(dryRun).toEqual({
        processed: 3,
        inserted: 3,
        updated: 0,
        unchanged: 0,
        accountsCreated: 1,
        eventsLinked: 1,
        eventsUnlinked: 2,
        dryRun: true,
      })
      expect(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM discord_accounts').get()?.n).toBe(1)
      expect(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM discord_group_events').get()?.n).toBe(0)

      const applied = importDiscordEvents(db, events, { dryRun: false })
      expect(applied).toEqual({
        processed: 3,
        inserted: 3,
        updated: 0,
        unchanged: 0,
        accountsCreated: 1,
        eventsLinked: 1,
        eventsUnlinked: 2,
        dryRun: false,
      })

      const accounts = db
        .query<
          {
            discord_id: string
            member_id: number | null
            username: string | null
            in_latest_roster: number
          },
          []
        >(
          `SELECT discord_id, member_id, username, in_latest_roster
           FROM discord_accounts
           ORDER BY discord_id`,
        )
        .all()
      expect(accounts).toEqual([
        { discord_id: '100', member_id: 1, username: 'member_one', in_latest_roster: 1 },
        { discord_id: '200', member_id: null, username: 'Visitor', in_latest_roster: 0 },
      ])

      const storedEvents = db
        .query<
          {
            message_id: string
            discord_id: string
            event_type: string
            event_at: string
            username: string | null
            source: string
          },
          []
        >(
          `SELECT message_id, discord_id, event_type, event_at, username, source
           FROM discord_group_events
           ORDER BY message_id`,
        )
        .all()
      expect(storedEvents).toEqual([
        {
          message_id: '1001',
          discord_id: '100',
          event_type: 'join',
          event_at: '2026-01-01T00:00:00.000Z',
          username: 'Member One',
          source: 'auto',
        },
        {
          message_id: '1002',
          discord_id: '200',
          event_type: 'leave',
          event_at: '2026-01-02T00:00:00.000Z',
          username: 'Visitor',
          source: 'auto',
        },
        {
          message_id: '1003',
          discord_id: '200',
          event_type: 'ban',
          event_at: '2026-01-03T00:00:00.000Z',
          username: null,
          source: 'auto',
        },
      ])
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])

      const rerun = importDiscordEvents(db, events, { dryRun: false })
      expect(rerun).toMatchObject({
        inserted: 0,
        updated: 0,
        unchanged: 3,
        accountsCreated: 0,
      })

      const changed = payload([
        event({ message_id: '1003', discord_id: '200', username: 'Renamed', type: 'leave' }),
      ])
      expect(importDiscordEvents(db, changed, { dryRun: false })).toMatchObject({
        inserted: 0,
        updated: 1,
        unchanged: 0,
      })
    } finally {
      db.close()
    }
  })

  test('roster import links an event-created account without creating a duplicate', () => {
    const db = openMemberDatabase(':memory:')
    try {
      importDiscordEvents(
        db,
        payload([event({ message_id: '2001', discord_id: '200', username: 'Visitor' })]),
        { dryRun: false },
      )

      importDiscordRoster(db, [rosterMember('200', 'visitor_now')])

      const account = db
        .query<
          {
            discord_id: string
            member_id: number | null
            username: string | null
            in_latest_roster: number
          },
          [string]
        >(
          `SELECT discord_id, member_id, username, in_latest_roster
           FROM discord_accounts
           WHERE discord_id = ?`,
        )
        .get('200')
      expect(account).toEqual({
        discord_id: '200',
        member_id: 1,
        username: 'visitor_now',
        in_latest_roster: 1,
      })
      expect(
        db
          .query<{ n: number }, []>(
            "SELECT COUNT(*) AS n FROM discord_group_events WHERE discord_id = '200'",
          )
          .get()?.n,
      ).toBe(1)
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })
})

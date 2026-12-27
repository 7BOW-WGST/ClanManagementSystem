import { describe, expect, test } from 'bun:test'
import { importApelEvents, lifecycleEventKey, parseApelEvents } from './apel-events'
import { openMemberDatabase } from './db'

function kick(
  input: Partial<{
    message_id: string
    discord_id: string
    event_at: string
    kick_category: 'inactivity' | 'disciplinary'
    reason: string | null
    source_format: string
  }> = {},
) {
  return {
    message_id: '1001',
    discord_id: '200',
    username: null,
    event_at: '2026-01-01T00:00:00.000Z',
    kick_category: 'inactivity' as const,
    reason: 'za brak aktywności',
    source_format: 'plac_apelowy_kick',
    ...input,
  }
}

function payload(kickEvents: unknown[], unresolved: unknown[] = []): unknown {
  return { meta: {}, kick_events: kickEvents, unresolved }
}

describe('parseApelEvents', () => {
  test('validates kick fields, categories, timestamps, and duplicates', () => {
    expect(parseApelEvents(payload([kick()]))).toEqual({
      events: [
        {
          message_id: '1001',
          discord_id: '200',
          event_at: '2026-01-01T00:00:00.000Z',
          kick_category: 'inactivity',
          reason: 'za brak aktywności',
          source_format: 'plac_apelowy_kick',
        },
      ],
      unresolvedCount: 0,
    })
    expect(() => parseApelEvents({})).toThrow('kick_events array')
    expect(() =>
      parseApelEvents(payload([kick({ kick_category: 'other' as 'inactivity' })])),
    ).toThrow('kick_category must be inactivity or disciplinary')
    expect(() => parseApelEvents(payload([kick({ event_at: 'bad' })]))).toThrow(
      'Invalid kick_events[0].event_at',
    )
    expect(() =>
      parseApelEvents(payload([kick({ message_id: '1' }), kick({ message_id: '1' })])),
    ).toThrow('Duplicate kick event')
  })
})

describe('importApelEvents', () => {
  test('dry-runs, imports categorized kicks, creates missing accounts, and is idempotent', () => {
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

      const events = payload(
        [
          kick({ message_id: '1', discord_id: '100', reason: 'za brak aktywności' }),
          kick({
            message_id: '2',
            discord_id: '100',
            event_at: '2024-09-16T19:16:39.007Z',
            kick_category: 'disciplinary',
            reason: 'za pisanie wyjątkowych głupot po wyrzuceniu',
          }),
          kick({
            message_id: '3',
            discord_id: '200',
            event_at: '2024-01-02T00:00:00.000Z',
            reason: 'za toksyczność',
            kick_category: 'disciplinary',
          }),
        ],
        [{ message_id: '9', unresolved_reason: 'no_user_id' }],
      )

      const dry = importApelEvents(db, events, { dryRun: true })
      expect(dry).toEqual({
        processed: 3,
        inserted: 3,
        updated: 0,
        unchanged: 0,
        accountsCreated: 1,
        eventsLinked: 2,
        eventsUnlinked: 1,
        unresolvedSkipped: 1,
        dryRun: true,
      })
      expect(
        db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM member_lifecycle_events').get()?.n,
      ).toBe(0)
      expect(
        db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM discord_accounts').get()?.n,
      ).toBe(1)

      const applied = importApelEvents(db, events, { dryRun: false })
      expect(applied).toEqual({
        processed: 3,
        inserted: 3,
        updated: 0,
        unchanged: 0,
        accountsCreated: 1,
        eventsLinked: 2,
        eventsUnlinked: 1,
        unresolvedSkipped: 1,
        dryRun: false,
      })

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
        member_id: null,
        username: null,
        in_latest_roster: 0,
      })

      const stored = db
        .query<
          {
            event_key: string
            message_id: string
            discord_id: string
            event_type: string
            event_at: string
            reason: string | null
            kick_category: string | null
            source: string
          },
          []
        >(
          `SELECT event_key, message_id, discord_id, event_type, event_at, reason,
                  kick_category, source
           FROM member_lifecycle_events
           ORDER BY message_id`,
        )
        .all()
      expect(stored).toEqual([
        {
          event_key: lifecycleEventKey('1', '100'),
          message_id: '1',
          discord_id: '100',
          event_type: 'kick',
          event_at: '2026-01-01T00:00:00.000Z',
          reason: 'za brak aktywności',
          kick_category: 'inactivity',
          source: 'auto',
        },
        {
          event_key: lifecycleEventKey('2', '100'),
          message_id: '2',
          discord_id: '100',
          event_type: 'kick',
          event_at: '2024-09-16T19:16:39.007Z',
          reason: 'za pisanie wyjątkowych głupot po wyrzuceniu',
          kick_category: 'disciplinary',
          source: 'auto',
        },
        {
          event_key: lifecycleEventKey('3', '200'),
          message_id: '3',
          discord_id: '200',
          event_type: 'kick',
          event_at: '2024-01-02T00:00:00.000Z',
          reason: 'za toksyczność',
          kick_category: 'disciplinary',
          source: 'auto',
        },
      ])
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])

      const rerun = importApelEvents(db, events, { dryRun: false })
      expect(rerun).toMatchObject({
        inserted: 0,
        updated: 0,
        unchanged: 3,
        accountsCreated: 0,
      })

      const changed = payload([
        kick({
          message_id: '3',
          discord_id: '200',
          event_at: '2024-01-02T00:00:00.000Z',
          reason: 'za brak aktywności',
          kick_category: 'inactivity',
        }),
      ])
      expect(importApelEvents(db, changed, { dryRun: false })).toMatchObject({
        inserted: 0,
        updated: 1,
        unchanged: 0,
      })
      expect(
        db
          .query<{ kick_category: string | null; reason: string | null }, [string]>(
            'SELECT kick_category, reason FROM member_lifecycle_events WHERE event_key = ?',
          )
          .get(lifecycleEventKey('3', '200')),
      ).toEqual({ kick_category: 'inactivity', reason: 'za brak aktywności' })
    } finally {
      db.close()
    }
  })
})

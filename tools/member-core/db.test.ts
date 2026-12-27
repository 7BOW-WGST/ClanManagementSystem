import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  openMemberDatabase,
  refreshCurrentNicknames,
  toIsoTimestamp,
} from './db'

interface MemberRow {
  member_id: number
  nickname: string
  joined_at: string | null
}

interface EventRow {
  nickname: string
  source: string
}

function members(db: ReturnType<typeof openMemberDatabase>): MemberRow[] {
  return db
    .query<MemberRow, []>(
      'SELECT member_id, nickname, joined_at FROM members ORDER BY member_id',
    )
    .all()
}

function events(db: ReturnType<typeof openMemberDatabase>): EventRow[] {
  return db
    .query<EventRow, []>(
      'SELECT nickname, source FROM nickname_events ORDER BY nickname_event_id',
    )
    .all()
}

describe('toIsoTimestamp', () => {
  test('normalizes timestamps to ISO 8601 UTC', () => {
    expect(toIsoTimestamp('2020-05-06T22:30:00.000000+00:00')).toBe(
      '2020-05-06T22:30:00.000Z',
    )
    expect(toIsoTimestamp('2020-01-01T00:00:00.000000+00:00')).toBe(
      '2020-01-01T00:00:00.000Z',
    )
    expect(toIsoTimestamp(null)).toBeNull()
  })

  test('rejects invalid timestamps', () => {
    expect(() => toIsoTimestamp('not-a-date', 'event_at')).toThrow('Invalid event_at')
  })
})

describe('refreshCurrentNicknames', () => {
  test('uses manual events and falls back to current placeholders', () => {
    const db = openMemberDatabase(':memory:')
    try {
      db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (1, ?, ?)', [
        'Placeholder One',
        '2020-01-01T00:00:00.000Z',
      ])
      db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (2, ?, ?)', [
        'Placeholder Two',
        '2020-01-01T00:00:00.000Z',
      ])
      db.run(
        `INSERT INTO nickname_events (
           member_id, nickname, event_at, source, recorded_at, created_by
         ) VALUES (1, ?, ?, 'manual', ?, 'owner')`,
        ['Manual One', '2021-01-01T00:00:00.000Z', '2021-01-02T00:00:00.000Z'],
      )

      refreshCurrentNicknames(
        db,
        new Map([
          [1, 'Placeholder One'],
          [2, 'Placeholder Two'],
        ]),
      )

      expect(members(db)).toEqual([
        { member_id: 1, nickname: 'Manual One', joined_at: '2020-01-01T00:00:00.000Z' },
        { member_id: 2, nickname: 'Placeholder Two', joined_at: '2020-01-01T00:00:00.000Z' },
      ])
    } finally {
      db.close()
    }
  })
})

describe('openMemberDatabase migration', () => {
  test('migrates old columns and drops obsolete provenance/reason columns', () => {
    const directory = mkdtempSync(join(tmpdir(), 'member-core-'))
    const path = join(directory, 'members.sqlite')

    try {
      const old = new Database(path, { create: true })
      old.exec('PRAGMA foreign_keys = ON')
      old.exec(`
        CREATE TABLE members (
          id INTEGER PRIMARY KEY,
          nickname TEXT NOT NULL,
          join_date TEXT,
          nickname_source TEXT NOT NULL DEFAULT 'discord_placeholder'
        )
      `)
      old.exec(`
        CREATE TABLE discord_accounts (
          discord_id TEXT PRIMARY KEY,
          member_id INTEGER NOT NULL REFERENCES members(id),
          username TEXT NOT NULL,
          global_name TEXT,
          server_name TEXT,
          joined_at TEXT
        )
      `)
      old.exec(`
        CREATE TABLE nickname_events (
          nickname_event_id INTEGER PRIMARY KEY,
          member_id INTEGER NOT NULL REFERENCES members(id),
          nickname TEXT NOT NULL,
          event_at TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'manual',
          recorded_at TEXT NOT NULL,
          created_by TEXT NOT NULL DEFAULT 'owner',
          reason TEXT
        )
      `)
      old.run('INSERT INTO members (id, nickname, join_date) VALUES (?, ?, ?)', [
        7,
        'Old Placeholder',
        '2020-01-01T00:00:00.000Z',
      ])
      old.run(
        `INSERT INTO discord_accounts (
           discord_id, member_id, username, global_name, server_name, joined_at
         ) VALUES (?, ?, ?, ?, ?, ?)`,
        ['a', 7, 'alpha', null, null, '2020-01-01T00:00:00.000Z'],
      )
      old.run(
        `INSERT INTO nickname_events (
           member_id, nickname, event_at, source, recorded_at, created_by, reason
         ) VALUES (?, ?, ?, 'manual', ?, 'owner', ?)`,
        ['7', 'Old Manual', '2021-01-01T00:00:00.000Z', '2021-01-02T00:00:00.000Z', 'legacy'],
      )
      old.close()

      const db = openMemberDatabase(path)
      try {
        expect(
          db
            .query<{ name: string }, []>('PRAGMA table_info(members)')
            .all()
            .map((column) => column.name),
        ).toEqual(['member_id', 'nickname', 'joined_at', 'is_former', 'joined_at_source'])
        expect(
          db
            .query<{ name: string }, []>('PRAGMA table_info(nickname_events)')
            .all()
            .map((column) => column.name),
        ).toEqual([
          'nickname_event_id',
          'member_id',
          'nickname',
          'event_at',
          'source',
          'recorded_at',
          'created_by',
        ])
        expect(
          db
            .query<{ name: string }, []>('PRAGMA table_info(discord_accounts)')
            .all()
            .map((column) => column.name),
        ).toEqual([
          'discord_id',
          'member_id',
          'username',
          'global_name',
          'server_name',
          'joined_at',
          'in_latest_roster',
        ])
        expect(
          db
            .query<
              {
                discord_id: string
                member_id: number | null
                username: string | null
                in_latest_roster: number
              },
              []
            >('SELECT discord_id, member_id, username, in_latest_roster FROM discord_accounts')
            .all(),
        ).toEqual([{ discord_id: 'a', member_id: 7, username: 'alpha', in_latest_roster: 1 }])
        expect(
          db
            .query<{ name: string }, []>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'discord_group_events'",
            )
            .get()?.name,
        ).toBe('discord_group_events')

        refreshCurrentNicknames(db, new Map([[7, 'Old Placeholder']]))
        expect(members(db)).toEqual([
          {
            member_id: 7,
            nickname: 'Old Manual',
            joined_at: '2020-01-01T00:00:00.000Z',
          },
        ])
        expect(events(db)).toEqual([{ nickname: 'Old Manual', source: 'manual' }])
        expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
      } finally {
        db.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test('rebuilds legacy warthunder_accounts checks to allow utility without losing rows', () => {
    const directory = mkdtempSync(join(tmpdir(), 'member-core-'))
    const path = join(directory, 'members.sqlite')

    try {
      const old = new Database(path, { create: true })
      old.exec('PRAGMA foreign_keys = ON')
      old.exec(`
        CREATE TABLE members (
          member_id INTEGER PRIMARY KEY,
          nickname TEXT NOT NULL,
          joined_at TEXT
        )
      `)
      old.exec(`
        CREATE TABLE warthunder_accounts (
          wt_id TEXT PRIMARY KEY,
          member_id INTEGER REFERENCES members(member_id),
          username TEXT NOT NULL,
          ownership_type TEXT NOT NULL DEFAULT 'main'
            CHECK (ownership_type IN ('main', 'alt', 'borrowed')),
          squadron TEXT
            CHECK (squadron IN ('7BOW', '7BOWs', '7BOWr')),
          squadron_role TEXT,
          squadron_joined_at TEXT
        )
      `)
      old.exec(
        'CREATE INDEX idx_warthunder_accounts_member_id ON warthunder_accounts(member_id)',
      )
      old.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (1, ?, ?)', [
        'Alpha',
        '2020-01-01T00:00:00.000Z',
      ])
      old.run(
        `INSERT INTO warthunder_accounts (
           wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['101', 1, 'Alpha', 'main', '7BOW', 'Commander', '2020-04-28T00:00:00.000Z'],
      )
      old.run(
        `INSERT INTO warthunder_accounts (
           wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['102', null, 'Beta', 'alt', null, null, null],
      )
      old.close()

      let db = openMemberDatabase(path)
      try {
        const preserved = db
          .query<{ wt_id: string; member_id: number | null; ownership_type: string }, []>(
            'SELECT wt_id, member_id, ownership_type FROM warthunder_accounts ORDER BY wt_id',
          )
          .all()
        expect(preserved).toEqual([
          { wt_id: '101', member_id: 1, ownership_type: 'main' },
          { wt_id: '102', member_id: null, ownership_type: 'alt' },
        ])

        const schema = db
          .query<{ sql: string }, []>(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'warthunder_accounts'",
          )
          .get()
        expect(schema?.sql).toContain("'utility'")

        db.run(
          `INSERT INTO warthunder_accounts (
             wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
           ) VALUES (?, ?, ?, 'utility', ?, ?, ?)`,
          ['103', 1, 'Gamma', '7BOWr', 'Private', '2024-01-01T00:00:00.000Z'],
        )
        const indexes = db
          .query<{ name: string }, []>(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'warthunder_accounts'",
          )
          .all()
        expect(indexes.map((index) => index.name)).toContain('idx_warthunder_accounts_member_id')
        expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
      } finally {
        db.close()
      }

      db = openMemberDatabase(path)
      try {
        const row = db
          .query<{ ownership_type: string }, [string]>(
            'SELECT ownership_type FROM warthunder_accounts WHERE wt_id = ?',
          )
          .get('103')
        expect(row?.ownership_type).toBe('utility')
      } finally {
        db.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

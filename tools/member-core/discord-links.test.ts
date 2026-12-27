import { describe, expect, test } from 'bun:test'
import { openMemberDatabase } from './db'
import { importDiscordLinks, parseDiscordLinksCsv } from './discord-links'

function setupDatabase() {
  const db = openMemberDatabase(':memory:')
  db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (1, ?, NULL)', ['Alpha'])
  db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (2, ?, NULL)', ['Bravo'])
  db.run(
    `INSERT INTO discord_accounts (
       discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
     ) VALUES ('100', 1, 'alpha', NULL, NULL, NULL, 1)`,
  )
  db.run(
    `INSERT INTO discord_accounts (
       discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
     ) VALUES ('200', NULL, 'old_alpha', NULL, NULL, NULL, 0)`,
  )
  db.run(
    `INSERT INTO discord_accounts (
       discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
     ) VALUES ('300', 2, 'bravo', NULL, NULL, NULL, 1)`,
  )
  return db
}

describe('parseDiscordLinksCsv', () => {
  test('requires only discord_id and member_id and ignores extra columns', () => {
    expect(
      parseDiscordLinksCsv(
        'discord_id,member_id\n' +
          '200,1\n' +
          '201,2\n',
      ),
    ).toEqual([
      { line: 2, discord_id: '200', member_id: 1 },
      { line: 3, discord_id: '201', member_id: 2 },
    ])

    expect(
      parseDiscordLinksCsv(
        'discord_id,username,member_id,extra\n' +
          '200,old_alpha,1,ignored\n',
      ),
    ).toEqual([{ line: 2, discord_id: '200', member_id: 1 }])
  })

  test('rejects missing columns, invalid values, and duplicates', () => {
    expect(() => parseDiscordLinksCsv('discord_id\n200\n')).toThrow(
      'CSV is missing the required "member_id" column',
    )
    expect(() => parseDiscordLinksCsv('discord_id,member_id\n200,0\n')).toThrow(
      'member_id must be a positive integer',
    )
    expect(() => parseDiscordLinksCsv('discord_id,member_id\nabc,1\n')).toThrow(
      'discord_id must be numeric',
    )
    expect(() =>
      parseDiscordLinksCsv('discord_id,member_id\n200,1\n200,2\n'),
    ).toThrow('duplicate discord_id 200')
  })
})

describe('importDiscordLinks', () => {
  test('links unlinked accounts, skips existing links, and protects linked accounts', () => {
    const db = setupDatabase()
    try {
      const text = 'discord_id,member_id\n200,1\n100,1\n'
      const dry = importDiscordLinks(db, text, { dryRun: true })
      expect(dry).toEqual({
        processed: 2,
        updated: 1,
        skipped: 1,
        reassigned: 0,
        updates: [
          {
            line: 2,
            discord_id: '200',
            member_id: 1,
            member_nickname: 'Alpha',
            previous_member_id: null,
          },
        ],
        dryRun: true,
      })
      expect(
        db
          .query<{ member_id: number | null }, [string]>(
            'SELECT member_id FROM discord_accounts WHERE discord_id = ?',
          )
          .get('200'),
      ).toEqual({ member_id: null })

      const applied = importDiscordLinks(db, text, { dryRun: false })
      expect(applied).toMatchObject({ updated: 1, skipped: 1, reassigned: 0 })
      expect(
        db
          .query<
            {
              member_id: number | null
              username: string | null
              in_latest_roster: number
            },
            [string]
          >(
            `SELECT member_id, username, in_latest_roster
             FROM discord_accounts
             WHERE discord_id = ?`,
          )
          .get('200'),
      ).toEqual({ member_id: 1, username: 'old_alpha', in_latest_roster: 0 })
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])

      expect(importDiscordLinks(db, text, { dryRun: false })).toMatchObject({
        updated: 0,
        skipped: 2,
      })

      expect(() =>
        importDiscordLinks(db, 'discord_id,member_id\n300,1\n', { dryRun: false }),
      ).toThrow('already linked to member 2 "Bravo"')
      expect(
        importDiscordLinks(db, 'discord_id,member_id\n300,1\n', {
          dryRun: false,
          reassign: true,
        }),
      ).toMatchObject({ updated: 1, reassigned: 1, skipped: 0 })
      expect(
        db
          .query<{ member_id: number | null }, [string]>(
            'SELECT member_id FROM discord_accounts WHERE discord_id = ?',
          )
          .get('300'),
      ).toEqual({ member_id: 1 })
    } finally {
      db.close()
    }
  })

  test('rejects unknown discord IDs and missing members', () => {
    const db = setupDatabase()
    try {
      expect(() =>
        importDiscordLinks(db, 'discord_id,member_id\n999,1\n', { dryRun: false }),
      ).toThrow('unknown discord_id 999')
      expect(() =>
        importDiscordLinks(db, 'discord_id,member_id\n200,999\n', { dryRun: false }),
      ).toThrow('member_id 999 does not exist')
    } finally {
      db.close()
    }
  })
})

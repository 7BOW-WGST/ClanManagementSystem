import { describe, expect, test } from 'bun:test'
import { openMemberDatabase } from './db'
import {
  discordPlaceholderNickname,
  importDiscordRoster,
  parseRoster,
  type RosterMember,
} from './discord-roster'

function member(
  input: Partial<RosterMember> & Pick<RosterMember, 'discord_id' | 'username'>,
): RosterMember {
  return {
    global_name: null,
    server_name: null,
    joined_at: '2020-01-01T00:00:00.000000+00:00',
    matched_role_ids: [],
    ...input,
  }
}

interface MemberRow {
  member_id: number
  nickname: string
  joined_at: string | null
}

interface AccountRow {
  discord_id: string
  member_id: number | null
  username: string | null
  global_name: string | null
  server_name: string | null
  joined_at: string | null
  in_latest_roster: number
}

function idMap(db: ReturnType<typeof openMemberDatabase>): Map<string, number> {
  const rows = db
    .query<{ discord_id: string; member_id: number }, []>(
      'SELECT discord_id, member_id FROM discord_accounts',
    )
    .all()
  return new Map(rows.map((row) => [row.discord_id, row.member_id]))
}

function count(db: ReturnType<typeof openMemberDatabase>, table: string): number {
  const row = db
    .query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`)
    .get()
  return row?.count ?? 0
}

describe('discordPlaceholderNickname', () => {
  test('prefers server name, then global name, then username', () => {
    expect(
      discordPlaceholderNickname(
        member({
          discord_id: '1',
          username: 'account',
          global_name: 'Global',
          server_name: 'Server',
        }),
      ),
    ).toBe('Server')
    expect(
      discordPlaceholderNickname(
        member({ discord_id: '2', username: 'account', global_name: 'Global' }),
      ),
    ).toBe('Global')
    expect(discordPlaceholderNickname(member({ discord_id: '3', username: 'account' }))).toBe(
      'account',
    )
  })
})

describe('parseRoster', () => {
  test('validates members and exposes the expected count', () => {
    const parsed = parseRoster({
      meta: { kept_count: 1 },
      members: [
        {
          discord_id: '1',
          username: 'account',
          global_name: null,
          server_name: null,
          joined_at: null,
          matched_role_ids: [],
        },
      ],
    })

    expect(parsed.keptCount).toBe(1)
    expect(parsed.members).toHaveLength(1)
    expect(parsed.members[0]?.discord_id).toBe('1')
  })

  test('rejects duplicate Discord IDs', () => {
    expect(() =>
      parseRoster({
        members: [
          { discord_id: '1', username: 'one' },
          { discord_id: '1', username: 'two' },
        ],
      }),
    ).toThrow('Duplicate discord_id')
  })

  test('rejects malformed members', () => {
    expect(() =>
      parseRoster({
        members: [{ discord_id: '1' }],
      }),
    ).toThrow('username')
  })
})

describe('importDiscordRoster', () => {
  test('writes members, accounts, and Discord placeholders', () => {
    const db = openMemberDatabase(':memory:')
    try {
      const result = importDiscordRoster(db, [
        member({
          discord_id: '1',
          username: 'user1',
          global_name: 'Global One',
          server_name: 'Server One',
          joined_at: '2020-05-06T22:30:00.000000+00:00',
        }),
        member({
          discord_id: '2',
          username: 'user2',
          global_name: 'Global Two',
          joined_at: '2020-01-01T00:00:00.000000+00:00',
        }),
        member({
          discord_id: '3',
          username: 'user3',
          joined_at: null,
        }),
      ])

      expect(result).toEqual({
        members: 3,
        accounts: 3,
        preservedIds: 0,
        assignedNewIds: 3,
        historicalMembers: 0,
      })

      const members = db
        .query<MemberRow, []>(
          'SELECT member_id, nickname, joined_at FROM members ORDER BY member_id',
        )
        .all()
      expect(members).toEqual([
        {
          member_id: 1,
          nickname: 'Server One',
          joined_at: '2020-05-06T22:30:00.000Z',
        },
        {
          member_id: 2,
          nickname: 'Global Two',
          joined_at: '2020-01-01T00:00:00.000Z',
        },
        {
          member_id: 3,
          nickname: 'user3',
          joined_at: null,
        },
      ])

      const accounts = db
        .query<AccountRow, []>(
          `SELECT discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
           FROM discord_accounts
           ORDER BY member_id`,
        )
        .all()
      expect(accounts).toEqual([
        {
          discord_id: '1',
          member_id: 1,
          username: 'user1',
          global_name: 'Global One',
          server_name: 'Server One',
          joined_at: '2020-05-06T22:30:00.000Z',
          in_latest_roster: 1,
        },
        {
          discord_id: '2',
          member_id: 2,
          username: 'user2',
          global_name: 'Global Two',
          server_name: null,
          joined_at: '2020-01-01T00:00:00.000Z',
          in_latest_roster: 1,
        },
        {
          discord_id: '3',
          member_id: 3,
          username: 'user3',
          global_name: null,
          server_name: null,
          joined_at: null,
          in_latest_roster: 1,
        },
      ])

      expect(count(db, 'nickname_events')).toBe(0)
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })

  test('preserves historical members and accounts as non-current rows', () => {
    const db = openMemberDatabase(':memory:')
    try {
      importDiscordRoster(db, [
        member({ discord_id: 'a', username: 'alpha' }),
        member({ discord_id: 'b', username: 'beta' }),
      ])
      expect(
        idMap(db),
      ).toEqual(
        new Map([
          ['a', 1],
          ['b', 2],
        ]),
      )

      const result = importDiscordRoster(db, [
        member({ discord_id: 'b', username: 'beta' }),
        member({ discord_id: 'c', username: 'gamma' }),
      ])

      expect(result.preservedIds).toBe(1)
      expect(result.assignedNewIds).toBe(1)
      expect(result.historicalMembers).toBe(1)
      expect(
        idMap(db),
      ).toEqual(
        new Map([
          ['a', 1],
          ['b', 2],
          ['c', 3],
        ]),
      )

      const members = db
        .query<MemberRow, []>(
          'SELECT member_id, nickname, joined_at FROM members ORDER BY member_id',
        )
        .all()
      expect(members.map((row) => row.member_id)).toEqual([1, 2, 3])
      expect(count(db, 'discord_accounts')).toBe(3)
      const states = db
        .query<{ discord_id: string; in_latest_roster: number }, []>(
          'SELECT discord_id, in_latest_roster FROM discord_accounts ORDER BY discord_id',
        )
        .all()
      expect(states).toEqual([
        { discord_id: 'a', in_latest_roster: 0 },
        { discord_id: 'b', in_latest_roster: 1 },
        { discord_id: 'c', in_latest_roster: 1 },
      ])
    } finally {
      db.close()
    }
  })

  test('preserves manual nicknames and refreshes placeholders', () => {
    const db = openMemberDatabase(':memory:')
    try {
      importDiscordRoster(db, [
        member({ discord_id: 'a', username: 'alpha', server_name: 'Placeholder A' }),
        member({ discord_id: 'b', username: 'beta', server_name: 'Placeholder B' }),
      ])
      const ids = idMap(db)
      const memberA = ids.get('a')
      if (memberA === undefined) {
        throw new Error('Expected member a to have an ID.')
      }

      db.run(
        `INSERT INTO nickname_events (
           member_id, nickname, event_at, source, recorded_at, created_by
         ) VALUES (?, ?, ?, 'manual', ?, 'owner')`,
        [
          memberA,
          'Manual A',
          '2020-01-01T00:00:00.000Z',
          '2020-01-02T00:00:00.000Z',
        ],
      )

      importDiscordRoster(db, [
        member({ discord_id: 'a', username: 'alpha', server_name: 'Changed A' }),
        member({ discord_id: 'b', username: 'beta', server_name: 'Changed B' }),
      ])

      const rows = db
        .query<MemberRow, []>(
          'SELECT member_id, nickname, joined_at FROM members ORDER BY member_id',
        )
        .all()
      expect(rows[0]?.nickname).toBe('Manual A')
      expect(rows[1]?.nickname).toBe('Changed B')
      expect(count(db, 'nickname_events')).toBe(1)
    } finally {
      db.close()
    }
  })

  test('keeps accounts missing from the roster as historical rows', () => {
    const db = openMemberDatabase(':memory:')
    try {
      db.exec('CREATE TABLE keep_me (id INTEGER PRIMARY KEY)')
      db.run('INSERT INTO keep_me (id) VALUES (1)')

      importDiscordRoster(db, [
        member({ discord_id: 'a', username: 'alpha' }),
        member({ discord_id: 'b', username: 'beta' }),
      ])
      importDiscordRoster(db, [member({ discord_id: 'a', username: 'alpha' })])

      expect(count(db, 'members')).toBe(2)
      expect(count(db, 'discord_accounts')).toBe(2)
      expect(
        db
          .query<{ n: number }, []>(
            'SELECT COUNT(*) AS n FROM discord_accounts WHERE in_latest_roster = 1',
          )
          .get()?.n,
      ).toBe(1)
      expect(count(db, 'keep_me')).toBe(1)
    } finally {
      db.close()
    }
  })
})

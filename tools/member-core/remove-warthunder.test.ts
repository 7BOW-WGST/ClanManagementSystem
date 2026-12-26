import { describe, expect, test } from 'bun:test'
import { openMemberDatabase } from './db'
import {
  findWarthunderAccountsByIds,
  removeWarthunderAccountsByIds,
} from './remove-warthunder'

function insertAccount(
  db: ReturnType<typeof openMemberDatabase>,
  wtId: string,
  memberId: number | null,
  username: string,
  squadron: string,
): void {
  db.run(
    `INSERT INTO warthunder_accounts (
       wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
     ) VALUES (?, ?, ?, 'main', ?, 'Private', '2020-04-28T00:00:00.000Z')`,
    [wtId, memberId, username, squadron],
  )
}

describe('remove-warthunder helpers', () => {
  test('finds targets with member nicknames and deletes only requested IDs', () => {
    const db = openMemberDatabase(':memory:')
    try {
      db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (1, ?, ?)', [
        'Alpha',
        null,
      ])
      insertAccount(db, '101', 1, 'LinkedAccount', '7BOW')
      insertAccount(db, '102', null, 'Gometek', '7BOWr')
      insertAccount(db, '103', null, 'Wargroy', '7BOW')

      const targets = findWarthunderAccountsByIds(db, new Set(['101', '102', '999']))
      expect(targets).toEqual([
        {
          wt_id: '101',
          username: 'LinkedAccount',
          squadron: '7BOW',
          member_id: 1,
          member_nickname: 'Alpha',
        },
        {
          wt_id: '102',
          username: 'Gometek',
          squadron: '7BOWr',
          member_id: null,
          member_nickname: null,
        },
      ])

      expect(removeWarthunderAccountsByIds(db, new Set(['102', '999']))).toBe(1)
      expect(
        db
          .query<{ wt_id: string }, []>('SELECT wt_id FROM warthunder_accounts ORDER BY wt_id')
          .all()
          .map((row) => row.wt_id),
      ).toEqual(['101', '103'])
    } finally {
      db.close()
    }
  })

  test('can delete linked accounts directly while keeping the member row', () => {
    const db = openMemberDatabase(':memory:')
    try {
      db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (1, ?, ?)', [
        'Alpha',
        null,
      ])
      insertAccount(db, '101', 1, 'LinkedAccount', '7BOW')

      expect(removeWarthunderAccountsByIds(db, new Set(['101']))).toBe(1)
      expect(db.query<{ member_id: number }, []>('SELECT member_id FROM members').all()).toEqual([
        { member_id: 1 },
      ])
    } finally {
      db.close()
    }
  })
})

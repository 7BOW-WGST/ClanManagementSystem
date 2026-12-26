import { describe, expect, test } from 'bun:test'
import { openMemberDatabase } from './db'
import {
  listUnlinkedWarthunderAccounts,
  removeUnlinkedWarthunderAccounts,
} from './remove-unlinked'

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

describe('remove-unlinked helpers', () => {
  test('lists and removes only unlinked accounts from the selected squadron', () => {
    const db = openMemberDatabase(':memory:')
    try {
      db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (1, ?, ?)', [
        'Alpha',
        null,
      ])
      insertAccount(db, '101', 1, 'LinkedOpen', '7BOWs')
      insertAccount(db, '102', null, 'OpenCharlie', '7BOWs')
      insertAccount(db, '103', null, 'OpenBravo', '7BOWs')
      insertAccount(db, '104', null, 'ClosedUnlinked', '7BOW')
      insertAccount(db, '105', null, 'ReserveUnlinked', '7BOWr')

      expect(listUnlinkedWarthunderAccounts(db, '7BOWs')).toEqual([
        { wt_id: '103', username: 'OpenBravo' },
        { wt_id: '102', username: 'OpenCharlie' },
      ])

      expect(removeUnlinkedWarthunderAccounts(db, '7BOWs', new Set(['102', 'missing']))).toBe(1)
      expect(listUnlinkedWarthunderAccounts(db, '7BOWs')).toEqual([
        { wt_id: '103', username: 'OpenBravo' },
      ])

      expect(removeUnlinkedWarthunderAccounts(db, '7BOWs', new Set(['103']))).toBe(1)
      expect(listUnlinkedWarthunderAccounts(db, '7BOWs')).toEqual([])

      const remaining = db
        .query<{ wt_id: string; member_id: number | null }, []>(
          'SELECT wt_id, member_id FROM warthunder_accounts ORDER BY wt_id',
        )
        .all()
      expect(remaining).toEqual([
        { wt_id: '101', member_id: 1 },
        { wt_id: '104', member_id: null },
        { wt_id: '105', member_id: null },
      ])
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })
})

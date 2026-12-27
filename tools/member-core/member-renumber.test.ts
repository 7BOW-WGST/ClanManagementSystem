import { describe, expect, test } from 'bun:test'
import { openMemberDatabase } from './db'
import {
  applyMemberRenumbering,
  planMemberRenumbering,
  remapWarthunderLinksCsv,
} from './member-renumber'

function setupDatabase() {
  const db = openMemberDatabase(':memory:')
  const insertMember = db.prepare(
    'INSERT INTO members (member_id, nickname, joined_at) VALUES (?, ?, NULL)',
  )
  insertMember.run(1, 'Alpha')
  insertMember.run(2, 'Creator')
  insertMember.run(3, 'Bravo')
  insertMember.run(4, 'Delta')

  const insertAccount = db.prepare(
    `INSERT INTO discord_accounts (
       discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
     ) VALUES (?, ?, ?, NULL, NULL, NULL, 1)`,
  )
  insertAccount.run('10', 1, 'alpha')
  insertAccount.run('20', 2, 'creator')
  insertAccount.run('30', 3, 'bravo')
  insertAccount.run('40', 4, 'delta')

  const insertEvent = db.prepare(
    `INSERT INTO discord_group_events (
       message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
     ) VALUES (?, ?, 'join', ?, NULL, 'carl_bot_plain', 'auto', ?)`,
  )
  insertEvent.run('101', '10', '2020-02-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  insertEvent.run('102', '30', '2019-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  insertEvent.run('103', '40', '2021-03-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')

  db.run(
    `INSERT INTO nickname_events (
       nickname_event_id, member_id, nickname, event_at, source, recorded_at, created_by
     ) VALUES (1, 1, 'AlphaManual', '2020-01-01T00:00:00.000Z', 'manual', '2020-01-02T00:00:00.000Z', 'owner')`,
  )
  db.run(
    `INSERT INTO warthunder_accounts (
       wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
     ) VALUES ('1001', 3, 'BravoWT', 'main', '7BOW', 'Private', '2020-01-01T00:00:00.000Z')`,
  )

  return db
}

describe('planMemberRenumbering', () => {
  test('pins creator first and sorts other members by earliest join event', () => {
    const db = setupDatabase()
    try {
      const plan = planMemberRenumbering(db, '20')
      expect(plan.changed).toBe(3)
      expect(
        plan.rows.map((row) => [row.oldMemberId, row.newMemberId, row.nickname]),
      ).toEqual([
        [2, 1, 'Creator'],
        [3, 2, 'Bravo'],
        [1, 3, 'Alpha'],
        [4, 4, 'Delta'],
      ])
      expect(plan.rows[0]?.firstJoinAt).toBeNull()
      expect(plan.rows[1]?.firstJoinAt).toBe('2019-01-01T00:00:00.000Z')
    } finally {
      db.close()
    }
  })

  test('validates creator and requires join events for other members', () => {
    const db = setupDatabase()
    try {
      expect(() => planMemberRenumbering(db, '999')).toThrow(
        'No member is linked to creator Discord ID 999.',
      )
      db.run("DELETE FROM discord_group_events WHERE discord_id = '10'")
      expect(() => planMemberRenumbering(db, '20')).toThrow('has no Discord join event')
    } finally {
      db.close()
    }
  })
})

describe('applyMemberRenumbering', () => {
  test('updates member references across tables and stays idempotent', () => {
    const db = setupDatabase()
    try {
      const plan = planMemberRenumbering(db, '20')
      applyMemberRenumbering(db, plan)

      expect(
        db
          .query<{ member_id: number; nickname: string }, []>(
            'SELECT member_id, nickname FROM members ORDER BY member_id',
          )
          .all(),
      ).toEqual([
        { member_id: 1, nickname: 'Creator' },
        { member_id: 2, nickname: 'Bravo' },
        { member_id: 3, nickname: 'Alpha' },
        { member_id: 4, nickname: 'Delta' },
      ])
      expect(
        db
          .query<{ discord_id: string; member_id: number }, []>(
            'SELECT discord_id, member_id FROM discord_accounts ORDER BY discord_id',
          )
          .all(),
      ).toEqual([
        { discord_id: '10', member_id: 3 },
        { discord_id: '20', member_id: 1 },
        { discord_id: '30', member_id: 2 },
        { discord_id: '40', member_id: 4 },
      ])
      expect(
        db
          .query<{ member_id: number; nickname: string }, []>(
            'SELECT member_id, nickname FROM nickname_events',
          )
          .all(),
      ).toEqual([{ member_id: 3, nickname: 'AlphaManual' }])
      expect(
        db
          .query<{ wt_id: string; member_id: number | null }, []>(
            'SELECT wt_id, member_id FROM warthunder_accounts',
          )
          .all(),
      ).toEqual([{ wt_id: '1001', member_id: 2 }])
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])

      const secondPlan = planMemberRenumbering(db, '20')
      expect(secondPlan.changed).toBe(0)
      expect(applyMemberRenumbering(db, secondPlan)).toBe(4)
      expect(db.query<Record<string, unknown>, []>('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })
})

describe('remapWarthunderLinksCsv', () => {
  test('rewrites only member_id values in matching rows', () => {
    const db = setupDatabase()
    try {
      const plan = planMemberRenumbering(db, '20')
      const csv =
        'wt_id,username,member_id,ownership_type\n' +
        '1001,BravoWT,3,main\n' +
        '1002,"Comma, Name",1,alt\n' +
        '1003,Unlinked,,\n'
      const remapped = remapWarthunderLinksCsv(csv, plan)
      expect(remapped.rowsUpdated).toBe(2)
      expect(remapped.text).toBe(
        'wt_id,username,member_id,ownership_type\n' +
          '1001,BravoWT,2,main\n' +
          '1002,"Comma, Name",3,alt\n' +
          '1003,Unlinked,,\n',
      )
      expect(() =>
        remapWarthunderLinksCsv(
          'wt_id,username,member_id,ownership_type\n1004,Missing,999,main\n',
          plan,
        ),
      ).toThrow('member_id 999 does not exist in the renumbering plan')
    } finally {
      db.close()
    }
  })
})

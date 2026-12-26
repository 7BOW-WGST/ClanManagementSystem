import type { Database } from 'bun:sqlite'

export interface WarthunderAccountRemovalTarget {
  wt_id: string
  username: string
  squadron: string | null
  member_id: number | null
  member_nickname: string | null
}

export function findWarthunderAccountsByIds(
  db: Database,
  wtIds: ReadonlySet<string>,
): WarthunderAccountRemovalTarget[] {
  if (wtIds.size === 0) {
    return []
  }

  return db
    .query<WarthunderAccountRemovalTarget, []>(
      `SELECT a.wt_id, a.username, a.squadron, a.member_id, m.nickname AS member_nickname
       FROM warthunder_accounts a
       LEFT JOIN members m ON m.member_id = a.member_id
       ORDER BY a.wt_id`,
    )
    .all()
    .filter((row) => wtIds.has(row.wt_id))
}

export function removeWarthunderAccountsByIds(
  db: Database,
  wtIds: ReadonlySet<string>,
): number {
  const remove = db.transaction((ids: string[]) => {
    let changes = 0
    for (const wtId of ids) {
      const result = db.run('DELETE FROM warthunder_accounts WHERE wt_id = ?', [wtId])
      changes += result.changes
    }
    return changes
  })
  return remove([...wtIds])
}

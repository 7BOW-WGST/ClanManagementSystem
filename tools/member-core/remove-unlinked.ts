import type { Database } from 'bun:sqlite'
import type { WtSquadron } from './warthunder-accounts'

export interface UnlinkedWarthunderAccount {
  wt_id: string
  username: string
}

export function listUnlinkedWarthunderAccounts(
  db: Database,
  squadron: WtSquadron,
): UnlinkedWarthunderAccount[] {
  return db
    .query<UnlinkedWarthunderAccount, [WtSquadron]>(
      `SELECT wt_id, username
       FROM warthunder_accounts
       WHERE member_id IS NULL AND squadron = ?
       ORDER BY username, wt_id`,
    )
    .all(squadron)
}

export function removeUnlinkedWarthunderAccounts(
  db: Database,
  squadron: WtSquadron,
  wtIds: ReadonlySet<string>,
): number {
  const remove = db.transaction((ids: string[]) => {
    let changes = 0
    for (const wtId of ids) {
      const result = db.run(
        'DELETE FROM warthunder_accounts WHERE wt_id = ? AND member_id IS NULL AND squadron = ?',
        [wtId, squadron],
      )
      changes += result.changes
    }
    return changes
  })
  return remove([...wtIds])
}

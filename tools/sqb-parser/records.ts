import type { Database } from 'bun:sqlite'
import type {
  LeaderboardObservationTransactionRow,
  SqbBattleRow,
  SqbEventMemberRow,
  SqbEventRow,
  SqbEventTransactionRow,
} from './db'

export type SqbEventType = 'battle' | 'season_reset' | 'rating_adjustment' | 'roster_change'

export interface RecordedEvent {
  event: SqbEventRow
  transactions: SqbEventTransactionRow[]
  members: SqbEventMemberRow[]
  battles: SqbBattleRow[]
}

export interface ResolvedPendingNotice {
  scope: 'event' | 'leaderboard_observation'
  event_id: number | null
  observation_id: number | null
  transaction: SqbEventTransactionRow | LeaderboardObservationTransactionRow
}

export interface EventMemberInput {
  username: string
  rating_before: number | null
  rating_after: number | null
  rating_delta: number | null
  is_roster_join: boolean
  is_roster_leave: boolean
  is_rating_change: boolean
  role_before: string | null
  role_after: string | null
  role_changed: boolean
  joined_at_before: string | null
  joined_at_after: string | null
  joined_at_changed: boolean
  participated: boolean
}

export function insertEventMembers(
  db: Database,
  eventId: number,
  members: readonly EventMemberInput[],
): void {
  for (const member of members) {
    db.run(
      `INSERT INTO sqb_event_members (
         event_id, username, rating_before, rating_after, rating_delta,
         is_roster_join, is_roster_leave, is_rating_change,
         role_before, role_after, role_changed,
         joined_at_before, joined_at_after, joined_at_changed, participated
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        eventId,
        member.username,
        member.rating_before,
        member.rating_after,
        member.rating_delta,
        member.is_roster_join ? 1 : 0,
        member.is_roster_leave ? 1 : 0,
        member.is_rating_change ? 1 : 0,
        member.role_before,
        member.role_after,
        member.role_changed ? 1 : 0,
        member.joined_at_before,
        member.joined_at_after,
        member.joined_at_changed ? 1 : 0,
        member.participated ? 1 : 0,
      ],
    )
  }
}

export function loadEventDetails(db: Database, eventId: number): RecordedEvent | null {
  const event = db
    .query<SqbEventRow, [number]>('SELECT * FROM sqb_events WHERE id = ?')
    .get(eventId)
  if (event === undefined || event === null) {
    return null
  }
  const transactions = db
    .query<SqbEventTransactionRow, [number]>(
      'SELECT * FROM sqb_event_transactions WHERE event_id = ? ORDER BY id ASC',
    )
    .all(eventId)
  const members = db
    .query<SqbEventMemberRow, [number]>(
      'SELECT * FROM sqb_event_members WHERE event_id = ? ORDER BY username ASC',
    )
    .all(eventId)
  const battles = db
    .query<SqbBattleRow, [number]>(
      'SELECT * FROM sqb_battles WHERE event_id = ? ORDER BY battle_index ASC',
    )
    .all(eventId)
  return { event, transactions, members, battles }
}

export function loadEventPendingResolution(
  db: Database,
  transactionId: number,
): ResolvedPendingNotice | null {
  const transaction = db
    .query<SqbEventTransactionRow, [number]>(
      'SELECT * FROM sqb_event_transactions WHERE id = ?',
    )
    .get(transactionId)
  if (transaction === undefined || transaction === null) {
    return null
  }
  return {
    scope: 'event',
    event_id: transaction.event_id,
    observation_id: null,
    transaction,
  }
}

export function loadObservationPendingResolution(
  db: Database,
  transactionId: number,
): ResolvedPendingNotice | null {
  const transaction = db
    .query<LeaderboardObservationTransactionRow, [number]>(
      'SELECT * FROM leaderboard_observation_transactions WHERE id = ?',
    )
    .get(transactionId)
  if (transaction === undefined || transaction === null) {
    return null
  }
  return {
    scope: 'leaderboard_observation',
    event_id: null,
    observation_id: transaction.observation_id,
    transaction,
  }
}

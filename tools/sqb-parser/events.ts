import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  SqbBattleRow,
  SqbEventMemberRow,
  SqbEventRow,
  TransactionResolutionFields,
} from './db'
import type { RecordedEvent, ResolvedPendingNotice } from './records'

export interface EventOpponentJson {
  clan_id: string
  name: string
  tag: string
  rating_before: number | null
  rating_after: number | null
  rating_delta: number | null
  battles_delta: number | null
  wins_delta: number | null
  akills_delta: number | null
  gkills_delta: number | null
  deaths_delta: number | null
  ftime_delta: number | null
}

export interface EventTransactionJson {
  transaction_id: string
  status: string
  resolution_method: string | null
  resolution_note: string | null
  resolved_at: string | null
  opponent: EventOpponentJson | null
}

export interface EventMemberJson {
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

export interface SqbBattleJson {
  battle_id: number
  battle_index: number
  detected_at: string
  observed_from: string | null
  observed_to: string
  source: string
  provenance: string
  confidence: string
  result: string | null
  rating_before: number | null
  rating_after: number | null
  rating_delta: number | null
  opponent_clan_id: string | null
  opponent_name: string | null
  opponent_tag: string | null
  opponent_resolution: string | null
  replay_session_id: string | null
  submission_status: string | null
}

export interface SqbEventJson {
  type: 'sqb_event'
  event_id: number
  detected_at: string
  previous_snapshot_at: string | null
  event_type: string
  battles_delta: number
  wins_delta: number
  losses_delta: number
  rating_before: number | null
  rating_after: number | null
  rating_delta: number | null
  akills_delta: number
  gkills_delta: number
  deaths_delta: number
  ftime_delta: number
  leaderboard_pos_before: number | null
  leaderboard_pos_after: number | null
  new_transaction_count: number
  matched_opponent_count: number
  clan_observation_count: number
  leaderboard_observation_count: number
  provenance: string
  source: string
  confidence: string
  battles: SqbBattleJson[]
  transactions: EventTransactionJson[]
  members: EventMemberJson[]
}

export interface OpponentResolvedJson {
  type: 'opponent_resolved'
  scope: 'event' | 'leaderboard_observation'
  event_id: number | null
  observation_id: number | null
  transaction_id: string
  resolved_at: string | null
  opponent: EventOpponentJson
}

function opponentJson(row: TransactionResolutionFields): EventOpponentJson | null {
  if (row.opponent_clan_id === null || row.opponent_name === null || row.opponent_tag === null) {
    return null
  }
  return {
    clan_id: row.opponent_clan_id,
    name: row.opponent_name,
    tag: row.opponent_tag,
    rating_before: row.opponent_rating_before,
    rating_after: row.opponent_rating_after,
    rating_delta: row.opponent_rating_delta,
    battles_delta: row.opponent_battles_delta,
    wins_delta: row.opponent_wins_delta,
    akills_delta: row.opponent_akills_delta,
    gkills_delta: row.opponent_gkills_delta,
    deaths_delta: row.opponent_deaths_delta,
    ftime_delta: row.opponent_ftime_delta,
  }
}

function transactionJson(row: TransactionResolutionFields): EventTransactionJson {
  return {
    transaction_id: row.transaction_id,
    status: row.resolution_status,
    resolution_method: row.resolution_method,
    resolution_note: row.resolution_note,
    resolved_at: row.resolved_at,
    opponent: opponentJson(row),
  }
}

function memberJson(row: SqbEventMemberRow): EventMemberJson {
  return {
    username: row.username,
    rating_before: row.rating_before,
    rating_after: row.rating_after,
    rating_delta: row.rating_delta,
    is_roster_join: row.is_roster_join === 1,
    is_roster_leave: row.is_roster_leave === 1,
    is_rating_change: row.is_rating_change === 1,
    role_before: row.role_before,
    role_after: row.role_after,
    role_changed: row.role_changed === 1,
    joined_at_before: row.joined_at_before,
    joined_at_after: row.joined_at_after,
    joined_at_changed: row.joined_at_changed === 1,
    participated: row.participated === 1,
  }
}

function battleJson(row: SqbBattleRow): SqbBattleJson {
  return {
    battle_id: row.id,
    battle_index: row.battle_index,
    detected_at: row.detected_at,
    observed_from: row.observed_from,
    observed_to: row.observed_to,
    source: row.source,
    provenance: row.provenance,
    confidence: row.confidence,
    result: row.result,
    rating_before: row.rating_before,
    rating_after: row.rating_after,
    rating_delta: row.rating_delta,
    opponent_clan_id: row.opponent_clan_id,
    opponent_name: row.opponent_name,
    opponent_tag: row.opponent_tag,
    opponent_resolution: row.opponent_resolution,
    replay_session_id: row.replay_session_id,
    submission_status: row.submission_status,
  }
}

function eventJson(
  event: SqbEventRow,
): Omit<SqbEventJson, 'battles' | 'transactions' | 'members'> {
  return {
    type: 'sqb_event',
    event_id: event.id,
    detected_at: event.detected_at,
    previous_snapshot_at: event.previous_snapshot_at,
    event_type: event.event_type,
    battles_delta: event.battles_delta,
    wins_delta: event.wins_delta,
    losses_delta: event.losses_delta,
    rating_before: event.rating_before,
    rating_after: event.rating_after,
    rating_delta: event.rating_delta,
    akills_delta: event.akills_delta,
    gkills_delta: event.gkills_delta,
    deaths_delta: event.deaths_delta,
    ftime_delta: event.ftime_delta,
    leaderboard_pos_before: event.leaderboard_pos_before,
    leaderboard_pos_after: event.leaderboard_pos_after,
    new_transaction_count: event.new_transaction_count,
    matched_opponent_count: event.matched_opponent_count,
    clan_observation_count: event.clan_observation_count,
    leaderboard_observation_count: event.leaderboard_observation_count,
    provenance: event.provenance,
    source: event.source,
    confidence: event.confidence,
  }
}

export function serializeRecordedEvent(record: RecordedEvent): SqbEventJson {
  return {
    ...eventJson(record.event),
    battles: record.battles.map(battleJson),
    transactions: record.transactions.map(transactionJson),
    members: record.members.map(memberJson),
  }
}

export function serializePendingResolution(
  notice: ResolvedPendingNotice,
): OpponentResolvedJson | null {
  const opponent = opponentJson(notice.transaction)
  if (opponent === null) {
    return null
  }
  return {
    type: 'opponent_resolved',
    scope: notice.scope,
    event_id: notice.event_id,
    observation_id: notice.observation_id,
    transaction_id: notice.transaction.transaction_id,
    resolved_at: notice.transaction.resolved_at,
    opponent,
  }
}

export function appendJsonl(path: string, records: readonly unknown[]): void {
  if (path.trim() === '' || records.length === 0) {
    return
  }
  mkdirSync(dirname(path), { recursive: true })
  const lines = records.map((record) => JSON.stringify(record)).join('\n')
  appendFileSync(path, `${lines}\n`, 'utf8')
}

import type { Database } from 'bun:sqlite'
import {
  loadClanObservationMembers,
  loadLeaderboardObservationTransactions,
  loadPendingClanObservations,
  loadPendingLeaderboardObservations,
  type ClanObservationMemberRow,
  type ClanObservationRow,
  type LeaderboardObservationRow,
  type LeaderboardObservationTransactionRow,
} from './db'
import {
  insertEventMembers,
  loadEventDetails,
  type EventMemberInput,
  type RecordedEvent,
  type SqbEventType,
} from './records'

interface ClanObservationBundle {
  observation: ClanObservationRow
  members: ClanObservationMemberRow[]
}

interface LeaderboardObservationBundle {
  observation: LeaderboardObservationRow
  transactions: LeaderboardObservationTransactionRow[]
}

interface Chain<T> {
  endRating: number
  items: T[]
}

function buildChains<T>(
  items: readonly T[],
  getBefore: (item: T) => number,
  getAfter: (item: T) => number,
): Chain<T>[] {
  const chains: Chain<T>[] = []
  const current: T[] = []
  for (const item of items) {
    const previous = current[current.length - 1]
    if (previous === undefined) {
      current.push(item)
    } else if (getAfter(previous) === getBefore(item)) {
      current.push(item)
    } else {
      break
    }
    chains.push({ endRating: getAfter(item), items: [...current] })
  }
  return chains
}

function aggregateMembers(
  clanItems: readonly ClanObservationBundle[],
): EventMemberInput[] {
  const aggregated = new Map<string, EventMemberInput>()

  for (const bundle of clanItems) {
    for (const row of bundle.members) {
      const existing = aggregated.get(row.username)
      if (existing === undefined) {
        aggregated.set(row.username, {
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
          participated: false,
        })
        continue
      }

      existing.is_roster_join = existing.is_roster_join || row.is_roster_join === 1
      existing.is_roster_leave = existing.is_roster_leave || row.is_roster_leave === 1
      existing.is_rating_change = existing.is_rating_change || row.is_rating_change === 1
      existing.role_changed = existing.role_changed || row.role_changed === 1
      existing.joined_at_changed =
        existing.joined_at_changed || row.joined_at_changed === 1

      if (row.is_roster_leave === 1) {
        existing.rating_after = null
        existing.rating_delta = null
        existing.role_after = null
        existing.joined_at_after = null
      } else {
        if (row.rating_after !== null) {
          existing.rating_after = row.rating_after
          existing.rating_delta =
            existing.rating_before === null
              ? null
              : existing.rating_after - existing.rating_before
        }
        if (row.role_after !== null) {
          existing.role_after = row.role_after
        }
        if (row.joined_at_after !== null) {
          existing.joined_at_after = row.joined_at_after
        }
      }
    }
  }

  return [...aggregated.values()].sort((left, right) =>
    left.username.localeCompare(right.username),
  )
}

function insertCombinedEvent(
  db: Database,
  clanItems: readonly ClanObservationBundle[],
  leaderboardItems: readonly LeaderboardObservationBundle[],
  capturedAt: string,
  previousSnapshotAt: string | null,
): number {
  const firstLeaderboard = leaderboardItems[0]?.observation
  const lastLeaderboard = leaderboardItems[leaderboardItems.length - 1]?.observation
  if (firstLeaderboard === undefined || lastLeaderboard === undefined) {
    throw new Error('Cannot create a combined event without leaderboard observations.')
  }

  const battlesDelta = leaderboardItems.reduce(
    (sum, item) => sum + item.observation.battles_delta,
    0,
  )
  const winsDelta = leaderboardItems.reduce(
    (sum, item) => sum + item.observation.wins_delta,
    0,
  )
  const lossesDelta = leaderboardItems.reduce(
    (sum, item) => sum + item.observation.losses_delta,
    0,
  )
  const ratingDelta = leaderboardItems.reduce(
    (sum, item) => sum + item.observation.rating_delta,
    0,
  )
  const akillsDelta = leaderboardItems.reduce(
    (sum, item) => sum + item.observation.akills_delta,
    0,
  )
  const gkillsDelta = leaderboardItems.reduce(
    (sum, item) => sum + item.observation.gkills_delta,
    0,
  )
  const deathsDelta = leaderboardItems.reduce(
    (sum, item) => sum + item.observation.deaths_delta,
    0,
  )
  const ftimeDelta = leaderboardItems.reduce(
    (sum, item) => sum + item.observation.ftime_delta,
    0,
  )
  const anyReset = leaderboardItems.some(
    (item) =>
      item.observation.battles_delta < 0 || item.observation.wins_delta < 0,
  )
  const members = aggregateMembers(clanItems)
  let eventType: SqbEventType
  if (anyReset) {
    eventType = 'season_reset'
  } else if (battlesDelta > 0) {
    eventType = 'battle'
  } else if (ratingDelta !== 0 || members.some((member) => member.is_rating_change)) {
    eventType = 'rating_adjustment'
  } else {
    eventType = 'roster_change'
  }

  for (const member of members) {
    member.participated =
      eventType === 'battle' &&
      member.is_rating_change &&
      !member.is_roster_join &&
      !member.is_roster_leave &&
      member.rating_before !== null &&
      member.rating_after !== null
  }

  const transactions = leaderboardItems.flatMap((item) => item.transactions)
  const matchedOpponentCount = transactions.filter(
    (transaction) => transaction.resolution_status === 'resolved',
  ).length
  const source = clanItems[0]?.observation.source ?? 'public'
  const confidence =
    eventType === 'battle'
      ? battlesDelta === 1
        ? 'single_battle'
        : 'aggregate_window'
      : 'partial'

  const eventInsert = db.run(
    `INSERT INTO sqb_events (
       detected_at, previous_snapshot_at, event_type,
       battles_delta, wins_delta, losses_delta,
       rating_before, rating_after, rating_delta,
       akills_delta, gkills_delta, deaths_delta, ftime_delta,
       leaderboard_pos_before, leaderboard_pos_after,
       new_transaction_count, matched_opponent_count,
       clan_observation_count, leaderboard_observation_count,
       provenance, source, confidence
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      capturedAt,
      previousSnapshotAt,
      eventType,
      battlesDelta,
      winsDelta,
      lossesDelta,
      firstLeaderboard.rating_before,
      lastLeaderboard.rating_after,
      ratingDelta,
      akillsDelta,
      gkillsDelta,
      deathsDelta,
      ftimeDelta,
      firstLeaderboard.pos_before,
      lastLeaderboard.pos_after,
      transactions.length,
      matchedOpponentCount,
      clanItems.length,
      leaderboardItems.length,
      'observed_window',
      source,
      confidence,
    ],
  )
  const eventId = Number(eventInsert.lastInsertRowid)
  insertEventMembers(db, eventId, members)

  if (eventType === 'battle' && battlesDelta > 0) {
    const single = battlesDelta === 1
    const singleTransaction = transactions.length === 1 ? transactions[0] : undefined
    const singleOpponent =
      singleTransaction !== undefined &&
      singleTransaction.resolution_status === 'resolved' &&
      singleTransaction.opponent_clan_id !== null
        ? singleTransaction
        : undefined
    for (let index = 0; index < battlesDelta; index += 1) {
      const result = single
        ? winsDelta === 1
          ? 'win'
          : lossesDelta === 1
            ? 'loss'
            : null
        : null
      db.run(
        `INSERT INTO sqb_battles (
           event_id, battle_index, detected_at, observed_from, observed_to,
           source, provenance, confidence, result,
           rating_before, rating_after, rating_delta,
           opponent_clan_id, opponent_name, opponent_tag, opponent_resolution
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          eventId,
          index,
          capturedAt,
          previousSnapshotAt,
          capturedAt,
          source,
          'observed_window',
          single ? 'single_battle' : 'aggregate_window',
          result,
          single ? firstLeaderboard.rating_before : null,
          single ? lastLeaderboard.rating_after : null,
          single ? ratingDelta : null,
          single ? (singleOpponent?.opponent_clan_id ?? null) : null,
          single ? (singleOpponent?.opponent_name ?? null) : null,
          single ? (singleOpponent?.opponent_tag ?? null) : null,
          single && singleOpponent !== undefined ? 'transaction_ring' : null,
        ],
      )
    }
  }

  for (const transaction of transactions) {
    db.run(
      `INSERT INTO sqb_event_transactions (
         event_id, transaction_id, resolution_status, resolution_method, resolution_note,
         opponent_clan_id, opponent_name, opponent_tag,
         opponent_rating_before, opponent_rating_after, opponent_rating_delta,
         opponent_battles_delta, opponent_wins_delta,
         opponent_akills_delta, opponent_gkills_delta,
         opponent_deaths_delta, opponent_ftime_delta, resolved_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        eventId,
        transaction.transaction_id,
        transaction.resolution_status,
        transaction.resolution_method,
        transaction.resolution_note,
        transaction.opponent_clan_id,
        transaction.opponent_name,
        transaction.opponent_tag,
        transaction.opponent_rating_before,
        transaction.opponent_rating_after,
        transaction.opponent_rating_delta,
        transaction.opponent_battles_delta,
        transaction.opponent_wins_delta,
        transaction.opponent_akills_delta,
        transaction.opponent_gkills_delta,
        transaction.opponent_deaths_delta,
        transaction.opponent_ftime_delta,
        transaction.resolved_at,
      ],
    )
  }

  for (const item of clanItems) {
    db.run(
      `UPDATE clan_observations
       SET status = 'matched', matched_event_id = ?
       WHERE id = ?`,
      [eventId, item.observation.id],
    )
  }
  for (const item of leaderboardItems) {
    db.run(
      `UPDATE leaderboard_observations
       SET status = 'matched', matched_event_id = ?
       WHERE id = ?`,
      [eventId, item.observation.id],
    )
  }

  return eventId
}

export interface PrimaryClanEventStats {
  battlesDelta: number
  winsDelta: number
  lossesDelta: number
  akillsDelta: number
  gkillsDelta: number
  deathsDelta: number
  ftimeDelta: number
  posBefore: number | null
  posAfter: number | null
}

/**
 * Creates an event immediately from a primary clan observation (ThunderAPI).
 * Official leaderboard observations later enrich the event with transaction/opponent
 * information without delaying or regrouping it.
 */
export function createEventFromClanObservation(
  db: Database,
  observationId: number,
  stats: PrimaryClanEventStats,
  capturedAt: string,
  previousSnapshotAt: string | null,
): RecordedEvent | null {
  const observation = db
    .query<ClanObservationRow, [number]>('SELECT * FROM clan_observations WHERE id = ?')
    .get(observationId)
  if (observation === undefined || observation === null) {
    return null
  }
  const members = aggregateMembers([
    { observation, members: loadClanObservationMembers(db, observation.id) },
  ])
  const anyReset = stats.battlesDelta < 0 || stats.winsDelta < 0
  let eventType: SqbEventType
  if (anyReset) {
    eventType = 'season_reset'
  } else if (stats.battlesDelta > 0) {
    eventType = 'battle'
  } else if (
    observation.rating_delta !== 0 ||
    members.some((member) => member.is_rating_change)
  ) {
    eventType = 'rating_adjustment'
  } else {
    eventType = 'roster_change'
  }
  for (const member of members) {
    member.participated =
      eventType === 'battle' &&
      member.is_rating_change &&
      !member.is_roster_join &&
      !member.is_roster_leave &&
      member.rating_before !== null &&
      member.rating_after !== null
  }
  const source = observation.source
  const confidence =
    eventType === 'battle'
      ? stats.battlesDelta === 1
        ? 'single_battle'
        : 'aggregate_window'
      : 'partial'
  const eventInsert = db.run(
    `INSERT INTO sqb_events (
       detected_at, previous_snapshot_at, event_type,
       battles_delta, wins_delta, losses_delta,
       rating_before, rating_after, rating_delta,
       akills_delta, gkills_delta, deaths_delta, ftime_delta,
       leaderboard_pos_before, leaderboard_pos_after,
       new_transaction_count, matched_opponent_count,
       clan_observation_count, leaderboard_observation_count,
       provenance, source, confidence
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, 0, 'observed_window', ?, ?)`,
    [
      capturedAt,
      previousSnapshotAt,
      eventType,
      stats.battlesDelta,
      stats.winsDelta,
      stats.lossesDelta,
      observation.rating_before,
      observation.rating_after,
      observation.rating_delta,
      stats.akillsDelta,
      stats.gkillsDelta,
      stats.deathsDelta,
      stats.ftimeDelta,
      stats.posBefore,
      stats.posAfter,
      source,
      confidence,
    ],
  )
  const eventId = Number(eventInsert.lastInsertRowid)
  insertEventMembers(db, eventId, members)

  if (eventType === 'battle' && stats.battlesDelta > 0) {
    const single = stats.battlesDelta === 1
    const result = single
      ? stats.winsDelta === 1
        ? 'win'
        : stats.lossesDelta === 1
          ? 'loss'
          : null
      : null
    for (let index = 0; index < stats.battlesDelta; index += 1) {
      db.run(
        `INSERT INTO sqb_battles (
           event_id, battle_index, detected_at, observed_from, observed_to,
           source, provenance, confidence, result,
           rating_before, rating_after, rating_delta,
           opponent_clan_id, opponent_name, opponent_tag, opponent_resolution
         ) VALUES (?, ?, ?, ?, ?, ?, 'observed_window', ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL)`,
        [
          eventId,
          index,
          capturedAt,
          previousSnapshotAt,
          capturedAt,
          source,
          single ? 'single_battle' : 'aggregate_window',
          result,
          single ? observation.rating_before : null,
          single ? observation.rating_after : null,
          single ? observation.rating_delta : null,
        ],
      )
    }
  }

  db.run(
    `UPDATE clan_observations
     SET status = 'matched', matched_event_id = ?
     WHERE id = ?`,
    [eventId, observation.id],
  )
  return loadEventDetails(db, eventId)
}

interface EventChainRow {
  id: number
  rating_before: number | null
  rating_after: number | null
  battles_delta: number
  confidence: string
}

function findEventChainForObservation(
  events: readonly EventChainRow[],
  ratingBefore: number,
  ratingAfter: number,
): EventChainRow[] | null {
  const chain: EventChainRow[] = []
  let cursor = ratingBefore
  const used = new Set<number>()
  while (cursor !== ratingAfter) {
    const next = events.find(
      (event) =>
        !used.has(event.id) &&
        event.rating_before === cursor &&
        event.rating_after !== null,
    )
    if (next === undefined) {
      return null
    }
    used.add(next.id)
    chain.push(next)
    cursor = next.rating_after ?? cursor
    if (chain.length > events.length) {
      return null
    }
  }
  return chain.length === 0 ? null : chain
}

function refreshEventTransactionCounts(db: Database, eventId: number): void {
  const row = db
    .query<{ total: number; resolved: number }, [number]>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN resolution_status = 'resolved' THEN 1 ELSE 0 END) AS resolved
       FROM sqb_event_transactions
       WHERE event_id = ?`,
    )
    .get(eventId)
  db.run(
    'UPDATE sqb_events SET new_transaction_count = ?, matched_opponent_count = ? WHERE id = ?',
    [row?.total ?? 0, row?.resolved ?? 0, eventId],
  )
}

function attachSingleBattleOpponent(
  db: Database,
  eventId: number,
  transaction: LeaderboardObservationTransactionRow,
): void {
  if (
    transaction.resolution_status !== 'resolved' ||
    transaction.opponent_clan_id === null
  ) {
    return
  }
  const event = db
    .query<{ battles_delta: number; confidence: string }, [number]>(
      'SELECT battles_delta, confidence FROM sqb_events WHERE id = ?',
    )
    .get(eventId)
  if (event === undefined || event === null || event.battles_delta !== 1) {
    return
  }
  const txCount = db
    .query<{ count: number }, [number]>(
      'SELECT COUNT(*) AS count FROM sqb_event_transactions WHERE event_id = ?',
    )
    .get(eventId)
  if ((txCount?.count ?? 0) !== 1) {
    return
  }
  db.run(
    `UPDATE sqb_battles SET
       opponent_clan_id = ?,
       opponent_name = ?,
       opponent_tag = ?,
       opponent_resolution = 'transaction_ring'
     WHERE event_id = ? AND battle_index = 0 AND opponent_clan_id IS NULL`,
    [
      transaction.opponent_clan_id,
      transaction.opponent_name,
      transaction.opponent_tag,
      eventId,
    ],
  )
}

/**
 * Matches pending official leaderboard observations to already-created primary
 * events by rating transition and attaches their transactions/opponents.
 * Unmatched observations stay pending and never block newer events.
 */
export function enrichPendingLeaderboardObservations(
  db: Database,
  capturedAt: string,
): number[] {
  const pending = loadPendingLeaderboardObservations(db)
  if (pending.length === 0) {
    return []
  }
  const events = db
    .query<EventChainRow, []>(
      `SELECT id, rating_before, rating_after, battles_delta, confidence
       FROM sqb_events
       WHERE rating_before IS NOT NULL AND rating_after IS NOT NULL
         AND source = 'thunderapi'
       ORDER BY id ASC`,
    )
    .all()
  const enrichedEventIds: number[] = []
  for (const observation of pending) {
    const chain = findEventChainForObservation(
      events,
      observation.rating_before,
      observation.rating_after,
    )
    if (chain === null) {
      continue
    }
    const targetEvent = chain[chain.length - 1]
    if (targetEvent === undefined) {
      continue
    }
    const transactions = loadLeaderboardObservationTransactions(db, observation.id)
    for (const transaction of transactions) {
      db.run(
        `INSERT OR IGNORE INTO sqb_event_transactions (
           event_id, transaction_id, resolution_status, resolution_method, resolution_note,
           opponent_clan_id, opponent_name, opponent_tag,
           opponent_rating_before, opponent_rating_after, opponent_rating_delta,
           opponent_battles_delta, opponent_wins_delta,
           opponent_akills_delta, opponent_gkills_delta,
           opponent_deaths_delta, opponent_ftime_delta, resolved_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          targetEvent.id,
          transaction.transaction_id,
          transaction.resolution_status,
          transaction.resolution_method,
          transaction.resolution_note,
          transaction.opponent_clan_id,
          transaction.opponent_name,
          transaction.opponent_tag,
          transaction.opponent_rating_before,
          transaction.opponent_rating_after,
          transaction.opponent_rating_delta,
          transaction.opponent_battles_delta,
          transaction.opponent_wins_delta,
          transaction.opponent_akills_delta,
          transaction.opponent_gkills_delta,
          transaction.opponent_deaths_delta,
          transaction.opponent_ftime_delta,
          transaction.resolved_at,
        ],
      )
    }
    refreshEventTransactionCounts(db, targetEvent.id)
    if (transactions.length === 1 && transactions[0] !== undefined) {
      attachSingleBattleOpponent(db, targetEvent.id, transactions[0])
    }
    db.run(
      `UPDATE sqb_events
       SET leaderboard_observation_count = leaderboard_observation_count + 1
       WHERE id = ?`,
      [targetEvent.id],
    )
    db.run(
      `UPDATE leaderboard_observations
       SET status = 'matched', matched_event_id = ?
       WHERE id = ?`,
      [targetEvent.id, observation.id],
    )
    enrichedEventIds.push(targetEvent.id)
  }
  return enrichedEventIds
}

export function reconcilePendingObservations(
  db: Database,
  capturedAt: string,
  previousSnapshotAt: string | null,
): RecordedEvent[] {
  const events: RecordedEvent[] = []
  const clanRows = loadPendingClanObservations(db)
  const leaderboardRows = loadPendingLeaderboardObservations(db)
  let clanObs: ClanObservationBundle[] = clanRows.map((observation) => ({
    observation,
    members: loadClanObservationMembers(db, observation.id),
  }))
  let leaderboardObs: LeaderboardObservationBundle[] = leaderboardRows.map(
    (observation) => ({
      observation,
      transactions: loadLeaderboardObservationTransactions(db, observation.id),
    }),
  )

  while (clanObs.length > 0 && leaderboardObs.length > 0) {
    const firstClan = clanObs[0]?.observation
    const firstLeaderboard = leaderboardObs[0]?.observation
    if (firstClan === undefined || firstLeaderboard === undefined) {
      break
    }
    if (firstClan.rating_before !== firstLeaderboard.rating_before) {
      break
    }

    const clanChains = buildChains(
      clanObs,
      (item) => item.observation.rating_before,
      (item) => item.observation.rating_after,
    )
    const leaderboardChains = buildChains(
      leaderboardObs,
      (item) => item.observation.rating_before,
      (item) => item.observation.rating_after,
    )

    let matchedClan: Chain<ClanObservationBundle> | null = null
    let matchedLeaderboard: Chain<LeaderboardObservationBundle> | null = null
    for (const clanChain of clanChains) {
      const leaderboardChain = leaderboardChains.find(
        (chain) => chain.endRating === clanChain.endRating,
      )
      if (leaderboardChain !== undefined) {
        matchedClan = clanChain
        matchedLeaderboard = leaderboardChain
        break
      }
    }
    if (matchedClan === null || matchedLeaderboard === null) {
      break
    }

    const eventId = insertCombinedEvent(
      db,
      matchedClan.items,
      matchedLeaderboard.items,
      capturedAt,
      previousSnapshotAt,
    )
    const details = loadEventDetails(db, eventId)
    if (details !== null) {
      events.push(details)
    }
    clanObs = clanObs.slice(matchedClan.items.length)
    leaderboardObs = leaderboardObs.slice(matchedLeaderboard.items.length)
  }

  return events
}

export interface RosterChangeEventInput {
  detectedAt: string
  previousSnapshotAt: string | null
  ratingBefore: number
  ratingAfter: number
  memberChanges: readonly EventMemberInput[]
  source?: string
}

export function recordStandaloneRosterChangeEvent(
  db: Database,
  input: RosterChangeEventInput,
): RecordedEvent {
  const eventInsert = db.run(
    `INSERT INTO sqb_events (
       detected_at, previous_snapshot_at, event_type,
       battles_delta, wins_delta, losses_delta,
       rating_before, rating_after, rating_delta,
       akills_delta, gkills_delta, deaths_delta, ftime_delta,
       leaderboard_pos_before, leaderboard_pos_after,
       new_transaction_count, matched_opponent_count,
       clan_observation_count, leaderboard_observation_count,
       provenance, source, confidence
     ) VALUES (?, ?, 'roster_change', 0, 0, 0, ?, ?, ?, 0, 0, 0, 0, NULL, NULL, 0, 0, 0, 0,
       'observed_window', ?, 'partial')`,
    [
      input.detectedAt,
      input.previousSnapshotAt,
      input.ratingBefore,
      input.ratingAfter,
      input.ratingAfter - input.ratingBefore,
      input.source ?? 'public',
    ],
  )
  const eventId = Number(eventInsert.lastInsertRowid)
  insertEventMembers(
    db,
    eventId,
    input.memberChanges.map((member) => ({ ...member, participated: false })),
  )
  const details = loadEventDetails(db, eventId)
  if (details === null) {
    throw new Error(`Failed to load newly created roster event #${eventId}.`)
  }
  return details
}

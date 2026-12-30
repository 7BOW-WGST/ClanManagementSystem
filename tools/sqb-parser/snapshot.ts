import type { Database } from 'bun:sqlite'
import type { SqBClanPage } from './clan-page'
import {
  countPendingClanObservations,
  countPendingLeaderboardObservations,
  countPendingTransactions,
  getClanPageState,
  getLastSuccessfulPoll,
  getTargetLeaderboardRow,
  leaderboardRowFromDb,
  loadLeaderboardRows,
  loadMemberState,
  loadPendingObservationTransactions,
  loadPendingTransactions,
  parseTransactionsJson,
  type LeaderboardClanRow,
  type LeaderboardObservationTransactionRow,
  type MemberStateRow,
  type SqbEventTransactionRow,
} from './db'
import {
  diffLeaderboardRows,
  diffMembers,
  newTransactionIds,
  type MemberChange,
  type MemberSnapshot,
} from './diff'
import {
  rowsContainingTransaction,
  type LeaderboardRow,
} from './leaderboard'
import {
  createEventFromClanObservation,
  enrichPendingLeaderboardObservations,
  recordStandaloneRosterChangeEvent,
  reconcilePendingObservations,
  type PrimaryClanEventStats,
} from './reconcile'
import {
  loadEventDetails,
  loadEventPendingResolution,
  loadObservationPendingResolution,
  type RecordedEvent,
  type ResolvedPendingNotice,
} from './records'

export interface SnapshotInput {
  startedAt: string
  capturedAt: string
  clanPage: SqBClanPage
  targetRow: LeaderboardRow
  nearbyRows: LeaderboardRow[]
  pagesFetched: number
  source?: 'thunderapi' | 'public'
  leaderboardAvailable?: boolean
}

export interface SnapshotResult {
  baseline: boolean
  pollRunId: number
  events: RecordedEvent[]
  resolvedPending: ResolvedPendingNotice[]
  pendingCount: number
  pendingClanObservations: number
  pendingLeaderboardObservations: number
  pagesFetched: number
}

interface OpponentResolution {
  row: LeaderboardRow | null
  note: string | null
}

interface OpponentDeltaFields {
  opponent_rating_before: number | null
  opponent_rating_after: number | null
  opponent_rating_delta: number | null
  opponent_battles_delta: number | null
  opponent_wins_delta: number | null
  opponent_akills_delta: number | null
  opponent_gkills_delta: number | null
  opponent_deaths_delta: number | null
  opponent_ftime_delta: number | null
}

function findOpponent(
  transactionId: string,
  targetClanId: string,
  currentRows: readonly LeaderboardRow[],
  previousRows: ReadonlyMap<string, LeaderboardClanRow>,
): OpponentResolution {
  const candidates = rowsContainingTransaction(transactionId, currentRows, targetClanId)
  if (candidates.length === 0) {
    return { row: null, note: null }
  }
  if (candidates.length === 1) {
    return { row: candidates[0] ?? null, note: null }
  }

  const preferred = candidates.filter((candidate) => {
    const previous = previousRows.get(candidate.clan_id)
    if (previous === undefined) {
      return false
    }
    const previousTransactions = parseTransactionsJson(previous.transactions_json)
    return !previousTransactions.includes(transactionId)
  })
  if (preferred.length === 1) {
    return { row: preferred[0] ?? null, note: null }
  }
  return {
    row: null,
    note: `ambiguous: ${candidates.length} candidate squadrons contain transaction ${transactionId}`,
  }
}

function opponentDeltaFields(
  opponent: LeaderboardRow,
  previous: LeaderboardClanRow | undefined,
  previousPollId: number | null,
  allowDeltas: boolean,
): OpponentDeltaFields {
  const canUseDeltas =
    allowDeltas &&
    previous !== undefined &&
    previousPollId !== null &&
    previous.last_seen_poll_id === previousPollId
  if (!canUseDeltas || previous === undefined) {
    return {
      opponent_rating_before: null,
      opponent_rating_after: null,
      opponent_rating_delta: null,
      opponent_battles_delta: null,
      opponent_wins_delta: null,
      opponent_akills_delta: null,
      opponent_gkills_delta: null,
      opponent_deaths_delta: null,
      opponent_ftime_delta: null,
    }
  }

  const previousRow = leaderboardRowFromDb(previous)
  const delta = diffLeaderboardRows(previousRow, opponent)
  return {
    opponent_rating_before: previousRow.rating,
    opponent_rating_after: opponent.rating,
    opponent_rating_delta: delta.rating_delta,
    opponent_battles_delta: delta.battles_delta,
    opponent_wins_delta: delta.wins_delta,
    opponent_akills_delta: delta.akills_delta,
    opponent_gkills_delta: delta.gkills_delta,
    opponent_deaths_delta: delta.deaths_delta,
    opponent_ftime_delta: delta.ftime_delta,
  }
}

function memberSnapshots(rows: ReadonlyMap<string, MemberStateRow>): Map<string, MemberSnapshot> {
  const map = new Map<string, MemberSnapshot>()
  for (const row of rows.values()) {
    map.set(row.username, {
      username: row.username,
      uid: row.uid,
      personalClanRating: row.personal_clan_rating,
      squadronRole: row.squadron_role,
      squadronJoinedAt: row.squadron_joined_at,
    })
  }
  return map
}

function insertPollRun(
  db: Database,
  input: {
    startedAt: string
    finishedAt: string
    ok: boolean
    error?: string | null
    clanRating?: number | null
    leaderboardPos?: number | null
    pagesFetched: number
    eventsRecorded: number
    pendingTransactions?: number
    source?: string | null
  },
): number {
  const result = db.run(
    `INSERT INTO poll_runs (
       started_at, finished_at, ok, error, clan_rating, leaderboard_pos,
       pages_fetched, events_recorded, pending_transactions, source
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.startedAt,
      input.finishedAt,
      input.ok ? 1 : 0,
      input.error ?? null,
      input.clanRating ?? null,
      input.leaderboardPos ?? null,
      input.pagesFetched,
      input.eventsRecorded,
      input.pendingTransactions ?? 0,
      input.source ?? null,
    ],
  )
  return Number(result.lastInsertRowid)
}

function upsertLeaderboardRow(
  db: Database,
  row: LeaderboardRow,
  capturedAt: string,
  pollRunId: number,
): void {
  db.run(
    `INSERT INTO leaderboard_clans (
       clan_id, pos, name, tag, members_cnt, rating, battles, wins,
       akills, gkills, deaths, ftime, transactions_json,
       first_seen_at, last_seen_at, last_seen_poll_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(clan_id) DO UPDATE SET
       pos = excluded.pos,
       name = excluded.name,
       tag = excluded.tag,
       members_cnt = excluded.members_cnt,
       rating = excluded.rating,
       battles = excluded.battles,
       wins = excluded.wins,
       akills = excluded.akills,
       gkills = excluded.gkills,
       deaths = excluded.deaths,
       ftime = excluded.ftime,
       transactions_json = excluded.transactions_json,
       last_seen_at = excluded.last_seen_at,
       last_seen_poll_id = excluded.last_seen_poll_id`,
    [
      row.clan_id,
      row.pos,
      row.name,
      row.tag,
      row.members_cnt,
      row.rating,
      row.battles,
      row.wins,
      row.akills,
      row.gkills,
      row.deaths,
      row.ftime,
      JSON.stringify(row.transactions),
      capturedAt,
      capturedAt,
      pollRunId,
    ],
  )
}

function updateMemberState(
  db: Database,
  currentMembers: readonly MemberSnapshot[],
  previousMembers: ReadonlyMap<string, MemberSnapshot>,
  capturedAt: string,
  source: string,
): void {
  const currentUsernames = new Set(currentMembers.map((member) => member.username))
  for (const username of previousMembers.keys()) {
    if (!currentUsernames.has(username)) {
      db.run('DELETE FROM member_state WHERE username = ?', [username])
    }
  }
  for (const member of currentMembers) {
    db.run(
      `INSERT INTO member_state (
         username, uid, personal_clan_rating, squadron_role, squadron_joined_at,
         source, first_seen_at, last_seen_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(username) DO UPDATE SET
         uid = excluded.uid,
         personal_clan_rating = excluded.personal_clan_rating,
         squadron_role = excluded.squadron_role,
         squadron_joined_at = excluded.squadron_joined_at,
         source = excluded.source,
         last_seen_at = excluded.last_seen_at`,
      [
        member.username,
        member.uid ?? null,
        member.personalClanRating,
        member.squadronRole,
        member.squadronJoinedAt,
        source,
        capturedAt,
        capturedAt,
      ],
    )
  }
}

function upsertClanPageState(
  db: Database,
  clanId: string,
  rating: number,
  source: string,
  capturedAt: string,
  page: SqBClanPage,
): void {
  db.run(
    `INSERT INTO clan_page_state (
       clan_id, rating, source, battles, wins, akills, gkills, deaths, ftime,
       leaderboard_pos, last_seen_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(clan_id) DO UPDATE SET
       rating = excluded.rating,
       source = excluded.source,
       battles = excluded.battles,
       wins = excluded.wins,
       akills = excluded.akills,
       gkills = excluded.gkills,
       deaths = excluded.deaths,
       ftime = excluded.ftime,
       leaderboard_pos = excluded.leaderboard_pos,
       last_seen_at = excluded.last_seen_at`,
    [
      clanId,
      rating,
      source,
      page.battles ?? null,
      page.wins ?? null,
      page.akills ?? null,
      page.gkills ?? null,
      page.deaths ?? null,
      page.ftime ?? null,
      page.leaderboardPos ?? null,
      capturedAt,
    ],
  )
}

function refreshEventMatchedCount(db: Database, eventId: number): void {
  const row = db
    .query<{ count: number }, [number]>(
      `SELECT COUNT(*) AS count FROM sqb_event_transactions
       WHERE event_id = ? AND resolution_status = 'resolved'`,
    )
    .get(eventId)
  db.run('UPDATE sqb_events SET matched_opponent_count = ? WHERE id = ?', [
    row?.count ?? 0,
    eventId,
  ])
}

function insertClanObservation(
  db: Database,
  input: {
    observedAt: string
    ratingBefore: number
    ratingAfter: number
    memberChanges: readonly MemberChange[]
    source: string
  },
): number {
  const result = db.run(
    `INSERT INTO clan_observations (
       observed_at, rating_before, rating_after, rating_delta, source
     ) VALUES (?, ?, ?, ?, ?)`,
    [
      input.observedAt,
      input.ratingBefore,
      input.ratingAfter,
      input.ratingAfter - input.ratingBefore,
      input.source,
    ],
  )
  const observationId = Number(result.lastInsertRowid)
  for (const change of input.memberChanges) {
    db.run(
      `INSERT INTO clan_observation_members (
         observation_id, username, rating_before, rating_after, rating_delta,
         is_roster_join, is_roster_leave, is_rating_change,
         role_before, role_after, role_changed,
         joined_at_before, joined_at_after, joined_at_changed
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        observationId,
        change.username,
        change.rating_before,
        change.rating_after,
        change.rating_delta,
        change.is_roster_join ? 1 : 0,
        change.is_roster_leave ? 1 : 0,
        change.is_rating_change ? 1 : 0,
        change.role_before,
        change.role_after,
        change.role_changed ? 1 : 0,
        change.joined_at_before,
        change.joined_at_after,
        change.joined_at_changed ? 1 : 0,
      ],
    )
  }
  return observationId
}

function insertLeaderboardObservation(
  db: Database,
  input: {
    observedAt: string
    clanId: string
    ratingBefore: number
    ratingAfter: number
    ratingDelta: number
    battlesDelta: number
    winsDelta: number
    lossesDelta: number
    akillsDelta: number
    gkillsDelta: number
    deathsDelta: number
    ftimeDelta: number
    posBefore: number
    posAfter: number
  },
): number {
  const result = db.run(
    `INSERT INTO leaderboard_observations (
       observed_at, clan_id, rating_before, rating_after, rating_delta,
       battles_delta, wins_delta, losses_delta,
       akills_delta, gkills_delta, deaths_delta, ftime_delta,
       pos_before, pos_after
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.observedAt,
      input.clanId,
      input.ratingBefore,
      input.ratingAfter,
      input.ratingDelta,
      input.battlesDelta,
      input.winsDelta,
      input.lossesDelta,
      input.akillsDelta,
      input.gkillsDelta,
      input.deathsDelta,
      input.ftimeDelta,
      input.posBefore,
      input.posAfter,
    ],
  )
  return Number(result.lastInsertRowid)
}

function insertObservationTransaction(
  db: Database,
  observationId: number,
  input: {
    transactionId: string
    resolved: boolean
    resolutionMethod: string | null
    resolutionNote: string | null
    deltaFields?: OpponentDeltaFields
    opponent?: LeaderboardRow
    resolvedAt: string | null
  },
): void {
  const delta = input.deltaFields
  db.run(
    `INSERT INTO leaderboard_observation_transactions (
       observation_id, transaction_id, resolution_status, resolution_method, resolution_note,
       opponent_clan_id, opponent_name, opponent_tag,
       opponent_rating_before, opponent_rating_after, opponent_rating_delta,
       opponent_battles_delta, opponent_wins_delta,
       opponent_akills_delta, opponent_gkills_delta,
       opponent_deaths_delta, opponent_ftime_delta, resolved_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      observationId,
      input.transactionId,
      input.resolved ? 'resolved' : 'pending',
      input.resolved ? input.resolutionMethod : null,
      input.resolved ? input.resolutionNote : input.resolutionNote,
      input.opponent?.clan_id ?? null,
      input.opponent?.name ?? null,
      input.opponent?.tag ?? null,
      delta?.opponent_rating_before ?? null,
      delta?.opponent_rating_after ?? null,
      delta?.opponent_rating_delta ?? null,
      delta?.opponent_battles_delta ?? null,
      delta?.opponent_wins_delta ?? null,
      delta?.opponent_akills_delta ?? null,
      delta?.opponent_gkills_delta ?? null,
      delta?.opponent_deaths_delta ?? null,
      delta?.opponent_ftime_delta ?? null,
      input.resolvedAt,
    ],
  )
}

function updateTransactionResolution(
  db: Database,
  table: 'sqb_event_transactions' | 'leaderboard_observation_transactions',
  transactionId: number,
  opponent: LeaderboardRow,
  method: string,
  resolvedAt: string,
): void {
  db.run(
    `UPDATE ${table} SET
       resolution_status = 'resolved',
       resolution_method = ?,
       resolution_note = NULL,
       opponent_clan_id = ?,
       opponent_name = ?,
       opponent_tag = ?,
       resolved_at = ?
     WHERE id = ?`,
    [method, opponent.clan_id, opponent.name, opponent.tag, resolvedAt, transactionId],
  )
}

function observationStillPending(db: Database, observationId: number): boolean {
  const row = db
    .query<{ status: string }, [number]>(
      'SELECT status FROM leaderboard_observations WHERE id = ?',
    )
    .get(observationId)
  return row?.status === 'pending'
}

export function recordSnapshot(db: Database, input: SnapshotInput): SnapshotResult {
  const write = db.transaction((): SnapshotResult => {
    const leaderboardAvailable = input.leaderboardAvailable ?? true
    if (leaderboardAvailable && !input.targetRow.has_astat) {
      throw new Error('Target leaderboard row is missing astat counters; refusing to record state.')
    }

    const previousTarget = getTargetLeaderboardRow(db, input.targetRow.clan_id)
    const previousClanState = getClanPageState(db, input.targetRow.clan_id)
    const previousPoll = getLastSuccessfulPoll(db)
    const previousRows = leaderboardAvailable ? loadLeaderboardRows(db) : new Map<string, LeaderboardClanRow>()
    const previousMembers = memberSnapshots(loadMemberState(db))
    const pendingEventBefore = leaderboardAvailable ? loadPendingTransactions(db) : []
    const pendingObservationBefore = leaderboardAvailable
      ? loadPendingObservationTransactions(db)
      : []

    const currentRowsByClan = new Map<string, LeaderboardRow>()
    if (leaderboardAvailable) {
      for (const row of input.nearbyRows) {
        currentRowsByClan.set(row.clan_id, row)
      }
      currentRowsByClan.set(input.targetRow.clan_id, input.targetRow)
    }
    const currentRows = [...currentRowsByClan.values()]

    const source = input.source ?? 'public'
    const currentMembers: MemberSnapshot[] = input.clanPage.members.map((member) => ({
      username: member.username,
      uid: member.uid ?? null,
      personalClanRating: member.personalClanRating,
      squadronRole: member.squadronRole,
      squadronJoinedAt: member.squadronJoinedAt,
    }))

    const baseline = previousTarget === undefined && previousClanState === undefined
    if (baseline) {
      const pollRunId = insertPollRun(db, {
        startedAt: input.startedAt,
        finishedAt: input.capturedAt,
        ok: true,
        clanRating: input.clanPage.squadronRating,
        leaderboardPos: input.targetRow.pos,
        pagesFetched: leaderboardAvailable ? input.pagesFetched : 0,
        eventsRecorded: 0,
        pendingTransactions: 0,
        source,
      })
      if (leaderboardAvailable) {
        for (const row of currentRows) {
          upsertLeaderboardRow(db, row, input.capturedAt, pollRunId)
        }
      }
      updateMemberState(db, currentMembers, previousMembers, input.capturedAt, source)
      upsertClanPageState(
        db,
        input.targetRow.clan_id,
        input.clanPage.squadronRating,
        source,
        input.capturedAt,
        input.clanPage,
      )
      return {
        baseline: true,
        pollRunId,
        events: [],
        resolvedPending: [],
        pendingCount: 0,
        pendingClanObservations: 0,
        pendingLeaderboardObservations: 0,
        pagesFetched: leaderboardAvailable ? input.pagesFetched : 0,
      }
    }

    const previousTargetRow =
      previousTarget !== undefined ? leaderboardRowFromDb(previousTarget) : null
    const previousSnapshotAt =
      previousPoll?.finished_at ??
      previousTarget?.last_seen_at ??
      previousClanState?.last_seen_at ??
      null
    const previousPollId = previousPoll?.id ?? null
    const previousClanRating =
      previousClanState?.rating ?? previousTargetRow?.rating ?? input.clanPage.squadronRating
    const currentClanRating = input.clanPage.squadronRating
    const previousSource = previousClanState?.source ?? 'public'
    const sourceChanged = previousSource !== source

    const updatedEventTransactionIds = new Set<number>()
    const updatedObservationTransactionIds = new Set<number>()

    for (const pending of pendingEventBefore) {
      const resolution = findOpponent(
        pending.transaction_id,
        input.targetRow.clan_id,
        currentRows,
        previousRows,
      )
      if (resolution.row !== null) {
        updateTransactionResolution(
          db,
          'sqb_event_transactions',
          pending.id,
          resolution.row,
          'retry',
          input.capturedAt,
        )
        refreshEventMatchedCount(db, pending.event_id)
        updatedEventTransactionIds.add(pending.id)
      } else if (resolution.note !== null) {
        db.run('UPDATE sqb_event_transactions SET resolution_note = ? WHERE id = ?', [
          resolution.note,
          pending.id,
        ])
      }
    }

    for (const pending of pendingObservationBefore) {
      const resolution = findOpponent(
        pending.transaction_id,
        input.targetRow.clan_id,
        currentRows,
        previousRows,
      )
      if (resolution.row !== null) {
        updateTransactionResolution(
          db,
          'leaderboard_observation_transactions',
          pending.id,
          resolution.row,
          'retry',
          input.capturedAt,
        )
        updatedObservationTransactionIds.add(pending.id)
      } else if (resolution.note !== null) {
        db.run(
          'UPDATE leaderboard_observation_transactions SET resolution_note = ? WHERE id = ?',
          [resolution.note, pending.id],
        )
      }
    }

    const events: RecordedEvent[] = []

    if (leaderboardAvailable && previousTargetRow !== null) {
      const targetDelta = diffLeaderboardRows(previousTargetRow, input.targetRow)
      const appendedIds = newTransactionIds(
        previousTargetRow.transactions,
        input.targetRow.transactions,
      )
      const meaningfulLeaderboardChange =
        targetDelta.battles_delta !== 0 ||
        targetDelta.wins_delta !== 0 ||
        targetDelta.rating_delta !== 0
      if (meaningfulLeaderboardChange) {
        const observationId = insertLeaderboardObservation(db, {
          observedAt: input.capturedAt,
          clanId: input.targetRow.clan_id,
          ratingBefore: previousTargetRow.rating,
          ratingAfter: input.targetRow.rating,
          ratingDelta: targetDelta.rating_delta,
          battlesDelta: targetDelta.battles_delta,
          winsDelta: targetDelta.wins_delta,
          lossesDelta: targetDelta.losses_delta,
          akillsDelta: targetDelta.akills_delta,
          gkillsDelta: targetDelta.gkills_delta,
          deathsDelta: targetDelta.deaths_delta,
          ftimeDelta: targetDelta.ftime_delta,
          posBefore: previousTargetRow.pos,
          posAfter: input.targetRow.pos,
        })
        const isReset =
          targetDelta.battles_delta < 0 || targetDelta.wins_delta < 0
        if (!isReset && targetDelta.battles_delta > 0) {
          for (const transactionId of appendedIds) {
            const resolution = findOpponent(
              transactionId,
              input.targetRow.clan_id,
              currentRows,
              previousRows,
            )
            if (resolution.row === null) {
              insertObservationTransaction(db, observationId, {
                transactionId,
                resolved: false,
                resolutionMethod: null,
                resolutionNote: resolution.note,
                resolvedAt: null,
              })
            } else {
              const opponent = resolution.row
              const opponentPrevious = previousRows.get(opponent.clan_id)
              insertObservationTransaction(db, observationId, {
                transactionId,
                resolved: true,
                resolutionMethod: 'poll',
                resolutionNote: null,
                opponent,
                deltaFields: opponentDeltaFields(
                  opponent,
                  opponentPrevious,
                  previousPollId,
                  true,
                ),
                resolvedAt: input.capturedAt,
              })
            }
          }
        }
      }
    }

    const hasClanAstat =
      input.clanPage.battles !== undefined &&
      input.clanPage.wins !== undefined &&
      input.clanPage.akills !== undefined &&
      input.clanPage.gkills !== undefined &&
      input.clanPage.deaths !== undefined &&
      input.clanPage.ftime !== undefined
    const hasPreviousClanAstat =
      previousClanState !== undefined &&
      previousClanState.battles !== null &&
      previousClanState.wins !== null &&
      previousClanState.akills !== null &&
      previousClanState.gkills !== null &&
      previousClanState.deaths !== null &&
      previousClanState.ftime !== null
    const primaryThunder =
      source === 'thunderapi' && hasClanAstat && hasPreviousClanAstat && previousClanState !== undefined

    if (!sourceChanged) {
      const memberChanges = diffMembers(previousMembers, currentMembers)
      const clanRatingChanged = currentClanRating !== previousClanRating
      if (memberChanges.length > 0 || clanRatingChanged) {
        const hasMemberRatingChange = memberChanges.some(
          (change) => change.is_rating_change,
        )
        const rosterOnly =
          !clanRatingChanged && !hasMemberRatingChange && memberChanges.length > 0
        if (rosterOnly) {
          events.push(
            recordStandaloneRosterChangeEvent(db, {
              detectedAt: input.capturedAt,
              previousSnapshotAt,
              ratingBefore: previousClanRating,
              ratingAfter: currentClanRating,
              memberChanges,
              source,
            }),
          )
        } else {
          const observationId = insertClanObservation(db, {
            observedAt: input.capturedAt,
            ratingBefore: previousClanRating,
            ratingAfter: currentClanRating,
            memberChanges,
            source,
          })
          if (primaryThunder && previousClanState !== undefined) {
            const battlesDelta =
              (input.clanPage.battles ?? 0) - (previousClanState.battles ?? 0)
            const winsDelta =
              (input.clanPage.wins ?? 0) - (previousClanState.wins ?? 0)
            const stats: PrimaryClanEventStats = {
              battlesDelta,
              winsDelta,
              lossesDelta: battlesDelta - winsDelta,
              akillsDelta:
                (input.clanPage.akills ?? 0) - (previousClanState.akills ?? 0),
              gkillsDelta:
                (input.clanPage.gkills ?? 0) - (previousClanState.gkills ?? 0),
              deathsDelta:
                (input.clanPage.deaths ?? 0) - (previousClanState.deaths ?? 0),
              ftimeDelta:
                (input.clanPage.ftime ?? 0) - (previousClanState.ftime ?? 0),
              posBefore: previousClanState.leaderboard_pos ?? null,
              posAfter: input.clanPage.leaderboardPos ?? null,
            }
            const primaryEvent = createEventFromClanObservation(
              db,
              observationId,
              stats,
              input.capturedAt,
              previousSnapshotAt,
            )
            if (primaryEvent !== null) {
              events.push(primaryEvent)
            }
          }
        }
      }
    }

    // A source switch updates the clan/member baseline without diffing metrics:
    // public integers and ThunderAPI decimals are not comparable.
    updateMemberState(db, currentMembers, previousMembers, input.capturedAt, source)
    upsertClanPageState(
      db,
      input.targetRow.clan_id,
      currentClanRating,
      source,
      input.capturedAt,
      input.clanPage,
    )

    if (primaryThunder) {
      enrichPendingLeaderboardObservations(db, input.capturedAt)
    } else if (leaderboardAvailable) {
      events.push(
        ...reconcilePendingObservations(db, input.capturedAt, previousSnapshotAt),
      )
    }

    const resolvedPending: ResolvedPendingNotice[] = []
    for (const transactionId of updatedEventTransactionIds) {
      const notice = loadEventPendingResolution(db, transactionId)
      if (notice !== null && notice.transaction.resolution_status === 'resolved') {
        resolvedPending.push(notice)
      }
    }
    for (const transactionId of updatedObservationTransactionIds) {
      const notice = loadObservationPendingResolution(db, transactionId)
      if (
        notice !== null &&
        notice.observation_id !== null &&
        notice.transaction.resolution_status === 'resolved' &&
        observationStillPending(db, notice.observation_id)
      ) {
        resolvedPending.push(notice)
      }
    }

    const pendingCount = countPendingTransactions(db)
    const pendingClanObservations = countPendingClanObservations(db)
    const pendingLeaderboardObservations = countPendingLeaderboardObservations(db)
    const pollRunId = insertPollRun(db, {
      startedAt: input.startedAt,
      finishedAt: input.capturedAt,
      ok: true,
      clanRating: currentClanRating,
      leaderboardPos: input.targetRow.pos,
      pagesFetched: leaderboardAvailable ? input.pagesFetched : 0,
      eventsRecorded: events.length,
      pendingTransactions: pendingCount,
      source,
    })

    if (leaderboardAvailable) {
      for (const row of currentRows) {
        upsertLeaderboardRow(db, row, input.capturedAt, pollRunId)
      }
    }

    return {
      baseline: false,
      pollRunId,
      events,
      resolvedPending,
      pendingCount,
      pendingClanObservations,
      pendingLeaderboardObservations,
      pagesFetched: leaderboardAvailable ? input.pagesFetched : 0,
    }
  })

  return write()
}

export function recordFailedPoll(
  db: Database,
  startedAt: string,
  finishedAt: string,
  error: string,
): number {
  return insertPollRun(db, {
    startedAt,
    finishedAt,
    ok: false,
    error,
    pagesFetched: 0,
    eventsRecorded: 0,
  })
}

export function resolvePendingTransactionScan(
  db: Database,
  transaction: SqbEventTransactionRow,
  opponent: LeaderboardRow,
  capturedAt: string,
): ResolvedPendingNotice | null {
  if (transaction.resolution_status !== 'pending') {
    return null
  }
  updateTransactionResolution(
    db,
    'sqb_event_transactions',
    transaction.id,
    opponent,
    'scan',
    capturedAt,
  )
  refreshEventMatchedCount(db, transaction.event_id)
  return loadEventPendingResolution(db, transaction.id)
}

export function resolveObservationPendingTransactionScan(
  db: Database,
  transaction: LeaderboardObservationTransactionRow,
  opponent: LeaderboardRow,
  capturedAt: string,
): ResolvedPendingNotice | null {
  if (transaction.resolution_status !== 'pending') {
    return null
  }
  updateTransactionResolution(
    db,
    'leaderboard_observation_transactions',
    transaction.id,
    opponent,
    'scan',
    capturedAt,
  )
  return loadObservationPendingResolution(db, transaction.id)
}

export { loadEventDetails }
export type { RecordedEvent, ResolvedPendingNotice }

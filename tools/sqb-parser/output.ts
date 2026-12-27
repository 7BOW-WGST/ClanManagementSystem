import type { ResolvedPendingNotice, RecordedEvent } from './records'
import type { SnapshotResult } from './snapshot'

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

function printOpponent(transaction: {
  transaction_id: string
  opponent_tag: string | null
  opponent_name: string | null
  opponent_rating_delta: number | null
  opponent_rating_before: number | null
  opponent_rating_after: number | null
  opponent_battles_delta: number | null
  opponent_wins_delta: number | null
  resolution_note: string | null
}): void {
  if (transaction.opponent_name !== null) {
    const tag = transaction.opponent_tag === null ? '' : `[${transaction.opponent_tag}] `
    const rating =
      transaction.opponent_rating_delta === null
        ? 'rating delta unavailable'
        : `rating ${transaction.opponent_rating_before} -> ${transaction.opponent_rating_after} ` +
          `(${signed(transaction.opponent_rating_delta)})`
    const record =
      transaction.opponent_battles_delta === null
        ? ''
        : `, battles ${signed(transaction.opponent_battles_delta)}, wins ${signed(
            transaction.opponent_wins_delta ?? 0,
          )}`
    console.log(
      `  tx ${transaction.transaction_id}: opponent ${tag}${transaction.opponent_name} (${rating}${record})`,
    )
  } else {
    const note = transaction.resolution_note === null ? '' : ` (${transaction.resolution_note})`
    console.log(`  tx ${transaction.transaction_id}: opponent pending${note}`)
  }
}

export function printPendingResolution(notice: ResolvedPendingNotice): void {
  const transaction = notice.transaction
  if (transaction.opponent_name === null || transaction.opponent_tag === null) {
    return
  }
  const target =
    notice.scope === 'event'
      ? `event #${notice.event_id ?? 'n/a'}`
      : `leaderboard observation #${notice.observation_id ?? 'n/a'}`
  console.log(
    `Resolved pending ${target} tx ${transaction.transaction_id}: ` +
      `opponent [${transaction.opponent_tag}] ${transaction.opponent_name}`,
  )
}

function printEvent(event: RecordedEvent): void {
  const row = event.event
  const ratingDelta = row.rating_delta === null ? 'n/a' : signed(row.rating_delta)
  console.log(
    `Event #${row.id} ${row.event_type}: rating ${row.rating_before} -> ${row.rating_after} ` +
      `(${ratingDelta}), battles ${signed(row.battles_delta)}, wins ${signed(row.wins_delta)}, ` +
      `losses ${signed(row.losses_delta)}, pos ${row.leaderboard_pos_before} -> ${row.leaderboard_pos_after}` +
      (row.clan_observation_count > 1 || row.leaderboard_observation_count > 1
        ? ` [clan_obs=${row.clan_observation_count}, leaderboard_obs=${row.leaderboard_observation_count}]`
        : ''),
  )

  const participants = event.members.filter((member) => member.participated === 1)
  if (participants.length > 0) {
    console.log(
      '  participants: ' +
        participants
          .map((member) => `${member.username} (${signed(member.rating_delta ?? 0)})`)
          .join(', '),
    )
  } else if (row.event_type === 'battle') {
    console.log(
      '  participants: none detected by rating change (0-rated members losing cannot be observed anonymously)',
    )
  }

  const rosterChanges = event.members.filter(
    (member) =>
      member.participated !== 1 &&
      (member.is_roster_join === 1 ||
        member.is_roster_leave === 1 ||
        member.role_changed === 1 ||
        member.joined_at_changed === 1),
  )
  if (rosterChanges.length > 0) {
    console.log(
      '  roster changes: ' +
        rosterChanges
          .map((member) => {
            const flags: string[] = []
            if (member.is_roster_join === 1) flags.push('joined')
            if (member.is_roster_leave === 1) flags.push('left')
            if (member.role_changed === 1) flags.push('role')
            if (member.joined_at_changed === 1) flags.push('join date')
            return `${member.username} (${flags.join('/')})`
          })
          .join(', '),
    )
  }

  for (const transaction of event.transactions) {
    printOpponent(transaction)
  }
}

export function printPollResult(result: SnapshotResult): void {
  if (result.baseline) {
    console.log(
      `Baseline recorded: poll=${result.pollRunId}, pages=${result.pagesFetched}, ` +
        `pending_observations=clan:${result.pendingClanObservations},lb:${result.pendingLeaderboardObservations}, ` +
        `pending_tx=${result.pendingCount}`,
    )
    return
  }

  if (result.events.length === 0) {
    console.log(
      `No matched event: poll=${result.pollRunId}, pages=${result.pagesFetched}, ` +
        `pending_observations=clan:${result.pendingClanObservations},lb:${result.pendingLeaderboardObservations}, ` +
        `pending_tx=${result.pendingCount}`,
    )
  } else {
    for (const event of result.events) {
      printEvent(event)
    }
    if (result.pendingClanObservations > 0 || result.pendingLeaderboardObservations > 0) {
      console.log(
        `Pending observations: clan=${result.pendingClanObservations}, ` +
          `leaderboard=${result.pendingLeaderboardObservations}`,
      )
    }
  }

  for (const resolution of result.resolvedPending) {
    printPendingResolution(resolution)
  }
}

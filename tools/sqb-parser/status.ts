import { parseCommonArgs } from './cli'
import { loadConfig } from './config'
import {
  countPendingClanObservations,
  countPendingLeaderboardObservations,
  countPendingTransactions,
  getClanPageState,
  getLastSuccessfulPoll,
  getTargetLeaderboardRow,
  openSqbDatabase,
  type PollRunRow,
  type SqbEventRow,
} from './db'
import { loadEventDetails } from './records'

const HELP = `Usage: bun run status [options]

Show the latest recorded 7BOW/SQB state, pending observations, and recent events.

Options:
  --db <path>       SQLite database path (default: output/sqb.sqlite)
  --events <path>   JSONL event feed path (default: output/sqb-events.jsonl)
  -h, --help        Show this help
`

interface EventCountRow {
  event_type: string
  count: number
}

function formatDelta(value: number | null): string {
  if (value === null) {
    return 'n/a'
  }
  return value > 0 ? `+${value}` : String(value)
}

async function main(): Promise<void> {
  const args = parseCommonArgs(Bun.argv.slice(2))
  if (args.help) {
    console.log(HELP)
    return
  }

  const config = await loadConfig({
    dbPath: args.dbPath,
    eventsPath: args.eventsPath,
  })
  const db = openSqbDatabase(config.dbPath)
  try {
    const latestPoll = db
      .query<PollRunRow, []>('SELECT * FROM poll_runs ORDER BY id DESC LIMIT 1')
      .get()
    const lastSuccess = getLastSuccessfulPoll(db)
    const target = getTargetLeaderboardRow(db, config.clanId)
    const clanPageState = getClanPageState(db, config.clanId)
    const memberCount =
      db
        .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM member_state')
        .get()?.count ?? 0

    console.log(`Database: ${config.dbPath}`)
    if (latestPoll === undefined || latestPoll === null) {
      console.log('No polls recorded yet.')
      return
    }

    console.log(
      `Latest poll: #${latestPoll.id} ${latestPoll.ok === 1 ? 'ok' : 'FAILED'} ` +
        `started=${latestPoll.started_at} finished=${latestPoll.finished_at}` +
        (latestPoll.source === null ? '' : ` source=${latestPoll.source}`) +
        (latestPoll.error === null ? '' : ` error="${latestPoll.error}"`),
    )
    if (lastSuccess !== undefined) {
      console.log(
        `Last successful poll: #${lastSuccess.id} at ${lastSuccess.finished_at}, ` +
          `events=${lastSuccess.events_recorded}, pages=${lastSuccess.pages_fetched}`,
      )
    }
    if (clanPageState !== undefined) {
      console.log(
        `7BOW clan state: rating=${clanPageState.rating}, source=${clanPageState.source}, last_seen=${clanPageState.last_seen_at}`,
      )
    } else {
      console.log('7BOW clan page state: missing')
    }
    if (target !== undefined) {
      console.log(
        `7BOW leaderboard: pos=${target.pos}, rating=${target.rating}, ` +
          `battles=${target.battles}, wins=${target.wins}, members=${memberCount}, ` +
          `last_seen=${target.last_seen_at}`,
      )
    } else {
      console.log('7BOW leaderboard state: missing (baseline not recorded yet)')
    }

    console.log(
      `Pending observations: clan=${countPendingClanObservations(db)}, ` +
        `leaderboard=${countPendingLeaderboardObservations(db)}`,
    )
    console.log(`Pending opponent transactions: ${countPendingTransactions(db)}`)

    const counts = db
      .query<EventCountRow, []>(
        'SELECT event_type, COUNT(*) AS count FROM sqb_events GROUP BY event_type ORDER BY event_type',
      )
      .all()
    console.log(
      'Events: ' +
        (counts.length === 0
          ? 'none'
          : counts.map((row) => `${row.event_type}=${row.count}`).join(', ')),
    )
    const battleCount =
      db.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM sqb_battles').get()?.count ?? 0
    console.log(`Battle placeholder records: ${battleCount}`)

    const recent = db
      .query<SqbEventRow, []>('SELECT * FROM sqb_events ORDER BY id DESC LIMIT 5')
      .all()
    if (recent.length > 0) {
      console.log('Recent events:')
      for (const row of recent) {
        const details = loadEventDetails(db, row.id)
        if (details === null) {
          continue
        }
        const participants = details.members
          .filter((member) => member.participated === 1)
          .map((member) => `${member.username} (${formatDelta(member.rating_delta)})`)
        console.log(
          `  #${row.id} ${row.detected_at} ${row.event_type} [${row.source}, ${row.confidence}]: rating ${row.rating_before} -> ` +
            `${row.rating_after} (${formatDelta(row.rating_delta)}), battles ${formatDelta(
              row.battles_delta,
            )}, wins ${formatDelta(row.wins_delta)}, placeholders=${details.battles.length}` +
            (participants.length === 0 ? '' : `; participants: ${participants.join(', ')}`),
        )
        for (const transaction of details.transactions) {
          if (transaction.opponent_name !== null) {
            console.log(
              `    tx ${transaction.transaction_id}: [${transaction.opponent_tag ?? ''}] ` +
                `${transaction.opponent_name} via ${transaction.resolution_method ?? 'unknown'}` +
                (transaction.opponent_rating_delta === null
                  ? ''
                  : `, rating ${formatDelta(transaction.opponent_rating_delta)}`),
            )
          } else {
            console.log(
              `    tx ${transaction.transaction_id}: pending` +
                (transaction.resolution_note === null
                  ? ''
                  : ` (${transaction.resolution_note})`),
            )
          }
        }
      }
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

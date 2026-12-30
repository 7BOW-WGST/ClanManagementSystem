import { parseCommonArgs } from './cli'
import { loadConfig } from './config'
import {
  loadMemberStates,
  loadSquadronStates,
  openStatusDatabase,
} from './db'
import { loadLatestPollRun, loadRecentEvents } from './record'

const HELP = `Usage: bun run status [options]

Show the latest War Thunder status snapshots and recent diff events.

Options:
  --db <path>       SQLite database path (default: output/warthunder-status.sqlite)
  --events <path>   JSONL event feed path (default: output/warthunder-status-events.jsonl)
  -h, --help        Show this help
`

async function main(): Promise<void> {
  const args = parseCommonArgs(Bun.argv.slice(2))
  if (args.help) {
    console.log(HELP)
    return
  }
  const config = await loadConfig({ dbPath: args.dbPath, eventsPath: args.eventsPath })
  const db = openStatusDatabase(config.dbPath)
  try {
    const latest = loadLatestPollRun(db)
    if (latest === undefined) {
      console.log('No polls recorded yet.')
      return
    }
    console.log(
      `Latest poll: #${latest.id} ${latest.ok === 1 ? 'ok' : 'FAILED'} started=${latest.started_at} finished=${latest.finished_at} squadrons=${latest.squadrons_ok} events=${latest.events_recorded}` +
        (latest.error === null ? '' : ` error="${latest.error}"`),
    )
    const states = loadSquadronStates(db)
    const members = loadMemberStates(db)
    for (const state of states.values()) {
      const count = members.filter((member) => member.squadron_id === state.squadron_id).length
      console.log(
        `[${state.code}] id=${state.squadron_id} rating=${state.rating} activity=${state.activity} ` +
          `members=${state.member_count}/${count} rank=${state.leaderboard_pos ?? 'n/a'} ` +
          `season=${state.season_id ?? 'n/a'} source=${state.source} fetched=${state.fetched_at}`,
      )
    }
    const events = loadRecentEvents(db, 20)
    if (events.length > 0) {
      console.log('Recent events:')
      for (const event of events) {
        console.log(
          `  #${event.id} ${event.detected_at} [${event.squadron_id}] ${event.event_type}: ` +
            `${event.nickname ?? event.uid ?? event.member_key ?? ''} ${event.details_json}`,
        )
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

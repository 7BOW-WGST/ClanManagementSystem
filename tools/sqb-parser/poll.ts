import { configOverrides, parseCommonArgs } from './cli'
import { loadConfig } from './config'
import { openSqbDatabase } from './db'
import { printPollResult } from './output'
import { pollOnce } from './poller'

const HELP = `Usage: bun run poll [options]

Fetch the public 7BOW clan page and nearby public leaderboard rows, diff them
against the last successful snapshot, and record any battle/state changes.

Options:
  --db <path>       SQLite database path (default: output/sqb.sqlite)
  --events <path>   JSONL event feed path (default: output/sqb-events.jsonl)
  -h, --help        Show this help
`

async function main(): Promise<void> {
  const args = parseCommonArgs(Bun.argv.slice(2))
  if (args.help) {
    console.log(HELP)
    return
  }

  const config = await loadConfig(configOverrides(args))
  const db = openSqbDatabase(config.dbPath)
  try {
    const result = await pollOnce(db, config)
    printPollResult(result)
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

import { parseCommonArgs } from './cli'
import { loadConfig } from './config'
import { openStatusDatabase } from './db'
import { printStatusResult } from './output'
import { pollStatusOnce } from './poller'

const HELP = `Usage: bun run poll [options]

Fetch the three 7BOW-family squadron snapshots once and record state diffs.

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
    const result = await pollStatusOnce(db, config)
    printStatusResult(result)
    if (!result.ok) {
      process.exitCode = 1
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

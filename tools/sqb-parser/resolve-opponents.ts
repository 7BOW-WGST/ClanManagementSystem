import { parseCommonArgs } from './cli'
import { loadConfig } from './config'
import { openSqbDatabase } from './db'
import { printPendingResolution } from './output'
import { resolvePendingOpponents } from './resolver'

const HELP = `Usage: bun run resolve-opponents [options]

Scan leaderboard pages around 7BOW's current position to resolve pending
transaction IDs from earlier battle events.

Options:
  --db <path>           SQLite database path (default: output/sqb.sqlite)
  --events <path>       JSONL event feed path (default: output/sqb-events.jsonl)
  --radius-pages <n>    Pages to scan on each side of 7BOW (default: 20)
  --max-pages <n>       Maximum pages to fetch (default: 80)
  -h, --help            Show this help
`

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
    const result = await resolvePendingOpponents(db, config, {
      radiusPages: args.radiusPages,
      maxPages: args.maxPages,
    })
    console.log(
      `Scanned ${result.scannedPages} page(s): resolved=${result.resolved.length}, ` +
        `remaining_pending=${result.remainingPending}, ambiguous=${result.ambiguous}`,
    )
    for (const resolution of result.resolved) {
      printPendingResolution(resolution)
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

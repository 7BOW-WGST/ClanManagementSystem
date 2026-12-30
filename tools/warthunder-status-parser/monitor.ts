import { parseCommonArgs } from './cli'
import { loadConfig } from './config'
import { openStatusDatabase } from './db'
import { printStatusResult } from './output'
import { pollStatusOnce } from './poller'
import { nextAlignedPollTimeStrictlyAfter } from './schedule'

const HELP = `Usage: bun run monitor [options]

Poll the three squadrons at aligned 10-minute clock boundaries
(:10, :20, :30, ...) with configured jitter.

Options:
  --db <path>       SQLite database path (default: output/warthunder-status.sqlite)
  --events <path>   JSONL event feed path (default: output/warthunder-status-events.jsonl)
  -h, --help        Show this help
`

async function sleepUntil(targetMs: number, isStopping: () => boolean): Promise<void> {
  while (!isStopping()) {
    const remaining = targetMs - Date.now()
    if (remaining <= 0) return
    await Bun.sleep(Math.min(1_000, remaining))
  }
}

async function main(): Promise<void> {
  const args = parseCommonArgs(Bun.argv.slice(2))
  if (args.help) {
    console.log(HELP)
    return
  }
  const config = await loadConfig({ dbPath: args.dbPath, eventsPath: args.eventsPath })
  const db = openStatusDatabase(config.dbPath)
  let stopping = false
  const stop = (): void => {
    if (!stopping) {
      stopping = true
      console.log('Stopping after the current poll...')
    }
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  console.log(
    `Monitoring 3 squadrons every ${config.pollIntervalMs}ms aligned to clock boundaries ` +
      `(jitter 0..${config.pollJitterMs}ms, db=${config.dbPath})`,
  )
  try {
    while (!stopping) {
      const target = nextAlignedPollTimeStrictlyAfter(
        Date.now(),
        config.pollIntervalMs,
        config.pollJitterMs,
      )
      console.log(`Next poll at ${new Date(target).toISOString()}`)
      await sleepUntil(target, () => stopping)
      if (stopping) break
      try {
        const result = await pollStatusOnce(db, config)
        console.log(`[${new Date().toISOString()}]`)
        printStatusResult(result)
      } catch (error) {
        console.error(
          `[${new Date().toISOString()}] Poll failed: ${error instanceof Error ? error.message : String(error)}`,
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

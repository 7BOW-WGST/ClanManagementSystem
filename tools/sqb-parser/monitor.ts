import { configOverrides, parseCommonArgs } from './cli'
import { loadConfig } from './config'
import { openSqbDatabase } from './db'
import { printPollResult } from './output'
import { pollOnce } from './poller'

const HELP = `Usage: bun run monitor [options]

Continuously poll the public 7BOW clan page and leaderboard state.
The default interval is 60 seconds with configurable jitter.

Options:
  --db <path>          SQLite database path (default: output/sqb.sqlite)
  --events <path>      JSONL event feed path (default: output/sqb-events.jsonl)
  --interval-ms <n>    Override the poll interval in milliseconds
  -h, --help           Show this help
`

async function sleepUntil(targetMs: number, isStopping: () => boolean): Promise<void> {
  while (!isStopping()) {
    const remaining = targetMs - Date.now()
    if (remaining <= 0) {
      return
    }
    await Bun.sleep(Math.min(1_000, remaining))
  }
}

async function main(): Promise<void> {
  const args = parseCommonArgs(Bun.argv.slice(2))
  if (args.help) {
    console.log(HELP)
    return
  }

  const config = await loadConfig(configOverrides(args))
  const db = openSqbDatabase(config.dbPath)
  let stopping = false
  const requestStop = (): void => {
    if (!stopping) {
      stopping = true
      console.log('Stopping after the current poll...')
    }
  }
  process.on('SIGINT', requestStop)
  process.on('SIGTERM', requestStop)

  console.log(
    `Monitoring 7BOW every ${config.pollIntervalMs}ms ` +
      `(jitter ±${config.pollJitterMs}ms, db=${config.dbPath})`,
  )

  try {
    while (!stopping) {
      try {
        const result = await pollOnce(db, config)
        const timestamp = new Date().toISOString()
        console.log(`[${timestamp}]`)
        printPollResult(result)
      } catch (error) {
        const timestamp = new Date().toISOString()
        const message = error instanceof Error ? error.message : String(error)
        console.error(`[${timestamp}] Poll failed: ${message}`)
      }

      if (stopping) {
        break
      }
      const jitter =
        config.pollJitterMs > 0
          ? Math.floor((Math.random() * 2 - 1) * config.pollJitterMs)
          : 0
      const delayMs = Math.max(1_000, config.pollIntervalMs + jitter)
      console.log(`Next poll in ${(delayMs / 1_000).toFixed(1)}s`)
      await sleepUntil(Date.now() + delayMs, () => stopping)
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

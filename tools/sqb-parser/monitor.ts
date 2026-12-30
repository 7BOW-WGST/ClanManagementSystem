import { configOverrides, parseCommonArgs } from './cli'
import { loadConfig } from './config'
import { openSqbDatabase } from './db'
import { printPollResult } from './output'
import { pollOnce } from './poller'
import {
  activeSessionWindows,
  describeMonitoringSchedule,
  enabledSessionWindows,
  nextWindowStartUtc,
} from './sessions'

const HELP = `Usage: bun run monitor [options]

Poll 7BOW during enabled SQB session windows plus 60 minutes after session end.

Fixed UTC windows:
  EU 14:00-22:00 (enabled by default, SQB_MONITOR_EU)
  NA 01:00-07:00 (disabled by default, SQB_MONITOR_NA)

Options:
  --db <path>          SQLite database path (default: output/sqb.sqlite)
  --events <path>      JSONL event feed path (default: output/sqb-events.jsonl)
  --interval-ms <n>    Override the active-window poll interval in milliseconds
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
  const windows = enabledSessionWindows({
    monitorEu: config.monitorEu,
    monitorNa: config.monitorNa,
    graceMinutes: config.sessionGraceMinutes,
  })
  if (windows.length === 0) {
    throw new Error(
      'No SQB session windows are enabled. Set SQB_MONITOR_EU=true and/or SQB_MONITOR_NA=true.',
    )
  }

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
    `Monitoring 7BOW every ${config.pollIntervalMs}ms during ${describeMonitoringSchedule(
      windows,
      config.sessionGraceMinutes,
    )} (db=${config.dbPath})`,
  )

  try {
    while (!stopping) {
      const now = new Date()
      const active = activeSessionWindows(now, windows, config.sessionGraceMinutes)
      if (active.length === 0) {
        const nextStart = nextWindowStartUtc(now, windows)
        if (nextStart === null) {
          throw new Error('No next SQB session window could be computed.')
        }
        console.log(
          `[${now.toISOString()}] Idle until next SQB session window at ${nextStart.toISOString()}`,
        )
        await sleepUntil(nextStart.getTime(), () => stopping)
        continue
      }

      const pollStartedAt = Date.now()
      try {
        const result = await pollOnce(db, config)
        const timestamp = new Date().toISOString()
        console.log(`[${timestamp}] session=${active.map((window) => window.id).join(',')}`)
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
        config.pollJitterMs > 0 ? Math.floor(Math.random() * config.pollJitterMs) : 0
      const delayMs = Math.max(1_000, config.pollIntervalMs + jitter)
      const nextTarget = pollStartedAt + delayMs
      await sleepUntil(nextTarget, () => stopping)
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

import { parseLogsArgs } from './cli'
import { loadConfig } from './config'
import {
  loadLatestClanFetchRuns,
  loadLatestHarvestRun,
  openLogsDatabase,
  type ClanLogRow,
} from './db'

const HELP = `Usage: bun run status [options]

Show the latest War Thunder logs harvest, per-squadron coverage, action counts,
and recent kick/leave/accept/role-change logs.

Options:
  --db <path>         SQLite cache path (default: cache/warthunder-logs.sqlite)
  --snapshot <path>   Snapshot JSON path (default: output/warthunder-logs.json)
  -h, --help          Show this help
`

function parseActionCounts(value: string): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {}
    }
    const counts: Record<string, number> = {}
    for (const [key, item] of Object.entries(parsed)) {
      if (typeof item === 'number' && Number.isFinite(item)) {
        counts[key] = item
      }
    }
    return counts
  } catch {
    return {}
  }
}

function describeLog(log: ClanLogRow): string {
  const who =
    log.affected_nickname === null
      ? log.affected_id ?? 'n/a'
      : `${log.affected_nickname} (${log.affected_id ?? 'n/a'})`
  const by = log.admin_nickname === null ? '' : ` by ${log.admin_nickname}`
  const role =
    log.event_type === 'role_changed'
      ? ` ${log.old_role ?? '?'} -> ${log.new_role ?? '?'}`
      : ''
  const comment = log.comment === null ? '' : ` "${log.comment}"`
  return `[${log.code}] ${log.event_at} ${log.event_type}: ${who}${by}${role}${comment}`
}

async function main(): Promise<void> {
  const args = parseLogsArgs(Bun.argv.slice(2))
  if (args.help) {
    console.log(HELP)
    return
  }
  const config = await loadConfig({ dbPath: args.dbPath, snapshotPath: args.snapshotPath })
  const db = openLogsDatabase(config.dbPath)
  try {
    const run = loadLatestHarvestRun(db)
    if (run === null) {
      console.log('No harvests recorded yet.')
      return
    }
    console.log(
      `Latest harvest: #${run.id} ${run.ok === 1 ? 'ok' : 'FAILED'} ` +
        `started=${run.started_at} finished=${run.finished_at} logs=${run.total_logs}` +
        (run.snapshot_path === null ? '' : ` snapshot=${run.snapshot_path}`),
    )
    for (const squadron of loadLatestClanFetchRuns(db)) {
      const counts = parseActionCounts(squadron.action_counts_json)
      const countText = Object.entries(counts)
        .map(([type, count]) => `${type}=${count}`)
        .join(', ')
      console.log(
        `  [${squadron.code}] ${squadron.fetch_status} auth=${squadron.auth_mode} ` +
          `pages=${squadron.pages_fetched} logs=${squadron.logs_fetched} ` +
          `newest=${squadron.newest_at ?? 'n/a'} oldest=${squadron.oldest_at ?? 'n/a'}` +
          (countText === '' ? '' : ` (${countText})`) +
          (squadron.stop_reason === null ? '' : ` stop=${squadron.stop_reason}`),
      )
      if (squadron.warning !== null) {
        console.log(`    warning: ${squadron.warning}`)
      }
      if (squadron.error !== null) {
        console.log(`    error: ${squadron.error}`)
      }
    }
    const warnings = JSON.parse(run.warnings_json) as unknown
    if (Array.isArray(warnings) && warnings.length > 0) {
      console.log('Warnings:')
      for (const warning of warnings) {
        console.log(`  - ${String(warning)}`)
      }
    }
    const totalStored = db
      .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM clan_logs')
      .get()
    console.log(`Stored logs: ${totalStored?.count ?? 0}`)
    const totalIdentities = db
      .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM wt_log_identities')
      .get()
    console.log(`Stored WT log identities (non-rejection affected users): ${totalIdentities?.count ?? 0}`)
    const recent = db
      .query<ClanLogRow, [number]>(
        `SELECT * FROM clan_logs
         WHERE event_type IN ('member_left', 'member_kicked', 'member_accepted', 'role_changed')
         ORDER BY timestamp DESC, log_key ASC
         LIMIT ?`,
      )
      .all(10)
    if (recent.length > 0) {
      console.log('Recent kick/leave/accept/role logs:')
      for (const log of recent) {
        console.log(`  ${describeLog(log)}`)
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

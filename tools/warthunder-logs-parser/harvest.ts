import type { Database } from 'bun:sqlite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseLogsArgs } from './cli'
import { loadConfig, type LogsConfig } from './config'
import { openLogsDatabase, rebuildWtLogIdentities, upsertClanLog } from './db'
import { SQUADRONS, type SquadronCode, type SquadronTarget } from './squadrons'
import {
  fetchLogsPage,
  normalizeClanLog,
  ThunderApiError,
  type NormalizedLog,
  type RawClanLog,
  type ThunderLogsPage,
} from './thunderapi'

export type AuthMode = 'member_token' | 'info_only' | 'info_only_fallback'
export type FetchStatus = 'ok' | 'partial' | 'failed'

export interface ClanHarvestMeta {
  code: SquadronCode
  clan_id: string
  auth_mode: AuthMode
  fetch_status: FetchStatus
  pages_fetched: number
  logs_fetched: number
  newest_at: string | null
  oldest_at: string | null
  first_mark: string | null
  last_mark: string | null
  stop_reason: string | null
  error: string | null
  warning: string | null
  action_counts: Record<string, number>
}

export interface SnapshotLogEntry {
  log_key: string
  clan_id: string
  code: SquadronCode
  timestamp: number
  event_at: string
  action_value: number
  action_detail: string
  event_type: NormalizedLog['eventType']
  admin: { id: string; nickname: string } | null
  affected: { id: string; nickname: string } | null
  old_role: string | null
  new_role: string | null
  comment: string | null
  details: Record<string, unknown>
  raw: RawClanLog
}

export interface LogsSnapshot {
  meta: {
    fetched_at: string
    source: string
    total_logs: number
    warnings: string[]
    squadrons: ClanHarvestMeta[]
  }
  logs: SnapshotLogEntry[]
}

export interface HarvestResult {
  runId: number
  ok: boolean
  snapshot: LogsSnapshot
  snapshotPath: string | null
}

export interface HarvestDependencies {
  fetchPage?: (
    target: SquadronTarget,
    token: string | null,
    fromEntry: string | null,
    limit: number,
  ) => Promise<ThunderLogsPage>
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  writeSnapshot?: boolean
}

interface ClanFetchOutcome {
  meta: ClanHarvestMeta
  logs: NormalizedLog[]
}

function isAuthError(error: unknown): boolean {
  return error instanceof ThunderApiError && (error.status === 401 || error.status === 403)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorStatus(error: unknown): number | null {
  return error instanceof ThunderApiError ? error.status : null
}

function toSnapshotLog(log: NormalizedLog): SnapshotLogEntry {
  return {
    log_key: log.logKey,
    clan_id: log.clanId,
    code: log.code,
    timestamp: log.timestamp,
    event_at: log.eventAt,
    action_value: log.actionValue,
    action_detail: log.actionDetail,
    event_type: log.eventType,
    admin:
      log.adminId === null
        ? null
        : { id: log.adminId, nickname: log.adminNickname ?? '' },
    affected:
      log.affectedId === null
        ? null
        : { id: log.affectedId, nickname: log.affectedNickname ?? '' },
    old_role: log.oldRole,
    new_role: log.newRole,
    comment: log.comment,
    details: log.details,
    raw: log.raw,
  }
}

async function fetchClan(
  target: SquadronTarget,
  config: LogsConfig,
  fetchPage: NonNullable<HarvestDependencies['fetchPage']>,
  sleep: (ms: number) => Promise<void>,
): Promise<ClanFetchOutcome> {
  const configuredToken = config.tokens[target.code]
  let authMode: AuthMode = configuredToken === null ? 'info_only' : 'member_token'
  let token = configuredToken
  let fetchStatus: FetchStatus = 'ok'
  let error: string | null = null
  let warning: string | null = null
  let stopReason: string | null = null
  let pagesFetched = 0
  let firstMark: string | null = null
  let lastMark: string | null = null
  let fromEntry: string | null = null
  const seenMarks = new Set<string>()
  const rawLogs: RawClanLog[] = []
  let pageNumber = 0
  let currentLimit = config.pageLimit
  let limitOneRetries = 0
  const maxLimitOneRetries = Math.min(config.requestRetries, 2)

  while (pageNumber < config.maxPagesPerClan) {
    let page: ThunderLogsPage
    try {
      page = await fetchPage(target, token, fromEntry, currentLimit)
    } catch (caught) {
      if (pageNumber === 0 && token !== null && isAuthError(caught)) {
        warning = `Member token rejected (${errorMessage(caught)}); retried without token (info_only fallback).`
        authMode = 'info_only_fallback'
        token = null
        continue
      }
      const status = errorStatus(caught)
      if (status === 500) {
        // Gaijin/ThunderAPI returns 500 when the requested count exceeds the
        // number of logs available from this mark. Shrink the page size and
        // retry the same page; a 500 at size 1 means the history is exhausted.
        if (currentLimit > 1) {
          currentLimit = Math.max(1, Math.floor(currentLimit / 2))
          if (config.requestDelayMs > 0) {
            await sleep(config.requestDelayMs)
          }
          continue
        }
        if (limitOneRetries < maxLimitOneRetries) {
          limitOneRetries += 1
          await sleep(Math.min(10_000, 500 * 2 ** limitOneRetries))
          continue
        }
      }
      if (pageNumber === 0) {
        fetchStatus = 'failed'
        error = errorMessage(caught)
        stopReason = status === null ? 'first_page_network_error' : `first_page_http_${status}`
      } else if (status === 500) {
        warning =
          `HTTP 500 at page size 1 after ${pageNumber} page(s); treated as end of available history ` +
          `(${errorMessage(caught)}).`
        stopReason = 'tail_http_500'
      } else {
        fetchStatus = 'partial'
        error = errorMessage(caught)
        stopReason = status === null ? 'tail_network_error' : `tail_http_${status}`
      }
      break
    }

    pageNumber += 1
    pagesFetched += 1
    limitOneRetries = 0

    if (page.logs.length === 0) {
      if (pageNumber === 1) {
        firstMark = page.lastLog
      }
      if (page.lastLog !== null) {
        lastMark = page.lastLog
      }
      stopReason = 'empty_page'
      break
    }
    if (page.lastLog === null) {
      rawLogs.push(...page.logs)
      stopReason = 'no_mark'
      break
    }
    if (page.lastLog === fromEntry || seenMarks.has(page.lastLog)) {
      // Same mark returned again: do not append duplicate page contents.
      stopReason = 'repeated_mark'
      break
    }

    rawLogs.push(...page.logs)
    if (pageNumber === 1) {
      firstMark = page.lastLog
    }
    lastMark = page.lastLog

    // A page can contain fewer entries than requested while older history
    // still exists: ThunderAPI drops upstream log entries with unknown action
    // types, so a short page is not a reliable end-of-history signal. Keep
    // following last_log until the API reports no more entries.
    if (pageNumber >= config.maxPagesPerClan) {
      fetchStatus = 'partial'
      warning = `Page cap reached (${config.maxPagesPerClan}); older logs were not fetched.`
      stopReason = 'page_cap'
      break
    }

    seenMarks.add(page.lastLog)
    fromEntry = page.lastLog
    if (config.requestDelayMs > 0) {
      await sleep(config.requestDelayMs)
    }
  }

  if (stopReason === null) {
    fetchStatus = 'partial'
    warning = `Page cap reached (${config.maxPagesPerClan}); older logs were not fetched.`
    stopReason = 'page_cap'
  }

  // Assign duplicate indices oldest -> newest so identical entries remain stable as new logs arrive.
  const occurrence = new Map<string, number>()
  const orderedOldestFirst: NormalizedLog[] = []
  for (let index = rawLogs.length - 1; index >= 0; index -= 1) {
    const raw = rawLogs[index]
    if (raw === undefined) continue
    const probe = normalizeClanLog(target.id, target.code, raw)
    const next = (occurrence.get(probe.fingerprint) ?? 0) + 1
    occurrence.set(probe.fingerprint, next)
    orderedOldestFirst.push(normalizeClanLog(target.id, target.code, raw, next))
  }
  const logs = orderedOldestFirst.reverse()

  const actionCounts: Record<string, number> = {}
  let newestTimestamp: number | null = null
  let oldestTimestamp: number | null = null
  for (const log of logs) {
    actionCounts[log.eventType] = (actionCounts[log.eventType] ?? 0) + 1
    if (newestTimestamp === null || log.timestamp > newestTimestamp) {
      newestTimestamp = log.timestamp
    }
    if (oldestTimestamp === null || log.timestamp < oldestTimestamp) {
      oldestTimestamp = log.timestamp
    }
  }

  return {
    meta: {
      code: target.code,
      clan_id: target.id,
      auth_mode: authMode,
      fetch_status: fetchStatus,
      pages_fetched: pagesFetched,
      logs_fetched: logs.length,
      newest_at: newestTimestamp === null ? null : new Date(newestTimestamp * 1000).toISOString(),
      oldest_at: oldestTimestamp === null ? null : new Date(oldestTimestamp * 1000).toISOString(),
      first_mark: firstMark,
      last_mark: lastMark,
      stop_reason: stopReason,
      error,
      warning,
      action_counts: actionCounts,
    },
    logs,
  }
}

export async function harvestLogs(
  db: Database,
  config: LogsConfig,
  dependencies: HarvestDependencies = {},
): Promise<HarvestResult> {
  const now = dependencies.now ?? (() => new Date())
  const sleep = dependencies.sleep ?? ((ms: number) => Bun.sleep(ms))
  const fetchPage =
    dependencies.fetchPage ??
    ((target: SquadronTarget, token: string | null, fromEntry: string | null, limit: number) =>
      fetchLogsPage({ ...config, pageLimit: limit }, target.id, token, fromEntry))
  const startedAt = now().toISOString()

  const outcomes: ClanFetchOutcome[] = []
  for (const target of SQUADRONS) {
    outcomes.push(await fetchClan(target, config, fetchPage, sleep))
  }

  const finishedAt = now().toISOString()
  const warnings: string[] = []
  for (const outcome of outcomes) {
    if (outcome.meta.error !== null) {
      warnings.push(`${outcome.meta.code}: ${outcome.meta.error}`)
    }
    if (outcome.meta.warning !== null) {
      warnings.push(`${outcome.meta.code}: ${outcome.meta.warning}`)
    }
  }
  const allLogs = outcomes.flatMap((outcome) => outcome.logs)
  const snapshot: LogsSnapshot = {
    meta: {
      fetched_at: finishedAt,
      source: config.thunderApiUrl,
      total_logs: allLogs.length,
      warnings,
      squadrons: outcomes.map((outcome) => outcome.meta),
    },
    logs: allLogs.map(toSnapshotLog),
  }
  const ok = outcomes.every((outcome) => outcome.meta.fetch_status !== 'failed')
  const shouldWriteSnapshot =
    dependencies.writeSnapshot ?? (config.snapshotPath.trim() !== '')
  const snapshotPath = shouldWriteSnapshot ? config.snapshotPath : null

  const write = db.transaction((): number => {
    const runResult = db.run(
      `INSERT INTO harvest_runs (
         started_at, finished_at, ok, total_logs, snapshot_path, warnings_json
       ) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        startedAt,
        finishedAt,
        ok ? 1 : 0,
        allLogs.length,
        snapshotPath,
        JSON.stringify(warnings),
      ],
    )
    const runId = Number(runResult.lastInsertRowid)
    for (const outcome of outcomes) {
      db.run(
        `INSERT INTO clan_fetch_runs (
           harvest_run_id, clan_id, code, started_at, finished_at,
           auth_mode, fetch_status, pages_fetched, logs_fetched,
           newest_at, oldest_at, first_mark, last_mark, stop_reason,
           error, warning, action_counts_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          runId,
          outcome.meta.clan_id,
          outcome.meta.code,
          startedAt,
          finishedAt,
          outcome.meta.auth_mode,
          outcome.meta.fetch_status,
          outcome.meta.pages_fetched,
          outcome.meta.logs_fetched,
          outcome.meta.newest_at,
          outcome.meta.oldest_at,
          outcome.meta.first_mark,
          outcome.meta.last_mark,
          outcome.meta.stop_reason,
          outcome.meta.error,
          outcome.meta.warning,
          JSON.stringify(outcome.meta.action_counts),
        ],
      )
      for (const log of outcome.logs) {
        upsertClanLog(db, log, finishedAt, runId)
      }
    }
    rebuildWtLogIdentities(db, finishedAt)
    return runId
  })
  const runId = write()

  if (snapshotPath !== null) {
    mkdirSync(dirname(snapshotPath), { recursive: true })
    writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
  }

  return { runId, ok, snapshot, snapshotPath }
}

const HELP = `Usage: bun run harvest [options]

Fetch War Thunder squadron logs for 7BOW, 7BOWs, and 7BOWr from ThunderAPI,
page through all available entries, store them in SQLite, and write a snapshot JSON.

Options:
  --db <path>         SQLite cache path (default: cache/warthunder-logs.sqlite)
  --snapshot <path>   Snapshot JSON path (default: output/warthunder-logs.json)
  -h, --help          Show this help
`

async function main(): Promise<void> {
  const args = parseLogsArgs(Bun.argv.slice(2))
  if (args.help) {
    console.log(HELP)
    return
  }
  const config = await loadConfig({ dbPath: args.dbPath, snapshotPath: args.snapshotPath })
  const db = openLogsDatabase(config.dbPath)
  try {
    const result = await harvestLogs(db, config)
    console.log(
      `Harvest #${result.runId} ${result.ok ? 'ok' : 'FAILED'}: logs=${result.snapshot.meta.total_logs}` +
        (result.snapshotPath === null ? '' : ` snapshot=${result.snapshotPath}`),
    )
    for (const squadron of result.snapshot.meta.squadrons) {
      const counts = Object.entries(squadron.action_counts)
        .map(([type, count]) => `${type}=${count}`)
        .join(', ')
      console.log(
        `  [${squadron.code}] ${squadron.fetch_status} auth=${squadron.auth_mode} ` +
          `pages=${squadron.pages_fetched} logs=${squadron.logs_fetched}` +
          (counts === '' ? '' : ` (${counts})`) +
          (squadron.stop_reason === null ? '' : ` stop=${squadron.stop_reason}`),
      )
      if (squadron.warning !== null) {
        console.log(`    warning: ${squadron.warning}`)
      }
      if (squadron.error !== null) {
        console.log(`    error: ${squadron.error}`)
      }
    }
    if (!result.ok) {
      process.exitCode = 1
    }
  } finally {
    db.close()
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}

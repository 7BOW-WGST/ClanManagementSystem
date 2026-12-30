import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { NormalizedLog } from './thunderapi'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS harvest_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
  total_logs INTEGER NOT NULL DEFAULT 0,
  snapshot_path TEXT,
  warnings_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS clan_fetch_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  harvest_run_id INTEGER NOT NULL REFERENCES harvest_runs(id) ON DELETE CASCADE,
  clan_id TEXT NOT NULL,
  code TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  auth_mode TEXT NOT NULL,
  fetch_status TEXT NOT NULL,
  pages_fetched INTEGER NOT NULL DEFAULT 0,
  logs_fetched INTEGER NOT NULL DEFAULT 0,
  newest_at TEXT,
  oldest_at TEXT,
  first_mark TEXT,
  last_mark TEXT,
  stop_reason TEXT,
  error TEXT,
  warning TEXT,
  action_counts_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS clan_logs (
  log_key TEXT PRIMARY KEY,
  clan_id TEXT NOT NULL,
  code TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  duplicate_index INTEGER NOT NULL DEFAULT 1,
  timestamp INTEGER NOT NULL,
  event_at TEXT NOT NULL,
  action_value INTEGER NOT NULL,
  action_detail TEXT NOT NULL,
  event_type TEXT NOT NULL,
  admin_id TEXT,
  admin_nickname TEXT,
  affected_id TEXT,
  affected_nickname TEXT,
  old_role TEXT,
  new_role TEXT,
  comment TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  raw_json TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_harvest_run_id INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clan_logs_clan_event_at
  ON clan_logs(clan_id, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_clan_logs_event_type
  ON clan_logs(event_type);

CREATE INDEX IF NOT EXISTS idx_clan_logs_timestamp
  ON clan_logs(timestamp DESC);
`

export interface HarvestRunRow {
  id: number
  started_at: string
  finished_at: string
  ok: number
  total_logs: number
  snapshot_path: string | null
  warnings_json: string
}

export interface ClanFetchRunRow {
  id: number
  harvest_run_id: number
  clan_id: string
  code: string
  started_at: string
  finished_at: string
  auth_mode: string
  fetch_status: string
  pages_fetched: number
  logs_fetched: number
  newest_at: string | null
  oldest_at: string | null
  first_mark: string | null
  last_mark: string | null
  stop_reason: string | null
  error: string | null
  warning: string | null
  action_counts_json: string
}

export interface ClanLogRow {
  log_key: string
  clan_id: string
  code: string
  fingerprint: string
  duplicate_index: number
  timestamp: number
  event_at: string
  action_value: number
  action_detail: string
  event_type: string
  admin_id: string | null
  admin_nickname: string | null
  affected_id: string | null
  affected_nickname: string | null
  old_role: string | null
  new_role: string | null
  comment: string | null
  details_json: string
  raw_json: string
  first_seen_at: string
  last_seen_at: string
  last_harvest_run_id: number
}

export function openLogsDatabase(path: string): Database {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }
  const db = new Database(path)
  db.exec('PRAGMA foreign_keys = ON')
  if (path !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL')
  }
  db.exec(SCHEMA)
  return db
}

export function upsertClanLog(
  db: Database,
  log: NormalizedLog,
  capturedAt: string,
  harvestRunId: number,
): void {
  db.run(
    `INSERT INTO clan_logs (
       log_key, clan_id, code, fingerprint, duplicate_index,
       timestamp, event_at, action_value, action_detail, event_type,
       admin_id, admin_nickname, affected_id, affected_nickname,
       old_role, new_role, comment, details_json, raw_json,
       first_seen_at, last_seen_at, last_harvest_run_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(log_key) DO UPDATE SET
       event_at = excluded.event_at,
       action_value = excluded.action_value,
       action_detail = excluded.action_detail,
       event_type = excluded.event_type,
       admin_id = excluded.admin_id,
       admin_nickname = excluded.admin_nickname,
       affected_id = excluded.affected_id,
       affected_nickname = excluded.affected_nickname,
       old_role = excluded.old_role,
       new_role = excluded.new_role,
       comment = excluded.comment,
       details_json = excluded.details_json,
       raw_json = excluded.raw_json,
       last_seen_at = excluded.last_seen_at,
       last_harvest_run_id = excluded.last_harvest_run_id`,
    [
      log.logKey,
      log.clanId,
      log.code,
      log.fingerprint,
      log.duplicateIndex,
      log.timestamp,
      log.eventAt,
      log.actionValue,
      log.actionDetail,
      log.eventType,
      log.adminId,
      log.adminNickname,
      log.affectedId,
      log.affectedNickname,
      log.oldRole,
      log.newRole,
      log.comment,
      JSON.stringify(log.details),
      JSON.stringify(log.raw),
      capturedAt,
      capturedAt,
      harvestRunId,
    ],
  )
}

export function loadLatestHarvestRun(db: Database): HarvestRunRow | null {
  return (
    db
      .query<HarvestRunRow, []>('SELECT * FROM harvest_runs ORDER BY id DESC LIMIT 1')
      .get() ?? null
  )
}

export function loadClanFetchRuns(db: Database, harvestRunId: number): ClanFetchRunRow[] {
  return db
    .query<ClanFetchRunRow, [number]>(
      'SELECT * FROM clan_fetch_runs WHERE harvest_run_id = ? ORDER BY code ASC',
    )
    .all(harvestRunId)
}

export function loadLatestClanFetchRuns(db: Database): ClanFetchRunRow[] {
  const latest = loadLatestHarvestRun(db)
  if (latest === null) {
    return []
  }
  return loadClanFetchRuns(db, latest.id)
}

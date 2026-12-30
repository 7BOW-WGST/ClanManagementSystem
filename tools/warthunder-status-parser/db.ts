import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS poll_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
  error TEXT,
  squadrons_ok INTEGER NOT NULL DEFAULT 0,
  events_recorded INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS squadron_state (
  squadron_id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  status TEXT,
  member_count INTEGER NOT NULL,
  mlimit INTEGER,
  rating REAL NOT NULL,
  activity INTEGER NOT NULL,
  activity_current INTEGER NOT NULL,
  leaderboard_pos INTEGER,
  battles INTEGER NOT NULL,
  wins INTEGER NOT NULL,
  akills INTEGER NOT NULL,
  gkills INTEGER NOT NULL,
  deaths INTEGER NOT NULL,
  ftime INTEGER NOT NULL,
  season_id INTEGER,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  last_poll_id INTEGER
);

CREATE TABLE IF NOT EXISTS member_state (
  squadron_id TEXT NOT NULL,
  member_key TEXT NOT NULL,
  uid TEXT,
  nickname TEXT NOT NULL,
  rank INTEGER,
  role TEXT,
  joined_at TEXT,
  personal_rating REAL NOT NULL,
  activity INTEGER NOT NULL,
  activity_current INTEGER NOT NULL,
  activity_total INTEGER NOT NULL,
  activity_history_json TEXT NOT NULL,
  exp_activity_json TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (squadron_id, member_key)
);

CREATE INDEX IF NOT EXISTS idx_member_state_uid
  ON member_state(uid);

CREATE TABLE IF NOT EXISTS status_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  detected_at TEXT NOT NULL,
  squadron_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  member_key TEXT,
  uid TEXT,
  nickname TEXT,
  details_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_status_events_detected
  ON status_events(detected_at);
`

export interface StatusPollRunRow {
  id: number
  started_at: string
  finished_at: string
  ok: number
  error: string | null
  squadrons_ok: number
  events_recorded: number
}

export interface SquadronStateRow {
  squadron_id: string
  code: string
  name: string
  tag: string
  status: string | null
  member_count: number
  mlimit: number | null
  rating: number
  activity: number
  activity_current: number
  leaderboard_pos: number | null
  battles: number
  wins: number
  akills: number
  gkills: number
  deaths: number
  ftime: number
  season_id: number | null
  source: string
  fetched_at: string
  last_poll_id: number | null
}

export interface MemberStateRow {
  squadron_id: string
  member_key: string
  uid: string | null
  nickname: string
  rank: number | null
  role: string | null
  joined_at: string | null
  personal_rating: number
  activity: number
  activity_current: number
  activity_total: number
  activity_history_json: string
  exp_activity_json: string
  first_seen_at: string
  last_seen_at: string
}

export interface StatusEventRow {
  id: number
  detected_at: string
  squadron_id: string
  event_type: string
  member_key: string | null
  uid: string | null
  nickname: string | null
  details_json: string
}

export function openStatusDatabase(path: string): Database {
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

export function loadSquadronStates(db: Database): Map<string, SquadronStateRow> {
  const rows = db
    .query<SquadronStateRow, []>('SELECT * FROM squadron_state ORDER BY squadron_id ASC')
    .all()
  return new Map(rows.map((row) => [row.squadron_id, row]))
}

export function loadMemberStates(db: Database): MemberStateRow[] {
  return db
    .query<MemberStateRow, []>(
      'SELECT * FROM member_state ORDER BY squadron_id ASC, member_key ASC',
    )
    .all()
}

export function getLastPoll(db: Database): StatusPollRunRow | undefined {
  return (
    db
      .query<StatusPollRunRow, []>(
        'SELECT * FROM poll_runs ORDER BY id DESC LIMIT 1',
      )
      .get() ?? undefined
  )
}

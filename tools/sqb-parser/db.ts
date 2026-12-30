import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { LeaderboardRow } from './leaderboard'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS poll_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
  error TEXT,
  clan_rating INTEGER,
  leaderboard_pos INTEGER,
  pages_fetched INTEGER NOT NULL DEFAULT 0,
  events_recorded INTEGER NOT NULL DEFAULT 0,
  pending_transactions INTEGER NOT NULL DEFAULT 0,
  source TEXT
);

CREATE TABLE IF NOT EXISTS member_state (
  username TEXT PRIMARY KEY,
  uid TEXT,
  personal_clan_rating REAL NOT NULL,
  squadron_role TEXT,
  squadron_joined_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'public',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS leaderboard_clans (
  clan_id TEXT PRIMARY KEY,
  pos INTEGER NOT NULL,
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  members_cnt INTEGER NOT NULL,
  rating INTEGER NOT NULL,
  battles INTEGER NOT NULL,
  wins INTEGER NOT NULL,
  akills INTEGER NOT NULL,
  gkills INTEGER NOT NULL,
  deaths INTEGER NOT NULL,
  ftime INTEGER NOT NULL,
  transactions_json TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_seen_poll_id INTEGER
);

CREATE TABLE IF NOT EXISTS clan_page_state (
  clan_id TEXT PRIMARY KEY,
  rating REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'public',
  battles INTEGER,
  wins INTEGER,
  akills INTEGER,
  gkills INTEGER,
  deaths INTEGER,
  ftime INTEGER,
  leaderboard_pos INTEGER,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clan_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  observed_at TEXT NOT NULL,
  rating_before INTEGER NOT NULL,
  rating_after INTEGER NOT NULL,
  rating_delta INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'public',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'matched')),
  matched_event_id INTEGER REFERENCES sqb_events(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS clan_observation_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  observation_id INTEGER NOT NULL REFERENCES clan_observations(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  rating_before INTEGER,
  rating_after INTEGER,
  rating_delta INTEGER,
  is_roster_join INTEGER NOT NULL DEFAULT 0 CHECK (is_roster_join IN (0, 1)),
  is_roster_leave INTEGER NOT NULL DEFAULT 0 CHECK (is_roster_leave IN (0, 1)),
  is_rating_change INTEGER NOT NULL DEFAULT 0 CHECK (is_rating_change IN (0, 1)),
  role_before TEXT,
  role_after TEXT,
  role_changed INTEGER NOT NULL DEFAULT 0 CHECK (role_changed IN (0, 1)),
  joined_at_before TEXT,
  joined_at_after TEXT,
  joined_at_changed INTEGER NOT NULL DEFAULT 0 CHECK (joined_at_changed IN (0, 1)),
  UNIQUE (observation_id, username)
);

CREATE TABLE IF NOT EXISTS leaderboard_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  observed_at TEXT NOT NULL,
  clan_id TEXT NOT NULL,
  rating_before INTEGER NOT NULL,
  rating_after INTEGER NOT NULL,
  rating_delta INTEGER NOT NULL,
  battles_delta INTEGER NOT NULL DEFAULT 0,
  wins_delta INTEGER NOT NULL DEFAULT 0,
  losses_delta INTEGER NOT NULL DEFAULT 0,
  akills_delta INTEGER NOT NULL DEFAULT 0,
  gkills_delta INTEGER NOT NULL DEFAULT 0,
  deaths_delta INTEGER NOT NULL DEFAULT 0,
  ftime_delta INTEGER NOT NULL DEFAULT 0,
  pos_before INTEGER NOT NULL,
  pos_after INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'matched')),
  matched_event_id INTEGER REFERENCES sqb_events(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS leaderboard_observation_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  observation_id INTEGER NOT NULL REFERENCES leaderboard_observations(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL,
  resolution_status TEXT NOT NULL CHECK (resolution_status IN ('resolved', 'pending')),
  resolution_method TEXT,
  resolution_note TEXT,
  opponent_clan_id TEXT,
  opponent_name TEXT,
  opponent_tag TEXT,
  opponent_rating_before INTEGER,
  opponent_rating_after INTEGER,
  opponent_rating_delta INTEGER,
  opponent_battles_delta INTEGER,
  opponent_wins_delta INTEGER,
  opponent_akills_delta INTEGER,
  opponent_gkills_delta INTEGER,
  opponent_deaths_delta INTEGER,
  opponent_ftime_delta INTEGER,
  resolved_at TEXT,
  UNIQUE (observation_id, transaction_id)
);

CREATE TABLE IF NOT EXISTS sqb_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  detected_at TEXT NOT NULL,
  previous_snapshot_at TEXT,
  event_type TEXT NOT NULL CHECK (event_type IN ('battle', 'season_reset', 'rating_adjustment', 'roster_change')),
  battles_delta INTEGER NOT NULL DEFAULT 0,
  wins_delta INTEGER NOT NULL DEFAULT 0,
  losses_delta INTEGER NOT NULL DEFAULT 0,
  rating_before INTEGER,
  rating_after INTEGER,
  rating_delta INTEGER,
  akills_delta INTEGER NOT NULL DEFAULT 0,
  gkills_delta INTEGER NOT NULL DEFAULT 0,
  deaths_delta INTEGER NOT NULL DEFAULT 0,
  ftime_delta INTEGER NOT NULL DEFAULT 0,
  leaderboard_pos_before INTEGER,
  leaderboard_pos_after INTEGER,
  new_transaction_count INTEGER NOT NULL DEFAULT 0,
  matched_opponent_count INTEGER NOT NULL DEFAULT 0,
  clan_observation_count INTEGER NOT NULL DEFAULT 0,
  leaderboard_observation_count INTEGER NOT NULL DEFAULT 0,
  provenance TEXT NOT NULL DEFAULT 'observed_window',
  source TEXT NOT NULL DEFAULT 'public',
  confidence TEXT NOT NULL DEFAULT 'partial'
);

CREATE TABLE IF NOT EXISTS sqb_battles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES sqb_events(id) ON DELETE CASCADE,
  battle_index INTEGER NOT NULL,
  detected_at TEXT NOT NULL,
  observed_from TEXT,
  observed_to TEXT NOT NULL,
  source TEXT NOT NULL,
  provenance TEXT NOT NULL DEFAULT 'observed_window',
  confidence TEXT NOT NULL DEFAULT 'partial',
  result TEXT CHECK (result IS NULL OR result IN ('win', 'loss')),
  rating_before REAL,
  rating_after REAL,
  rating_delta REAL,
  opponent_clan_id TEXT,
  opponent_name TEXT,
  opponent_tag TEXT,
  opponent_resolution TEXT,
  replay_session_id TEXT,
  submission_status TEXT,
  UNIQUE (event_id, battle_index)
);

CREATE TABLE IF NOT EXISTS session_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submitted_at TEXT NOT NULL,
  submitter_discord_id TEXT NOT NULL,
  replay_session_id TEXT NOT NULL UNIQUE,
  map TEXT,
  opponent TEXT,
  result TEXT CHECK (result IS NULL OR result IN ('win', 'loss', 'unknown')),
  notes TEXT,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  validation_status TEXT NOT NULL DEFAULT 'pending_validation',
  validation_note TEXT,
  matched_event_id INTEGER REFERENCES sqb_events(id) ON DELETE SET NULL,
  matched_battle_id INTEGER REFERENCES sqb_battles(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS point_change_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_submission_id INTEGER REFERENCES session_submissions(id) ON DELETE CASCADE,
  battle_id INTEGER REFERENCES sqb_battles(id) ON DELETE SET NULL,
  submitted_at TEXT NOT NULL,
  submitter_discord_id TEXT NOT NULL,
  username TEXT NOT NULL,
  uid TEXT,
  points_delta REAL NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  validation_status TEXT NOT NULL DEFAULT 'pending_validation',
  validation_note TEXT
);

CREATE TABLE IF NOT EXISTS sqb_event_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES sqb_events(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL,
  resolution_status TEXT NOT NULL CHECK (resolution_status IN ('resolved', 'pending')),
  resolution_method TEXT,
  resolution_note TEXT,
  opponent_clan_id TEXT,
  opponent_name TEXT,
  opponent_tag TEXT,
  opponent_rating_before INTEGER,
  opponent_rating_after INTEGER,
  opponent_rating_delta INTEGER,
  opponent_battles_delta INTEGER,
  opponent_wins_delta INTEGER,
  opponent_akills_delta INTEGER,
  opponent_gkills_delta INTEGER,
  opponent_deaths_delta INTEGER,
  opponent_ftime_delta INTEGER,
  resolved_at TEXT,
  UNIQUE (event_id, transaction_id)
);

CREATE TABLE IF NOT EXISTS sqb_event_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES sqb_events(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  rating_before INTEGER,
  rating_after INTEGER,
  rating_delta INTEGER,
  is_roster_join INTEGER NOT NULL DEFAULT 0 CHECK (is_roster_join IN (0, 1)),
  is_roster_leave INTEGER NOT NULL DEFAULT 0 CHECK (is_roster_leave IN (0, 1)),
  is_rating_change INTEGER NOT NULL DEFAULT 0 CHECK (is_rating_change IN (0, 1)),
  role_before TEXT,
  role_after TEXT,
  role_changed INTEGER NOT NULL DEFAULT 0 CHECK (role_changed IN (0, 1)),
  joined_at_before TEXT,
  joined_at_after TEXT,
  joined_at_changed INTEGER NOT NULL DEFAULT 0 CHECK (joined_at_changed IN (0, 1)),
  participated INTEGER NOT NULL DEFAULT 0 CHECK (participated IN (0, 1)),
  UNIQUE (event_id, username)
);

CREATE INDEX IF NOT EXISTS idx_sqb_events_detected_at
  ON sqb_events(detected_at);

CREATE INDEX IF NOT EXISTS idx_event_transactions_status
  ON sqb_event_transactions(resolution_status);

CREATE INDEX IF NOT EXISTS idx_event_transactions_transaction
  ON sqb_event_transactions(transaction_id);

CREATE INDEX IF NOT EXISTS idx_clan_observations_status
  ON clan_observations(status);

CREATE INDEX IF NOT EXISTS idx_leaderboard_observations_status
  ON leaderboard_observations(status);

CREATE INDEX IF NOT EXISTS idx_leaderboard_observation_transactions_status
  ON leaderboard_observation_transactions(resolution_status);
`

export interface PollRunRow {
  id: number
  started_at: string
  finished_at: string
  ok: number
  error: string | null
  clan_rating: number | null
  leaderboard_pos: number | null
  pages_fetched: number
  events_recorded: number
  pending_transactions: number
  source: string | null
}

export interface MemberStateRow {
  username: string
  uid: string | null
  personal_clan_rating: number
  squadron_role: string | null
  squadron_joined_at: string
  source: string
  first_seen_at: string
  last_seen_at: string
}

export interface LeaderboardClanRow {
  clan_id: string
  pos: number
  name: string
  tag: string
  members_cnt: number
  rating: number
  battles: number
  wins: number
  akills: number
  gkills: number
  deaths: number
  ftime: number
  transactions_json: string
  first_seen_at: string
  last_seen_at: string
  last_seen_poll_id: number | null
}

export interface ClanPageStateRow {
  clan_id: string
  rating: number
  source: string
  battles: number | null
  wins: number | null
  akills: number | null
  gkills: number | null
  deaths: number | null
  ftime: number | null
  leaderboard_pos: number | null
  last_seen_at: string
}

export interface ClanObservationRow {
  id: number
  observed_at: string
  rating_before: number
  rating_after: number
  rating_delta: number
  source: string
  status: string
  matched_event_id: number | null
}

export interface ClanObservationMemberRow {
  id: number
  observation_id: number
  username: string
  rating_before: number | null
  rating_after: number | null
  rating_delta: number | null
  is_roster_join: number
  is_roster_leave: number
  is_rating_change: number
  role_before: string | null
  role_after: string | null
  role_changed: number
  joined_at_before: string | null
  joined_at_after: string | null
  joined_at_changed: number
}

export interface LeaderboardObservationRow {
  id: number
  observed_at: string
  clan_id: string
  rating_before: number
  rating_after: number
  rating_delta: number
  battles_delta: number
  wins_delta: number
  losses_delta: number
  akills_delta: number
  gkills_delta: number
  deaths_delta: number
  ftime_delta: number
  pos_before: number
  pos_after: number
  status: string
  matched_event_id: number | null
}

export interface SqbEventRow {
  id: number
  detected_at: string
  previous_snapshot_at: string | null
  event_type: string
  battles_delta: number
  wins_delta: number
  losses_delta: number
  rating_before: number | null
  rating_after: number | null
  rating_delta: number | null
  akills_delta: number
  gkills_delta: number
  deaths_delta: number
  ftime_delta: number
  leaderboard_pos_before: number | null
  leaderboard_pos_after: number | null
  new_transaction_count: number
  matched_opponent_count: number
  clan_observation_count: number
  leaderboard_observation_count: number
  provenance: string
  source: string
  confidence: string
}

export interface SqbBattleRow {
  id: number
  event_id: number
  battle_index: number
  detected_at: string
  observed_from: string | null
  observed_to: string
  source: string
  provenance: string
  confidence: string
  result: string | null
  rating_before: number | null
  rating_after: number | null
  rating_delta: number | null
  opponent_clan_id: string | null
  opponent_name: string | null
  opponent_tag: string | null
  opponent_resolution: string | null
  replay_session_id: string | null
  submission_status: string | null
}

export interface TransactionResolutionFields {
  id: number
  transaction_id: string
  resolution_status: string
  resolution_method: string | null
  resolution_note: string | null
  opponent_clan_id: string | null
  opponent_name: string | null
  opponent_tag: string | null
  opponent_rating_before: number | null
  opponent_rating_after: number | null
  opponent_rating_delta: number | null
  opponent_battles_delta: number | null
  opponent_wins_delta: number | null
  opponent_akills_delta: number | null
  opponent_gkills_delta: number | null
  opponent_deaths_delta: number | null
  opponent_ftime_delta: number | null
  resolved_at: string | null
}

export interface SqbEventTransactionRow extends TransactionResolutionFields {
  event_id: number
}

export interface LeaderboardObservationTransactionRow extends TransactionResolutionFields {
  observation_id: number
}

export interface SqbEventMemberRow {
  id: number
  event_id: number
  username: string
  rating_before: number | null
  rating_after: number | null
  rating_delta: number | null
  is_roster_join: number
  is_roster_leave: number
  is_rating_change: number
  role_before: string | null
  role_after: string | null
  role_changed: number
  joined_at_before: string | null
  joined_at_after: string | null
  joined_at_changed: number
  participated: number
}

function ensureColumn(
  db: Database,
  table: string,
  column: string,
  definition: string,
): void {
  const columns = db
    .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
  if (!columns.some((entry) => entry.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

function migrateSqbSchema(db: Database): void {
  ensureColumn(db, 'sqb_events', 'clan_observation_count', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn(
    db,
    'sqb_events',
    'leaderboard_observation_count',
    'INTEGER NOT NULL DEFAULT 0',
  )
  ensureColumn(db, 'sqb_events', 'provenance', "TEXT NOT NULL DEFAULT 'observed_window'")
  ensureColumn(db, 'sqb_events', 'source', "TEXT NOT NULL DEFAULT 'public'")
  ensureColumn(db, 'sqb_events', 'confidence', "TEXT NOT NULL DEFAULT 'partial'")
  ensureColumn(db, 'poll_runs', 'source', 'TEXT')
  ensureColumn(db, 'clan_page_state', 'source', "TEXT NOT NULL DEFAULT 'public'")
  ensureColumn(db, 'member_state', 'uid', 'TEXT')
  ensureColumn(db, 'member_state', 'source', "TEXT NOT NULL DEFAULT 'public'")
  ensureColumn(db, 'clan_observations', 'source', "TEXT NOT NULL DEFAULT 'public'")
  ensureColumn(db, 'clan_page_state', 'battles', 'INTEGER')
  ensureColumn(db, 'clan_page_state', 'wins', 'INTEGER')
  ensureColumn(db, 'clan_page_state', 'akills', 'INTEGER')
  ensureColumn(db, 'clan_page_state', 'gkills', 'INTEGER')
  ensureColumn(db, 'clan_page_state', 'deaths', 'INTEGER')
  ensureColumn(db, 'clan_page_state', 'ftime', 'INTEGER')
  ensureColumn(db, 'clan_page_state', 'leaderboard_pos', 'INTEGER')
}

export function openSqbDatabase(path: string): Database {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }
  const db = new Database(path)
  db.exec('PRAGMA foreign_keys = ON')
  if (path !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL')
  }
  db.exec(SCHEMA)
  migrateSqbSchema(db)
  return db
}

export function parseTransactionsJson(value: string): string[] {
  const parsed: unknown = JSON.parse(value)
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error('Stored transactions_json is not a string array.')
  }
  const result: string[] = []
  for (const item of parsed) {
    if (typeof item !== 'string') {
      throw new Error('Stored transactions_json is not a string array.')
    }
    result.push(item)
  }
  return result
}

export function leaderboardRowFromDb(row: LeaderboardClanRow): LeaderboardRow {
  return {
    clan_id: row.clan_id,
    pos: row.pos,
    name: row.name,
    tag: row.tag,
    members_cnt: row.members_cnt,
    rating: row.rating,
    battles: row.battles,
    wins: row.wins,
    akills: row.akills,
    gkills: row.gkills,
    deaths: row.deaths,
    ftime: row.ftime,
    transactions: parseTransactionsJson(row.transactions_json),
    has_astat: true,
  }
}

export function loadLeaderboardRows(db: Database): Map<string, LeaderboardClanRow> {
  const rows = db
    .query<LeaderboardClanRow, []>('SELECT * FROM leaderboard_clans ORDER BY clan_id ASC')
    .all()
  return new Map(rows.map((row) => [row.clan_id, row]))
}

export function loadMemberState(db: Database): Map<string, MemberStateRow> {
  const rows = db
    .query<MemberStateRow, []>('SELECT * FROM member_state ORDER BY username ASC')
    .all()
  return new Map(rows.map((row) => [row.username, row]))
}

export function loadPendingTransactions(db: Database): SqbEventTransactionRow[] {
  return db
    .query<SqbEventTransactionRow, []>(
      `SELECT * FROM sqb_event_transactions
       WHERE resolution_status = 'pending'
       ORDER BY id ASC`,
    )
    .all()
}

export function loadPendingObservationTransactions(
  db: Database,
): LeaderboardObservationTransactionRow[] {
  return db
    .query<LeaderboardObservationTransactionRow, []>(
      `SELECT t.* FROM leaderboard_observation_transactions t
       JOIN leaderboard_observations o ON o.id = t.observation_id
       WHERE o.status = 'pending' AND t.resolution_status = 'pending'
       ORDER BY t.id ASC`,
    )
    .all()
}

export function loadPendingClanObservations(db: Database): ClanObservationRow[] {
  return db
    .query<ClanObservationRow, []>(
      `SELECT * FROM clan_observations
       WHERE status = 'pending'
       ORDER BY id ASC`,
    )
    .all()
}

export function loadClanObservationMembers(
  db: Database,
  observationId: number,
): ClanObservationMemberRow[] {
  return db
    .query<ClanObservationMemberRow, [number]>(
      `SELECT * FROM clan_observation_members
       WHERE observation_id = ?
       ORDER BY username ASC`,
    )
    .all(observationId)
}

export function loadPendingLeaderboardObservations(
  db: Database,
): LeaderboardObservationRow[] {
  return db
    .query<LeaderboardObservationRow, []>(
      `SELECT * FROM leaderboard_observations
       WHERE status = 'pending'
       ORDER BY id ASC`,
    )
    .all()
}

export function loadLeaderboardObservationTransactions(
  db: Database,
  observationId: number,
): LeaderboardObservationTransactionRow[] {
  return db
    .query<LeaderboardObservationTransactionRow, [number]>(
      `SELECT * FROM leaderboard_observation_transactions
       WHERE observation_id = ?
       ORDER BY id ASC`,
    )
    .all(observationId)
}

export function getClanPageState(
  db: Database,
  clanId: string,
): ClanPageStateRow | undefined {
  return (
    db
      .query<ClanPageStateRow, [string]>(
        'SELECT * FROM clan_page_state WHERE clan_id = ?',
      )
      .get(clanId) ?? undefined
  )
}

export function getTargetLeaderboardRow(
  db: Database,
  clanId: string,
): LeaderboardClanRow | undefined {
  return (
    db
      .query<LeaderboardClanRow, [string]>('SELECT * FROM leaderboard_clans WHERE clan_id = ?')
      .get(clanId) ?? undefined
  )
}

export function getLastSuccessfulPoll(db: Database): PollRunRow | undefined {
  return (
    db
      .query<PollRunRow, []>(
        `SELECT * FROM poll_runs
         WHERE ok = 1
         ORDER BY id DESC
         LIMIT 1`,
      )
      .get() ?? undefined
  )
}

export function countPendingTransactions(db: Database): number {
  const eventRow = db
    .query<{ count: number }, []>(
      `SELECT COUNT(*) AS count FROM sqb_event_transactions WHERE resolution_status = 'pending'`,
    )
    .get()
  const observationRow = db
    .query<{ count: number }, []>(
      `SELECT COUNT(*) AS count
       FROM leaderboard_observation_transactions t
       JOIN leaderboard_observations o ON o.id = t.observation_id
       WHERE o.status = 'pending' AND t.resolution_status = 'pending'`,
    )
    .get()
  return (eventRow?.count ?? 0) + (observationRow?.count ?? 0)
}

export function countPendingClanObservations(db: Database): number {
  const row = db
    .query<{ count: number }, []>(
      `SELECT COUNT(*) AS count FROM clan_observations WHERE status = 'pending'`,
    )
    .get()
  return row?.count ?? 0
}

export function countPendingLeaderboardObservations(db: Database): number {
  const row = db
    .query<{ count: number }, []>(
      `SELECT COUNT(*) AS count FROM leaderboard_observations WHERE status = 'pending'`,
    )
    .get()
  return row?.count ?? 0
}

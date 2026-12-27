import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export interface DiscordAccountRowInput {
  discordId: string
  memberId: number
  username: string
  globalName: string | null
  serverName: string | null
  joinedAt: string | null
}

export interface SyncDiscordAccountsResult {
  current: number
  historical: number
  linked: number
  unlinked: number
}

export interface MemberState {
  idsByDiscord: Map<string, number>
  existingMemberIds: Set<number>
  maxMemberId: number
}

const CREATE_MEMBERS = `
  CREATE TABLE IF NOT EXISTS members (
    member_id INTEGER PRIMARY KEY,
    nickname TEXT NOT NULL,
    joined_at TEXT
  )
`

const CREATE_NICKNAME_EVENTS = `
  CREATE TABLE IF NOT EXISTS nickname_events (
    nickname_event_id INTEGER PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members(member_id),
    nickname TEXT NOT NULL,
    event_at TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    recorded_at TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT 'owner'
  )
`

const CREATE_NICKNAME_EVENTS_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_nickname_events_member
  ON nickname_events(member_id, event_at, recorded_at)
`

const CREATE_DISCORD_ACCOUNTS = `
  CREATE TABLE IF NOT EXISTS discord_accounts (
    discord_id TEXT PRIMARY KEY,
    member_id INTEGER REFERENCES members(member_id),
    username TEXT,
    global_name TEXT,
    server_name TEXT,
    joined_at TEXT,
    is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1))
  )
`

const CREATE_DISCORD_ACCOUNTS_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_discord_accounts_member_id
  ON discord_accounts(member_id)
`

const CREATE_DISCORD_ACCOUNTS_CURRENT_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_discord_accounts_is_current
  ON discord_accounts(is_current)
`

const CREATE_DISCORD_GROUP_EVENTS = `
  CREATE TABLE IF NOT EXISTS discord_group_events (
    message_id TEXT PRIMARY KEY,
    discord_id TEXT NOT NULL REFERENCES discord_accounts(discord_id),
    event_type TEXT NOT NULL CHECK (event_type IN ('join', 'leave', 'ban')),
    event_at TEXT NOT NULL,
    username TEXT,
    source_format TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'auto',
    recorded_at TEXT NOT NULL
  )
`

const CREATE_DISCORD_GROUP_EVENTS_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_discord_group_events_discord_id
  ON discord_group_events(discord_id, event_at)
`

const CREATE_MEMBER_LIFECYCLE_EVENTS = `
  CREATE TABLE IF NOT EXISTS member_lifecycle_events (
    event_key TEXT PRIMARY KEY,
    message_id TEXT NOT NULL,
    discord_id TEXT NOT NULL REFERENCES discord_accounts(discord_id),
    event_type TEXT NOT NULL CHECK (event_type IN ('join', 'leave', 'kick')),
    event_at TEXT NOT NULL,
    reason TEXT,
    kick_category TEXT CHECK (kick_category IN ('inactivity', 'disciplinary')),
    source_format TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'auto',
    recorded_at TEXT NOT NULL,
    UNIQUE (message_id, discord_id, event_type)
  )
`

const CREATE_MEMBER_LIFECYCLE_EVENTS_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_member_lifecycle_events_discord_id
  ON member_lifecycle_events(discord_id, event_at)
`

const CREATE_MEMBER_KICK_DISCORD_LINKS = `
  CREATE TABLE IF NOT EXISTS member_kick_discord_links (
    kick_event_key TEXT PRIMARY KEY REFERENCES member_lifecycle_events(event_key),
    resolution TEXT NOT NULL CHECK (resolution IN (
      'linked',
      'synthetic_leave',
      'no_discord_leave'
    )),
    discord_event_message_id TEXT UNIQUE REFERENCES discord_group_events(message_id),
    time_delta_seconds INTEGER,
    match_method TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'auto',
    linked_at TEXT NOT NULL,
    CHECK (
      (resolution IN ('linked', 'synthetic_leave')
        AND discord_event_message_id IS NOT NULL
        AND time_delta_seconds IS NOT NULL)
      OR
      (resolution = 'no_discord_leave'
        AND discord_event_message_id IS NULL
        AND time_delta_seconds IS NULL)
    )
  )
`

const CREATE_MEMBER_KICK_DISCORD_LINKS_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_member_kick_discord_links_resolution
  ON member_kick_discord_links(resolution)
`

const CREATE_WARTHUNDER_ACCOUNTS = `
  CREATE TABLE IF NOT EXISTS warthunder_accounts (
    wt_id TEXT PRIMARY KEY,
    member_id INTEGER REFERENCES members(member_id),
    username TEXT NOT NULL,
    ownership_type TEXT NOT NULL DEFAULT 'main'
      CHECK (ownership_type IN ('main', 'alt', 'borrowed', 'utility')),
    squadron TEXT
      CHECK (squadron IN ('7BOW', '7BOWs', '7BOWr')),
    squadron_role TEXT,
    squadron_joined_at TEXT
  )
`

const CREATE_WARTHUNDER_ACCOUNTS_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_warthunder_accounts_member_id
  ON warthunder_accounts(member_id)
`

const INSERT_MEMBER = `
  INSERT INTO members (member_id, nickname, joined_at) VALUES (?, ?, ?)
`

const UPSERT_DISCORD_ACCOUNT = `
  INSERT INTO discord_accounts (
    discord_id, member_id, username, global_name, server_name, joined_at, is_current
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (discord_id) DO UPDATE SET
    member_id = excluded.member_id,
    username = excluded.username,
    global_name = excluded.global_name,
    server_name = excluded.server_name,
    joined_at = excluded.joined_at,
    is_current = excluded.is_current
`

export function toIsoTimestamp(value: string | null, label = 'timestamp'): string | null {
  if (value === null) {
    return null
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ${label}: ${value}`)
  }
  return date.toISOString()
}

function tableColumns(db: Database, table: string): Set<string> {
  const rows = db
    .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
  return new Set(rows.map((row) => row.name))
}

// Migrate earlier generated schemas without losing member IDs or nicknames.
function migrateMemberSchema(db: Database): void {
  const columns = tableColumns(db, 'members')

  if (columns.has('member_id') && columns.has('id')) {
    throw new Error('members has both id and member_id columns; refusing to migrate.')
  }
  if (!columns.has('member_id')) {
    if (!columns.has('id')) {
      throw new Error('members is missing the id/member_id column.')
    }
    db.exec('ALTER TABLE members RENAME COLUMN id TO member_id')
  }

  const renamed = tableColumns(db, 'members')
  if (renamed.has('joined_at') && renamed.has('join_date')) {
    throw new Error('members has both join_date and joined_at columns; refusing to migrate.')
  }
  if (!renamed.has('joined_at')) {
    if (renamed.has('join_date')) {
      db.exec('ALTER TABLE members RENAME COLUMN join_date TO joined_at')
    } else {
      db.exec('ALTER TABLE members ADD COLUMN joined_at TEXT')
    }
  }

  if (renamed.has('nickname_source')) {
    db.exec('ALTER TABLE members DROP COLUMN nickname_source')
  }
}

function migrateNicknameEventsSchema(db: Database): void {
  const columns = tableColumns(db, 'nickname_events')
  if (columns.has('reason')) {
    db.exec('ALTER TABLE nickname_events DROP COLUMN reason')
  }
}

// Rebuild the current-roster-only Discord account table into a persistent account table.
function migrateDiscordAccountsSchema(db: Database): void {
  const columns = tableColumns(db, 'discord_accounts')
  if (columns.has('is_current')) {
    return
  }

  const migrate = db.transaction(() => {
    db.exec(`
      CREATE TABLE discord_accounts_new (
        discord_id TEXT PRIMARY KEY,
        member_id INTEGER REFERENCES members(member_id),
        username TEXT,
        global_name TEXT,
        server_name TEXT,
        joined_at TEXT,
        is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1))
      );
      INSERT INTO discord_accounts_new (
        discord_id, member_id, username, global_name, server_name, joined_at, is_current
      )
      SELECT discord_id, member_id, username, global_name, server_name, joined_at, 1
      FROM discord_accounts;
      DROP TABLE discord_accounts;
      ALTER TABLE discord_accounts_new RENAME TO discord_accounts;
    `)
  })
  migrate()
}

// SQLite cannot alter a CHECK constraint, so rebuild the table to allow the utility ownership type.
function migrateWarthunderAccountsSchema(db: Database): void {
  const table = db
    .query<{ sql: string }, []>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'warthunder_accounts'",
    )
    .get()
  if (table === null || table.sql.includes("'utility'")) {
    return
  }

  const migrate = db.transaction(() => {
    db.exec(`
      CREATE TABLE warthunder_accounts_new (
        wt_id TEXT PRIMARY KEY,
        member_id INTEGER REFERENCES members(member_id),
        username TEXT NOT NULL,
        ownership_type TEXT NOT NULL DEFAULT 'main'
          CHECK (ownership_type IN ('main', 'alt', 'borrowed', 'utility')),
        squadron TEXT
          CHECK (squadron IN ('7BOW', '7BOWs', '7BOWr')),
        squadron_role TEXT,
        squadron_joined_at TEXT
      );
      INSERT INTO warthunder_accounts_new (
        wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
      )
      SELECT wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
      FROM warthunder_accounts;
      DROP TABLE warthunder_accounts;
      ALTER TABLE warthunder_accounts_new RENAME TO warthunder_accounts;
    `)
  })
  migrate()
}

export function openMemberDatabase(path: string): Database {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }

  const db = new Database(path, { create: true })
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(CREATE_MEMBERS)
  migrateMemberSchema(db)
  db.exec(CREATE_NICKNAME_EVENTS)
  migrateNicknameEventsSchema(db)
  db.exec(CREATE_NICKNAME_EVENTS_INDEX)
  db.exec(CREATE_DISCORD_ACCOUNTS)
  migrateDiscordAccountsSchema(db)
  db.exec(CREATE_DISCORD_ACCOUNTS_INDEX)
  db.exec(CREATE_DISCORD_ACCOUNTS_CURRENT_INDEX)
  db.exec(CREATE_DISCORD_GROUP_EVENTS)
  db.exec(CREATE_DISCORD_GROUP_EVENTS_INDEX)
  db.exec(CREATE_MEMBER_LIFECYCLE_EVENTS)
  db.exec(CREATE_MEMBER_LIFECYCLE_EVENTS_INDEX)
  db.exec(CREATE_MEMBER_KICK_DISCORD_LINKS)
  db.exec(CREATE_MEMBER_KICK_DISCORD_LINKS_INDEX)
  db.exec(CREATE_WARTHUNDER_ACCOUNTS)
  migrateWarthunderAccountsSchema(db)
  db.exec(CREATE_WARTHUNDER_ACCOUNTS_INDEX)
  return db
}

export function readMemberState(db: Database): MemberState {
  const accounts = db
    .query<{ discord_id: string; member_id: number | null }, []>(
      'SELECT discord_id, member_id FROM discord_accounts',
    )
    .all()
  const memberRows = db
    .query<{ member_id: number }, []>('SELECT member_id FROM members')
    .all()

  const existingMemberIds = new Set(memberRows.map((row) => row.member_id))
  const idsByDiscord = new Map<string, number>()
  let maxMemberId = 0

  for (const row of accounts) {
    if (row.member_id === null) {
      continue
    }
    if (!existingMemberIds.has(row.member_id)) {
      throw new Error(
        `Discord account ${row.discord_id} references missing member ${row.member_id}.`,
      )
    }
    idsByDiscord.set(row.discord_id, row.member_id)
  }
  for (const memberId of existingMemberIds) {
    if (memberId > maxMemberId) {
      maxMemberId = memberId
    }
  }

  return { idsByDiscord, existingMemberIds, maxMemberId }
}

export function insertMember(
  db: Database,
  memberId: number,
  nickname: string,
  joinedAt: string | null,
): void {
  db.run(INSERT_MEMBER, [memberId, nickname, joinedAt])
}

// Upsert the current roster and keep accounts that left the roster as historical rows.
export function syncCurrentDiscordAccounts(
  db: Database,
  accounts: DiscordAccountRowInput[],
): SyncDiscordAccountsResult {
  db.run('UPDATE discord_accounts SET is_current = 0')
  for (const account of accounts) {
    db.run(UPSERT_DISCORD_ACCOUNT, [
      account.discordId,
      account.memberId,
      account.username,
      account.globalName,
      account.serverName,
      account.joinedAt,
      1,
    ])
  }

  const row = db
    .query<
      {
        current: number
        historical: number
        linked: number
        unlinked: number
      },
      []
    >(
      `SELECT
         SUM(CASE WHEN is_current = 1 THEN 1 ELSE 0 END) AS current,
         SUM(CASE WHEN is_current = 0 THEN 1 ELSE 0 END) AS historical,
         SUM(CASE WHEN member_id IS NOT NULL THEN 1 ELSE 0 END) AS linked,
         SUM(CASE WHEN member_id IS NULL THEN 1 ELSE 0 END) AS unlinked
       FROM discord_accounts`,
    )
    .get()

  return {
    current: row?.current ?? 0,
    historical: row?.historical ?? 0,
    linked: row?.linked ?? 0,
    unlinked: row?.unlinked ?? 0,
  }
}

// Latest manual nickname event per member. event_at/recorded_at are normalized UTC ISO strings,
// so lexicographic ordering is chronological.
export function latestNicknameEvents(db: Database): Map<number, string> {
  const rows = db
    .query<{ member_id: number; nickname: string }, []>(
      `SELECT member_id, nickname
       FROM nickname_events
       WHERE source = 'manual'
       ORDER BY member_id ASC, event_at DESC, recorded_at DESC, nickname_event_id DESC`,
    )
    .all()

  const latest = new Map<number, string>()
  for (const row of rows) {
    if (!latest.has(row.member_id)) {
      latest.set(row.member_id, row.nickname)
    }
  }
  return latest
}

// Apply manual events to current and historical members; fall back to placeholders only for the
// current roster when no manual event exists.
export function refreshCurrentNicknames(
  db: Database,
  currentPlaceholders: ReadonlyMap<number, string>,
): void {
  const latest = latestNicknameEvents(db)

  for (const [memberId, nickname] of latest) {
    db.run('UPDATE members SET nickname = ? WHERE member_id = ?', [nickname, memberId])
  }

  for (const [memberId, placeholder] of currentPlaceholders) {
    if (!latest.has(memberId)) {
      db.run('UPDATE members SET nickname = ? WHERE member_id = ?', [placeholder, memberId])
    }
  }
}

export function refreshNicknamesForMembers(db: Database, memberIds: Iterable<number>): void {
  const latest = latestNicknameEvents(db)
  for (const memberId of memberIds) {
    const nickname = latest.get(memberId)
    if (nickname !== undefined) {
      db.run('UPDATE members SET nickname = ? WHERE member_id = ?', [nickname, memberId])
    }
  }
}

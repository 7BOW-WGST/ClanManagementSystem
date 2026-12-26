import { Database } from 'bun:sqlite'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export interface DataPaths {
  memberDbPath: string
  discordRosterPath: string
  warthunderAccountsPath: string
}

const toolDir = import.meta.dir

export const defaultDataPaths: DataPaths = {
  memberDbPath: resolve(toolDir, '../member-core/output/members.sqlite'),
  discordRosterPath: resolve(toolDir, '../discord-parser/output/discord-members.json'),
  warthunderAccountsPath: resolve(toolDir, '../warthunder-parser/output/warthunder-accounts.json'),
}

export type SourceResult<T> =
  | { status: 'ok'; data: T }
  | { status: 'missing' }
  | { status: 'error'; message: string }

export interface MemberCounts {
  members: number
  discord_accounts: number
  warthunder_accounts: number
  nickname_events: number
}

export interface MemberDiscordAccount {
  discord_id: string
  username: string
  global_name: string | null
  server_name: string | null
  joined_at: string | null
}

export interface MemberWarthunderAccount {
  wt_id: string
  username: string
  ownership_type: string
  squadron: string | null
  squadron_role: string | null
  squadron_joined_at: string | null
}

export interface NicknameEvent {
  nickname_event_id: number
  nickname: string
  event_at: string
  source: string
  recorded_at: string
  created_by: string
}

export interface MemberListItem {
  member_id: number
  nickname: string
  joined_at: string | null
  discord_accounts: MemberDiscordAccount[]
  warthunder_accounts: MemberWarthunderAccount[]
}

export interface MemberDetail extends MemberListItem {
  nickname_events: NicknameEvent[]
}

export interface DiscordMeta {
  guild_id: string
  guild_name: string
  fetched_at: string
  source: string
  bot_user_id: string
  bot_user_name: string
  fetched_count: number
  kept_count: number
  bot_count: number
  pending_count: number
  role_filtered_count: number
  required_role_ids: string[]
}

export interface DiscordMember {
  discord_id: string
  username: string
  global_name: string | null
  server_name: string | null
  joined_at: string | null
  matched_role_ids: string[]
}

export interface DiscordRoster {
  meta: DiscordMeta
  members: DiscordMember[]
}

export interface WarthunderSquadronMeta {
  squadron: string
  open: boolean
  clan_url: string
  clan_name: string
  clan_tag: string
  member_count: number
  processed_count: number
  resolved_count: number
  unresolved_count: number
}

export interface WarthunderMeta {
  fetched_at: string
  squadrons: WarthunderSquadronMeta[]
  member_count: number
  processed_count: number
  resolved_count: number
  unresolved_count: number
}

export interface WarthunderAccount {
  wt_id: string
  username: string
  squadron: string
  squadron_role: string | null
  squadron_joined_at: string
}

export interface WarthunderCandidate {
  wtId: string
  username: string
}

export interface WarthunderUnresolved {
  squadron: string
  username: string
  reason: string
  candidates: WarthunderCandidate[]
  error: string | null
}

export interface WarthunderSnapshot {
  meta: WarthunderMeta
  accounts: WarthunderAccount[]
  unresolved: WarthunderUnresolved[]
}

interface MemberRow {
  member_id: number
  nickname: string
  joined_at: string | null
}

interface DiscordAccountRow extends MemberDiscordAccount {
  member_id: number
}

interface WarthunderAccountRow extends MemberWarthunderAccount {
  member_id: number | null
}

type CountableTable = 'members' | 'discord_accounts' | 'warthunder_accounts' | 'nickname_events'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function expectRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${label} must be an object.`)
  }
  return value
}

function requiredString(record: Record<string, unknown>, key: string, label: string): string {
  const value = record[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label}.${key} must be a non-empty string.`)
  }
  return value
}

function optionalString(record: Record<string, unknown>, key: string, label: string): string | null {
  const value = record[key]
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== 'string') {
    throw new Error(`${label}.${key} must be a string or null.`)
  }
  return value === '' ? null : value
}

function requiredNumber(record: Record<string, unknown>, key: string, label: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label}.${key} must be a finite number.`)
  }
  return value
}

function requiredBoolean(record: Record<string, unknown>, key: string, label: string): boolean {
  const value = record[key]
  if (typeof value !== 'boolean') {
    throw new Error(`${label}.${key} must be a boolean.`)
  }
  return value
}

function requiredStringArray(
  record: Record<string, unknown>,
  key: string,
  label: string,
): string[] {
  const value = record[key]
  if (!Array.isArray(value)) {
    throw new Error(`${label}.${key} must be an array.`)
  }

  const strings: string[] = []
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string') {
      throw new Error(`${label}.${key}[${index}] must be a string.`)
    }
    strings.push(entry)
  }
  return strings
}

function parseDiscordRoster(raw: unknown): DiscordRoster {
  const root = expectRecord(raw, 'Roster')
  const metaRaw = expectRecord(root.meta, 'meta')
  const meta: DiscordMeta = {
    guild_id: requiredString(metaRaw, 'guild_id', 'meta'),
    guild_name: requiredString(metaRaw, 'guild_name', 'meta'),
    fetched_at: requiredString(metaRaw, 'fetched_at', 'meta'),
    source: requiredString(metaRaw, 'source', 'meta'),
    bot_user_id: requiredString(metaRaw, 'bot_user_id', 'meta'),
    bot_user_name: requiredString(metaRaw, 'bot_user_name', 'meta'),
    fetched_count: requiredNumber(metaRaw, 'fetched_count', 'meta'),
    kept_count: requiredNumber(metaRaw, 'kept_count', 'meta'),
    bot_count: requiredNumber(metaRaw, 'bot_count', 'meta'),
    pending_count: requiredNumber(metaRaw, 'pending_count', 'meta'),
    role_filtered_count: requiredNumber(metaRaw, 'role_filtered_count', 'meta'),
    required_role_ids: requiredStringArray(metaRaw, 'required_role_ids', 'meta'),
  }

  if (!Array.isArray(root.members)) {
    throw new Error('members must be an array.')
  }

  const members = root.members.map((entry, index): DiscordMember => {
    const label = `members[${index}]`
    const member = expectRecord(entry, label)
    return {
      discord_id: requiredString(member, 'discord_id', label),
      username: requiredString(member, 'username', label),
      global_name: optionalString(member, 'global_name', label),
      server_name: optionalString(member, 'server_name', label),
      joined_at: optionalString(member, 'joined_at', label),
      matched_role_ids: requiredStringArray(member, 'matched_role_ids', label),
    }
  })

  return { meta, members }
}

function parseWarthunderCandidates(value: unknown, label: string): WarthunderCandidate[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array.`)
  }

  return value.map((entry, index): WarthunderCandidate => {
    const itemLabel = `${label}[${index}]`
    const candidate = expectRecord(entry, itemLabel)
    return {
      wtId: requiredString(candidate, 'wtId', itemLabel),
      username: requiredString(candidate, 'username', itemLabel),
    }
  })
}

function parseWarthunderSnapshot(raw: unknown): WarthunderSnapshot {
  const root = expectRecord(raw, 'War Thunder output')
  const metaRaw = expectRecord(root.meta, 'meta')
  if (!Array.isArray(metaRaw.squadrons)) {
    throw new Error('meta.squadrons must be an array.')
  }
  const squadrons = metaRaw.squadrons.map((entry, index): WarthunderSquadronMeta => {
    const label = `meta.squadrons[${index}]`
    const squadron = expectRecord(entry, label)
    return {
      squadron: requiredString(squadron, 'squadron', label),
      open: requiredBoolean(squadron, 'open', label),
      clan_url: requiredString(squadron, 'clan_url', label),
      clan_name: requiredString(squadron, 'clan_name', label),
      clan_tag: requiredString(squadron, 'clan_tag', label),
      member_count: requiredNumber(squadron, 'member_count', label),
      processed_count: requiredNumber(squadron, 'processed_count', label),
      resolved_count: requiredNumber(squadron, 'resolved_count', label),
      unresolved_count: requiredNumber(squadron, 'unresolved_count', label),
    }
  })
  const meta: WarthunderMeta = {
    fetched_at: requiredString(metaRaw, 'fetched_at', 'meta'),
    squadrons,
    member_count: requiredNumber(metaRaw, 'member_count', 'meta'),
    processed_count: requiredNumber(metaRaw, 'processed_count', 'meta'),
    resolved_count: requiredNumber(metaRaw, 'resolved_count', 'meta'),
    unresolved_count: requiredNumber(metaRaw, 'unresolved_count', 'meta'),
  }

  if (!Array.isArray(root.accounts)) {
    throw new Error('accounts must be an array.')
  }
  const accounts = root.accounts.map((entry, index): WarthunderAccount => {
    const label = `accounts[${index}]`
    const account = expectRecord(entry, label)
    return {
      wt_id: requiredString(account, 'wt_id', label),
      username: requiredString(account, 'username', label),
      squadron: requiredString(account, 'squadron', label),
      squadron_role: optionalString(account, 'squadron_role', label),
      squadron_joined_at: requiredString(account, 'squadron_joined_at', label),
    }
  })

  if (!Array.isArray(root.unresolved)) {
    throw new Error('unresolved must be an array.')
  }
  const unresolved = root.unresolved.map((entry, index): WarthunderUnresolved => {
    const label = `unresolved[${index}]`
    const item = expectRecord(entry, label)
    return {
      squadron: requiredString(item, 'squadron', label),
      username: requiredString(item, 'username', label),
      reason: requiredString(item, 'reason', label),
      candidates: parseWarthunderCandidates(item.candidates, `${label}.candidates`),
      error: optionalString(item, 'error', label),
    }
  })

  return { meta, accounts, unresolved }
}

function parseJsonFile<T>(
  path: string,
  label: string,
  parse: (raw: unknown) => T,
): SourceResult<T> {
  if (!existsSync(path)) {
    return { status: 'missing' }
  }

  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return { status: 'ok', data: parse(raw) }
  } catch (error) {
    return { status: 'error', message: `${label}: ${errorMessage(error)}` }
  }
}

function withMemberDb<T>(path: string, read: (db: Database) => T): SourceResult<T> {
  if (!existsSync(path)) {
    return { status: 'missing' }
  }

  let db: Database | undefined
  try {
    db = new Database(path, { readonly: true })
    return { status: 'ok', data: read(db) }
  } catch (error) {
    return { status: 'error', message: `Member database: ${errorMessage(error)}` }
  } finally {
    db?.close()
  }
}

function toDiscordAccount(row: DiscordAccountRow): MemberDiscordAccount {
  return {
    discord_id: row.discord_id,
    username: row.username,
    global_name: row.global_name,
    server_name: row.server_name,
    joined_at: row.joined_at,
  }
}

function toWarthunderAccount(row: WarthunderAccountRow): MemberWarthunderAccount {
  return {
    wt_id: row.wt_id,
    username: row.username,
    ownership_type: row.ownership_type,
    squadron: row.squadron,
    squadron_role: row.squadron_role,
    squadron_joined_at: row.squadron_joined_at,
  }
}

function memberSearchText(member: MemberListItem): string {
  const parts: string[] = [String(member.member_id), member.nickname]
  if (member.joined_at !== null) {
    parts.push(member.joined_at)
  }

  for (const account of member.discord_accounts) {
    parts.push(account.discord_id, account.username)
    if (account.global_name !== null) {
      parts.push(account.global_name)
    }
    if (account.server_name !== null) {
      parts.push(account.server_name)
    }
  }

  for (const account of member.warthunder_accounts) {
    parts.push(account.wt_id, account.username, account.ownership_type)
    if (account.squadron !== null) {
      parts.push(account.squadron)
    }
    if (account.squadron_role !== null) {
      parts.push(account.squadron_role)
    }
  }

  return parts.join('\n').toLowerCase()
}

function readMembers(db: Database): MemberListItem[] {
  const members = db
    .query<MemberRow, []>(
      'SELECT member_id, nickname, joined_at FROM members ORDER BY member_id ASC',
    )
    .all()

  const discordByMember = new Map<number, MemberDiscordAccount[]>()
  const discordAccounts = db
    .query<DiscordAccountRow, []>(
      `SELECT discord_id, member_id, username, global_name, server_name, joined_at
       FROM discord_accounts
       ORDER BY username ASC, discord_id ASC`,
    )
    .all()
  for (const row of discordAccounts) {
    const accounts = discordByMember.get(row.member_id) ?? []
    accounts.push(toDiscordAccount(row))
    discordByMember.set(row.member_id, accounts)
  }

  const warthunderByMember = new Map<number, MemberWarthunderAccount[]>()
  const warthunderAccounts = db
    .query<WarthunderAccountRow, []>(
      `SELECT wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
       FROM warthunder_accounts
       WHERE member_id IS NOT NULL
       ORDER BY username ASC, wt_id ASC`,
    )
    .all()
  for (const row of warthunderAccounts) {
    if (row.member_id === null) {
      continue
    }
    const accounts = warthunderByMember.get(row.member_id) ?? []
    accounts.push(toWarthunderAccount(row))
    warthunderByMember.set(row.member_id, accounts)
  }

  return members.map((member) => ({
    ...member,
    discord_accounts: discordByMember.get(member.member_id) ?? [],
    warthunder_accounts: warthunderByMember.get(member.member_id) ?? [],
  }))
}

export function loadDiscordRoster(paths: DataPaths): SourceResult<DiscordRoster> {
  return parseJsonFile(paths.discordRosterPath, 'Discord roster', parseDiscordRoster)
}

export function loadWarthunderSnapshot(paths: DataPaths): SourceResult<WarthunderSnapshot> {
  return parseJsonFile(paths.warthunderAccountsPath, 'War Thunder output', parseWarthunderSnapshot)
}

export function loadMemberCounts(paths: DataPaths): SourceResult<MemberCounts> {
  return withMemberDb(paths.memberDbPath, (db) => {
    const count = (table: CountableTable): number => {
      const row = db.query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`).get()
      return row?.count ?? 0
    }

    return {
      members: count('members'),
      discord_accounts: count('discord_accounts'),
      warthunder_accounts: count('warthunder_accounts'),
      nickname_events: count('nickname_events'),
    }
  })
}

export function listMembers(paths: DataPaths, query = ''): SourceResult<MemberListItem[]> {
  const needle = query.trim().toLowerCase()

  return withMemberDb(paths.memberDbPath, (db) => {
    const members = readMembers(db)
    if (needle === '') {
      return members
    }
    return members.filter((member) => memberSearchText(member).includes(needle))
  })
}

export function getMemberDetail(
  paths: DataPaths,
  memberId: number,
): SourceResult<MemberDetail | null> {
  return withMemberDb(paths.memberDbPath, (db) => {
    const member = db
      .query<MemberRow, [number]>(
        'SELECT member_id, nickname, joined_at FROM members WHERE member_id = ?',
      )
      .get(memberId)
    if (member === null) {
      return null
    }

    const discordAccounts = db
      .query<DiscordAccountRow, [number]>(
        `SELECT discord_id, member_id, username, global_name, server_name, joined_at
         FROM discord_accounts
         WHERE member_id = ?
         ORDER BY username ASC, discord_id ASC`,
      )
      .all(memberId)
    const warthunderAccounts = db
      .query<WarthunderAccountRow, [number]>(
        `SELECT wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
         FROM warthunder_accounts
         WHERE member_id = ?
         ORDER BY username ASC, wt_id ASC`,
      )
      .all(memberId)
    const nicknameEvents = db
      .query<NicknameEvent, [number]>(
        `SELECT nickname_event_id, nickname, event_at, source, recorded_at, created_by
         FROM nickname_events
         WHERE member_id = ?
         ORDER BY event_at DESC, recorded_at DESC, nickname_event_id DESC`,
      )
      .all(memberId)

    return {
      ...member,
      discord_accounts: discordAccounts.map(toDiscordAccount),
      warthunder_accounts: warthunderAccounts.map(toWarthunderAccount),
      nickname_events: nicknameEvents,
    }
  })
}

export function loadUnlinkedWarthunderAccounts(
  paths: DataPaths,
): SourceResult<MemberWarthunderAccount[]> {
  return withMemberDb(paths.memberDbPath, (db) =>
    db
      .query<WarthunderAccountRow, []>(
        `SELECT wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
         FROM warthunder_accounts
         WHERE member_id IS NULL
         ORDER BY username ASC, wt_id ASC`,
      )
      .all()
      .map(toWarthunderAccount),
  )
}

export function loadWarthunderAccountIds(paths: DataPaths): SourceResult<string[]> {
  return withMemberDb(paths.memberDbPath, (db) =>
    db
      .query<{ wt_id: string }, []>('SELECT wt_id FROM warthunder_accounts ORDER BY wt_id ASC')
      .all()
      .map((row) => row.wt_id),
  )
}

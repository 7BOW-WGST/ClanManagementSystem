import { Database } from 'bun:sqlite'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export interface DataPaths {
  memberDbPath: string
  discordRosterPath: string
  discordEventCachePath: string
  warthunderAccountsPath: string
}

const toolDir = import.meta.dir

export const defaultDataPaths: DataPaths = {
  memberDbPath: resolve(toolDir, '../member-core/output/members.sqlite'),
  discordRosterPath: resolve(toolDir, '../discord-parser/output/discord-members.json'),
  discordEventCachePath: resolve(toolDir, '../discord-parser/cache/discord.sqlite'),
  warthunderAccountsPath: resolve(toolDir, '../warthunder-parser/output/warthunder-accounts.json'),
}

export type SourceResult<T> =
  | { status: 'ok'; data: T }
  | { status: 'missing' }
  | { status: 'error'; message: string }

export interface MemberCounts {
  members: number
  discord_accounts: number
  discord_accounts_in_roster: number
  discord_accounts_unlinked: number
  warthunder_accounts: number
  nickname_events: number
}

export interface MemberDiscordAccount {
  discord_id: string
  username: string | null
  global_name: string | null
  server_name: string | null
  joined_at: string | null
  in_latest_roster: boolean
}

export interface MemberDiscordEvent {
  message_id: string
  discord_id: string
  event_type: string
  event_at: string
  username: string | null
  source_format: string
  is_unlinked_discord_leave: boolean
}

export interface MemberClanKickEvent {
  event_key: string
  message_id: string
  discord_id: string
  event_type: string
  event_at: string
  reason: string | null
  kick_category: string | null
  source_format: string
  resolution: string | null
  time_delta_seconds: number | null
  discord_event_message_id: string | null
  discord_event_type: string | null
  discord_event_at: string | null
  discord_event_source_format: string | null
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
  joined_at_source: string
  joined_at_unconfirmed: boolean
  is_former: boolean
  first_join_at: string | null
  has_plac_apelowy_kick: boolean
  latest_kick_at: string | null
  rejoined_after_kick: boolean
  missing_rejoin_event: boolean
  unlinked_discord_leave_count: number
  has_unlinked_discord_leave: boolean
  discord_accounts: MemberDiscordAccount[]
  warthunder_accounts: MemberWarthunderAccount[]
}

export interface MemberDetail extends MemberListItem {
  nickname_events: NicknameEvent[]
  discord_events: MemberDiscordEvent[]
  clan_kick_events: MemberClanKickEvent[]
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

export type DiscordMessageClassification =
  | 'join'
  | 'leave'
  | 'ban'
  | 'kick'
  | 'other'
  | 'unparsed'

export interface DiscordMessageEmbed {
  title: string | null
  description: string | null
}

export interface DiscordChannelMessage {
  message_id: string
  channel_id: string
  author_id: string | null
  author_username: string | null
  author_global_name: string | null
  author_is_bot: boolean
  message_type: number
  content: string
  embeds: DiscordMessageEmbed[]
  message_at: string
  classification: DiscordMessageClassification
  event_type: string | null
  source_format: string | null
  unparsed_reason: string | null
}

export interface DiscordChannelMeta {
  guild_id: string
  guild_name: string | null
  channel_id: string
  channel_name: string | null
  oldest_message_id: string | null
  newest_message_id: string | null
  last_synced_at: string | null
  last_mode: string | null
}

export interface DiscordMessageSnapshot {
  meta: DiscordChannelMeta | null
  channels: DiscordChannelMeta[]
  messages: DiscordChannelMessage[]
}

export interface DiscordMessageFilters {
  query: string
  classification: string
  source: string
  actor: string
  channel: string
}

export type DiscordMessageCounts = Record<DiscordMessageClassification | 'total', number>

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
  is_former: number
  joined_at_source: string
}

interface DiscordAccountRow {
  discord_id: string
  member_id: number | null
  username: string | null
  global_name: string | null
  server_name: string | null
  joined_at: string | null
  in_latest_roster: number
}

interface MemberJoinInfo {
  firstJoinAt: string | null
  hasPlacApelowyKick: boolean
  latestKickAt: string | null
  missingRejoinEvent: boolean
  unlinkedDiscordLeaveCount: number
}

const SYNTHETIC_DISCORD_EVENT_SOURCES = {
  securityBreach: 'security_breach_repair',
  placKick: 'plac_apelowy_kick_repair',
}

export function resolveMemberJoinedAt(
  member: Pick<
    MemberListItem,
    'joined_at' | 'joined_at_source' | 'first_join_at' | 'has_plac_apelowy_kick'
  >,
): string | null {
  if (member.joined_at_source !== 'discord_placeholder') {
    return member.joined_at
  }
  if (member.has_plac_apelowy_kick) {
    return member.joined_at
  }
  return member.first_join_at ?? member.joined_at
}

function loadMemberJoinInfo(db: Database): Map<number, MemberJoinInfo> {
  const infoByMember = new Map<number, MemberJoinInfo>()
  const ensure = (memberId: number): MemberJoinInfo => {
    const existing = infoByMember.get(memberId)
    if (existing !== undefined) {
      return existing
    }
    const created: MemberJoinInfo = {
      firstJoinAt: null,
      hasPlacApelowyKick: false,
      latestKickAt: null,
      missingRejoinEvent: false,
      unlinkedDiscordLeaveCount: 0,
    }
    infoByMember.set(memberId, created)
    return created
  }

  const firstJoins = db
    .query<{ member_id: number; first_join_at: string }, []>(
      `SELECT a.member_id, MIN(e.event_at) AS first_join_at
       FROM discord_accounts a
       JOIN discord_group_events e ON e.discord_id = a.discord_id AND e.event_type = 'join'
       WHERE a.member_id IS NOT NULL
       GROUP BY a.member_id`,
    )
    .all()
  for (const row of firstJoins) {
    ensure(row.member_id).firstJoinAt = row.first_join_at
  }

  const kicks = db
    .query<{ member_id: number; latest_kick_at: string }, []>(
      `SELECT a.member_id, MAX(k.event_at) AS latest_kick_at
       FROM discord_accounts a
       JOIN member_lifecycle_events k ON k.discord_id = a.discord_id AND k.event_type = 'kick'
       WHERE a.member_id IS NOT NULL
       GROUP BY a.member_id`,
    )
    .all()
  for (const row of kicks) {
    const info = ensure(row.member_id)
    info.hasPlacApelowyKick = true
    info.latestKickAt = row.latest_kick_at
  }

  const lifecycleJoins = db
    .query<{ member_id: number; latest_join_at: string }, []>(
      `SELECT a.member_id, MAX(j.event_at) AS latest_join_at
       FROM discord_accounts a
       JOIN member_lifecycle_events j ON j.discord_id = a.discord_id AND j.event_type = 'join'
       WHERE a.member_id IS NOT NULL
       GROUP BY a.member_id`,
    )
    .all()
  const latestJoinByMember = new Map(
    lifecycleJoins.map((row) => [row.member_id, row.latest_join_at]),
  )
  for (const [memberId, info] of infoByMember) {
    if (info.latestKickAt === null) {
      continue
    }
    const latestJoin = latestJoinByMember.get(memberId) ?? null
    info.missingRejoinEvent = latestJoin === null || latestJoin <= info.latestKickAt
  }

  const unresolved = db
    .query<{ member_id: number; event_count: number }, [string, string]>(
      `SELECT a.member_id, COUNT(*) AS event_count
       FROM discord_accounts a
       JOIN discord_group_events e ON e.discord_id = a.discord_id
       LEFT JOIN member_kick_discord_links l ON l.discord_event_message_id = e.message_id
       WHERE a.member_id IS NOT NULL
         AND e.event_type IN ('leave', 'ban')
         AND l.kick_event_key IS NULL
         AND e.source_format NOT IN (?, ?)
       GROUP BY a.member_id`,
    )
    .all(
      SYNTHETIC_DISCORD_EVENT_SOURCES.securityBreach,
      SYNTHETIC_DISCORD_EVENT_SOURCES.placKick,
    )
  for (const row of unresolved) {
    ensure(row.member_id).unlinkedDiscordLeaveCount = row.event_count
  }

  return infoByMember
}

function withJoinInfo<
  T extends {
    member_id: number
    joined_at: string | null
    is_former: number
    joined_at_source: string
  },
>(
  member: T,
  infoByMember: ReadonlyMap<number, MemberJoinInfo>,
): Omit<T, 'is_former'> & {
  is_former: boolean
  joined_at_source: string
  joined_at_unconfirmed: boolean
  first_join_at: string | null
  has_plac_apelowy_kick: boolean
  latest_kick_at: string | null
  rejoined_after_kick: boolean
  missing_rejoin_event: boolean
  unlinked_discord_leave_count: number
  has_unlinked_discord_leave: boolean
} {
  const info = infoByMember.get(member.member_id) ?? {
    firstJoinAt: null,
    hasPlacApelowyKick: false,
    latestKickAt: null,
    missingRejoinEvent: false,
    unlinkedDiscordLeaveCount: 0,
  }
  const isFormer = member.is_former === 1
  const rejoinedAfterKick = !isFormer && info.latestKickAt !== null
  return {
    ...member,
    is_former: isFormer,
    joined_at_source: member.joined_at_source,
    joined_at_unconfirmed: member.joined_at_source === 'discord_placeholder',
    first_join_at: info.firstJoinAt,
    has_plac_apelowy_kick: info.hasPlacApelowyKick,
    latest_kick_at: info.latestKickAt,
    rejoined_after_kick: rejoinedAfterKick,
    missing_rejoin_event: rejoinedAfterKick && info.missingRejoinEvent,
    unlinked_discord_leave_count: info.unlinkedDiscordLeaveCount,
    has_unlinked_discord_leave: info.unlinkedDiscordLeaveCount > 0,
  }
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

function withSqliteDb<T>(
  path: string,
  label: string,
  read: (db: Database) => T,
): SourceResult<T> {
  if (!existsSync(path)) {
    return { status: 'missing' }
  }

  let db: Database | undefined
  try {
    db = new Database(path, { readonly: true })
    return { status: 'ok', data: read(db) }
  } catch (error) {
    return { status: 'error', message: `${label}: ${errorMessage(error)}` }
  } finally {
    db?.close()
  }
}

function withMemberDb<T>(path: string, read: (db: Database) => T): SourceResult<T> {
  return withSqliteDb(path, 'Member database', read)
}

function toDiscordAccount(row: DiscordAccountRow): MemberDiscordAccount {
  return {
    discord_id: row.discord_id,
    username: row.username,
    global_name: row.global_name,
    server_name: row.server_name,
    joined_at: row.joined_at,
    in_latest_roster: row.in_latest_roster === 1,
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
    parts.push(account.discord_id)
    if (account.username !== null) {
      parts.push(account.username)
    }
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
      'SELECT member_id, nickname, joined_at, is_former, joined_at_source FROM members ORDER BY member_id ASC',
    )
    .all()

  const discordByMember = new Map<number, MemberDiscordAccount[]>()
  const discordAccounts = db
    .query<DiscordAccountRow, []>(
      `SELECT discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
       FROM discord_accounts
       WHERE member_id IS NOT NULL
       ORDER BY username ASC, discord_id ASC`,
    )
    .all()
  for (const row of discordAccounts) {
    if (row.member_id === null) {
      continue
    }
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

  const joinInfo = loadMemberJoinInfo(db)
  return members.map((member) => ({
    ...withJoinInfo(member, joinInfo),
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
    const discord = db
      .query<
        {
          total: number
          in_roster: number
          unlinked: number
        },
        []
      >(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN in_latest_roster = 1 THEN 1 ELSE 0 END) AS in_roster,
           SUM(CASE WHEN member_id IS NULL THEN 1 ELSE 0 END) AS unlinked
         FROM discord_accounts`,
      )
      .get()

    return {
      members: count('members'),
      discord_accounts: discord?.total ?? 0,
      discord_accounts_in_roster: discord?.in_roster ?? 0,
      discord_accounts_unlinked: discord?.unlinked ?? 0,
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
        'SELECT member_id, nickname, joined_at, is_former, joined_at_source FROM members WHERE member_id = ?',
      )
      .get(memberId)
    if (member === null) {
      return null
    }

    const discordAccounts = db
      .query<DiscordAccountRow, [number]>(
        `SELECT discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
         FROM discord_accounts
         WHERE member_id = ?
         ORDER BY username ASC, discord_id ASC`,
      )
      .all(memberId)
    const discordEvents = db
      .query<
        {
          message_id: string
          discord_id: string
          event_type: string
          event_at: string
          username: string | null
          source_format: string
          is_unlinked_discord_leave: number
        },
        [string, string, number]
      >(
        `SELECT e.message_id, e.discord_id, e.event_type, e.event_at, e.username,
                e.source_format,
                CASE
                  WHEN e.event_type IN ('leave', 'ban')
                    AND l.kick_event_key IS NULL
                    AND e.source_format NOT IN (?, ?)
                  THEN 1 ELSE 0
                END AS is_unlinked_discord_leave
         FROM discord_group_events e
         JOIN discord_accounts a ON a.discord_id = e.discord_id
         LEFT JOIN member_kick_discord_links l ON l.discord_event_message_id = e.message_id
         WHERE a.member_id = ?
         ORDER BY e.event_at DESC, e.message_id DESC`,
      )
      .all(
        SYNTHETIC_DISCORD_EVENT_SOURCES.securityBreach,
        SYNTHETIC_DISCORD_EVENT_SOURCES.placKick,
        memberId,
      )
    const clanKickEvents = db
      .query<MemberClanKickEvent, [number]>(
        `SELECT e.event_key, e.message_id, e.discord_id, e.event_type, e.event_at, e.reason,
                e.kick_category, e.source_format,
                l.resolution, l.time_delta_seconds, l.discord_event_message_id,
                dg.event_type AS discord_event_type, dg.event_at AS discord_event_at,
                dg.source_format AS discord_event_source_format
         FROM member_lifecycle_events e
         JOIN discord_accounts a ON a.discord_id = e.discord_id
         LEFT JOIN member_kick_discord_links l ON l.kick_event_key = e.event_key
         LEFT JOIN discord_group_events dg ON dg.message_id = l.discord_event_message_id
         WHERE a.member_id = ?
         ORDER BY e.event_at DESC, e.event_key DESC`,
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

    const joinInfo = loadMemberJoinInfo(db)
    return {
      ...withJoinInfo(member, joinInfo),
      discord_accounts: discordAccounts.map(toDiscordAccount),
      warthunder_accounts: warthunderAccounts.map(toWarthunderAccount),
      nickname_events: nicknameEvents,
      discord_events: discordEvents.map((event) => ({
        ...event,
        is_unlinked_discord_leave: event.is_unlinked_discord_leave === 1,
      })),
      clan_kick_events: clanKickEvents,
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

interface DiscordChannelMessageRow {
  message_id: string
  channel_id: string
  author_id: string | null
  author_username: string | null
  author_global_name: string | null
  author_is_bot: number
  message_type: number
  content: string
  embeds_json: string
  message_at: string
  classification: string
  event_type: string | null
  source_format: string | null
  unparsed_reason: string | null
}

interface DiscordChannelMetaRow {
  guild_id: string
  guild_name: string | null
  channel_id: string
  channel_name: string | null
  oldest_message_id: string | null
  newest_message_id: string | null
  last_synced_at: string | null
  last_mode: string | null
}

function parseMessageEmbeds(value: string): DiscordMessageEmbed[] {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) {
      return []
    }
    const embeds: DiscordMessageEmbed[] = []
    for (const entry of parsed) {
      if (!isRecord(entry)) {
        continue
      }
      embeds.push({
        title: typeof entry.title === 'string' ? entry.title : null,
        description: typeof entry.description === 'string' ? entry.description : null,
      })
    }
    return embeds
  } catch {
    return []
  }
}

function parseClassification(value: string): DiscordMessageClassification {
  if (
    value === 'join' ||
    value === 'leave' ||
    value === 'ban' ||
    value === 'kick' ||
    value === 'other' ||
    value === 'unparsed'
  ) {
    return value
  }
  return 'other'
}

export function loadDiscordMessages(
  paths: DataPaths,
  channelId?: string,
): SourceResult<DiscordMessageSnapshot> {
  return withSqliteDb(paths.discordEventCachePath, 'Discord event cache', (db) => {
    const channelRows = db
      .query<DiscordChannelMetaRow, []>(
        `SELECT guild_id, guild_name, channel_id, channel_name, oldest_message_id,
                newest_message_id, last_synced_at, last_mode
         FROM channel_sync_state
         ORDER BY last_synced_at DESC, channel_id ASC`,
      )
      .all()
    const channels: DiscordChannelMeta[] = channelRows.map((row) => ({
      guild_id: row.guild_id,
      guild_name: row.guild_name,
      channel_id: row.channel_id,
      channel_name: row.channel_name,
      oldest_message_id: row.oldest_message_id,
      newest_message_id: row.newest_message_id,
      last_synced_at: row.last_synced_at,
      last_mode: row.last_mode,
    }))
    const selected =
      channelId === undefined
        ? (channels[0] ?? null)
        : (channels.find((channel) => channel.channel_id === channelId) ?? channels[0] ?? null)

    const rows =
      selected === null
        ? []
        : db
            .query<DiscordChannelMessageRow, [string]>(
              `SELECT message_id, channel_id, author_id, author_username, author_global_name,
                      author_is_bot, message_type, content, embeds_json, message_at,
                      classification, event_type, source_format, unparsed_reason
               FROM channel_messages
               WHERE channel_id = ?
               ORDER BY LENGTH(message_id) ASC, message_id ASC`,
            )
            .all(selected.channel_id)

    return {
      meta: selected,
      channels,
      messages: rows.map((row) => ({
        message_id: row.message_id,
        channel_id: row.channel_id,
        author_id: row.author_id,
        author_username: row.author_username,
        author_global_name: row.author_global_name,
        author_is_bot: row.author_is_bot === 1,
        message_type: row.message_type,
        content: row.content,
        embeds: parseMessageEmbeds(row.embeds_json),
        message_at: row.message_at,
        classification: parseClassification(row.classification),
        event_type: row.event_type,
        source_format: row.source_format,
        unparsed_reason: row.unparsed_reason,
      })),
    }
  })
}

export function filterDiscordMessages(
  messages: readonly DiscordChannelMessage[],
  filters: DiscordMessageFilters,
): DiscordChannelMessage[] {
  const needle = filters.query.trim().toLowerCase()
  const classification = filters.classification.trim()
  const source = filters.source.trim()
  const actor = filters.actor.trim()

  return messages.filter((message) => {
    if (classification !== '' && message.classification !== classification) {
      return false
    }
    if (source !== '' && message.source_format !== source) {
      return false
    }
    if (actor === 'bot' && !message.author_is_bot) {
      return false
    }
    if (actor === 'human' && message.author_is_bot) {
      return false
    }
    if (needle === '') {
      return true
    }

    const parts: string[] = [
      message.message_id,
      message.channel_id,
      message.classification,
      message.message_at,
    ]
    if (message.author_id !== null) {
      parts.push(message.author_id)
    }
    if (message.author_username !== null) {
      parts.push(message.author_username)
    }
    if (message.author_global_name !== null) {
      parts.push(message.author_global_name)
    }
    if (message.content !== '') {
      parts.push(message.content)
    }
    if (message.event_type !== null) {
      parts.push(message.event_type)
    }
    if (message.source_format !== null) {
      parts.push(message.source_format)
    }
    if (message.unparsed_reason !== null) {
      parts.push(message.unparsed_reason)
    }
    for (const embed of message.embeds) {
      if (embed.title !== null) {
        parts.push(embed.title)
      }
      if (embed.description !== null) {
        parts.push(embed.description)
      }
    }

    return parts.join('\n').toLowerCase().includes(needle)
  })
}

export function countDiscordMessages(
  messages: readonly DiscordChannelMessage[],
): DiscordMessageCounts {
  const counts: DiscordMessageCounts = {
    total: messages.length,
    join: 0,
    leave: 0,
    ban: 0,
    kick: 0,
    other: 0,
    unparsed: 0,
  }
  for (const message of messages) {
    counts[message.classification] += 1
  }
  return counts
}

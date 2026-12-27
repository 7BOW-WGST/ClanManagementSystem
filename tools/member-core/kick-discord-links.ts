import type { Database } from 'bun:sqlite'

export type KickLinkResolution = 'linked' | 'synthetic_leave' | 'no_discord_leave'

export interface ServerMembersSnapshot {
  ids: Set<string>
  fetchedAt: string | null
  memberCount: number
}

export interface KickResolutionRow {
  kick_event_key: string
  resolution: KickLinkResolution
  discord_event_message_id: string | null
  time_delta_seconds: number | null
  match_method: string
}

export interface KickResolutionResult {
  totalKicks: number
  linked: number
  syntheticLeave: number
  noDiscordLeave: number
  methods: Record<string, number>
  resolutions: KickResolutionRow[]
  dryRun: boolean
}

interface KickRow {
  event_key: string
  message_id: string
  discord_id: string
  event_at: string
}

interface DiscordMembershipEventRow {
  message_id: string
  discord_id: string
  event_type: 'join' | 'leave' | 'ban'
  event_at: string
  source_format: string
}

const SYNTHETIC_SOURCE_FORMAT = 'plac_apelowy_kick_repair'
const SECURITY_BREACH_SOURCE_FORMAT = 'security_breach_repair'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} must be a non-empty string.`)
  }
  return value
}

export function parseServerMembers(value: unknown): ServerMembersSnapshot {
  if (!isRecord(value)) {
    throw new Error('Server members JSON must be an object.')
  }
  if (!Array.isArray(value.members)) {
    throw new Error('Server members JSON must contain a members array.')
  }

  const ids = new Set<string>()
  for (const [index, entry] of value.members.entries()) {
    if (!isRecord(entry)) {
      throw new Error(`members[${index}] must be an object.`)
    }
    const discordId = requiredString(entry.discord_id, `members[${index}].discord_id`)
    if (!/^\d+$/.test(discordId)) {
      throw new Error(`members[${index}].discord_id must be numeric.`)
    }
    ids.add(discordId)
  }

  let fetchedAt: string | null = null
  if (isRecord(value.meta) && typeof value.meta.fetched_at === 'string') {
    fetchedAt = value.meta.fetched_at
  }

  return { ids, fetchedAt, memberCount: ids.size }
}

export function syntheticKickLeaveMessageId(
  kickMessageId: string,
  discordId: string,
): string {
  return `synthetic:plac-kick:${kickMessageId}:${discordId}`
}

function compareMessages(left: string, right: string): number {
  if (left.length !== right.length) {
    return left.length - right.length
  }
  return left < right ? -1 : left > right ? 1 : 0
}

function buildNextKickBoundary(kicks: readonly KickRow[]): Map<string, number> {
  const messageTimes = new Map<string, number>()
  for (const kick of kicks) {
    if (!messageTimes.has(kick.message_id)) {
      messageTimes.set(kick.message_id, Date.parse(kick.event_at))
    }
  }
  const messages = [...messageTimes.entries()].sort(
    (left, right) =>
      left[1] - right[1] || compareMessages(left[0], right[0]),
  )
  const nextBoundary = new Map<string, number>()
  for (let index = 0; index < messages.length; index += 1) {
    const entry = messages[index]
    if (entry === undefined) {
      continue
    }
    const next = messages[index + 1]
    nextBoundary.set(entry[0], next === undefined ? Number.POSITIVE_INFINITY : next[1])
  }
  return nextBoundary
}

export function resolveKickDiscordLinks(
  db: Database,
  serverMemberIds: ReadonlySet<string>,
  options: { dryRun: boolean; preWindowMinutes?: number },
): KickResolutionResult {
  const preWindowMs = (options.preWindowMinutes ?? 15) * 60_000
  const kicks = db
    .query<KickRow, []>(
      `SELECT event_key, message_id, discord_id, event_at
       FROM member_lifecycle_events
       WHERE event_type = 'kick'
       ORDER BY event_at ASC, event_key ASC`,
    )
    .all()
  const events = db
    .query<DiscordMembershipEventRow, [string, string]>(
      `SELECT message_id, discord_id, event_type, event_at, source_format
       FROM discord_group_events
       WHERE event_type IN ('join', 'leave', 'ban')
         AND source_format NOT IN (?, ?)
       ORDER BY event_at ASC, LENGTH(message_id) ASC, message_id ASC`,
    )
    .all(SECURITY_BREACH_SOURCE_FORMAT, SYNTHETIC_SOURCE_FORMAT)

  const eventsByUser = new Map<string, DiscordMembershipEventRow[]>()
  for (const event of events) {
    const list = eventsByUser.get(event.discord_id) ?? []
    list.push(event)
    eventsByUser.set(event.discord_id, list)
  }
  for (const list of eventsByUser.values()) {
    list.sort(
      (left, right) =>
        Date.parse(left.event_at) - Date.parse(right.event_at) ||
        compareMessages(left.message_id, right.message_id),
    )
  }

  const nextKickBoundary = buildNextKickBoundary(kicks)
  const usedDiscordEvents = new Set<string>()
  const resolutions: KickResolutionRow[] = []
  const syntheticLeaves: Array<{
    message_id: string
    discord_id: string
    event_at: string
  }> = []

  for (const kick of kicks) {
    const kickTime = Date.parse(kick.event_at)
    const userEvents = eventsByUser.get(kick.discord_id) ?? []
    const nextBoundary = nextKickBoundary.get(kick.message_id) ?? Number.POSITIVE_INFINITY

    let pre: DiscordMembershipEventRow | null = null
    for (const event of userEvents) {
      if (event.event_type !== 'leave' && event.event_type !== 'ban') {
        continue
      }
      if (usedDiscordEvents.has(event.message_id)) {
        continue
      }
      const eventTime = Date.parse(event.event_at)
      if (eventTime <= kickTime && eventTime >= kickTime - preWindowMs) {
        pre = event
      }
    }

    if (pre !== null) {
      usedDiscordEvents.add(pre.message_id)
      resolutions.push({
        kick_event_key: kick.event_key,
        resolution: 'linked',
        discord_event_message_id: pre.message_id,
        time_delta_seconds: Math.round((Date.parse(pre.event_at) - kickTime) / 1000),
        match_method: 'pre_kick_window',
      })
      continue
    }

    const firstAfter = userEvents.find((event) => Date.parse(event.event_at) > kickTime) ?? null
    if (firstAfter !== null) {
      if (firstAfter.event_type === 'leave' || firstAfter.event_type === 'ban') {
        const eventTime = Date.parse(firstAfter.event_at)
        if (eventTime < nextBoundary && !usedDiscordEvents.has(firstAfter.message_id)) {
          usedDiscordEvents.add(firstAfter.message_id)
          resolutions.push({
            kick_event_key: kick.event_key,
            resolution: 'linked',
            discord_event_message_id: firstAfter.message_id,
            time_delta_seconds: Math.round((eventTime - kickTime) / 1000),
            match_method: 'before_next_kick_message',
          })
        } else {
          resolutions.push({
            kick_event_key: kick.event_key,
            resolution: 'no_discord_leave',
            discord_event_message_id: null,
            time_delta_seconds: null,
            match_method:
              eventTime >= nextBoundary
                ? 'left_after_next_kick_message'
                : 'duplicate_candidate_skipped',
          })
        }
        continue
      }

      const syntheticId = syntheticKickLeaveMessageId(kick.message_id, kick.discord_id)
      syntheticLeaves.push({
        message_id: syntheticId,
        discord_id: kick.discord_id,
        event_at: kick.event_at,
      })
      resolutions.push({
        kick_event_key: kick.event_key,
        resolution: 'synthetic_leave',
        discord_event_message_id: syntheticId,
        time_delta_seconds: 0,
        match_method: 'missing_leave_later_join',
      })
      continue
    }

    if (serverMemberIds.has(kick.discord_id)) {
      resolutions.push({
        kick_event_key: kick.event_key,
        resolution: 'no_discord_leave',
        discord_event_message_id: null,
        time_delta_seconds: null,
        match_method: 'still_on_server',
      })
    } else {
      const syntheticId = syntheticKickLeaveMessageId(kick.message_id, kick.discord_id)
      syntheticLeaves.push({
        message_id: syntheticId,
        discord_id: kick.discord_id,
        event_at: kick.event_at,
      })
      resolutions.push({
        kick_event_key: kick.event_key,
        resolution: 'synthetic_leave',
        discord_event_message_id: syntheticId,
        time_delta_seconds: 0,
        match_method: 'missing_leave_not_on_server',
      })
    }
  }

  const methods: Record<string, number> = {}
  for (const resolution of resolutions) {
    methods[resolution.match_method] = (methods[resolution.match_method] ?? 0) + 1
  }

  if (!options.dryRun && resolutions.length > 0) {
    const linkedAt = new Date().toISOString()
    const write = db.transaction(() => {
      db.run("DELETE FROM member_kick_discord_links WHERE source = 'auto'")
      db.run('DELETE FROM discord_group_events WHERE source_format = ?', [SYNTHETIC_SOURCE_FORMAT])

      for (const synthetic of syntheticLeaves) {
        db.run(
          `INSERT INTO discord_group_events (
             message_id, discord_id, event_type, event_at, username, source_format,
             source, recorded_at
           ) VALUES (?, ?, 'leave', ?, NULL, ?, 'auto', ?)`,
          [
            synthetic.message_id,
            synthetic.discord_id,
            synthetic.event_at,
            SYNTHETIC_SOURCE_FORMAT,
            linkedAt,
          ],
        )
      }

      for (const resolution of resolutions) {
        db.run(
          `INSERT INTO member_kick_discord_links (
             kick_event_key, resolution, discord_event_message_id, time_delta_seconds,
             match_method, source, linked_at
           ) VALUES (?, ?, ?, ?, ?, 'auto', ?)`,
          [
            resolution.kick_event_key,
            resolution.resolution,
            resolution.discord_event_message_id,
            resolution.time_delta_seconds,
            resolution.match_method,
            linkedAt,
          ],
        )
      }

      const violations = db
        .query<Record<string, unknown>, []>('PRAGMA foreign_key_check')
        .all()
      if (violations.length > 0) {
        throw new Error('Foreign key check failed while resolving kick/Discord links.')
      }
    })
    write()
  }

  return {
    totalKicks: kicks.length,
    linked: resolutions.filter((entry) => entry.resolution === 'linked').length,
    syntheticLeave: resolutions.filter((entry) => entry.resolution === 'synthetic_leave').length,
    noDiscordLeave: resolutions.filter((entry) => entry.resolution === 'no_discord_leave').length,
    methods,
    resolutions,
    dryRun: options.dryRun,
  }
}

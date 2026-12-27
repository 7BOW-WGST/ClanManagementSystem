import type { Database } from 'bun:sqlite'
import { toIsoTimestamp } from './db'

export type DiscordEventType = 'join' | 'leave' | 'ban'

export interface DiscordEventInput {
  message_id: string
  discord_id: string
  username: string | null
  event_type: DiscordEventType
  event_at: string
  source_format: string
}

export interface DiscordEventImportResult {
  processed: number
  inserted: number
  updated: number
  unchanged: number
  accountsCreated: number
  eventsLinked: number
  eventsUnlinked: number
  dryRun: boolean
}

export interface DiscordEventImportOptions {
  dryRun: boolean
}

interface ExistingEventRow {
  message_id: string
  discord_id: string
  event_type: DiscordEventType
  event_at: string
  username: string | null
  source_format: string
  source: string
}

interface PreparedEvent {
  event: DiscordEventInput
  action: 'insert' | 'update' | 'unchanged'
}

const UPSERT_EVENT = `
  INSERT INTO discord_group_events (
    message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
  ) VALUES (?, ?, ?, ?, ?, ?, 'auto', ?)
  ON CONFLICT (message_id) DO UPDATE SET
    discord_id = excluded.discord_id,
    event_type = excluded.event_type,
    event_at = excluded.event_at,
    username = excluded.username,
    source_format = excluded.source_format,
    source = 'auto',
    recorded_at = excluded.recorded_at
`

const INSERT_UNLINKED_ACCOUNT = `
  INSERT OR IGNORE INTO discord_accounts (
    discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
  ) VALUES (?, NULL, ?, NULL, NULL, NULL, 0)
`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} must be a non-empty string.`)
  }
  return value
}

function optionalString(value: unknown, field: string): string | null {
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== 'string') {
    throw new Error(`${field} must be a string or null.`)
  }
  return value === '' ? null : value
}

function parseEventType(value: unknown, field: string): DiscordEventType {
  if (value === 'join' || value === 'leave' || value === 'ban') {
    return value
  }
  throw new Error(`${field} must be one of join, leave, ban.`)
}

// Parse and validate the discord-parser event output without trusting its shape.
export function parseDiscordEvents(value: unknown): DiscordEventInput[] {
  if (!isRecord(value)) {
    throw new Error('Discord events JSON must be an object.')
  }
  if (!Array.isArray(value.events)) {
    throw new Error('Discord events JSON must contain an events array.')
  }

  const events = value.events.map((entry, index): DiscordEventInput => {
    const label = `events[${index}]`
    if (!isRecord(entry)) {
      throw new Error(`${label} must be an object.`)
    }

    const messageId = requiredString(entry.message_id, `${label}.message_id`)
    if (!/^\d+$/.test(messageId)) {
      throw new Error(`${label}.message_id must be a numeric string.`)
    }
    const discordId = requiredString(entry.discord_id, `${label}.discord_id`)
    if (!/^\d+$/.test(discordId)) {
      throw new Error(`${label}.discord_id must be a numeric string.`)
    }
    const eventAt = toIsoTimestamp(requiredString(entry.event_at, `${label}.event_at`), `${label}.event_at`)
    if (eventAt === null) {
      throw new Error(`${label}.event_at is required.`)
    }

    return {
      message_id: messageId,
      discord_id: discordId,
      username: optionalString(entry.username, `${label}.username`),
      event_type: parseEventType(entry.type, `${label}.type`),
      event_at: eventAt,
      source_format: requiredString(entry.source_format, `${label}.source_format`),
    }
  })

  const seen = new Set<string>()
  for (const event of events) {
    if (seen.has(event.message_id)) {
      throw new Error(`Duplicate message_id in Discord events JSON: ${event.message_id}`)
    }
    seen.add(event.message_id)
  }

  return events
}

function loadExistingAccounts(db: Database): Map<string, number | null> {
  const rows = db
    .query<{ discord_id: string; member_id: number | null }, []>(
      'SELECT discord_id, member_id FROM discord_accounts',
    )
    .all()
  return new Map(rows.map((row) => [row.discord_id, row.member_id]))
}

function loadExistingEvents(db: Database): Map<string, ExistingEventRow> {
  const rows = db
    .query<ExistingEventRow, []>(
      `SELECT message_id, discord_id, event_type, event_at, username, source_format, source
       FROM discord_group_events`,
    )
    .all()
  return new Map(rows.map((row) => [row.message_id, row]))
}

function eventMatches(existing: ExistingEventRow, incoming: DiscordEventInput): boolean {
  return (
    existing.discord_id === incoming.discord_id &&
    existing.event_type === incoming.event_type &&
    existing.event_at === incoming.event_at &&
    existing.username === incoming.username &&
    existing.source_format === incoming.source_format &&
    existing.source === 'auto'
  )
}

export function importDiscordEvents(
  db: Database,
  value: unknown,
  options: DiscordEventImportOptions,
): DiscordEventImportResult {
  const events = parseDiscordEvents(value)
  const accounts = loadExistingAccounts(db)
  const existingEvents = loadExistingEvents(db)
  const accountCreates = new Map<string, string | null>()
  const prepared: PreparedEvent[] = []
  let accountsCreated = 0
  let eventsLinked = 0
  let eventsUnlinked = 0

  for (const event of events) {
    let memberId: number | null
    if (accounts.has(event.discord_id)) {
      memberId = accounts.get(event.discord_id) ?? null
    } else {
      memberId = null
      accounts.set(event.discord_id, null)
      const currentUsername = accountCreates.get(event.discord_id) ?? null
      accountCreates.set(
        event.discord_id,
        currentUsername ?? event.username,
      )
      accountsCreated += 1
    }

    if (memberId === null) {
      eventsUnlinked += 1
    } else {
      eventsLinked += 1
    }

    const existing = existingEvents.get(event.message_id)
    const action: PreparedEvent['action'] =
      existing === undefined
        ? 'insert'
        : eventMatches(existing, event)
          ? 'unchanged'
          : 'update'
    prepared.push({ event, action })
  }

  const inserted = prepared.filter((entry) => entry.action === 'insert').length
  const updated = prepared.filter((entry) => entry.action === 'update').length
  const unchanged = prepared.filter((entry) => entry.action === 'unchanged').length

  if (!options.dryRun && (accountCreates.size > 0 || inserted + updated > 0)) {
    const recordedAt = new Date().toISOString()
    const write = db.transaction(() => {
      for (const [discordId, username] of accountCreates) {
        db.run(INSERT_UNLINKED_ACCOUNT, [discordId, username])
      }
      for (const entry of prepared) {
        if (entry.action === 'unchanged') {
          continue
        }
        const event = entry.event
        db.run(UPSERT_EVENT, [
          event.message_id,
          event.discord_id,
          event.event_type,
          event.event_at,
          event.username,
          event.source_format,
          recordedAt,
        ])
      }
    })
    write()
  }

  return {
    processed: events.length,
    inserted,
    updated,
    unchanged,
    accountsCreated,
    eventsLinked,
    eventsUnlinked,
    dryRun: options.dryRun,
  }
}

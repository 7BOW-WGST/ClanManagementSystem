import type { Database } from 'bun:sqlite'
import { toIsoTimestamp } from './db'

export type KickCategory = 'inactivity' | 'disciplinary'

export interface ParsedApelKickEvent {
  message_id: string
  discord_id: string
  event_at: string
  kick_category: KickCategory
  reason: string | null
  source_format: string
}

export interface ParsedApelEvents {
  events: ParsedApelKickEvent[]
  unresolvedCount: number
}

export interface ApelEventImportResult {
  processed: number
  inserted: number
  updated: number
  unchanged: number
  accountsCreated: number
  eventsLinked: number
  eventsUnlinked: number
  unresolvedSkipped: number
  dryRun: boolean
}

interface ExistingLifecycleRow {
  event_key: string
  message_id: string
  discord_id: string
  event_type: string
  event_at: string
  reason: string | null
  kick_category: string | null
  source_format: string
  source: string
}

interface PreparedEvent {
  event: ParsedApelKickEvent
  eventKey: string
  action: 'insert' | 'update' | 'unchanged'
}

const UPSERT_LIFECYCLE_EVENT = `
  INSERT INTO member_lifecycle_events (
    event_key, message_id, discord_id, event_type, event_at, reason, kick_category,
    source_format, source, recorded_at
  ) VALUES (?, ?, ?, 'kick', ?, ?, ?, ?, 'auto', ?)
  ON CONFLICT (event_key) DO UPDATE SET
    message_id = excluded.message_id,
    discord_id = excluded.discord_id,
    event_type = 'kick',
    event_at = excluded.event_at,
    reason = excluded.reason,
    kick_category = excluded.kick_category,
    source_format = excluded.source_format,
    source = 'auto',
    recorded_at = excluded.recorded_at
`

const INSERT_UNLINKED_ACCOUNT = `
  INSERT OR IGNORE INTO discord_accounts (
    discord_id, member_id, username, global_name, server_name, joined_at, in_latest_roster
  ) VALUES (?, NULL, NULL, NULL, NULL, NULL, 0)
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

function parseKickCategory(value: unknown, field: string): KickCategory {
  if (value === 'inactivity' || value === 'disciplinary') {
    return value
  }
  throw new Error(`${field} must be inactivity or disciplinary.`)
}

export function lifecycleEventKey(messageId: string, discordId: string): string {
  return `plac_apelowy:${messageId}:kick:${discordId}`
}

export function parseApelEvents(value: unknown): ParsedApelEvents {
  if (!isRecord(value)) {
    throw new Error('plac_apelowy events JSON must be an object.')
  }
  if (!Array.isArray(value.kick_events)) {
    throw new Error('plac_apelowy events JSON must contain a kick_events array.')
  }

  const events = value.kick_events.map((entry, index): ParsedApelKickEvent => {
    const label = `kick_events[${index}]`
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
    const eventAt = toIsoTimestamp(
      requiredString(entry.event_at, `${label}.event_at`),
      `${label}.event_at`,
    )
    if (eventAt === null) {
      throw new Error(`${label}.event_at is required.`)
    }

    return {
      message_id: messageId,
      discord_id: discordId,
      event_at: eventAt,
      kick_category: parseKickCategory(entry.kick_category, `${label}.kick_category`),
      reason: optionalString(entry.reason, `${label}.reason`),
      source_format: requiredString(entry.source_format, `${label}.source_format`),
    }
  })

  const seen = new Set<string>()
  for (const event of events) {
    const key = lifecycleEventKey(event.message_id, event.discord_id)
    if (seen.has(key)) {
      throw new Error(`Duplicate kick event in plac_apelowy JSON: ${key}`)
    }
    seen.add(key)
  }

  const unresolvedCount = Array.isArray(value.unresolved) ? value.unresolved.length : 0
  return { events, unresolvedCount }
}

function loadExistingAccounts(db: Database): Map<string, number | null> {
  const rows = db
    .query<{ discord_id: string; member_id: number | null }, []>(
      'SELECT discord_id, member_id FROM discord_accounts',
    )
    .all()
  return new Map(rows.map((row) => [row.discord_id, row.member_id]))
}

function loadExistingLifecycleEvents(db: Database): Map<string, ExistingLifecycleRow> {
  const rows = db
    .query<ExistingLifecycleRow, []>(
      `SELECT event_key, message_id, discord_id, event_type, event_at, reason,
              kick_category, source_format, source
       FROM member_lifecycle_events
       WHERE event_type = 'kick'`,
    )
    .all()
  return new Map(rows.map((row) => [row.event_key, row]))
}

function eventMatches(existing: ExistingLifecycleRow, incoming: ParsedApelKickEvent): boolean {
  return (
    existing.message_id === incoming.message_id &&
    existing.discord_id === incoming.discord_id &&
    existing.event_type === 'kick' &&
    existing.event_at === incoming.event_at &&
    existing.reason === incoming.reason &&
    existing.kick_category === incoming.kick_category &&
    existing.source_format === incoming.source_format &&
    existing.source === 'auto'
  )
}

export function importApelEvents(
  db: Database,
  value: unknown,
  options: { dryRun: boolean },
): ApelEventImportResult {
  const parsed = parseApelEvents(value)
  const accounts = loadExistingAccounts(db)
  const existingEvents = loadExistingLifecycleEvents(db)
  const accountCreates = new Set<string>()
  const prepared: PreparedEvent[] = []
  let eventsLinked = 0
  let eventsUnlinked = 0

  for (const event of parsed.events) {
    let memberId: number | null
    if (accounts.has(event.discord_id)) {
      memberId = accounts.get(event.discord_id) ?? null
    } else {
      memberId = null
      accounts.set(event.discord_id, null)
      accountCreates.add(event.discord_id)
    }
    if (memberId === null) {
      eventsUnlinked += 1
    } else {
      eventsLinked += 1
    }

    const eventKey = lifecycleEventKey(event.message_id, event.discord_id)
    const existing = existingEvents.get(eventKey)
    const action: PreparedEvent['action'] =
      existing === undefined
        ? 'insert'
        : eventMatches(existing, event)
          ? 'unchanged'
          : 'update'
    prepared.push({ event, eventKey, action })
  }

  const inserted = prepared.filter((entry) => entry.action === 'insert').length
  const updated = prepared.filter((entry) => entry.action === 'update').length
  const unchanged = prepared.filter((entry) => entry.action === 'unchanged').length

  if (!options.dryRun && (accountCreates.size > 0 || inserted + updated > 0)) {
    const recordedAt = new Date().toISOString()
    const write = db.transaction(() => {
      for (const discordId of accountCreates) {
        db.run(INSERT_UNLINKED_ACCOUNT, [discordId])
      }
      for (const entry of prepared) {
        if (entry.action === 'unchanged') {
          continue
        }
        const event = entry.event
        db.run(UPSERT_LIFECYCLE_EVENT, [
          entry.eventKey,
          event.message_id,
          event.discord_id,
          event.event_at,
          event.reason,
          event.kick_category,
          event.source_format,
          recordedAt,
        ])
      }
    })
    write()
  }

  return {
    processed: parsed.events.length,
    inserted,
    updated,
    unchanged,
    accountsCreated: accountCreates.size,
    eventsLinked,
    eventsUnlinked,
    unresolvedSkipped: parsed.unresolvedCount,
    dryRun: options.dryRun,
  }
}

import type { Database } from 'bun:sqlite'

export type DiscordStoredEventType = 'join' | 'leave' | 'ban'

export interface DiscordStoredEvent {
  message_id: string
  discord_id: string
  event_type: DiscordStoredEventType
  event_at: string
  username: string | null
  source_format: string
}

export interface MissingLeaveCandidate {
  discord_id: string
  username: string | null
  last_join_at: string
  next_event_type: DiscordStoredEventType | null
  next_event_at: string | null
  message_id: string
}

export interface AddMissingLeavesOptions {
  incidentAt: string
  sourceFormat: string
  dryRun: boolean
}

export interface AddMissingLeavesResult {
  incidentAt: string
  processedAccounts: number
  candidates: MissingLeaveCandidate[]
  existing: number
  inserted: number
  dryRun: boolean
}

const INSERT_SYNTHETIC_LEAVE = `
  INSERT OR IGNORE INTO discord_group_events (
    message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
  ) VALUES (?, ?, 'leave', ?, ?, ?, 'auto', ?)
`

function asEventType(value: string): DiscordStoredEventType {
  if (value === 'join' || value === 'leave' || value === 'ban') {
    return value
  }
  throw new Error(`Unexpected stored Discord event type: ${value}`)
}

export function syntheticLeaveMessageId(incidentAt: string, discordId: string): string {
  return `synthetic:security-breach:${incidentAt}:${discordId}`
}

export function addMissingLeaveEvents(
  db: Database,
  options: AddMissingLeavesOptions,
): AddMissingLeavesResult {
  const rows = db
    .query<DiscordStoredEvent, []>(
      `SELECT message_id, discord_id, event_type, event_at, username, source_format
       FROM discord_group_events
       ORDER BY discord_id ASC, event_at ASC, message_id ASC`,
    )
    .all()
    .map((row) => ({ ...row, event_type: asEventType(row.event_type) }))

  const byDiscordId = new Map<string, DiscordStoredEvent[]>()
  for (const row of rows) {
    const list = byDiscordId.get(row.discord_id) ?? []
    list.push(row)
    byDiscordId.set(row.discord_id, list)
  }

  const existingIds = new Set(rows.map((row) => row.message_id))
  const candidates: MissingLeaveCandidate[] = []
  let existing = 0

  for (const [discordId, list] of byDiscordId) {
    list.sort(
      (left, right) => left.event_at.localeCompare(right.event_at) || left.message_id.localeCompare(right.message_id),
    )

    let lastBeforeIndex = -1
    for (let index = 0; index < list.length; index += 1) {
      const event = list[index]
      if (event !== undefined && event.event_at <= options.incidentAt) {
        lastBeforeIndex = index
      }
    }
    if (lastBeforeIndex < 0) {
      continue
    }
    const lastBefore = list[lastBeforeIndex]
    if (lastBefore === undefined || lastBefore.event_type !== 'join') {
      continue
    }

    const nextEvent = list[lastBeforeIndex + 1] ?? null
    if (nextEvent !== null && (nextEvent.event_type === 'leave' || nextEvent.event_type === 'ban')) {
      continue
    }

    const messageId = syntheticLeaveMessageId(options.incidentAt, discordId)
    if (existingIds.has(messageId)) {
      existing += 1
      continue
    }

    candidates.push({
      discord_id: discordId,
      username: lastBefore.username ?? nextEvent?.username ?? null,
      last_join_at: lastBefore.event_at,
      next_event_type: nextEvent?.event_type ?? null,
      next_event_at: nextEvent?.event_at ?? null,
      message_id: messageId,
    })
  }

  let inserted = candidates.length
  if (!options.dryRun && candidates.length > 0) {
    const recordedAt = new Date().toISOString()
    const write = db.transaction(() => {
      let changes = 0
      for (const candidate of candidates) {
        const result = db.run(INSERT_SYNTHETIC_LEAVE, [
          candidate.message_id,
          candidate.discord_id,
          options.incidentAt,
          candidate.username,
          options.sourceFormat,
          recordedAt,
        ])
        changes += result.changes
      }
      return changes
    })
    inserted = write()
  }

  return {
    incidentAt: options.incidentAt,
    processedAccounts: byDiscordId.size,
    candidates,
    existing,
    inserted,
    dryRun: options.dryRun,
  }
}

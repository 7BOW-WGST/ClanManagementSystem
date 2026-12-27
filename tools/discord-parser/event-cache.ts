import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  ChannelEmbed,
  ChannelMessageInput,
  ChannelMessageRecord,
  DiscordEventSourceFormat,
  DiscordEventType,
  MessageClassification,
  MessageClassificationResult,
} from './events'

interface ChannelMessageRow {
  guild_id: string
  channel_id: string
  message_id: string
  author_id: string | null
  author_username: string | null
  author_global_name: string | null
  author_is_bot: number
  message_type: number
  content: string
  embeds_json: string
  message_at: string
  first_seen_at: string
  last_seen_at: string
  classification: string
  event_type: string | null
  source_format: string | null
  unparsed_reason: string | null
}

export interface ChannelSyncStateInput {
  guildId: string
  channelId: string
  guildName: string | null
  channelName: string | null
  oldestMessageId: string | null
  newestMessageId: string | null
  lastSyncedAt: string
  lastMode: 'full' | 'incremental'
}

export interface EventRunRecord {
  guildId: string
  channelId: string
  mode: 'full' | 'incremental'
  fetchedAt: string
  scannedCount: number
  eventCount: number
  unparsedCount: number
  otherCount: number
}

const CREATE_CHANNEL_MESSAGES = `
  CREATE TABLE IF NOT EXISTS channel_messages (
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    author_id TEXT,
    author_username TEXT,
    author_global_name TEXT,
    author_is_bot INTEGER NOT NULL DEFAULT 0,
    message_type INTEGER NOT NULL DEFAULT 0,
    content TEXT NOT NULL DEFAULT '',
    embeds_json TEXT NOT NULL DEFAULT '[]',
    message_at TEXT NOT NULL,
    raw_json TEXT NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    classification TEXT NOT NULL DEFAULT 'other',
    event_type TEXT,
    source_format TEXT,
    unparsed_reason TEXT,
    PRIMARY KEY (channel_id, message_id)
  )
`

const CREATE_CHANNEL_SYNC_STATE = `
  CREATE TABLE IF NOT EXISTS channel_sync_state (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    guild_name TEXT,
    channel_name TEXT,
    oldest_message_id TEXT,
    newest_message_id TEXT,
    last_synced_at TEXT NOT NULL,
    last_mode TEXT NOT NULL
  )
`

const CREATE_EVENT_RUNS = `
  CREATE TABLE IF NOT EXISTS event_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    scanned_count INTEGER NOT NULL,
    event_count INTEGER NOT NULL,
    unparsed_count INTEGER NOT NULL,
    other_count INTEGER NOT NULL
  )
`

const UPSERT_CHANNEL_MESSAGE = `
  INSERT INTO channel_messages (
    guild_id, channel_id, message_id, author_id, author_username, author_global_name,
    author_is_bot, message_type, content, embeds_json, message_at, raw_json,
    first_seen_at, last_seen_at, classification, event_type, source_format, unparsed_reason
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'other', NULL, NULL, NULL)
  ON CONFLICT (channel_id, message_id) DO UPDATE SET
    guild_id = excluded.guild_id,
    author_id = excluded.author_id,
    author_username = excluded.author_username,
    author_global_name = excluded.author_global_name,
    author_is_bot = excluded.author_is_bot,
    message_type = excluded.message_type,
    content = excluded.content,
    embeds_json = excluded.embeds_json,
    message_at = excluded.message_at,
    raw_json = excluded.raw_json,
    last_seen_at = excluded.last_seen_at
`

const UPDATE_CLASSIFICATION = `
  UPDATE channel_messages
  SET classification = ?, event_type = ?, source_format = ?, unparsed_reason = ?
  WHERE channel_id = ? AND message_id = ?
`

const UPSERT_SYNC_STATE = `
  INSERT INTO channel_sync_state (
    channel_id, guild_id, guild_name, channel_name, oldest_message_id, newest_message_id,
    last_synced_at, last_mode
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (channel_id) DO UPDATE SET
    guild_id = excluded.guild_id,
    guild_name = excluded.guild_name,
    channel_name = excluded.channel_name,
    oldest_message_id = excluded.oldest_message_id,
    newest_message_id = excluded.newest_message_id,
    last_synced_at = excluded.last_synced_at,
    last_mode = excluded.last_mode
`

const INSERT_RUN = `
  INSERT INTO event_runs (
    guild_id, channel_id, mode, fetched_at, scanned_count, event_count, unparsed_count, other_count
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`

function parseEmbeds(value: string): ChannelEmbed[] {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) {
      return []
    }
    const embeds: ChannelEmbed[] = []
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) {
        continue
      }
      const title = 'title' in entry && typeof entry.title === 'string' ? entry.title : null
      const description =
        'description' in entry && typeof entry.description === 'string' ? entry.description : null
      embeds.push({ title, description })
    }
    return embeds
  } catch {
    return []
  }
}

function asClassification(value: string): MessageClassification {
  if (
    value === 'join' ||
    value === 'leave' ||
    value === 'ban' ||
    value === 'other' ||
    value === 'unparsed'
  ) {
    return value
  }
  return 'other'
}

function asEventType(value: string | null): DiscordEventType | null {
  return value === 'join' || value === 'leave' || value === 'ban' || value === 'kick'
    ? value
    : null
}

function asSourceFormat(value: string | null): DiscordEventSourceFormat | null {
  return value === 'discord_system' ||
    value === 'carl_bot_plain' ||
    value === 'serverstats_embed' ||
    value === 'carl_bot_embed' ||
    value === 'plac_apelowy_kick'
    ? value
    : null
}

// Local cache for all channel messages and event sync state.
export class DiscordEventCache {
  private readonly db: Database

  constructor(path: string) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }

    this.db = new Database(path, { create: true })
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec(CREATE_CHANNEL_MESSAGES)
    this.db.exec(CREATE_CHANNEL_SYNC_STATE)
    this.db.exec(CREATE_EVENT_RUNS)
  }

  upsertMessages(
    guildId: string,
    channelId: string,
    messages: readonly ChannelMessageInput[],
    fetchedAt: string,
  ): number {
    const upsert = this.db.transaction((rows: readonly ChannelMessageInput[]) => {
      for (const row of rows) {
        this.db.run(UPSERT_CHANNEL_MESSAGE, [
          guildId,
          channelId,
          row.message_id,
          row.author_id,
          row.author_username,
          row.author_global_name,
          row.author_is_bot ? 1 : 0,
          row.message_type,
          row.content,
          JSON.stringify(row.embeds),
          row.message_at,
          row.raw_json,
          fetchedAt,
          fetchedAt,
        ])
      }
    })
    upsert(messages)
    return messages.length
  }

  updateClassifications(
    channelId: string,
    results: readonly MessageClassificationResult[],
  ): void {
    const update = this.db.transaction((rows: readonly MessageClassificationResult[]) => {
      for (const row of rows) {
        this.db.run(UPDATE_CLASSIFICATION, [
          row.classification,
          row.event_type,
          row.source_format,
          row.unparsed_reason,
          channelId,
          row.message_id,
        ])
      }
    })
    update(results)
  }

  getNewestMessageId(channelId: string): string | null {
    const row = this.db
      .query<{ message_id: string }, [string]>(
        `SELECT message_id
         FROM channel_messages
         WHERE channel_id = ?
         ORDER BY LENGTH(message_id) DESC, message_id DESC
         LIMIT 1`,
      )
      .get(channelId)
    return row?.message_id ?? null
  }

  listMessages(channelId: string): ChannelMessageRecord[] {
    const rows = this.db
      .query<ChannelMessageRow, [string]>(
        `SELECT guild_id, channel_id, message_id, author_id, author_username, author_global_name,
                author_is_bot, message_type, content, embeds_json, message_at, first_seen_at,
                last_seen_at, classification, event_type, source_format, unparsed_reason
         FROM channel_messages
         WHERE channel_id = ?
         ORDER BY LENGTH(message_id) ASC, message_id ASC`,
      )
      .all(channelId)

    return rows.map((row) => ({
      guild_id: row.guild_id,
      channel_id: row.channel_id,
      message_id: row.message_id,
      author_id: row.author_id,
      author_username: row.author_username,
      author_global_name: row.author_global_name,
      author_is_bot: row.author_is_bot === 1,
      message_type: row.message_type,
      content: row.content,
      embeds: parseEmbeds(row.embeds_json),
      message_at: row.message_at,
      first_seen_at: row.first_seen_at,
      last_seen_at: row.last_seen_at,
      classification: asClassification(row.classification),
      event_type: asEventType(row.event_type),
      source_format: asSourceFormat(row.source_format),
      unparsed_reason: row.unparsed_reason,
    }))
  }

  updateSyncState(state: ChannelSyncStateInput): void {
    this.db.run(UPSERT_SYNC_STATE, [
      state.channelId,
      state.guildId,
      state.guildName,
      state.channelName,
      state.oldestMessageId,
      state.newestMessageId,
      state.lastSyncedAt,
      state.lastMode,
    ])
  }

  recordRun(run: EventRunRecord): void {
    this.db.run(INSERT_RUN, [
      run.guildId,
      run.channelId,
      run.mode,
      run.fetchedAt,
      run.scannedCount,
      run.eventCount,
      run.unparsedCount,
      run.otherCount,
    ])
  }

  close(): void {
    this.db.close()
  }
}

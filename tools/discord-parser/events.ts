export type DiscordEventType = 'join' | 'leave' | 'ban' | 'kick'

export type DiscordEventSourceFormat =
  | 'discord_system'
  | 'carl_bot_plain'
  | 'serverstats_embed'
  | 'carl_bot_embed'
  | 'plac_apelowy_kick'

export type MessageClassification = DiscordEventType | 'other' | 'unparsed'

export interface ChannelEmbed {
  title: string | null
  description: string | null
}

export interface ChannelMessageLike {
  guild_id: string
  channel_id: string
  message_id: string
  author_id: string | null
  author_username: string | null
  author_global_name: string | null
  author_is_bot: boolean
  message_type: number
  content: string
  embeds: ChannelEmbed[]
  message_at: string
}

export interface ChannelMessageInput extends ChannelMessageLike {
  raw_json: string
}

export interface ChannelMessageRecord extends ChannelMessageLike {
  first_seen_at: string
  last_seen_at: string
  classification: MessageClassification
  event_type: DiscordEventType | null
  source_format: DiscordEventSourceFormat | null
  unparsed_reason: string | null
}

export interface MessageClassificationResult {
  message_id: string
  classification: MessageClassification
  event_type: DiscordEventType | null
  source_format: DiscordEventSourceFormat | null
  unparsed_reason: string | null
}

export interface DiscordEventRecord {
  message_id: string
  discord_id: string
  username: string | null
  type: DiscordEventType
  event_at: string
  source_format: DiscordEventSourceFormat
  author_is_bot: boolean
}

export interface UnparsedChannelMessage {
  message_id: string
  event_at: string
  author_id: string | null
  author_username: string | null
  author_is_bot: boolean
  message_type: number
  content: string
  embed_text: string
  reason: string
}

export interface ChannelAnalysisCounts {
  message_count: number
  event_count: number
  join_count: number
  leave_count: number
  ban_count: number
  other_count: number
  unparsed_count: number
  source_formats: Record<DiscordEventSourceFormat, number>
}

export interface ChannelAnalysis {
  classifications: MessageClassificationResult[]
  events: DiscordEventRecord[]
  unparsed: UnparsedChannelMessage[]
  counts: ChannelAnalysisCounts
}

export interface DiscordEventsMeta {
  guild_id: string
  guild_name: string
  channel_id: string
  channel_name: string
  fetched_at: string
  source: 'auto'
  message_count: number
  event_count: number
  join_count: number
  leave_count: number
  ban_count: number
  other_count: number
  unparsed_count: number
  source_formats: Record<DiscordEventSourceFormat, number>
  oldest_message_at: string | null
  newest_message_at: string | null
}

export interface DiscordEventsOutput {
  meta: DiscordEventsMeta
  events: DiscordEventRecord[]
  unparsed: UnparsedChannelMessage[]
}

const EMPTY_SOURCE_FORMATS: Record<DiscordEventSourceFormat, number> = {
  discord_system: 0,
  carl_bot_plain: 0,
  serverstats_embed: 0,
  carl_bot_embed: 0,
  plac_apelowy_kick: 0,
}

// Discord returns this generic snowflake for all deleted accounts.
const DELETED_USER_ID = '456226577798135808'

export function normalizeDiscordTimestamp(value: string, label = 'timestamp'): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ${label}: ${value}`)
  }
  return date.toISOString()
}

function nonEmpty(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null
  }
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

function compareSnowflakes(left: string, right: string): number {
  if (left.length !== right.length) {
    return left.length - right.length
  }
  return left < right ? -1 : left > right ? 1 : 0
}

function detectEventType(text: string): DiscordEventType | null {
  if (text.includes('dołączył do serwera') || text.includes('dołączyła do serwera')) {
    return 'join'
  }
  if (text.includes('wyszedł z serwera') || text.includes('wyszła z serwera')) {
    return 'leave'
  }
  if (text.includes('został zbanowany') || text.includes('została zbanowana')) {
    return 'ban'
  }
  return null
}

function extractMentionIds(texts: string[]): string[] {
  const ids = new Set<string>()
  for (const text of texts) {
    for (const match of text.matchAll(/<@!?(\d+)>/g)) {
      const id = match[1]
      if (id !== undefined) {
        ids.add(id)
      }
    }
  }
  return [...ids]
}

function extractEmbedUserIds(embeds: ChannelEmbed[]): string[] {
  const ids = new Set<string>()
  for (const embed of embeds) {
    const description = embed.description ?? ''
    for (const match of description.matchAll(/ID użytkownika:\s*\*\*(\d+)\*\*/g)) {
      const id = match[1]
      if (id !== undefined) {
        ids.add(id)
      }
    }
  }
  return [...ids]
}

function embedUsername(embeds: ChannelEmbed[]): string | null {
  for (const embed of embeds) {
    const title = nonEmpty(embed.title)
    if (title !== null) {
      return title
    }
  }
  return null
}

function embedText(embeds: ChannelEmbed[]): string {
  return embeds
    .map((embed) => [nonEmpty(embed.title), nonEmpty(embed.description)].filter((part) => part !== null).join(' — '))
    .filter((part) => part !== '')
    .join('\n')
}

function formatSource(message: ChannelMessageLike): DiscordEventSourceFormat {
  if (message.embeds.length === 0) {
    return 'carl_bot_plain'
  }
  if (nonEmpty(message.content) !== null) {
    return 'carl_bot_embed'
  }
  if ((message.author_username ?? '').toLowerCase() === 'serverstats') {
    return 'serverstats_embed'
  }
  return 'carl_bot_embed'
}

interface MessageOutcome {
  result: MessageClassificationResult
  event: DiscordEventRecord | null
  unparsed: UnparsedChannelMessage | null
}

function unparsedOutcome(message: ChannelMessageLike, reason: string): MessageOutcome {
  return {
    result: {
      message_id: message.message_id,
      classification: 'unparsed',
      event_type: null,
      source_format: null,
      unparsed_reason: reason,
    },
    event: null,
    unparsed: {
      message_id: message.message_id,
      event_at: message.message_at,
      author_id: message.author_id,
      author_username: message.author_username,
      author_is_bot: message.author_is_bot,
      message_type: message.message_type,
      content: message.content,
      embed_text: embedText(message.embeds),
      reason,
    },
  }
}

function otherOutcome(message: ChannelMessageLike): MessageOutcome {
  return {
    result: {
      message_id: message.message_id,
      classification: 'other',
      event_type: null,
      source_format: null,
      unparsed_reason: null,
    },
    event: null,
    unparsed: null,
  }
}

function eventOutcome(
  message: ChannelMessageLike,
  input: {
    discordId: string
    username: string | null
    type: DiscordEventType
    sourceFormat: DiscordEventSourceFormat
  },
): MessageOutcome {
  const event: DiscordEventRecord = {
    message_id: message.message_id,
    discord_id: input.discordId,
    username: input.username,
    type: input.type,
    event_at: message.message_at,
    source_format: input.sourceFormat,
    author_is_bot: message.author_is_bot,
  }
  return {
    result: {
      message_id: message.message_id,
      classification: input.type,
      event_type: input.type,
      source_format: input.sourceFormat,
      unparsed_reason: null,
    },
    event,
    unparsed: null,
  }
}

function classifyMessage(message: ChannelMessageLike): MessageOutcome {
  // Default Discord join notice: the message author is the joining user.
  if (message.message_type === 7) {
    const discordId = nonEmpty(message.author_id)
    if (discordId === null || !/^\d+$/.test(discordId)) {
      return unparsedOutcome(message, 'Discord system join message has no valid author ID.')
    }
    if (discordId === DELETED_USER_ID) {
      return unparsedOutcome(
        message,
        'Author is the Discord deleted-user placeholder; real user ID unavailable.',
      )
    }
    return eventOutcome(message, {
      discordId,
      username: nonEmpty(message.author_global_name) ?? nonEmpty(message.author_username),
      type: 'join',
      sourceFormat: 'discord_system',
    })
  }

  const texts = [message.content, ...message.embeds.map((embed) => embed.description ?? '')]
  const eventType = detectEventType(texts.join('\n'))
  if (eventType === null) {
    return otherOutcome(message)
  }

  const mentionIds = extractMentionIds(texts)
  const embedUserIds = extractEmbedUserIds(message.embeds)
  if (mentionIds.length > 1 || embedUserIds.length > 1) {
    return unparsedOutcome(message, 'Event message contains multiple user IDs.')
  }

  const mentionId = mentionIds[0] ?? null
  const embedUserId = embedUserIds[0] ?? null
  if (
    mentionId !== null &&
    mentionId !== DELETED_USER_ID &&
    embedUserId !== null &&
    mentionId !== embedUserId
  ) {
    return unparsedOutcome(
      message,
      `Mention user ID ${mentionId} does not match embed user ID ${embedUserId}.`,
    )
  }

  // The embed keeps the real ID even when the rendered mention fell back to Deleted User.
  const discordId = embedUserId ?? mentionId
  if (discordId === null) {
    return unparsedOutcome(message, 'Event message has no resolvable user ID.')
  }
  if (discordId === DELETED_USER_ID) {
    return unparsedOutcome(
      message,
      'Event mention uses the Discord deleted-user placeholder; real user ID unavailable.',
    )
  }

  return eventOutcome(message, {
    discordId,
    username: embedUsername(message.embeds),
    type: eventType,
    sourceFormat: formatSource(message),
  })
}

export function analyzeChannelMessages(messages: readonly ChannelMessageLike[]): ChannelAnalysis {
  const outcomes = messages.map(classifyMessage)
  const events = outcomes
    .map((outcome) => outcome.event)
    .filter((event): event is DiscordEventRecord => event !== null)
    .sort(
      (left, right) =>
        left.event_at.localeCompare(right.event_at) ||
        compareSnowflakes(left.message_id, right.message_id),
    )
  const unparsed = outcomes
    .map((outcome) => outcome.unparsed)
    .filter((entry): entry is UnparsedChannelMessage => entry !== null)
    .sort(
      (left, right) =>
        left.event_at.localeCompare(right.event_at) ||
        compareSnowflakes(left.message_id, right.message_id),
    )

  const sourceFormats: Record<DiscordEventSourceFormat, number> = { ...EMPTY_SOURCE_FORMATS }
  const counts: ChannelAnalysisCounts = {
    message_count: messages.length,
    event_count: events.length,
    join_count: 0,
    leave_count: 0,
    ban_count: 0,
    other_count: 0,
    unparsed_count: unparsed.length,
    source_formats: sourceFormats,
  }

  for (const outcome of outcomes) {
    switch (outcome.result.classification) {
      case 'join':
        counts.join_count += 1
        break
      case 'leave':
        counts.leave_count += 1
        break
      case 'ban':
        counts.ban_count += 1
        break
      case 'other':
        counts.other_count += 1
        break
      case 'unparsed':
        break
    }
    if (outcome.result.source_format !== null) {
      sourceFormats[outcome.result.source_format] += 1
    }
  }

  return {
    classifications: outcomes.map((outcome) => outcome.result),
    events,
    unparsed,
    counts,
  }
}

export function buildDiscordEventsOutput(input: {
  guildId: string
  guildName: string
  channelId: string
  channelName: string
  fetchedAt: string
  messages: readonly ChannelMessageLike[]
  analysis: ChannelAnalysis
}): DiscordEventsOutput {
  let oldest: string | null = null
  let newest: string | null = null
  for (const message of input.messages) {
    if (oldest === null || message.message_at < oldest) {
      oldest = message.message_at
    }
    if (newest === null || message.message_at > newest) {
      newest = message.message_at
    }
  }

  const counts = input.analysis.counts
  return {
    meta: {
      guild_id: input.guildId,
      guild_name: input.guildName,
      channel_id: input.channelId,
      channel_name: input.channelName,
      fetched_at: input.fetchedAt,
      source: 'auto',
      message_count: counts.message_count,
      event_count: counts.event_count,
      join_count: counts.join_count,
      leave_count: counts.leave_count,
      ban_count: counts.ban_count,
      other_count: counts.other_count,
      unparsed_count: counts.unparsed_count,
      source_formats: { ...counts.source_formats },
      oldest_message_at: oldest,
      newest_message_at: newest,
    },
    events: input.analysis.events,
    unparsed: input.analysis.unparsed,
  }
}

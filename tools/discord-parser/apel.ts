import type {
  ChannelMessageLike,
  DiscordEventSourceFormat,
  DiscordEventType,
  MessageClassification,
  MessageClassificationResult,
} from './events'

export type KickCategory = 'inactivity' | 'disciplinary'

export interface ApelKickEvent {
  message_id: string
  discord_id: string
  username: string | null
  event_at: string
  kick_category: KickCategory
  reason: string | null
  source_format: 'plac_apelowy_kick'
}

export interface ApelUnresolvedKick {
  message_id: string
  event_at: string
  kick_category: KickCategory
  reason: string | null
  raw_text: string
  unresolved_reason: 'no_user_id' | 'deleted_user_placeholder'
  mentioned_ids: string[]
}

export interface ApelAnalysisCounts {
  message_count: number
  kick_event_count: number
  kick_message_count: number
  inactivity_kick_count: number
  disciplinary_kick_count: number
  other_count: number
  unparsed_message_count: number
  unresolved_entry_count: number
}

export interface ApelAnalysis {
  classifications: MessageClassificationResult[]
  kick_events: ApelKickEvent[]
  unresolved: ApelUnresolvedKick[]
  counts: ApelAnalysisCounts
}

export interface DiscordApelEventsMeta {
  guild_id: string
  guild_name: string
  channel_id: string
  channel_name: string
  fetched_at: string
  source: 'auto'
  message_count: number
  kick_event_count: number
  kick_message_count: number
  inactivity_kick_count: number
  disciplinary_kick_count: number
  other_count: number
  unparsed_message_count: number
  unresolved_count: number
  oldest_message_at: string | null
  newest_message_at: string | null
}

export interface DiscordApelEventsOutput {
  meta: DiscordApelEventsMeta
  kick_events: ApelKickEvent[]
  unresolved: ApelUnresolvedKick[]
}

const DELETED_USER_ID = '456226577798135808'
const SOURCE_FORMAT: 'plac_apelowy_kick' = 'plac_apelowy_kick'

const ACTIVE_KICK_PATTERN =
  /(?:zostaje|zostają|zostaja|zostaną|zostana|został|została|zostali)\s+wyrzuc(?:ony|ona|one|eni)\b/iu
const BLACKLIST_KICK_PATTERN =
  /\bzostaje\s+(?:dodatkowo\s+)?dodan(?:y|a|i)\s+do\s+czarnej\s+listy\b/iu

const DISCIPLINARY_KEYWORDS = [
  'toksycz',
  'troll',
  'obra',
  'wulg',
  'agres',
  'wyzyw',
  'młyn',
  'mlyn',
  'teamkill',
  'zdrad',
  'kłam',
  'klam',
  'przeciąg',
  'przeciag',
  'czarnej listy',
  'czarna lista',
  'czarną listę',
  'współprac',
  'wspolprac',
  'okłam',
  'oklam',
  'cheat',
  'wyniesien',
  'dyplomac',
  'zachowan',
  'innego dywizjonu',
  'innym dywizjon',
  'inny dywizjon',
  'swojego dywizjonu',
  'odejści',
  'odejsci',
  'wyciąganie informacji',
  'wyciaganie informacji',
  'przepustk',
  'głupot',
  'glupot',
  'młynu',
  'mlyn',
]

const INACTIVITY_KEYWORDS = [
  'aktywn',
  'nieaktyw',
  'zainteresowani',
  'elewa',
  'punkt',
  'kontakt',
  'nieobecn',
  'umowy wbicia',
  'wymogu wyjścia',
  'wymogu wyjscia',
]

interface ClauseMatch {
  index: number
  text: string
  category: KickCategory
}

function classifyKickCategory(text: string): KickCategory {
  const lower = text.toLocaleLowerCase('pl')
  if (DISCIPLINARY_KEYWORDS.some((keyword) => lower.includes(keyword))) {
    return 'disciplinary'
  }
  if (INACTIVITY_KEYWORDS.some((keyword) => lower.includes(keyword))) {
    return 'inactivity'
  }
  return 'disciplinary'
}

function compareSnowflakes(left: string, right: string): number {
  if (left.length !== right.length) {
    return left.length - right.length
  }
  return left < right ? -1 : left > right ? 1 : 0
}

function splitClauses(content: string): string[] {
  const clauses: string[] = []
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim()
    line = line.replace(/^>\s*/u, '').trim()
    if (line === '') {
      continue
    }
    const parts = line.split(
      /(?<=[.!?])\s+(?=\*{0,2}(?:<@|[-•*]|\p{Lu}))/u,
    )
    for (const part of parts) {
      const trimmed = part.trim()
      if (trimmed !== '') {
        clauses.push(trimmed)
      }
    }
  }
  return clauses
}

function extractMentionsBefore(clause: string, endIndex: number): string[] {
  const prefix = clause.slice(0, endIndex)
  const ids: string[] = []
  const seen = new Set<string>()
  for (const match of prefix.matchAll(/<@!?(\d+)>/g)) {
    const id = match[1]
    if (id !== undefined && !seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  return ids
}

function cleanReason(rest: string): string | null {
  let value = rest.trim()
  value = value.replace(/^[.\-–—:\s]+/u, '').trim()
  value = value.replace(
    /^(?:z\s+(?:całej\s+)?(?:7\s+)?(?:brygady|dywizjonu|grupy)\b|brygady\b)\s*/iu,
    '',
  )
  value = value.replace(/[.\s]+$/u, '')
  return value === '' ? null : value
}

function findKickMatches(clause: string): ClauseMatch[] {
  const matches: ClauseMatch[] = []
  const active = ACTIVE_KICK_PATTERN.exec(clause)
  if (active !== null) {
    const matchEnd = active.index + active[0].length
    matches.push({
      index: active.index,
      text: clause,
      category: classifyKickCategory(clause.slice(matchEnd)),
    })
  }
  const blacklist = BLACKLIST_KICK_PATTERN.exec(clause)
  if (blacklist !== null) {
    const existing = matches[0]
    if (existing === undefined) {
      matches.push({ index: blacklist.index, text: clause, category: 'disciplinary' })
    } else {
      existing.category = 'disciplinary'
    }
  }
  return matches
}

interface MessageOutcome {
  classification: MessageClassificationResult
  events: ApelKickEvent[]
  unresolved: ApelUnresolvedKick[]
}

function classifyMessage(message: ChannelMessageLike): MessageOutcome {
  const events: ApelKickEvent[] = []
  const unresolved: ApelUnresolvedKick[] = []

  if (message.message_type === 0) {
    for (const clause of splitClauses(message.content)) {
      if (!clause.toLocaleLowerCase('pl').includes('wyrzuc')) {
        continue
      }
      const matches = findKickMatches(clause)
      for (const match of matches) {
        const mentionStart = match.index
        const mentions = extractMentionsBefore(clause, mentionStart)
        const active = ACTIVE_KICK_PATTERN.exec(clause)
        const blacklist = BLACKLIST_KICK_PATTERN.exec(clause)
        const reasonStart =
          active !== null
            ? active.index + active[0].length
            : blacklist !== null
              ? blacklist.index + blacklist[0].length
              : match.index
        const reason = cleanReason(clause.slice(reasonStart))

        if (mentions.length === 0) {
          unresolved.push({
            message_id: message.message_id,
            event_at: message.message_at,
            kick_category: match.category,
            reason,
            raw_text: clause,
            unresolved_reason: 'no_user_id',
            mentioned_ids: [],
          })
          continue
        }

        for (const discordId of mentions) {
          if (discordId === DELETED_USER_ID) {
            unresolved.push({
              message_id: message.message_id,
              event_at: message.message_at,
              kick_category: match.category,
              reason,
              raw_text: clause,
              unresolved_reason: 'deleted_user_placeholder',
              mentioned_ids: [discordId],
            })
            continue
          }
          events.push({
            message_id: message.message_id,
            discord_id: discordId,
            username: null,
            event_at: message.message_at,
            kick_category: match.category,
            reason,
            source_format: SOURCE_FORMAT,
          })
        }
      }
    }
  }

  let classification: MessageClassification
  let sourceFormat: DiscordEventSourceFormat | null = null
  let eventType: DiscordEventType | null = null
  let unparsedReason: string | null = null
  if (events.length > 0) {
    classification = 'kick'
    sourceFormat = SOURCE_FORMAT
    eventType = 'kick'
  } else if (unresolved.length > 0) {
    classification = 'unparsed'
    sourceFormat = SOURCE_FORMAT
    unparsedReason = unresolved[0]?.unresolved_reason ?? 'no_user_id'
  } else {
    classification = 'other'
  }

  return {
    classification: {
      message_id: message.message_id,
      classification,
      event_type: eventType,
      source_format: sourceFormat,
      unparsed_reason: unparsedReason,
    },
    events,
    unresolved,
  }
}

export function analyzeApelMessages(messages: readonly ChannelMessageLike[]): ApelAnalysis {
  const outcomes = messages.map(classifyMessage)
  const kickEvents = outcomes
    .flatMap((outcome) => outcome.events)
    .sort(
      (left, right) =>
        left.event_at.localeCompare(right.event_at) ||
        compareSnowflakes(left.message_id, right.message_id) ||
        compareSnowflakes(left.discord_id, right.discord_id),
    )
  const unresolved = outcomes
    .flatMap((outcome) => outcome.unresolved)
    .sort(
      (left, right) =>
        left.event_at.localeCompare(right.event_at) ||
        compareSnowflakes(left.message_id, right.message_id),
    )

  const counts: ApelAnalysisCounts = {
    message_count: messages.length,
    kick_event_count: kickEvents.length,
    kick_message_count: outcomes.filter((outcome) => outcome.classification.classification === 'kick').length,
    inactivity_kick_count: kickEvents.filter((event) => event.kick_category === 'inactivity').length,
    disciplinary_kick_count: kickEvents.filter((event) => event.kick_category === 'disciplinary').length,
    other_count: outcomes.filter((outcome) => outcome.classification.classification === 'other').length,
    unparsed_message_count: outcomes.filter(
      (outcome) => outcome.classification.classification === 'unparsed',
    ).length,
    unresolved_entry_count: unresolved.length,
  }

  return {
    classifications: outcomes.map((outcome) => outcome.classification),
    kick_events: kickEvents,
    unresolved,
    counts,
  }
}

export function buildDiscordApelEventsOutput(input: {
  guildId: string
  guildName: string
  channelId: string
  channelName: string
  fetchedAt: string
  messages: readonly ChannelMessageLike[]
  analysis: ApelAnalysis
}): DiscordApelEventsOutput {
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
      kick_event_count: counts.kick_event_count,
      kick_message_count: counts.kick_message_count,
      inactivity_kick_count: counts.inactivity_kick_count,
      disciplinary_kick_count: counts.disciplinary_kick_count,
      other_count: counts.other_count,
      unparsed_message_count: counts.unparsed_message_count,
      unresolved_count: counts.unresolved_entry_count,
      oldest_message_at: oldest,
      newest_message_at: newest,
    },
    kick_events: input.analysis.kick_events,
    unresolved: input.analysis.unresolved,
  }
}

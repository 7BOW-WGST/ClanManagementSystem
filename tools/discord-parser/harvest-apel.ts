import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { APIMessage } from 'discord-api-types/v10'
import { analyzeApelMessages, buildDiscordApelEventsOutput } from './apel'
import { loadApelConfig } from './config'
import { DiscordSource } from './discord'
import { DiscordEventCache } from './event-cache'
import { normalizeDiscordTimestamp, type ChannelMessageInput } from './events'

interface CliOptions {
  full: boolean
  limit?: number
  since?: string
  channel?: string
  output?: string
  help: boolean
}

const HELP = `Usage: bun run harvest-apel [options]

Fetch the plac_apelowy channel, cache all raw messages, and write parsed kick events.

Options:
  --full              Rescan the full channel history (ignore the incremental cursor)
  --limit <n>         Fetch at most n messages (smoke testing)
  --since <iso-date>  Fetch messages at or after this date/time
  --channel <id>      Override DISCORD_APEL_CHANNEL_ID
  --output <path>     Override the output JSON path
  -h, --help          Show this help
`

function positiveInteger(raw: string | undefined, flag: string): number {
  if (raw === undefined) {
    throw new Error(`${flag} requires a value.`)
  }
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${flag} must be a positive integer.`)
  }
  return value
}

function parseSince(raw: string | undefined): string {
  if (raw === undefined) {
    throw new Error('--since requires a value.')
  }
  return normalizeDiscordTimestamp(raw, '--since value')
}

function parseCli(argv: string[]): CliOptions {
  const options: CliOptions = { full: false, help: false }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
      case '--full':
        options.full = true
        break
      case '--limit':
        index += 1
        options.limit = positiveInteger(argv[index], '--limit')
        break
      case '--since':
        index += 1
        options.since = parseSince(argv[index])
        break
      case '--channel':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--channel requires a value.')
        }
        options.channel = argv[index]
        break
      case '--output':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--output requires a value.')
        }
        options.output = argv[index]
        break
      case '-h':
      case '--help':
        options.help = true
        break
      default:
        throw new Error(`Unknown argument: ${argument ?? ''}`)
    }
  }

  return options
}

function hasStatus(value: unknown): value is { status: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    typeof value.status === 'number'
  )
}

function formatError(error: unknown): string {
  if (hasStatus(error)) {
    if (error.status === 401) {
      return 'Discord rejected the bot token (401). Check DISCORD_BOT_TOKEN.'
    }
    if (error.status === 403) {
      return [
        'Discord returned 403 (Forbidden).',
        'Ensure the bot has View Channel and Read Message History for plac_apelowy.',
      ].join(' ')
    }
    if (error.status === 404) {
      return [
        'Discord returned 404.',
        'Check DISCORD_APEL_CHANNEL_ID, DISCORD_GUILD_ID, and that the bot is in the guild.',
      ].join(' ')
    }
    const message = error instanceof Error ? error.message : 'Discord request failed.'
    return `Discord request failed (${error.status}): ${message}`
  }

  if (error instanceof Error) {
    return error.message
  }
  return String(error)
}

function compareSnowflakes(left: string, right: string): number {
  if (left.length !== right.length) {
    return left.length - right.length
  }
  return left < right ? -1 : left > right ? 1 : 0
}

function toMessageInput(
  guildId: string,
  channelId: string,
  message: APIMessage,
): ChannelMessageInput {
  const embeds = (message.embeds ?? []).map((embed) => ({
    title: typeof embed.title === 'string' ? embed.title : null,
    description: typeof embed.description === 'string' ? embed.description : null,
  }))
  const author = message.author
  return {
    guild_id: guildId,
    channel_id: channelId,
    message_id: message.id,
    author_id: typeof author?.id === 'string' ? author.id : null,
    author_username: typeof author?.username === 'string' ? author.username : null,
    author_global_name:
      typeof author?.global_name === 'string' ? author.global_name : null,
    author_is_bot: author?.bot === true,
    message_type: message.type,
    content: typeof message.content === 'string' ? message.content : '',
    embeds,
    message_at: normalizeDiscordTimestamp(message.timestamp, `messages[${message.id}].timestamp`),
    raw_json: JSON.stringify(message),
  }
}

function channelName(channel: unknown): string | null {
  if (typeof channel !== 'object' || channel === null) {
    return null
  }
  if ('name' in channel && typeof channel.name === 'string') {
    return channel.name
  }
  return null
}

function channelGuildId(channel: unknown): string | null {
  if (typeof channel !== 'object' || channel === null) {
    return null
  }
  if ('guild_id' in channel && typeof channel.guild_id === 'string') {
    return channel.guild_id
  }
  return null
}

async function main(): Promise<void> {
  const cli = parseCli(Bun.argv.slice(2))
  if (cli.help) {
    console.log(HELP)
    return
  }

  const config = await loadApelConfig()
  const channelId = cli.channel === undefined ? config.channelId : cli.channel
  if (!/^\d{17,20}$/.test(channelId)) {
    throw new Error('Channel ID must be a Discord snowflake (17-20 digits).')
  }
  const outputPath =
    cli.output === undefined ? config.apelOutputPath : resolve(process.cwd(), cli.output)
  mkdirSync(dirname(outputPath), { recursive: true })

  const cache = new DiscordEventCache(config.cachePath)
  try {
    const source = new DiscordSource({
      token: config.botToken,
      apiVersion: config.apiVersion,
      pageSize: 100,
    })
    const [guild, channel] = await Promise.all([
      source.fetchGuild(config.guildId),
      source.fetchChannel(channelId),
    ])
    const resolvedGuildId = channelGuildId(channel)
    if (resolvedGuildId !== null && resolvedGuildId !== config.guildId) {
      throw new Error(
        `Channel ${channelId} belongs to guild ${resolvedGuildId}, expected ${config.guildId}.`,
      )
    }

    const cursor = cli.full || cli.since !== undefined ? null : cache.getNewestMessageId(channelId)
    const fetched: ChannelMessageInput[] = []
    let before: string | undefined

    while (true) {
      const remaining = cli.limit === undefined ? 100 : cli.limit - fetched.length
      if (remaining <= 0) {
        break
      }
      const limit = Math.min(100, remaining)
      const page = await source.fetchChannelMessages(channelId, { before, limit })
      if (page.length === 0) {
        break
      }

      let reachedBoundary = false
      for (const raw of page) {
        const message = toMessageInput(config.guildId, channelId, raw)
        if (cli.since !== undefined && message.message_at < cli.since) {
          reachedBoundary = true
          break
        }
        if (cursor !== null && compareSnowflakes(message.message_id, cursor) <= 0) {
          reachedBoundary = true
          break
        }
        fetched.push(message)
      }

      if (reachedBoundary || page.length < limit) {
        break
      }
      const last = page[page.length - 1]
      if (last === undefined) {
        break
      }
      before = last.id
    }

    const fetchedAt = new Date().toISOString()
    cache.upsertMessages(config.guildId, channelId, fetched, fetchedAt)
    const messages = cache.listMessages(channelId)
    const analysis = analyzeApelMessages(messages)
    cache.updateClassifications(channelId, analysis.classifications)

    const oldest = messages[0]?.message_id ?? null
    const newest = messages[messages.length - 1]?.message_id ?? null
    const mode: 'full' | 'incremental' = cli.full || cli.since !== undefined ? 'full' : 'incremental'
    const apelChannelName = channelName(channel)
    cache.updateSyncState({
      guildId: config.guildId,
      channelId,
      guildName: guild.name,
      channelName: apelChannelName,
      oldestMessageId: oldest,
      newestMessageId: newest,
      lastSyncedAt: fetchedAt,
      lastMode: mode,
    })
    cache.recordRun({
      guildId: config.guildId,
      channelId,
      mode,
      fetchedAt,
      scannedCount: fetched.length,
      eventCount: analysis.counts.kick_event_count,
      unparsedCount: analysis.counts.unresolved_entry_count,
      otherCount: analysis.counts.other_count,
    })

    const output = buildDiscordApelEventsOutput({
      guildId: config.guildId,
      guildName: guild.name,
      channelId,
      channelName: apelChannelName ?? channelId,
      fetchedAt,
      messages,
      analysis,
    })
    await Bun.write(outputPath, `${JSON.stringify(output, null, 2)}\n`)

    console.log(`plac_apelowy membership events written to ${outputPath}`)
    console.log(
      `fetched=${fetched.length} cached=${messages.length} kicks=${analysis.counts.kick_event_count} ` +
        `inactivity=${analysis.counts.inactivity_kick_count} ` +
        `disciplinary=${analysis.counts.disciplinary_kick_count} ` +
        `unresolved=${analysis.counts.unresolved_entry_count} ` +
        `kick_messages=${analysis.counts.kick_message_count} ` +
        `other=${analysis.counts.other_count} unparsed_messages=${analysis.counts.unparsed_message_count}`,
    )
  } finally {
    cache.close()
  }
}

main().catch((error: unknown) => {
  console.error(formatError(error))
  process.exitCode = 1
})

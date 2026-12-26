import { describe, expect, test } from 'bun:test'
import {
  analyzeChannelMessages,
  buildDiscordEventsOutput,
  normalizeDiscordTimestamp,
  type ChannelMessageLike,
} from './events'

const GUILD_ID = '100000000000000001'
const CHANNEL_ID = '200000000000000002'

function message(
  input: Partial<ChannelMessageLike> & Pick<ChannelMessageLike, 'message_id' | 'message_at'>,
): ChannelMessageLike {
  return {
    guild_id: GUILD_ID,
    channel_id: CHANNEL_ID,
    author_id: '235148962103951360',
    author_username: 'Carl-bot',
    author_global_name: null,
    author_is_bot: true,
    message_type: 0,
    content: '',
    embeds: [],
    ...input,
  }
}

describe('normalizeDiscordTimestamp', () => {
  test('normalizes Discord timestamps to UTC ISO strings', () => {
    expect(normalizeDiscordTimestamp('2026-12-25T15:51:33.069000+00:00')).toBe(
      '2026-12-25T15:51:33.069Z',
    )
    expect(() => normalizeDiscordTimestamp('not-a-date')).toThrow('Invalid timestamp')
  })
})

describe('analyzeChannelMessages', () => {
  test('parses Discord default system join messages', () => {
    const analysis = analyzeChannelMessages([
      message({
        message_id: '1',
        message_at: '2018-12-22T20:23:30.301Z',
        message_type: 7,
        author_id: '521779530105618432',
        author_username: 'marhevka',
        author_global_name: 'Marhevka',
        author_is_bot: false,
      }),
    ])

    expect(analysis.events).toEqual([
      {
        message_id: '1',
        discord_id: '521779530105618432',
        username: 'Marhevka',
        type: 'join',
        event_at: '2018-12-22T20:23:30.301Z',
        source_format: 'discord_system',
        author_is_bot: false,
      },
    ])
    expect(analysis.counts).toMatchObject({
      message_count: 1,
      event_count: 1,
      join_count: 1,
      leave_count: 0,
      ban_count: 0,
      other_count: 0,
      unparsed_count: 0,
    })
    expect(analysis.counts.source_formats.discord_system).toBe(1)
  })

  test('parses Carl-bot plain text joins, leaves, and bans', () => {
    const analysis = analyzeChannelMessages([
      message({
        message_id: '10',
        message_at: '2020-08-22T10:00:00.000Z',
        content: '🟢 <@705410734829600788> dołączył do serwera.',
      }),
      message({
        message_id: '11',
        message_at: '2020-08-22T11:00:00.000Z',
        content: '🔴 <@705410734829600788> wyszedł z serwera.',
      }),
      message({
        message_id: '12',
        message_at: '2020-08-22T12:00:00.000Z',
        content: '🚫 <@705410734829600788> został zbanowany na serwerze.',
      }),
    ])

    expect(analysis.events.map((event) => [event.type, event.discord_id, event.source_format])).toEqual([
      ['join', '705410734829600788', 'carl_bot_plain'],
      ['leave', '705410734829600788', 'carl_bot_plain'],
      ['ban', '705410734829600788', 'carl_bot_plain'],
    ])
    expect(analysis.events[0]?.username).toBeNull()
    expect(analysis.counts).toMatchObject({
      event_count: 3,
      join_count: 1,
      leave_count: 1,
      ban_count: 1,
      unparsed_count: 0,
    })
    expect(analysis.counts.source_formats.carl_bot_plain).toBe(3)
  })

  test('parses ServerStats embed events with legacy discriminator titles', () => {
    const analysis = analyzeChannelMessages([
      message({
        message_id: '20',
        message_at: '2021-10-19T16:57:00.000Z',
        author_id: '458276816071950337',
        author_username: 'ServerStats',
        embeds: [
          {
            title: 'WOJTECH885#2259',
            description:
              '<@705410734829600788> dołączył do serwera\n\nData założenia konta: **30.04.2020 15:30**\nID użytkownika: **705410734829600788**',
          },
        ],
      }),
      message({
        message_id: '21',
        message_at: '2021-10-19T17:00:00.000Z',
        author_id: '458276816071950337',
        author_username: 'ServerStats',
        embeds: [
          {
            title: 'WOJTECH885#2259',
            description:
              '<@705410734829600788> wyszedł z serwera\n\nData dołączenia: **19.10.2021 18:55**\nID użytkownika: **705410734829600788**',
          },
        ],
      }),
    ])

    expect(analysis.events).toEqual([
      {
        message_id: '20',
        discord_id: '705410734829600788',
        username: 'WOJTECH885#2259',
        type: 'join',
        event_at: '2021-10-19T16:57:00.000Z',
        source_format: 'serverstats_embed',
        author_is_bot: true,
      },
      {
        message_id: '21',
        discord_id: '705410734829600788',
        username: 'WOJTECH885#2259',
        type: 'leave',
        event_at: '2021-10-19T17:00:00.000Z',
        source_format: 'serverstats_embed',
        author_is_bot: true,
      },
    ])
    expect(analysis.counts.source_formats.serverstats_embed).toBe(2)
  })

  test('parses current Carl-bot embeds and transition ban embeds', () => {
    const analysis = analyzeChannelMessages([
      message({
        message_id: '30',
        message_at: '2021-10-27T10:00:00.000Z',
        content: '🟢 <@551342356667039744> dołączył do serwera.',
        embeds: [
          {
            title: 'massimo_marmoulade',
            description:
              '⠀\nData założenia konta: **2.03.2019 9:57**\nID użytkownika: **551342356667039744**',
          },
        ],
      }),
      message({
        message_id: '31',
        message_at: '2021-10-27T11:00:00.000Z',
        content: '🔴 <@551342356667039744> wyszedł z serwera.',
        embeds: [
          {
            title: 'massimo_marmoulade',
            description:
              '⠀\nData dołączenia: **25.12.2026 9:05**\nID użytkownika: **551342356667039744**',
          },
        ],
      }),
      message({
        message_id: '32',
        message_at: '2021-10-27T12:00:00.000Z',
        content: '⛔ <@706553472459341894> został zbanowany.',
        embeds: [
          {
            title: '_majster_78',
            description: '⠀\n⠀\nID użytkownika: **706553472459341894**',
          },
        ],
      }),
      message({
        message_id: '33',
        message_at: '2021-10-19T16:55:41.461Z',
        content: '',
        embeds: [
          {
            title: 'legacy-ban',
            description: '⠀\n<@706553472459341894> został zbanowany\n\nID użytkownika: **706553472459341894**',
          },
        ],
      }),
      message({
        message_id: '34',
        message_at: '2021-10-30T10:00:00.000Z',
        content: '🟢 <@456226577798135808> dołączył do serwera.',
        embeds: [
          {
            title: 'deleted-mention',
            description:
              '⠀\nData założenia konta: **24.01.2020 22:27**\nID użytkownika: **670394307165028362**',
          },
        ],
      }),
    ])

    expect(analysis.events.map((event) => [event.message_id, event.type, event.source_format, event.discord_id])).toEqual([
      ['33', 'ban', 'carl_bot_embed', '706553472459341894'],
      ['30', 'join', 'carl_bot_embed', '551342356667039744'],
      ['31', 'leave', 'carl_bot_embed', '551342356667039744'],
      ['32', 'ban', 'carl_bot_embed', '706553472459341894'],
      ['34', 'join', 'carl_bot_embed', '670394307165028362'],
    ])
    expect(analysis.events[1]?.username).toBe('massimo_marmoulade')
    expect(analysis.counts.source_formats.carl_bot_embed).toBe(5)
  })

  test('flags unparsed event messages and keeps chatter as other', () => {
    const analysis = analyzeChannelMessages([
      message({
        message_id: '40',
        message_at: '2021-09-05T10:00:00.000Z',
        content: '🔴 @PolskiMinistrant wyszedł z serwera.',
      }),
      message({
        message_id: '41',
        message_at: '2021-09-05T11:00:00.000Z',
        content: '🟢 <@111111111111111111> dołączył do serwera.',
        embeds: [
          {
            title: 'mismatch',
            description: 'ID użytkownika: **222222222222222222**',
          },
        ],
      }),
      message({
        message_id: '42',
        message_at: '2021-09-05T12:00:00.000Z',
        author_id: '500000000000000001',
        author_username: 'member',
        author_is_bot: false,
        content: 'hej, witam wszystkich',
      }),
      message({
        message_id: '43',
        message_at: '2021-09-05T13:00:00.000Z',
        author_username: 'Carl-bot',
        content: 'Od teraz tak będą wyglądały wiadomości dołączania, odchodzenia i banowania:',
      }),
      message({
        message_id: '44',
        message_at: '2018-12-23T12:50:06.997Z',
        message_type: 7,
        author_id: '456226577798135808',
        author_username: 'Deleted User',
        author_is_bot: false,
      }),
      message({
        message_id: '45',
        message_at: '2021-09-05T14:00:00.000Z',
        content: '🔴 <@456226577798135808> wyszedł z serwera.',
      }),
    ])

    expect(analysis.events).toEqual([])
    expect(analysis.unparsed.map((entry) => [entry.message_id, entry.reason])).toEqual([
      ['44', 'Author is the Discord deleted-user placeholder; real user ID unavailable.'],
      ['40', 'Event message has no resolvable user ID.'],
      [
        '41',
        'Mention user ID 111111111111111111 does not match embed user ID 222222222222222222.',
      ],
      [
        '45',
        'Event mention uses the Discord deleted-user placeholder; real user ID unavailable.',
      ],
    ])
    expect(analysis.counts).toMatchObject({
      message_count: 6,
      event_count: 0,
      other_count: 2,
      unparsed_count: 4,
    })
  })
})

describe('buildDiscordEventsOutput', () => {
  test('includes counts, formats, and timestamp coverage', () => {
    const messages = [
      message({
        message_id: '1',
        message_at: '2020-01-01T00:00:00.000Z',
        content: '🟢 <@123> dołączył do serwera.',
      }),
      message({
        message_id: '2',
        message_at: '2020-01-02T00:00:00.000Z',
        author_id: '999',
        author_username: 'human',
        author_is_bot: false,
        content: 'hello',
      }),
    ]
    const analysis = analyzeChannelMessages(messages)
    const output = buildDiscordEventsOutput({
      guildId: GUILD_ID,
      guildName: 'Test Guild',
      channelId: CHANNEL_ID,
      channelName: 'nowe_osoby',
      fetchedAt: '2026-01-01T00:00:00.000Z',
      messages,
      analysis,
    })

    expect(output.meta).toMatchObject({
      guild_id: GUILD_ID,
      guild_name: 'Test Guild',
      channel_id: CHANNEL_ID,
      channel_name: 'nowe_osoby',
      fetched_at: '2026-01-01T00:00:00.000Z',
      source: 'auto',
      message_count: 2,
      event_count: 1,
      join_count: 1,
      leave_count: 0,
      ban_count: 0,
      other_count: 1,
      unparsed_count: 0,
      oldest_message_at: '2020-01-01T00:00:00.000Z',
      newest_message_at: '2020-01-02T00:00:00.000Z',
    })
    expect(output.meta.source_formats.carl_bot_plain).toBe(1)
    expect(output.events).toHaveLength(1)
    expect(output.unparsed).toEqual([])
  })
})

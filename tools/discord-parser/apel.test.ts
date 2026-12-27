import { describe, expect, test } from 'bun:test'
import { analyzeApelMessages, buildDiscordApelEventsOutput } from './apel'
import type { ChannelMessageLike } from './events'

const GUILD_ID = '100000000000000001'
const CHANNEL_ID = '706100154532364318'

function message(
  input: Partial<ChannelMessageLike> & Pick<ChannelMessageLike, 'message_id' | 'message_at'>,
): ChannelMessageLike {
  return {
    guild_id: GUILD_ID,
    channel_id: CHANNEL_ID,
    author_id: '394903131244462080',
    author_username: 'wojtek885',
    author_global_name: 'WOJTEK885',
    author_is_bot: false,
    message_type: 0,
    content: '',
    embeds: [],
    ...input,
  }
}

describe('analyzeApelMessages', () => {
  test('parses inactivity and disciplinary kicks with categories and reasons', () => {
    const analysis = analyzeApelMessages([
      message({
        message_id: '1',
        message_at: '2024-01-01T00:00:00.000Z',
        content: '<:Lota:1> <@111> i <@222> zostają wyrzuceni z brygady za brak aktywności.',
      }),
      message({
        message_id: '2',
        message_at: '2024-01-02T00:00:00.000Z',
        content: '<@333> zostaje wyrzucony z brygady za toksyczność i trolowanie.',
      }),
      message({
        message_id: '3',
        message_at: '2024-01-03T00:00:00.000Z',
        content: '<@444> zostaja wyrzuceni z brygady w związku z niespełnieniem wymogu wyjścia z rangi elewa w ciągu 2 miesięcy od dołączenia.',
      }),
    ])

    expect(
      analysis.kick_events.map((event) => [
        event.message_id,
        event.discord_id,
        event.kick_category,
        event.reason,
      ]),
    ).toEqual([
      ['1', '111', 'inactivity', 'za brak aktywności'],
      ['1', '222', 'inactivity', 'za brak aktywności'],
      ['2', '333', 'disciplinary', 'za toksyczność i trolowanie'],
      ['3', '444', 'inactivity', 'w związku z niespełnieniem wymogu wyjścia z rangi elewa w ciągu 2 miesięcy od dołączenia'],
    ])
    expect(analysis.counts).toMatchObject({
      message_count: 3,
      kick_event_count: 4,
      kick_message_count: 3,
      inactivity_kick_count: 3,
      disciplinary_kick_count: 1,
      unresolved_entry_count: 0,
    })
  })

  test('parses only kick clauses from mixed transfer and multi-kick messages', () => {
    const analysis = analyzeApelMessages([
      message({
        message_id: '10',
        message_at: '2022-02-20T13:13:50.107Z',
        content:
          '<:Salut:1> <@337> przechodzi do **dywizjonu głównego**. <@432>, <@438>, <@458> i <@285> zostaja wyrzuceni z brygady ze względu na brak aktywności.',
      }),
      message({
        message_id: '11',
        message_at: '2023-12-14T17:54:40.805Z',
        content:
          '<:Lota:1> <@510>, <@532>, <@299> i <@733> zostają wyrzuceni z brygady za brak aktywności. <@683>, <@362> zostają wyrzuceni z brygady ze względu na brak kontaktu.',
      }),
      message({
        message_id: '12',
        message_at: '2026-05-28T22:18:25.493Z',
        content:
          '<:Lota:1> <@352>, <@842> zostają wyrzuceni z brygady w związku z niewbiciem wymaganych 300 punktów osobistej oceny na sezon.\n\n- <@489> i <@733> zostają przeniesieni do `sekcji piechoty` w związku z powyższym.\n\n<:Lota:1> <@227> i <@684> zostają wyrzuceni z brygady w związku z niespełnieniem wymogu wyjścia z rangi elewa w ciągu 2 miesięcy od dołączenia.\n\n- Dodatkowo, <@106>, <@320> i <@803> otrzymują odpuszczenie, ponieważ grali już w tym sezonie.',
      }),
    ])

    expect(analysis.kick_events.map((event) => [event.message_id, event.discord_id])).toEqual([
      ['10', '285'],
      ['10', '432'],
      ['10', '438'],
      ['10', '458'],
      ['11', '299'],
      ['11', '362'],
      ['11', '510'],
      ['11', '532'],
      ['11', '683'],
      ['11', '733'],
      ['12', '227'],
      ['12', '352'],
      ['12', '684'],
      ['12', '842'],
    ])
    expect(new Set(analysis.kick_events.map((event) => event.kick_category))).toEqual(
      new Set(['inactivity']),
    )
  })

  test('treats black-list follow-up as a separate disciplinary kick', () => {
    const analysis = analyzeApelMessages([
      message({
        message_id: '1285262837307936882',
        message_at: '2024-09-16T15:35:39.443Z',
        content:
          '<:Lota:1> <@302105164989333504>, <@456226577798135808> zostają wyrzuceni ze względu na brak zainteresowania brygadą.',
      }),
      message({
        message_id: '1285318451950256273',
        message_at: '2024-09-16T19:16:39.007Z',
        content:
          '<:Lota:1> <@302105164989333504> zostaje dodatkowo dodany do czarnej listy za pisanie wyjątkowych głupot po wyrzuceniu.',
      }),
    ])

    expect(
      analysis.kick_events.map((event) => [
        event.message_id,
        event.discord_id,
        event.kick_category,
        event.reason,
      ]),
    ).toEqual([
      [
        '1285262837307936882',
        '302105164989333504',
        'inactivity',
        'ze względu na brak zainteresowania brygadą',
      ],
      [
        '1285318451950256273',
        '302105164989333504',
        'disciplinary',
        'za pisanie wyjątkowych głupot po wyrzuceniu',
      ],
    ])
    expect(analysis.unresolved).toEqual([
      {
        message_id: '1285262837307936882',
        event_at: '2024-09-16T15:35:39.443Z',
        kick_category: 'inactivity',
        reason: 'ze względu na brak zainteresowania brygadą',
        raw_text: '<:Lota:1> <@302105164989333504>, <@456226577798135808> zostają wyrzuceni ze względu na brak zainteresowania brygadą.',
        unresolved_reason: 'deleted_user_placeholder',
        mentioned_ids: ['456226577798135808'],
      },
    ])
  })

  test('records name-only kicks as unresolved and ignores non-kick false positives', () => {
    const analysis = analyzeApelMessages([
      message({
        message_id: '20',
        message_at: '2021-01-03T22:11:09.767Z',
        content:
          '<:Lota:1> **Sylwia888** zostaje wyrzucona z brygady za brak ogarnięcia podstaw, niesłuchanie nikogo.',
      }),
      message({
        message_id: '21',
        message_at: '2023-04-16T16:24:40.419Z',
        content:
          '**•** <@456226577798135808> zostaje zdegradowany do stopnia **szeregowego** za wchodzenie na serwer. Jest to też jego ostatnia szansa i jakakolwiek podobna sytuacja będzie wiązała się z wyrzuceniem z grupy.',
      }),
      message({
        message_id: '22',
        message_at: '2026-01-01T00:00:00.000Z',
        content: 'Awans na stopień szeregowego i medal za służbę.',
      }),
      message({
        message_id: '23',
        message_at: '2020-08-02T11:44:11.318Z',
        content:
          '4 osoby zostają wyrzucone z brygady z powodu nieaktywności. (ktelesnikcki6208, krysmus, Kitek, NoBiceps_PL)',
      }),
    ])

    expect(analysis.kick_events).toEqual([])
    expect(
      analysis.unresolved.map((entry) => [
        entry.message_id,
        entry.kick_category,
        entry.unresolved_reason,
      ]),
    ).toEqual([
      ['23', 'inactivity', 'no_user_id'],
      ['20', 'disciplinary', 'no_user_id'],
    ])
    expect(analysis.classifications.map((entry) => entry.classification)).toEqual([
      'unparsed',
      'other',
      'other',
      'unparsed',
    ])
  })

  test('deduplicates repeated mentions within the same clause', () => {
    const analysis = analyzeApelMessages([
      message({
        message_id: '30',
        message_at: '2021-10-16T10:54:02.059Z',
        content:
          '<@1>, <@456226577798135808>, <@2> i <@456226577798135808> zostają wyrzuceni z brygady za brak aktywności.',
      }),
    ])

    expect(analysis.kick_events.map((event) => event.discord_id)).toEqual(['1', '2'])
    expect(analysis.unresolved).toHaveLength(1)
  })
})

describe('buildDiscordApelEventsOutput', () => {
  test('includes category counts and timestamp coverage', () => {
    const messages = [
      message({
        message_id: '1',
        message_at: '2020-05-07T16:24:37.554Z',
        content: '<@1> zostaje wyrzucony z brygady za brak aktywności.',
      }),
      message({
        message_id: '2',
        message_at: '2024-09-16T19:16:39.007Z',
        content:
          '<@1> zostaje dodatkowo dodany do czarnej listy za pisanie wyjątkowych głupot po wyrzuceniu.',
      }),
    ]
    const analysis = analyzeApelMessages(messages)
    const output = buildDiscordApelEventsOutput({
      guildId: GUILD_ID,
      guildName: 'Test Guild',
      channelId: CHANNEL_ID,
      channelName: 'plac_apelowy',
      fetchedAt: '2026-01-01T00:00:00.000Z',
      messages,
      analysis,
    })

    expect(output.meta).toMatchObject({
      guild_id: GUILD_ID,
      guild_name: 'Test Guild',
      channel_id: CHANNEL_ID,
      channel_name: 'plac_apelowy',
      fetched_at: '2026-01-01T00:00:00.000Z',
      source: 'auto',
      message_count: 2,
      kick_event_count: 2,
      kick_message_count: 2,
      inactivity_kick_count: 1,
      disciplinary_kick_count: 1,
      other_count: 0,
      unparsed_message_count: 0,
      unresolved_count: 0,
      oldest_message_at: '2020-05-07T16:24:37.554Z',
      newest_message_at: '2024-09-16T19:16:39.007Z',
    })
  })
})

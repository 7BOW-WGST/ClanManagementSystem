import { describe, expect, test } from 'bun:test'
import { DiscordEventCache } from './event-cache'
import type { ChannelMessageInput } from './events'

const GUILD_ID = '100000000000000001'
const CHANNEL_ID = '200000000000000002'

function input(
  messageId: string,
  inputOverrides: Partial<ChannelMessageInput> = {},
): ChannelMessageInput {
  return {
    guild_id: GUILD_ID,
    channel_id: CHANNEL_ID,
    message_id: messageId,
    author_id: '235148962103951360',
    author_username: 'Carl-bot',
    author_global_name: null,
    author_is_bot: true,
    message_type: 0,
    content: `🟢 <@123> dołączył do serwera. ${messageId}`,
    embeds: [],
    message_at: '2026-01-01T00:00:00.000Z',
    raw_json: JSON.stringify({ id: messageId }),
    ...inputOverrides,
  }
}

describe('DiscordEventCache', () => {
  test('upserts raw messages, preserves classification, and updates it idempotently', () => {
    const cache = new DiscordEventCache(':memory:')
    try {
      expect(cache.upsertMessages(GUILD_ID, CHANNEL_ID, [input('2'), input('1')], '2026-01-01T00:00:00.000Z')).toBe(2)
      expect(cache.getNewestMessageId(CHANNEL_ID)).toBe('2')

      const before = cache.listMessages(CHANNEL_ID)
      expect(before.map((row) => row.message_id)).toEqual(['1', '2'])
      expect(before.every((row) => row.classification === 'other')).toBe(true)

      cache.updateClassifications(CHANNEL_ID, [
        {
          message_id: '1',
          classification: 'join',
          event_type: 'join',
          source_format: 'carl_bot_plain',
          unparsed_reason: null,
        },
      ])

      cache.upsertMessages(
        GUILD_ID,
        CHANNEL_ID,
        [
          input('1', {
            content: '🟢 <@123> dołączył do serwera. edited',
            embeds: [{ title: 'Player', description: 'ID użytkownika: **123**' }],
          }),
          input('3'),
        ],
        '2026-01-02T00:00:00.000Z',
      )

      const after = cache.listMessages(CHANNEL_ID)
      expect(after.map((row) => row.message_id)).toEqual(['1', '2', '3'])
      const first = after[0]
      expect(first?.classification).toBe('join')
      expect(first?.event_type).toBe('join')
      expect(first?.content).toContain('edited')
      expect(first?.embeds).toEqual([{ title: 'Player', description: 'ID użytkownika: **123**' }])
      expect(first?.first_seen_at).toBe('2026-01-01T00:00:00.000Z')
      expect(first?.last_seen_at).toBe('2026-01-02T00:00:00.000Z')
      expect(cache.getNewestMessageId(CHANNEL_ID)).toBe('3')
    } finally {
      cache.close()
    }
  })
})

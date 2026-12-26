import { describe, expect, test } from 'bun:test'
import type { FetchLike } from './lookup'
import {
  DEFAULT_THUNDERAPI_URL,
  findClanMemberIds,
  findExactNickname,
} from './thunderapi'

const NO_MATCH_DETAIL = 'Unknown error, remove the spaces from the queried name'

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function fetchReturning(body: unknown): FetchLike {
  return async () => jsonResponse(body)
}

describe('findExactNickname with ThunderAPI', () => {
  test('returns the exact case-sensitive match', async () => {
    const result = await findExactNickname('WOJTEK885', {
      fetchImpl: fetchReturning({
        '35784730': {
          username: 'WOJTEK885',
          clan_name: '7 Brygada Obrony Wybrzeza',
          clan_tag: '┾7BOW┿',
        },
        '108771192': { username: 'Wojtek8857' },
      }),
    })

    expect(result.exact).toEqual({ wtId: '35784730', username: 'WOJTEK885' })
    expect(result.exactMatches).toHaveLength(1)
    expect(result.candidates).toHaveLength(2)
  })

  test('does not accept a case-insensitive-only match', async () => {
    const result = await findExactNickname('WOJTEK885', {
      fetchImpl: fetchReturning({ '108771192': { username: 'Wojtek8857' } }),
    })

    expect(result.exact).toBeNull()
    expect(result.exactMatches).toHaveLength(0)
    expect(result.candidates).toEqual([{ wtId: '108771192', username: 'Wojtek8857' }])
  })

  test('reports ambiguous exact matches', async () => {
    const result = await findExactNickname('Same', {
      fetchImpl: fetchReturning({
        '1': { username: 'Same' },
        '2': { username: 'Same' },
      }),
    })

    expect(result.exact).toBeNull()
    expect(result.exactMatches).toHaveLength(2)
  })

  test('encodes nicknames, requests the maximum limit, and sends an optional token', async () => {
    let requestedUrl = ''
    let authorization: string | null = 'not-called'
    await findExactNickname('LION OF JUDAH', {
      baseUrl: 'https://example.test/api/',
      token: 'secret-token',
      fetchImpl: async (input, init) => {
        requestedUrl = input instanceof Request ? input.url : String(input)
        authorization = new Headers(init?.headers).get('authorization')
        return jsonResponse({})
      },
    })

    expect(requestedUrl).toBe(
      'https://example.test/api/v1/users/search/LION%20OF%20JUDAH?limit=50',
    )
    expect(authorization).toBe('Bearer secret-token')
  })

  test('uses the public ThunderAPI instance without an Authorization header by default', async () => {
    let requestedUrl = ''
    let authorization: string | null = 'not-called'
    await findExactNickname('Player', {
      fetchImpl: async (input, init) => {
        requestedUrl = input instanceof Request ? input.url : String(input)
        authorization = new Headers(init?.headers).get('authorization')
        return jsonResponse({})
      },
    })

    expect(requestedUrl).toBe(`${DEFAULT_THUNDERAPI_URL}/v1/users/search/Player?limit=50`)
    expect(authorization).toBeNull()
  })

  test('treats the ThunderAPI no-match response as an empty result without retrying', async () => {
    let calls = 0
    const result = await findExactNickname('NoSuchPlayer', {
      retries: 2,
      retryDelayMs: 0,
      fetchImpl: async () => {
        calls += 1
        return jsonResponse({ detail: NO_MATCH_DETAIL }, 500)
      },
    })

    expect(result).toEqual({ exact: null, exactMatches: [], candidates: [] })
    expect(calls).toBe(1)
  })

  test('retries transient server errors', async () => {
    let calls = 0
    const result = await findExactNickname('Player', {
      retries: 1,
      retryDelayMs: 0,
      fetchImpl: async () => {
        calls += 1
        if (calls === 1) {
          return jsonResponse({ detail: 'Temporary backend failure' }, 500)
        }
        return jsonResponse({ '42': { username: 'Player' } })
      },
    })

    expect(calls).toBe(2)
    expect(result.exact?.wtId).toBe('42')
  })

  test('retries rate limit responses', async () => {
    let calls = 0
    const result = await findExactNickname('Player', {
      retries: 1,
      retryDelayMs: 0,
      fetchImpl: async () => {
        calls += 1
        if (calls === 1) {
          return jsonResponse({ detail: 'Rate limit exceeded' }, 429, { 'retry-after': '0' })
        }
        return jsonResponse({ '42': { username: 'Player' } })
      },
    })

    expect(calls).toBe(2)
    expect(result.exact?.wtId).toBe('42')
  })

  test('retries network timeouts', async () => {
    let calls = 0
    const result = await findExactNickname('Player', {
      retries: 1,
      retryDelayMs: 0,
      fetchImpl: async () => {
        calls += 1
        if (calls === 1) {
          const error = new Error('The operation timed out.')
          error.name = 'TimeoutError'
          throw error
        }
        return jsonResponse({ '42': { username: 'Player' } })
      },
    })

    expect(calls).toBe(2)
    expect(result.exact?.wtId).toBe('42')
  })

  test('does not retry a 404 response', async () => {
    let calls = 0
    await expect(
      findExactNickname('Player', {
        retries: 2,
        retryDelayMs: 0,
        fetchImpl: async () => {
          calls += 1
          return jsonResponse({ detail: 'Not Found' }, 404, {})
        },
      }),
    ).rejects.toThrow('ThunderAPI lookup failed: HTTP 404')
    expect(calls).toBe(1)
  })

  test('fails on malformed payloads without retrying', async () => {
    let calls = 0
    await expect(
      findExactNickname('Player', {
        retries: 2,
        retryDelayMs: 0,
        fetchImpl: async () => {
          calls += 1
          return jsonResponse(['not', 'an', 'object'])
        },
      }),
    ).rejects.toThrow('unexpected payload')
    expect(calls).toBe(1)
  })
})

describe('findClanMemberIds', () => {
  test('maps exact clan members when nickname search misses them', async () => {
    let requestedUrl = ''
    const memberIds = await findClanMemberIds('7BOW - Dywizjon Rezerwowy', {
      fetchImpl: async (input) => {
        requestedUrl = input instanceof Request ? input.url : String(input)
        return jsonResponse([
          { name: 'Other Squadron', members: [{ uid: '1', nickname: 'Other' }] },
          {
            name: '7BOW - Dywizjon Rezerwowy',
            members: [
              { uid: '124656245', nickname: 'Jezyk885' },
              { uid: '18609060', nickname: 'Mial12' },
            ],
          },
        ])
      },
    })

    expect(requestedUrl).toBe(
      `${DEFAULT_THUNDERAPI_URL}/v1/clans/search?clanName=7BOW%20-%20Dywizjon%20Rezerwowy`,
    )
    expect(memberIds.get('Mial12')).toBe('18609060')
    expect(memberIds.has('Other')).toBe(false)
  })

  test('returns an empty map when the exact clan name is absent', async () => {
    const memberIds = await findClanMemberIds('Missing Squadron', {
      fetchImpl: fetchReturning([{ name: 'Other Squadron', members: [] }]),
    })

    expect(memberIds.size).toBe(0)
  })
})

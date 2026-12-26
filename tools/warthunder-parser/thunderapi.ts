import {
  retryWaitMs,
  sleep,
  type LookupOptionsBase,
  type NicknameLookupResult,
  type WtCandidate,
} from './lookup'

export const DEFAULT_THUNDERAPI_URL = 'https://thunderapi.mahoyoshino.hu'

// ThunderAPI surfaces Gaijin's "no users found" result as this 500 response.
const NO_MATCH_DETAIL = 'Unknown error, remove the spaces from the queried name'

export interface ThunderApiOptions extends LookupOptionsBase {
  baseUrl?: string
  token?: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function statusLabel(response: Response): string {
  return `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`
}

async function readPayload(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function errorDetail(payload: unknown): string | null {
  if (!isRecord(payload) || typeof payload.detail !== 'string' || payload.detail.trim() === '') {
    return null
  }
  return payload.detail.trim()
}

function requestHeaders(userAgent: string, token: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': userAgent,
    Accept: 'application/json',
  }
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`
  }
  return headers
}

function resolveBaseUrl(value: string | undefined): string {
  return (value?.trim() || DEFAULT_THUNDERAPI_URL).replace(/\/+$/, '')
}

function buildSearchUrl(baseUrl: string, nickname: string): string {
  return `${baseUrl}/v1/users/search/${encodeURIComponent(nickname)}?limit=50`
}

export async function findClanMemberIds(
  clanName: string,
  options: ThunderApiOptions = {},
): Promise<Map<string, string>> {
  const fetchImpl = options.fetchImpl ?? fetch
  const baseUrl = resolveBaseUrl(options.baseUrl)
  const token = options.token?.trim() || null
  const timeoutMs = options.timeoutMs ?? 15000
  const userAgent = options.userAgent ?? 'ClanManagementSystem-WT-Harvester/1.0'
  const url = `${baseUrl}/v1/clans/search?clanName=${encodeURIComponent(clanName)}`

  const response = await fetchImpl(url, {
    headers: requestHeaders(userAgent, token),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    throw new Error(`ThunderAPI clan search failed: ${statusLabel(response)}.`)
  }

  const payload: unknown = await response.json()
  if (!Array.isArray(payload)) {
    throw new Error('ThunderAPI clan search returned an unexpected payload.')
  }

  const clan = payload.find((entry) => isRecord(entry) && entry.name === clanName)
  if (clan === undefined || !isRecord(clan) || !Array.isArray(clan.members)) {
    return new Map()
  }

  const memberIds = new Map<string, string>()
  for (const entry of clan.members) {
    if (!isRecord(entry)) {
      throw new Error('ThunderAPI clan search returned an unexpected member entry.')
    }
    if (typeof entry.uid !== 'string' || !/^\d+$/.test(entry.uid)) {
      throw new Error('ThunderAPI clan search returned a non-numeric member ID.')
    }
    if (typeof entry.nickname !== 'string' || entry.nickname.trim() === '') {
      throw new Error('ThunderAPI clan search returned an invalid member nickname.')
    }
    if (!memberIds.has(entry.nickname)) {
      memberIds.set(entry.nickname, entry.uid)
    }
  }
  return memberIds
}

export async function findExactNickname(
  nickname: string,
  options: ThunderApiOptions = {},
): Promise<NicknameLookupResult> {
  const fetchImpl = options.fetchImpl ?? fetch
  const baseUrl = resolveBaseUrl(options.baseUrl)
  const token = options.token?.trim() || null
  const timeoutMs = options.timeoutMs ?? 15000
  const retries = options.retries ?? 2
  const retryDelayMs = options.retryDelayMs ?? 500
  const userAgent = options.userAgent ?? 'ClanManagementSystem-WT-Harvester/1.0'
  const url = buildSearchUrl(baseUrl, nickname)
  const headers = requestHeaders(userAgent, token)

  let lastError: Error | null = null

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let response: Response
    try {
      response = await fetchImpl(url, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      if (attempt >= retries) {
        throw lastError
      }
      await sleep(retryDelayMs * (attempt + 1))
      continue
    }

    if (response.status === 429 || response.status >= 500) {
      const payload = await readPayload(response)
      const detail = errorDetail(payload)

      if (response.status === 500 && detail === NO_MATCH_DETAIL) {
        return { exact: null, exactMatches: [], candidates: [] }
      }

      lastError = new Error(
        `ThunderAPI returned ${statusLabel(response)}${detail === null ? '' : `: ${detail}`}.`,
      )
      if (attempt >= retries) {
        throw lastError
      }
      await sleep(retryWaitMs(response, attempt, retryDelayMs))
      continue
    }

    if (!response.ok) {
      const payload = await readPayload(response)
      const detail = errorDetail(payload)
      throw new Error(
        `ThunderAPI lookup failed: ${statusLabel(response)}${detail === null ? '' : `: ${detail}`}.`,
      )
    }

    const payload: unknown = await response.json()
    if (!isRecord(payload)) {
      throw new Error('ThunderAPI returned an unexpected payload.')
    }

    const candidates: WtCandidate[] = []
    for (const [wtId, entry] of Object.entries(payload)) {
      if (!/^\d+$/.test(wtId)) {
        throw new Error('ThunderAPI returned a non-numeric user ID.')
      }
      if (!isRecord(entry) || typeof entry.username !== 'string' || entry.username.trim() === '') {
        throw new Error('ThunderAPI returned an unexpected user entry.')
      }
      candidates.push({ wtId, username: entry.username })
    }

    const exactMatches = candidates.filter((candidate) => candidate.username === nickname)

    return {
      exact: exactMatches.length === 1 ? (exactMatches[0] ?? null) : null,
      exactMatches,
      candidates,
    }
  }

  throw lastError ?? new Error('ThunderAPI lookup failed.')
}

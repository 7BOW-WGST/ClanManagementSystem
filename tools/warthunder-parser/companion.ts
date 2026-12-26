export interface CompanionCandidate {
  wtId: string
  username: string
}

export interface CompanionSearchResult {
  exact: CompanionCandidate | null
  exactMatches: CompanionCandidate[]
  candidates: CompanionCandidate[]
}

export interface CompanionOptions {
  fetchImpl?: FetchLike
  timeoutMs?: number
  retries?: number
  retryDelayMs?: number
  userAgent?: string
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>

const SEARCH_URL = 'https://companion-app.warthunder.com/call/'

function buildSearchUrl(nickname: string): string {
  const url = new URL(SEARCH_URL)
  url.search = new URLSearchParams({
    classname: 'eaw_Contacts',
    method: 'jzx_findUsersByNickPrefix',
    count: '100',
    nick: nickname,
    v: '9',
  }).toString()
  return url.toString()
}

const MAX_RETRY_WAIT_MS = 30_000

// Cap Retry-After so a throttling response cannot stall the CLI for an unbounded time.
function retryWaitMs(response: Response, attempt: number, retryDelayMs: number): number {
  const retryAfter = Number(response.headers.get('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1000, MAX_RETRY_WAIT_MS)
  }
  return retryDelayMs * (attempt + 1)
}

async function sleep(ms: number): Promise<void> {
  await Bun.sleep(ms)
}

export async function findExactNickname(
  nickname: string,
  options: CompanionOptions = {},
): Promise<CompanionSearchResult> {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 15000
  const retries = options.retries ?? 2
  const retryDelayMs = options.retryDelayMs ?? 500
  const userAgent = options.userAgent ?? 'ClanManagementSystem-WT-Harvester/1.0'
  const url = buildSearchUrl(nickname)

  let lastError: Error | null = null

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let response: Response
    try {
      response = await fetchImpl(url, {
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/json',
        },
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
      lastError = new Error(`Companion API returned ${response.status}.`)
      if (attempt >= retries) {
        throw lastError
      }
      await sleep(retryWaitMs(response, attempt, retryDelayMs))
      continue
    }

    // A 404 or other 4xx response means the endpoint or request is unusable; retrying will not help.
    if (!response.ok) {
      throw new Error(`Companion API returned ${response.status} ${response.statusText}.`)
    }

    const payload: unknown = await response.json()
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new Error('Companion API returned an unexpected payload.')
    }

    const candidates: CompanionCandidate[] = []
    for (const [wtId, username] of Object.entries(payload)) {
      if (typeof username !== 'string') {
        throw new Error('Companion API returned a non-string nickname.')
      }
      candidates.push({ wtId, username })
    }

    const exactMatches = candidates.filter((candidate) => candidate.username === nickname)

    return {
      exact: exactMatches.length === 1 ? (exactMatches[0] ?? null) : null,
      exactMatches,
      candidates,
    }
  }

  throw lastError ?? new Error('Companion API lookup failed.')
}

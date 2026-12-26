export interface WtCandidate {
  wtId: string
  username: string
}

export interface NicknameLookupResult {
  exact: WtCandidate | null
  exactMatches: WtCandidate[]
  candidates: WtCandidate[]
}

export interface LookupOptionsBase {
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

export const MAX_RETRY_WAIT_MS = 30_000

// Cap Retry-After so a throttling response cannot stall the CLI for an unbounded time.
export function retryWaitMs(response: Response, attempt: number, retryDelayMs: number): number {
  const retryAfter = Number(response.headers.get('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1000, MAX_RETRY_WAIT_MS)
  }
  return retryDelayMs * (attempt + 1)
}

export async function sleep(ms: number): Promise<void> {
  await Bun.sleep(ms)
}

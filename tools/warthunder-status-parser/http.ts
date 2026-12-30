import type { StatusConfig } from './config'

export async function fetchPublicText(
  url: string,
  config: StatusConfig,
  accept = 'text/html,application/xhtml+xml',
): Promise<string> {
  let lastError: Error | null = null
  for (let attempt = 0; attempt <= config.requestRetries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': config.userAgent,
          Accept: accept,
          'Accept-Language': 'en',
        },
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      })
      if (!response.ok) {
        const message = `Request failed (${response.status} ${response.statusText}): ${url}`
        lastError = new Error(message)
        if ((response.status === 429 || response.status >= 500) && attempt < config.requestRetries) {
          await Bun.sleep(Math.min(5_000, 500 * 2 ** attempt))
          continue
        }
        throw lastError
      }
      return await response.text()
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      if (attempt >= config.requestRetries) {
        throw lastError
      }
      await Bun.sleep(Math.min(5_000, 500 * 2 ** attempt))
    }
  }
  throw lastError ?? new Error(`Request failed: ${url}`)
}

import type { SqbConfig } from './config'

export interface FetchTextOptions {
  accept: string
  referer?: string
}

function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

export async function fetchText(
  url: string,
  config: SqbConfig,
  options: FetchTextOptions,
): Promise<string> {
  let lastError: Error | null = null

  for (let attempt = 0; attempt <= config.requestRetries; attempt += 1) {
    try {
      const headers: Record<string, string> = {
        'User-Agent': config.userAgent,
        Accept: options.accept,
        'Accept-Language': 'en',
      }
      if (options.referer !== undefined) {
        headers.Referer = options.referer
      }

      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      })

      if (!response.ok) {
        const message = `Request failed (${response.status} ${response.statusText}): ${url}`
        if (retryableStatus(response.status) && attempt < config.requestRetries) {
          lastError = new Error(message)
        } else {
          throw new Error(message)
        }
      } else {
        return await response.text()
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      lastError = new Error(message)
      if (attempt >= config.requestRetries) {
        throw lastError
      }
      if (message.startsWith('Request failed (') && !message.includes('(429 ')) {
        // Non-retryable HTTP errors were thrown above and should not be retried.
        const statusMatch = /Request failed \((\d+) /.exec(message)
        if (statusMatch !== null) {
          const status = Number(statusMatch[1])
          if (!retryableStatus(status)) {
            throw lastError
          }
        }
      }
    }

    await Bun.sleep(Math.min(5_000, 500 * 2 ** attempt))
  }

  throw lastError ?? new Error(`Request failed: ${url}`)
}

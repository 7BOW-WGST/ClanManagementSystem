import type { SqbConfig } from './config'
import { fetchText } from './http'
import { fetchLeaderboardPage, type LeaderboardRow } from './leaderboard'

export function createRealPageFetcher(
  config: SqbConfig,
): (page: number) => Promise<LeaderboardRow[]> {
  let lastRequestAt = 0

  return async (page: number): Promise<LeaderboardRow[]> => {
    if (lastRequestAt > 0 && config.requestDelayMs > 0) {
      const elapsed = Date.now() - lastRequestAt
      const wait = config.requestDelayMs - elapsed
      if (wait > 0) {
        await Bun.sleep(wait)
      }
    }
    lastRequestAt = Date.now()
    return fetchLeaderboardPage(config.leaderboardBaseUrl, page, (url) =>
      fetchText(url, config, {
        accept: 'application/json, text/plain, */*',
        referer: 'https://warthunder.com/en/community/clansleaderboard/',
      }),
    )
  }
}

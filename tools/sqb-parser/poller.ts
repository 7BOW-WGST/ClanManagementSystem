import type { Database } from 'bun:sqlite'
import { parseClanPage } from './clan-page'
import type { SqbConfig } from './config'
import { getTargetLeaderboardRow } from './db'
import {
  appendJsonl,
  serializePendingResolution,
  serializeRecordedEvent,
} from './events'
import { fetchText } from './http'
import {
  collectNearbyRows,
  fetchLeaderboardPage,
  locateTargetPage,
  type LeaderboardRow,
} from './leaderboard'
import {
  recordFailedPoll,
  recordSnapshot,
  type SnapshotResult,
} from './snapshot'

export interface PollDependencies {
  fetchClanHtml?: (url: string) => Promise<string>
  fetchPage?: (page: number) => Promise<LeaderboardRow[]>
  now?: () => Date
  appendEvents?: (records: readonly unknown[]) => void
}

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

export async function pollOnce(
  db: Database,
  config: SqbConfig,
  dependencies: PollDependencies = {},
): Promise<SnapshotResult> {
  const now = dependencies.now ?? (() => new Date())
  const startedAt = now().toISOString()

  try {
    const hintRow = getTargetLeaderboardRow(db, config.clanId)
    const hintPos = hintRow?.pos ?? null

    const fetchClanHtml =
      dependencies.fetchClanHtml ??
      ((url: string) =>
        fetchText(url, config, {
          accept: 'text/html,application/xhtml+xml',
          referer: 'https://warthunder.com/en/community/clansleaderboard/',
        }))

    const html = await fetchClanHtml(config.clanUrl)
    const clanPage = parseClanPage(html, config.clanUrl)
    if (clanPage.clanName !== config.clanName) {
      throw new Error(
        `Clan page name mismatch: expected "${config.clanName}", got "${clanPage.clanName}".`,
      )
    }

    const realFetchPage = dependencies.fetchPage ?? createRealPageFetcher(config)
    const pageCache = new Map<number, LeaderboardRow[]>()
    const fetchPage = async (page: number): Promise<LeaderboardRow[]> => {
      const cached = pageCache.get(page)
      if (cached !== undefined) {
        return cached
      }
      const rows = await realFetchPage(page)
      pageCache.set(page, rows)
      return rows
    }

    const located = await locateTargetPage({
      targetClanId: config.clanId,
      targetRating: clanPage.squadronRating,
      hintPos,
      fetchPage,
    })
    const targetRow = located.row
    if (!targetRow.has_astat) {
      throw new Error(
        `Target clan ${config.clanId} leaderboard row is missing astat counters; refusing to record state.`,
      )
    }

    const nearby = await collectNearbyRows({
      targetPage: located.page,
      targetPageRows: located.rows,
      targetRating: targetRow.rating,
      window: config.opponentRatingWindow,
      maxPages: config.maxOpponentPages,
      fetchPage,
    })

    const capturedAt = now().toISOString()
    const result = recordSnapshot(db, {
      startedAt,
      capturedAt,
      clanPage,
      targetRow,
      nearbyRows: nearby.rows,
      pagesFetched: nearby.pagesFetched,
    })

    const records: unknown[] = []
    for (const event of result.events) {
      records.push(serializeRecordedEvent(event))
    }
    for (const pending of result.resolvedPending) {
      const record = serializePendingResolution(pending)
      if (record !== null) {
        records.push(record)
      }
    }
    if (dependencies.appendEvents !== undefined) {
      dependencies.appendEvents(records)
    } else {
      appendJsonl(config.eventsPath, records)
    }

    return result
  } catch (error) {
    const finishedAt = now().toISOString()
    const message = error instanceof Error ? error.message : String(error)
    try {
      recordFailedPoll(db, startedAt, finishedAt, message)
    } catch {
      // Preserve the original polling error.
    }
    throw error
  }
}

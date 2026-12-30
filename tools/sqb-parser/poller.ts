import type { Database } from 'bun:sqlite'
import { parseClanPage, type SqBClanPage } from './clan-page'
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
  locateTargetPage,
  type LeaderboardRow,
} from './leaderboard'
import { createRealPageFetcher } from './page-fetch'
import { resolvePendingOpponents } from './resolver'
import {
  recordFailedPoll,
  recordSnapshot,
  type SnapshotResult,
} from './snapshot'
import { fetchThunderClanPage } from './thunderapi'

export { createRealPageFetcher }

export interface PollDependencies {
  fetchClanHtml?: (url: string) => Promise<string>
  fetchThunderClanPage?: (config: SqbConfig) => Promise<SqBClanPage>
  fetchPage?: (page: number) => Promise<LeaderboardRow[]>
  now?: () => Date
  appendEvents?: (records: readonly unknown[]) => void
}

async function resolveClanPage(
  config: SqbConfig,
  dependencies: PollDependencies,
): Promise<{ clanPage: SqBClanPage; source: 'thunderapi' | 'public' }> {
  const fetchPublic = async (): Promise<{ clanPage: SqBClanPage; source: 'public' }> => {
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
    return { clanPage, source: 'public' }
  }

  // Explicit HTML dependency keeps the legacy public-page poller path testable.
  if (dependencies.fetchClanHtml !== undefined && dependencies.fetchThunderClanPage === undefined) {
    return fetchPublic()
  }

  const fetchThunder = dependencies.fetchThunderClanPage ?? fetchThunderClanPage
  try {
    const clanPage = await fetchThunder(config)
    if (clanPage.clanName !== config.clanName) {
      throw new Error(
        `ThunderAPI clan name mismatch: expected "${config.clanName}", got "${clanPage.clanName}".`,
      )
    }
    return { clanPage, source: 'thunderapi' }
  } catch (thunderError) {
    const thunderMessage =
      thunderError instanceof Error ? thunderError.message : String(thunderError)
    try {
      const fallback = await fetchPublic()
      console.warn(
        `[sqb] ThunderAPI clan fetch failed (${thunderMessage}); using public clan page fallback.`,
      )
      return fallback
    } catch (publicError) {
      const publicMessage =
        publicError instanceof Error ? publicError.message : String(publicError)
      throw new Error(
        `ThunderAPI failed (${thunderMessage}); public clan page failed (${publicMessage})`,
      )
    }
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

    const { clanPage, source } = await resolveClanPage(config, dependencies)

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
      source,
    })

    // When pending opponent transactions accumulate, run a wider automatic
    // backfill scan instead of waiting for the manual resolve-opponents command.
    let resolvedPending = [...result.resolvedPending]
    let pendingCount = result.pendingCount
    if (pendingCount >= config.autoResolvePendingThreshold) {
      const auto = await resolvePendingOpponents(db, config, {
        radiusPages: config.resolveRadiusPages,
        maxPages: config.autoResolveMaxPages,
        fetchPage,
        now,
        appendEvents: () => {},
      })
      resolvedPending = [...resolvedPending, ...auto.resolved]
      pendingCount = auto.remainingPending
    }

    const records: unknown[] = []
    for (const event of result.events) {
      records.push(serializeRecordedEvent(event))
    }
    for (const pending of resolvedPending) {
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

    return { ...result, resolvedPending, pendingCount }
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

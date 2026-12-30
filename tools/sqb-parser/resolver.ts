import type { Database } from 'bun:sqlite'
import type { SqbConfig } from './config'
import {
  countPendingTransactions,
  getTargetLeaderboardRow,
  loadPendingObservationTransactions,
  loadPendingTransactions,
  type LeaderboardObservationTransactionRow,
  type SqbEventTransactionRow,
} from './db'
import { appendJsonl, serializePendingResolution } from './events'
import {
  rowsContainingTransaction,
  type LeaderboardRow,
} from './leaderboard'
import { createRealPageFetcher } from './page-fetch'
import type { ResolvedPendingNotice } from './records'
import {
  resolveObservationPendingTransactionScan,
  resolvePendingTransactionScan,
} from './snapshot'

export interface ResolvePendingOptions {
  radiusPages?: number
  maxPages?: number
  fetchPage?: (page: number) => Promise<LeaderboardRow[]>
  now?: () => Date
  appendEvents?: (records: readonly unknown[]) => void
}

export interface ResolvePendingResult {
  scannedPages: number
  resolved: ResolvedPendingNotice[]
  remainingPending: number
  ambiguous: number
}

type PendingWork =
  | { scope: 'event'; transaction: SqbEventTransactionRow }
  | { scope: 'observation'; transaction: LeaderboardObservationTransactionRow }

function pageSequence(targetPage: number, radius: number, maxPages: number): number[] {
  const pages: number[] = []
  pages.push(targetPage)
  for (let offset = 1; offset <= radius && pages.length < maxPages; offset += 1) {
    for (const candidate of [targetPage - offset, targetPage + offset]) {
      if (candidate >= 1 && candidate <= 2000 && !pages.includes(candidate)) {
        pages.push(candidate)
        if (pages.length >= maxPages) {
          break
        }
      }
    }
  }
  return pages.slice(0, maxPages)
}

function workKey(work: PendingWork): string {
  return `${work.scope}:${work.transaction.id}`
}

export async function resolvePendingOpponents(
  db: Database,
  config: SqbConfig,
  options: ResolvePendingOptions = {},
): Promise<ResolvePendingResult> {
  const pendingEvents = loadPendingTransactions(db)
  const pendingObservations = loadPendingObservationTransactions(db)
  const pending: PendingWork[] = [
    ...pendingEvents.map((transaction): PendingWork => ({ scope: 'event', transaction })),
    ...pendingObservations.map((transaction): PendingWork => ({
      scope: 'observation',
      transaction,
    })),
  ]
  const targetRow = getTargetLeaderboardRow(db, config.clanId)
  if (targetRow === undefined) {
    throw new Error('No 7BOW leaderboard state found. Run "bun run poll" first.')
  }
  if (pending.length === 0) {
    return { scannedPages: 0, resolved: [], remainingPending: 0, ambiguous: 0 }
  }

  const now = options.now ?? (() => new Date())
  const radius = options.radiusPages ?? config.resolveRadiusPages
  const maxPages = options.maxPages ?? config.resolveMaxPages
  const targetPage = Math.max(1, Math.floor(targetRow.pos / 20) + 1)
  const pages = pageSequence(targetPage, radius, maxPages)
  const fetchPage = options.fetchPage ?? createRealPageFetcher(config)

  const unresolved = new Map<string, PendingWork>(
    pending.map((work) => [workKey(work), work]),
  )
  const resolved: ResolvedPendingNotice[] = []
  let ambiguous = 0
  let scannedPages = 0

  for (const page of pages) {
    if (unresolved.size === 0) {
      break
    }
    scannedPages += 1
    const rows = await fetchPage(page)
    for (const work of [...unresolved.values()]) {
      const candidates = rowsContainingTransaction(
        work.transaction.transaction_id,
        rows,
        config.clanId,
      )
      if (candidates.length === 1) {
        const opponent = candidates[0]
        if (opponent !== undefined) {
          const capturedAt = now().toISOString()
          const notice =
            work.scope === 'event'
              ? resolvePendingTransactionScan(db, work.transaction, opponent, capturedAt)
              : resolveObservationPendingTransactionScan(
                  db,
                  work.transaction,
                  opponent,
                  capturedAt,
                )
          if (notice !== null) {
            resolved.push(notice)
            unresolved.delete(workKey(work))
          }
        }
      } else if (candidates.length > 1) {
        ambiguous += 1
        const table =
          work.scope === 'event'
            ? 'sqb_event_transactions'
            : 'leaderboard_observation_transactions'
        db.run(`UPDATE ${table} SET resolution_note = ? WHERE id = ?`, [
          `ambiguous: ${candidates.length} candidate squadrons found on page ${page}`,
          work.transaction.id,
        ])
      }
    }
  }

  const records: unknown[] = []
  for (const resolution of resolved) {
    const record = serializePendingResolution(resolution)
    if (record !== null) {
      records.push(record)
    }
  }
  if (options.appendEvents !== undefined) {
    options.appendEvents(records)
  } else {
    appendJsonl(config.eventsPath, records)
  }

  return {
    scannedPages,
    resolved,
    remainingPending: countPendingTransactions(db),
    ambiguous,
  }
}

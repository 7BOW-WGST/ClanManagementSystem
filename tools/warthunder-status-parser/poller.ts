import type { Database } from 'bun:sqlite'
import type { StatusConfig } from './config'
import { loadMemberStates, loadSquadronStates } from './db'
import { appendJsonl } from './events'
import { recordStatusPoll, type StatusRecordResult } from './record'
import { SQUADRONS, type SquadronTarget } from './squadrons'
import { fetchPublicSquadronFallback, fetchThunderSquadron, type SquadronSnapshot } from './sources'

export interface StatusPollDependencies {
  fetchThunder?: (target: SquadronTarget, config: StatusConfig) => Promise<SquadronSnapshot>
  fetchFallback?: (
    target: SquadronTarget,
    config: StatusConfig,
    previousPos: number | null,
    uidByNickname: ReadonlyMap<string, string>,
  ) => Promise<SquadronSnapshot>
  now?: () => Date
  appendEvents?: (records: readonly unknown[]) => void
}

export async function pollStatusOnce(
  db: Database,
  config: StatusConfig,
  dependencies: StatusPollDependencies = {},
): Promise<StatusRecordResult> {
  const now = dependencies.now ?? (() => new Date())
  const startedAt = now().toISOString()
  const previousStates = loadSquadronStates(db)
  const previousMembers = loadMemberStates(db)
  const uidByNickname = new Map<string, string>()
  for (const row of previousMembers) {
    if (row.uid !== null) {
      uidByNickname.set(row.nickname.toLowerCase(), row.uid)
    }
  }

  const snapshots: SquadronSnapshot[] = []
  const errors: string[] = []
  const fetchThunder = dependencies.fetchThunder ?? fetchThunderSquadron
  const fetchFallback = dependencies.fetchFallback ?? fetchPublicSquadronFallback

  for (let index = 0; index < SQUADRONS.length; index += 1) {
    const target = SQUADRONS[index]
    if (target === undefined) continue
    const previous = previousStates.get(target.id)
    const previousPos = previous?.leaderboard_pos ?? null
    try {
      snapshots.push(await fetchThunder(target, config))
    } catch (thunderError) {
      const thunderMessage =
        thunderError instanceof Error ? thunderError.message : String(thunderError)
      try {
        const fallback = await fetchFallback(target, config, previousPos, uidByNickname)
        snapshots.push(fallback)
        console.warn(
          `[${target.code}] ThunderAPI failed (${thunderMessage}); recorded public fallback snapshot.`,
        )
      } catch (fallbackError) {
        const fallbackMessage =
          fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
        errors.push(
          `${target.code}: ThunderAPI failed (${thunderMessage}); public fallback failed (${fallbackMessage})`,
        )
      }
    }
    if (index < SQUADRONS.length - 1 && config.requestDelayMs > 0) {
      await Bun.sleep(config.requestDelayMs)
    }
  }

  const capturedAt = now().toISOString()
  const result = recordStatusPoll(db, {
    startedAt,
    capturedAt,
    snapshots,
    errors,
  })
  if (dependencies.appendEvents !== undefined) {
    dependencies.appendEvents(result.events)
  } else {
    appendJsonl(config.eventsPath, result.events)
  }
  return result
}

import type { StatusRecordResult } from './record'
import type { StatusEventJson } from './events'

function printEvent(event: StatusEventJson): void {
  const subject =
    event.nickname ?? event.uid ?? event.member_key ?? event.squadron_id
  let detail = ''
  if (event.event_type === 'rating_changed' || event.event_type === 'activity_changed') {
    const before = event.details.before
    const after = event.details.after
    const delta = event.details.delta
    detail = ` ${String(before)} -> ${String(after)} (${typeof delta === 'number' && delta > 0 ? '+' : ''}${String(delta)})`
  } else if (event.event_type === 'member_transferred') {
    detail = ` ${String(event.details.from_squadron_code)} -> ${String(event.details.to_squadron_code)}`
  } else if (event.event_type === 'squadron_stats_changed') {
    const changes = event.details.changes
    if (typeof changes === 'object' && changes !== null) {
      detail =
        ' ' +
        Object.entries(changes as Record<string, { before: unknown; after: unknown }>)
          .map(([key, value]) => `${key}: ${String(value.before)} -> ${String(value.after)}`)
          .join(', ')
    }
  } else if (event.event_type === 'nickname_changed') {
    detail = ` ${String(event.details.before)} -> ${String(event.details.after)}`
  } else if (event.event_type === 'role_changed') {
    detail = ` ${String(event.details.role_before ?? event.details.rank_before)} -> ${String(event.details.role_after ?? event.details.rank_after)}`
  } else if (event.event_type === 'season_reset') {
    detail = ` season ${String(event.details.before_season_id)} -> ${String(event.details.after_season_id)}`
  }
  console.log(`  [${event.squadron_id}] ${event.event_type}: ${subject}${detail}`)
}

export function printStatusResult(result: StatusRecordResult): void {
  if (!result.ok) {
    console.log(
      `Poll #${result.pollRunId} completed with ${result.errors.length} error(s): ${result.errors.join(' | ')}`,
    )
  } else {
    console.log(`Poll #${result.pollRunId} ok: squadrons=${result.squadronsOk}, events=${result.events.length}`)
  }
  for (const event of result.events) {
    printEvent(event)
  }
}

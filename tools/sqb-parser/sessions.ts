export type SqbSessionId = 'EU' | 'NA'

export interface SqbSessionWindow {
  id: SqbSessionId
  label: string
  startMinute: number
  endMinute: number
}

export interface SqbSessionConfig {
  monitorEu: boolean
  monitorNa: boolean
  graceMinutes: number
}

/**
 * Fixed UTC squadron-battles windows. These are constants, not derived from
 * the deprecated ThunderAPI "current session" endpoint.
 */
export const SQB_SESSIONS: readonly SqbSessionWindow[] = [
  { id: 'EU', label: 'EU 14:00-22:00 UTC', startMinute: 14 * 60, endMinute: 22 * 60 },
  { id: 'NA', label: 'NA 01:00-07:00 UTC', startMinute: 60, endMinute: 7 * 60 },
]

export const SQB_GRACE_MINUTES = 60

function minuteOfDayUtc(now: Date): number {
  return now.getUTCHours() * 60 + now.getUTCMinutes() + now.getUTCSeconds() / 60
}

export function enabledSessionWindows(config: SqbSessionConfig): SqbSessionWindow[] {
  return SQB_SESSIONS.filter((session) =>
    session.id === 'EU' ? config.monitorEu : config.monitorNa,
  )
}

export function activeSessionWindows(
  now: Date,
  windows: readonly SqbSessionWindow[],
  graceMinutes = SQB_GRACE_MINUTES,
): SqbSessionWindow[] {
  const minute = minuteOfDayUtc(now)
  return windows.filter(
    (session) => minute >= session.startMinute && minute < session.endMinute + graceMinutes,
  )
}

export function isWithinMonitoringWindow(
  now: Date,
  windows: readonly SqbSessionWindow[],
  graceMinutes = SQB_GRACE_MINUTES,
): boolean {
  return activeSessionWindows(now, windows, graceMinutes).length > 0
}

export function isWithinGracePeriod(
  now: Date,
  windows: readonly SqbSessionWindow[],
  graceMinutes = SQB_GRACE_MINUTES,
): boolean {
  const minute = minuteOfDayUtc(now)
  return windows.some(
    (session) => minute >= session.endMinute && minute < session.endMinute + graceMinutes,
  )
}

export function nextWindowStartUtc(
  now: Date,
  windows: readonly SqbSessionWindow[],
): Date | null {
  if (windows.length === 0) {
    return null
  }
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const currentMinute = minuteOfDayUtc(now)
  let best: number | null = null
  for (const session of windows) {
    for (const dayOffset of [0, 1]) {
      const startMs = dayStart + dayOffset * 86_400_000 + session.startMinute * 60_000
      if (startMs > now.getTime() - 1 && startMs >= dayStart + currentMinute * 60_000) {
        if (startMs <= now.getTime()) {
          continue
        }
        if (best === null || startMs < best) {
          best = startMs
        }
      }
    }
  }
  return best === null ? null : new Date(best)
}

export function describeMonitoringSchedule(
  windows: readonly SqbSessionWindow[],
  graceMinutes = SQB_GRACE_MINUTES,
): string {
  if (windows.length === 0) {
    return 'no session windows enabled'
  }
  return windows.map((session) => `${session.label} (+${graceMinutes}m)`).join(', ')
}

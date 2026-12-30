import { describe, expect, test } from 'bun:test'
import {
  activeSessionWindows,
  enabledSessionWindows,
  isWithinGracePeriod,
  isWithinMonitoringWindow,
  nextWindowStartUtc,
  SQB_SESSIONS,
} from './sessions'

const EU = SQB_SESSIONS.find((session) => session.id === 'EU')!
const NA = SQB_SESSIONS.find((session) => session.id === 'NA')!

function utc(hour: number, minute = 0, day = 30): Date {
  return new Date(Date.UTC(2026, 11, day, hour, minute))
}

describe('SQB session windows', () => {
  test('default config enables EU only', () => {
    const windows = enabledSessionWindows({ monitorEu: true, monitorNa: false, graceMinutes: 60 })
    expect(windows.map((window) => window.id)).toEqual(['EU'])
  })

  test('EU window runs 14:00-22:00 UTC inclusive of 60m grace after end', () => {
    expect(activeSessionWindows(utc(13, 59), [EU]).length).toBe(0)
    expect(activeSessionWindows(utc(14, 0), [EU]).length).toBe(1)
    expect(activeSessionWindows(utc(22, 59), [EU]).length).toBe(1)
    expect(isWithinGracePeriod(utc(22, 30), [EU])).toBe(true)
    expect(activeSessionWindows(utc(23, 0), [EU]).length).toBe(0)
  })

  test('NA window runs 01:00-07:00 UTC with grace and is off unless enabled', () => {
    expect(isWithinMonitoringWindow(utc(3, 0), [NA], 60)).toBe(true)
    expect(isWithinMonitoringWindow(utc(7, 30), [NA], 60)).toBe(true)
    expect(isWithinMonitoringWindow(utc(8, 0), [NA], 60)).toBe(false)
    const defaults = enabledSessionWindows({ monitorEu: true, monitorNa: false, graceMinutes: 60 })
    expect(isWithinMonitoringWindow(utc(3, 0), defaults, 60)).toBe(false)
  })

  test('finds the next window start later today or tomorrow', () => {
    expect(nextWindowStartUtc(utc(10), [EU])?.toISOString()).toBe('2026-12-30T14:00:00.000Z')
    expect(nextWindowStartUtc(utc(23), [EU])?.toISOString()).toBe('2026-12-31T14:00:00.000Z')
    expect(nextWindowStartUtc(utc(12), [EU, NA])?.toISOString()).toBe('2026-12-30T14:00:00.000Z')
    expect(nextWindowStartUtc(utc(2), [EU, NA])?.toISOString()).toBe('2026-12-30T14:00:00.000Z')
    expect(nextWindowStartUtc(utc(23), [NA])?.toISOString()).toBe('2026-12-31T01:00:00.000Z')
    expect(nextWindowStartUtc(utc(23), [])).toBeNull()
  })
})

import { describe, expect, test } from 'bun:test'
import { nextAlignedPollTime, nextAlignedPollTimeStrictlyAfter } from './schedule'

const TEN_MIN = 600_000

describe('schedule', () => {
  test('aligns to the next clock boundary', () => {
    const now = Date.UTC(2026, 11, 30, 12, 3, 15)
    const target = nextAlignedPollTime(now, TEN_MIN, 0, () => 0)
    expect(new Date(target).toISOString()).toBe('2026-12-30T12:10:00.000Z')
    expect(target % TEN_MIN).toBe(0)
  })

  test('adds bounded jitter after the boundary', () => {
    const now = Date.UTC(2026, 11, 30, 12, 10)
    const target = nextAlignedPollTime(now, TEN_MIN, 15_000, () => 0.5)
    expect(target - Date.UTC(2026, 11, 30, 12, 20)).toBe(7_500)
  })

  test('strictly moves past now when jitter would land in the past', () => {
    const now = Date.UTC(2026, 11, 30, 12, 10, 0, 5)
    const target = nextAlignedPollTimeStrictlyAfter(now, TEN_MIN, 0, () => 0)
    expect(new Date(target).toISOString()).toBe('2026-12-30T12:20:00.000Z')
  })
})

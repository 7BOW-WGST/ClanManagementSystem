import { describe, expect, test } from 'bun:test'
import type { LogsConfig } from './config'
import {
  fetchLogsPage,
  normalizeClanLog,
  parseLogsPage,
  ThunderApiError,
} from './thunderapi'

function testConfig(overrides: Partial<LogsConfig> = {}): LogsConfig {
  return {
    thunderApiUrl: 'https://thunderapi.example',
    tokens: { '7BOW': null, '7BOWs': null, '7BOWr': null },
    pageLimit: 50,
    maxPagesPerClan: 5,
    requestTimeoutMs: 5_000,
    requestRetries: 2,
    requestDelayMs: 0,
    dbPath: ':memory:',
    snapshotPath: '',
    userAgent: 'TestAgent/1.0',
    ...overrides,
  }
}

function rawLog(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    timestamp: 1_700_000_000,
    action: { value: 4, detail: 'Squadron info changed' },
    ...overrides,
  }
}

describe('log parsing and normalization', () => {
  test('parses logs page and rejects malformed payloads', () => {
    const page = parseLogsPage({ last_log: 'mark-1', logs: [rawLog()] })
    expect(page.lastLog).toBe('mark-1')
    expect(page.logs).toHaveLength(1)
    expect(parseLogsPage({ logs: [] }).lastLog).toBeNull()
    expect(() => parseLogsPage(null)).toThrow(ThunderApiError)
    expect(() => parseLogsPage({ last_log: 'x' })).toThrow(ThunderApiError)
    expect(() => parseLogsPage({ logs: ['not-object'] })).toThrow(ThunderApiError)
  })

  test('distinguishes member leave from member kicked for action 0', () => {
    const leave = normalizeClanLog(
      '1039903',
      '7BOW',
      rawLog({
        action: { value: 0, detail: 'Kick user/Leave' },
        affected: { id: '10', nickname: 'Leaver' },
      }),
    )
    expect(leave.eventType).toBe('member_left')
    expect(leave.affectedId).toBe('10')

    const kicked = normalizeClanLog(
      '1039903',
      '7BOW',
      rawLog({
        action: { value: 0, detail: 'Kick user/Leave' },
        admin: { id: '1', nickname: 'Commander' },
        affected: { id: '10', nickname: 'Kicked' },
      }),
    )
    expect(kicked.eventType).toBe('member_kicked')
    expect(kicked.adminId).toBe('1')
    expect(kicked.affectedId).toBe('10')
  })

  test('normalizes accept, role change, reject, info, create, and unknown actions', () => {
    const accepted = normalizeClanLog(
      '1039903',
      '7BOW',
      rawLog({
        action: { value: 1, detail: 'Accept membership request' },
        admin: { id: '1', nickname: 'Commander' },
        affected: { id: '2', nickname: 'Recruit' },
      }),
    )
    expect(accepted.eventType).toBe('member_accepted')

    const roleCamel = normalizeClanLog(
      '1039903',
      '7BOW',
      rawLog({
        action: { value: 2, detail: 'Role change' },
        admin: { id: '1', nickname: 'Commander' },
        affected: { id: '2', nickname: 'Recruit' },
        roleChange: { old: 'Private', new: 'Officer' },
      }),
    )
    expect(roleCamel.eventType).toBe('role_changed')
    expect(roleCamel.oldRole).toBe('Private')
    expect(roleCamel.newRole).toBe('Officer')

    const roleSnake = normalizeClanLog(
      '1039903',
      '7BOW',
      rawLog({
        action: { value: 2, detail: 'Role change' },
        role_change: { old: 'Officer', new: 'Deputy' },
      }),
    )
    expect(roleSnake.oldRole).toBe('Officer')
    expect(roleSnake.newRole).toBe('Deputy')

    const rejected = normalizeClanLog(
      '1039903',
      '7BOW',
      rawLog({
        action: { value: 3, detail: 'Rejected membership request' },
        comment: 'No thanks',
      }),
    )
    expect(rejected.eventType).toBe('applicant_rejected')
    expect(rejected.comment).toBe('No thanks')

    const info = normalizeClanLog(
      '1039903',
      '7BOW',
      rawLog({ tag: '7BOW', status: 'active' }),
    )
    expect(info.eventType).toBe('info_changed')
    expect(info.details).toEqual({ tag: '7BOW', status: 'active' })

    const created = normalizeClanLog(
      '1039903',
      '7BOW',
      rawLog({
        action: { value: 5, detail: 'Squadron created' },
        info: { name: '7 Brygada', tag: '7BOW', type: 0 },
      }),
    )
    expect(created.eventType).toBe('clan_created')
    expect(created.details.info).toEqual({ name: '7 Brygada', tag: '7BOW', type: 0 })

    const unknown = normalizeClanLog(
      '1039903',
      '7BOW',
      rawLog({ action: { value: 99, detail: 'Mystery' } }),
    )
    expect(unknown.eventType).toBe('other')
  })

  test('fingerprints duplicate entries with stable duplicate indices', () => {
    const first = normalizeClanLog('1039903', '7BOW', rawLog(), 1)
    const second = normalizeClanLog('1039903', '7BOW', rawLog(), 2)
    expect(first.fingerprint).toBe(second.fingerprint)
    expect(first.logKey).not.toBe(second.logKey)
    const other = normalizeClanLog('1093515', '7BOWs', rawLog(), 1)
    expect(other.logKey).not.toBe(first.logKey)
  })
})

describe('fetchLogsPage', () => {
  test('sends auth, limit, and fromEntry and parses response', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = []
    const config = testConfig({ pageLimit: 25, requestRetries: 0 })
    const fakeFetch = async (
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({ url: String(input), headers })
      return new Response(
        JSON.stringify({ last_log: 'mark-2', logs: [rawLog()] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    const page = await fetchLogsPage(
      config,
      '1039903',
      'secret-token',
      'mark-1',
      { fetchImpl: fakeFetch, sleep: async () => {} },
    )
    expect(page.lastLog).toBe('mark-2')
    expect(page.logs).toHaveLength(1)
    expect(calls).toHaveLength(1)
    const calledUrl = new URL(calls[0]?.url ?? '')
    expect(calledUrl.pathname).toBe('/v1/clans/logs/1039903')
    expect(calledUrl.searchParams.get('limit')).toBe('25')
    expect(calledUrl.searchParams.get('fromEntry')).toBe('mark-1')
    expect(calls[0]?.headers.Authorization).toBe('Bearer secret-token')
  })

  test('retries 500/429 with backoff and gives up with status', async () => {
    const config = testConfig({ requestRetries: 2 })
    let attempts = 0
    const sleeps: number[] = []
    const failing = async (): Promise<Response> => {
      attempts += 1
      return new Response('boom', { status: attempts < 3 ? 429 : 503 })
    }

    let caught: unknown = null
    try {
      await fetchLogsPage(config, '1039903', null, null, {
        fetchImpl: failing,
        sleep: async (ms) => {
          sleeps.push(ms)
        },
      })
    } catch (error) {
      caught = error
    }
    expect(attempts).toBe(3)
    expect(sleeps).toEqual([5_000, 10_000])
    expect(caught).toBeInstanceOf(ThunderApiError)
    expect((caught as ThunderApiError).status).toBe(503)
  })

  test('honors Retry-After on 429 and uses longer 429 backoff by default', async () => {
    const config = testConfig({ requestRetries: 1 })
    let attempts = 0
    const sleeps: number[] = []
    const limited = async (): Promise<Response> => {
      attempts += 1
      if (attempts === 1) {
        return new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '7' },
        })
      }
      return new Response(JSON.stringify({ last_log: 'ok', logs: [] }), { status: 200 })
    }
    const page = await fetchLogsPage(config, '1039903', null, null, {
      fetchImpl: limited,
      sleep: async (ms) => {
        sleeps.push(ms)
      },
    })
    expect(page.lastLog).toBe('ok')
    expect(sleeps).toEqual([7_000])

    const noHeaderSleeps: number[] = []
    let noHeaderAttempts = 0
    const limitedNoHeader = async (): Promise<Response> => {
      noHeaderAttempts += 1
      return new Response('rate limited', { status: 429 })
    }
    await expect(
      fetchLogsPage(testConfig({ requestRetries: 1 }), '1039903', null, null, {
        fetchImpl: limitedNoHeader,
        sleep: async (ms) => {
          noHeaderSleeps.push(ms)
        },
      }),
    ).rejects.toBeInstanceOf(ThunderApiError)
    expect(noHeaderAttempts).toBe(2)
    expect(noHeaderSleeps).toEqual([5_000])
  })

  test('does not retry HTTP 500 because harvest reduces the page size instead', async () => {
    const config = testConfig({ requestRetries: 3 })
    let attempts = 0
    const failing = async (): Promise<Response> => {
      attempts += 1
      return new Response('count too large', { status: 500 })
    }
    let caught: unknown = null
    try {
      await fetchLogsPage(config, '1093515', null, null, {
        fetchImpl: failing,
        sleep: async () => {},
      })
    } catch (error) {
      caught = error
    }
    expect(attempts).toBe(1)
    expect((caught as ThunderApiError).status).toBe(500)
  })

  test('does not retry non-retryable 401', async () => {
    const config = testConfig({ requestRetries: 3 })
    let attempts = 0
    const failing = async (): Promise<Response> => {
      attempts += 1
      return new Response('nope', { status: 401 })
    }
    let caught: unknown = null
    try {
      await fetchLogsPage(config, '1039903', 'bad', null, {
        fetchImpl: failing,
        sleep: async () => {},
      })
    } catch (error) {
      caught = error
    }
    expect(attempts).toBe(1)
    expect((caught as ThunderApiError).status).toBe(401)
  })
})

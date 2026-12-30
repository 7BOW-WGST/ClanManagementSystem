import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LogsConfig } from './config'
import {
  loadClanFetchRuns,
  loadLatestHarvestRun,
  openLogsDatabase,
  type ClanLogRow,
} from './db'
import { harvestLogs } from './harvest'
import type { SquadronTarget } from './squadrons'
import { ThunderApiError, type RawClanLog, type ThunderLogsPage } from './thunderapi'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wt-logs-test-'))
  tempDirs.push(dir)
  return dir
}

function testConfig(overrides: Partial<LogsConfig> = {}): LogsConfig {
  return {
    thunderApiUrl: 'https://thunderapi.example',
    tokens: { '7BOW': 'token-7bow', '7BOWs': null, '7BOWr': null },
    pageLimit: 2,
    maxPagesPerClan: 10,
    requestTimeoutMs: 5_000,
    requestRetries: 0,
    requestDelayMs: 0,
    dbPath: ':memory:',
    snapshotPath: '',
    userAgent: 'TestAgent/1.0',
    ...overrides,
  }
}

function log(
  timestamp: number,
  actionValue: number,
  detail: string,
  extra: Record<string, unknown> = {},
): RawClanLog {
  return { timestamp, action: { value: actionValue, detail }, ...extra }
}

describe('harvestLogs', () => {
  test('paginates all clans, normalizes events, writes DB and snapshot', async () => {
    const dir = tempDir()
    const snapshotPath = join(dir, 'out', 'warthunder-logs.json')
    const db = openLogsDatabase(':memory:')
    const calls: Array<{ code: string; token: string | null; fromEntry: string | null }> = []
    const pagesByClan: Record<string, Record<string, ThunderLogsPage>> = {
      '7BOW': {
        start: {
          lastLog: 'mark-1',
          logs: [
            log(300, 2, 'Role change', {
              admin: { id: '1', nickname: 'Leader' },
              affected: { id: '2', nickname: 'Member' },
              roleChange: { old: 'Private', new: 'Officer' },
            }),
            log(299, 1, 'Accept membership request', {
              admin: { id: '1', nickname: 'Leader' },
              affected: { id: '3', nickname: 'Recruit' },
            }),
          ],
        },
        'mark-1': {
          lastLog: null,
          logs: [
            log(298, 0, 'Kick user/Leave', {
              admin: { id: '1', nickname: 'Leader' },
              affected: { id: '4', nickname: 'Kicked' },
            }),
            log(297, 0, 'Kick user/Leave', {
              affected: { id: '5', nickname: 'Leaver' },
            }),
          ],
        },
      },
      '7BOWs': {
        start: {
          lastLog: 's-1',
          logs: [log(200, 4, 'Squadron info changed', { tag: '7BOWs' })],
        },
      },
      '7BOWr': {
        start: {
          lastLog: 'r-1',
          logs: [log(100, 4, 'Squadron info changed', { tag: '7BOWr' })],
        },
      },
    }

    try {
      const result = await harvestLogs(
        db,
        testConfig({ snapshotPath }),
        {
          now: () => new Date('2026-12-30T12:00:00.000Z'),
          fetchPage: async (target, token, fromEntry) => {
            calls.push({ code: target.code, token, fromEntry })
            const key = fromEntry ?? 'start'
            const page = pagesByClan[target.code]?.[key]
            if (page === undefined) {
              throw new Error(`unexpected page ${target.code}/${key}`)
            }
            return page
          },
        },
      )
      expect(result.ok).toBe(true)
      expect(result.snapshot.meta.total_logs).toBe(6)
      expect(result.snapshotPath).toBe(snapshotPath)
      expect(existsSync(snapshotPath)).toBe(true)
      const saved = JSON.parse(readFileSync(snapshotPath, 'utf8')) as typeof result.snapshot
      expect(saved.meta.squadrons).toHaveLength(3)
      expect(saved.logs).toHaveLength(6)

      // Token passed only for 7BOW; others anonymous info_only.
      expect(calls.filter((call) => call.code === '7BOW').map((call) => call.token)).toEqual([
        'token-7bow',
        'token-7bow',
      ])
      expect(calls.filter((call) => call.code === '7BOWs').every((call) => call.token === null)).toBe(true)

      const run = loadLatestHarvestRun(db)
      expect(run?.ok).toBe(1)
      expect(run?.total_logs).toBe(6)
      const fetchRuns = loadClanFetchRuns(db, result.runId)
      expect(fetchRuns.find((item) => item.code === '7BOW')?.pages_fetched).toBe(2)
      expect(fetchRuns.find((item) => item.code === '7BOW')?.auth_mode).toBe('member_token')
      expect(fetchRuns.find((item) => item.code === '7BOWs')?.auth_mode).toBe('info_only')

      const rows = db
        .query<ClanLogRow, []>('SELECT * FROM clan_logs ORDER BY timestamp DESC')
        .all()
      expect(rows.map((row) => row.event_type)).toEqual([
        'role_changed',
        'member_accepted',
        'member_kicked',
        'member_left',
        'info_changed',
        'info_changed',
      ])
      const role = rows.find((row) => row.event_type === 'role_changed')
      expect(role?.old_role).toBe('Private')
      expect(role?.new_role).toBe('Officer')
      expect(role?.admin_nickname).toBe('Leader')
    } finally {
      db.close()
    }
  })

  test('treats tail HTTP 500 as end of history and keeps partial results', async () => {
    const db = openLogsDatabase(':memory:')
    try {
      const result = await harvestLogs(db, testConfig(), {
        now: () => new Date('2026-12-30T12:00:00.000Z'),
        fetchPage: async (target, _token, fromEntry) => {
          if (target.code !== '7BOW') {
            return { lastLog: 'only', logs: [log(10, 4, 'Squadron info changed')] }
          }
          if (fromEntry === null) {
            return {
              lastLog: 'mark-1',
              logs: [
                log(30, 2, 'Role change', { roleChange: { old: 'Private', new: 'Sergeant' } }),
                log(29, 4, 'Squadron info changed'),
              ],
            }
          }
          throw new ThunderApiError('Internal Server Error', 500)
        },
      })
      expect(result.ok).toBe(true)
      const bown = result.snapshot.meta.squadrons.find((item) => item.code === '7BOW')
      expect(bown?.fetch_status).toBe('ok')
      expect(bown?.stop_reason).toBe('tail_http_500')
      expect(bown?.warning).toContain('HTTP 500')
      expect(bown?.logs_fetched).toBe(2)
      expect(result.snapshot.meta.warnings.some((warning) => warning.startsWith('7BOW:'))).toBe(true)
    } finally {
      db.close()
    }
  })

  test('adapts page size down on HTTP 500 so short histories are fully fetched', async () => {
    const db = openLogsDatabase(':memory:')
    try {
      // Three logs available; requests larger than what remains return HTTP 500.
      const allLogs = [
        log(300, 2, 'Role change', { roleChange: { old: 'Private', new: 'Officer' } }),
        log(200, 1, 'Accept membership request', { affected: { id: '2', nickname: 'Recruit' } }),
        log(100, 0, 'Kick user/Leave', { affected: { id: '3', nickname: 'Leaver' } }),
      ]
      const limitsSeen: number[] = []
      const result = await harvestLogs(db, testConfig({ pageLimit: 4, requestRetries: 0 }), {
        now: () => new Date('2026-12-30T12:00:00.000Z'),
        fetchPage: async (target, _token, fromEntry, limit): Promise<ThunderLogsPage> => {
          if (target.code !== '7BOW') return { lastLog: 'x', logs: [] }
          limitsSeen.push(limit)
          const startIndex =
            fromEntry === null
              ? 0
              : Number(fromEntry.replace('idx-', ''))
          const remaining = allLogs.slice(startIndex)
          if (remaining.length === 0 || remaining.length < limit) {
            throw new ThunderApiError('Internal Server Error', 500)
          }
          const pageLogs = remaining.slice(0, limit)
          const lastIndex = startIndex + pageLogs.length
          return { lastLog: `idx-${lastIndex}`, logs: pageLogs }
        },
      })
      const bown = result.snapshot.meta.squadrons.find((item) => item.code === '7BOW')
      expect(bown?.fetch_status).toBe('ok')
      expect(bown?.logs_fetched).toBe(3)
      expect(bown?.stop_reason).toBe('tail_http_500')
      expect(limitsSeen.slice(0, 3)).toEqual([4, 2, 2])
      expect(bown?.action_counts).toMatchObject({
        role_changed: 1,
        member_accepted: 1,
        member_left: 1,
      })
    } finally {
      db.close()
    }
  })

  test('falls back to anonymous on rejected member token and records failure per clan', async () => {
    const db = openLogsDatabase(':memory:')
    try {
      const result = await harvestLogs(db, testConfig(), {
        now: () => new Date('2026-12-30T12:00:00.000Z'),
        fetchPage: async (target, token) => {
          if (target.code === '7BOW') {
            if (token !== null) {
              throw new ThunderApiError('Invalid token', 401)
            }
            return { lastLog: 'anon', logs: [log(40, 4, 'Squadron info changed')] }
          }
          if (target.code === '7BOWs') {
            throw new ThunderApiError('network down', null)
          }
          return { lastLog: 'r', logs: [log(20, 4, 'Squadron info changed')] }
        },
      })
      expect(result.ok).toBe(false)
      const bown = result.snapshot.meta.squadrons.find((item) => item.code === '7BOW')
      expect(bown?.auth_mode).toBe('info_only_fallback')
      expect(bown?.fetch_status).toBe('ok')
      expect(bown?.warning).toContain('Member token rejected')
      expect(bown?.logs_fetched).toBe(1)
      const bowns = result.snapshot.meta.squadrons.find((item) => item.code === '7BOWs')
      expect(bowns?.fetch_status).toBe('failed')
      expect(bowns?.error).toContain('network down')
      expect(result.snapshot.meta.squadrons.find((item) => item.code === '7BOWr')?.logs_fetched).toBe(1)
    } finally {
      db.close()
    }
  })

  test('preserves identical duplicate entries with stable keys across runs', async () => {
    const db = openLogsDatabase(':memory:')
    const duplicate = log(500, 4, 'Squadron info changed', { tag: '7BOW' })
    try {
      const first = await harvestLogs(db, testConfig({ pageLimit: 10, tokens: { '7BOW': null, '7BOWs': null, '7BOWr': null } }), {
        now: () => new Date('2026-12-30T12:00:00.000Z'),
        fetchPage: async (target): Promise<ThunderLogsPage> => {
          if (target.code !== '7BOW') return { lastLog: 'x', logs: [] }
          return { lastLog: 'm', logs: [duplicate, duplicate] }
        },
      })
      const keys1 = db
        .query<{ log_key: string; duplicate_index: number }, []>(
          "SELECT log_key, duplicate_index FROM clan_logs WHERE clan_id = '1039903' ORDER BY duplicate_index ASC",
        )
        .all()
      expect(keys1.map((row) => row.duplicate_index)).toEqual([1, 2])

      const second = await harvestLogs(db, testConfig({ pageLimit: 10, tokens: { '7BOW': null, '7BOWs': null, '7BOWr': null } }), {
        now: () => new Date('2026-12-30T12:10:00.000Z'),
        fetchPage: async (target): Promise<ThunderLogsPage> => {
          if (target.code !== '7BOW') return { lastLog: 'x', logs: [] }
          return { lastLog: 'm', logs: [log(600, 4, 'Squadron info changed'), duplicate, duplicate] }
        },
      })
      const keys2 = db
        .query<{ log_key: string; duplicate_index: number }, [string]>(
          'SELECT log_key, duplicate_index FROM clan_logs WHERE clan_id = ? ORDER BY duplicate_index ASC',
        )
        .all('1039903')
      expect(keys2.filter((row) => keys1.some((old) => old.log_key === row.log_key))).toHaveLength(2)
      expect(first.ok).toBe(true)
      expect(second.snapshot.meta.total_logs).toBe(3)
      const stored = db.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM clan_logs').get()
      expect(stored?.count).toBe(3)
    } finally {
      db.close()
    }
  })

  test('rebuilds WT log identities excluding applicant rejections and keeps latest nickname only', async () => {
    const db = openLogsDatabase(':memory:')
    try {
      await harvestLogs(db, testConfig({ pageLimit: 10 }), {
        now: () => new Date('2026-12-30T12:00:00.000Z'),
        fetchPage: async (target): Promise<ThunderLogsPage> => {
          if (target.code !== '7BOW') return { lastLog: 'x', logs: [] }
          return {
            lastLog: null,
            logs: [
              log(300, 1, 'Accept membership request', {
                affected: { id: '10', nickname: 'NewName' },
              }),
              log(200, 2, 'Role change', {
                affected: { id: '10', nickname: 'OldName' },
                roleChange: { old: 'Private', new: 'Officer' },
              }),
              log(250, 0, 'Kick user/Leave', {
                admin: { id: '1', nickname: 'Leader' },
                affected: { id: '20', nickname: 'Leaver' },
              }),
              log(400, 3, 'Rejected membership request', {
                affected: { id: '10', nickname: 'ApplicantName' },
                comment: 'no',
              }),
            ],
          }
        },
      })
      const rows = db
        .query<
          {
            wt_id: string
            latest_nickname: string
            latest_nickname_at: string
            first_seen_at: string
            last_seen_at: string
            event_count: number
            action_counts_json: string
            clans_json: string
          },
          []
        >('SELECT * FROM wt_log_identities ORDER BY wt_id ASC')
        .all()
      expect(rows.map((row) => row.wt_id)).toEqual(['10', '20'])
      const first = rows[0]
      expect(first?.latest_nickname).toBe('NewName')
      expect(first?.latest_nickname_at).toBe('1970-01-01T00:05:00.000Z')
      expect(first?.event_count).toBe(2)
      expect(JSON.parse(first?.action_counts_json ?? '{}')).toEqual({
        member_accepted: 1,
        role_changed: 1,
      })
      expect(JSON.parse(first?.clans_json ?? '[]')).toEqual(['7BOW'])
      // Applicant rejection at timestamp 400 must not overwrite nickname or add an event.
      expect(first?.last_seen_at).toBe('1970-01-01T00:05:00.000Z')
      expect(rows[1]?.latest_nickname).toBe('Leaver')
      expect(rows[1]?.event_count).toBe(1)
    } finally {
      db.close()
    }
  })

  test('continues past a short page while last_log advances', async () => {
    const db = openLogsDatabase(':memory:')
    try {
      const result = await harvestLogs(db, testConfig({ pageLimit: 50 }), {
        now: () => new Date('2026-12-30T12:00:00.000Z'),
        fetchPage: async (target, _token, fromEntry): Promise<ThunderLogsPage> => {
          if (target.code !== '7BOW') {
            return { lastLog: 'other', logs: [log(1, 4, 'Squadron info changed')] }
          }
          if (fromEntry === null) {
            // Short page (1 of 50) because ThunderAPI dropped an unknown action;
            // older history still exists.
            return { lastLog: 'mark-1', logs: [log(20, 1, 'Accept membership request')] }
          }
          if (fromEntry === 'mark-1') {
            return {
              lastLog: null,
              logs: [log(10, 2, 'Role change', { roleChange: { old: 'Private', new: 'Officer' } })],
            }
          }
          return { lastLog: null, logs: [] }
        },
      })
      const bown = result.snapshot.meta.squadrons.find((item) => item.code === '7BOW')
      expect(bown?.logs_fetched).toBe(2)
      expect(bown?.pages_fetched).toBe(2)
      expect(bown?.stop_reason).toBe('no_mark')
      expect(bown?.action_counts).toMatchObject({ member_accepted: 1, role_changed: 1 })
    } finally {
      db.close()
    }
  })

  test('stops on repeated mark and respects page cap', async () => {
    const db = openLogsDatabase(':memory:')
    try {
      const result = await harvestLogs(db, testConfig({ pageLimit: 2 }), {
        now: () => new Date('2026-12-30T12:00:00.000Z'),
        fetchPage: async (target, _token, fromEntry): Promise<ThunderLogsPage> => {
          if (target.code !== '7BOW') {
            return { lastLog: 'same', logs: [log(1, 4, 'Squadron info changed')] }
          }
          if (fromEntry === null) {
            return { lastLog: 'same', logs: [log(10, 4, 'Squadron info changed'), log(9, 4, 'Squadron info changed')] }
          }
          return { lastLog: 'same', logs: [log(8, 4, 'Squadron info changed'), log(7, 4, 'Squadron info changed')] }
        },
      })
      const bown = result.snapshot.meta.squadrons.find((item) => item.code === '7BOW')
      expect(bown?.stop_reason).toBe('repeated_mark')
      const others = result.snapshot.meta.squadrons.filter((item) => item.code !== '7BOW')
      expect(others.every((item) => item.stop_reason === 'repeated_mark')).toBe(true)
      const run = loadLatestHarvestRun(db)
      expect(run?.id).toBe(result.runId)
      expect(result.snapshot.meta.squadrons.filter((item) => item.code !== '7BOW').every((item) => item.fetch_status === 'ok')).toBe(true)
      const calls: Array<{ target: SquadronTarget; fromEntry: string | null }> = []
      await harvestLogs(db, testConfig({ pageLimit: 1, maxPagesPerClan: 1 }), {
        fetchPage: async (target, _token, fromEntry) => {
          calls.push({ target, fromEntry })
          return { lastLog: 'next', logs: [log(1, 4, 'Squadron info changed')] }
        },
      })
      expect(calls.every((call) => call.fromEntry === null)).toBe(true)
      const capped = db
        .query<{ stop_reason: string; fetch_status: string }, []>(
          "SELECT stop_reason, fetch_status FROM clan_fetch_runs WHERE harvest_run_id = (SELECT MAX(id) FROM harvest_runs) AND code = '7BOW'",
        )
        .get()
      expect(capped).toEqual({ stop_reason: 'page_cap', fetch_status: 'partial' })
    } finally {
      db.close()
    }
  })
})

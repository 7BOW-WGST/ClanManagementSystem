import type { LogsConfig } from './config'
import type { SquadronCode } from './squadrons'

export type RawClanLog = Record<string, unknown>

export interface ThunderLogsPage {
  lastLog: string | null
  logs: RawClanLog[]
}

export interface NormalizedLog {
  logKey: string
  clanId: string
  code: SquadronCode
  fingerprint: string
  duplicateIndex: number
  timestamp: number
  eventAt: string
  actionValue: number
  actionDetail: string
  eventType:
    | 'member_left'
    | 'member_kicked'
    | 'member_accepted'
    | 'role_changed'
    | 'applicant_rejected'
    | 'info_changed'
    | 'clan_created'
    | 'other'
  adminId: string | null
  adminNickname: string | null
  affectedId: string | null
  affectedNickname: string | null
  oldRole: string | null
  newRole: string | null
  comment: string | null
  details: Record<string, unknown>
  raw: RawClanLog
}

export class ThunderApiError extends Error {
  status: number | null

  constructor(message: string, status: number | null) {
    super(message)
    this.name = 'ThunderApiError'
    this.status = status
  }
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>

export interface FetchLogsOptions {
  fetchImpl?: FetchLike
  sleep?: (ms: number) => Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function idString(value: unknown): string | null {
  if (typeof value === 'string' && value !== '') {
    return value
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return null
}

function parseUserEntry(value: unknown): { id: string; nickname: string } | null {
  if (!isRecord(value)) {
    return null
  }
  const id = idString(value.id)
  if (id === null) {
    return null
  }
  return { id, nickname: optionalString(value.nickname) ?? '' }
}

export function parseLogsPage(raw: unknown): ThunderLogsPage {
  if (!isRecord(raw)) {
    throw new ThunderApiError('ThunderAPI logs response is not an object.', null)
  }
  if (!Array.isArray(raw.logs)) {
    throw new ThunderApiError('ThunderAPI logs response is missing logs.', null)
  }
  const logs: RawClanLog[] = []
  for (const item of raw.logs) {
    if (!isRecord(item)) {
      throw new ThunderApiError('ThunderAPI logs response contains a non-object log entry.', null)
    }
    logs.push(item)
  }
  const lastLog = optionalString(raw.last_log)
  return { lastLog: lastLog === '' ? null : lastLog, logs }
}

function retryableStatus(status: number): boolean {
  // ThunderAPI returns HTTP 500 when the requested page size exceeds the
  // remaining log count; harvest.ts handles that by reducing the page size.
  // 429 and transient gateway errors are retried here.
  return status === 429 || status === 502 || status === 503 || status === 504
}

function retryAfterMs(response: Response): number | null {
  const raw = response.headers.get('retry-after')
  if (raw === null || raw.trim() === '') {
    return null
  }
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(120_000, Math.ceil(seconds * 1000))
  }
  const parsedDate = Date.parse(raw)
  if (Number.isFinite(parsedDate)) {
    return Math.min(120_000, Math.max(0, parsedDate - Date.now()))
  }
  return null
}

function retryDelayMs(status: number | null, attempt: number, response?: Response): number {
  if (status === 429) {
    const headerMs = response === undefined ? null : retryAfterMs(response)
    if (headerMs !== null) {
      return Math.max(1_000, headerMs)
    }
    // Shared clan bucket is 30/min by default; wait long enough for the
    // rolling window to free up instead of burning retries immediately.
    return Math.min(120_000, 5_000 * 2 ** attempt)
  }
  return Math.min(30_000, 1_000 * 2 ** attempt)
}

function buildLogsUrl(
  config: LogsConfig,
  clanId: string,
  fromEntry: string | null,
): string {
  const url = new URL(`${config.thunderApiUrl}/v1/clans/logs/${encodeURIComponent(clanId)}`)
  url.searchParams.set('limit', String(config.pageLimit))
  if (fromEntry !== null) {
    url.searchParams.set('fromEntry', fromEntry)
  }
  return url.toString()
}

export async function fetchLogsPage(
  config: LogsConfig,
  clanId: string,
  token: string | null,
  fromEntry: string | null,
  options: FetchLogsOptions = {},
): Promise<ThunderLogsPage> {
  const fetchImpl = options.fetchImpl ?? fetch
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms))
  const url = buildLogsUrl(config, clanId, fromEntry)
  let lastError: Error | null = null

  for (let attempt = 0; attempt <= config.requestRetries; attempt += 1) {
    const headers: Record<string, string> = {
      'User-Agent': config.userAgent,
      Accept: 'application/json',
    }
    if (token !== null && token !== '') {
      headers.Authorization = `Bearer ${token}`
    }

    let response: Response
    try {
      response = await fetchImpl(url, {
        headers,
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      })
    } catch (error) {
      lastError = new ThunderApiError(
        `ThunderAPI request failed: ${error instanceof Error ? error.message : String(error)}`,
        null,
      )
      if (attempt >= config.requestRetries) {
        throw lastError
      }
      await sleep(retryDelayMs(null, attempt))
      continue
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      const message = `ThunderAPI logs ${response.status} ${response.statusText}${body === '' ? '' : `: ${body.slice(0, 200)}`}`
      lastError = new ThunderApiError(message, response.status)
      if (retryableStatus(response.status) && attempt < config.requestRetries) {
        await sleep(retryDelayMs(response.status, attempt, response))
        continue
      }
      throw lastError
    }

    try {
      return parseLogsPage(await response.json())
    } catch (error) {
      if (error instanceof ThunderApiError) {
        throw error
      }
      lastError = new ThunderApiError(
        `ThunderAPI logs returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
        null,
      )
      if (attempt >= config.requestRetries) {
        throw lastError
      }
      await sleep(retryDelayMs(null, attempt))
    }
  }

  throw lastError ?? new ThunderApiError('ThunderAPI logs request failed.', null)
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`
  }
  if (isRecord(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    return `{${entries.join(',')}}`
  }
  if (value === undefined) {
    return 'null'
  }
  return JSON.stringify(value)
}

export function fingerprintRawLog(raw: RawClanLog): string {
  return new Bun.CryptoHasher('sha256').update(canonicalJson(raw)).digest('hex')
}

export function makeLogKey(clanId: string, fingerprint: string, duplicateIndex: number): string {
  return new Bun.CryptoHasher('sha256')
    .update(`${clanId}|${fingerprint}|${duplicateIndex}`)
    .digest('hex')
}

function roleChangeField(raw: RawClanLog): { oldRole: string | null; newRole: string | null } {
  const value = isRecord(raw.roleChange)
    ? raw.roleChange
    : isRecord(raw.role_change)
      ? raw.role_change
      : null
  if (value === null) {
    return { oldRole: null, newRole: null }
  }
  return { oldRole: optionalString(value.old), newRole: optionalString(value.new) }
}

function eventTypeFor(
  actionValue: number,
  adminId: string | null,
  affectedId: string | null,
): NormalizedLog['eventType'] {
  switch (actionValue) {
    case 0:
      return adminId !== null && adminId !== affectedId ? 'member_kicked' : 'member_left'
    case 1:
      return 'member_accepted'
    case 2:
      return 'role_changed'
    case 3:
      return 'applicant_rejected'
    case 4:
      return 'info_changed'
    case 5:
      return 'clan_created'
    default:
      return 'other'
  }
}

const KNOWN_RAW_KEYS = new Set([
  'timestamp',
  'action',
  'admin',
  'affected',
  'roleChange',
  'role_change',
])

export function normalizeClanLog(
  clanId: string,
  code: SquadronCode,
  raw: RawClanLog,
  duplicateIndex = 1,
): NormalizedLog {
  const action = isRecord(raw.action) ? raw.action : {}
  const actionValue = optionalNumber(action.value) ?? -1
  const actionDetail = optionalString(action.detail) ?? 'Unknown action'
  const admin = parseUserEntry(raw.admin)
  const affected = parseUserEntry(raw.affected)
  const adminId = admin?.id ?? null
  const affectedId = affected?.id ?? null
  const { oldRole, newRole } = roleChangeField(raw)
  const details: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!KNOWN_RAW_KEYS.has(key) && value !== undefined && value !== null) {
      details[key] = value
    }
  }
  const timestamp = optionalNumber(raw.timestamp) ?? 0
  const fingerprint = fingerprintRawLog(raw)
  return {
    logKey: makeLogKey(clanId, fingerprint, duplicateIndex),
    clanId,
    code,
    fingerprint,
    duplicateIndex,
    timestamp,
    eventAt: new Date(timestamp * 1000).toISOString(),
    actionValue,
    actionDetail,
    eventType: eventTypeFor(actionValue, adminId, affectedId),
    adminId,
    adminNickname: admin?.nickname ?? null,
    affectedId,
    affectedNickname: affected?.nickname ?? null,
    oldRole,
    newRole,
    comment: optionalString(raw.comment),
    details,
    raw,
  }
}

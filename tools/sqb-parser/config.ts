import { isAbsolute, resolve } from 'node:path'

export interface SqbConfig {
  clanUrl: string
  clanId: string
  clanName: string
  leaderboardBaseUrl: string
  thunderApiUrl: string
  thunderApiToken: string | null
  monitorEu: boolean
  monitorNa: boolean
  sessionGraceMinutes: number
  autoResolvePendingThreshold: number
  autoResolveMaxPages: number
  pollIntervalMs: number
  pollJitterMs: number
  requestTimeoutMs: number
  requestRetries: number
  requestDelayMs: number
  opponentRatingWindow: number
  maxOpponentPages: number
  resolveRadiusPages: number
  resolveMaxPages: number
  dbPath: string
  eventsPath: string
  userAgent: string
}

export interface SqbConfigOverrides {
  dbPath?: string
  eventsPath?: string
  pollIntervalMs?: number
}

export const toolDir = import.meta.dir

function parseEnv(text: string): Map<string, string> {
  const values = new Map<string, string>()

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue
    }

    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed
    const separator = withoutExport.indexOf('=')
    if (separator <= 0) {
      continue
    }

    const key = withoutExport.slice(0, separator).trim()
    let value = withoutExport.slice(separator + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    values.set(key, value)
  }

  return values
}

async function loadLocalEnv(): Promise<void> {
  const envFile = Bun.file(resolve(toolDir, '.env'))
  if (!(await envFile.exists())) {
    return
  }

  const values = parseEnv(await envFile.text())
  for (const [key, value] of values) {
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value
    }
  }
}

function integerInRange(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim()
  if (raw === undefined || raw === '') {
    return fallback
  }

  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max} (got "${raw}").`)
  }
  return value
}

function localPath(value: string | undefined, fallback: string): string {
  const raw = value?.trim()
  const path = raw === undefined || raw === '' ? fallback : raw
  return isAbsolute(path) ? path : resolve(toolDir, path)
}

function httpUrl(name: string, value: string | undefined, fallback: string): string {
  const raw = value?.trim() || fallback
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`${name} must be a valid URL.`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${name} must use http or https.`)
  }
  return raw.replace(/\/+$/, '')
}

function requiredText(name: string, value: string | undefined, fallback: string): string {
  const raw = value?.trim()
  return raw === undefined || raw === '' ? fallback : raw
}

function booleanValue(name: string, value: string | undefined, fallback: boolean): boolean {
  const raw = value?.trim().toLowerCase()
  if (raw === undefined || raw === '') {
    return fallback
  }
  if (raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on') {
    return true
  }
  if (raw === 'false' || raw === '0' || raw === 'no' || raw === 'off') {
    return false
  }
  throw new Error(`${name} must be true or false (got "${value ?? ''}").`)
}

function optionalText(value: string | undefined): string | null {
  const raw = value?.trim()
  return raw === undefined || raw === '' ? null : raw
}

export async function loadConfig(overrides: SqbConfigOverrides = {}): Promise<SqbConfig> {
  await loadLocalEnv()

  return {
    clanUrl: httpUrl(
      'SQB_CLAN_URL',
      process.env.SQB_CLAN_URL,
      'https://warthunder.com/en/community/claninfo/7%20Brygada%20Obrony%20Wybrzeza',
    ),
    clanId: requiredText('SQB_CLAN_ID', process.env.SQB_CLAN_ID, '1039903'),
    clanName: requiredText('SQB_CLAN_NAME', process.env.SQB_CLAN_NAME, '7 Brygada Obrony Wybrzeza'),
    leaderboardBaseUrl: httpUrl(
      'SQB_LEADERBOARD_BASE_URL',
      process.env.SQB_LEADERBOARD_BASE_URL,
      'https://warthunder.com/en/community',
    ),
    thunderApiUrl: httpUrl(
      'SQB_THUNDERAPI_URL',
      process.env.SQB_THUNDERAPI_URL,
      'https://thunderapi.mahoyoshino.hu',
    ),
    thunderApiToken: optionalText(process.env.SQB_THUNDERAPI_TOKEN),
    monitorEu: booleanValue('SQB_MONITOR_EU', process.env.SQB_MONITOR_EU, true),
    monitorNa: booleanValue('SQB_MONITOR_NA', process.env.SQB_MONITOR_NA, false),
    sessionGraceMinutes: integerInRange('SQB_SESSION_GRACE_MINUTES', 60, 0, 240),
    autoResolvePendingThreshold: integerInRange('SQB_AUTO_RESOLVE_PENDING_THRESHOLD', 2, 1, 1000),
    autoResolveMaxPages: integerInRange('SQB_AUTO_RESOLVE_MAX_PAGES', 24, 1, 2000),
    pollIntervalMs:
      overrides.pollIntervalMs ??
      integerInRange('SQB_POLL_INTERVAL_MS', 60_000, 1_000, 3_600_000),
    pollJitterMs: integerInRange('SQB_POLL_JITTER_MS', 2_000, 0, 60_000),
    requestTimeoutMs: integerInRange('SQB_REQUEST_TIMEOUT_MS', 15_000, 1_000, 120_000),
    requestRetries: integerInRange('SQB_REQUEST_RETRIES', 2, 0, 5),
    requestDelayMs: integerInRange('SQB_REQUEST_DELAY_MS', 200, 0, 10_000),
    opponentRatingWindow: integerInRange('SQB_OPPONENT_RATING_WINDOW', 1_000, 0, 100_000),
    maxOpponentPages: integerInRange('SQB_MAX_OPPONENT_PAGES', 12, 1, 100),
    resolveRadiusPages: integerInRange('SQB_RESOLVE_RADIUS_PAGES', 20, 0, 2000),
    resolveMaxPages: integerInRange('SQB_RESOLVE_MAX_PAGES', 80, 1, 2000),
    dbPath: overrides.dbPath ?? localPath(process.env.SQB_DB_PATH, './output/sqb.sqlite'),
    eventsPath:
      overrides.eventsPath ?? localPath(process.env.SQB_EVENTS_PATH, './output/sqb-events.jsonl'),
    userAgent:
      requiredText('SQB_USER_AGENT', process.env.SQB_USER_AGENT, 'ClanManagementSystem-SQB-Parser/1.0'),
  }
}

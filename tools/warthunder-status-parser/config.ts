import { isAbsolute, resolve } from 'node:path'

export interface StatusConfig {
  thunderApiUrl: string
  thunderApiToken: string | null
  pollIntervalMs: number
  pollJitterMs: number
  requestTimeoutMs: number
  requestRetries: number
  requestDelayMs: number
  publicBaseUrl: string
  dbPath: string
  eventsPath: string
  userAgent: string
}

export interface StatusConfigOverrides {
  dbPath?: string
  eventsPath?: string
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

function optionalText(value: string | undefined): string | null {
  const raw = value?.trim()
  return raw === undefined || raw === '' ? null : raw
}

export async function loadConfig(overrides: StatusConfigOverrides = {}): Promise<StatusConfig> {
  await loadLocalEnv()

  return {
    thunderApiUrl: httpUrl(
      'WTS_THUNDERAPI_URL',
      process.env.WTS_THUNDERAPI_URL,
      'https://thunderapi.mahoyoshino.hu',
    ),
    thunderApiToken: optionalText(process.env.WTS_THUNDERAPI_TOKEN),
    pollIntervalMs: integerInRange('WTS_POLL_INTERVAL_MS', 600_000, 60_000, 86_400_000),
    pollJitterMs: integerInRange('WTS_POLL_JITTER_MS', 15_000, 0, 300_000),
    requestTimeoutMs: integerInRange('WTS_REQUEST_TIMEOUT_MS', 15_000, 1_000, 120_000),
    requestRetries: integerInRange('WTS_REQUEST_RETRIES', 2, 0, 5),
    requestDelayMs: integerInRange('WTS_REQUEST_DELAY_MS', 500, 0, 10_000),
    publicBaseUrl: httpUrl(
      'WTS_PUBLIC_BASE_URL',
      process.env.WTS_PUBLIC_BASE_URL,
      'https://warthunder.com/en/community',
    ),
    dbPath: overrides.dbPath ?? localPath(process.env.WTS_DB_PATH, './output/warthunder-status.sqlite'),
    eventsPath:
      overrides.eventsPath ??
      localPath(process.env.WTS_EVENTS_PATH, './output/warthunder-status-events.jsonl'),
    userAgent:
      process.env.WTS_USER_AGENT?.trim() || 'ClanManagementSystem-WT-Status/1.0',
  }
}

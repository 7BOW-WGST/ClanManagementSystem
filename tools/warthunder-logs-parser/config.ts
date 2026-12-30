import { isAbsolute, resolve } from 'node:path'
import type { SquadronCode } from './squadrons'

export interface LogsConfig {
  thunderApiUrl: string
  tokens: Record<SquadronCode, string | null>
  pageLimit: number
  maxPagesPerClan: number
  requestTimeoutMs: number
  requestRetries: number
  requestDelayMs: number
  dbPath: string
  snapshotPath: string
  userAgent: string
}

export interface LogsConfigOverrides {
  dbPath?: string
  snapshotPath?: string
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

function tokenFor(code: SquadronCode, fallback: string | null): string | null {
  return optionalText(process.env[`WTL_THUNDERAPI_TOKEN_${code}`]) ?? fallback
}

export async function loadConfig(overrides: LogsConfigOverrides = {}): Promise<LogsConfig> {
  await loadLocalEnv()
  const fallbackToken = optionalText(process.env.WTL_THUNDERAPI_TOKEN)

  return {
    thunderApiUrl: httpUrl(
      'WTL_THUNDERAPI_URL',
      process.env.WTL_THUNDERAPI_URL,
      'https://thunderapi.mahoyoshino.hu',
    ),
    tokens: {
      '7BOW': tokenFor('7BOW', fallbackToken),
      '7BOWs': tokenFor('7BOWs', fallbackToken),
      '7BOWr': tokenFor('7BOWr', fallbackToken),
    },
    pageLimit: integerInRange('WTL_PAGE_LIMIT', 50, 1, 50),
    maxPagesPerClan: integerInRange('WTL_MAX_PAGES_PER_CLAN', 100, 1, 2000),
    requestTimeoutMs: integerInRange('WTL_REQUEST_TIMEOUT_MS', 15_000, 1_000, 120_000),
    requestRetries: integerInRange('WTL_REQUEST_RETRIES', 3, 0, 8),
    requestDelayMs: integerInRange('WTL_REQUEST_DELAY_MS', 2_000, 0, 30_000),
    dbPath: overrides.dbPath ?? localPath(process.env.WTL_DB_PATH, './cache/warthunder-logs.sqlite'),
    snapshotPath:
      overrides.snapshotPath ??
      localPath(process.env.WTL_SNAPSHOT_PATH, './output/warthunder-logs.json'),
    userAgent: process.env.WTL_USER_AGENT?.trim() || 'ClanManagementSystem-WT-Logs/1.0',
  }
}

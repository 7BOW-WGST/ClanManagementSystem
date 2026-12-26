import { isAbsolute, resolve } from 'node:path'

export type LookupProvider = 'thunderapi' | 'companion'
export type WtSquadronCode = '7BOW' | '7BOWs' | '7BOWr'

export interface WtSquadronTarget {
  code: WtSquadronCode
  clanUrl: string
  open: boolean
}

export interface WtConfig {
  squadrons: WtSquadronTarget[]
  lookupProvider: LookupProvider
  thunderApiUrl: string
  thunderApiToken: string | null
  searchDelayMs: number
  requestTimeoutMs: number
  cachePath: string
  outputPath: string
  userAgent: string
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

const SQUADRON_DEFINITIONS: Record<
  WtSquadronCode,
  { clanUrl: string; open: boolean }
> = {
  '7BOW': {
    clanUrl: 'https://warthunder.com/en/community/claninfo/7%20Brygada%20Obrony%20Wybrzeza',
    open: false,
  },
  '7BOWs': {
    clanUrl:
      'https://warthunder.com/en/community/claninfo/7BOW%20-%20Dywizjon%20Rozszerzony',
    open: true,
  },
  '7BOWr': {
    clanUrl: 'https://warthunder.com/en/community/claninfo/7BOW%20-%20Dywizjon%20Rezerwowy',
    open: false,
  },
}

function isSquadronCode(value: string): value is WtSquadronCode {
  return value === '7BOW' || value === '7BOWs' || value === '7BOWr'
}

function resolveSquadrons(value: string | undefined): WtSquadronTarget[] {
  const raw = value?.trim() || '7BOW,7BOWs,7BOWr'
  const codes: WtSquadronCode[] = []

  for (const entry of raw.split(',')) {
    const code = entry.trim()
    if (code === '') {
      continue
    }
    if (!isSquadronCode(code)) {
      throw new Error(
        `WT_SQUADRONS must be a comma-separated list of 7BOW, 7BOWs, and 7BOWr (got "${raw}").`,
      )
    }
    if (!codes.includes(code)) {
      codes.push(code)
    }
  }

  if (codes.length === 0) {
    throw new Error('WT_SQUADRONS must select at least one of 7BOW, 7BOWs, and 7BOWr.')
  }

  return codes.map((code) => ({
    code,
    clanUrl: SQUADRON_DEFINITIONS[code].clanUrl,
    open: SQUADRON_DEFINITIONS[code].open,
  }))
}

function resolveLookupProvider(value: string | undefined): LookupProvider {
  const raw = value?.trim().toLowerCase() || 'thunderapi'
  if (raw === 'thunderapi' || raw === 'companion') {
    return raw
  }
  throw new Error('WT_LOOKUP_PROVIDER must be thunderapi or companion.')
}

function resolveHttpUrl(name: string, value: string | undefined, fallback: string): string {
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

export async function loadConfig(): Promise<WtConfig> {
  await loadLocalEnv()

  return {
    squadrons: resolveSquadrons(process.env.WT_SQUADRONS),
    lookupProvider: resolveLookupProvider(process.env.WT_LOOKUP_PROVIDER),
    thunderApiUrl: resolveHttpUrl(
      'WT_THUNDERAPI_URL',
      process.env.WT_THUNDERAPI_URL,
      'https://thunderapi.mahoyoshino.hu',
    ),
    thunderApiToken: process.env.WT_THUNDERAPI_TOKEN?.trim() || null,
    searchDelayMs: integerInRange('WT_SEARCH_DELAY_MS', 2000, 0, 60000),
    requestTimeoutMs: integerInRange('WT_REQUEST_TIMEOUT_MS', 15000, 1000, 60000),
    cachePath: localPath(process.env.WT_CACHE_PATH, './cache/warthunder.sqlite'),
    outputPath: localPath(process.env.WT_OUTPUT_PATH, './output/warthunder-accounts.json'),
    userAgent: process.env.WT_USER_AGENT?.trim() || 'ClanManagementSystem-WT-Harvester/1.0',
  }
}

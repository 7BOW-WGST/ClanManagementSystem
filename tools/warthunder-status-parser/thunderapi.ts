export interface ThunderMember {
  uid: string
  nickname: string
  rank: number | null
  joinedAt: number
  lastUsedPlatform: number | null
  acceptedBy: string | null
}

export interface ThunderActivityPeriod {
  activity: number
  exp: number
}

export interface ThunderActivity {
  activity: number
  cur: number
  total: number
  history: Record<string, number>
  expActivity: Record<string, ThunderActivityPeriod>
  publicActivity: number
}

export interface ThunderAstat {
  rating: number
  battles: number
  wins: number
  akills: number
  gkills: number
  deaths: number
  ftime: number
  activity: number
  clanActivityByPeriods: number
}

export interface ThunderClanDetails {
  id: string
  name: string
  tag: string
  status: string | null
  membersCount: number
  mlimit: number | null
  members: ThunderMember[]
  memberRatings: Map<string, number>
  activities: Map<string, ThunderActivity>
  astat: ThunderAstat | null
  seasonId: number | null
  seasonStartTimestamp: number | null
  seasonEndTimestamp: number | null
}

export interface ThunderLeaderboardEntry {
  id: string
  pos: number
  rating: number
  battles: number
  wins: number
  akills: number
  gkills: number
  deaths: number
  ftime: number
  activity: number
  name: string
  tag: string
}

export interface ThunderApiOptions {
  baseUrl: string
  token: string | null
  timeoutMs: number
  retries: number
  userAgent: string
  fetchImpl?: typeof fetch
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValue(record: Record<string, unknown>, key: string, fallback = ''): string {
  const value = record[key]
  return typeof value === 'string' ? value : fallback
}

function numberValue(record: Record<string, unknown>, key: string, fallback = 0): number {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function optionalNumberValue(record: Record<string, unknown>, key: string): number | null {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function optionalStringValue(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' ? value : null
}

function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

async function requestJson(url: string, options: ThunderApiOptions): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch
  let lastError: Error | null = null

  for (let attempt = 0; attempt <= options.retries; attempt += 1) {
    let response: Response
    try {
      const headers: Record<string, string> = {
        'User-Agent': options.userAgent,
        Accept: 'application/json',
      }
      if (options.token !== null && options.token !== '') {
        headers.Authorization = `Bearer ${options.token}`
      }
      response = await fetchImpl(url, {
        headers,
        signal: AbortSignal.timeout(options.timeoutMs),
      })
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      if (attempt >= options.retries) {
        throw lastError
      }
      await Bun.sleep(Math.min(5_000, 500 * 2 ** attempt))
      continue
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      const message = `ThunderAPI ${response.status} ${response.statusText}${body === '' ? '' : `: ${body.slice(0, 200)}`}`
      lastError = new Error(message)
      if (retryableStatus(response.status) && attempt < options.retries) {
        await Bun.sleep(Math.min(5_000, 500 * 2 ** attempt))
        continue
      }
      throw lastError
    }

    try {
      return await response.json()
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      if (attempt >= options.retries) {
        throw new Error(`ThunderAPI returned invalid JSON from ${url}: ${lastError.message}`)
      }
      await Bun.sleep(Math.min(5_000, 500 * 2 ** attempt))
    }
  }

  throw lastError ?? new Error(`ThunderAPI request failed: ${url}`)
}

function parseActivity(raw: unknown): ThunderActivity {
  if (!isRecord(raw)) {
    return { activity: 0, cur: 0, total: 0, history: {}, expActivity: {}, publicActivity: 0 }
  }
  const history: Record<string, number> = {}
  if (isRecord(raw.history)) {
    for (const [day, value] of Object.entries(raw.history)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        history[day] = value
      }
    }
  }
  const expActivity: Record<string, ThunderActivityPeriod> = {}
  if (isRecord(raw.expActivity)) {
    for (const [period, value] of Object.entries(raw.expActivity)) {
      if (isRecord(value) && typeof value.activity === 'number') {
        expActivity[period] = {
          activity: numberValue(value, 'activity'),
          exp: numberValue(value, 'exp'),
        }
      }
    }
  }
  const publicActivity =
    Object.keys(expActivity).length > 0
      ? Object.values(expActivity).reduce((sum, period) => sum + period.activity, 0)
      : numberValue(raw, 'activity')
  return {
    activity: numberValue(raw, 'activity'),
    cur: numberValue(raw, 'cur'),
    total: numberValue(raw, 'total'),
    history,
    expActivity,
    publicActivity,
  }
}

function parseMembers(raw: unknown): ThunderMember[] {
  if (!Array.isArray(raw)) {
    throw new Error('ThunderAPI clan response is missing members.')
  }
  return raw.map((item) => {
    if (!isRecord(item)) {
      throw new Error('ThunderAPI clan member entry is invalid.')
    }
    const uid = typeof item.uid === 'string' ? item.uid : typeof item.uid === 'number' ? String(item.uid) : ''
    const nickname = stringValue(item, 'nickname')
    if (uid === '' || nickname === '') {
      throw new Error('ThunderAPI clan member is missing uid/nickname.')
    }
    return {
      uid,
      nickname,
      rank: optionalNumberValue(item, 'rank'),
      joinedAt: numberValue(item, 'joined_at'),
      lastUsedPlatform: optionalNumberValue(item, 'last_used_platform'),
      acceptedBy:
        typeof item.accepted_by === 'string'
          ? item.accepted_by
          : typeof item.accepted_by === 'number'
            ? String(item.accepted_by)
            : null,
    }
  })
}

function parseMemberRatings(raw: unknown): Map<string, number> {
  const ratings = new Map<string, number>()
  if (!isRecord(raw)) {
    return ratings
  }
  for (const [uid, value] of Object.entries(raw)) {
    if (isRecord(value)) {
      ratings.set(uid, numberValue(value, 'dr_era5_hist'))
    }
  }
  return ratings
}

function parseActivities(raw: unknown): Map<string, ThunderActivity> {
  const activities = new Map<string, ThunderActivity>()
  if (!isRecord(raw)) {
    return activities
  }
  for (const [uid, value] of Object.entries(raw)) {
    activities.set(uid, parseActivity(value))
  }
  return activities
}

function parseAstat(raw: unknown): ThunderAstat | null {
  if (!isRecord(raw)) {
    return null
  }
  return {
    rating: numberValue(raw, 'dr_era5_hist'),
    battles: numberValue(raw, 'battles_hist'),
    wins: numberValue(raw, 'wins_hist'),
    akills: numberValue(raw, 'akills_hist'),
    gkills: numberValue(raw, 'gkills_hist'),
    deaths: numberValue(raw, 'deaths_hist'),
    ftime: numberValue(raw, 'ftime_hist'),
    activity: numberValue(raw, 'activity'),
    clanActivityByPeriods: numberValue(raw, 'clan_activity_by_periods'),
  }
}

function parseSeason(raw: unknown): {
  seasonId: number | null
  seasonStartTimestamp: number | null
  seasonEndTimestamp: number | null
} {
  if (!isRecord(raw)) {
    return { seasonId: null, seasonStartTimestamp: null, seasonEndTimestamp: null }
  }
  return {
    seasonId: optionalNumberValue(raw, 'season_id'),
    seasonStartTimestamp: optionalNumberValue(raw, 'season_start_timestamp'),
    seasonEndTimestamp: optionalNumberValue(raw, 'season_end_timestamp'),
  }
}

export function parseThunderClanDetails(raw: unknown): ThunderClanDetails {
  if (!isRecord(raw)) {
    throw new Error('ThunderAPI clan response is not an object.')
  }
  const idValue = raw.id
  const id =
    typeof idValue === 'string'
      ? idValue
      : typeof idValue === 'number'
        ? String(idValue)
        : ''
  const name = stringValue(raw, 'name')
  if (id === '' || name === '') {
    throw new Error('ThunderAPI clan response is missing id/name.')
  }
  const members = parseMembers(raw.members)
  const season = parseSeason(raw.clan_season_rating_rewards)
  const mlimit = optionalNumberValue(raw, 'mlimit')
  return {
    id,
    name,
    tag: stringValue(raw, 'tag'),
    status: optionalStringValue(raw, 'status'),
    membersCount: numberValue(raw, 'members_count', members.length),
    mlimit,
    members,
    memberRatings: parseMemberRatings(raw.member_ratings),
    activities: parseActivities(raw.activity),
    astat: parseAstat(raw.astat),
    seasonId: season.seasonId,
    seasonStartTimestamp: season.seasonStartTimestamp,
    seasonEndTimestamp: season.seasonEndTimestamp,
  }
}

export function parseThunderLeaderboardEntry(raw: unknown, clanId: string): ThunderLeaderboardEntry {
  if (!isRecord(raw)) {
    throw new Error('ThunderAPI leaderboard response is not an object.')
  }
  const stats = isRecord(raw.stats) ? raw.stats : {}
  const idValue = raw.id
  const id =
    typeof idValue === 'string'
      ? idValue
      : typeof idValue === 'number'
        ? String(idValue)
        : ''
  if (id !== '' && id !== clanId) {
    throw new Error(`ThunderAPI leaderboard returned clan ${id}, expected ${clanId}.`)
  }
  return {
    id: id === '' ? clanId : id,
    pos: numberValue(raw, 'pos'),
    rating: numberValue(stats, 'rating'),
    battles: numberValue(stats, 'battles'),
    wins: numberValue(stats, 'wins'),
    akills: numberValue(stats, 'air_kills'),
    gkills: numberValue(stats, 'ground_kills'),
    deaths: numberValue(stats, 'deaths'),
    ftime: numberValue(stats, 'flight_time'),
    activity: numberValue(stats, 'activity'),
    name: stringValue(raw, 'name'),
    tag: stringValue(raw, 'tag'),
  }
}

export async function fetchThunderClanDetails(
  clanId: string,
  options: ThunderApiOptions,
): Promise<ThunderClanDetails> {
  const url = `${options.baseUrl}/v1/clans/${encodeURIComponent(clanId)}`
  const payload = await requestJson(url, options)
  return parseThunderClanDetails(payload)
}

export async function fetchThunderClanLeaderboardEntry(
  clanId: string,
  options: ThunderApiOptions,
): Promise<ThunderLeaderboardEntry> {
  const url = `${options.baseUrl}/v1/clans/leaderboard/${encodeURIComponent(clanId)}`
  const payload = await requestJson(url, options)
  return parseThunderLeaderboardEntry(payload, clanId)
}

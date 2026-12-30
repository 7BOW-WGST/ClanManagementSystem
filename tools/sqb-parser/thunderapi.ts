import type { SqBParsedMember, SqBClanPage } from './clan-page'
import type { SqbConfig } from './config'

export interface ThunderSqbMember {
  uid: string
  nickname: string
  rank: number | null
  joinedAt: number
}

export interface ThunderSqbDetails {
  id: string
  name: string
  tag: string
  membersCount: number
  members: ThunderSqbMember[]
  memberRatings: Map<string, number>
  squadronRating: number
  battles: number
  wins: number
  akills: number
  gkills: number
  deaths: number
  ftime: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberValue(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function clientHeaders(config: SqbConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': config.userAgent,
    Accept: 'application/json',
  }
  if (config.thunderApiToken !== null && config.thunderApiToken !== '') {
    headers.Authorization = `Bearer ${config.thunderApiToken}`
  }
  return headers
}

function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

async function requestJson(url: string, config: SqbConfig): Promise<unknown> {
  let lastError: Error | null = null
  for (let attempt = 0; attempt <= config.requestRetries; attempt += 1) {
    let response: Response
    try {
      response = await fetch(url, {
        headers: clientHeaders(config),
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      })
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      if (attempt >= config.requestRetries) {
        throw lastError
      }
      await Bun.sleep(Math.min(5_000, 500 * 2 ** attempt))
      continue
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      lastError = new Error(
        `ThunderAPI ${response.status} ${response.statusText}${body === '' ? '' : `: ${body.slice(0, 200)}`}`,
      )
      if (retryableStatus(response.status) && attempt < config.requestRetries) {
        await Bun.sleep(Math.min(5_000, 500 * 2 ** attempt))
        continue
      }
      throw lastError
    }

    try {
      return await response.json()
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      if (attempt >= config.requestRetries) {
        throw new Error(`ThunderAPI returned invalid JSON from ${url}: ${lastError.message}`)
      }
      await Bun.sleep(Math.min(5_000, 500 * 2 ** attempt))
    }
  }
  throw lastError ?? new Error(`ThunderAPI request failed: ${url}`)
}

export function parseThunderSqbDetails(raw: unknown): ThunderSqbDetails {
  if (!isRecord(raw)) {
    throw new Error('ThunderAPI clan response is not an object.')
  }
  const idValue = raw.id
  const id =
    typeof idValue === 'string' ? idValue : typeof idValue === 'number' ? String(idValue) : ''
  const name = typeof raw.name === 'string' ? raw.name : ''
  if (id === '' || name === '') {
    throw new Error('ThunderAPI clan response is missing id/name.')
  }
  if (!Array.isArray(raw.members)) {
    throw new Error('ThunderAPI clan response is missing members.')
  }
  const members: ThunderSqbMember[] = []
  for (const item of raw.members) {
    if (!isRecord(item)) {
      throw new Error('ThunderAPI clan member entry is invalid.')
    }
    const uidValue = item.uid
    const uid =
      typeof uidValue === 'string'
        ? uidValue
        : typeof uidValue === 'number'
          ? String(uidValue)
          : ''
    const nickname = typeof item.nickname === 'string' ? item.nickname : ''
    if (uid === '' || nickname === '') {
      throw new Error('ThunderAPI clan member is missing uid/nickname.')
    }
    const rankValue = item.rank
    members.push({
      uid,
      nickname,
      rank: typeof rankValue === 'number' && Number.isFinite(rankValue) ? rankValue : null,
      joinedAt: numberValue(item, 'joined_at'),
    })
  }
  const memberRatings = new Map<string, number>()
  if (isRecord(raw.member_ratings)) {
    for (const [uid, value] of Object.entries(raw.member_ratings)) {
      if (isRecord(value)) {
        memberRatings.set(uid, numberValue(value, 'dr_era5_hist'))
      }
    }
  }
  const astat = isRecord(raw.astat) ? raw.astat : null
  if (astat === null) {
    throw new Error('ThunderAPI clan response is missing astat.')
  }
  return {
    id,
    name,
    tag: typeof raw.tag === 'string' ? raw.tag : '',
    membersCount: numberValue(raw, 'members_count') || members.length,
    members,
    memberRatings,
    squadronRating: numberValue(astat, 'dr_era5_hist'),
    battles: numberValue(astat, 'battles_hist'),
    wins: numberValue(astat, 'wins_hist'),
    akills: numberValue(astat, 'akills_hist'),
    gkills: numberValue(astat, 'gkills_hist'),
    deaths: numberValue(astat, 'deaths_hist'),
    ftime: numberValue(astat, 'ftime_hist'),
  }
}

const RANK_ROLES: Record<number, string> = {
  1: 'Commander',
  2: 'Deputy',
  3: 'Officer',
  4: 'Sergeant',
  5: 'Private',
}

export function roleFromRank(rank: number | null): string | null {
  if (rank === null) {
    return null
  }
  return RANK_ROLES[rank] ?? `Rank ${rank}`
}

function joinedDateIso(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return new Date(0).toISOString()
  }
  const date = new Date(seconds * 1000)
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  ).toISOString()
}

export function thunderDetailsToClanPage(details: ThunderSqbDetails): SqBClanPage {
  const members: SqBParsedMember[] = details.members.map((member) => ({
    uid: member.uid,
    username: member.nickname,
    squadronRole: roleFromRank(member.rank),
    squadronJoinedAt: joinedDateIso(member.joinedAt),
    personalClanRating: details.memberRatings.get(member.uid) ?? 0,
  }))
  return {
    clanUrl: `https://thunderapi.mahoyoshino.hu/v1/clans/${details.id}`,
    clanName: details.name,
    clanTag: details.tag,
    memberCount: details.membersCount,
    squadronRating: details.squadronRating,
    battles: details.battles,
    wins: details.wins,
    akills: details.akills,
    gkills: details.gkills,
    deaths: details.deaths,
    ftime: details.ftime,
    leaderboardPos: null,
    members,
  }
}

function parseThunderLeaderboardPos(raw: unknown, clanId: string): number | null {
  if (!isRecord(raw)) {
    return null
  }
  const idValue = raw.id
  const id =
    typeof idValue === 'string' ? idValue : typeof idValue === 'number' ? String(idValue) : ''
  if (id !== '' && id !== clanId) {
    throw new Error(`ThunderAPI leaderboard returned clan ${id}, expected ${clanId}.`)
  }
  const pos = raw.pos
  return typeof pos === 'number' && Number.isFinite(pos) ? pos : null
}

export async function fetchThunderClanPage(config: SqbConfig): Promise<SqBClanPage> {
  const url = `${config.thunderApiUrl}/v1/clans/${encodeURIComponent(config.clanId)}`
  const payload = await requestJson(url, config)
  const details = parseThunderSqbDetails(payload)
  if (details.id !== config.clanId) {
    throw new Error(`ThunderAPI returned clan ${details.id}, expected ${config.clanId}.`)
  }
  const page = thunderDetailsToClanPage(details)
  try {
    const leaderboard = await requestJson(
      `${config.thunderApiUrl}/v1/clans/leaderboard/${encodeURIComponent(config.clanId)}`,
      config,
    )
    page.leaderboardPos = parseThunderLeaderboardPos(leaderboard, config.clanId)
  } catch {
    page.leaderboardPos = null
  }
  return page
}

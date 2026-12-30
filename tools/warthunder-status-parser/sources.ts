import type { StatusConfig } from './config'
import { fetchPublicText } from './http'
import { roleFromRank, type SquadronTarget } from './squadrons'
import {
  fetchThunderClanDetails,
  fetchThunderClanLeaderboardEntry,
  type ThunderActivity,
  type ThunderClanDetails,
  type ThunderLeaderboardEntry,
  type ThunderMember,
} from './thunderapi'

export interface MemberSnapshot {
  memberKey: string
  uid: string | null
  nickname: string
  rank: number | null
  role: string | null
  joinedAt: string | null
  personalRating: number
  activity: number
  activityCurrent: number
  activityTotal: number
  activityHistory: Record<string, number>
  expActivity: Record<string, { activity: number; exp: number }>
}

export interface SquadronSnapshot {
  code: string
  clanId: string
  name: string
  tag: string
  status: string | null
  memberCount: number
  mlimit: number | null
  rating: number
  activity: number
  activityCurrent: number
  leaderboardPos: number | null
  battles: number
  wins: number
  akills: number
  gkills: number
  deaths: number
  ftime: number
  seasonId: number | null
  source: 'thunderapi' | 'public'
  members: MemberSnapshot[]
}

function joinedIso(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return null
  }
  return new Date(seconds * 1000).toISOString()
}

function emptyActivity(): ThunderActivity {
  return {
    activity: 0,
    cur: 0,
    total: 0,
    history: {},
    expActivity: {},
    publicActivity: 0,
  }
}

export function normalizeThunderSquadron(
  target: SquadronTarget,
  details: ThunderClanDetails,
  leaderboard: ThunderLeaderboardEntry,
): SquadronSnapshot {
  const members: MemberSnapshot[] = details.members.map((member: ThunderMember) => {
    const activity = details.activities.get(member.uid) ?? emptyActivity()
    return {
      memberKey: member.uid,
      uid: member.uid,
      nickname: member.nickname,
      rank: member.rank,
      role: roleFromRank(member.rank),
      joinedAt: joinedIso(member.joinedAt),
      personalRating: details.memberRatings.get(member.uid) ?? 0,
      activity: activity.publicActivity,
      activityCurrent: activity.cur,
      activityTotal: activity.total,
      activityHistory: activity.history,
      expActivity: activity.expActivity,
    }
  })
  const astat = details.astat
  return {
    code: target.code,
    clanId: target.id,
    name: details.name,
    tag: details.tag,
    status: details.status,
    memberCount: details.membersCount || members.length,
    mlimit: details.mlimit,
    rating: astat?.rating ?? leaderboard.rating,
    activity: members.reduce((sum, member) => sum + member.activity, 0),
    activityCurrent: astat?.activity ?? 0,
    leaderboardPos: leaderboard.pos,
    battles: astat?.battles ?? leaderboard.battles,
    wins: astat?.wins ?? leaderboard.wins,
    akills: astat?.akills ?? leaderboard.akills,
    gkills: astat?.gkills ?? leaderboard.gkills,
    deaths: astat?.deaths ?? leaderboard.deaths,
    ftime: astat?.ftime ?? leaderboard.ftime,
    seasonId: details.seasonId,
    source: 'thunderapi',
    members,
  }
}

export async function fetchThunderSquadron(
  target: SquadronTarget,
  config: StatusConfig,
): Promise<SquadronSnapshot> {
  const options = {
    baseUrl: config.thunderApiUrl,
    token: config.thunderApiToken,
    timeoutMs: config.requestTimeoutMs,
    retries: config.requestRetries,
    userAgent: config.userAgent,
  }
  const details = await fetchThunderClanDetails(target.id, options)
  if (config.requestDelayMs > 0) {
    await Bun.sleep(config.requestDelayMs)
  }
  const leaderboard = await fetchThunderClanLeaderboardEntry(target.id, options)
  return normalizeThunderSquadron(target, details, leaderboard)
}

// ---- Public fallback ----

interface ParsedPublicMember {
  username: string
  role: string | null
  joinedAt: string | null
  personalRating: number
  activity: number
}

interface ParsedPublicClan {
  name: string
  tag: string
  rating: number
  activity: number
  memberCount: number
  members: ParsedPublicMember[]
}

const MEMBER_ROW =
  /<div class="[^"]*squadrons-members__grid-item[^"]*">\s*([\s\S]*?)\s*<\/div>\s*<div class="[^"]*squadrons-members__grid-item[^"]*">\s*<a[^>]*href="[^"]*userinfo\/\?nick=([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/div>\s*<div class="[^"]*squadrons-members__grid-item[^"]*">\s*([\s\S]*?)\s*<\/div>\s*<div class="[^"]*squadrons-members__grid-item[^"]*">\s*([\s\S]*?)\s*<\/div>\s*<div class="[^"]*squadrons-members__grid-item[^"]*">\s*([\s\S]*?)\s*<\/div>\s*<div class="[^"]*squadrons-members__grid-item[^"]*">\s*([\s\S]*?)\s*<\/div>/g

function decodeHtml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function cleanText(value: string): string {
  return decodeHtml(value.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function parseNumber(value: string): number {
  return Number(cleanText(value).replace(/[,\s]/g, '')) || 0
}

function parsePublicDate(value: string): string | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value.trim())
  if (match === null) {
    return null
  }
  const day = Number(match[1])
  const month = Number(match[2])
  const year = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.toISOString()
}

function parsePublicClan(html: string): ParsedPublicClan {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?noindex>/gi, '')
    .replace(/<div class="robots-nocontent">\s*([\s\S]*?)\s*<\/div>/gi, '$1')
  const title = /<div class="squadrons-info__title">\s*\[([^\]]+)\]\s*([^<]+)\s*<\/div>/.exec(cleaned)
  if (title === null) {
    throw new Error('Public clan page is missing the squadron title.')
  }
  const ratingMatch =
    /squadrons-counter__count-icon--stat[\s\S]*?<div class="squadrons-counter__value">\s*([\d,\s]+)\s*<\/div>/.exec(cleaned)
  const activityMatch =
    /squadrons-counter__count-icon--activity[\s\S]*?<div class="squadrons-counter__value">\s*([\d,\s]+)\s*<\/div>/.exec(cleaned)
  const members: ParsedPublicMember[] = []
  for (const match of cleaned.matchAll(MEMBER_ROW)) {
    const nickFromLink = match[2] ?? ''
    const nickFromText = cleanText(match[3] ?? '')
    let username = nickFromText
    try {
      username = decodeURIComponent(nickFromLink.replace(/\+/g, ' '))
    } catch {
      username = nickFromText
    }
    if (username === '') {
      username = nickFromText
    }
    if (username === '') {
      continue
    }
    members.push({
      username,
      role: cleanText(match[6] ?? '') || null,
      joinedAt: parsePublicDate(cleanText(match[7] ?? '')),
      personalRating: parseNumber(match[4] ?? ''),
      activity: parseNumber(match[5] ?? ''),
    })
  }
  if (members.length === 0) {
    throw new Error('Public clan page has no members.')
  }
  const countMatch = /Number of players:\s*(\d+)/.exec(cleaned)
  return {
    name: cleanText(title[2] ?? ''),
    tag: cleanText(title[1] ?? ''),
    rating: ratingMatch === null ? 0 : parseNumber(ratingMatch[1] ?? ''),
    activity: activityMatch === null ? 0 : parseNumber(activityMatch[1] ?? ''),
    memberCount: countMatch === null ? members.length : Number(countMatch[1]),
    members,
  }
}

interface PublicLeaderboardRow {
  pos: number
  id: string
  rating: number
  name: string
  tag: string
  battles: number
  wins: number
  akills: number
  gkills: number
  deaths: number
  ftime: number
  activity: number
}

function parsePublicLeaderboardRow(raw: unknown): PublicLeaderboardRow | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const row = raw as Record<string, unknown>
  const idValue = row._id
  const id =
    typeof idValue === 'string'
      ? idValue
      : typeof idValue === 'number' && Number.isFinite(idValue)
        ? String(idValue)
        : ''
  if (id === '') {
    return null
  }
  const astat = typeof row.astat === 'object' && row.astat !== null && !Array.isArray(row.astat)
    ? (row.astat as Record<string, unknown>)
    : {}
  const num = (record: Record<string, unknown>, key: string): number => {
    const value = record[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  }
  return {
    pos: num(row, 'pos'),
    id,
    rating: num(astat, 'dr_era5_hist'),
    name: typeof row.name === 'string' ? row.name : '',
    tag: typeof row.tag === 'string' ? row.tag : '',
    battles: num(astat, 'battles_hist'),
    wins: num(astat, 'wins_hist'),
    akills: num(astat, 'akills_hist'),
    gkills: num(astat, 'gkills_hist'),
    deaths: num(astat, 'deaths_hist'),
    ftime: num(astat, 'ftime_hist'),
    activity: num(astat, 'activity'),
  }
}

async function fetchPublicLeaderboardPage(
  baseUrl: string,
  page: number,
  config: StatusConfig,
): Promise<PublicLeaderboardRow[]> {
  const url = `${baseUrl}/getclansleaderboard/dif/_hist/page/${page}/sort/dr_era5`
  const text = await fetchPublicText(url, config, 'application/json')
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Public leaderboard response is invalid.')
  }
  const record = parsed as Record<string, unknown>
  const data = record.data
  if (!Array.isArray(data)) {
    throw new Error('Public leaderboard response is missing data.')
  }
  const rows: PublicLeaderboardRow[] = []
  for (const item of data) {
    const row = parsePublicLeaderboardRow(item)
    if (row !== null) {
      rows.push(row)
    }
  }
  return rows
}

async function findPublicLeaderboardRow(
  baseUrl: string,
  clanId: string,
  targetRating: number,
  hintPos: number | null,
  config: StatusConfig,
): Promise<PublicLeaderboardRow | null> {
  const cache = new Map<number, PublicLeaderboardRow[]>()
  const fetchPage = async (page: number): Promise<PublicLeaderboardRow[]> => {
    const cached = cache.get(page)
    if (cached !== undefined) {
      return cached
    }
    const rows = await fetchPublicLeaderboardPage(baseUrl, page, config)
    cache.set(page, rows)
    if (config.requestDelayMs > 0) {
      await Bun.sleep(config.requestDelayMs)
    }
    return rows
  }
  const find = (rows: PublicLeaderboardRow[]): PublicLeaderboardRow | null =>
    rows.find((row) => row.id === clanId) ?? null

  if (hintPos !== null) {
    const page = Math.max(1, Math.floor(hintPos / 20) + 1)
    for (const offset of [0, -1, 1, -2, 2]) {
      const candidate = page + offset
      if (candidate < 1) continue
      const row = find(await fetchPage(candidate))
      if (row !== null) return row
    }
  }

  let low = 1
  let high = 2000
  let candidatePage = 1
  while (low <= high) {
    const page = Math.floor((low + high) / 2)
    const rows = await fetchPage(page)
    const found = find(rows)
    if (found !== null) return found
    candidatePage = page
    const first = rows[0]
    const last = rows[rows.length - 1]
    if (first === undefined || last === undefined) {
      high = page - 1
      continue
    }
    if (targetRating > first.rating) {
      high = page - 1
    } else if (targetRating < last.rating) {
      low = page + 1
    } else {
      break
    }
  }
  for (let radius = 1; radius <= 25; radius += 1) {
    for (const offset of [-radius, radius]) {
      const page = candidatePage + offset
      if (page < 1 || page > 2000) continue
      const row = find(await fetchPage(page))
      if (row !== null) return row
    }
  }
  return null
}

export async function fetchPublicSquadronFallback(
  target: SquadronTarget,
  config: StatusConfig,
  previousPos: number | null,
  uidByNickname: ReadonlyMap<string, string>,
): Promise<SquadronSnapshot> {
  const html = await fetchPublicText(target.clanUrl, config)
  const parsed = parsePublicClan(html)
  let leaderboardRow: PublicLeaderboardRow | null = null
  try {
    leaderboardRow = await findPublicLeaderboardRow(
      config.publicBaseUrl,
      target.id,
      parsed.rating,
      previousPos,
      config,
    )
  } catch {
    leaderboardRow = null
  }
  const members: MemberSnapshot[] = parsed.members.map((member) => {
    const uid = uidByNickname.get(member.username.toLowerCase()) ?? null
    return {
      memberKey: uid ?? `nick:${member.username.toLowerCase()}`,
      uid,
      nickname: member.username,
      rank: null,
      role: member.role,
      joinedAt: member.joinedAt,
      personalRating: member.personalRating,
      activity: member.activity,
      activityCurrent: member.activity,
      activityTotal: member.activity,
      activityHistory: {},
      expActivity: {},
    }
  })
  return {
    code: target.code,
    clanId: target.id,
    name: parsed.name,
    tag: parsed.tag,
    status: null,
    memberCount: parsed.memberCount,
    mlimit: null,
    rating: leaderboardRow?.rating ?? parsed.rating,
    activity: parsed.activity,
    activityCurrent: parsed.activity,
    leaderboardPos: leaderboardRow === null ? null : leaderboardRow.pos + 1,
    battles: leaderboardRow?.battles ?? 0,
    wins: leaderboardRow?.wins ?? 0,
    akills: leaderboardRow?.akills ?? 0,
    gkills: leaderboardRow?.gkills ?? 0,
    deaths: leaderboardRow?.deaths ?? 0,
    ftime: leaderboardRow?.ftime ?? 0,
    seasonId: null,
    source: 'public',
    members,
  }
}

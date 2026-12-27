export interface LeaderboardRow {
  clan_id: string
  pos: number
  name: string
  tag: string
  members_cnt: number
  rating: number
  battles: number
  wins: number
  akills: number
  gkills: number
  deaths: number
  ftime: number
  transactions: string[]
  has_astat: boolean
}

export interface LocatedTargetPage {
  page: number
  rows: LeaderboardRow[]
  row: LeaderboardRow
}

export interface NearbyCollection {
  rows: LeaderboardRow[]
  pagesFetched: number
  truncated: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== 'string') {
    throw new Error(`Leaderboard field "${key}" must be a string.`)
  }
  return value
}

function requireNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Leaderboard field "${key}" must be a finite number.`)
  }
  return value
}

function optionalNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  return 0
}

function canonicalTransactionId(raw: string): string {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid transaction id: "${raw}".`)
  }
  return BigInt(raw).toString()
}

/**
 * The API returns 63-bit transaction ids as JSON numbers. JavaScript numbers
 * cannot hold those exactly, so quote and canonicalize them before JSON.parse.
 */
export function preserveTransactionIds(jsonText: string): string {
  return jsonText.replace(
    /"transactions"\s*:\s*\[([^\]]*)\]/g,
    (_whole: string, body: string) => {
      const tokens = body
        .split(',')
        .map((token) => token.trim())
        .filter((token) => token !== '')
      const quoted = tokens.map((token) => {
        const bare =
          token.startsWith('"') && token.endsWith('"') ? token.slice(1, -1) : token
        return JSON.stringify(canonicalTransactionId(bare))
      })
      return `"transactions":[${quoted.join(',')}]`
    },
  )
}

function parseTransactions(record: Record<string, unknown>): string[] {
  const value = record.transactions
  if (value === undefined) {
    return []
  }
  if (!Array.isArray(value)) {
    throw new Error('Leaderboard field "transactions" must be an array.')
  }
  return value.map((item) => {
    if (typeof item !== 'string') {
      throw new Error('Leaderboard transaction ids must be strings after normalization.')
    }
    return canonicalTransactionId(item)
  })
}

function parseLeaderboardRow(value: unknown): LeaderboardRow {
  if (!isRecord(value)) {
    throw new Error('Leaderboard row must be an object.')
  }

  const astatValue = value.astat
  const astat = isRecord(astatValue) ? astatValue : null
  const hasAstat = astat !== null
  const idValue = value._id
  const clanId =
    typeof idValue === 'string'
      ? idValue
      : typeof idValue === 'number' && Number.isFinite(idValue)
        ? String(idValue)
        : null
  if (clanId === null || clanId === '') {
    throw new Error('Leaderboard row is missing a valid "_id".')
  }

  return {
    clan_id: clanId,
    pos: requireNumber(value, 'pos'),
    name: requireString(value, 'name'),
    tag: requireString(value, 'tag'),
    members_cnt: optionalNumber(value, 'members_cnt'),
    rating: astat === null ? 0 : optionalNumber(astat, 'dr_era5_hist'),
    battles: astat === null ? 0 : optionalNumber(astat, 'battles_hist'),
    wins: astat === null ? 0 : optionalNumber(astat, 'wins_hist'),
    akills: astat === null ? 0 : optionalNumber(astat, 'akills_hist'),
    gkills: astat === null ? 0 : optionalNumber(astat, 'gkills_hist'),
    deaths: astat === null ? 0 : optionalNumber(astat, 'deaths_hist'),
    ftime: astat === null ? 0 : optionalNumber(astat, 'ftime_hist'),
    transactions: parseTransactions(value),
    has_astat: hasAstat,
  }
}

export function parseLeaderboardResponse(jsonText: string): LeaderboardRow[] {
  const normalized = preserveTransactionIds(jsonText)
  const parsed: unknown = JSON.parse(normalized)
  if (!isRecord(parsed)) {
    throw new Error('Leaderboard response must be an object.')
  }
  const status = parsed.status
  if (typeof status !== 'string' || status.toLowerCase() !== 'ok') {
    throw new Error(`Leaderboard request returned status "${String(status)}".`)
  }
  const data = parsed.data
  if (!Array.isArray(data)) {
    throw new Error('Leaderboard response is missing the "data" array.')
  }
  return data.map(parseLeaderboardRow)
}

export function buildLeaderboardPageUrl(baseUrl: string, page: number): string {
  return `${baseUrl}/getclansleaderboard/dif/_hist/page/${page}/sort/dr_era5`
}

export async function fetchLeaderboardPage(
  baseUrl: string,
  page: number,
  fetchText: (url: string) => Promise<string>,
): Promise<LeaderboardRow[]> {
  const text = await fetchText(buildLeaderboardPageUrl(baseUrl, page))
  return parseLeaderboardResponse(text)
}

export interface LocateTargetPageOptions {
  targetClanId: string
  targetRating: number
  hintPos: number | null
  fetchPage: (page: number) => Promise<LeaderboardRow[]>
  maxPage?: number
}

export async function locateTargetPage(
  options: LocateTargetPageOptions,
): Promise<LocatedTargetPage> {
  const maxPage = options.maxPage ?? 2000
  const findInRows = (page: number, rows: LeaderboardRow[]): LocatedTargetPage | null => {
    const row = rows.find((candidate) => candidate.clan_id === options.targetClanId)
    return row === undefined ? null : { page, rows, row }
  }

  if (options.hintPos !== null) {
    const hintPage = Math.max(1, Math.floor(options.hintPos / 20) + 1)
    const hintOffsets = [0, -1, 1, -2, 2, -3, 3, -4, 4]
    const hintPages = hintOffsets
      .map((offset) => hintPage + offset)
      .filter((page) => page >= 1 && page <= maxPage)
    for (const page of hintPages) {
      const rows = await options.fetchPage(page)
      const found = findInRows(page, rows)
      if (found !== null) {
        return found
      }
    }
  }

  let low = 1
  let high = maxPage
  let candidatePage = 1
  while (low <= high) {
    const page = Math.floor((low + high) / 2)
    const rows = await options.fetchPage(page)
    const found = findInRows(page, rows)
    if (found !== null) {
      return found
    }
    candidatePage = page
    if (rows.length === 0) {
      high = page - 1
      continue
    }
    const first = rows[0]
    const last = rows[rows.length - 1]
    if (first === undefined || last === undefined) {
      high = page - 1
      continue
    }
    if (options.targetRating > first.rating) {
      high = page - 1
      continue
    }
    if (options.targetRating < last.rating) {
      low = page + 1
      continue
    }
    break
  }

  // The clan page rating and leaderboard rating can differ while one source lags,
  // so the rating-based binary search is only an approximate starting page.
  for (let radius = 1; radius <= 25; radius += 1) {
    for (const offset of [-radius, radius]) {
      const page = candidatePage + offset
      if (page < 1 || page > maxPage) {
        continue
      }
      const rows = await options.fetchPage(page)
      const found = findInRows(page, rows)
      if (found !== null) {
        return found
      }
    }
  }

  throw new Error(
    `Clan ${options.targetClanId} was not found near leaderboard page ${candidatePage}.`,
  )
}

export interface CollectNearbyOptions {
  targetPage: number
  targetPageRows: LeaderboardRow[]
  targetRating: number
  window: number
  maxPages: number
  fetchPage: (page: number) => Promise<LeaderboardRow[]>
}

export async function collectNearbyRows(
  options: CollectNearbyOptions,
): Promise<NearbyCollection> {
  const maxPages = Math.max(1, options.maxPages)
  const pages = new Map<number, LeaderboardRow[]>()
  pages.set(options.targetPage, options.targetPageRows)

  let pagesFetched = 1
  let minPage = options.targetPage
  let maxPage = options.targetPage
  let truncated = false

  const firstRow = options.targetPageRows[0]
  const lastRow = options.targetPageRows[options.targetPageRows.length - 1]
  let topDone =
    firstRow === undefined || firstRow.rating > options.targetRating + options.window
  let bottomDone =
    lastRow === undefined || lastRow.rating < options.targetRating - options.window

  while (!topDone || !bottomDone) {
    let progressed = false

    if (!topDone) {
      if (minPage <= 1) {
        topDone = true
      } else if (pagesFetched >= maxPages) {
        topDone = true
        truncated = true
      } else {
        const page = minPage - 1
        const rows = await options.fetchPage(page)
        pages.set(page, rows)
        minPage = page
        pagesFetched += 1
        progressed = true
        const first = rows[0]
        if (rows.length === 0 || first === undefined || first.rating > options.targetRating + options.window) {
          topDone = true
        }
      }
    }

    if (!bottomDone) {
      if (maxPage >= 2000) {
        bottomDone = true
      } else if (pagesFetched >= maxPages) {
        bottomDone = true
        truncated = true
      } else {
        const page = maxPage + 1
        const rows = await options.fetchPage(page)
        pages.set(page, rows)
        maxPage = page
        pagesFetched += 1
        progressed = true
        const last = rows[rows.length - 1]
        if (rows.length === 0 || last === undefined || last.rating < options.targetRating - options.window) {
          bottomDone = true
        }
      }
    }

    if (!progressed) {
      break
    }
  }

  const rowsByClan = new Map<string, LeaderboardRow>()
  for (const page of [...pages.keys()].sort((left, right) => left - right)) {
    const rows = pages.get(page) ?? []
    for (const row of rows) {
      rowsByClan.set(row.clan_id, row)
    }
  }

  return {
    rows: [...rowsByClan.values()],
    pagesFetched,
    truncated,
  }
}

export function rowsContainingTransaction(
  transactionId: string,
  rows: readonly LeaderboardRow[],
  excludeClanId: string,
): LeaderboardRow[] {
  return rows.filter(
    (row) => row.clan_id !== excludeClanId && row.transactions.includes(transactionId),
  )
}

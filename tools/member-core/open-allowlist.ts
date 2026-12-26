import { escapeCsvField, parseCsv } from './csv'

export interface OpenAllowlistRow {
  wt_id: string
  username: string
  squadron: string
  allow: boolean
}

export interface OpenAccountEntry {
  wt_id: string
  username: string
  squadron: string
}

export interface OpenAllowlistMergeResult {
  rows: OpenAllowlistRow[]
  added: number
}

function parseAllow(value: string, line: number): boolean {
  const cleaned = value.trim().toLowerCase()
  if (cleaned === 'true' || cleaned === 'yes' || cleaned === '1') {
    return true
  }
  if (cleaned === 'false' || cleaned === 'no' || cleaned === '0' || cleaned === '') {
    return false
  }
  throw new Error(`Line ${line}: allow must be true or false.`)
}

export function parseOpenAllowlistCsv(text: string): OpenAllowlistRow[] {
  const rows = parseCsv(text).filter((row) => row.values.some((entry) => entry.trim() !== ''))
  const header = rows[0]
  if (header === undefined) {
    return []
  }

  const columns = new Map<string, number>()
  header.values.forEach((name, index) => {
    columns.set(name.trim().toLowerCase(), index)
  })
  for (const required of ['wt_id', 'username', 'squadron', 'allow']) {
    if (!columns.has(required)) {
      throw new Error(`CSV is missing the required "${required}" column.`)
    }
  }

  const result: OpenAllowlistRow[] = []
  const seen = new Set<string>()

  for (const row of rows.slice(1)) {
    const get = (name: string): string => {
      const index = columns.get(name)
      if (index === undefined) {
        return ''
      }
      return (row.values[index] ?? '').trim()
    }

    const wtId = get('wt_id')
    if (!/^\d+$/.test(wtId)) {
      throw new Error(`Line ${row.line}: wt_id must be a numeric string.`)
    }
    if (seen.has(wtId)) {
      throw new Error(`Line ${row.line}: duplicate wt_id ${wtId}.`)
    }
    seen.add(wtId)

    const username = get('username')
    if (username === '') {
      throw new Error(`Line ${row.line}: username is required.`)
    }
    const squadron = get('squadron')
    if (squadron === '') {
      throw new Error(`Line ${row.line}: squadron is required.`)
    }

    result.push({
      wt_id: wtId,
      username,
      squadron,
      allow: parseAllow(get('allow'), row.line),
    })
  }

  return result
}

export function buildOpenAllowlistCsv(rows: OpenAllowlistRow[]): string {
  const lines = ['wt_id,username,squadron,allow']
  for (const row of rows) {
    lines.push(
      [
        escapeCsvField(row.wt_id),
        escapeCsvField(row.username),
        escapeCsvField(row.squadron),
        row.allow ? 'true' : 'false',
      ].join(','),
    )
  }
  return `${lines.join('\n')}\n`
}

export function resetOpenAllowlist(
  rows: OpenAllowlistRow[],
  wtIds: ReadonlySet<string>,
): { rows: OpenAllowlistRow[]; changed: number } {
  let changed = 0
  const next = rows.map((row) => {
    if (row.allow && wtIds.has(row.wt_id)) {
      changed += 1
      return { ...row, allow: false }
    }
    return { ...row }
  })
  return { rows: next, changed }
}

export function mergeOpenAllowlist(
  existing: OpenAllowlistRow[],
  filtered: ReadonlyArray<OpenAccountEntry>,
): OpenAllowlistMergeResult {
  const current = new Map(filtered.map((entry) => [entry.wt_id, entry]))
  const seen = new Set<string>()
  const rows = existing.map((row) => {
    seen.add(row.wt_id)
    const latest = current.get(row.wt_id)
    return latest === undefined
      ? { ...row }
      : { ...row, username: latest.username, squadron: latest.squadron }
  })

  let added = 0
  for (const entry of filtered) {
    if (seen.has(entry.wt_id)) {
      continue
    }
    seen.add(entry.wt_id)
    rows.push({
      wt_id: entry.wt_id,
      username: entry.username,
      squadron: entry.squadron,
      allow: false,
    })
    added += 1
  }

  return { rows, added }
}

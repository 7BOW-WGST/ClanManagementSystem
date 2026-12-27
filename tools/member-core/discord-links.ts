import type { Database } from 'bun:sqlite'
import { parseCsv } from './csv'

export interface DiscordLinkRow {
  line: number
  discord_id: string
  member_id: number
}

export interface DiscordLinkUpdate {
  line: number
  discord_id: string
  member_id: number
  member_nickname: string
  previous_member_id: number | null
}

export interface DiscordLinkImportResult {
  processed: number
  updated: number
  skipped: number
  reassigned: number
  updates: DiscordLinkUpdate[]
  dryRun: boolean
}

interface ExistingDiscordAccount {
  discord_id: string
  member_id: number | null
}

export function parseDiscordLinksCsv(text: string): DiscordLinkRow[] {
  const rows = parseCsv(text).filter((row) => row.values.some((entry) => entry.trim() !== ''))
  const header = rows[0]
  if (header === undefined) {
    return []
  }

  const columns = new Map<string, number>()
  header.values.forEach((name, index) => {
    columns.set(name.trim().toLowerCase(), index)
  })
  for (const required of ['discord_id', 'member_id']) {
    if (!columns.has(required)) {
      throw new Error(`CSV is missing the required "${required}" column.`)
    }
  }

  const result: DiscordLinkRow[] = []
  const seen = new Set<string>()
  for (const row of rows.slice(1)) {
    const get = (name: string): string => {
      const index = columns.get(name)
      if (index === undefined) {
        return ''
      }
      return (row.values[index] ?? '').trim()
    }

    const discordId = get('discord_id')
    if (discordId === '') {
      throw new Error(`Line ${row.line}: discord_id is required.`)
    }
    if (!/^\d+$/.test(discordId)) {
      throw new Error(`Line ${row.line}: discord_id must be numeric.`)
    }
    if (seen.has(discordId)) {
      throw new Error(`Line ${row.line}: duplicate discord_id ${discordId}.`)
    }
    seen.add(discordId)

    const memberRaw = get('member_id')
    if (memberRaw === '') {
      throw new Error(`Line ${row.line}: member_id is required.`)
    }
    if (!/^\d+$/.test(memberRaw)) {
      throw new Error(`Line ${row.line}: member_id must be numeric.`)
    }
    const memberId = Number(memberRaw)
    if (!Number.isSafeInteger(memberId) || memberId < 1) {
      throw new Error(`Line ${row.line}: member_id must be a positive integer.`)
    }

    result.push({
      line: row.line,
      discord_id: discordId,
      member_id: memberId,
    })
  }

  return result
}

function loadExistingDiscordAccounts(db: Database): Map<string, ExistingDiscordAccount> {
  const rows = db
    .query<ExistingDiscordAccount, []>(
      'SELECT discord_id, member_id FROM discord_accounts',
    )
    .all()
  return new Map(rows.map((row) => [row.discord_id, row]))
}

function loadMemberNicknames(db: Database): Map<number, string> {
  const rows = db
    .query<{ member_id: number; nickname: string }, []>(
      'SELECT member_id, nickname FROM members',
    )
    .all()
  return new Map(rows.map((row) => [row.member_id, row.nickname]))
}

export function importDiscordLinks(
  db: Database,
  text: string,
  options: { dryRun: boolean; reassign?: boolean },
): DiscordLinkImportResult {
  const rows = parseDiscordLinksCsv(text)
  const accounts = loadExistingDiscordAccounts(db)
  const nicknames = loadMemberNicknames(db)
  const updates: DiscordLinkUpdate[] = []
  let skipped = 0
  let reassigned = 0

  for (const row of rows) {
    const account = accounts.get(row.discord_id)
    if (account === undefined) {
      throw new Error(`Line ${row.line}: unknown discord_id ${row.discord_id}.`)
    }
    const nickname = nicknames.get(row.member_id)
    if (nickname === undefined) {
      throw new Error(`Line ${row.line}: member_id ${row.member_id} does not exist.`)
    }

    if (account.member_id === row.member_id) {
      skipped += 1
      continue
    }

    if (account.member_id !== null && !options.reassign) {
      const previousNickname = nicknames.get(account.member_id)
      throw new Error(
        `Line ${row.line}: discord_id ${row.discord_id} is already linked to member ` +
          `${account.member_id}${previousNickname === undefined ? '' : ` "${previousNickname}"`}; ` +
          'pass --reassign to move it.',
      )
    }

    if (account.member_id !== null) {
      reassigned += 1
    }
    updates.push({
      line: row.line,
      discord_id: row.discord_id,
      member_id: row.member_id,
      member_nickname: nickname,
      previous_member_id: account.member_id,
    })
  }

  if (!options.dryRun && updates.length > 0) {
    const write = db.transaction(() => {
      for (const update of updates) {
        db.run('UPDATE discord_accounts SET member_id = ? WHERE discord_id = ?', [
          update.member_id,
          update.discord_id,
        ])
      }
      const violations = db
        .query<Record<string, unknown>, []>('PRAGMA foreign_key_check')
        .all()
      if (violations.length > 0) {
        throw new Error('Foreign key check failed while importing Discord links.')
      }
    })
    write()
  }

  return {
    processed: rows.length,
    updated: updates.length,
    skipped,
    reassigned,
    updates,
    dryRun: options.dryRun,
  }
}

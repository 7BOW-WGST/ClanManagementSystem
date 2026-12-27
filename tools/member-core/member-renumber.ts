import type { Database } from 'bun:sqlite'
import { escapeCsvField, parseCsv } from './csv'

export interface MemberRenumberRow {
  oldMemberId: number
  newMemberId: number
  nickname: string
  discordId: string
  firstJoinAt: string | null
  firstJoinMessageId: string | null
}

export interface MemberRenumberPlan {
  rows: MemberRenumberRow[]
  changed: number
}

export interface WarthunderLinksRemapResult {
  text: string
  rowsUpdated: number
}

interface MemberRow {
  member_id: number
  nickname: string
}

interface DiscordLinkRow {
  discord_id: string
  member_id: number
}

interface JoinEventRow {
  discord_id: string
  event_at: string
  message_id: string
}

function compareMessageIds(left: string, right: string): number {
  if (left.length !== right.length) {
    return left.length - right.length
  }
  return left < right ? -1 : left > right ? 1 : 0
}

function compareJoin(
  left: { event_at: string; message_id: string },
  right: { event_at: string; message_id: string },
): number {
  return (
    left.event_at.localeCompare(right.event_at) ||
    compareMessageIds(left.message_id, right.message_id)
  )
}

// Order all members by earliest Discord join event, pinning the creator to member_id 1.
export function planMemberRenumbering(
  db: Database,
  creatorDiscordId: string,
): MemberRenumberPlan {
  if (!/^\d+$/.test(creatorDiscordId)) {
    throw new Error('Creator Discord ID must be numeric.')
  }

  const members = db
    .query<MemberRow, []>(
      'SELECT member_id, nickname FROM members ORDER BY member_id ASC',
    )
    .all()
  if (members.length === 0) {
    throw new Error('No members found in the database.')
  }

  const links = db
    .query<DiscordLinkRow, []>(
      `SELECT discord_id, member_id
       FROM discord_accounts
       WHERE member_id IS NOT NULL
       ORDER BY discord_id ASC`,
    )
    .all()
  const linksByMember = new Map<number, string[]>()
  for (const link of links) {
    const ids = linksByMember.get(link.member_id) ?? []
    ids.push(link.discord_id)
    linksByMember.set(link.member_id, ids)
  }

  const joinRows = db
    .query<JoinEventRow, []>(
      `SELECT discord_id, event_at, message_id
       FROM discord_group_events
       WHERE event_type = 'join'
       ORDER BY discord_id ASC, event_at ASC, LENGTH(message_id) ASC, message_id ASC`,
    )
    .all()
  const earliestJoin = new Map<string, { event_at: string; message_id: string }>()
  for (const row of joinRows) {
    if (!earliestJoin.has(row.discord_id)) {
      earliestJoin.set(row.discord_id, {
        event_at: row.event_at,
        message_id: row.message_id,
      })
    }
  }

  interface Candidate {
    member: MemberRow
    discordId: string
    firstJoin: { event_at: string; message_id: string } | null
    isCreator: boolean
  }

  const candidates: Candidate[] = []
  let creator: Candidate | null = null

  for (const member of members) {
    const discordIds = linksByMember.get(member.member_id) ?? []
    if (discordIds.length === 0) {
      throw new Error(
        `Member ${member.member_id} "${member.nickname}" has no linked Discord account.`,
      )
    }

    const isCreator = discordIds.includes(creatorDiscordId)
    let chosenDiscordId = discordIds[0] ?? ''
    let firstJoin: Candidate['firstJoin'] = null

    for (const discordId of discordIds) {
      const join = earliestJoin.get(discordId)
      if (join === undefined) {
        continue
      }
      if (firstJoin === null || compareJoin(join, firstJoin) < 0) {
        firstJoin = join
        chosenDiscordId = discordId
      }
    }

    if (isCreator) {
      // Keep the configured creator Discord ID for display even if they have multiple accounts.
      chosenDiscordId = creatorDiscordId
    }

    const candidate: Candidate = {
      member,
      discordId: chosenDiscordId,
      firstJoin,
      isCreator,
    }
    if (isCreator) {
      if (creator !== null && creator.member.member_id !== member.member_id) {
        throw new Error(
          `Creator Discord ID ${creatorDiscordId} is linked to multiple members.`,
        )
      }
      creator = candidate
    }
    candidates.push(candidate)
  }

  if (creator === null) {
    throw new Error(`No member is linked to creator Discord ID ${creatorDiscordId}.`)
  }

  const ordered: Candidate[] = [creator]
  const rest = candidates.filter((candidate) => candidate !== creator)
  for (const candidate of rest) {
    if (candidate.firstJoin === null) {
      throw new Error(
        `Member ${candidate.member.member_id} "${candidate.member.nickname}" ` +
          `(${candidate.discordId}) has no Discord join event.`,
      )
    }
  }
  rest.sort((left, right) => {
    const leftJoin = left.firstJoin
    const rightJoin = right.firstJoin
    if (leftJoin === null || rightJoin === null) {
      return 0
    }
    return (
      compareJoin(leftJoin, rightJoin) ||
      left.member.member_id - right.member.member_id
    )
  })
  ordered.push(...rest)

  const rows: MemberRenumberRow[] = ordered.map((candidate, index) => ({
    oldMemberId: candidate.member.member_id,
    newMemberId: index + 1,
    nickname: candidate.member.nickname,
    discordId: candidate.discordId,
    firstJoinAt: candidate.firstJoin?.event_at ?? null,
    firstJoinMessageId: candidate.firstJoin?.message_id ?? null,
  }))

  return {
    rows,
    changed: rows.filter((row) => row.oldMemberId !== row.newMemberId).length,
  }
}

const MEMBER_REFERENCING_TABLES = [
  'discord_accounts',
  'nickname_events',
  'warthunder_accounts',
] as const

export function applyMemberRenumbering(
  db: Database,
  plan: MemberRenumberPlan,
): number {
  const maxOldId = plan.rows.reduce(
    (max, row) => (row.oldMemberId > max ? row.oldMemberId : max),
    0,
  )
  const offset = maxOldId + 1_000_000

  const renumber = db.transaction((rows: MemberRenumberRow[]) => {
    db.exec('PRAGMA defer_foreign_keys = ON')

    for (const row of rows) {
      db.run('UPDATE members SET member_id = ? WHERE member_id = ?', [
        row.oldMemberId + offset,
        row.oldMemberId,
      ])
      for (const table of MEMBER_REFERENCING_TABLES) {
        db.run(`UPDATE ${table} SET member_id = ? WHERE member_id = ?`, [
          row.oldMemberId + offset,
          row.oldMemberId,
        ])
      }
    }

    for (const row of rows) {
      db.run('UPDATE members SET member_id = ? WHERE member_id = ?', [
        row.newMemberId,
        row.oldMemberId + offset,
      ])
      for (const table of MEMBER_REFERENCING_TABLES) {
        db.run(`UPDATE ${table} SET member_id = ? WHERE member_id = ?`, [
          row.newMemberId,
          row.oldMemberId + offset,
        ])
      }
    }

    const violations = db
      .query<Record<string, unknown>, []>('PRAGMA foreign_key_check')
      .all()
    if (violations.length > 0) {
      throw new Error(`Foreign key check failed during member renumbering.`)
    }
  })

  renumber(plan.rows)
  return plan.rows.length
}

// Rewrite only the member_id column of a warthunder-links CSV using the old -> new mapping.
export function remapWarthunderLinksCsv(
  text: string,
  plan: MemberRenumberPlan,
): WarthunderLinksRemapResult {
  const mapping = new Map(plan.rows.map((row) => [row.oldMemberId, row.newMemberId]))
  const rows = parseCsv(text).filter((row) => row.values.some((entry) => entry.trim() !== ''))
  const header = rows[0]
  if (header === undefined) {
    return { text, rowsUpdated: 0 }
  }

  const memberIndex = header.values.findIndex(
    (value) => value.trim().toLowerCase() === 'member_id',
  )
  if (memberIndex < 0) {
    return { text, rowsUpdated: 0 }
  }

  const lines: string[] = [header.values.map((value) => escapeCsvField(value)).join(',')]
  let rowsUpdated = 0

  for (const row of rows.slice(1)) {
    const values = [...row.values]
    while (values.length < header.values.length) {
      values.push('')
    }
    const rawMemberId = (values[memberIndex] ?? '').trim()
    if (rawMemberId !== '') {
      if (!/^\d+$/.test(rawMemberId)) {
        throw new Error(`Line ${row.line}: member_id must be numeric.`)
      }
      const oldMemberId = Number(rawMemberId)
      const newMemberId = mapping.get(oldMemberId)
      if (newMemberId === undefined) {
        throw new Error(
          `Line ${row.line}: member_id ${oldMemberId} does not exist in the renumbering plan.`,
        )
      }
      if (newMemberId !== oldMemberId) {
        values[memberIndex] = String(newMemberId)
        rowsUpdated += 1
      }
    }
    lines.push(values.slice(0, header.values.length).map((value) => escapeCsvField(value)).join(','))
  }

  return {
    text: `${lines.join('\n')}\n`,
    rowsUpdated,
  }
}

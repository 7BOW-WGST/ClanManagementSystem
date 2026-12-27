import type { Database } from 'bun:sqlite'

export type JoinDateSource = 'discord_placeholder' | 'warthunder_squadron' | 'manual'

export interface DerivedJoinDateMatch {
  member_id: number
  nickname: string
  joined_at: string
  source: 'warthunder_squadron'
  wt_id: string
  squadron: string
  discord_join_at: string
  day_offset: number
}

export interface DeriveClanJoinDatesResult {
  processed: number
  confirmed: number
  unconfirmed: number
  manualSkipped: number
  updated: number
  unchanged: number
  matches: DerivedJoinDateMatch[]
  dryRun: boolean
}

interface MemberJoinRow {
  member_id: number
  nickname: string
  joined_at: string | null
  joined_at_source: JoinDateSource
}

interface DiscordJoinRow {
  member_id: number
  event_at: string
}

interface SquadronJoinRow {
  member_id: number
  wt_id: string
  squadron: string
  squadron_joined_at: string
}

interface DiscordPlaceholderRow {
  member_id: number
  joined_at: string
}

function utcDate(value: string): string {
  return value.slice(0, 10)
}

function dayOffset(date: string, earlierDate: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00.000Z`) - Date.parse(`${earlierDate}T00:00:00.000Z`)) /
      86_400_000,
  )
}

export function deriveClanJoinDates(
  db: Database,
  options: { dryRun: boolean },
): DeriveClanJoinDatesResult {
  const members = db
    .query<MemberJoinRow, []>(
      `SELECT member_id, nickname, joined_at, joined_at_source
       FROM members
       ORDER BY member_id ASC`,
    )
    .all()
  const discordJoins = db
    .query<DiscordJoinRow, []>(
      `SELECT a.member_id, e.event_at
       FROM discord_accounts a
       JOIN discord_group_events e ON e.discord_id = a.discord_id AND e.event_type = 'join'
       WHERE a.member_id IS NOT NULL
       ORDER BY a.member_id ASC, e.event_at ASC`,
    )
    .all()
  const joinsByMember = new Map<number, string[]>()
  for (const row of discordJoins) {
    const dates = joinsByMember.get(row.member_id) ?? []
    dates.push(row.event_at)
    joinsByMember.set(row.member_id, dates)
  }

  const squadronJoins = db
    .query<SquadronJoinRow, []>(
      `SELECT member_id, wt_id, squadron, squadron_joined_at
       FROM warthunder_accounts
       WHERE member_id IS NOT NULL AND squadron_joined_at IS NOT NULL
       ORDER BY member_id ASC, squadron_joined_at ASC, wt_id ASC`,
    )
    .all()
  const wtByMember = new Map<number, SquadronJoinRow[]>()
  for (const row of squadronJoins) {
    const list = wtByMember.get(row.member_id) ?? []
    list.push(row)
    wtByMember.set(row.member_id, list)
  }

  const placeholderRows = db
    .query<DiscordPlaceholderRow, []>(
      `SELECT member_id, MAX(joined_at) AS joined_at
       FROM discord_accounts
       WHERE member_id IS NOT NULL AND joined_at IS NOT NULL
       GROUP BY member_id`,
    )
    .all()
  const placeholderByMember = new Map(
    placeholderRows.map((row) => [row.member_id, row.joined_at]),
  )

  const matches: DerivedJoinDateMatch[] = []
  const updates: Array<{ member_id: number; joined_at: string | null; source: JoinDateSource }> = []
  let manualSkipped = 0
  let confirmed = 0
  let unconfirmed = 0

  for (const member of members) {
    if (member.joined_at_source === 'manual') {
      manualSkipped += 1
      continue
    }

    const discordDates = joinsByMember.get(member.member_id) ?? []
    const wtRows = wtByMember.get(member.member_id) ?? []
    let match: DerivedJoinDateMatch | null = null

    for (const wt of wtRows) {
      const wtDate = utcDate(wt.squadron_joined_at)
      for (const discordJoinAt of discordDates) {
        const offset = dayOffset(wtDate, utcDate(discordJoinAt))
        if (offset === 0 || offset === 1) {
          match = {
            member_id: member.member_id,
            nickname: member.nickname,
            joined_at: wt.squadron_joined_at,
            source: 'warthunder_squadron',
            wt_id: wt.wt_id,
            squadron: wt.squadron,
            discord_join_at: discordJoinAt,
            day_offset: offset,
          }
          break
        }
      }
      if (match !== null) {
        break
      }
    }

    if (match !== null) {
      confirmed += 1
      matches.push(match)
      if (
        member.joined_at !== match.joined_at ||
        member.joined_at_source !== 'warthunder_squadron'
      ) {
        updates.push({
          member_id: member.member_id,
          joined_at: match.joined_at,
          source: 'warthunder_squadron',
        })
      }
      continue
    }

    unconfirmed += 1
    const placeholder = placeholderByMember.get(member.member_id) ?? member.joined_at
    if (
      member.joined_at !== placeholder ||
      member.joined_at_source !== 'discord_placeholder'
    ) {
      updates.push({
        member_id: member.member_id,
        joined_at: placeholder,
        source: 'discord_placeholder',
      })
    }
  }

  if (!options.dryRun && updates.length > 0) {
    const write = db.transaction(() => {
      for (const update of updates) {
        db.run(
          'UPDATE members SET joined_at = ?, joined_at_source = ? WHERE member_id = ?',
          [update.joined_at, update.source, update.member_id],
        )
      }
    })
    write()
  }

  return {
    processed: members.length,
    confirmed,
    unconfirmed,
    manualSkipped,
    updated: updates.length,
    unchanged: members.length - manualSkipped - updates.length,
    matches,
    dryRun: options.dryRun,
  }
}

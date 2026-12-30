import type { LeaderboardRow } from './leaderboard'

export interface MemberSnapshot {
  username: string
  uid?: string | null
  personalClanRating: number
  squadronRole: string | null
  squadronJoinedAt: string
}

export interface MemberChange {
  username: string
  rating_before: number | null
  rating_after: number | null
  rating_delta: number | null
  is_roster_join: boolean
  is_roster_leave: boolean
  is_rating_change: boolean
  role_before: string | null
  role_after: string | null
  role_changed: boolean
  joined_at_before: string | null
  joined_at_after: string | null
  joined_at_changed: boolean
  participated: boolean
}

export interface LeaderboardDelta {
  rating_delta: number
  battles_delta: number
  wins_delta: number
  losses_delta: number
  akills_delta: number
  gkills_delta: number
  deaths_delta: number
  ftime_delta: number
}

export function diffMembers(
  previous: ReadonlyMap<string, MemberSnapshot>,
  current: readonly MemberSnapshot[],
): MemberChange[] {
  const currentMap = new Map<string, MemberSnapshot>()
  for (const member of current) {
    currentMap.set(member.username, member)
  }

  const usernames = new Set<string>([...previous.keys(), ...currentMap.keys()])
  const changes: MemberChange[] = []

  for (const username of [...usernames].sort()) {
    const before = previous.get(username)
    const after = currentMap.get(username)

    if (before !== undefined && after !== undefined) {
      const ratingDelta = after.personalClanRating - before.personalClanRating
      const ratingChanged = ratingDelta !== 0
      const roleChanged = before.squadronRole !== after.squadronRole
      const joinedAtChanged = before.squadronJoinedAt !== after.squadronJoinedAt
      if (!ratingChanged && !roleChanged && !joinedAtChanged) {
        continue
      }
      changes.push({
        username,
        rating_before: before.personalClanRating,
        rating_after: after.personalClanRating,
        rating_delta: ratingDelta,
        is_roster_join: false,
        is_roster_leave: false,
        is_rating_change: ratingChanged,
        role_before: before.squadronRole,
        role_after: after.squadronRole,
        role_changed: roleChanged,
        joined_at_before: before.squadronJoinedAt,
        joined_at_after: after.squadronJoinedAt,
        joined_at_changed: joinedAtChanged,
        participated: ratingChanged,
      })
      continue
    }

    if (after !== undefined) {
      changes.push({
        username,
        rating_before: null,
        rating_after: after.personalClanRating,
        rating_delta: null,
        is_roster_join: true,
        is_roster_leave: false,
        is_rating_change: false,
        role_before: null,
        role_after: after.squadronRole,
        role_changed: false,
        joined_at_before: null,
        joined_at_after: after.squadronJoinedAt,
        joined_at_changed: false,
        participated: false,
      })
      continue
    }

    if (before !== undefined) {
      changes.push({
        username,
        rating_before: before.personalClanRating,
        rating_after: null,
        rating_delta: null,
        is_roster_join: false,
        is_roster_leave: true,
        is_rating_change: false,
        role_before: before.squadronRole,
        role_after: null,
        role_changed: false,
        joined_at_before: before.squadronJoinedAt,
        joined_at_after: null,
        joined_at_changed: false,
        participated: false,
      })
    }
  }

  return changes
}

export function newTransactionIds(
  previous: readonly string[],
  current: readonly string[],
): string[] {
  const previousSet = new Set(previous)
  const seen = new Set<string>()
  const added: string[] = []
  for (const id of current) {
    if (!previousSet.has(id) && !seen.has(id)) {
      seen.add(id)
      added.push(id)
    }
  }
  return added
}

export function diffLeaderboardRows(
  previous: LeaderboardRow,
  current: LeaderboardRow,
): LeaderboardDelta {
  const battlesDelta = current.battles - previous.battles
  const winsDelta = current.wins - previous.wins
  return {
    rating_delta: current.rating - previous.rating,
    battles_delta: battlesDelta,
    wins_delta: winsDelta,
    losses_delta: battlesDelta - winsDelta,
    akills_delta: current.akills - previous.akills,
    gkills_delta: current.gkills - previous.gkills,
    deaths_delta: current.deaths - previous.deaths,
    ftime_delta: current.ftime - previous.ftime,
  }
}

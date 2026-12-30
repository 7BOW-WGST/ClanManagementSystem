import type { Database } from 'bun:sqlite'
import {
  loadMemberStates,
  loadSquadronStates,
  type MemberStateRow,
  type SquadronStateRow,
  type StatusPollRunRow,
  type StatusEventRow,
} from './db'
import type { StatusEventJson } from './events'
import type { MemberSnapshot, SquadronSnapshot } from './sources'

export type StatusEventType =
  | 'member_joined'
  | 'member_left'
  | 'member_transferred'
  | 'nickname_changed'
  | 'role_changed'
  | 'joined_at_changed'
  | 'rating_changed'
  | 'activity_changed'
  | 'squadron_stats_changed'
  | 'source_changed'
  | 'season_reset'

export interface StatusPollInput {
  startedAt: string
  capturedAt: string
  snapshots: readonly SquadronSnapshot[]
  errors?: readonly string[]
}

export interface StatusRecordResult {
  pollRunId: number
  ok: boolean
  squadronsOk: number
  events: StatusEventJson[]
  errors: string[]
}

interface EventDraft {
  squadronId: string
  eventType: StatusEventType
  memberKey: string | null
  uid: string | null
  nickname: string | null
  details: Record<string, unknown>
}

const RATING_EPSILON = 0.0001

function ratingChanged(before: number, after: number): boolean {
  return Math.abs(after - before) > RATING_EPSILON
}

function sameDate(left: string | null, right: string | null): boolean {
  if (left === null || right === null) {
    return left === right
  }
  return left.slice(0, 10) === right.slice(0, 10)
}

function parseJsonRecord(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function parseJsonNumberRecord(value: string): Record<string, number> {
  const raw = parseJsonRecord(value)
  const result: Record<string, number> = {}
  for (const [key, item] of Object.entries(raw)) {
    if (typeof item === 'number' && Number.isFinite(item)) {
      result[key] = item
    }
  }
  return result
}

function parseJsonPeriodRecord(value: string): Record<string, { activity: number; exp: number }> {
  const raw = parseJsonRecord(value)
  const result: Record<string, { activity: number; exp: number }> = {}
  for (const [key, item] of Object.entries(raw)) {
    if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
      const record = item as Record<string, unknown>
      result[key] = {
        activity: typeof record.activity === 'number' ? record.activity : 0,
        exp: typeof record.exp === 'number' ? record.exp : 0,
      }
    }
  }
  return result
}

function changedStats(
  previous: SquadronStateRow,
  current: SquadronSnapshot,
): Record<string, { before: unknown; after: unknown }> {
  const changes: Record<string, { before: unknown; after: unknown }> = {}
  const set = (key: string, before: unknown, after: unknown): void => {
    if (before !== after) {
      changes[key] = { before, after }
    }
  }
  set('code', previous.code, current.code)
  set('name', previous.name, current.name)
  set('tag', previous.tag, current.tag)
  set('status', previous.status, current.status)
  set('member_count', previous.member_count, current.memberCount)
  set('mlimit', previous.mlimit, current.mlimit)
  if (ratingChanged(previous.rating, current.rating)) {
    changes.rating = { before: previous.rating, after: current.rating }
  }
  set('activity', previous.activity, current.activity)
  set('activity_current', previous.activity_current, current.activityCurrent)
  set('leaderboard_pos', previous.leaderboard_pos, current.leaderboardPos)
  set('battles', previous.battles, current.battles)
  set('wins', previous.wins, current.wins)
  set('akills', previous.akills, current.akills)
  set('gkills', previous.gkills, current.gkills)
  set('deaths', previous.deaths, current.deaths)
  set('ftime', previous.ftime, current.ftime)
  return changes
}

interface PreviousMember {
  row: MemberStateRow
  matched: boolean
}

interface JoinCandidate {
  snapshot: SquadronSnapshot
  member: MemberSnapshot
}

interface LeaveCandidate {
  snapshot: SquadronSnapshot
  row: MemberStateRow
}

function insertEvent(
  db: Database,
  capturedAt: string,
  draft: EventDraft,
): StatusEventJson {
  const result = db.run(
    `INSERT INTO status_events (
       detected_at, squadron_id, event_type, member_key, uid, nickname, details_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      capturedAt,
      draft.squadronId,
      draft.eventType,
      draft.memberKey,
      draft.uid,
      draft.nickname,
      JSON.stringify(draft.details),
    ],
  )
  return {
    type: 'wt_status_event',
    event_id: Number(result.lastInsertRowid),
    detected_at: capturedAt,
    squadron_id: draft.squadronId,
    event_type: draft.eventType,
    member_key: draft.memberKey,
    uid: draft.uid,
    nickname: draft.nickname,
    details: draft.details,
  }
}

function upsertSquadronState(
  db: Database,
  snapshot: SquadronSnapshot,
  capturedAt: string,
  pollRunId: number,
): void {
  db.run(
    `INSERT INTO squadron_state (
       squadron_id, code, name, tag, status, member_count, mlimit,
       rating, activity, activity_current, leaderboard_pos,
       battles, wins, akills, gkills, deaths, ftime,
       season_id, source, fetched_at, last_poll_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(squadron_id) DO UPDATE SET
       code = excluded.code,
       name = excluded.name,
       tag = excluded.tag,
       status = excluded.status,
       member_count = excluded.member_count,
       mlimit = excluded.mlimit,
       rating = excluded.rating,
       activity = excluded.activity,
       activity_current = excluded.activity_current,
       leaderboard_pos = excluded.leaderboard_pos,
       battles = excluded.battles,
       wins = excluded.wins,
       akills = excluded.akills,
       gkills = excluded.gkills,
       deaths = excluded.deaths,
       ftime = excluded.ftime,
       season_id = excluded.season_id,
       source = excluded.source,
       fetched_at = excluded.fetched_at,
       last_poll_id = excluded.last_poll_id`,
    [
      snapshot.clanId,
      snapshot.code,
      snapshot.name,
      snapshot.tag,
      snapshot.status,
      snapshot.memberCount,
      snapshot.mlimit,
      snapshot.rating,
      snapshot.activity,
      snapshot.activityCurrent,
      snapshot.leaderboardPos,
      snapshot.battles,
      snapshot.wins,
      snapshot.akills,
      snapshot.gkills,
      snapshot.deaths,
      snapshot.ftime,
      snapshot.seasonId,
      snapshot.source,
      capturedAt,
      pollRunId,
    ],
  )
}

function upsertMemberState(
  db: Database,
  squadronId: string,
  member: MemberSnapshot,
  firstSeenAt: string,
  capturedAt: string,
): void {
  db.run(
    `INSERT INTO member_state (
       squadron_id, member_key, uid, nickname, rank, role, joined_at,
       personal_rating, activity, activity_current, activity_total,
       activity_history_json, exp_activity_json, first_seen_at, last_seen_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(squadron_id, member_key) DO UPDATE SET
       uid = excluded.uid,
       nickname = excluded.nickname,
       rank = excluded.rank,
       role = excluded.role,
       joined_at = excluded.joined_at,
       personal_rating = excluded.personal_rating,
       activity = excluded.activity,
       activity_current = excluded.activity_current,
       activity_total = excluded.activity_total,
       activity_history_json = excluded.activity_history_json,
       exp_activity_json = excluded.exp_activity_json,
       last_seen_at = excluded.last_seen_at`,
    [
      squadronId,
      member.memberKey,
      member.uid,
      member.nickname,
      member.rank,
      member.role,
      member.joinedAt,
      member.personalRating,
      member.activity,
      member.activityCurrent,
      member.activityTotal,
      JSON.stringify(member.activityHistory),
      JSON.stringify(member.expActivity),
      firstSeenAt,
      capturedAt,
    ],
  )
}

function memberStateToSnapshot(row: MemberStateRow): MemberSnapshot {
  return {
    memberKey: row.member_key,
    uid: row.uid,
    nickname: row.nickname,
    rank: row.rank,
    role: row.role,
    joinedAt: row.joined_at,
    personalRating: row.personal_rating,
    activity: row.activity,
    activityCurrent: row.activity_current,
    activityTotal: row.activity_total,
    activityHistory: parseJsonNumberRecord(row.activity_history_json),
    expActivity: parseJsonPeriodRecord(row.exp_activity_json),
  }
}

export function recordStatusPoll(db: Database, input: StatusPollInput): StatusRecordResult {
  const write = db.transaction((): StatusRecordResult => {
    const previousSquadrons = loadSquadronStates(db)
    const allPreviousMembers = loadMemberStates(db)
    const previousMembersBySquadron = new Map<string, Map<string, PreviousMember>>()
    for (const row of allPreviousMembers) {
      let map = previousMembersBySquadron.get(row.squadron_id)
      if (map === undefined) {
        map = new Map()
        previousMembersBySquadron.set(row.squadron_id, map)
      }
      map.set(row.member_key, { row, matched: false })
    }

    const errors = [...(input.errors ?? [])]
    const eventDrafts: EventDraft[] = []
    const joinCandidates: JoinCandidate[] = []
    const leaveCandidates: LeaveCandidate[] = []
    const memberDeletes: Array<{ squadronId: string; memberKey: string }> = []
    const memberUpserts: Array<{
      squadronId: string
      member: MemberSnapshot
      firstSeenAt: string
    }> = []
    const stateUpserts: SquadronSnapshot[] = []
    const processedSnapshots: SquadronSnapshot[] = []

    for (const snapshot of input.snapshots) {
      processedSnapshots.push(snapshot)
      const previousState = previousSquadrons.get(snapshot.clanId)
      const previousMap = previousMembersBySquadron.get(snapshot.clanId) ?? new Map<string, PreviousMember>()

      if (previousState === undefined) {
        stateUpserts.push(snapshot)
        for (const member of snapshot.members) {
          memberUpserts.push({
            squadronId: snapshot.clanId,
            member,
            firstSeenAt: input.capturedAt,
          })
        }
        continue
      }

      const sourceChanged = previousState.source !== snapshot.source
      if (
        previousState.season_id !== null &&
        snapshot.seasonId !== null &&
        previousState.season_id !== snapshot.seasonId
      ) {
        eventDrafts.push({
          squadronId: snapshot.clanId,
          eventType: 'season_reset',
          memberKey: null,
          uid: null,
          nickname: null,
          details: {
            before_season_id: previousState.season_id,
            after_season_id: snapshot.seasonId,
            rating_before: previousState.rating,
            rating_after: snapshot.rating,
          },
        })
      }

      if (sourceChanged) {
        eventDrafts.push({
          squadronId: snapshot.clanId,
          eventType: 'source_changed',
          memberKey: null,
          uid: null,
          nickname: null,
          details: { before: previousState.source, after: snapshot.source },
        })
      } else {
        const stats = changedStats(previousState, snapshot)
        if (Object.keys(stats).length > 0) {
          eventDrafts.push({
            squadronId: snapshot.clanId,
            eventType: 'squadron_stats_changed',
            memberKey: null,
            uid: null,
            nickname: null,
            details: { changes: stats },
          })
        }
      }

      const previousByUid = new Map<string, PreviousMember>()
      const previousByNickname = new Map<string, PreviousMember>()
      for (const entry of previousMap.values()) {
        if (entry.row.uid !== null) {
          previousByUid.set(entry.row.uid, entry)
        }
        previousByNickname.set(entry.row.nickname.toLowerCase(), entry)
      }

      const currentKeys = new Set<string>()

      for (const member of snapshot.members) {
        currentKeys.add(member.memberKey)
        let matched: PreviousMember | undefined
        if (member.uid !== null) {
          const byUid = previousByUid.get(member.uid)
          if (byUid !== undefined && !byUid.matched) {
            matched = byUid
          }
        }
        if (matched === undefined) {
          const byNick = previousByNickname.get(member.nickname.toLowerCase())
          if (byNick !== undefined && !byNick.matched) {
            matched = byNick
          }
        }

        if (matched === undefined) {
          joinCandidates.push({ snapshot, member })
          memberUpserts.push({
            squadronId: snapshot.clanId,
            member,
            firstSeenAt: input.capturedAt,
          })
          continue
        }

        matched.matched = true
        const before = memberStateToSnapshot(matched.row)
        if (matched.row.member_key !== member.memberKey) {
          memberDeletes.push({ squadronId: snapshot.clanId, memberKey: matched.row.member_key })
        }
        memberUpserts.push({
          squadronId: snapshot.clanId,
          member,
          firstSeenAt: matched.row.first_seen_at,
        })

        if (before.nickname !== member.nickname) {
          eventDrafts.push({
            squadronId: snapshot.clanId,
            eventType: 'nickname_changed',
            memberKey: member.memberKey,
            uid: member.uid,
            nickname: member.nickname,
            details: { before: before.nickname, after: member.nickname },
          })
        }

        const roleChanged =
          before.role !== member.role ||
          (before.rank !== null && member.rank !== null && before.rank !== member.rank)
        const roleArtifact = sourceChanged && before.rank === null && before.role === member.role
        if (roleChanged && !roleArtifact) {
          eventDrafts.push({
            squadronId: snapshot.clanId,
            eventType: 'role_changed',
            memberKey: member.memberKey,
            uid: member.uid,
            nickname: member.nickname,
            details: {
              rank_before: before.rank,
              rank_after: member.rank,
              role_before: before.role,
              role_after: member.role,
            },
          })
        }

        const joinedChanged =
          sourceChanged
            ? !sameDate(before.joinedAt, member.joinedAt) &&
              before.joinedAt !== null &&
              member.joinedAt !== null
            : before.joinedAt !== member.joinedAt
        if (joinedChanged) {
          eventDrafts.push({
            squadronId: snapshot.clanId,
            eventType: 'joined_at_changed',
            memberKey: member.memberKey,
            uid: member.uid,
            nickname: member.nickname,
            details: { before: before.joinedAt, after: member.joinedAt },
          })
        }

        // A source switch resets the metric baseline: public integers and ThunderAPI
        // decimals are not comparable, and activity semantics differ between sources.
        const changedRating = !sourceChanged && ratingChanged(before.personalRating, member.personalRating)
        if (changedRating) {
          eventDrafts.push({
            squadronId: snapshot.clanId,
            eventType: 'rating_changed',
            memberKey: member.memberKey,
            uid: member.uid,
            nickname: member.nickname,
            details: {
              before: before.personalRating,
              after: member.personalRating,
              delta: member.personalRating - before.personalRating,
            },
          })
        }

        if (!sourceChanged && before.activity !== member.activity) {
          eventDrafts.push({
            squadronId: snapshot.clanId,
            eventType: 'activity_changed',
            memberKey: member.memberKey,
            uid: member.uid,
            nickname: member.nickname,
            details: {
              before: before.activity,
              after: member.activity,
              delta: member.activity - before.activity,
            },
          })
        }
      }

      for (const entry of previousMap.values()) {
        if (!entry.matched && !currentKeys.has(entry.row.member_key)) {
          leaveCandidates.push({ snapshot, row: entry.row })
          memberDeletes.push({ squadronId: snapshot.clanId, memberKey: entry.row.member_key })
        }
      }

      stateUpserts.push(snapshot)
    }

    const leaveByUid = new Map<string, LeaveCandidate>()
    for (const candidate of leaveCandidates) {
      if (candidate.row.uid !== null && !leaveByUid.has(candidate.row.uid)) {
        leaveByUid.set(candidate.row.uid, candidate)
      }
    }
    const transferredLeaves = new Set<string>()
    for (const join of joinCandidates) {
      const uid = join.member.uid
      if (uid === null) {
        continue
      }
      const leave = leaveByUid.get(uid)
      if (leave === undefined || transferredLeaves.has(uid)) {
        continue
      }
      if (leave.snapshot.clanId === join.snapshot.clanId) {
        continue
      }
      transferredLeaves.add(uid)
      eventDrafts.push({
        squadronId: join.snapshot.clanId,
        eventType: 'member_transferred',
        memberKey: join.member.memberKey,
        uid,
        nickname: join.member.nickname,
        details: {
          from_squadron_id: leave.snapshot.clanId,
          from_squadron_code: leave.snapshot.code,
          to_squadron_id: join.snapshot.clanId,
          to_squadron_code: join.snapshot.code,
          from_nickname: leave.row.nickname,
          to_nickname: join.member.nickname,
        },
      })
    }
    for (const join of joinCandidates) {
      if (join.member.uid !== null && transferredLeaves.has(join.member.uid)) {
        continue
      }
      eventDrafts.push({
        squadronId: join.snapshot.clanId,
        eventType: 'member_joined',
        memberKey: join.member.memberKey,
        uid: join.member.uid,
        nickname: join.member.nickname,
        details: {
          role: join.member.role,
          rank: join.member.rank,
          joined_at: join.member.joinedAt,
          personal_rating: join.member.personalRating,
        },
      })
    }
    for (const leave of leaveCandidates) {
      if (leave.row.uid !== null && transferredLeaves.has(leave.row.uid)) {
        continue
      }
      eventDrafts.push({
        squadronId: leave.snapshot.clanId,
        eventType: 'member_left',
        memberKey: leave.row.member_key,
        uid: leave.row.uid,
        nickname: leave.row.nickname,
        details: {
          role: leave.row.role,
          rank: leave.row.rank,
          joined_at: leave.row.joined_at,
          personal_rating: leave.row.personal_rating,
        },
      })
    }

    const ok = errors.length === 0
    const pollResult = db.run(
      `INSERT INTO poll_runs (started_at, finished_at, ok, error, squadrons_ok, events_recorded)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        input.startedAt,
        input.capturedAt,
        ok ? 1 : 0,
        ok ? null : errors.join('; '),
        processedSnapshots.length,
        eventDrafts.length,
      ],
    )
    const pollRunId = Number(pollResult.lastInsertRowid)

    for (const snapshot of processedSnapshots) {
      stateUpserts.push(snapshot)
    }
    // Upsert each state once (baseline and regular snapshots are both in processedSnapshots).
    for (const snapshot of new Map(stateUpserts.map((item) => [item.clanId, item])).values()) {
      upsertSquadronState(db, snapshot, input.capturedAt, pollRunId)
    }

    const deleteKeys = new Set(memberDeletes.map((item) => `${item.squadronId}\u0000${item.memberKey}`))
    for (const item of memberDeletes) {
      if (!deleteKeys.has(`${item.squadronId}\u0000${item.memberKey}`)) continue
      db.run('DELETE FROM member_state WHERE squadron_id = ? AND member_key = ?', [
        item.squadronId,
        item.memberKey,
      ])
    }
    for (const item of memberUpserts) {
      upsertMemberState(db, item.squadronId, item.member, item.firstSeenAt, input.capturedAt)
    }

    const events: StatusEventJson[] = []
    for (const draft of eventDrafts) {
      events.push(insertEvent(db, input.capturedAt, draft))
    }

    return {
      pollRunId,
      ok,
      squadronsOk: processedSnapshots.length,
      events,
      errors,
    }
  })

  return write()
}

export function loadRecentEvents(db: Database, limit = 20): StatusEventRow[] {
  return db
    .query<StatusEventRow, [number]>(
      'SELECT * FROM status_events ORDER BY id DESC LIMIT ?',
    )
    .all(limit)
}

export function loadLatestPollRun(db: Database): StatusPollRunRow | undefined {
  return (
    db
      .query<StatusPollRunRow, []>('SELECT * FROM poll_runs ORDER BY id DESC LIMIT 1')
      .get() ?? undefined
  )
}

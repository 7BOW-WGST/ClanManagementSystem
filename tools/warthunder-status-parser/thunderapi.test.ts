import { describe, expect, test } from 'bun:test'
import {
  parseThunderClanDetails,
  parseThunderLeaderboardEntry,
} from './thunderapi'
import { normalizeThunderSquadron } from './sources'
import { SQUADRONS } from './squadrons'

function sampleClan(): unknown {
  return {
    id: '1039903',
    name: '7 Brygada Obrony Wybrzeza',
    tag: '7BOW',
    status: 'active',
    members_count: 2,
    mlimit: 128,
    members: [
      {
        uid: '35784730',
        nickname: 'WOJTEK885',
        rank: 1,
        joined_at: 1588032000,
        last_used_platform: 2,
        accepted_by: null,
      },
      {
        uid: '111637510',
        nickname: 'ToXic_Kojot',
        rank: 5,
        joined_at: 1746576000,
      },
    ],
    member_ratings: {
      '35784730': { dr_era5_hist: 1531.4836 },
    },
    activity: {
      '35784730': {
        activity: 360,
        cur: 120,
        total: 1580,
        history: { '20803': 360 },
        expActivity: { '20803': { activity: 360, exp: 14419 } },
      },
    },
    astat: {
      dr_era5_hist: 30707,
      battles_hist: 693,
      wins_hist: 313,
      akills_hist: 100,
      gkills_hist: 200,
      deaths_hist: 50,
      ftime_hist: 123456,
      activity: 360,
      clan_activity_by_periods: 720,
    },
    clan_season_rating_rewards: {
      season_id: 42,
      season_start_timestamp: 1_700_000_000,
      season_end_timestamp: 1_701_000_000,
    },
  }
}

describe('ThunderAPI parsing', () => {
  test('parses clan details and treats missing member ratings as zero', () => {
    const details = parseThunderClanDetails(sampleClan())
    expect(details.id).toBe('1039903')
    expect(details.members).toHaveLength(2)
    expect(details.memberRatings.get('35784730')).toBe(1531.4836)
    expect(details.memberRatings.get('111637510')).toBeUndefined()
    expect(details.activities.get('35784730')?.activity).toBe(360)
    expect(details.astat?.rating).toBe(30707)
    expect(details.seasonId).toBe(42)
  })

  test('rejects malformed payloads', () => {
    expect(() => parseThunderClanDetails(null)).toThrow()
    expect(() => parseThunderClanDetails({ id: '1', name: 'X' })).toThrow()
  })

  test('parses leaderboard entry with 1-based position', () => {
    const entry = parseThunderLeaderboardEntry(
      {
        id: '1039903',
        pos: 79,
        name: '7 Brygada Obrony Wybrzeza',
        tag: '7BOW',
        stats: {
          rating: 30707,
          battles: 693,
          wins: 313,
          air_kills: 100,
          ground_kills: 200,
          deaths: 50,
          flight_time: 123456,
          activity: 360,
        },
      },
      '1039903',
    )
    expect(entry.pos).toBe(79)
    expect(entry.rating).toBe(30707)
    expect(entry.gkills).toBe(200)
  })

  test('normalizes clan details into a squadron snapshot', () => {
    const target = SQUADRONS[0]!
    const details = parseThunderClanDetails(sampleClan())
    const leaderboard = parseThunderLeaderboardEntry(
      { id: '1039903', pos: 79, stats: { rating: 30707 } },
      '1039903',
    )
    const snapshot = normalizeThunderSquadron(target, details, leaderboard)
    expect(snapshot.source).toBe('thunderapi')
    expect(snapshot.leaderboardPos).toBe(79)
    expect(snapshot.members[0]?.personalRating).toBe(1531.4836)
    expect(snapshot.members[0]?.role).toBe('Commander')
    expect(snapshot.members[1]?.personalRating).toBe(0)
    expect(snapshot.members[0]?.activity).toBe(360)
    expect(snapshot.members[0]?.activityCurrent).toBe(120)
  })
})

import type { SqBClanPage, SqBParsedMember } from './clan-page'
import type { SqbConfig } from './config'
import type { LeaderboardRow } from './leaderboard'

export const TARGET_CLAN_ID = '1039903'

export function makeMember(
  username: string,
  rating: number,
  overrides: Partial<SqBParsedMember> = {},
): SqBParsedMember {
  return {
    username,
    personalClanRating: rating,
    squadronRole: 'Private',
    squadronJoinedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  }
}

export function makeClanPage(
  members: readonly SqBParsedMember[],
  rating = 29057,
  overrides: Partial<SqBClanPage> = {},
): SqBClanPage {
  return {
    clanUrl: 'https://warthunder.com/en/community/claninfo/test',
    clanName: '7 Brygada Obrony Wybrzeza',
    clanTag: '7BOW',
    memberCount: members.length,
    squadronRating: rating,
    members: [...members],
    ...overrides,
  }
}

export function makeRow(
  overrides: Partial<LeaderboardRow> & { clan_id: string },
): LeaderboardRow {
  return {
    pos: 100,
    name: `Clan ${overrides.clan_id}`,
    tag: `T${overrides.clan_id}`,
    members_cnt: 100,
    rating: 0,
    battles: 0,
    wins: 0,
    akills: 0,
    gkills: 0,
    deaths: 0,
    ftime: 0,
    transactions: [],
    has_astat: true,
    ...overrides,
  }
}

export function testConfig(overrides: Partial<SqbConfig> = {}): SqbConfig {
  return {
    clanUrl: 'https://warthunder.com/en/community/claninfo/test',
    clanId: TARGET_CLAN_ID,
    clanName: '7 Brygada Obrony Wybrzeza',
    leaderboardBaseUrl: 'https://warthunder.com/en/community',
    thunderApiUrl: 'https://thunderapi.mahoyoshino.hu',
    thunderApiToken: null,
    monitorEu: true,
    monitorNa: false,
    sessionGraceMinutes: 60,
    autoResolvePendingThreshold: 2,
    autoResolveMaxPages: 24,
    pollIntervalMs: 60_000,
    pollJitterMs: 0,
    requestTimeoutMs: 15_000,
    requestRetries: 0,
    requestDelayMs: 0,
    opponentRatingWindow: 1_000,
    maxOpponentPages: 12,
    resolveRadiusPages: 20,
    resolveMaxPages: 80,
    dbPath: ':memory:',
    eventsPath: '',
    userAgent: 'ClanManagementSystem-SQB-Parser-Test/1.0',
    ...overrides,
  }
}

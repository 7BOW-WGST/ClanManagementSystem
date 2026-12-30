import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, writeFileSync } from 'node:fs'
import {
  countDiscordMessages,
  countWarthunderLogEvents,
  countWarthunderLogIdentities,
  countWarthunderLogMatches,
  filterDiscordMessages,
  filterWarthunderLogIdentities,
  filterWarthunderLogs,
  getMemberDetail,
  listMembers,
  loadDiscordMessages,
  loadDiscordRoster,
  loadMemberCounts,
  loadMemberLogHistory,
  loadSqbSnapshot,
  loadUnlinkedWarthunderAccounts,
  loadWarthunderAccountIds,
  loadWarthunderLogIdentities,
  loadWarthunderLogMemberIndex,
  loadWarthunderLogs,
  loadWarthunderSnapshot,
  loadWarthunderStatus,
  warthunderLogAdminMember,
  warthunderLogAffectedMember,
  warthunderLogIdentityMember,
  resolveMemberJoinedAt,
  type DataPaths,
  type SourceResult,
} from './data'
import {
  cleanupTempDir,
  createTempPaths,
  writeDiscordEventCache,
  writeDiscordJson,
  writeMemberDb,
  writeSqbDb,
  writeWarthunderJson,
  writeWarthunderLogsDb,
  writeWarthunderStatusDb,
} from './fixtures'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    cleanupTempDir(dir)
  }
})

function tempPaths(): DataPaths {
  const temp = createTempPaths()
  tempDirs.push(temp.dir)
  return temp.paths
}

function expectOk<T>(result: SourceResult<T>): T {
  expect(result.status).toBe('ok')
  if (result.status !== 'ok') {
    throw new Error('Expected the data source to load.')
  }
  return result.data
}

describe('loading member database data', () => {
  test('counts rows and lists linked accounts', () => {
    const paths = tempPaths()
    writeMemberDb(paths.memberDbPath)

    expect(expectOk(loadMemberCounts(paths))).toEqual({
      members: 2,
      discord_accounts: 2,
      discord_accounts_in_roster: 2,
      discord_accounts_unlinked: 0,
      warthunder_accounts: 2,
      nickname_events: 2,
    })

    const members = expectOk(listMembers(paths))
    expect(members.map((member) => member.nickname)).toEqual(['Alpha', 'Bravo'])
    expect(members[0]?.discord_accounts[0]?.username).toBe('alpha_d')
    expect(members[0]?.joined_at_source).toBe('discord_placeholder')
    expect(members[0]?.joined_at_unconfirmed).toBe(true)
    expect(members[0]?.first_join_at).toBe('2023-06-01T00:00:00.000Z')
    expect(members[0]?.has_plac_apelowy_kick).toBe(true)
    expect(members[0]?.latest_kick_at).toBe('2024-09-16T19:16:39.007Z')
    expect(members[0]?.rejoined_after_kick).toBe(true)
    expect(members[0]?.missing_rejoin_event).toBe(true)
    expect(resolveMemberJoinedAt(members[0]!)).toBe('2024-01-01T00:00:00.000Z')
    expect(members[0]?.has_unlinked_discord_leave).toBe(false)
    expect(members[1]?.first_join_at).toBe('2023-12-01T00:00:00.000Z')
    expect(members[1]?.has_plac_apelowy_kick).toBe(false)
    expect(members[1]?.rejoined_after_kick).toBe(false)
    expect(members[1]?.missing_rejoin_event).toBe(false)
    expect(resolveMemberJoinedAt(members[1]!)).toBe('2023-12-01T00:00:00.000Z')
    expect(members[1]?.has_unlinked_discord_leave).toBe(true)
    expect(members[1]?.unlinked_discord_leave_count).toBe(1)
    expect(
      resolveMemberJoinedAt({
        joined_at: '2020-02-02T00:00:00.000Z',
        joined_at_source: 'warthunder_squadron',
        first_join_at: '2023-12-01T00:00:00.000Z',
        has_plac_apelowy_kick: true,
      }),
    ).toBe('2020-02-02T00:00:00.000Z')
    expect(members[0]?.warthunder_accounts[0]?.wt_id).toBe('9001')
    expect(members[1]?.discord_accounts[0]?.server_name).toBe('Bravo Server')
    expect(members[1]?.warthunder_accounts).toEqual([])
  })

  test('searches member nicknames, Discord names, IDs, and War Thunder fields', () => {
    const paths = tempPaths()
    writeMemberDb(paths.memberDbPath)

    const ids = (query: string): number[] =>
      expectOk(listMembers(paths, query)).map((member) => member.member_id)

    expect(ids('alpha global')).toEqual([1])
    expect(ids('  ALPHA server ')).toEqual([1])
    expect(ids('1002')).toEqual([2])
    expect(ids('commander')).toEqual([1])
    expect(ids('9002')).toEqual([])
    expect(ids('no-such-value')).toEqual([])
    expect(ids('')).toEqual([1, 2])
  })

  test('returns member detail with newest-first nickname history', () => {
    const paths = tempPaths()
    writeMemberDb(paths.memberDbPath)

    const detail = expectOk(getMemberDetail(paths, 1))
    expect(detail).not.toBeNull()
    if (detail === null) {
      return
    }

    expect(detail.nickname).toBe('Alpha')
    expect(detail.discord_accounts).toHaveLength(1)
    expect(detail.discord_accounts[0]?.in_latest_roster).toBe(true)
    expect(detail.discord_events.map((event) => event.message_id)).toEqual([
      'synthetic:plac-kick:7102:1001',
      '7002',
      '7001',
      '7000',
    ])
    expect(detail.discord_events[0]?.event_type).toBe('leave')
    expect(detail.discord_events[0]?.source_format).toBe('plac_apelowy_kick_repair')
    expect(detail.clan_kick_events.map((event) => event.message_id)).toEqual(['7102', '7101'])
    expect(detail.clan_kick_events[0]?.kick_category).toBe('disciplinary')
    expect(detail.clan_kick_events[0]?.resolution).toBe('synthetic_leave')
    expect(detail.clan_kick_events[0]?.discord_event_at).toBe('2024-09-16T19:16:39.007Z')
    expect(detail.clan_kick_events[1]?.kick_category).toBe('inactivity')
    expect(detail.clan_kick_events[1]?.resolution).toBe('linked')
    expect(detail.clan_kick_events[1]?.discord_event_type).toBe('leave')
    expect(detail.clan_kick_events[1]?.time_delta_seconds).toBe(1900800)
    expect(detail.first_join_at).toBe('2023-06-01T00:00:00.000Z')
    expect(detail.has_plac_apelowy_kick).toBe(true)
    expect(detail.rejoined_after_kick).toBe(true)
    expect(detail.missing_rejoin_event).toBe(true)
    expect(resolveMemberJoinedAt(detail)).toBe('2024-01-01T00:00:00.000Z')
    expect(detail.has_unlinked_discord_leave).toBe(false)

    const bravo = expectOk(getMemberDetail(paths, 2))
    expect(bravo).not.toBeNull()
    if (bravo !== null) {
      expect(bravo.has_unlinked_discord_leave).toBe(true)
      expect(bravo.unlinked_discord_leave_count).toBe(1)
      expect(resolveMemberJoinedAt(bravo)).toBe('2023-12-01T00:00:00.000Z')
    }
    expect(detail.warthunder_accounts).toHaveLength(1)
    expect(detail.warthunder_accounts[0]?.ownership_type).toBe('main')
    expect(detail.nickname_events.map((event) => event.nickname_event_id)).toEqual([2, 1])
    expect(expectOk(getMemberDetail(paths, 999))).toBeNull()
  })

  test('returns War Thunder accounts with no member link', () => {
    const paths = tempPaths()
    writeMemberDb(paths.memberDbPath)

    const unlinked = expectOk(loadUnlinkedWarthunderAccounts(paths))
    expect(unlinked.map((account) => account.wt_id)).toEqual(['9002'])
    expect(unlinked[0]?.ownership_type).toBe('utility')

    expect(expectOk(loadWarthunderAccountIds(paths))).toEqual(['9001', '9002'])
  })
})

describe('loading snapshot files', () => {
  test('loads Discord event cache messages, classifications, and filters', () => {
    const paths = tempPaths()
    writeDiscordEventCache(paths.discordEventCachePath)

    const snapshot = expectOk(loadDiscordMessages(paths))
    expect(snapshot.meta?.channel_name).toBe('nowe_osoby')
    expect(snapshot.meta?.guild_name).toBe('Test Guild')
    expect(snapshot.messages.map((message) => message.message_id)).toEqual([
      '9001',
      '9002',
      '9003',
      '9004',
    ])
    expect(countDiscordMessages(snapshot.messages)).toEqual({
      total: 4,
      join: 1,
      leave: 1,
      ban: 0,
      kick: 0,
      other: 1,
      unparsed: 1,
    })

    expect(
      filterDiscordMessages(snapshot.messages, {
        query: 'joiner',
        classification: '',
        source: '',
        actor: '',
        channel: '',
      }).map((message) => message.message_id),
    ).toEqual(['9004'])
    expect(
      filterDiscordMessages(snapshot.messages, {
        query: '',
        classification: 'unparsed',
        source: '',
        actor: '',
        channel: '',
      }).map((message) => message.message_id),
    ).toEqual(['9001'])
    expect(
      filterDiscordMessages(snapshot.messages, {
        query: '',
        classification: '',
        source: 'serverstats_embed',
        actor: 'bot',
        channel: '',
      }).map((message) => message.message_id),
    ).toEqual(['9003'])
    expect(
      filterDiscordMessages(snapshot.messages, {
        query: '',
        classification: '',
        source: '',
        actor: 'human',
        channel: '',
      }).map((message) => message.message_id),
    ).toEqual(['9002'])
  })

  test('loads Discord and War Thunder snapshot metadata and entries', () => {
    const paths = tempPaths()
    writeDiscordJson(paths.discordRosterPath)
    writeWarthunderJson(paths.warthunderAccountsPath)

    const discord = expectOk(loadDiscordRoster(paths))
    expect(discord.meta.guild_name).toBe('Test Guild')
    expect(discord.members).toHaveLength(2)
    expect(discord.members[1]?.global_name).toBeNull()

    const warthunder = expectOk(loadWarthunderSnapshot(paths))
    expect(warthunder.meta.fetched_at).toBe('2026-10-28T12:00:00.000Z')
    expect(warthunder.meta.squadrons.map((squadron) => squadron.squadron)).toEqual([
      '7BOW',
      '7BOWs',
      '7BOWr',
    ])
    expect(warthunder.meta.squadrons.map((squadron) => squadron.open)).toEqual([
      false,
      true,
      false,
    ])
    expect(warthunder.meta.squadrons[0]?.clan_name).toBe('Test Squadron')
    expect(warthunder.meta.squadrons[1]?.clan_name).toBe('Test Open')
    expect(warthunder.meta.squadrons[2]?.clan_name).toBe('Test Reserve')
    expect(warthunder.meta.resolved_count).toBe(4)
    expect(warthunder.accounts).toHaveLength(4)
    expect(warthunder.accounts[1]?.squadron).toBe('7BOWr')
    expect(warthunder.accounts[3]?.wt_id).toBe('9005')
    expect(warthunder.unresolved).toHaveLength(2)
    expect(warthunder.unresolved[0]?.squadron).toBe('7BOW')
    expect(warthunder.unresolved[0]?.error).toBeNull()
    expect(warthunder.unresolved[0]?.candidates[0]?.wtId).toBe('7777')
    expect(warthunder.unresolved[1]?.squadron).toBe('7BOWr')
    expect(warthunder.unresolved[1]?.error).toBe('Companion API returned 503.')
  })
})

describe('missing and invalid sources', () => {
  test('reports missing sources without creating any files', () => {
    const paths = tempPaths()

    expect(loadMemberCounts(paths)).toEqual({ status: 'missing' })
    expect(listMembers(paths)).toEqual({ status: 'missing' })
    expect(getMemberDetail(paths, 1)).toEqual({ status: 'missing' })
    expect(loadUnlinkedWarthunderAccounts(paths)).toEqual({ status: 'missing' })
    expect(loadWarthunderAccountIds(paths)).toEqual({ status: 'missing' })
    expect(loadDiscordMessages(paths)).toEqual({ status: 'missing' })
    expect(loadDiscordRoster(paths)).toEqual({ status: 'missing' })
    expect(loadWarthunderSnapshot(paths)).toEqual({ status: 'missing' })

    expect(existsSync(paths.memberDbPath)).toBe(false)
    expect(existsSync(paths.discordRosterPath)).toBe(false)
    expect(existsSync(paths.discordEventCachePath)).toBe(false)
    expect(existsSync(paths.warthunderAccountsPath)).toBe(false)
  })

  test('reports malformed JSON and a corrupt member database as errors', () => {
    const paths = tempPaths()
    writeFileSync(paths.discordRosterPath, '{ not valid json', 'utf8')
    writeFileSync(paths.memberDbPath, 'not a sqlite database', 'utf8')
    writeFileSync(
      paths.warthunderAccountsPath,
      JSON.stringify({ meta: {}, accounts: [], unresolved: [] }),
      'utf8',
    )

    const discord = loadDiscordRoster(paths)
    expect(discord.status).toBe('error')
    if (discord.status === 'error') {
      expect(discord.message).toContain('Discord roster')
    }

    const warthunder = loadWarthunderSnapshot(paths)
    expect(warthunder.status).toBe('error')
    if (warthunder.status === 'error') {
      expect(warthunder.message).toContain('War Thunder output: meta.squadrons must be an array')
    }

    const counts = loadMemberCounts(paths)
    expect(counts.status).toBe('error')
    if (counts.status === 'error') {
      expect(counts.message).toContain('Member database')
    }
  })

  test('rejects malformed nested snapshot entries', () => {
    const paths = tempPaths()
    writeFileSync(
      paths.warthunderAccountsPath,
      JSON.stringify({
        meta: {
          fetched_at: '2026-10-28T12:00:00.000Z',
          squadrons: [
            {
              squadron: '7BOW',
              open: false,
              clan_url: 'https://example.test/clan',
              clan_name: 'Test Squadron',
              clan_tag: 'TEST',
              member_count: 1,
              processed_count: 1,
              resolved_count: 0,
              unresolved_count: 1,
            },
          ],
          member_count: 1,
          processed_count: 1,
          resolved_count: 0,
          unresolved_count: 1,
        },
        accounts: [],
        unresolved: [
          {
            squadron: '7BOW',
            username: 'Mystery',
            reason: 'no_exact_match',
            candidates: 'not-an-array',
          },
        ],
      }),
      'utf8',
    )

    const result = loadWarthunderSnapshot(paths)
    expect(result.status).toBe('error')
    if (result.status === 'error') {
      expect(result.message).toContain('unresolved[0].candidates must be an array')
    }
  })
})

describe('loading War Thunder status and SQB databases', () => {
  test('loads status snapshots, members, and events', () => {
    const paths = tempPaths()
    writeWarthunderStatusDb(paths.warthunderStatusDbPath)

    const status = expectOk(loadWarthunderStatus(paths))
    expect(status.latestPoll?.id).toBe(1)
    expect(status.latestPoll?.ok).toBe(1)
    expect(status.squadrons).toHaveLength(1)
    expect(status.squadrons[0]?.rating).toBe(30707.5)
    expect(status.squadrons[0]?.source).toBe('thunderapi')
    expect(status.members[0]?.nickname).toBe('WOJTEK885')
    expect(status.members[0]?.personal_rating).toBe(1531.4836)
    expect(status.events[0]?.event_type).toBe('rating_changed')

    expect(loadWarthunderStatus(paths).status).toBe('ok')
    const missing = tempPaths()
    expect(loadWarthunderStatus(missing).status).toBe('missing')
  })

  test('loads SQB events, battles, pending transactions, and missing defaults', () => {
    const paths = tempPaths()
    writeSqbDb(paths.sqbDbPath)

    const sqb = expectOk(loadSqbSnapshot(paths))
    expect(sqb.latestPoll?.source).toBe('thunderapi')
    expect(sqb.clanState?.source).toBe('thunderapi')
    expect(sqb.target?.rating).toBe(990)
    expect(sqb.events[0]?.confidence).toBe('single_battle')
    expect(sqb.eventMembers[0]?.rating_delta).toBe(11.55)
    expect(sqb.eventTransactions[0]?.transaction_id).toBe('9007199254740993')
    expect(sqb.battles[0]?.result).toBe('win')
    expect(sqb.battles[0]?.rating_delta).toBe(-10)
    expect(sqb.pendingTransactionCount).toBe(1)
    expect(sqb.pendingTransactions[0]?.scope).toBe('event')
    expect(sqb.sessionSubmissionCount).toBe(0)
    expect(sqb.pointChangeCount).toBe(0)

    const missing = tempPaths()
    expect(loadSqbSnapshot(missing).status).toBe('missing')
  })
})

describe('loading War Thunder logs cache', () => {
  test('loads harvest metadata and logs, and filters by clan/type/query', () => {
    const paths = tempPaths()
    writeWarthunderLogsDb(paths.warthunderLogsDbPath)

    const logs = expectOk(loadWarthunderLogs(paths))
    expect(logs.latestRun?.id).toBe(1)
    expect(logs.latestRun?.warnings).toEqual(['7BOWs: info_only coverage'])
    expect(logs.squadrons.map((item) => item.code)).toEqual(['7BOW', '7BOWs'])
    expect(logs.squadrons[0]?.auth_mode).toBe('member_token')
    expect(logs.squadrons[0]?.action_counts.member_kicked).toBe(1)
    expect(logs.logs).toHaveLength(5)

    const counts = countWarthunderLogEvents(logs.logs)
    expect(counts).toMatchObject({
      total: 5,
      member_kicked: 1,
      member_accepted: 1,
      role_changed: 1,
      info_changed: 1,
      applicant_rejected: 1,
      member_left: 0,
    })

    expect(
      filterWarthunderLogs(logs.logs, { query: '', clan: '', type: 'kick_or_leave', match: '' }).map(
        (log) => log.event_type,
      ),
    ).toEqual(['member_kicked'])
    expect(
      filterWarthunderLogs(logs.logs, {
        query: 'recruit',
        clan: '7BOW',
        type: '',
        match: '',
      }).map((log) => log.event_type),
    ).toEqual(['member_accepted', 'role_changed'])
    expect(
      filterWarthunderLogs(logs.logs, { query: '', clan: '7BOWs', type: '', match: '' }).map(
        (log) => log.event_type,
      ),
    ).toEqual(['info_changed'])
    expect(
      filterWarthunderLogs(logs.logs, {
        query: 'officer',
        clan: '',
        type: 'role_changed',
        match: '',
      }),
    ).toHaveLength(1)

    const missing = tempPaths()
    expect(loadWarthunderLogs(missing).status).toBe('missing')
  })

  test('matches logs to members by exact WT UID only and excludes applicant rejections', () => {
    const paths = tempPaths()
    writeMemberDb(paths.memberDbPath)
    writeWarthunderLogsDb(paths.warthunderLogsDbPath)

    const logs = expectOk(loadWarthunderLogs(paths))
    const memberIndex = expectOk(loadWarthunderLogMemberIndex(paths))
    expect(memberIndex.get('9001')?.member_id).toBe(1)
    expect(memberIndex.has('9002')).toBe(false) // unlinked WT account

    const kicked = logs.logs.find((log) => log.event_type === 'member_kicked')
    const accepted = logs.logs.find((log) => log.event_type === 'member_accepted')
    const rejected = logs.logs.find((log) => log.event_type === 'applicant_rejected')
    expect(kicked).toBeDefined()
    expect(accepted).toBeDefined()
    expect(rejected).toBeDefined()
    if (kicked === undefined || accepted === undefined || rejected === undefined) {
      return
    }
    expect(warthunderLogAffectedMember(kicked, memberIndex)?.member_id).toBe(1)
    expect(warthunderLogAffectedMember(accepted, memberIndex)).toBeNull()
    expect(warthunderLogAdminMember(kicked, memberIndex)?.member_id).toBe(1)

    // Even though rejected.affected_id is 9001 (member #1), applicant rejections never match.
    expect(rejected.affected_id).toBe('9001')
    expect(warthunderLogAffectedMember(rejected, memberIndex)).toBeNull()

    const matchCounts = countWarthunderLogMatches(logs.logs, memberIndex)
    expect(matchCounts).toEqual({
      member_events: 4,
      matched_events: 2,
      affected_matched_events: 1,
      unmatched_events: 2,
      applicant_rejected: 1,
    })
    expect(
      filterWarthunderLogs(
        logs.logs,
        { query: '', clan: '', type: '', match: 'matched' },
        memberIndex,
      ).map((log) => log.event_type),
    ).toEqual(['member_kicked', 'info_changed'])
    expect(
      filterWarthunderLogs(
        logs.logs,
        { query: '', clan: '', type: '', match: 'unmatched' },
        memberIndex,
      ).map((log) => log.event_type),
    ).toEqual(['member_accepted', 'role_changed'])
    expect(
      filterWarthunderLogs(
        logs.logs,
        {
          query: '',
          clan: '',
          type: 'applicant_rejected',
          match: 'matched',
        },
        memberIndex,
      ),
    ).toHaveLength(0)

    // Search by linked member nickname finds matched logs.
    expect(
      filterWarthunderLogs(
        logs.logs,
        { query: 'alpha', clan: '', type: '', match: '' },
        memberIndex,
      ).length,
    ).toBeGreaterThan(0)

    const missing = tempPaths()
    expect(loadWarthunderLogMemberIndex(missing).status).toBe('missing')
  })

  test('loads WT log identities and filters them by member match, clan, and search', () => {
    const paths = tempPaths()
    writeMemberDb(paths.memberDbPath)
    writeWarthunderLogsDb(paths.warthunderLogsDbPath)

    const identities = expectOk(loadWarthunderLogIdentities(paths))
    const memberIndex = expectOk(loadWarthunderLogMemberIndex(paths))
    expect(identities.map((identity) => identity.wt_id)).toEqual(['9001', '2'])
    expect(identities[0]?.latest_nickname).toBe('AlphaWT')
    expect(identities[0]?.event_count).toBe(1)
    expect(warthunderLogIdentityMember(identities[0]!, memberIndex)?.member_id).toBe(1)
    expect(warthunderLogIdentityMember(identities[1]!, memberIndex)).toBeNull()
    expect(countWarthunderLogIdentities(identities, memberIndex)).toEqual({
      total: 2,
      matched: 1,
      unmatched: 1,
    })

    expect(
      filterWarthunderLogIdentities(
        identities,
        { query: '', clan: '', match: 'unmatched' },
        memberIndex,
      ).map((identity) => identity.wt_id),
    ).toEqual(['2'])
    expect(
      filterWarthunderLogIdentities(
        identities,
        { query: 'alpha', clan: '7BOW', match: 'matched' },
        memberIndex,
      ).map((identity) => identity.wt_id),
    ).toEqual(['9001'])
    expect(
      filterWarthunderLogIdentities(
        identities,
        { query: '', clan: '7BOWr', match: '' },
        memberIndex,
      ),
    ).toHaveLength(0)

    const missing = tempPaths()
    expect(loadWarthunderLogIdentities(missing).status).toBe('missing')
  })

  test('loads member squadron log history by exact WT UID and excludes applicant rejections', () => {
    const paths = tempPaths()
    writeMemberDb(paths.memberDbPath)
    writeWarthunderLogsDb(paths.warthunderLogsDbPath)

    const history = expectOk(loadMemberLogHistory(paths, ['9001']))
    expect(history.total).toBe(2)
    expect(history.limit).toBe(100)
    expect(history.events.map((event) => event.event_type)).toEqual([
      'member_kicked',
      'info_changed',
    ])
    expect(history.events[0]?.member_role).toBe('both')
    expect(history.events[1]?.member_role).toBe('admin')
    // Fixture applicant_rejected has affected_id 9001 but admin_id 888; it must not match.
    expect(history.events.some((event) => event.event_type === 'applicant_rejected')).toBe(false)

    // No linked WT accounts -> empty without touching logs DB.
    expect(expectOk(loadMemberLogHistory(paths, []))).toEqual({
      total: 0,
      limit: 100,
      events: [],
    })
    const affectedOnly = expectOk(loadMemberLogHistory(paths, ['2']))
    expect(affectedOnly.total).toBe(2)
    expect(affectedOnly.events.every((event) => event.member_role === 'affected')).toBe(true)
    expect(expectOk(loadMemberLogHistory(paths, ['9999'])).total).toBe(0)

    const missing = tempPaths()
    expect(loadMemberLogHistory(missing, ['9001']).status).toBe('missing')
  })
})

describe('default data paths', () => {
  test('point at the sibling harvest tool outputs', async () => {
    const { defaultDataPaths } = await import('./data')
    expect(defaultDataPaths.memberDbPath.replaceAll('\\', '/')).toEndWith(
      '/tools/member-core/output/members.sqlite',
    )
    expect(defaultDataPaths.discordRosterPath.replaceAll('\\', '/')).toEndWith(
      '/tools/discord-parser/output/discord-members.json',
    )
    expect(defaultDataPaths.discordEventCachePath.replaceAll('\\', '/')).toEndWith(
      '/tools/discord-parser/cache/discord.sqlite',
    )
    expect(defaultDataPaths.warthunderAccountsPath.replaceAll('\\', '/')).toEndWith(
      '/tools/warthunder-parser/output/warthunder-accounts.json',
    )
    expect(defaultDataPaths.warthunderStatusDbPath.replaceAll('\\', '/')).toEndWith(
      '/tools/warthunder-status-parser/output/warthunder-status.sqlite',
    )
    expect(defaultDataPaths.warthunderLogsDbPath.replaceAll('\\', '/')).toEndWith(
      '/tools/warthunder-logs-parser/cache/warthunder-logs.sqlite',
    )
    expect(defaultDataPaths.sqbDbPath.replaceAll('\\', '/')).toEndWith(
      '/tools/sqb-parser/output/sqb.sqlite',
    )
  })
})

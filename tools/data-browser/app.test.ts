import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { createApp } from './app'
import type { DataPaths } from './data'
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

function populatedPaths(): DataPaths {
  const temp = createTempPaths()
  tempDirs.push(temp.dir)
  writeMemberDb(temp.paths.memberDbPath)
  writeDiscordJson(temp.paths.discordRosterPath)
  writeDiscordEventCache(temp.paths.discordEventCachePath)
  writeWarthunderJson(temp.paths.warthunderAccountsPath)
  writeWarthunderStatusDb(temp.paths.warthunderStatusDbPath)
  writeWarthunderLogsDb(temp.paths.warthunderLogsDbPath)
  writeSqbDb(temp.paths.sqbDbPath)
  return temp.paths
}

function missingPaths(): DataPaths {
  const temp = createTempPaths()
  tempDirs.push(temp.dir)
  return temp.paths
}

describe('overview', () => {
  test('shows populated sources with links', async () => {
    const app = createApp(populatedPaths())
    const response = await app.request('/')
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(html).toContain('Harvest data overview')
    expect(html).toContain('Test Guild')
    expect(html).toContain('Test Squadron')
    expect(html).toContain('Test Open')
    expect(html).toContain('Test Reserve')
    expect(html).toContain('Browse members')
    expect(html).toContain('Browse Discord snapshot')
    expect(html).toContain('Browse War Thunder snapshot')
    expect(html).toContain('Browse status monitor')
    expect(html).toContain('Browse SQB tracker')
    expect(html).toContain('Browse squadron logs')
    expect(html).toContain('<strong>2</strong> members')
  })

  test('shows setup guidance for missing sources', async () => {
    const app = createApp(missingPaths())
    const response = await app.request('/')
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(html).toContain('Not generated yet.')
    expect(html).toContain('Not harvested yet.')
    expect(html).toContain('bun run import-discord-roster')
    expect(html).toContain('bun run harvest-members')
    expect(html).toContain('bun run harvest')
    expect(html).toContain('tools/warthunder-status-parser')
    expect(html).toContain('tools/sqb-parser')
    expect(html).toContain('tools/warthunder-logs-parser')
  })
})

describe('members', () => {
  test('lists members and filters with a GET search', async () => {
    const app = createApp(populatedPaths())

    const listResponse = await app.request('/members')
    const listHtml = await listResponse.text()
    expect(listResponse.status).toBe(200)
    expect(listHtml).toContain('Alpha')
    expect(listHtml).toContain('Bravo')
    expect(listHtml).toContain('AlphaWT (main, 7BOW)')
    expect(listHtml).toContain('unlinked Discord leave')
    expect(listHtml).toContain('unconfirmed join date')
    expect(listHtml).toContain('rejoined after kick')
    expect(listHtml).toContain('/members/1')

    const searchResponse = await app.request('/members?q=alpha%20global')
    const searchHtml = await searchResponse.text()
    expect(searchResponse.status).toBe(200)
    expect(searchHtml).toContain('1 matching member for &quot;alpha global&quot;')
    expect(searchHtml).toContain('AlphaWT (main, 7BOW)')
    expect(searchHtml).not.toContain('/members/2')

    const emptyResponse = await app.request('/members?q=no-such-value')
    const emptyHtml = await emptyResponse.text()
    expect(emptyResponse.status).toBe(200)
    expect(emptyHtml).toContain('No members match this search.')
  })

  test('renders member detail and returns 404 for missing or invalid IDs', async () => {
    const app = createApp(populatedPaths())

    const detailResponse = await app.request('/members/1')
    const detailHtml = await detailResponse.text()
    expect(detailResponse.status).toBe(200)
    expect(detailHtml).toContain('Member #1: Alpha')
    expect(detailHtml).toContain('Alpha Global')
    expect(detailHtml).toContain('AlphaWT')
    expect(detailHtml).toContain('Commander')
    expect(detailHtml).toContain('Discord membership history')
    expect(detailHtml).toContain('AlphaD')
    expect(detailHtml).toContain('carl_bot_embed')
    expect(detailHtml).toContain('Clan membership history')
    expect(detailHtml).toContain('Squadron log history')
    expect(detailHtml).toContain('Member kicked')
    expect(detailHtml).toContain('Squadron info changed')
    expect(detailHtml).toContain('View in squadron logs')
    expect(detailHtml).toContain('/warthunder/logs?q=9001')
    expect(detailHtml).toContain('2 event(s)')
    expect(detailHtml).not.toContain('Applicant rejected')
    expect(detailHtml).toContain('za brak aktywności')
    expect(detailHtml).toContain('za pisanie wyjątkowych głupot po wyrzuceniu')
    expect(detailHtml).toContain('rejoined after kick')
    expect(detailHtml).toContain('unconfirmed join date')
    expect(detailHtml).toContain('Clan join date is unconfirmed')
    expect(detailHtml).toContain('Rejoined after kick: last kick')
    expect(detailHtml).toContain('member active again; no join event recorded')
    expect(detailHtml).toContain('inactivity')
    expect(detailHtml).toContain('disciplinary')
    expect(detailHtml).toContain('synthetic leave')
    expect(detailHtml).toContain('leave')
    expect(detailHtml).toContain('(+1900800s)')
    expect(detailHtml).toContain('in roster')
    expect(detailHtml).toContain('Last join')
    expect(detailHtml).toContain('Joined at')
    const bravoResponse = await app.request('/members/2')
    const bravoHtml = await bravoResponse.text()
    expect(bravoHtml).toContain('unlinked Discord leave')
    expect(bravoHtml).toContain('Discord leave/ban event not linked to a membership/kick event')
    const historyHtml = detailHtml.slice(detailHtml.indexOf('Nickname history'))
    expect(historyHtml).toContain('AlphaOld')
    expect(historyHtml.indexOf('>Alpha<')).toBeGreaterThanOrEqual(0)
    expect(historyHtml.indexOf('>Alpha<')).toBeLessThan(historyHtml.indexOf('AlphaOld'))

    expect((await app.request('/members/999')).status).toBe(404)
    expect((await app.request('/members/abc')).status).toBe(404)
    expect((await app.request('/members/0')).status).toBe(404)
  })
})

describe('raw snapshots', () => {
  test('renders Discord roster metadata and entries', async () => {
    const app = createApp(populatedPaths())
    const response = await app.request('/discord')
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(html).toContain('Discord snapshot')
    expect(html).toContain('Test Guild')
    expect(html).toContain('Test Bot')
    expect(html).toContain('alpha_d')
    expect(html).toContain('role-1')
    expect(html).toContain('2026-10-25 00:02:36 UTC')
    expect(html).toContain('/discord/messages')
  })

  test('renders Discord event messages with filters and pagination', async () => {
    const app = createApp(populatedPaths())

    const all = await app.request('/discord/messages')
    const allHtml = await all.text()
    expect(all.status).toBe(200)
    expect(allHtml).toContain('nowe_osoby')
    expect(allHtml).toContain('Test Guild')
    expect(allHtml).toContain('Joiner')
    expect(allHtml).toContain('Leaver#1234')
    expect(allHtml).toContain('OldUser')
    expect(allHtml).toContain('hello from a human')
    expect(allHtml).toContain('Event message has no resolvable user ID.')
    expect(allHtml).toContain('total 4')
    expect(allHtml).toContain('unparsed 1')

    const filtered = await app.request(
      '/discord/messages?q=leaver&kind=leave&source=serverstats_embed&actor=bot',
    )
    const filteredHtml = await filtered.text()
    expect(filtered.status).toBe(200)
    expect(filteredHtml).toContain('Leaver#1234')
    expect(filteredHtml).not.toContain('hello from a human')
    expect(filteredHtml).toContain('Showing 1–1 of 1 matching message')

    const empty = await app.request('/discord/messages?kind=ban')
    expect(await empty.text()).toContain('No messages match these filters.')
  })

  test('renders War Thunder metadata, unresolved lookups, and unlinked member DB accounts', async () => {
    const app = createApp(populatedPaths())
    const response = await app.request('/warthunder')
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(html).toContain('Squadron snapshots')
    expect(html).toContain('Test Squadron')
    expect(html).toContain('Test Open')
    expect(html).toContain('Test Reserve')
    expect(html).toContain('=TESTO=')
    expect(html).toContain('=TESTR=')
    expect(html).toContain('7BOWs')
    expect(html).toContain('7BOWr')
    expect(html).toContain('Open-squadron accounts are filtered during member-core import')
    expect(html).toContain('AlphaWT')
    expect(html).toContain('ReserveWT')
    expect(html).toContain('ReserveBroken')
    expect(html).toContain('MysteryCandidate (7777)')
    expect(html).toContain('Companion API returned 503.')
    expect(html).toContain('Unlinked in member database')
    expect(html).toContain('UnlinkedWT')
    expect(html).toContain('utility')
    expect(html).toContain('9002')
    expect(html).toContain('Filtered open-squadron accounts')
    expect(html).toContain('not imported')

    const resolvedHtml = html.slice(
      html.indexOf('Resolved accounts'),
      html.indexOf('Filtered open-squadron accounts'),
    )
    const filteredHtml = html.slice(html.indexOf('Filtered open-squadron accounts'))
    expect(resolvedHtml).toContain('AlphaWT')
    expect(resolvedHtml).toContain('ReserveWT')
    expect(resolvedHtml).toContain('UnlinkedWT')
    expect(resolvedHtml).not.toContain('AutoJoinerWT')
    expect(filteredHtml).toContain('AutoJoinerWT')
    expect(filteredHtml).toContain('9005')
  })
})

describe('War Thunder status and SQB pages', () => {
  test('renders status squadrons, members, and events', async () => {
    const app = createApp(populatedPaths())
    const response = await app.request('/warthunder/status')
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(html).toContain('War Thunder status monitor')
    expect(html).toContain('7BOW')
    expect(html).toContain('7 Brygada Obrony Wybrzeza')
    expect(html).toContain('30707.5')
    expect(html).toContain('thunderapi')
    expect(html).toContain('WOJTEK885')
    expect(html).toContain('1531.4836')
    expect(html).toContain('rating_changed')
    expect(html).toContain('2026-12-30 10:00:02 UTC')
  })

  test('renders SQB events, placeholders, pending transactions, and stub note', async () => {
    const app = createApp(populatedPaths())
    const response = await app.request('/sqb')
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(html).toContain('SQB battle tracker')
    expect(html).toContain('Event #1')
    expect(html).toContain('source thunderapi')
    expect(html).toContain('single_battle')
    expect(html).toContain('Alice')
    expect(html).toContain('+11.55')
    expect(html).toContain('Per-battle placeholders')
    expect(html).toContain('9007199254740993')
    expect(html).toContain('pending tx 1')
    expect(html).toContain('Player submissions (stub)')
    expect(html).toContain('bun run panel-stub')
  })
})

describe('War Thunder squadron logs page', () => {
  test('renders coverage metadata, logs, filters, and raw details', async () => {
    const app = createApp(populatedPaths())

    const all = await app.request('/warthunder/logs')
    const allHtml = await all.text()
    expect(all.status).toBe(200)
    expect(allHtml).toContain('War Thunder squadron logs')
    expect(allHtml).toContain('member_token')
    expect(allHtml).toContain('info_only')
    expect(allHtml).toContain('Member kicked')
    expect(allHtml).toContain('Member accepted')
    expect(allHtml).toContain('Role changed')
    expect(allHtml).toContain('AlphaWT')
    expect(allHtml).toContain('href="/members/1"')
    expect(allHtml).toContain('#1 Alpha')
    expect(allHtml).toContain('Recruiter')
    expect(allHtml).toContain('Private')
    expect(allHtml).toContain('Officer')
    expect(allHtml).toContain('matched (admin or affected) 2')
    expect(allHtml).toContain('affected UID matched 1')
    expect(allHtml).toContain('unmatched 2')
    expect(allHtml).toContain('applicant rejected (not matched) 1')
    expect(allHtml).toContain('not in member database')
    expect(allHtml).toContain('raw JSON')
    expect(allHtml).toContain('of 5 matching log(s)')

    const kicked = await app.request('/warthunder/logs?type=kick_or_leave')
    const kickedHtml = await kicked.text()
    expect(kicked.status).toBe(200)
    expect(kickedHtml).toContain('Member kicked')
    expect(kickedHtml).toContain('#1 Alpha')
    expect(kickedHtml).toContain('of 1 matching log(s)')
    expect(kickedHtml).not.toContain('Recruit')

    const accepted = await app.request('/warthunder/logs?type=member_accepted&q=recruit')
    const acceptedHtml = await accepted.text()
    expect(acceptedHtml).toContain('Accept membership request')
    expect(acceptedHtml).not.toContain('Member kicked')

    const role = await app.request('/warthunder/logs?clan=7BOW&type=role_changed')
    const roleHtml = await role.text()
    expect(roleHtml).toContain('Role changed')
    expect(roleHtml).not.toContain('Member kicked')

    const matched = await app.request('/warthunder/logs?match=matched')
    const matchedHtml = await matched.text()
    expect(matchedHtml).toContain('Member kicked')
    expect(matchedHtml).toContain('Squadron info changed')
    expect(matchedHtml).not.toContain('Member accepted')
    expect(matchedHtml).not.toContain('Role changed')
    expect(matchedHtml).not.toContain('Applicant rejected')
    expect(matchedHtml).toContain('of 2 matching log(s)')

    const unmatched = await app.request('/warthunder/logs?match=unmatched')
    const unmatchedHtml = await unmatched.text()
    expect(unmatchedHtml).toContain('Member accepted')
    expect(unmatchedHtml).toContain('Role changed')
    expect(unmatchedHtml).not.toContain('Member kicked')
    expect(unmatchedHtml).not.toContain('Squadron info changed')
    expect(unmatchedHtml).not.toContain('Applicant rejected')
    expect(unmatchedHtml).toContain('of 2 matching log(s)')

    const rejected = await app.request('/warthunder/logs?type=applicant_rejected')
    const rejectedHtml = await rejected.text()
    expect(rejectedHtml).toContain('Applicant rejected')
    expect(rejectedHtml).toContain('not a member; never matched')
    expect(rejectedHtml).toContain('Not now')
    // Even though affected_id 9001 belongs to member #1, applicant rejections never link.
    expect(rejectedHtml).not.toContain('href="/members/1"')

    const none = await app.request('/warthunder/logs?q=no-such-entry')
    expect(await none.text()).toContain('No logs match these filters.')
  })

  test('renders WT log identities with member links and filters', async () => {
    const app = createApp(populatedPaths())

    const all = await app.request('/warthunder/log-identities')
    const allHtml = await all.text()
    expect(all.status).toBe(200)
    expect(allHtml).toContain('War Thunder log identities')
    expect(allHtml).toContain('AlphaWT')
    expect(allHtml).toContain('Recruit')
    expect(allHtml).toContain('href="/members/1"')
    expect(allHtml).toContain('#1 Alpha')
    expect(allHtml).toContain('total 2')
    expect(allHtml).toContain('matched 1')
    expect(allHtml).toContain('unmatched 1')
    expect(allHtml).toContain('member_kicked=1')

    const unmatched = await app.request('/warthunder/log-identities?match=unmatched')
    const unmatchedHtml = await unmatched.text()
    expect(unmatchedHtml).toContain('Recruit')
    expect(unmatchedHtml).not.toContain('AlphaWT')
    expect(unmatchedHtml).not.toContain('href="/members/1"')

    const matched = await app.request('/warthunder/log-identities?match=matched&q=alpha')
    const matchedHtml = await matched.text()
    expect(matchedHtml).toContain('AlphaWT')
    expect(matchedHtml).not.toContain('Recruit')

    const none = await app.request('/warthunder/log-identities?q=no-such-identity')
    expect(await none.text()).toContain('No identities match these filters.')
  })
})

describe('missing and unreadable sources', () => {
  test('renders guidance instead of failing when sources are absent', async () => {
    const app = createApp(missingPaths())

    const members = await app.request('/members')
    expect(members.status).toBe(200)
    expect(await members.text()).toContain('member database has not been generated yet')

    const detail = await app.request('/members/1')
    expect(detail.status).toBe(200)
    expect(await detail.text()).toContain('member database has not been generated yet')

    const discord = await app.request('/discord')
    expect(discord.status).toBe(200)
    expect(await discord.text()).toContain('Discord roster has not been harvested yet')

    const discordMessages = await app.request('/discord/messages')
    expect(discordMessages.status).toBe(200)
    const messagesHtml = await discordMessages.text()
    expect(messagesHtml).toContain('Discord event cache has not been generated yet')
    expect(messagesHtml).toContain('bun run harvest-events')

    const warthunder = await app.request('/warthunder')
    expect(warthunder.status).toBe(200)
    const warthunderHtml = await warthunder.text()
    expect(warthunderHtml).toContain('War Thunder snapshot has not been harvested yet')
    expect(warthunderHtml).toContain('link status is unavailable')

    const status = await app.request('/warthunder/status')
    expect(status.status).toBe(200)
    const statusHtml = await status.text()
    expect(statusHtml).toContain('War Thunder status database has not been generated yet')
    expect(statusHtml).toContain('bun run poll')

    const sqb = await app.request('/sqb')
    expect(sqb.status).toBe(200)
    const sqbHtml = await sqb.text()
    expect(sqbHtml).toContain('SQB database has not been generated yet')
    expect(sqbHtml).toContain('bun run monitor')

    const logs = await app.request('/warthunder/logs')
    expect(logs.status).toBe(200)
    const logsHtml = await logs.text()
    expect(logsHtml).toContain('War Thunder logs cache has not been generated yet')
    expect(logsHtml).toContain('bun run harvest')

    const identities = await app.request('/warthunder/log-identities')
    expect(identities.status).toBe(200)
    const identitiesHtml = await identities.text()
    expect(identitiesHtml).toContain('War Thunder logs cache has not been generated yet')
  })

  test('renders an error state for malformed snapshot JSON', async () => {
    const paths = missingPaths()
    writeFileSync(paths.discordRosterPath, '{ broken', 'utf8')
    const app = createApp(paths)

    const response = await app.request('/discord')
    const html = await response.text()
    expect(response.status).toBe(200)
    expect(html).toContain('alert-danger')
    expect(html).toContain('Discord roster')
  })
})

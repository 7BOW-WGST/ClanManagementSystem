import { Hono } from 'hono'
import {
  countDiscordMessages,
  countWarthunderLogEvents,
  countWarthunderLogIdentities,
  countWarthunderLogMatches,
  defaultDataPaths,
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
  type DataPaths,
  type DiscordMessageCounts,
  type DiscordMessageSnapshot,
  type DiscordMessageFilters,
  type SourceResult,
  type WarthunderLogFilters,
  type WarthunderLogIdentityFilters,
} from './data'
import {
  DiscordMessagesPage,
  DiscordPage,
  MemberDetailPage,
  MemberListPage,
  OverviewPage,
  SqbPage,
  WarThunderPage,
  WarThunderStatusPage,
  WarthunderLogIdentitiesPage,
  WarthunderLogsPage,
} from './views'

export function createApp(paths: DataPaths = defaultDataPaths): Hono {
  const app = new Hono()

  app.get('/', (c) =>
    c.html(
      <OverviewPage
        members={loadMemberCounts(paths)}
        discord={loadDiscordRoster(paths)}
        warthunder={loadWarthunderSnapshot(paths)}
        status={loadWarthunderStatus(paths)}
        sqb={loadSqbSnapshot(paths)}
        logs={loadWarthunderLogs(paths)}
      />,
    ),
  )

  app.get('/members', (c) => {
    const query = (c.req.query('q') ?? '').trim()
    return c.html(<MemberListPage state={listMembers(paths, query)} query={query} />)
  })

  app.get('/members/:id', (c) => {
    const rawId = c.req.param('id')
    if (!/^[1-9]\d*$/.test(rawId)) {
      return c.notFound()
    }

    const memberId = Number(rawId)
    if (!Number.isSafeInteger(memberId)) {
      return c.notFound()
    }

    const state = getMemberDetail(paths, memberId)
    if (state.status === 'ok') {
      if (state.data === null) {
        return c.notFound()
      }
      const logHistory = loadMemberLogHistory(
        paths,
        state.data.warthunder_accounts.map((account) => account.wt_id),
      )
      return c.html(
        <MemberDetailPage state={{ status: 'ok', data: state.data }} logHistory={logHistory} />,
      )
    }
    return c.html(<MemberDetailPage state={state} />)
  })

  app.get('/discord', (c) => c.html(<DiscordPage state={loadDiscordRoster(paths)} />))

  app.get('/discord/messages', (c) => {
    const filters: DiscordMessageFilters = {
      query: (c.req.query('q') ?? '').trim(),
      classification: (c.req.query('kind') ?? '').trim(),
      source: (c.req.query('source') ?? '').trim(),
      actor: (c.req.query('actor') ?? '').trim(),
      channel: (c.req.query('channel') ?? '').trim(),
    }
    const rawPage = c.req.query('page') ?? '1'
    const requestedPage = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : 1
    const pageSize = 200
    const loaded = loadDiscordMessages(
      paths,
      filters.channel === '' ? undefined : filters.channel,
    )

    if (loaded.status !== 'ok') {
      const emptyCounts: DiscordMessageCounts = {
        total: 0,
        join: 0,
        leave: 0,
        ban: 0,
        kick: 0,
        other: 0,
        unparsed: 0,
      }
      return c.html(
        <DiscordMessagesPage
          state={loaded}
          counts={emptyCounts}
          filteredCount={0}
          page={1}
          totalPages={1}
          pageSize={pageSize}
          filters={filters}
        />,
      )
    }

    const counts = countDiscordMessages(loaded.data.messages)
    const filtered = filterDiscordMessages(loaded.data.messages, filters)
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
    const page = Math.min(requestedPage, totalPages)
    const pageMessages = filtered.slice((page - 1) * pageSize, page * pageSize)
    const pageState: SourceResult<DiscordMessageSnapshot> = {
      status: 'ok',
      data: {
        meta: loaded.data.meta,
        channels: loaded.data.channels,
        messages: pageMessages,
      },
    }

    return c.html(
      <DiscordMessagesPage
        state={pageState}
        counts={counts}
        filteredCount={filtered.length}
        page={page}
        totalPages={totalPages}
        pageSize={pageSize}
        filters={filters}
      />,
    )
  })

  app.get('/warthunder', (c) =>
    c.html(
      <WarThunderPage
        snapshot={loadWarthunderSnapshot(paths)}
        unlinked={loadUnlinkedWarthunderAccounts(paths)}
        databaseIds={loadWarthunderAccountIds(paths)}
      />,
    ),
  )

  app.get('/warthunder/status', (c) =>
    c.html(<WarThunderStatusPage state={loadWarthunderStatus(paths)} />),
  )

  app.get('/warthunder/logs', (c) => {
    const filters: WarthunderLogFilters = {
      query: (c.req.query('q') ?? '').trim(),
      clan: (c.req.query('clan') ?? '').trim(),
      type: (c.req.query('type') ?? '').trim(),
      match: (c.req.query('match') ?? '').trim(),
    }
    const rawPage = c.req.query('page') ?? '1'
    const requestedPage = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : 1
    const pageSize = 100
    const memberIndexLoaded = loadWarthunderLogMemberIndex(paths)
    const memberByWtId = memberIndexLoaded.status === 'ok' ? memberIndexLoaded.data : new Map()
    const memberMatchNotice =
      memberIndexLoaded.status === 'ok'
        ? null
        : memberIndexLoaded.status === 'missing'
          ? 'Member database is unavailable, so squadron log member matching is disabled.'
          : memberIndexLoaded.message
    const loaded = loadWarthunderLogs(paths)
    if (loaded.status !== 'ok') {
      return c.html(
        <WarthunderLogsPage
          state={loaded}
          logs={[]}
          counts={countWarthunderLogEvents([])}
          matchCounts={countWarthunderLogMatches([], memberByWtId)}
          filteredCount={0}
          page={1}
          totalPages={1}
          pageSize={pageSize}
          filters={filters}
          memberByWtId={memberByWtId}
          memberMatchNotice={memberMatchNotice}
        />,
      )
    }
    const counts = countWarthunderLogEvents(loaded.data.logs)
    const matchCounts = countWarthunderLogMatches(loaded.data.logs, memberByWtId)
    const filtered = filterWarthunderLogs(loaded.data.logs, filters, memberByWtId)
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
    const page = Math.min(requestedPage, totalPages)
    const pageLogs = filtered.slice((page - 1) * pageSize, page * pageSize)
    return c.html(
      <WarthunderLogsPage
        state={loaded}
        logs={pageLogs}
        counts={counts}
        matchCounts={matchCounts}
        filteredCount={filtered.length}
        page={page}
        totalPages={totalPages}
        pageSize={pageSize}
        filters={filters}
        memberByWtId={memberByWtId}
        memberMatchNotice={memberMatchNotice}
      />,
    )
  })

  app.get('/warthunder/log-identities', (c) => {
    const filters: WarthunderLogIdentityFilters = {
      query: (c.req.query('q') ?? '').trim(),
      clan: (c.req.query('clan') ?? '').trim(),
      match: (c.req.query('match') ?? '').trim(),
    }
    const rawPage = c.req.query('page') ?? '1'
    const requestedPage = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : 1
    const pageSize = 200
    const memberIndexLoaded = loadWarthunderLogMemberIndex(paths)
    const memberByWtId = memberIndexLoaded.status === 'ok' ? memberIndexLoaded.data : new Map()
    const memberMatchNotice =
      memberIndexLoaded.status === 'ok'
        ? null
        : memberIndexLoaded.status === 'missing'
          ? 'Member database is unavailable, so WT log identity member matching is disabled.'
          : memberIndexLoaded.message
    const loaded = loadWarthunderLogIdentities(paths)
    if (loaded.status !== 'ok') {
      return c.html(
        <WarthunderLogIdentitiesPage
          state={loaded}
          identities={[]}
          counts={countWarthunderLogIdentities([], memberByWtId)}
          filteredCount={0}
          page={1}
          totalPages={1}
          pageSize={pageSize}
          filters={filters}
          memberByWtId={memberByWtId}
          memberMatchNotice={memberMatchNotice}
        />,
      )
    }
    const counts = countWarthunderLogIdentities(loaded.data, memberByWtId)
    const filtered = filterWarthunderLogIdentities(loaded.data, filters, memberByWtId)
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
    const page = Math.min(requestedPage, totalPages)
    const pageIdentities = filtered.slice((page - 1) * pageSize, page * pageSize)
    return c.html(
      <WarthunderLogIdentitiesPage
        state={loaded}
        identities={pageIdentities}
        counts={counts}
        filteredCount={filtered.length}
        page={page}
        totalPages={totalPages}
        pageSize={pageSize}
        filters={filters}
        memberByWtId={memberByWtId}
        memberMatchNotice={memberMatchNotice}
      />,
    )
  })

  app.get('/sqb', (c) => c.html(<SqbPage state={loadSqbSnapshot(paths)} />))

  return app
}

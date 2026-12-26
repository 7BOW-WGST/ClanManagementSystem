import { Hono } from 'hono'
import {
  defaultDataPaths,
  getMemberDetail,
  listMembers,
  loadDiscordRoster,
  loadMemberCounts,
  loadUnlinkedWarthunderAccounts,
  loadWarthunderAccountIds,
  loadWarthunderSnapshot,
  type DataPaths,
} from './data'
import {
  DiscordPage,
  MemberDetailPage,
  MemberListPage,
  OverviewPage,
  WarThunderPage,
} from './views'

export function createApp(paths: DataPaths = defaultDataPaths): Hono {
  const app = new Hono()

  app.get('/', (c) =>
    c.html(
      <OverviewPage
        members={loadMemberCounts(paths)}
        discord={loadDiscordRoster(paths)}
        warthunder={loadWarthunderSnapshot(paths)}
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
      return c.html(<MemberDetailPage state={{ status: 'ok', data: state.data }} />)
    }
    return c.html(<MemberDetailPage state={state} />)
  })

  app.get('/discord', (c) => c.html(<DiscordPage state={loadDiscordRoster(paths)} />))

  app.get('/warthunder', (c) =>
    c.html(
      <WarThunderPage
        snapshot={loadWarthunderSnapshot(paths)}
        unlinked={loadUnlinkedWarthunderAccounts(paths)}
        databaseIds={loadWarthunderAccountIds(paths)}
      />,
    ),
  )

  return app
}

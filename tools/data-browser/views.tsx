import type { FC, PropsWithChildren } from 'hono/jsx'
import type {
  DiscordRoster,
  MemberCounts,
  MemberDetail,
  MemberDiscordAccount,
  MemberListItem,
  MemberWarthunderAccount,
  SourceResult,
  WarthunderSnapshot,
} from './data'

type NavKey = 'overview' | 'members' | 'discord' | 'warthunder'

const navItems: Array<{ href: string; label: string; key: NavKey }> = [
  { href: '/', label: 'Overview', key: 'overview' },
  { href: '/members', label: 'Members', key: 'members' },
  { href: '/discord', label: 'Discord', key: 'discord' },
  { href: '/warthunder', label: 'War Thunder', key: 'warthunder' },
]

const tableClass = 'table table-sm align-middle mb-0'

export const Layout: FC<PropsWithChildren<{ title: string; active: NavKey }>> = (props) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{props.title} · Harvest Data Browser</title>
      <link
        rel="stylesheet"
        href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css"
      />
    </head>
    <body class="bg-light">
      <nav class="navbar navbar-expand bg-dark" data-bs-theme="dark">
        <div class="container">
          <a class="navbar-brand" href="/">
            Harvest Data Browser
          </a>
          {navItems.map((item) => (
            <a
              class={`nav-link text-light${item.key === props.active ? ' active fw-semibold' : ''}`}
              href={item.href}
            >
              {item.label}
            </a>
          ))}
          <span class="navbar-text ms-auto small">read-only · local</span>
        </div>
      </nav>
      <main class="container py-4">{props.children}</main>
    </body>
  </html>
)

export function formatTimestamp(value: string | null): string {
  if (value === null) {
    return '—'
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) {
    return value
  }
  return `${value.slice(0, 10)} ${value.slice(11, 19)} UTC`
}

function discordDisplay(account: MemberDiscordAccount): string {
  const primary = account.server_name ?? account.global_name ?? account.username
  return primary === account.username ? primary : `${primary} (@${account.username})`
}

function warthunderListDisplay(account: MemberWarthunderAccount): string {
  const details = [account.ownership_type]
  if (account.squadron !== null) {
    details.push(account.squadron)
  }
  return `${account.username} (${details.join(', ')})`
}

const ErrorAlert: FC<{ message: string }> = (props) => (
  <div class="alert alert-danger" role="alert">
    {props.message}
  </div>
)

const MissingSource: FC<{ message: string; location: string; commands: string[] }> = (props) => (
  <div class="alert alert-secondary">
    <p class="mb-2">{props.message}</p>
    <p class="small mb-1">
      Run in <code>{props.location}</code>:
    </p>
    <pre class="bg-light border rounded p-2 mb-0">
      <code>{props.commands.join('\n')}</code>
    </pre>
  </div>
)

const MemberDatabaseMissing: FC = () => (
  <MissingSource
    message="The member database has not been generated yet."
    location="tools/member-core"
    commands={['bun run import-discord-roster', 'bun run import-nicknames']}
  />
)

export const OverviewPage: FC<{
  members: SourceResult<MemberCounts>
  discord: SourceResult<DiscordRoster>
  warthunder: SourceResult<WarthunderSnapshot>
}> = (props) => (
  <Layout title="Overview" active="overview">
    <div class="mb-4">
      <h1 class="h3 mb-1">Harvest data overview</h1>
      <p class="text-muted mb-0">
        Read-only browser for the local files written by the harvest tools. Data is read from disk
        on each request.
      </p>
    </div>

    <div class="row g-3">
      <div class="col-lg-4">
        <div class="card h-100">
          <div class="card-body d-flex flex-column">
            <h2 class="h5 card-title">Member database</h2>
            <p class="text-muted small">
              <code>tools/member-core/output/members.sqlite</code>
            </p>
            {props.members.status === 'ok' ? (
              <div class="flex-grow-1">
                <p class="mb-1">
                  <strong>{props.members.data.members}</strong> members
                </p>
                <p class="mb-1">
                  <strong>{props.members.data.discord_accounts}</strong> Discord accounts
                </p>
                <p class="mb-1">
                  <strong>{props.members.data.warthunder_accounts}</strong> War Thunder accounts
                </p>
                <p class="mb-0">
                  <strong>{props.members.data.nickname_events}</strong> nickname events
                </p>
                <a class="btn btn-sm btn-outline-primary mt-3" href="/members">
                  Browse members
                </a>
              </div>
            ) : props.members.status === 'missing' ? (
              <div class="flex-grow-1">
                <p class="text-muted mb-2">Not generated yet.</p>
                <p class="small text-muted mb-1">
                  Run in <code>tools/member-core</code>:
                </p>
                <pre class="bg-light border rounded p-2 small mb-0">
                  <code>{'bun run import-discord-roster\nbun run import-nicknames'}</code>
                </pre>
              </div>
            ) : (
              <div class="flex-grow-1">
                <ErrorAlert message={props.members.message} />
              </div>
            )}
          </div>
        </div>
      </div>

      <div class="col-lg-4">
        <div class="card h-100">
          <div class="card-body d-flex flex-column">
            <h2 class="h5 card-title">Discord snapshot</h2>
            <p class="text-muted small">
              <code>tools/discord-parser/output/discord-members.json</code>
            </p>
            {props.discord.status === 'ok' ? (
              <div class="flex-grow-1">
                <p class="mb-1">{props.discord.data.meta.guild_name}</p>
                <p class="mb-1">
                  <strong>{props.discord.data.members.length}</strong> roster entries
                </p>
                <p class="mb-1">
                  <strong>{props.discord.data.meta.fetched_count}</strong> guild members fetched
                </p>
                <p class="mb-0 small text-muted">
                  Harvested {formatTimestamp(props.discord.data.meta.fetched_at)}
                </p>
                <a class="btn btn-sm btn-outline-primary mt-3" href="/discord">
                  Browse Discord snapshot
                </a>
              </div>
            ) : props.discord.status === 'missing' ? (
              <div class="flex-grow-1">
                <p class="text-muted mb-2">Not harvested yet.</p>
                <p class="small text-muted mb-1">
                  Run in <code>tools/discord-parser</code>:
                </p>
                <pre class="bg-light border rounded p-2 small mb-0">
                  <code>bun run harvest-members</code>
                </pre>
              </div>
            ) : (
              <div class="flex-grow-1">
                <ErrorAlert message={props.discord.message} />
              </div>
            )}
          </div>
        </div>
      </div>

      <div class="col-lg-4">
        <div class="card h-100">
          <div class="card-body d-flex flex-column">
            <h2 class="h5 card-title">War Thunder snapshot</h2>
            <p class="text-muted small">
              <code>tools/warthunder-parser/output/warthunder-accounts.json</code>
            </p>
            {props.warthunder.status === 'ok' ? (
              <div class="flex-grow-1">
                {props.warthunder.data.meta.squadrons.map((squadron) => (
                  <p class="mb-1">
                    <span class="badge text-bg-secondary me-1">{squadron.squadron}</span>
                    [{squadron.clan_tag}] {squadron.clan_name}
                    {squadron.open ? (
                      <span class="badge text-bg-warning ms-1">open</span>
                    ) : null}
                  </p>
                ))}
                <p class="mb-1">
                  <strong>{props.warthunder.data.accounts.length}</strong> resolved accounts
                </p>
                <p class="mb-1">
                  <strong>{props.warthunder.data.unresolved.length}</strong> unresolved members
                </p>
                <p class="mb-0 small text-muted">
                  Harvested {formatTimestamp(props.warthunder.data.meta.fetched_at)}
                </p>
                <a class="btn btn-sm btn-outline-primary mt-3" href="/warthunder">
                  Browse War Thunder snapshot
                </a>
              </div>
            ) : props.warthunder.status === 'missing' ? (
              <div class="flex-grow-1">
                <p class="text-muted mb-2">Not harvested yet.</p>
                <p class="small text-muted mb-1">
                  Run in <code>tools/warthunder-parser</code>:
                </p>
                <pre class="bg-light border rounded p-2 small mb-0">
                  <code>bun run harvest</code>
                </pre>
              </div>
            ) : (
              <div class="flex-grow-1">
                <ErrorAlert message={props.warthunder.message} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  </Layout>
)

export const MemberListPage: FC<{
  state: SourceResult<MemberListItem[]>
  query: string
}> = (props) => (
  <Layout title="Members" active="members">
    <div class="mb-3">
      <h1 class="h3 mb-1">Members</h1>
      <p class="text-muted mb-0">Records from the member SQLite database.</p>
    </div>

    {props.state.status === 'missing' ? (
      <MemberDatabaseMissing />
    ) : props.state.status === 'error' ? (
      <ErrorAlert message={props.state.message} />
    ) : (
      <div>
        <form class="mb-3" method="get" action="/members">
          <div class="input-group">
            <input
              class="form-control"
              type="search"
              name="q"
              value={props.query}
              placeholder="Search nickname, Discord, or War Thunder"
            />
            <button class="btn btn-outline-secondary" type="submit">
              Search
            </button>
            {props.query !== '' ? (
              <a class="btn btn-outline-secondary" href="/members">
                Clear
              </a>
            ) : null}
          </div>
        </form>

        <p class="text-muted small">
          {props.query === ''
            ? `${props.state.data.length} member${props.state.data.length === 1 ? '' : 's'}`
            : `${props.state.data.length} matching member${props.state.data.length === 1 ? '' : 's'} for "${props.query}"`}
        </p>

        {props.state.data.length === 0 ? (
          <p class="text-muted">
            {props.query === '' ? 'No members in the database yet.' : 'No members match this search.'}
          </p>
        ) : (
          <div class="table-responsive">
            <table class={tableClass}>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Nickname</th>
                  <th scope="col">Discord</th>
                  <th scope="col">War Thunder</th>
                  <th scope="col">Joined at</th>
                </tr>
              </thead>
              <tbody>
                {props.state.data.map((member) => (
                  <tr>
                    <td>{member.member_id}</td>
                    <td>
                      <a href={`/members/${member.member_id}`}>{member.nickname}</a>
                    </td>
                    <td>
                      {member.discord_accounts.length === 0
                        ? '—'
                        : member.discord_accounts.map((account) => (
                            <div>{discordDisplay(account)}</div>
                          ))}
                    </td>
                    <td>
                      {member.warthunder_accounts.length === 0
                        ? '—'
                        : member.warthunder_accounts.map((account) => (
                            <div>{warthunderListDisplay(account)}</div>
                          ))}
                    </td>
                    <td>{formatTimestamp(member.joined_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    )}
  </Layout>
)

export const MemberDetailPage: FC<{ state: SourceResult<MemberDetail> }> = (props) => (
  <Layout
    title={props.state.status === 'ok' ? `Member #${props.state.data.member_id}` : 'Member'}
    active="members"
  >
    <p>
      <a href="/members">← Members</a>
    </p>

    {props.state.status === 'missing' ? (
      <MemberDatabaseMissing />
    ) : props.state.status === 'error' ? (
      <ErrorAlert message={props.state.message} />
    ) : (
      <div>
        <div class="mb-3">
          <h1 class="h3 mb-1">
            Member #{props.state.data.member_id}: {props.state.data.nickname}
          </h1>
          <p class="text-muted mb-0">Consolidated member database record.</p>
        </div>

        <div class="card mb-4">
          <div class="card-body">
            <h2 class="h5">Identity</h2>
            <dl class="row mb-0">
              <dt class="col-sm-3">Member ID</dt>
              <dd class="col-sm-9">{props.state.data.member_id}</dd>
              <dt class="col-sm-3">Current nickname</dt>
              <dd class="col-sm-9">{props.state.data.nickname}</dd>
              <dt class="col-sm-3">Joined at</dt>
              <dd class="col-sm-9">{formatTimestamp(props.state.data.joined_at)}</dd>
            </dl>
          </div>
        </div>

        <div class="card mb-4">
          <div class="card-body">
            <h2 class="h5">Discord accounts</h2>
            {props.state.data.discord_accounts.length === 0 ? (
              <p class="text-muted mb-0">No Discord accounts are linked to this member.</p>
            ) : (
              <div class="table-responsive">
                <table class={tableClass}>
                  <thead>
                    <tr>
                      <th scope="col">Discord ID</th>
                      <th scope="col">Username</th>
                      <th scope="col">Global name</th>
                      <th scope="col">Server name</th>
                      <th scope="col">Joined at</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.state.data.discord_accounts.map((account) => (
                      <tr>
                        <td>
                          <code>{account.discord_id}</code>
                        </td>
                        <td>{account.username}</td>
                        <td>{account.global_name ?? '—'}</td>
                        <td>{account.server_name ?? '—'}</td>
                        <td>{formatTimestamp(account.joined_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div class="card mb-4">
          <div class="card-body">
            <h2 class="h5">War Thunder accounts</h2>
            {props.state.data.warthunder_accounts.length === 0 ? (
              <p class="text-muted mb-0">No War Thunder accounts are linked to this member.</p>
            ) : (
              <div class="table-responsive">
                <table class={tableClass}>
                  <thead>
                    <tr>
                      <th scope="col">WT ID</th>
                      <th scope="col">Username</th>
                      <th scope="col">Ownership</th>
                      <th scope="col">Squadron</th>
                      <th scope="col">Squadron role</th>
                      <th scope="col">Squadron joined at</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.state.data.warthunder_accounts.map((account) => (
                      <tr>
                        <td>
                          <code>{account.wt_id}</code>
                        </td>
                        <td>{account.username}</td>
                        <td>{account.ownership_type}</td>
                        <td>{account.squadron ?? '—'}</td>
                        <td>{account.squadron_role ?? '—'}</td>
                        <td>{formatTimestamp(account.squadron_joined_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div class="card mb-4">
          <div class="card-body">
            <h2 class="h5">Nickname history</h2>
            {props.state.data.nickname_events.length === 0 ? (
              <p class="text-muted mb-0">No nickname events recorded for this member.</p>
            ) : (
              <div class="table-responsive">
                <table class={tableClass}>
                  <thead>
                    <tr>
                      <th scope="col">Event ID</th>
                      <th scope="col">Nickname</th>
                      <th scope="col">Event at</th>
                      <th scope="col">Source</th>
                      <th scope="col">Recorded at</th>
                      <th scope="col">Created by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.state.data.nickname_events.map((event) => (
                      <tr>
                        <td>{event.nickname_event_id}</td>
                        <td>{event.nickname}</td>
                        <td>{formatTimestamp(event.event_at)}</td>
                        <td>{event.source}</td>
                        <td>{formatTimestamp(event.recorded_at)}</td>
                        <td>{event.created_by}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    )}
  </Layout>
)

export const DiscordPage: FC<{ state: SourceResult<DiscordRoster> }> = (props) => (
  <Layout title="Discord snapshot" active="discord">
    <div class="mb-3">
      <h1 class="h3 mb-1">Discord snapshot</h1>
      <p class="text-muted mb-0">Current roster written by the Discord harvester.</p>
    </div>

    {props.state.status === 'missing' ? (
      <MissingSource
        message="The Discord roster has not been harvested yet."
        location="tools/discord-parser"
        commands={['bun run harvest-members']}
      />
    ) : props.state.status === 'error' ? (
      <ErrorAlert message={props.state.message} />
    ) : (
      <div>
        <div class="card mb-4">
          <div class="card-body">
            <h2 class="h5 card-title">{props.state.data.meta.guild_name}</h2>
            <p class="mb-3">
              <span class="badge text-bg-success">
                kept {props.state.data.meta.kept_count}
              </span>{' '}
              <span class="badge text-bg-secondary">
                fetched {props.state.data.meta.fetched_count}
              </span>{' '}
              <span class="badge text-bg-secondary">bots {props.state.data.meta.bot_count}</span>{' '}
              <span class="badge text-bg-secondary">
                pending {props.state.data.meta.pending_count}
              </span>{' '}
              <span class="badge text-bg-secondary">
                role filtered {props.state.data.meta.role_filtered_count}
              </span>
            </p>
            <dl class="row mb-0 small">
              <dt class="col-sm-3">Guild ID</dt>
              <dd class="col-sm-9">
                <code>{props.state.data.meta.guild_id}</code>
              </dd>
              <dt class="col-sm-3">Fetched at</dt>
              <dd class="col-sm-9">{formatTimestamp(props.state.data.meta.fetched_at)}</dd>
              <dt class="col-sm-3">Bot</dt>
              <dd class="col-sm-9">
                {props.state.data.meta.bot_user_name}{' '}
                <code>{props.state.data.meta.bot_user_id}</code>
              </dd>
              <dt class="col-sm-3">Source</dt>
              <dd class="col-sm-9">
                <code>{props.state.data.meta.source}</code>
              </dd>
              <dt class="col-sm-3">Required role IDs</dt>
              <dd class="col-sm-9">
                {props.state.data.meta.required_role_ids.length === 0
                  ? '—'
                  : props.state.data.meta.required_role_ids.map((roleId) => (
                      <code class="me-2">{roleId}</code>
                    ))}
              </dd>
            </dl>
          </div>
        </div>

        <h2 class="h4">Roster</h2>
        <p class="text-muted small">
          {props.state.data.members.length} current roster{' '}
          {props.state.data.members.length === 1 ? 'entry' : 'entries'}.
        </p>
        {props.state.data.members.length === 0 ? (
          <p class="text-muted">The snapshot contains no roster entries.</p>
        ) : (
          <div class="table-responsive">
            <table class={tableClass}>
              <thead>
                <tr>
                  <th scope="col">Discord ID</th>
                  <th scope="col">Username</th>
                  <th scope="col">Global name</th>
                  <th scope="col">Server name</th>
                  <th scope="col">Joined at</th>
                  <th scope="col">Matched role IDs</th>
                </tr>
              </thead>
              <tbody>
                {props.state.data.members.map((member) => (
                  <tr>
                    <td>
                      <code>{member.discord_id}</code>
                    </td>
                    <td>{member.username}</td>
                    <td>{member.global_name ?? '—'}</td>
                    <td>{member.server_name ?? '—'}</td>
                    <td>{formatTimestamp(member.joined_at)}</td>
                    <td>
                      {member.matched_role_ids.length === 0
                        ? '—'
                        : member.matched_role_ids.map((roleId) => (
                            <code class="me-2">{roleId}</code>
                          ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    )}
  </Layout>
)

export const WarThunderPage: FC<{
  snapshot: SourceResult<WarthunderSnapshot>
  unlinked: SourceResult<MemberWarthunderAccount[]>
  databaseIds: SourceResult<string[]>
}> = (props) => {
  const openSquadrons =
    props.snapshot.status === 'ok'
      ? new Set(
          props.snapshot.data.meta.squadrons
            .filter((squadron) => squadron.open)
            .map((squadron) => squadron.squadron),
        )
      : new Set<string>()
  const databaseIds =
    props.databaseIds.status === 'ok' ? new Set(props.databaseIds.data) : null
  const snapshotAccounts = props.snapshot.status === 'ok' ? props.snapshot.data.accounts : []
  const filteredAccounts =
    databaseIds === null
      ? []
      : snapshotAccounts.filter(
          (account) => openSquadrons.has(account.squadron) && !databaseIds.has(account.wt_id),
        )
  const resolvedAccounts =
    databaseIds === null
      ? snapshotAccounts
      : snapshotAccounts.filter(
          (account) => !openSquadrons.has(account.squadron) || databaseIds.has(account.wt_id),
        )

  return (
  <Layout title="War Thunder snapshot" active="warthunder">
    <div class="mb-3">
      <h1 class="h3 mb-1">War Thunder snapshots</h1>
      <p class="text-muted mb-0">
        Latest squadron harvests and member database link status.
      </p>
    </div>

    {props.snapshot.status === 'missing' ? (
      <MissingSource
        message="The War Thunder snapshot has not been harvested yet."
        location="tools/warthunder-parser"
        commands={['bun run harvest']}
      />
    ) : props.snapshot.status === 'error' ? (
      <ErrorAlert message={props.snapshot.message} />
    ) : (
      <div>
        <div class="card mb-4">
          <div class="card-body">
            <h2 class="h5 card-title">Squadron snapshots</h2>
            <p class="mb-3">
              <span class="badge text-bg-success">
                resolved {props.snapshot.data.meta.resolved_count}
              </span>{' '}
              <span class="badge text-bg-warning">
                unresolved {props.snapshot.data.meta.unresolved_count}
              </span>{' '}
              <span class="badge text-bg-secondary">
                processed {props.snapshot.data.meta.processed_count}
              </span>{' '}
              <span class="badge text-bg-secondary">
                squadron members {props.snapshot.data.meta.member_count}
              </span>
            </p>
            <div class="table-responsive">
              <table class={tableClass}>
                <thead>
                  <tr>
                    <th scope="col">Squadron</th>
                    <th scope="col">Access</th>
                    <th scope="col">Clan</th>
                    <th scope="col">Tag</th>
                    <th scope="col">Members</th>
                    <th scope="col">Processed</th>
                    <th scope="col">Resolved</th>
                    <th scope="col">Unresolved</th>
                    <th scope="col">Clan URL</th>
                  </tr>
                </thead>
                <tbody>
                  {props.snapshot.data.meta.squadrons.map((squadron) => (
                    <tr>
                      <td>
                        <code>{squadron.squadron}</code>
                      </td>
                      <td>
                        {squadron.open ? (
                          <span class="badge text-bg-warning">open</span>
                        ) : (
                          <span class="text-muted">closed</span>
                        )}
                      </td>
                      <td>{squadron.clan_name}</td>
                      <td>{squadron.clan_tag}</td>
                      <td>{squadron.member_count}</td>
                      <td>{squadron.processed_count}</td>
                      <td>{squadron.resolved_count}</td>
                      <td>{squadron.unresolved_count}</td>
                      <td class="small text-break">{squadron.clan_url}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p class="mb-0 small text-muted mt-2">
              Fetched at {formatTimestamp(props.snapshot.data.meta.fetched_at)}
            </p>
            <p class="mb-0 small text-muted mt-1">
              Open-squadron accounts are filtered during member-core import unless matched to a
              member, already known, or allowlisted.
            </p>
          </div>
        </div>

        <h2 class="h4">Resolved accounts</h2>
        {props.databaseIds.status !== 'ok' ? (
          <p class="text-muted small">
            Member database link status is unavailable, so open-squadron accounts are not split
            into the filtered list below.
          </p>
        ) : null}
        {resolvedAccounts.length === 0 ? (
          <p class="text-muted">No accounts were resolved in this snapshot.</p>
        ) : (
          <div class="table-responsive mb-4">
            <table class={tableClass}>
              <thead>
                <tr>
                  <th scope="col">WT ID</th>
                  <th scope="col">Username</th>
                  <th scope="col">Squadron</th>
                  <th scope="col">Squadron role</th>
                  <th scope="col">Squadron joined at</th>
                </tr>
              </thead>
              <tbody>
                {resolvedAccounts.map((account) => (
                  <tr>
                    <td>
                      <code>{account.wt_id}</code>
                    </td>
                    <td>{account.username}</td>
                    <td>{account.squadron}</td>
                    <td>{account.squadron_role ?? '—'}</td>
                    <td>{formatTimestamp(account.squadron_joined_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {filteredAccounts.length === 0 ? null : (
          <div class="mb-4">
            <h2 class="h4">Filtered open-squadron accounts</h2>
            <p class="text-muted small">
              Resolved in the snapshot but not present in the member database. These are not
              imported; set <code>allow=true</code> in{' '}
              <code>tools/member-core/input/warthunder-open-allowlist.csv</code> to admit one.
            </p>
            <div class="table-responsive">
              <table class={tableClass}>
                <thead>
                  <tr>
                    <th scope="col">WT ID</th>
                    <th scope="col">Username</th>
                    <th scope="col">Squadron</th>
                    <th scope="col">Squadron role</th>
                    <th scope="col">Squadron joined at</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAccounts.map((account) => (
                    <tr>
                      <td>
                        <code>{account.wt_id}</code>
                      </td>
                      <td>{account.username}</td>
                      <td>{account.squadron}</td>
                      <td>{account.squadron_role ?? '—'}</td>
                      <td>{formatTimestamp(account.squadron_joined_at)}</td>
                      <td>
                        <span class="badge text-bg-secondary">not imported</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <h2 class="h4">Unresolved lookups</h2>
        {props.snapshot.data.unresolved.length === 0 ? (
          <p class="text-muted">No unresolved squadron members in this snapshot.</p>
        ) : (
          <div class="table-responsive mb-4">
            <table class={tableClass}>
              <thead>
                <tr>
                  <th scope="col">Squadron</th>
                  <th scope="col">Username</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Candidates</th>
                  <th scope="col">Error</th>
                </tr>
              </thead>
              <tbody>
                {props.snapshot.data.unresolved.map((item) => (
                  <tr>
                    <td>
                      <code>{item.squadron}</code>
                    </td>
                    <td>{item.username}</td>
                    <td>
                      <code>{item.reason}</code>
                    </td>
                    <td>
                      {item.candidates.length === 0
                        ? '—'
                        : item.candidates
                            .map((candidate) => `${candidate.username} (${candidate.wtId})`)
                            .join(', ')}
                    </td>
                    <td>{item.error ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    )}

    <h2 class="h4">Unlinked in member database</h2>
    {props.unlinked.status === 'missing' ? (
      <p class="text-muted">
        The member database has not been generated yet, so link status is unavailable.
      </p>
    ) : props.unlinked.status === 'error' ? (
      <ErrorAlert message={props.unlinked.message} />
    ) : props.unlinked.data.length === 0 ? (
      <p class="text-muted">No unlinked War Thunder accounts in the member database.</p>
    ) : (
      <div class="table-responsive">
        <table class={tableClass}>
          <thead>
            <tr>
              <th scope="col">WT ID</th>
              <th scope="col">Username</th>
              <th scope="col">Ownership</th>
              <th scope="col">Squadron</th>
              <th scope="col">Squadron role</th>
            </tr>
          </thead>
          <tbody>
            {props.unlinked.data.map((account) => (
              <tr>
                <td>
                  <code>{account.wt_id}</code>
                </td>
                <td>{account.username}</td>
                <td>{account.ownership_type}</td>
                <td>{account.squadron ?? '—'}</td>
                <td>{account.squadron_role ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </Layout>
  )
}

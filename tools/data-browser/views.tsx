import type { FC, PropsWithChildren } from 'hono/jsx'
import {
  resolveMemberJoinedAt,
  warthunderLogAdminMember,
  warthunderLogAffectedMember,
} from './data'
import type {
  DiscordMessageClassification,
  DiscordMessageCounts,
  DiscordMessageFilters,
  DiscordMessageSnapshot,
  DiscordRoster,
  MemberCounts,
  MemberDetail,
  MemberDiscordAccount,
  MemberListItem,
  MemberLogHistory,
  MemberWarthunderAccount,
  SourceResult,
  SqbSnapshot,
  WarthunderLogCounts,
  WarthunderLogFilters,
  WarthunderLogIdentity,
  WarthunderLogIdentityCounts,
  WarthunderLogIdentityFilters,
  WarthunderLogMatchCounts,
  WarthunderLogMember,
  WarthunderLogRecord,
  WarthunderLogsSnapshot,
  WarthunderSnapshot,
  WarthunderStatusSnapshot,
} from './data'

type NavKey =
  | 'overview'
  | 'members'
  | 'discord'
  | 'discord-messages'
  | 'warthunder'
  | 'warthunder-status'
  | 'warthunder-logs'
  | 'sqb'

const navItems: Array<{ href: string; label: string; key: NavKey }> = [
  { href: '/', label: 'Overview', key: 'overview' },
  { href: '/members', label: 'Members', key: 'members' },
  { href: '/discord', label: 'Discord', key: 'discord' },
  { href: '/discord/messages', label: 'Discord messages', key: 'discord-messages' },
  { href: '/warthunder', label: 'War Thunder', key: 'warthunder' },
  { href: '/warthunder/status', label: 'WT status', key: 'warthunder-status' },
  { href: '/warthunder/logs', label: 'WT logs', key: 'warthunder-logs' },
  { href: '/sqb', label: 'SQB', key: 'sqb' },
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
  const username = account.username ?? account.discord_id
  const primary = account.server_name ?? account.global_name ?? username
  return primary === username ? primary : `${primary} (@${username})`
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
  status: SourceResult<WarthunderStatusSnapshot>
  sqb: SourceResult<SqbSnapshot>
  logs: SourceResult<WarthunderLogsSnapshot>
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
                  <strong>{props.members.data.discord_accounts}</strong> Discord accounts{' '}
                  <span class="small text-muted">
                    ({props.members.data.discord_accounts_in_roster} in latest roster,{' '}
                    {props.members.data.discord_accounts_unlinked} unlinked)
                  </span>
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

    <div class="row g-3 mt-1">
      <div class="col-lg-4">
        <div class="card h-100">
          <div class="card-body d-flex flex-column">
            <h2 class="h5 card-title">War Thunder status monitor</h2>
            <p class="text-muted small">
              <code>tools/warthunder-status-parser/output/warthunder-status.sqlite</code>
            </p>
            {props.status.status === 'ok' ? (
              <div class="flex-grow-1">
                <p class="mb-1">
                  <strong>{props.status.data.squadrons.length}</strong> squadrons,{' '}
                  <strong>{props.status.data.members.length}</strong> members
                </p>
                <p class="mb-1">
                  <strong>{props.status.data.events.length}</strong> recent status events shown
                </p>
                <p class="mb-0 small text-muted">
                  Latest poll:{' '}
                  {props.status.data.latestPoll === null
                    ? 'none'
                    : `#${props.status.data.latestPoll.id} ${props.status.data.latestPoll.ok === 1 ? 'ok' : 'FAILED'} at ${formatTimestamp(props.status.data.latestPoll.finished_at)}`}
                </p>
                <a class="btn btn-sm btn-outline-primary mt-3" href="/warthunder/status">
                  Browse status monitor
                </a>
              </div>
            ) : props.status.status === 'missing' ? (
              <div class="flex-grow-1">
                <p class="text-muted mb-2">Not generated yet.</p>
                <p class="small text-muted mb-1">
                  Run in <code>tools/warthunder-status-parser</code>:
                </p>
                <pre class="bg-light border rounded p-2 small mb-0">
                  <code>{'bun run poll\nbun run monitor'}</code>
                </pre>
              </div>
            ) : (
              <div class="flex-grow-1">
                <ErrorAlert message={props.status.message} />
              </div>
            )}
          </div>
        </div>
      </div>

      <div class="col-lg-4">
        <div class="card h-100">
          <div class="card-body d-flex flex-column">
            <h2 class="h5 card-title">SQB battle tracker</h2>
            <p class="text-muted small">
              <code>tools/sqb-parser/output/sqb.sqlite</code>
            </p>
            {props.sqb.status === 'ok' ? (
              <div class="flex-grow-1">
                <p class="mb-1">
                  <strong>{props.sqb.data.totalEvents}</strong> events,{' '}
                  <strong>{props.sqb.data.totalBattles}</strong> battle placeholders
                </p>
                <p class="mb-1">
                  <strong>{props.sqb.data.pendingTransactionCount}</strong> pending opponent
                  transactions
                </p>
                <p class="mb-0 small text-muted">
                  Latest poll:{' '}
                  {props.sqb.data.latestPoll === null
                    ? 'none'
                    : `#${props.sqb.data.latestPoll.id} ${props.sqb.data.latestPoll.ok === 1 ? 'ok' : 'FAILED'} at ${formatTimestamp(props.sqb.data.latestPoll.finished_at)}`}
                </p>
                <a class="btn btn-sm btn-outline-primary mt-3" href="/sqb">
                  Browse SQB tracker
                </a>
              </div>
            ) : props.sqb.status === 'missing' ? (
              <div class="flex-grow-1">
                <p class="text-muted mb-2">Not generated yet.</p>
                <p class="small text-muted mb-1">
                  Run in <code>tools/sqb-parser</code>:
                </p>
                <pre class="bg-light border rounded p-2 small mb-0">
                  <code>{'bun run poll\nbun run monitor'}</code>
                </pre>
              </div>
            ) : (
              <div class="flex-grow-1">
                <ErrorAlert message={props.sqb.message} />
              </div>
            )}
          </div>
        </div>
      </div>

      <div class="col-lg-4">
        <div class="card h-100">
          <div class="card-body d-flex flex-column">
            <h2 class="h5 card-title">War Thunder squadron logs</h2>
            <p class="text-muted small">
              <code>tools/warthunder-logs-parser/cache/warthunder-logs.sqlite</code>
            </p>
            {props.logs.status === 'ok' ? (
              <div class="flex-grow-1">
                <p class="mb-1">
                  <strong>{props.logs.data.logs.length}</strong> logs stored,{' '}
                  <strong>{props.logs.data.squadrons.length}</strong> squadrons
                </p>
                <p class="mb-1">
                  <strong>{props.logs.data.squadrons.filter((item) => item.auth_mode === 'member_token').length}</strong>{' '}
                  with member tokens
                </p>
                <p class="mb-0 small text-muted">
                  Latest harvest:{' '}
                  {props.logs.data.latestRun === null
                    ? 'none'
                    : `#${props.logs.data.latestRun.id} ${props.logs.data.latestRun.ok === 1 ? 'ok' : 'FAILED'} at ${formatTimestamp(props.logs.data.latestRun.finished_at)}`}
                </p>
                <a class="btn btn-sm btn-outline-primary mt-3" href="/warthunder/logs">
                  Browse squadron logs
                </a>
              </div>
            ) : props.logs.status === 'missing' ? (
              <div class="flex-grow-1">
                <p class="text-muted mb-2">Not harvested yet.</p>
                <p class="small text-muted mb-1">
                  Run in <code>tools/warthunder-logs-parser</code>:
                </p>
                <pre class="bg-light border rounded p-2 small mb-0">
                  <code>bun run harvest</code>
                </pre>
              </div>
            ) : (
              <div class="flex-grow-1">
                <ErrorAlert message={props.logs.message} />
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
                      {member.is_former ? (
                        <>
                          {' '}
                          <span class="badge text-bg-secondary">former</span>
                        </>
                      ) : null}
                      {member.rejoined_after_kick ? (
                        <>
                          {' '}
                          <span
                            class="badge text-bg-warning"
                            title={
                              member.missing_rejoin_event
                                ? 'Kicked previously; member is active again but no join/rejoin lifecycle event is recorded after the last kick'
                                : 'Kicked previously and rejoined after the kick'
                            }
                          >
                            rejoined after kick
                          </span>
                        </>
                      ) : null}
                      {member.has_unlinked_discord_leave ? (
                        <>
                          {' '}
                          <span
                            class="badge text-bg-warning"
                            title={`${member.unlinked_discord_leave_count} Discord leave/ban event(s) not linked to a membership/kick event`}
                          >
                            unlinked Discord leave ({member.unlinked_discord_leave_count})
                          </span>
                        </>
                      ) : null}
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
                    <td>
                      {formatTimestamp(resolveMemberJoinedAt(member))}
                      {member.joined_at_unconfirmed ? (
                        <>
                          {' '}
                          <span
                            class="badge text-bg-warning"
                            title="Clan join date is unconfirmed; this is a placeholder derived from Discord server joins"
                          >
                            unconfirmed join date
                          </span>
                        </>
                      ) : null}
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

export const MemberDetailPage: FC<{
  state: SourceResult<MemberDetail>
  logHistory?: SourceResult<MemberLogHistory>
}> = (props) => (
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
            {props.state.data.is_former ? (
              <>
                {' '}
                <span class="badge text-bg-secondary">former</span>
              </>
            ) : null}
            {props.state.data.rejoined_after_kick ? (
              <>
                {' '}
                <span
                  class="badge text-bg-warning"
                  title={
                    props.state.data.missing_rejoin_event
                      ? 'Kicked previously; member is active again but no join/rejoin lifecycle event is recorded after the last kick'
                      : 'Kicked previously and rejoined after the kick'
                  }
                >
                  rejoined after kick
                </span>
              </>
            ) : null}
          </h1>
          <p class="text-muted mb-0">Consolidated member database record.</p>
          {props.state.data.rejoined_after_kick && props.state.data.missing_rejoin_event ? (
            <p class="small text-warning-emphasis mb-0 mt-1">
              Rejoined after kick: last kick
              {props.state.data.latest_kick_at === null
                ? ''
                : ` on ${formatTimestamp(props.state.data.latest_kick_at)}`}{' '}
              has no later join/rejoin lifecycle event; member is currently active.
            </p>
          ) : null}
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
              <dd class="col-sm-9">
                {formatTimestamp(resolveMemberJoinedAt(props.state.data))}
                {props.state.data.joined_at_unconfirmed ? (
                  <>
                    {' '}
                    <span
                      class="badge text-bg-warning"
                      title="Clan join date is unconfirmed; placeholder derived from Discord server joins"
                    >
                      unconfirmed join date
                    </span>
                    <div class="small text-muted mt-1">
                      Clan join date is unconfirmed and currently derived from Discord server
                      history.
                    </div>
                  </>
                ) : (
                  <div class="small text-muted mt-1">
                    Confirmed from{' '}
                    {props.state.data.joined_at_source === 'warthunder_squadron'
                      ? 'War Thunder squadron join'
                      : 'manual entry'}
                    .
                  </div>
                )}
              </dd>
            </dl>
          </div>
        </div>

        {props.state.data.has_unlinked_discord_leave ? (
          <div class="alert alert-warning py-2" role="status">
            <strong>{props.state.data.unlinked_discord_leave_count}</strong> Discord leave/ban
            event
            {props.state.data.unlinked_discord_leave_count === 1 ? '' : 's'} not linked to a
            membership/kick event; these may indicate the member left or may be something else.
          </div>
        ) : null}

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
                      <th scope="col">Last join</th>
                      <th scope="col">Latest roster</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.state.data.discord_accounts.map((account) => (
                      <tr>
                        <td>
                          <code>{account.discord_id}</code>
                        </td>
                        <td>{account.username ?? '—'}</td>
                        <td>{account.global_name ?? '—'}</td>
                        <td>{account.server_name ?? '—'}</td>
                        <td>{formatTimestamp(account.joined_at)}</td>
                        <td>
                          {account.in_latest_roster ? (
                            <span
                              class="badge text-bg-success"
                              title="Present in the latest qualifying Discord roster snapshot"
                            >
                              in roster
                            </span>
                          ) : (
                            <span
                              class="badge text-bg-secondary"
                              title="Not present in the latest qualifying Discord roster snapshot"
                            >
                              not in roster
                            </span>
                          )}
                        </td>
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
            <h2 class="h5">Discord membership history</h2>
            {props.state.data.discord_events.length === 0 ? (
              <p class="text-muted mb-0">No Discord join/leave events are recorded for this member.</p>
            ) : (
              <div class="table-responsive">
                <table class={tableClass}>
                  <thead>
                    <tr>
                      <th scope="col">Event at</th>
                      <th scope="col">Event</th>
                      <th scope="col">Discord ID</th>
                      <th scope="col">Event name</th>
                      <th scope="col">Source format</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.state.data.discord_events.map((event) => (
                      <tr>
                        <td>{formatTimestamp(event.event_at)}</td>
                        <td>
                          <span
                            class={`badge ${
                              event.event_type === 'join'
                                ? 'text-bg-success'
                                : event.event_type === 'ban'
                                  ? 'text-bg-dark'
                                  : 'text-bg-danger'
                            }`}
                          >
                            {event.event_type}
                          </span>
                          {event.is_unlinked_discord_leave ? (
                            <>
                              {' '}
                              <span
                                class="badge text-bg-warning"
                                title="Discord leave/ban event not linked to a membership/kick event"
                              >
                                unlinked Discord leave
                              </span>
                            </>
                          ) : null}
                        </td>
                        <td>
                          <code>{event.discord_id}</code>
                        </td>
                        <td>{event.username ?? '—'}</td>
                        <td>
                          <code>{event.source_format}</code>
                        </td>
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
            <h2 class="h5">Clan membership history</h2>
            {props.state.data.clan_kick_events.length === 0 ? (
              <p class="text-muted mb-0">No clan kick events are recorded for this member.</p>
            ) : (
              <div class="table-responsive">
                <table class={tableClass}>
                  <thead>
                    <tr>
                      <th scope="col">Event at</th>
                      <th scope="col">Category</th>
                      <th scope="col">Discord ID</th>
                      <th scope="col">Reason</th>
                      <th scope="col">Discord resolution</th>
                      <th scope="col">Source message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.state.data.clan_kick_events.map((event) => (
                      <tr>
                        <td>{formatTimestamp(event.event_at)}</td>
                        <td>
                          {event.event_type !== 'kick' ? (
                            <span class="badge text-bg-secondary">{event.event_type}</span>
                          ) : event.kick_category === null ? (
                            '—'
                          ) : (
                            <>
                              <span
                                class={`badge ${
                                  event.kick_category === 'inactivity'
                                    ? 'text-bg-warning'
                                    : 'text-bg-danger'
                                }`}
                              >
                                {event.kick_category}
                              </span>
                              {props.state.status === 'ok' &&
                              props.state.data.rejoined_after_kick &&
                              props.state.data.missing_rejoin_event &&
                              event.event_at === props.state.data.latest_kick_at ? (
                                <div class="small text-warning-emphasis mt-1">
                                  member active again; no join event recorded
                                </div>
                              ) : null}
                            </>
                          )}
                        </td>
                        <td>
                          <code>{event.discord_id}</code>
                        </td>
                        <td>{event.reason ?? '—'}</td>
                        <td class="small">
                          {event.resolution === 'linked' ? (
                            <>
                              <span
                                class={`badge ${
                                  event.discord_event_type === 'ban'
                                    ? 'text-bg-dark'
                                    : 'text-bg-danger'
                                }`}
                              >
                                {event.discord_event_type ?? 'discord'}
                              </span>{' '}
                              {formatTimestamp(event.discord_event_at)}
                              {event.time_delta_seconds !== null ? (
                                <span class="text-muted">
                                  {' '}
                                  ({event.time_delta_seconds > 0 ? '+' : ''}
                                  {event.time_delta_seconds}s)
                                </span>
                              ) : null}
                            </>
                          ) : event.resolution === 'synthetic_leave' ? (
                            <>
                              <span class="badge text-bg-warning">synthetic leave</span>{' '}
                              {formatTimestamp(event.discord_event_at)}
                            </>
                          ) : event.resolution === 'no_discord_leave' ? (
                            <span class="badge text-bg-secondary">no Discord leave</span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          <code>{event.message_id}</code>
                        </td>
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
            <h2 class="h5">Squadron log history</h2>
            {props.logHistory === undefined ? null : props.logHistory.status === 'missing' ? (
              <p class="text-muted mb-0">
                Squadron logs cache has not been generated yet. Run{' '}
                <code>bun run harvest</code> in <code>tools/warthunder-logs-parser</code>.
              </p>
            ) : props.logHistory.status === 'error' ? (
              <ErrorAlert message={props.logHistory.message} />
            ) : props.logHistory.data.total === 0 ? (
              <p class="text-muted mb-0">
                No squadron log events are recorded for this member's linked War Thunder
                account(s).
              </p>
            ) : (
              <div>
                <p class="small text-muted">
                  Exact War Thunder UID matches only; applicant rejections are excluded as
                  affected-user matches.
                  {props.logHistory.data.total > props.logHistory.data.events.length
                    ? ` Showing latest ${props.logHistory.data.events.length} of ${props.logHistory.data.total} events.`
                    : ` ${props.logHistory.data.total} event(s).`}{' '}
                  {props.state.data.warthunder_accounts[0] === undefined ? null : (
                    <a
                      href={`/warthunder/logs?q=${encodeURIComponent(
                        props.state.data.warthunder_accounts[0].wt_id,
                      )}`}
                    >
                      View in squadron logs
                    </a>
                  )}
                </p>
                <div class="table-responsive">
                  <table class={tableClass}>
                    <thead>
                      <tr>
                        <th scope="col">Event at</th>
                        <th scope="col">Squadron</th>
                        <th scope="col">Event</th>
                        <th scope="col">Member role</th>
                        <th scope="col">Admin</th>
                        <th scope="col">Affected</th>
                        <th scope="col">Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {props.logHistory.data.events.map((event) => (
                        <tr>
                          <td class="small">{formatTimestamp(event.event_at)}</td>
                          <td>
                            <strong>{event.code}</strong>
                          </td>
                          <td>
                            <span class={`badge ${logEventBadge(event.event_type)}`}>
                              {logEventLabel(event.event_type)}
                            </span>
                          </td>
                          <td>
                            <span
                              class={`badge ${
                                event.member_role === 'both'
                                  ? 'text-bg-info'
                                  : event.member_role === 'admin'
                                    ? 'text-bg-primary'
                                    : 'text-bg-success'
                              }`}
                            >
                              {event.member_role}
                            </span>
                          </td>
                          <td class="small">
                            {event.admin_nickname === null
                              ? 'n/a'
                              : `${event.admin_nickname} (${event.admin_id ?? 'n/a'})`}
                          </td>
                          <td class="small">
                            {event.affected_nickname === null
                              ? 'n/a'
                              : `${event.affected_nickname} (${event.affected_id ?? 'n/a'})`}
                          </td>
                          <td class="small">
                            {event.old_role !== null || event.new_role !== null ? (
                              <div>
                                role: {event.old_role ?? 'n/a'} &rarr; {event.new_role ?? 'n/a'}
                              </div>
                            ) : null}
                            {event.comment === null ? null : <div>comment: {event.comment}</div>}
                            <div>{logDetailsText(event.details_json)}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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

    <p>
      <a class="btn btn-sm btn-outline-primary" href="/discord/messages">
        Review all Discord channel messages
      </a>
    </p>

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

const classificationBadgeClass: Record<DiscordMessageClassification, string> = {
  join: 'text-bg-success',
  leave: 'text-bg-danger',
  ban: 'text-bg-dark',
  kick: 'text-bg-primary',
  other: 'text-bg-secondary',
  unparsed: 'text-bg-warning',
}

export const DiscordMessagesPage: FC<{
  state: SourceResult<DiscordMessageSnapshot>
  counts: DiscordMessageCounts
  filteredCount: number
  page: number
  totalPages: number
  pageSize: number
  filters: DiscordMessageFilters
}> = (props) => {
  const buildHref = (pageNumber: number): string => {
    const params = new URLSearchParams()
    if (props.filters.query !== '') {
      params.set('q', props.filters.query)
    }
    if (props.filters.classification !== '') {
      params.set('kind', props.filters.classification)
    }
    if (props.filters.source !== '') {
      params.set('source', props.filters.source)
    }
    if (props.filters.actor !== '') {
      params.set('actor', props.filters.actor)
    }
    if (props.filters.channel !== '') {
      params.set('channel', props.filters.channel)
    }
    if (pageNumber > 1) {
      params.set('page', String(pageNumber))
    }
    const query = params.toString()
    return query === '' ? '/discord/messages' : `/discord/messages?${query}`
  }

  const startNumber =
    props.filteredCount === 0 ? 0 : (props.page - 1) * props.pageSize + 1
  const endNumber = Math.min(props.page * props.pageSize, props.filteredCount)
  const selectedChannelId =
    props.state.status === 'ok' ? props.state.data.meta?.channel_id : undefined

  return (
    <Layout title="Discord messages" active="discord-messages">
      <div class="mb-3">
        <h1 class="h3 mb-1">Discord membership messages</h1>
        <p class="text-muted mb-0">
          Raw cached messages from the Discord events channel, including legacy bot formats,
          default Discord join notices, chatter, and unparsed entries.
        </p>
      </div>

      {props.state.status === 'missing' ? (
        <MissingSource
          message="The Discord event cache has not been generated yet."
          location="tools/discord-parser"
          commands={['bun run harvest-events']}
        />
      ) : props.state.status === 'error' ? (
        <ErrorAlert message={props.state.message} />
      ) : (
        <div>
          <div class="card mb-3">
            <div class="card-body">
              <h2 class="h5 card-title">
                {props.state.data.meta?.channel_name ?? 'Discord events channel'}
              </h2>
              <p class="mb-2">
                <span class="badge text-bg-secondary">total {props.counts.total}</span>{' '}
                <span class="badge text-bg-success">join {props.counts.join}</span>{' '}
                <span class="badge text-bg-danger">leave {props.counts.leave}</span>{' '}
                <span class="badge text-bg-dark">ban {props.counts.ban}</span>{' '}
                <span class="badge text-bg-primary">kick {props.counts.kick}</span>{' '}
                <span class="badge text-bg-secondary">other {props.counts.other}</span>{' '}
                <span class="badge text-bg-warning">unparsed {props.counts.unparsed}</span>
              </p>
              <dl class="row mb-0 small">
                <dt class="col-sm-3">Guild</dt>
                <dd class="col-sm-9">
                  {props.state.data.meta?.guild_name ?? '—'}{' '}
                  {props.state.data.meta === null ? null : (
                    <code>{props.state.data.meta.guild_id}</code>
                  )}
                </dd>
                <dt class="col-sm-3">Channel ID</dt>
                <dd class="col-sm-9">
                  <code>{props.state.data.meta?.channel_id ?? '—'}</code>
                </dd>
                <dt class="col-sm-3">Last synced</dt>
                <dd class="col-sm-9">{formatTimestamp(props.state.data.meta?.last_synced_at ?? null)}</dd>
              </dl>
            </div>
          </div>

          <form class="card card-body mb-3" method="get" action="/discord/messages">
            <div class="row g-2 align-items-end">
              <div class="col-lg-3">
                <label class="form-label small" for="discord-message-channel">
                  Channel
                </label>
                <select class="form-select" id="discord-message-channel" name="channel">
                  {props.state.data.channels.map((channel) => (
                    <option
                      value={channel.channel_id}
                      selected={channel.channel_id === selectedChannelId}
                    >
                      {channel.channel_name ?? channel.channel_id}
                    </option>
                  ))}
                </select>
              </div>
              <div class="col-lg-3">
                <label class="form-label small" for="discord-message-q">
                  Search
                </label>
                <input
                  class="form-control"
                  id="discord-message-q"
                  type="search"
                  name="q"
                  value={props.filters.query}
                  placeholder="Username, Discord ID, content, or reason"
                />
              </div>
              <div class="col-sm-4 col-lg-2">
                <label class="form-label small" for="discord-message-kind">
                  Class
                </label>
                <select class="form-select" id="discord-message-kind" name="kind">
                  <option value="" selected={props.filters.classification === ''}>
                    all
                  </option>
                  <option value="join" selected={props.filters.classification === 'join'}>
                    join
                  </option>
                  <option value="leave" selected={props.filters.classification === 'leave'}>
                    leave
                  </option>
                  <option value="ban" selected={props.filters.classification === 'ban'}>
                    ban
                  </option>
                  <option value="kick" selected={props.filters.classification === 'kick'}>
                    kick
                  </option>
                  <option value="other" selected={props.filters.classification === 'other'}>
                    other
                  </option>
                  <option
                    value="unparsed"
                    selected={props.filters.classification === 'unparsed'}
                  >
                    unparsed
                  </option>
                </select>
              </div>
              <div class="col-sm-4 col-lg-2">
                <label class="form-label small" for="discord-message-source">
                  Format
                </label>
                <select class="form-select" id="discord-message-source" name="source">
                  <option value="" selected={props.filters.source === ''}>
                    all
                  </option>
                  <option value="discord_system" selected={props.filters.source === 'discord_system'}>
                    discord_system
                  </option>
                  <option value="carl_bot_plain" selected={props.filters.source === 'carl_bot_plain'}>
                    carl_bot_plain
                  </option>
                  <option
                    value="serverstats_embed"
                    selected={props.filters.source === 'serverstats_embed'}
                  >
                    serverstats_embed
                  </option>
                  <option value="carl_bot_embed" selected={props.filters.source === 'carl_bot_embed'}>
                    carl_bot_embed
                  </option>
                  <option
                    value="plac_apelowy_kick"
                    selected={props.filters.source === 'plac_apelowy_kick'}
                  >
                    plac_apelowy_kick
                  </option>
                </select>
              </div>
              <div class="col-sm-4 col-lg-1">
                <label class="form-label small" for="discord-message-actor">
                  Author
                </label>
                <select class="form-select" id="discord-message-actor" name="actor">
                  <option value="" selected={props.filters.actor === ''}>
                    all
                  </option>
                  <option value="human" selected={props.filters.actor === 'human'}>
                    human
                  </option>
                  <option value="bot" selected={props.filters.actor === 'bot'}>
                    bot
                  </option>
                </select>
              </div>
              <div class="col-lg-1 d-flex gap-2">
                <button class="btn btn-primary flex-grow-1" type="submit">
                  Filter
                </button>
                <a class="btn btn-outline-secondary" href="/discord/messages">
                  Clear
                </a>
              </div>
            </div>
          </form>

          <p class="text-muted small">
            Showing {startNumber}–{endNumber} of {props.filteredCount} matching message
            {props.filteredCount === 1 ? '' : 's'} ({props.counts.total} cached).
          </p>

          {props.state.data.messages.length === 0 ? (
            <p class="text-muted">No messages match these filters.</p>
          ) : (
            <>
              <div class="table-responsive">
                <table class={tableClass}>
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">Author</th>
                      <th scope="col">Class</th>
                      <th scope="col">Format</th>
                      <th scope="col">Type</th>
                      <th scope="col">Message / embed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.state.data.messages.map((message) => (
                      <tr>
                        <td class="small text-nowrap">
                          {formatTimestamp(message.message_at)}
                          <div class="text-muted">
                            <code>{message.message_id}</code>
                          </div>
                        </td>
                        <td class="small">
                          {message.author_global_name !== null
                            ? `${message.author_global_name} (@${message.author_username ?? '—'})`
                            : (message.author_username ?? '—')}
                          {message.author_is_bot ? (
                            <span class="badge text-bg-secondary ms-1">bot</span>
                          ) : null}
                          <div class="text-muted">
                            {message.author_id !== null ? (
                              <code>{message.author_id}</code>
                            ) : (
                              '—'
                            )}
                          </div>
                        </td>
                        <td>
                          <span class={`badge ${classificationBadgeClass[message.classification]}`}>
                            {message.classification}
                          </span>
                        </td>
                        <td class="small">
                          {message.source_format === null ? '—' : <code>{message.source_format}</code>}
                        </td>
                        <td class="small">{message.message_type}</td>
                        <td class="small text-break">
                          {message.content !== '' ? <div>{message.content}</div> : null}
                          {message.embeds.map((embed) => (
                            <div class="mt-1">
                              {embed.title !== null ? (
                                <div class="fw-semibold">{embed.title}</div>
                              ) : null}
                              {embed.description !== null ? (
                                <div class="text-muted">{embed.description}</div>
                              ) : null}
                            </div>
                          ))}
                          {message.unparsed_reason !== null ? (
                            <div class="text-danger mt-1">{message.unparsed_reason}</div>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {props.totalPages > 1 ? (
                <nav class="mt-3" aria-label="Discord message pages">
                  <ul class="pagination pagination-sm mb-0">
                    <li class={`page-item${props.page <= 1 ? ' disabled' : ''}`}>
                      {props.page <= 1 ? (
                        <span class="page-link">Previous</span>
                      ) : (
                        <a class="page-link" href={buildHref(props.page - 1)}>
                          Previous
                        </a>
                      )}
                    </li>
                    <li class="page-item disabled">
                      <span class="page-link">
                        Page {props.page} of {props.totalPages}
                      </span>
                    </li>
                    <li class={`page-item${props.page >= props.totalPages ? ' disabled' : ''}`}>
                      {props.page >= props.totalPages ? (
                        <span class="page-link">Next</span>
                      ) : (
                        <a class="page-link" href={buildHref(props.page + 1)}>
                          Next
                        </a>
                      )}
                    </li>
                  </ul>
                </nav>
              ) : null}
            </>
          )}
        </div>
      )}
    </Layout>
  )
}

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

function formatDecimal(value: number | null): string {
  if (value === null) {
    return 'n/a'
  }
  return String(value)
}

function formatSignedDecimal(value: number | null): string {
  if (value === null) {
    return 'n/a'
  }
  return value > 0 ? `+${value}` : String(value)
}

function formatSignedInteger(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

export const WarThunderStatusPage: FC<{
  state: SourceResult<WarthunderStatusSnapshot>
}> = (props) => {
  const squadronsByCode =
    props.state.status === 'ok'
      ? new Map(props.state.data.squadrons.map((squadron) => [squadron.squadron_id, squadron]))
      : new Map()

  return (
    <Layout title="War Thunder status monitor" active="warthunder-status">
      <div class="mb-3">
        <h1 class="h3 mb-1">War Thunder status monitor</h1>
        <p class="text-muted mb-0">
          Aligned 10-minute snapshots for 7BOW, 7BOWs, and 7BOWr: roster diffs, decimal personal
          ratings, activity, season, and leaderboard position.
        </p>
      </div>

      {props.state.status === 'missing' ? (
        <MissingSource
          message="The War Thunder status database has not been generated yet."
          location="tools/warthunder-status-parser"
          commands={['bun run poll', 'bun run monitor']}
        />
      ) : props.state.status === 'error' ? (
        <ErrorAlert message={props.state.message} />
      ) : (
        <div>
          <div class="card mb-3">
            <div class="card-body">
              <h2 class="h5 card-title">Latest poll</h2>
              {props.state.data.latestPoll === null ? (
                <p class="text-muted mb-0">No polls recorded yet.</p>
              ) : (
                <div>
                  <p class="mb-2">
                    <span
                      class={`badge ${props.state.data.latestPoll.ok === 1 ? 'text-bg-success' : 'text-bg-danger'}`}
                    >
                      {props.state.data.latestPoll.ok === 1 ? 'ok' : 'FAILED'}
                    </span>{' '}
                    <span class="badge text-bg-secondary">
                      poll #{props.state.data.latestPoll.id}
                    </span>{' '}
                    <span class="badge text-bg-secondary">
                      squadrons {props.state.data.latestPoll.squadrons_ok}
                    </span>{' '}
                    <span class="badge text-bg-secondary">
                      events {props.state.data.latestPoll.events_recorded}
                    </span>
                  </p>
                  <p class="mb-1 small">
                    Started {formatTimestamp(props.state.data.latestPoll.started_at)} &middot;
                    finished {formatTimestamp(props.state.data.latestPoll.finished_at)}
                  </p>
                  {props.state.data.latestPoll.error === null ? null : (
                    <p class="mb-0 small text-danger">{props.state.data.latestPoll.error}</p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div class="card mb-3">
            <div class="card-body">
              <h2 class="h5 card-title">Squadron snapshots</h2>
              {props.state.data.squadrons.length === 0 ? (
                <p class="text-muted mb-0">No squadron snapshots recorded yet.</p>
              ) : (
                <div class="table-responsive">
                  <table class={tableClass}>
                    <thead>
                      <tr>
                        <th scope="col">Squadron</th>
                        <th scope="col">Clan</th>
                        <th scope="col">Members</th>
                        <th scope="col">Rating</th>
                        <th scope="col">Activity</th>
                        <th scope="col">Rank</th>
                        <th scope="col">Battles/Wins</th>
                        <th scope="col">Season</th>
                        <th scope="col">Source</th>
                        <th scope="col">Fetched</th>
                      </tr>
                    </thead>
                    <tbody>
                      {props.state.data.squadrons.map((squadron) => (
                        <tr>
                          <td>
                            <strong>{squadron.code}</strong>{' '}
                            <code class="small">{squadron.squadron_id}</code>
                          </td>
                          <td>
                            [{squadron.tag}] {squadron.name}
                            <div class="small text-muted">{squadron.status ?? 'n/a'}</div>
                          </td>
                          <td>
                            {squadron.member_count}
                            {squadron.mlimit === null ? '' : `/${squadron.mlimit}`}
                          </td>
                          <td>{formatDecimal(squadron.rating)}</td>
                          <td>
                            {squadron.activity}
                            <div class="small text-muted">current {squadron.activity_current}</div>
                          </td>
                          <td>{squadron.leaderboard_pos ?? 'n/a'}</td>
                          <td>
                            {squadron.battles} / {squadron.wins}
                          </td>
                          <td>{squadron.season_id ?? 'n/a'}</td>
                          <td>
                            <span
                              class={`badge ${squadron.source === 'thunderapi' ? 'text-bg-primary' : 'text-bg-warning'}`}
                            >
                              {squadron.source}
                            </span>
                          </td>
                          <td class="small">{formatTimestamp(squadron.fetched_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div class="card mb-3">
            <div class="card-body">
              <h2 class="h5 card-title">Members ({props.state.data.members.length})</h2>
              {props.state.data.members.length === 0 ? (
                <p class="text-muted mb-0">No members recorded yet.</p>
              ) : (
                <div class="table-responsive">
                  <table class={tableClass}>
                    <thead>
                      <tr>
                        <th scope="col">Squadron</th>
                        <th scope="col">UID</th>
                        <th scope="col">Nickname</th>
                        <th scope="col">Role</th>
                        <th scope="col">Joined at</th>
                        <th scope="col">Personal rating</th>
                        <th scope="col">Activity</th>
                        <th scope="col">Current</th>
                      </tr>
                    </thead>
                    <tbody>
                      {props.state.data.members.map((member) => {
                        const squadron = squadronsByCode.get(member.squadron_id)
                        return (
                          <tr>
                            <td>{squadron?.code ?? member.squadron_id}</td>
                            <td>
                              <code>{member.uid ?? member.member_key}</code>
                            </td>
                            <td>{member.nickname}</td>
                            <td>{member.role ?? member.rank ?? 'n/a'}</td>
                            <td class="small">{formatTimestamp(member.joined_at)}</td>
                            <td>{formatDecimal(member.personal_rating)}</td>
                            <td>{member.activity}</td>
                            <td>{member.activity_current}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div class="card">
            <div class="card-body">
              <h2 class="h5 card-title">Recent status events</h2>
              {props.state.data.events.length === 0 ? (
                <p class="text-muted mb-0">No status events recorded yet.</p>
              ) : (
                <div class="table-responsive">
                  <table class={tableClass}>
                    <thead>
                      <tr>
                        <th scope="col">#</th>
                        <th scope="col">Detected</th>
                        <th scope="col">Squadron</th>
                        <th scope="col">Event</th>
                        <th scope="col">Member</th>
                        <th scope="col">Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {props.state.data.events.map((event) => (
                        <tr>
                          <td>{event.id}</td>
                          <td class="small">{formatTimestamp(event.detected_at)}</td>
                          <td>
                            {squadronsByCode.get(event.squadron_id)?.code ?? event.squadron_id}
                          </td>
                          <td>
                            <code>{event.event_type}</code>
                          </td>
                          <td>
                            {event.nickname ?? 'n/a'}
                            {event.uid === null ? null : (
                              <span class="small text-muted"> ({event.uid})</span>
                            )}
                          </td>
                          <td class="small text-break">
                            <code>{event.details_json}</code>
                          </td>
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
}

export const SqbPage: FC<{ state: SourceResult<SqbSnapshot> }> = (props) => {
  return (
    <Layout title="SQB battle tracker" active="sqb">
      <div class="mb-3">
        <h1 class="h3 mb-1">SQB battle tracker</h1>
        <p class="text-muted mb-0">
          Reconciled 7BOW squadron-battles events, per-battle placeholder records, member rating
          changes, and pending opponent transactions.
        </p>
      </div>

      {props.state.status === 'missing' ? (
        <MissingSource
          message="The SQB database has not been generated yet."
          location="tools/sqb-parser"
          commands={['bun run poll', 'bun run monitor']}
        />
      ) : props.state.status === 'error' ? (
        <ErrorAlert message={props.state.message} />
      ) : (
        <SqbContent data={props.state.data} />
      )}
    </Layout>
  )
}

const SqbContent: FC<{ data: SqbSnapshot }> = (props) => {
  const data = props.data
  const membersByEvent = new Map<number, typeof data.eventMembers>()
  for (const member of data.eventMembers) {
    const list = membersByEvent.get(member.event_id) ?? []
    list.push(member)
    membersByEvent.set(member.event_id, list)
  }
  const transactionsByEvent = new Map<number, typeof data.eventTransactions>()
  for (const transaction of data.eventTransactions) {
    const list = transactionsByEvent.get(transaction.event_id) ?? []
    list.push(transaction)
    transactionsByEvent.set(transaction.event_id, list)
  }

  return (
    <div>
      <div class="card mb-3">
        <div class="card-body">
          <h2 class="h5 card-title">Latest state</h2>
          {data.latestPoll === null ? (
            <p class="text-muted mb-0">No polls recorded yet.</p>
          ) : (
            <p class="mb-2">
              <span
                class={`badge ${data.latestPoll.ok === 1 ? 'text-bg-success' : 'text-bg-danger'}`}
              >
                {data.latestPoll.ok === 1 ? 'ok' : 'FAILED'}
              </span>{' '}
              <span class="badge text-bg-secondary">poll #{data.latestPoll.id}</span>{' '}
              {data.latestPoll.source === null ? null : (
                <span class="badge text-bg-primary">source {data.latestPoll.source}</span>
              )}{' '}
              <span class="badge text-bg-secondary">events {data.totalEvents}</span>{' '}
              <span class="badge text-bg-secondary">battles {data.totalBattles}</span>{' '}
              <span class="badge text-bg-warning">
                pending tx {data.pendingTransactionCount}
              </span>
            </p>
          )}
          <div class="row g-3 small">
            <div class="col-md-3">
              <strong>7BOW clan state</strong>
              <div>
                {data.clanState === null
                  ? 'missing'
                  : `rating ${formatDecimal(data.clanState.rating)} (${data.clanState.source})`}
              </div>
              {data.clanState === null ? null : (
                <div class="text-muted">{formatTimestamp(data.clanState.last_seen_at)}</div>
              )}
            </div>
            <div class="col-md-3">
              <strong>7BOW leaderboard</strong>
              <div>
                {data.target === null
                  ? 'missing'
                  : `pos ${data.target.pos}, rating ${formatDecimal(data.target.rating)}`}
              </div>
              {data.target === null ? null : (
                <div class="text-muted">
                  {data.target.battles} battles, {data.target.wins} wins, {data.memberCount} members
                </div>
              )}
            </div>
            <div class="col-md-3">
              <strong>Pending observations</strong>
              <div>
                clan {data.pendingClanObservations}, leaderboard{' '}
                {data.pendingLeaderboardObservations}
              </div>
              {data.latestPoll === null ? null : (
                <div class="text-muted">{formatTimestamp(data.latestPoll.finished_at)}</div>
              )}
            </div>
            <div class="col-md-3">
              <strong>Player submissions</strong>
              <div>
                sessions {data.sessionSubmissionCount}, point changes {data.pointChangeCount}
              </div>
              <div class="text-muted">read-only stub; no auth/write yet</div>
            </div>
          </div>
          {data.latestPoll?.error === null || data.latestPoll === null ? null : (
            <p class="mb-0 mt-2 small text-danger">{data.latestPoll.error}</p>
          )}
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-body">
          <h2 class="h5 card-title">Recent events ({data.events.length})</h2>
          {data.events.length === 0 ? (
            <p class="text-muted mb-0">No SQB events recorded yet.</p>
          ) : (
            data.events.map((event) => {
              const members = membersByEvent.get(event.id) ?? []
              const transactions = transactionsByEvent.get(event.id) ?? []
              return (
                <div class="border rounded p-3 mb-3 bg-light" key={event.id}>
                  <div class="d-flex flex-wrap gap-2 align-items-center mb-2">
                    <strong>Event #{event.id}</strong>
                    <span class="badge text-bg-primary">{event.event_type}</span>
                    <span class="badge text-bg-secondary">source {event.source}</span>
                    <span class="badge text-bg-secondary">{event.provenance}</span>
                    <span class="badge text-bg-secondary">{event.confidence}</span>
                    <span class="small text-muted">{formatTimestamp(event.detected_at)}</span>
                  </div>
                  <p class="mb-2 small">
                    Rating {formatDecimal(event.rating_before)} &rarr;{' '}
                    {formatDecimal(event.rating_after)} ({formatSignedDecimal(event.rating_delta)});
                    battles {formatSignedInteger(event.battles_delta)}, wins{' '}
                    {formatSignedInteger(event.wins_delta)}, losses{' '}
                    {formatSignedInteger(event.losses_delta)}; pos{' '}
                    {event.leaderboard_pos_before ?? 'n/a'} &rarr;{' '}
                    {event.leaderboard_pos_after ?? 'n/a'}
                  </p>
                  {members.length === 0 ? null : (
                    <div class="table-responsive mb-2">
                      <table class={tableClass}>
                        <thead>
                          <tr>
                            <th scope="col">Member</th>
                            <th scope="col">Rating</th>
                            <th scope="col">Delta</th>
                            <th scope="col">Flags</th>
                          </tr>
                        </thead>
                        <tbody>
                          {members.map((member) => {
                            const flags: string[] = []
                            if (member.participated === 1) flags.push('participated')
                            if (member.is_roster_join === 1) flags.push('joined')
                            if (member.is_roster_leave === 1) flags.push('left')
                            if (member.role_changed === 1) flags.push('role')
                            if (member.joined_at_changed === 1) flags.push('joined date')
                            return (
                              <tr>
                                <td>{member.username}</td>
                                <td>
                                  {formatDecimal(member.rating_before)} &rarr;{' '}
                                  {formatDecimal(member.rating_after)}
                                </td>
                                <td>{formatSignedDecimal(member.rating_delta)}</td>
                                <td>{flags.length === 0 ? 'n/a' : flags.join(', ')}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {transactions.length === 0 ? null : (
                    <ul class="small mb-0">
                      {transactions.map((transaction) => (
                        <li>
                          <code>{transaction.transaction_id}</code>{' '}
                          {transaction.opponent_name === null ? (
                            <span class="text-muted">
                              pending
                              {transaction.resolution_note === null
                                ? ''
                                : ` (${transaction.resolution_note})`}
                            </span>
                          ) : (
                            <span>
                              [{transaction.opponent_tag ?? ''}] {transaction.opponent_name} via{' '}
                              {transaction.resolution_method ?? 'unknown'}
                              {transaction.opponent_rating_delta === null
                                ? ''
                                : ` (${formatSignedDecimal(transaction.opponent_rating_delta)})`}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-body">
          <h2 class="h5 card-title">Per-battle placeholders ({data.battles.length})</h2>
          <p class="small text-muted">
            One row per detected battle. Batched windows leave result, per-battle rating delta, and
            opponent unknown rather than inventing splits.
          </p>
          {data.battles.length === 0 ? (
            <p class="text-muted mb-0">No per-battle placeholder records yet.</p>
          ) : (
            <div class="table-responsive">
              <table class={tableClass}>
                <thead>
                  <tr>
                    <th scope="col">Battle</th>
                    <th scope="col">Event</th>
                    <th scope="col">Index</th>
                    <th scope="col">Detected</th>
                    <th scope="col">Result</th>
                    <th scope="col">Rating delta</th>
                    <th scope="col">Opponent</th>
                    <th scope="col">Provenance / confidence</th>
                    <th scope="col">Replay / submission</th>
                  </tr>
                </thead>
                <tbody>
                  {data.battles.map((battle) => (
                    <tr>
                      <td>{battle.id}</td>
                      <td>#{battle.event_id}</td>
                      <td>{battle.battle_index}</td>
                      <td class="small">{formatTimestamp(battle.detected_at)}</td>
                      <td>{battle.result ?? 'unknown'}</td>
                      <td>
                        {battle.rating_delta === null
                          ? 'unknown'
                          : formatSignedDecimal(battle.rating_delta)}
                      </td>
                      <td>
                        {battle.opponent_name === null
                          ? 'unknown'
                          : `[${battle.opponent_tag ?? ''}] ${battle.opponent_name}`}
                      </td>
                      <td class="small">
                        {battle.source} / {battle.provenance} / {battle.confidence}
                      </td>
                      <td class="small">
                        {battle.replay_session_id ?? 'n/a'}
                        {battle.submission_status === null
                          ? ''
                          : ` (${battle.submission_status})`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-body">
          <h2 class="h5 card-title">
            Pending opponent transactions ({data.pendingTransactionCount})
          </h2>
          {data.pendingTransactions.length === 0 ? (
            <p class="text-muted mb-0">No pending opponent transactions.</p>
          ) : (
            <div class="table-responsive">
              <table class={tableClass}>
                <thead>
                  <tr>
                    <th scope="col">Scope</th>
                    <th scope="col">Event / observation</th>
                    <th scope="col">Transaction ID</th>
                    <th scope="col">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pendingTransactions.map((transaction) => (
                    <tr>
                      <td>
                        <code>{transaction.scope}</code>
                      </td>
                      <td>
                        {transaction.event_id !== null
                          ? `event #${transaction.event_id}`
                          : `observation #${transaction.observation_id ?? 'n/a'}`}
                      </td>
                      <td>
                        <code>{transaction.transaction_id}</code>
                      </td>
                      <td>{transaction.resolution_note ?? 'n/a'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div class="card">
        <div class="card-body">
          <h2 class="h5 card-title">Player submissions (stub)</h2>
          <div class="alert alert-warning small mb-2">
            Read-only view. Discord auth, write endpoints, and validation are not implemented yet.
            Planned session-ID and point-change fields are documented by running{' '}
            <code>bun run panel-stub</code> in <code>tools/sqb-parser</code>.
          </div>
          {data.sessionSubmissions.length === 0 ? (
            <p class="text-muted mb-0">No session submissions recorded.</p>
          ) : (
            <div class="table-responsive">
              <table class={tableClass}>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Submitted</th>
                    <th scope="col">Submitter</th>
                    <th scope="col">Replay session ID</th>
                    <th scope="col">Map</th>
                    <th scope="col">Opponent</th>
                    <th scope="col">Result</th>
                    <th scope="col">Validation</th>
                    <th scope="col">Matched</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sessionSubmissions.map((submission) => (
                    <tr>
                      <td>{submission.id}</td>
                      <td class="small">{formatTimestamp(submission.submitted_at)}</td>
                      <td>
                        <code>{submission.submitter_discord_id}</code>
                      </td>
                      <td>
                        <code>{submission.replay_session_id}</code>
                      </td>
                      <td>{submission.map ?? 'n/a'}</td>
                      <td>{submission.opponent ?? 'n/a'}</td>
                      <td>{submission.result ?? 'n/a'}</td>
                      <td>
                        <code>{submission.validation_status}</code>
                      </td>
                      <td class="small">
                        {submission.matched_event_id === null
                          ? 'unmatched'
                          : `event #${submission.matched_event_id}`}
                        {submission.matched_battle_id === null
                          ? ''
                          : ` / battle #${submission.matched_battle_id}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const logEventBadgeClass: Record<string, string> = {
  member_left: 'text-bg-warning',
  member_kicked: 'text-bg-danger',
  member_accepted: 'text-bg-success',
  role_changed: 'text-bg-primary',
  applicant_rejected: 'text-bg-dark',
  info_changed: 'text-bg-secondary',
  clan_created: 'text-bg-info',
  other: 'text-bg-light',
}

const logEventLabels: Record<string, string> = {
  member_left: 'Member left',
  member_kicked: 'Member kicked',
  member_accepted: 'Member accepted',
  role_changed: 'Role changed',
  applicant_rejected: 'Applicant rejected',
  info_changed: 'Squadron info changed',
  clan_created: 'Squadron created',
  other: 'Other',
}

function logEventLabel(eventType: string): string {
  return logEventLabels[eventType] ?? eventType
}

function logEventBadge(eventType: string): string {
  return logEventBadgeClass[eventType] ?? 'text-bg-light'
}

function logDetailsText(detailsJson: string): string {
  if (detailsJson === '{}' || detailsJson === '') {
    return 'n/a'
  }
  try {
    const parsed: unknown = JSON.parse(detailsJson)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return detailsJson
    }
    return Object.entries(parsed as Record<string, unknown>)
      .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
      .join(', ')
  } catch {
    return detailsJson
  }
}

export const WarthunderLogsPage: FC<{
  state: SourceResult<WarthunderLogsSnapshot>
  logs: WarthunderLogRecord[]
  counts: WarthunderLogCounts
  matchCounts: WarthunderLogMatchCounts
  filteredCount: number
  page: number
  totalPages: number
  pageSize: number
  filters: WarthunderLogFilters
  memberByWtId: ReadonlyMap<string, WarthunderLogMember>
  memberMatchNotice: string | null
}> = (props) => {
  const buildHref = (pageNumber: number): string => {
    const params = new URLSearchParams()
    if (props.filters.query !== '') params.set('q', props.filters.query)
    if (props.filters.clan !== '') params.set('clan', props.filters.clan)
    if (props.filters.type !== '') params.set('type', props.filters.type)
    if (props.filters.match !== '') params.set('match', props.filters.match)
    if (pageNumber > 1) params.set('page', String(pageNumber))
    const query = params.toString()
    return query === '' ? '/warthunder/logs' : `/warthunder/logs?${query}`
  }
  const startNumber = props.filteredCount === 0 ? 0 : (props.page - 1) * props.pageSize + 1
  const endNumber = Math.min(props.page * props.pageSize, props.filteredCount)

  return (
    <Layout title="War Thunder squadron logs" active="warthunder-logs">
      <div class="mb-3">
        <h1 class="h3 mb-1">War Thunder squadron logs</h1>
        <p class="text-muted mb-2">
          ThunderAPI squadron log snapshots for 7BOW, 7BOWs, and 7BOWr, focused on
          kick/leave, accepted members, and role changes. Read-only.
        </p>
        <a class="btn btn-sm btn-outline-primary" href="/warthunder/log-identities">
          Browse WT log identities
        </a>
      </div>

      {props.state.status === 'missing' ? (
        <MissingSource
          message="The War Thunder logs cache has not been generated yet."
          location="tools/warthunder-logs-parser"
          commands={['bun run harvest']}
        />
      ) : props.state.status === 'error' ? (
        <ErrorAlert message={props.state.message} />
      ) : (
        <div>
          <div class="card mb-3">
            <div class="card-body">
              <h2 class="h5 card-title">Latest harvest</h2>
              {props.state.data.latestRun === null ? (
                <p class="text-muted mb-0">No harvests recorded yet.</p>
              ) : (
                <div>
                  <p class="mb-2">
                    <span
                      class={`badge ${props.state.data.latestRun.ok === 1 ? 'text-bg-success' : 'text-bg-danger'}`}
                    >
                      {props.state.data.latestRun.ok === 1 ? 'ok' : 'FAILED'}
                    </span>{' '}
                    <span class="badge text-bg-secondary">
                      harvest #{props.state.data.latestRun.id}
                    </span>{' '}
                    <span class="badge text-bg-secondary">
                      logs {props.state.data.latestRun.total_logs}
                    </span>
                  </p>
                  <p class="mb-1 small">
                    Started {formatTimestamp(props.state.data.latestRun.started_at)} &middot;
                    finished {formatTimestamp(props.state.data.latestRun.finished_at)}
                  </p>
                  {props.state.data.latestRun.warnings.length > 0 ? (
                    <ul class="small mb-0">
                      {props.state.data.latestRun.warnings.map((warning) => (
                        <li>{warning}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          <div class="card mb-3">
            <div class="card-body">
              <h2 class="h5 card-title">Squadron coverage</h2>
              <p class="small text-muted">
                ThunderAPI only exposes member kick/leave/accept/role logs when the request uses a
                token for an account in that squadron. Without a member token the API returns only
                squadron info/create logs (<code>info_only</code>).
              </p>
              <div class="table-responsive">
                <table class={tableClass}>
                  <thead>
                    <tr>
                      <th scope="col">Squadron</th>
                      <th scope="col">Fetch</th>
                      <th scope="col">Auth coverage</th>
                      <th scope="col">Pages</th>
                      <th scope="col">Logs</th>
                      <th scope="col">Newest</th>
                      <th scope="col">Oldest</th>
                      <th scope="col">Stop</th>
                      <th scope="col">Action counts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.state.data.squadrons.map((squadron) => (
                      <tr>
                        <td>
                          <strong>{squadron.code}</strong>{' '}
                          <code class="small">{squadron.clan_id}</code>
                        </td>
                        <td>
                          <span
                            class={`badge ${squadron.fetch_status === 'ok' ? 'text-bg-success' : squadron.fetch_status === 'partial' ? 'text-bg-warning' : 'text-bg-danger'}`}
                          >
                            {squadron.fetch_status}
                          </span>
                        </td>
                        <td>
                          <span
                            class={`badge ${squadron.auth_mode === 'member_token' ? 'text-bg-primary' : 'text-bg-warning'}`}
                          >
                            {squadron.auth_mode}
                          </span>
                          {squadron.warning === null ? null : (
                            <div class="small text-muted">{squadron.warning}</div>
                          )}
                          {squadron.error === null ? null : (
                            <div class="small text-danger">{squadron.error}</div>
                          )}
                        </td>
                        <td>{squadron.pages_fetched}</td>
                        <td>{squadron.logs_fetched}</td>
                        <td class="small">{formatTimestamp(squadron.newest_at)}</td>
                        <td class="small">{formatTimestamp(squadron.oldest_at)}</td>
                        <td class="small">{squadron.stop_reason ?? 'n/a'}</td>
                        <td class="small">
                          {Object.entries(squadron.action_counts).length === 0
                            ? 'n/a'
                            : Object.entries(squadron.action_counts)
                                .map(([type, count]) => `${type}=${count}`)
                                .join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div class="card mb-3">
            <div class="card-body">
              <h2 class="h5 card-title">Stored logs</h2>
              {props.memberMatchNotice === null ? null : (
                <div class="alert alert-secondary small py-2">{props.memberMatchNotice}</div>
              )}
              <p class="mb-2">
                <span class="badge text-bg-secondary">total {props.counts.total}</span>{' '}
                <span class="badge text-bg-warning">left {props.counts.member_left}</span>{' '}
                <span class="badge text-bg-danger">kicked {props.counts.member_kicked}</span>{' '}
                <span class="badge text-bg-success">accepted {props.counts.member_accepted}</span>{' '}
                <span class="badge text-bg-primary">role {props.counts.role_changed}</span>{' '}
                <span class="badge text-bg-dark">rejected {props.counts.applicant_rejected}</span>{' '}
                <span class="badge text-bg-secondary">info {props.counts.info_changed}</span>{' '}
                <span class="badge text-bg-info">created {props.counts.clan_created}</span>{' '}
                <span class="badge text-bg-light">other {props.counts.other}</span>
              </p>
              <p class="mb-2">
                <span class="badge text-bg-success">
                  matched (admin or affected) {props.matchCounts.matched_events}
                </span>{' '}
                <span class="badge text-bg-info">
                  affected UID matched {props.matchCounts.affected_matched_events}
                </span>{' '}
                <span class="badge text-bg-secondary">
                  unmatched {props.matchCounts.unmatched_events}
                </span>{' '}
                <span class="badge text-bg-dark">
                  applicant rejected (not matched) {props.matchCounts.applicant_rejected}
                </span>{' '}
                <span class="small text-muted">
                  matching uses exact War Thunder UID links only
                </span>
              </p>
              <form class="row g-2 align-items-end" method="get" action="/warthunder/logs">
                <div class="col-sm-3 col-lg-2">
                  <label class="form-label small" for="wt-log-clan">
                    Squadron
                  </label>
                  <select class="form-select" id="wt-log-clan" name="clan">
                    <option value="" selected={props.filters.clan === ''}>
                      all
                    </option>
                    <option value="7BOW" selected={props.filters.clan === '7BOW'}>
                      7BOW
                    </option>
                    <option value="7BOWs" selected={props.filters.clan === '7BOWs'}>
                      7BOWs
                    </option>
                    <option value="7BOWr" selected={props.filters.clan === '7BOWr'}>
                      7BOWr
                    </option>
                  </select>
                </div>
                <div class="col-sm-4 col-lg-2">
                  <label class="form-label small" for="wt-log-type">
                    Event type
                  </label>
                  <select class="form-select" id="wt-log-type" name="type">
                    <option value="" selected={props.filters.type === ''}>
                      all
                    </option>
                    <option
                      value="kick_or_leave"
                      selected={props.filters.type === 'kick_or_leave'}
                    >
                      kick / leave (both)
                    </option>
                    <option
                      value="member_kicked"
                      selected={props.filters.type === 'member_kicked'}
                    >
                      member kicked
                    </option>
                    <option value="member_left" selected={props.filters.type === 'member_left'}>
                      member left
                    </option>
                    <option
                      value="member_accepted"
                      selected={props.filters.type === 'member_accepted'}
                    >
                      member accepted
                    </option>
                    <option
                      value="role_changed"
                      selected={props.filters.type === 'role_changed'}
                    >
                      role changed
                    </option>
                    <option
                      value="applicant_rejected"
                      selected={props.filters.type === 'applicant_rejected'}
                    >
                      applicant rejected
                    </option>
                    <option
                      value="info_changed"
                      selected={props.filters.type === 'info_changed'}
                    >
                      squadron info changed
                    </option>
                    <option
                      value="clan_created"
                      selected={props.filters.type === 'clan_created'}
                    >
                      squadron created
                    </option>
                    <option value="other" selected={props.filters.type === 'other'}>
                      other
                    </option>
                  </select>
                </div>
                <div class="col-sm-4 col-lg-2">
                  <label class="form-label small" for="wt-log-match">
                    Member match
                  </label>
                  <select class="form-select" id="wt-log-match" name="match">
                    <option value="" selected={props.filters.match === ''}>
                      all
                    </option>
                    <option value="matched" selected={props.filters.match === 'matched'}>
                      matched to member
                    </option>
                    <option value="unmatched" selected={props.filters.match === 'unmatched'}>
                      unmatched
                    </option>
                  </select>
                </div>
                <div class="col-sm-5 col-lg-4">
                  <label class="form-label small" for="wt-log-q">
                    Search
                  </label>
                  <input
                    class="form-control"
                    id="wt-log-q"
                    type="search"
                    name="q"
                    value={props.filters.query}
                    placeholder="Nickname, UID, role, reason, action"
                  />
                </div>
                <div class="col-lg-2 d-flex gap-2">
                  <button class="btn btn-primary" type="submit">
                    Filter
                  </button>
                  <a class="btn btn-outline-secondary" href="/warthunder/logs">
                    Reset
                  </a>
                </div>
              </form>
            </div>
          </div>

          <div class="card">
            <div class="card-body">
              <p class="small text-muted">
                Showing {startNumber}&ndash;{endNumber} of {props.filteredCount} matching log(s)
              </p>
              {props.logs.length === 0 ? (
                <p class="text-muted mb-0">
                  {props.counts.total === 0
                    ? 'No logs recorded yet.'
                    : 'No logs match these filters.'}
                </p>
              ) : (
                <div class="table-responsive">
                  <table class={tableClass}>
                    <thead>
                      <tr>
                        <th scope="col">Time</th>
                        <th scope="col">Squadron</th>
                        <th scope="col">Action</th>
                        <th scope="col">Admin</th>
                        <th scope="col">Affected</th>
                        <th scope="col">Details</th>
                        <th scope="col">Raw</th>
                      </tr>
                    </thead>
                    <tbody>
                      {props.logs.map((log) => {
                        const adminMember = warthunderLogAdminMember(log, props.memberByWtId)
                        const affectedMember =
                          log.event_type === 'applicant_rejected'
                            ? null
                            : warthunderLogAffectedMember(log, props.memberByWtId)
                        return (
                        <tr>
                          <td class="small">{formatTimestamp(log.event_at)}</td>
                          <td>
                            <strong>{log.code}</strong>
                          </td>
                          <td>
                            <span class={`badge ${logEventBadge(log.event_type)}`}>
                              {logEventLabel(log.event_type)}
                            </span>
                            <div class="small text-muted">
                              {log.action_detail} ({log.action_value})
                            </div>
                          </td>
                          <td>
                            {adminMember !== null ? (
                              <span>
                                <a href={`/members/${adminMember.member_id}`}>
                                  #{adminMember.member_id} {adminMember.nickname}
                                </a>
                                {adminMember.is_former ? (
                                  <span class="badge text-bg-secondary ms-1">former</span>
                                ) : null}
                                <div class="small text-muted">
                                  WT {log.admin_nickname ?? 'n/a'}{' '}
                                  <code>{log.admin_id ?? ''}</code>
                                </div>
                              </span>
                            ) : log.admin_nickname === null ? (
                              <span class="text-muted">n/a</span>
                            ) : (
                              <span>
                                {log.admin_nickname}{' '}
                                <code class="small">{log.admin_id ?? ''}</code>
                              </span>
                            )}
                          </td>
                          <td>
                            {log.event_type === 'applicant_rejected' ? (
                              <span>
                                <span class="badge text-bg-dark me-1">applicant</span>
                                {log.affected_nickname ?? 'n/a'}{' '}
                                <code class="small">{log.affected_id ?? ''}</code>
                                <div class="small text-muted">not a member; never matched</div>
                              </span>
                            ) : affectedMember !== null ? (
                              <span>
                                <a href={`/members/${affectedMember.member_id}`}>
                                  #{affectedMember.member_id} {affectedMember.nickname}
                                </a>
                                {affectedMember.is_former ? (
                                  <span class="badge text-bg-secondary ms-1">former</span>
                                ) : null}
                                <div class="small text-muted">
                                  WT {log.affected_nickname ?? 'n/a'}{' '}
                                  <code>{log.affected_id ?? ''}</code>
                                </div>
                              </span>
                            ) : log.affected_nickname === null ? (
                              <span class="text-muted">n/a</span>
                            ) : (
                              <span>
                                {log.affected_nickname}{' '}
                                <code class="small">{log.affected_id ?? ''}</code>
                                <div class="small text-muted">not in member database</div>
                              </span>
                            )}
                          </td>
                          <td class="small">
                            {log.old_role !== null || log.new_role !== null ? (
                              <div>
                                role: {log.old_role ?? 'n/a'} &rarr; {log.new_role ?? 'n/a'}
                              </div>
                            ) : null}
                            {log.comment === null ? null : <div>comment: {log.comment}</div>}
                            <div>{logDetailsText(log.details_json)}</div>
                          </td>
                          <td class="small">
                            <details>
                              <summary>raw JSON</summary>
                              <pre class="mb-0 small text-break">{log.raw_json}</pre>
                            </details>
                          </td>
                        </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {props.totalPages > 1 ? (
                <nav class="mt-3" aria-label="Log pages">
                  <ul class="pagination pagination-sm mb-0">
                    <li class={`page-item${props.page <= 1 ? ' disabled' : ''}`}>
                      <a class="page-link" href={buildHref(Math.max(1, props.page - 1))}>
                        Previous
                      </a>
                    </li>
                    <li class="page-item disabled">
                      <span class="page-link">
                        Page {props.page} of {props.totalPages}
                      </span>
                    </li>
                    <li class={`page-item${props.page >= props.totalPages ? ' disabled' : ''}`}>
                      <a
                        class="page-link"
                        href={buildHref(Math.min(props.totalPages, props.page + 1))}
                      >
                        Next
                      </a>
                    </li>
                  </ul>
                </nav>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}

function identityActionText(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return value
    }
    return Object.entries(parsed as Record<string, unknown>)
      .map(([key, count]) => `${key}=${String(count)}`)
      .join(', ')
  } catch {
    return value
  }
}

function identityClansText(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) {
      return value
    }
    return parsed.map((item) => String(item)).join(', ')
  } catch {
    return value
  }
}

export const WarthunderLogIdentitiesPage: FC<{
  state: SourceResult<WarthunderLogIdentity[]>
  identities: WarthunderLogIdentity[]
  counts: WarthunderLogIdentityCounts
  filteredCount: number
  page: number
  totalPages: number
  pageSize: number
  filters: WarthunderLogIdentityFilters
  memberByWtId: ReadonlyMap<string, WarthunderLogMember>
  memberMatchNotice: string | null
}> = (props) => {
  const buildHref = (pageNumber: number): string => {
    const params = new URLSearchParams()
    if (props.filters.query !== '') params.set('q', props.filters.query)
    if (props.filters.clan !== '') params.set('clan', props.filters.clan)
    if (props.filters.match !== '') params.set('match', props.filters.match)
    if (pageNumber > 1) params.set('page', String(pageNumber))
    const query = params.toString()
    return query === '' ? '/warthunder/log-identities' : `/warthunder/log-identities?${query}`
  }
  const startNumber = props.filteredCount === 0 ? 0 : (props.page - 1) * props.pageSize + 1
  const endNumber = Math.min(props.page * props.pageSize, props.filteredCount)

  return (
    <Layout title="War Thunder log identities" active="warthunder-logs">
      <div class="mb-3">
        <h1 class="h3 mb-1">War Thunder log identities</h1>
        <p class="text-muted mb-2">
          WT-only identities observed on non-rejection squadron log events. Applicant rejections
          are excluded and no nickname history is tracked. Read-only.
        </p>
        <a class="btn btn-sm btn-outline-primary" href="/warthunder/logs">
          Back to squadron logs
        </a>
      </div>

      {props.state.status === 'missing' ? (
        <MissingSource
          message="The War Thunder logs cache has not been generated yet."
          location="tools/warthunder-logs-parser"
          commands={['bun run harvest']}
        />
      ) : props.state.status === 'error' ? (
        <ErrorAlert message={props.state.message} />
      ) : (
        <div>
          {props.memberMatchNotice === null ? null : (
            <div class="alert alert-secondary small py-2">{props.memberMatchNotice}</div>
          )}
          <div class="card mb-3">
            <div class="card-body">
              <p class="mb-2">
                <span class="badge text-bg-secondary">total {props.counts.total}</span>{' '}
                <span class="badge text-bg-success">matched {props.counts.matched}</span>{' '}
                <span class="badge text-bg-warning">unmatched {props.counts.unmatched}</span>{' '}
                <span class="small text-muted">
                  member links use exact War Thunder UID matching only
                </span>
              </p>
              <form class="row g-2 align-items-end" method="get" action="/warthunder/log-identities">
                <div class="col-sm-3 col-lg-2">
                  <label class="form-label small" for="wt-identity-clan">
                    Squadron
                  </label>
                  <select class="form-select" id="wt-identity-clan" name="clan">
                    <option value="" selected={props.filters.clan === ''}>
                      all
                    </option>
                    <option value="7BOW" selected={props.filters.clan === '7BOW'}>
                      7BOW
                    </option>
                    <option value="7BOWs" selected={props.filters.clan === '7BOWs'}>
                      7BOWs
                    </option>
                    <option value="7BOWr" selected={props.filters.clan === '7BOWr'}>
                      7BOWr
                    </option>
                  </select>
                </div>
                <div class="col-sm-4 col-lg-2">
                  <label class="form-label small" for="wt-identity-match">
                    Member match
                  </label>
                  <select class="form-select" id="wt-identity-match" name="match">
                    <option value="" selected={props.filters.match === ''}>
                      all
                    </option>
                    <option value="matched" selected={props.filters.match === 'matched'}>
                      matched
                    </option>
                    <option value="unmatched" selected={props.filters.match === 'unmatched'}>
                      unmatched
                    </option>
                  </select>
                </div>
                <div class="col-sm-5 col-lg-6">
                  <label class="form-label small" for="wt-identity-q">
                    Search
                  </label>
                  <input
                    class="form-control"
                    id="wt-identity-q"
                    type="search"
                    name="q"
                    value={props.filters.query}
                    placeholder="WT UID, latest nickname, member, action"
                  />
                </div>
                <div class="col-lg-2 d-flex gap-2">
                  <button class="btn btn-primary" type="submit">
                    Filter
                  </button>
                  <a class="btn btn-outline-secondary" href="/warthunder/log-identities">
                    Reset
                  </a>
                </div>
              </form>
            </div>
          </div>

          <div class="card">
            <div class="card-body">
              <p class="small text-muted">
                Showing {startNumber}&ndash;{endNumber} of {props.filteredCount} matching
                identit{props.filteredCount === 1 ? 'y' : 'ies'}
              </p>
              {props.identities.length === 0 ? (
                <p class="text-muted mb-0">
                  {props.counts.total === 0
                    ? 'No WT log identities recorded yet.'
                    : 'No identities match these filters.'}
                </p>
              ) : (
                <div class="table-responsive">
                  <table class={tableClass}>
                    <thead>
                      <tr>
                        <th scope="col">WT UID</th>
                        <th scope="col">Latest nickname</th>
                        <th scope="col">Member</th>
                        <th scope="col">Events</th>
                        <th scope="col">Action counts</th>
                        <th scope="col">Squadrons</th>
                        <th scope="col">First seen</th>
                        <th scope="col">Last seen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {props.identities.map((identity) => {
                        const member = props.memberByWtId.get(identity.wt_id) ?? null
                        return (
                          <tr>
                            <td>
                              <code>{identity.wt_id}</code>
                            </td>
                            <td>
                              {identity.latest_nickname ?? 'n/a'}
                              {identity.latest_nickname_at === null ? null : (
                                <div class="small text-muted">
                                  {formatTimestamp(identity.latest_nickname_at)}
                                </div>
                              )}
                            </td>
                            <td>
                              {member === null ? (
                                <span>
                                  <span class="badge text-bg-warning me-1">unmatched</span>
                                  <span class="small text-muted">not in member database</span>
                                </span>
                              ) : (
                                <span>
                                  <a href={`/members/${member.member_id}`}>
                                    #{member.member_id} {member.nickname}
                                  </a>
                                  {member.is_former ? (
                                    <span class="badge text-bg-secondary ms-1">former</span>
                                  ) : null}
                                </span>
                              )}
                            </td>
                            <td>{identity.event_count}</td>
                            <td class="small">{identityActionText(identity.action_counts_json)}</td>
                            <td class="small">{identityClansText(identity.clans_json)}</td>
                            <td class="small">{formatTimestamp(identity.first_seen_at)}</td>
                            <td class="small">{formatTimestamp(identity.last_seen_at)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {props.totalPages > 1 ? (
                <nav class="mt-3" aria-label="Identity pages">
                  <ul class="pagination pagination-sm mb-0">
                    <li class={`page-item${props.page <= 1 ? ' disabled' : ''}`}>
                      <a class="page-link" href={buildHref(Math.max(1, props.page - 1))}>
                        Previous
                      </a>
                    </li>
                    <li class="page-item disabled">
                      <span class="page-link">
                        Page {props.page} of {props.totalPages}
                      </span>
                    </li>
                    <li class={`page-item${props.page >= props.totalPages ? ' disabled' : ''}`}>
                      <a
                        class="page-link"
                        href={buildHref(Math.min(props.totalPages, props.page + 1))}
                      >
                        Next
                      </a>
                    </li>
                  </ul>
                </nav>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}

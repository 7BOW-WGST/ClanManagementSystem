# SQB Parser

Standalone Bun tool that monitors **7BOW Squadron Battles (SQB)** by diffing public War Thunder state. It needs no login, cookies, or API keys.

It polls:

1. the public 7BOW clan page
   - squadron rating
   - each member's personal clan rating, role, and join date
2. the public War Thunder squadron leaderboard JSON
   - 7BOW's `astat` counters: rating, battles, wins, air/ground kills, deaths, flight time
   - nearby leaderboard rows around 7BOW's current rating
   - the `transactions` ring of each tracked squadron

The tool stores compact state and change events in SQLite, and optionally appends an event feed to JSONL.

## Commands

```cmd
cd tools\sqb-parser
bun install

bun run poll              # one fetch + diff cycle
bun run monitor           # continuous polling, default 60 s interval
bun run status            # current state + recent events
bun run resolve-opponents # wider scan for unresolved opponent transaction IDs
```

Options:

```text
--db <path>            override output/sqb.sqlite
--events <path>        override output/sqb-events.jsonl
--interval-ms <n>      override monitor interval
--radius-pages <n>     resolve-opponents page radius around 7BOW
--max-pages <n>        resolve-opponents request cap
```

## Configuration

Copy `.env.example` to `.env` if you want to override defaults:

```dotenv
SQB_CLAN_URL=https://warthunder.com/en/community/claninfo/7%20Brygada%20Obrony%20Wybrzeza
SQB_CLAN_ID=1039903
SQB_CLAN_NAME=7 Brygada Obrony Wybrzeza
SQB_LEADERBOARD_BASE_URL=https://warthunder.com/en/community

SQB_POLL_INTERVAL_MS=60000
SQB_POLL_JITTER_MS=2000
SQB_REQUEST_TIMEOUT_MS=15000
SQB_REQUEST_RETRIES=2
SQB_REQUEST_DELAY_MS=200

SQB_OPPONENT_RATING_WINDOW=1000
SQB_MAX_OPPONENT_PAGES=12
SQB_RESOLVE_RADIUS_PAGES=20
SQB_RESOLVE_MAX_PAGES=80

SQB_DB_PATH=./output/sqb.sqlite
SQB_EVENTS_PATH=./output/sqb-events.jsonl
SQB_USER_AGENT=ClanManagementSystem-SQB-Parser/1.0
```

`monitor` polls every 60 seconds by default with a small jitter. It updates state only when both the clan page and leaderboard fetches succeed; fetch/parse failures are logged in `poll_runs` and do not corrupt the last good state.

The clan page and public leaderboard can lag independently during SQB nights, so their ratings are **not required to match**. Each source is diffed against its own previous state:

- clan-page changes become pending `clan_observations`
- leaderboard changes become pending `leaderboard_observations`

Reconciliation matches source observations by their rating transition (`rating_before -> rating_after`), including chains when one source batches multiple battles. Unmatched observations stay pending and are shown by `status`.

## Recorded events

The first successful poll stores a baseline without emitting an event.

Sources are diffed independently:

- **Clan page changes**:
  - rating transition and member rating/roster/role/join-date changes
  - roster-only changes (rating unchanged, no member rating changes) emit `roster_change` immediately
  - rating/member-rating changes wait in `clan_observations` for a matching leaderboard transition
- **Leaderboard changes**:
  - rating/battles/wins/stat/position deltas and new transaction IDs
  - stored in `leaderboard_observations` while pending

When pending observations from both sources form the same rating path, reconciliation creates a combined `sqb_events` row:

- `battle` — `battles_hist` increased
  - rating before/after/delta
  - battles/wins/losses deltas
  - air kills, ground kills, deaths, flight time deltas
  - leaderboard position before/after
  - member personal-rating changes; members with a non-zero rating change are marked `participated`
  - new transaction IDs and matched opponent squadrons
- `season_reset` — season counters decreased
- `rating_adjustment` — rating or member ratings changed without a battle counter increase
- `roster_change` — a member joined, left, changed role, or changed squadron join date

Ratings transitions are matched one-to-one or as chains: e.g. two clan observations (`1000→990`, `990→980`) match one leaderboard observation (`1000→980`), and the reverse. Combined events store `clan_observation_count` and `leaderboard_observation_count`.

Member changes are stored in `sqb_event_members`. Member activity is **not** fetched, stored, or used: it is a 14-day all-battle value, not an SQB battle signal.

### Opponent resolution via transaction rings

The leaderboard row contains `transactions`, a 100-entry ring of 63-bit IDs. After a battle, the same new transaction ID is appended at the end of both squadrons' rings. Transaction IDs are stored as exact decimal strings, never as JavaScript numbers.

On a leaderboard observation with battle increase:

1. New IDs are found by diffing 7BOW's ring against the previous leaderboard poll.
2. Nearby tracked leaderboard rows are searched for the same ID.
3. A matching row is stored as the opponent on the observation transaction, including opponent rating/stat deltas when that row was tracked in the immediately previous poll.
4. If no match is found, the transaction is stored as `pending`. Later polls retry it against currently fetched nearby rows.
5. `bun run resolve-opponents` scans a wider page radius around 7BOW's current position for pending IDs.

When the observation is later matched into an event, its resolved/pending transactions are copied into `sqb_event_transactions`. Pending transactions on unreconciled observations remain retryable and appear in status counts. Late resolution records opponent identity but leaves opponent rating/stat deltas `NULL`, because the opponent row was not tracked before that battle.

## SQLite tables

`output/sqb.sqlite` contains:

- `poll_runs` — poll timestamps, success/error, page counts, event/pending counts
- `clan_page_state` — last observed clan-page rating per target
- `member_state` — latest 7BOW roster and personal ratings
- `leaderboard_clans` — latest tracked leaderboard row per clan, including the transaction ring
- `clan_observations` + `clan_observation_members` — pending/matched clan-page changes
- `leaderboard_observations` + `leaderboard_observation_transactions` — pending/matched leaderboard changes and transaction resolutions
- `sqb_events` — reconciled change events with before/after deltas
- `sqb_event_transactions` — transaction IDs, opponent resolution, opponent deltas
- `sqb_event_members` — member rating/roster/role/join-date changes per event

`output/sqb-events.jsonl` is an append-only feed:

- `type: "sqb_event"` — new reconciled event with member/transaction details
- `type: "opponent_resolved"` — follow-up record when a pending transaction is resolved (event or observation scope)

## Limitations (no-auth phase)

- The old Gaijin replay/battle search is not usable anonymously: the replay page redirects to login and anonymous `/en/api/replay` returns empty results.
- Replay CDN files are public only with a known session ID; transaction IDs are not session IDs and cannot be converted into one.
- Transactions identify a battle between two squadrons, not the players in it. There is no public mapping from a transaction ID to a lineup or scoreboard.
- Participant detection relies on personal rating changes:
  - wins change even 0-rated members' ratings, so they are detected;
  - on a loss, a 0-rated member stays at 0 and is indistinguishable from a non-participant;
  - no-auth public data cannot recover those hidden participants.
- If multiple battles finish between two polls, per-member rating deltas are aggregated over that poll window. Transaction IDs still identify each new battle ID and opponent when matched.
- The clan page and leaderboard can lag independently; unmatched observations remain pending until both sources cover the same rating transition. A long mismatch delays event emission but does not fail polling or drop source changes.
- `maxOpponentPages` covers the nearby rating window at poll time; opponents whose rows update later or lie outside that initial window can remain pending until retried or scanned with `resolve-opponents`.
- Activity is out of scope. The clan page's activity cell is ignored.
- Member nicknames are stored as shown on the clan page; mapping to member-core identities is a later integration step.

## Validation

```cmd
cd tools\sqb-parser
bun run typecheck
bun test
```

Tests cover clan-page parsing, exact 63-bit transaction IDs, leaderboard page selection, member/leaderboard diffs, baseline/battle/loss/season-reset/roster/rating-adjustment events, pending opponent retry and resolution, independent source lag in both directions, observation-chain reconciliation, mismatch-without-failure polling, and failure-state preservation.

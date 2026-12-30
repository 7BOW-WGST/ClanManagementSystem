# SQB Parser

Standalone Bun tool that monitors **7BOW Squadron Battles (SQB)**. It uses ThunderAPI as the
primary source for decimal personal ratings and `astat` counters, and the public War Thunder
leaderboard for the transaction ring and opponent matching. The public clan page is a fallback
when ThunderAPI fails.

This tool tracks **battles/sessions only**. Roster/status monitoring (joins, leaves, transfers,
nicknames, roles, activity, all three squadrons) lives in
[`tools/warthunder-status-parser`](../warthunder-status-parser/README.md).

## Session windows and polling

Fixed UTC session constants (not derived from any dynamic endpoint):

| Session | Window | Enabled by default |
| --- | --- | --- |
| EU | `14:00-22:00 UTC` | yes (`SQB_MONITOR_EU=true`) |
| NA | `01:00-07:00 UTC` | no (`SQB_MONITOR_NA=false`) |

`bun run monitor` polls every minute only while an enabled session window is active, and
continues for **60 minutes after session end** (`SQB_SESSION_GRACE_MINUTES`). Outside enabled
windows plus grace it stays idle until the next window start. `bun run poll` performs one
immediate fetch + diff cycle regardless of the schedule.

## Sources

1. **ThunderAPI** (primary event source for 7BOW clan/member state):
   `GET /v1/clans/1039903` and `GET /v1/clans/leaderboard/1039903`
   - member `uid`, nickname, rank/role, `joined_at`
   - decimal `member_ratings.<uid>.dr_era5_hist` (missing entries treated as `0`)
   - squadron `astat`: rating, battles, wins, air/ground kills, deaths, flight time
   - 1-based leaderboard position
2. **Public leaderboard JSON** (secondary enrichment/fallback):
   `GET https://warthunder.com/en/community/getclansleaderboard/dif/_hist/page/<N>/sort/dr_era5`
   - 7BOW's `astat` counters and `pos`
   - nearby squadrons around 7BOW's rating
   - each squadron's 100-entry `transactions` ring of 63-bit IDs
3. **Public clan page** (fallback when ThunderAPI fails):
   `https://warthunder.com/en/community/claninfo/7%20Brygada%20Obrony%20Wybrzeza`

Every snapshot stores the `source` that produced it (`thunderapi` or `public`). On a source
switch the clan/member rating baseline is reset silently, so rounded public integers are never
diffed against ThunderAPI decimals. ThunderAPI is authoritative for event creation; the official
leaderboard is only used to attach transactions/opponents later and as fallback when ThunderAPI
is unavailable. If the official leaderboard fetch fails while ThunderAPI succeeds, the poll still
records ThunderAPI events with a warning and retries official enrichment next poll.

## Commands

```cmd
cd tools\sqb-parser
bun install

bun run poll              # one fetch + diff cycle
bun run monitor           # minute polling during enabled SQB windows + 60 min grace
bun run status            # current state, pending observations, battle placeholders, recent events
bun run resolve-opponents # wider manual scan for unresolved opponent transaction IDs
bun run panel-stub        # read-only submission panel stub (http://127.0.0.1:3200/)
bun run typecheck
bun test
```

Options:

```text
--db <path>            override output/sqb.sqlite
--events <path>        override output/sqb-events.jsonl
--interval-ms <n>      override active-window monitor poll interval
--radius-pages <n>     resolve-opponents page radius around 7BOW
--max-pages <n>        resolve-opponents request cap
```

Note: ThunderAPI primary events use ThunderAPI's 1-based leaderboard `pos`; the `status` output's
leaderboard line still shows the public leaderboard row position as returned by the official
endpoint.

## Configuration

Copy `.env.example` to `.env` if you want to override defaults:

```dotenv
SQB_CLAN_URL=https://warthunder.com/en/community/claninfo/7%20Brygada%20Obrony%20Wybrzeza
SQB_CLAN_ID=1039903
SQB_CLAN_NAME=7 Brygada Obrony Wybrzeza
SQB_LEADERBOARD_BASE_URL=https://warthunder.com/en/community
SQB_THUNDERAPI_URL=https://thunderapi.mahoyoshino.hu
SQB_THUNDERAPI_TOKEN=

SQB_MONITOR_EU=true
SQB_MONITOR_NA=false
SQB_SESSION_GRACE_MINUTES=60

SQB_POLL_INTERVAL_MS=60000
SQB_POLL_JITTER_MS=2000
SQB_REQUEST_TIMEOUT_MS=15000
SQB_REQUEST_RETRIES=2
SQB_REQUEST_DELAY_MS=200

SQB_OPPONENT_RATING_WINDOW=1000
SQB_MAX_OPPONENT_PAGES=12
SQB_RESOLVE_RADIUS_PAGES=20
SQB_RESOLVE_MAX_PAGES=80
SQB_AUTO_RESOLVE_PENDING_THRESHOLD=2
SQB_AUTO_RESOLVE_MAX_PAGES=24

SQB_DB_PATH=./output/sqb.sqlite
SQB_EVENTS_PATH=./output/sqb-events.jsonl
SQB_USER_AGENT=ClanManagementSystem-SQB-Parser/1.0
SQB_PANEL_PORT=3200
```

ThunderAPI is unofficial with no SLA: requests are paced, retried with backoff on `429`/`5xx`,
and optionally authenticated with `SQB_THUNDERAPI_TOKEN`.

## Event creation and official enrichment

**ThunderAPI primary path:** clan/member changes (rating transition, decimal personal rating,
roster/role/join-date, and ThunderAPI `astat` battle/win/stat deltas) create events immediately
on the poll where ThunderAPI reports them — no waiting for the official leaderboard. Roster-only
changes emit `roster_change` directly; other changes are stored as matched `clan_observations`
and linked to the event. Events store `source`, `provenance` (`observed_window`), and confidence
(`single_battle`, `aggregate_window`, or `partial`). Event types: `battle`, `season_reset`,
`rating_adjustment`, `roster_change`.

**Official leaderboard enrichment/fallback:** official changes still create
`leaderboard_observations` with transaction IDs and resolved/pending opponents, but they are
matched to already-created ThunderAPI events by rating transition (including chains) and attach
transactions/opponents without creating duplicate events or regrouping primary events. Unmatched
official observations stay pending without blocking newer events. If ThunderAPI is unavailable,
the public clan page + official leaderboard fallback path still reconciles and creates events
with `source = 'public'`.

Member `Activity` is **not** fetched, stored, or used for SQB battle detection; it is an
all-battle metric tracked by the status harvester instead.

## Per-battle placeholder records

Each detected battle is registered as a separate row in `sqb_battles` (and in the `battles`
array of the JSONL event). Placeholders never invent data that the snapshot sources did not
observe:

- `provenance = 'observed_window'`
- `confidence = 'single_battle'` only when the matched event has `battles_delta = 1`;
  otherwise `aggregate_window`
- `result` (`win`/`loss`) and per-battle `rating_before/after/delta` are stored only for a
  single-battle window; batched windows leave them `NULL`
- opponent fields are attached only for a single-battle window with exactly one resolved
  transaction (`opponent_resolution = 'transaction_ring'`); transaction IDs are best-effort
  opponent links, not a guaranteed one-to-one mapping
- per-member decimal rating deltas remain stored once on `sqb_event_members` as observed over
  the whole matched window; they are never split per placeholder

## Opponent resolution

- Transaction IDs exceed JavaScript's safe integer range; they are quoted/canonicalized before
  JSON parsing and stored as exact decimal strings.
- New ring IDs are diffed against 7BOW's previous ring and searched in nearby tracked
  leaderboard rows. Exactly one candidate is stored as the opponent; ambiguous/missing matches
  stay `pending`.
- Opponent rating/stat deltas are recorded only if that opponent row was also present in the
  immediately previous poll; late resolutions leave deltas `NULL`.
- Pending transactions are retried against nearby rows on later polls.
- When pending transactions accumulate to `SQB_AUTO_RESOLVE_PENDING_THRESHOLD` (default 2),
  polling automatically runs a wider backfill scan (`SQB_AUTO_RESOLVE_MAX_PAGES`, default 24)
  and records `opponent_resolved` follow-ups.
- `bun run resolve-opponents` remains available for wider manual scans.

## Player submissions (future panel)

`bun run panel-stub` serves a read-only Bootstrap page documenting the planned Discord-authorized
submission data and validation states; no auth or write API is implemented yet. SQLite includes
`session_submissions` and `point_change_submissions` tables so submitted values remain separate
from observed data and are never treated as truth until validated.

Planned session input: submitter Discord ID, replay session ID (required), optional map,
opponent, result, evidence. Planned point input: replay session ID, username/UID, `points_delta`,
evidence. Planned validation states include `pending_validation`, `resolved_session`,
`unresolved_matching_review`, `consistent_with_observed_window`, `partially_consistent`,
`conflict`, and `insufficient_evidence`.

## SQLite tables

`output/sqb.sqlite`:

- `poll_runs` — poll timestamps, success/error, source, page/event/pending counts
- `clan_page_state` — last observed clan rating and source
- `member_state` — latest 7BOW roster, UID, decimal personal ratings, source
- `leaderboard_clans` — latest tracked leaderboard row incl. transaction ring
- `clan_observations` + `clan_observation_members` — pending/matched clan-source changes
- `leaderboard_observations` + `leaderboard_observation_transactions` — pending/matched leaderboard changes
- `sqb_events` — reconciled events with provenance/source/confidence
- `sqb_battles` — per-battle placeholder records linked to events
- `sqb_event_transactions` — transaction IDs and opponent resolution
- `sqb_event_members` — member rating/roster/role/join-date changes per event
- `session_submissions` / `point_change_submissions` — future player submission storage

`output/sqb-events.jsonl` (append-only): `sqb_event` records (with embedded `battles`) and
`opponent_resolved` follow-ups.

## Limitations

- Transaction IDs identify a battle between two squadrons, not players. There is no public
  mapping from a transaction ID to a lineup or scoreboard.
- Public replay CDN files are only available with a known replay session ID; transaction IDs
  cannot be converted into session IDs.
- Participant detection relies on personal rating changes: 0-rated members losing stay at 0 and
  are indistinguishable from non-participants. No heuristic fills the gap.
- If multiple battles finish between polls or are chained, per-member rating deltas are
  aggregated over the matched window; per-battle placeholder rows remain unknown where the
  snapshot could not distinguish them.
- The clan source and leaderboard can lag independently; unmatched observations stay pending
  until both cover the same rating path.
- Member nicknames are the identity key in this tool; ThunderAPI UID is stored on member state
  for future correlation.

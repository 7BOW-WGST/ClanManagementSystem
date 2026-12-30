# warthunder-status-parser

Continuous status monitor for the three 7BOW-family War Thunder squadrons:

| Code | Clan ID | Name |
| --- | --- | --- |
| `7BOW` | `1039903` | 7 Brygada Obrony Wybrzeza |
| `7BOWs` | `1093515` | 7BOW - Dywizjon Rozszerzony |
| `7BOWr` | `1060763` | 7BOW - Dywizjon Rezerwowy |

This tool is **not** the squadron-battles (SQB) tracker. It only records status and roster
changes. SQB battle/session tracking lives in [`tools/sqb-parser`](../sqb-parser/README.md).

## What it tracks

- stable War Thunder `uid` as the primary member identity
- joins, leaves, and transfers between the three squadrons
- nickname changes (same `uid`, different nickname)
- role / rank changes and `joined_at` changes
- personal squadron rating changes (`member_ratings.<uid>.dr_era5_hist`, decimal precision)
- member activity as a measured metric (not linked to SQB)
- squadron rating, activity, battles/wins/kills/deaths/flight time, member count
- leaderboard position (normalized to 1-based)
- season ID changes / season resets
- source switches (`thunderapi` <-> `public`); metric baselines reset on source switch so
  rounded public integers are never diffed against ThunderAPI decimals

ThunderAPI omits zero-rating members from `member_ratings`; missing entries are stored as `0`.

## Sources

Primary: ThunderAPI

- `GET /v1/clans/{clanId}`
- `GET /v1/clans/leaderboard/{clanId}`

Fallback (when ThunderAPI fails for a squadron): public War Thunder clan page and public
leaderboard JSON. Fallback snapshots are marked `source = 'public'` and keep UID identity
where a nickname was previously mapped to a UID.

## Schedule

`monitor` polls every 10 minutes, aligned to clock boundaries (`:10`, `:20`, `:30`, ...)
with configurable jitter (`WTS_POLL_JITTER_MS`, default 15 s).

Projected ThunderAPI load is 6 requests per 10 minutes (3 squadrons x 2 endpoints).

## Files

- SQLite (default `output/warthunder-status.sqlite`): `poll_runs`, `squadron_state`,
  `member_state`, `status_events`
- JSONL event feed (default `output/warthunder-status-events.jsonl`), append-only records of
  type `wt_status_event`

## Setup

```cmd
cd tools\warthunder-status-parser
bun install
copy .env.example .env
```

Configuration (see `.env.example`): `WTS_THUNDERAPI_URL`, `WTS_THUNDERAPI_TOKEN`,
`WTS_POLL_INTERVAL_MS`, `WTS_POLL_JITTER_MS`, `WTS_REQUEST_*`, `WTS_PUBLIC_BASE_URL`,
`WTS_DB_PATH`, `WTS_EVENTS_PATH`, `WTS_USER_AGENT`.

## Usage

```cmd
rem one poll
bun run poll

rem continuous aligned monitor
bun run monitor

rem show latest snapshots and recent events
bun run status

rem checks
bun run typecheck
bun test
```

All commands accept `--db <path>` and `--events <path>`.

## Notes

- ThunderAPI is an unofficial service with no SLA. Requests are paced (`WTS_REQUEST_DELAY_MS`),
  retried on `429`/`5xx` with backoff, and optionally authenticated with
  `Authorization: Bearer` via `WTS_THUNDERAPI_TOKEN`.
- Existing `tools/warthunder-parser` remains the one-shot account snapshot / ID cache tool.
- `wt-profile-tool`, churn metrics, and SQB linking are intentionally out of scope here.

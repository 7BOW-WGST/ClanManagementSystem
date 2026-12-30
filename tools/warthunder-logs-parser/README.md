# warthunder-logs-parser

Standalone Bun tool that snapshots War Thunder squadron audit logs from ThunderAPI for
`7BOW` (`1039903`), `7BOWs` (`1093515`), and `7BOWr` (`1060763`), focused on:

- kick / leave (`member_kicked`, `member_left`)
- accepted membership requests (`member_accepted`)
- role changes (`role_changed`)

It also stores applicant rejections, squadron info changes, squadron creation, and unknown
actions so nothing returned by the API is lost.

## Authentication and coverage

ThunderAPI's `GET /v1/clans/logs/{clanId}` endpoint only returns member kick/leave/accept/role
logs when the request is authenticated as an account that is currently a member of that
squadron. Without a member token, the endpoint silently filters to `create;info` logs.

Configure optional per-squadron Bearer tokens (from `POST /v1/login`, including 2FA flow):

```dotenv
WTL_THUNDERAPI_TOKEN_7BOW=
WTL_THUNDERAPI_TOKEN_7BOWs=
WTL_THUNDERAPI_TOKEN_7BOWr=
# Optional fallback token for squadrons without a dedicated token
WTL_THUNDERAPI_TOKEN=
```

- One account/token per squadron is required for full logs of all three squadrons.
- Each harvest stores `auth_mode` per squadron:
  - `member_token` — token configured; expected full action types
  - `info_only` — no token; only `create`/`info` logs are available
  - `info_only_fallback` — configured token was rejected (`401`/`403`); harvest retried anonymously
- A token is kept alive by authenticated activity; ThunderAPI deletes login records after
  24 hours without activity. No email/password or 2FA automation is implemented here.

## Pagination and error handling

`GET /v1/clans/logs/{clanId}?limit=<n>&fromEntry=<last_log>`

- Pages newest → oldest using the response `last_log` as `fromEntry`.
- ThunderAPI returns HTTP `500` when the requested page size exceeds the number of logs
  available from that mark (including the end of history and short histories such as 7BOWs/7BOWr).
  The harvester adapts by halving the page size and retrying the same page; a persistent `500`
  at page size `1` is treated as end of available history with a warning.
- A short page is **not** treated as end-of-history: ThunderAPI drops upstream entries with
  unknown action types, so a `limit=50` page can legitimately contain fewer entries while older
  logs still exist. Pagination continues while `last_log` advances.
- `429` responses are retried with longer backoff and respect `Retry-After`; transient
  `502`/`503`/`504` responses are retried with backoff. Default request pacing is 2 s to stay
  under the shared 30/minute clan rate limit during full-history backfills.
- Stops on empty page, missing/repeated mark, page cap (`WTL_MAX_PAGES_PER_CLAN`), or tail
  error. One squadron failing does not abort the others.
- Logs are stored with synthetic fingerprints plus a duplicate index, because ThunderAPI log
  entries have no unique ID. Identical entries are preserved and remain stable across runs.

## Outputs

- `cache/warthunder-logs.sqlite`:
  - `harvest_runs` — harvest metadata, status, warnings
  - `clan_fetch_runs` — per-squadron auth mode, fetch status, page/log counts, marks, stop reason, action counts
  - `clan_logs` — normalized logs + raw JSON, deduped by synthetic key
  - `wt_log_identities` — WT-only identity projection from non-rejection log events (`wt_id`, latest nickname only, first/last seen, event count, action counts, squadrons). Applicant rejections are excluded and no nickname history is kept; member matching stays an exact-UID read-only join in the data browser.
- `output/warthunder-logs.json` — latest full snapshot (metadata + all logs with raw entries).

## Normalized event types

| Action value | ThunderAPI detail | Stored `event_type` |
| --- | --- | --- |
| `0` | Kick user/Leave | `member_left` (no admin or admin is affected) / `member_kicked` (different admin) |
| `1` | Accept membership request | `member_accepted` |
| `2` | Role change | `role_changed` + old/new role (`roleChange` or `role_change`) |
| `3` | Rejected membership request | `applicant_rejected` + comment |
| `4` | Squadron info changed | `info_changed` + changed fields |
| `5` | Squadron created | `clan_created` + info object |
| other | unknown | `other` with raw JSON preserved |

## Commands

```cmd
cd tools\warthunder-logs-parser
bun install

bun run harvest   # fetch all available logs for all three squadrons
bun run status    # latest harvest, coverage, action counts, recent kick/accept/role logs
bun run typecheck
bun test
```

Options: `--db <path>` overrides `cache/warthunder-logs.sqlite`; `--snapshot <path>` overrides
`output/warthunder-logs.json`.

## Configuration

See `.env.example`: `WTL_THUNDERAPI_URL`, per-squadron tokens, `WTL_PAGE_LIMIT` (max 50),
`WTL_MAX_PAGES_PER_CLAN`, `WTL_REQUEST_TIMEOUT_MS`, `WTL_REQUEST_RETRIES`,
`WTL_REQUEST_DELAY_MS` (default `2000`), `WTL_DB_PATH`, `WTL_SNAPSHOT_PATH`, `WTL_USER_AGENT`.

The data browser exposes the cache at `/warthunder/logs`.

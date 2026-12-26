# War Thunder Roster Harvester

A standalone Bun tool that scrapes the 7BOW squadron page and resolves War Thunder account IDs through ThunderAPI's user-search endpoint.

It does **not** use the replay page and does not require a Gaijin login.

## ID lookup

The default provider is the public ThunderAPI instance:

```text
GET https://thunderapi.mahoyoshino.hu/v1/users/search/<encoded-nickname>?limit=50
```

It returns a map of numeric user IDs to nicknames and optional clan data. ThunderAPI is an unofficial community-run project ([source](https://github.com/Order-Of-The-Birb/ThunderAPI)), not a Gaijin service. The public instance currently allows user searches without a token, but the operator may change or rate-limit it.

The tool caches successful lookups, paces requests (`WT_SEARCH_DELAY_MS=2000` matches ThunderAPI's default limit of 30 requests per minute), and reports unresolved names instead of guessing.

Configuration:

```dotenv
WT_LOOKUP_PROVIDER=thunderapi
WT_THUNDERAPI_URL=https://thunderapi.mahoyoshino.hu
WT_THUNDERAPI_TOKEN=
```

- `WT_THUNDERAPI_URL` can point to a self-hosted or alternative ThunderAPI instance.
- `WT_THUNDERAPI_TOKEN` is optional for instances that require authentication.

The old `companion-app.warthunder.com` client is retained as `WT_LOOKUP_PROVIDER=companion`. That endpoint currently returns 404 or hangs, so `thunderapi` is the default.

To check whether the legacy endpoint has recovered, without writing cache or output files:

```cmd
bun run probe-companion
bun run probe-companion SomeNickname
```

The probe makes one request with an 8-second timeout and exits with code 0 only if the endpoint responds. If it recovers, set `WT_LOOKUP_PROVIDER=companion`.

## Setup

```cmd
cd tools\warthunder-parser
bun install
copy .env.example .env
```

Default configuration targets the 7BOW clan page.

## Usage

```cmd
cd tools\warthunder-parser
bun run harvest
```

Smoke test:

```cmd
bun run harvest --limit 5
```

Useful options:

```cmd
bun run harvest --refresh          # ignore nickname cache
bun run harvest --roster-only      # skip lookup API requests, reuse cached IDs only
bun run harvest --delay-ms 5000    # slower lookup API requests
bun run harvest --output .\output\warthunder-accounts.json
```

Use `--roster-only` when the lookup API is unavailable: it still fetches and caches the squadron roster and writes the output JSON, but members without a cached ID are recorded with reason `lookup_skipped`.

### Timeouts and failure handling

- `WT_REQUEST_TIMEOUT_MS` applies to each individual request attempt.
- No-match searches (ThunderAPI's `500` response containing `Unknown error, remove the spaces from the queried name`) are recorded as `no_exact_match`.
- Network errors, timeouts, `429`, and other transient `5xx` responses are retried.
- `404` and other non-retryable `4xx` responses fail the lookup immediately.
- The harvest prints progress for each member and aborts after 3 consecutive lookup failures rather than processing the whole roster. Successful lookups remain in the nickname cache for the next run.

## Output

`output/warthunder-accounts.json`:

```json
{
  "meta": {
    "fetched_at": "2026-10-28T12:00:00.000Z",
    "clan_url": "https://warthunder.com/en/community/claninfo/...",
    "squadron": "7BOW",
    "clan_name": "7 Brygada Obrony Wybrzeza",
    "clan_tag": "┾7BOW┿",
    "member_count": 118,
    "processed_count": 118,
    "resolved_count": 110,
    "unresolved_count": 8
  },
  "accounts": [
    {
      "wt_id": "35784730",
      "username": "WOJTEK885",
      "squadron": "7BOW",
      "squadron_role": "Commander",
      "squadron_joined_at": "2020-04-28T00:00:00.000Z"
    }
  ],
  "unresolved": [
    {
      "username": "Example",
      "reason": "no_exact_match",
      "candidates": []
    }
  ]
}
```

- Only exact, case-sensitive nickname matches become accounts.
- `DD.MM.YYYY` clan dates are converted to full ISO 8601 UTC timestamps.
- Unresolved entries include `no_exact_match`, `ambiguous_exact_match`, `lookup_failed`, or `lookup_skipped`.
- Candidate lists are included to help resolve names manually.

## Cache

`cache/warthunder.sqlite` stores:

- resolved nickname → WT ID mappings
- parsed clan member snapshots

Cached positive lookups are reused on the next run. `--refresh` bypasses the nickname cache.

`cache/` and `output/*.json` are gitignored.

## Handoff

Import the output into member-core:

```cmd
cd ..\member-core
bun run import-warthunder-accounts
```

The member-core importer links accounts to existing members by exact/case-insensitive nickname and Discord names, and leaves unmatched accounts with `member_id NULL`.

## Validation

```cmd
cd tools\warthunder-parser
bun run typecheck
bun test
```

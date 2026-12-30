# Harvest Data Browser

A small, read-only web app for browsing the files produced by the harvest tools. It is a standalone Bun + Hono SSR app and does not use the main PostgreSQL CMS database.

## Setup

```cmd
cd tools\data-browser
bun install
```

## Run

```cmd
bun run dev
```

Open `http://127.0.0.1:3001`. The server binds to localhost by default; override with `HOST` and `PORT` if needed.

## Data sources

The browser reads these files directly on each request and never creates or modifies them:

- `tools/member-core/output/members.sqlite` — consolidated members, persistent Discord accounts, Discord membership events, War Thunder accounts, and nickname events.
- `tools/discord-parser/output/discord-members.json` — latest Discord roster snapshot.
- `tools/discord-parser/output/discord-server-members.json` — all current guild member IDs for kick-resolution presence checks.
- `tools/discord-parser/cache/discord.sqlite` — cached raw Discord event-channel messages and classifications for review.
- `tools/warthunder-parser/output/warthunder-accounts.json` — latest War Thunder accounts and unresolved lookups for 7BOW, the open 7BOWs squadron, and the 7BOWr reserve squadron.
- `tools/warthunder-status-parser/output/warthunder-status.sqlite` — three-squadron status snapshots, member state, and status diff events.
- `tools/warthunder-logs-parser/cache/warthunder-logs.sqlite` — ThunderAPI squadron log snapshots with per-squadron coverage metadata and normalized kick/leave, accept, role-change, reject, info, and create events.
- `tools/sqb-parser/output/sqb.sqlite` — 7BOW SQB events, per-battle placeholder records, pending opponent transactions, and reserved submission tables.

Source files are produced by the existing tools:

```cmd
cd tools\member-core
bun run import-discord-roster
bun run import-discord-events
bun run import-apel-events
bun run import-nicknames
bun run import-warthunder-accounts
```

```cmd
cd tools\discord-parser
bun run harvest-members
bun run harvest-events
bun run harvest-apel
```

```cmd
cd tools\warthunder-parser
bun run harvest
```

```cmd
cd tools\warthunder-status-parser
bun run poll
```

```cmd
cd tools\sqb-parser
bun run poll
```

```cmd
cd tools\warthunder-logs-parser
bun run harvest
```

Missing or unreadable files are shown as an empty or error state in the app instead of stopping the server.

## Pages

| Route | Contents |
| --- | --- |
| `/` | Status, counts, harvest timestamps, and links for all three data sources. |
| `/members` | Member list with search across nicknames, Discord fields, and War Thunder fields. Joined at shows confirmed WT dates or flagged Discord placeholder dates (first join unless plac_apelowy kick, then last join); unlinked Discord leave, former, and rejoined-after-kick badges are shown. |
| `/members/:id` | Member identity (Joined at with source/unconfirmed flag, former/rejoined-after-kick badges), unlinked Discord leave alert, linked Discord accounts with Latest roster snapshot state and Discord Last join, Discord membership history with unlinked leave markers, clan membership history with inactivity/disciplinary category, rejoin warning, and Discord leave resolution, linked War Thunder accounts, squadron log history (latest 100 exact-WT-UID events; applicant rejections excluded as affected matches), and nickname history. |
| `/discord` | Discord harvest metadata and current roster snapshot. |
| `/discord/messages` | Cached Discord channel messages with channel selector, class/format/author filters, search, and pagination. |
| `/warthunder` | Per-squadron metadata, resolved accounts, filtered open-squadron accounts that are not in the member database, unresolved lookups, and accounts still unlinked in the member database. |
| `/warthunder/status` | Latest status-monitor poll, three-squadron snapshots (rating, activity, rank, season, source), member table with UIDs and decimal ratings, and recent status events. |
| `/sqb` | Latest SQB state, recent events with provenance/confidence and member deltas, per-battle placeholder records, pending opponent transactions, and read-only player-submission stub status. |
| `/warthunder/logs` | Squadron log harvest metadata/coverage, action counts, and filterable/paginated logs (focus on kick/leave, accept, role change) with raw JSON details. Admin/affected WT UIDs are linked to member records only on exact `warthunder_accounts.wt_id` matches; unmatched users stay raw and applicant rejections are never matched or counted as members. |
| `/warthunder/log-identities` | WT-only identities observed on non-rejection log events (latest nickname, event/action counts, squadrons, first/last seen), filterable by member match/clan/search. No nickname history and no applicant rejections; member links use exact WT UID matches only. |

## Notes

- SQLite is opened with `readonly: true`; the app only runs `SELECT` statements.
- No authentication is implemented. This is a local-only spike; do not expose it beyond localhost.
- Timestamps are displayed in UTC without timezone conversion.
- There are no mutations, import triggers, or background jobs. Refresh the page to see updated files.

Unmatched identities, unparsed Discord events, filtered open-squadron accounts, and other unresolved cases are documented in [`docs/development/HARVEST_ALGORITHMS.md`](../../docs/development/HARVEST_ALGORITHMS.md#10-unmatched-identities-and-unresolved-cases). Use `/discord/messages` with the channel and `unparsed` filters to review raw unresolved messages.

## Validation

```cmd
cd tools\data-browser
bun run typecheck
bun test
```

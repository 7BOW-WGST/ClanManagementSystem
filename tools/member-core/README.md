# Member Core

A standalone Bun tool for the member SQLite seed database: general member identities, Discord and War Thunder account projections, and manual nickname events. It does not call Discord or War Thunder APIs.

The platform harvesters live in `../discord-parser/` and `../warthunder-parser/`. This tool consumes their JSON output.

Detailed data-processing algorithms and synthetic-event rules are documented in [`docs/development/HARVEST_ALGORITHMS.md`](../../docs/development/HARVEST_ALGORITHMS.md).

## Commands

```cmd
cd tools\member-core
bun install
bun run import-discord-roster
bun run import-discord-events
bun run import-discord-links
bun run import-apel-events
bun run link-kick-discord-events
bun run derive-clan-join-dates
bun run import-warthunder-accounts
bun run prefill-nicknames
bun run import-nicknames --dry-run
bun run import-nicknames
```

- `import-discord-roster` — imports the Discord roster JSON into `output/members.sqlite`.
- `import-discord-events` — imports Discord join/leave/ban events and links them to persistent Discord accounts.
- `import-discord-links` — manually links historical Discord accounts to existing member identities.
- `import-apel-events` — imports `plac_apelowy` kick events into `member_lifecycle_events`.
- `link-kick-discord-events` — resolves kicks against Discord leave/ban events and creates missing synthetic leaves.
- `derive-clan-join-dates` — derives confirmed clan join dates from War Thunder squadron joins matching linked Discord joins (same or next UTC day); others stay flagged as Discord placeholders.
- `import-warthunder-accounts` — imports the War Thunder account JSON.
- `prefill-nicknames` — writes `input/nicknames.csv` from the current roster placeholders.
- `import-nicknames` — imports manual nickname events from `input/nicknames.csv`.

The roster and event importers accept `--input` to override their default JSON paths. `import-discord-events` also supports `--dry-run`.

## Tables

```sql
CREATE TABLE members (
  member_id INTEGER PRIMARY KEY,
  nickname TEXT NOT NULL,
  joined_at TEXT,
  is_former INTEGER NOT NULL DEFAULT 0 CHECK (is_former IN (0, 1)),
  joined_at_source TEXT NOT NULL DEFAULT 'discord_placeholder'
    CHECK (joined_at_source IN ('discord_placeholder', 'warthunder_squadron', 'manual'))
);

CREATE TABLE discord_accounts (
  discord_id TEXT PRIMARY KEY,
  member_id INTEGER REFERENCES members(member_id),
  username TEXT,
  global_name TEXT,
  server_name TEXT,
  joined_at TEXT,
  in_latest_roster INTEGER NOT NULL DEFAULT 1 CHECK (in_latest_roster IN (0, 1))
);

CREATE TABLE discord_group_events (
  message_id TEXT PRIMARY KEY,
  discord_id TEXT NOT NULL REFERENCES discord_accounts(discord_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('join', 'leave', 'ban')),
  event_at TEXT NOT NULL,
  username TEXT,
  source_format TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'auto',
  recorded_at TEXT NOT NULL
);

CREATE TABLE member_lifecycle_events (
  event_key TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  discord_id TEXT NOT NULL REFERENCES discord_accounts(discord_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('join', 'leave', 'kick')),
  event_at TEXT NOT NULL,
  reason TEXT,
  kick_category TEXT CHECK (kick_category IN ('inactivity', 'disciplinary')),
  source_format TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'auto',
  recorded_at TEXT NOT NULL,
  UNIQUE (message_id, discord_id, event_type)
);

CREATE TABLE member_kick_discord_links (
  kick_event_key TEXT PRIMARY KEY REFERENCES member_lifecycle_events(event_key),
  resolution TEXT NOT NULL CHECK (resolution IN ('linked', 'synthetic_leave', 'no_discord_leave')),
  discord_event_message_id TEXT UNIQUE REFERENCES discord_group_events(message_id),
  time_delta_seconds INTEGER,
  match_method TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'auto',
  linked_at TEXT NOT NULL
);

CREATE TABLE nickname_events (
  nickname_event_id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(member_id),
  nickname TEXT NOT NULL,
  event_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  recorded_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT 'owner'
);

CREATE TABLE warthunder_accounts (
  wt_id TEXT PRIMARY KEY,
  member_id INTEGER REFERENCES members(member_id),
  username TEXT NOT NULL,
  ownership_type TEXT NOT NULL DEFAULT 'main'
    CHECK (ownership_type IN ('main', 'alt', 'borrowed', 'utility')),
  squadron TEXT
    CHECK (squadron IN ('7BOW', '7BOWs', '7BOWr')),
  squadron_role TEXT,
  squadron_joined_at TEXT
);
```

- `members.nickname` is a convenience current value. Until a manual event exists, the Discord importer fills it with `server_name ?? global_name ?? username`.
- `members.joined_at` is the effective member identity join date; `joined_at_source` is `discord_placeholder`, `warthunder_squadron`, or `manual`.
- `nickname_events` is the authoritative manual nickname history. The Discord placeholder never creates an event.
- The current nickname is the latest manual event by `event_at DESC`, then `recorded_at DESC`, then `nickname_event_id DESC`.
- `members` and `nickname_events` persist across imports. Historically seen members stay in `members`. `members.is_former` marks historical/former identities independent of platform presence.
- `discord_accounts` is persistent: roster import upserts accounts present in the latest qualifying roster snapshot with `in_latest_roster = 1`, marks missing accounts `in_latest_roster = 0` instead of deleting them. `in_latest_roster` is only a roster-snapshot fact, not account ownership/current-account status. Historical `member_id` links survive.
- `discord_accounts.member_id` is nullable: event import creates unlinked historical accounts (`member_id NULL`, `in_latest_roster = 0`) for Discord IDs seen in the events channel.
- `discord_group_events` stores join/leave/ban events keyed by Discord `message_id`, linked to `discord_accounts.discord_id`.
- `member_lifecycle_events` stores member identity lifecycle events (`join`/`leave`/`kick`) keyed by platform `discord_id`; currently kicks come from `plac_apelowy` and manual leaves are supported.
- Roster matching, nickname CSV lookup, and War Thunder name matching consult `in_latest_roster = 1` accounts; member detail history includes all linked accounts.
- `warthunder_accounts` is the current War Thunder projection. `member_id` may be null until an account is matched or manually linked. New accounts default to `ownership_type = 'main'`; re-imports preserve manual `member_id` and `ownership_type` changes.
- `ownership_type` is `main`, `alt`, `borrowed`, or `utility`. `utility` follows the same ownership rules as `alt` and is used by officers to maintain secondary squadrons.
- All timestamps are full ISO 8601 UTC text.

## Discord Membership Events

```cmd
bun run import-discord-events --dry-run
bun run import-discord-events
```

Default input: `../discord-parser/output/discord-events.json`.

- Imports normalized `join`, `leave`, and `ban` events, deduplicated by `message_id`.
- Existing `discord_accounts` rows are reused; missing `discord_id` values are created as unlinked historical accounts (`member_id NULL`, `in_latest_roster = 0`).
- Events for linked accounts resolve to their `member_id` through `discord_accounts`; event rows themselves store `discord_id`.
- Re-imports are idempotent: unchanged events are skipped, changed fields update in place.
- Roster import can run before or after event import; a later roster match links the existing account rather than creating a duplicate.
- On the current dataset this creates 1,520 unlinked accounts for 3,180 events and links 304 events to the 179 current member accounts, for 1,700 Discord accounts and 3,484 events total.

### Former member example

Historical former members can be represented as normal `members` rows (`is_former = 1`) with linked historical platform accounts and all their Discord/War Thunder history:

- `181` — `Vexih@live`: Discord `989131867116695552` (`weksik_` / `Weks`), WT `86180882` (`7BOWs`), manual leave lifecycle event `2026-12-06T10:20:04.543Z`
- `182` — `Foka333e`: Discord `413815103759056906` (`foka333e` / `Foka333e`), WT `65327775` (`7BOWs`), inactivity kick `2024-03-01`

## Member ID Ordering

```cmd
bun run renumber-members-by-join-date --creator-discord-id 394903131244462080
bun run renumber-members-by-join-date --creator-discord-id 394903131244462080 --apply
```

- Pins the creator (`WOJTEK885`) to `member_id = 1`.
- Orders all other members by their earliest `discord_group_events` join event, with deterministic message-ID tie-breaking.
- Uses two-phase temporary IDs inside a transaction with deferred foreign keys to update `members`, `discord_accounts`, `nickname_events`, and `warthunder_accounts` safely.
- Remaps the `member_id` column in `input/warthunder-links.csv` so manual links follow the same people.
- Dry run by default; prints the full old → new mapping before applying.
- Supports `--db <path>` and `--links <path>`.

## Discord Security Breach Repair

Add missing `leave` events when the logging bot was kicked during an incident:

```cmd
bun run add-discord-missing-leaves --at 2021-04-23T03:40:10.750Z
bun run add-discord-missing-leaves --at 2021-04-23T03:40:10.750Z --apply
```

- Dry run by default; `--apply` writes synthetic leave events.
- Applies to accounts whose last event at/before `--at` was `join` and whose next event after `--at` is not `leave`/`ban` (or has no later events).
- Synthetic rows use `source_format = 'security_breach_repair'` by default, with deterministic keys `synthetic:security-breach:<timestamp>:<discord_id>`, so reruns are idempotent.
- `--source-format <label>` and `--db <path>` override defaults.
- Raw channel messages and `output/discord-events.json` are never modified.

## Clan Join Dates

```cmd
bun run derive-clan-join-dates --dry-run
bun run derive-clan-join-dates --apply
```

- `members.joined_at` is the effective clan join date; `members.joined_at_source` records provenance.
- `discord_placeholder` = unconfirmed placeholder derived from Discord server joins (flagged in the browser).
- `warthunder_squadron` = confirmed from `warthunder_accounts.squadron_joined_at` when a linked Discord account has a `join` event on the same UTC date or exactly the previous UTC date (WT join is same/next date).
- `manual` rows are preserved and skipped on reruns.
- Members without a match keep the placeholder and `discord_placeholder` source.
- Current result: 67 confirmed from 7BOW squadron joins, 115 remain unconfirmed placeholders.

## Discord Account Links

```cmd
bun run import-discord-links --dry-run
bun run import-discord-links
```

CSV format (`input/discord-links.csv`) requires only:

```csv
discord_id,member_id
123456789012345678,42
```

- `username` is not needed; names come from `discord_accounts` and event history. Extra columns are ignored.
- `discord_id` must exist in `discord_accounts`; `member_id` must exist in `members`.
- Unlinked accounts (`member_id NULL`) are linked by setting `member_id`, preserving `in_latest_roster`, username, dates, and all history.
- Already-linked accounts are skipped when the member matches; moving an account to another member requires `--reassign`.
- Multiple Discord accounts per member are allowed; one `discord_id` always stays one account row.
- Idempotent; validates `PRAGMA foreign_key_check` on apply.
- Supports `--input <path>` and `--db <path>`.

## plac_apelowy Kick Events

```cmd
bun run import-apel-events --dry-run
bun run import-apel-events
```

Default input: `../discord-parser/output/discord-apel-events.json`.

- Imports `kick` rows into `member_lifecycle_events`, deduplicated by deterministic `event_key` (`plac_apelowy:<message_id>:kick:<discord_id>`).
- Preserves `kick_category` (`inactivity` or `disciplinary`) and the reason text.
- Black-list follow-up messages create a separate kick event for the same Discord account.
- Missing real Discord IDs are created as unlinked historical `discord_accounts` rows.
- Unresolved entries (name-only notices, deleted-user placeholders) are reported and skipped.
- Re-imports are idempotent and update changed category/reason fields in place.

## Kick ↔ Discord Leave Resolution

```cmd
bun run link-kick-discord-events
bun run link-kick-discord-events --apply
```

- Reads current all-guild member IDs from `../discord-parser/output/discord-server-members.json` (run `bun run harvest-members` in `discord-parser` first).
- Resolves each kick into `linked`, `synthetic_leave`, or `no_discord_leave` using the next kick-message boundary, pre-kick 15-minute window, and later Discord membership events.
- Creates `plac_apelowy_kick_repair` synthetic leaves at the kick message timestamp for missing registrations.
- Rebuilds all auto links/synthetic leaves in one transaction on `--apply`; dry run makes no writes.
- Uses `--db <path>` and `--server-members <path>` overrides when needed.
- Current data result: 322 linked, 92 synthetic leaves, 56 no Discord leave (470 total).

## Nickname CSV

`input/nicknames.csv` is editable and has exactly two columns:

```csv
discord_id,nickname
123456789012345678,KKamilS
```

- `discord_id` and `nickname` are required; extra columns are ignored.
- `event_at` defaults to the member's `joined_at`.
- Members without `joined_at` are rejected.
- Rows with unknown or non-current Discord IDs are skipped and listed in the import output; remaining rows are still imported.
- Duplicate events are skipped, so repeated imports are safe.
- `prefill-nicknames` refuses to overwrite a CSV with data unless `--force` is passed.

## War Thunder Accounts

```cmd
bun run import-warthunder-accounts --dry-run
bun run import-warthunder-accounts
```

Default input: `../warthunder-parser/output/warthunder-accounts.json`.

- Accounts are matched by exact WT username against `members.nickname`, then case-insensitive matches, then `discord_accounts` names.
- Closed-squadron accounts that are unmatched or ambiguous keep `member_id NULL`; the CLI lists them for manual resolution.
- Open-squadron accounts (`open: true` in harvest metadata, currently `7BOWs`) are filtered: unmatched non-members are skipped and reported as `filtered` instead of being written.
- An open-squadron account is kept when it is already in `warthunder_accounts`, matches a member, or is allowed in `input/warthunder-open-allowlist.csv` / `input/warthunder-links.csv`.
- Existing non-null `member_id` and `ownership_type` values are preserved on re-import.
- New accounts default to `ownership_type = 'main'`.
- Updates refresh `username`, `squadron`, `squadron_role`, and `squadron_joined_at`.
- `squadron_joined_at` is a full ISO 8601 UTC timestamp.
- Manually correcting `member_id` or `ownership_type` in SQLite survives future imports.

### Open-squadron review file

Each non-dry-run import writes filtered open-squadron accounts into `input/warthunder-open-allowlist.csv`:

```csv
wt_id,username,squadron,allow
6208607,588KETJOW,7BOWs,false
```

- Existing rows and `allow` choices are preserved; newly filtered accounts are appended with `allow=false`.
- Change `allow` to `true` to admit that account on the next `bun run import-warthunder-accounts`.
- Use `--open-allowlist <path>` to override the file path.
- `--dry-run` never creates or modifies the file, and never writes to the database.
- The allowlist file is gitignored.

### Removing specific War Thunder accounts

```cmd
bun run remove-warthunder-accounts --wt-id 39829941
bun run remove-warthunder-accounts --wt-id 39829941,5544519 --apply
```

- Dry run by default; requires explicit `--wt-id` values (repeatable or comma-separated) and `--apply` to delete.
- Deletes matching rows from `warthunder_accounts` in a transaction, across all squadrons.
- Linked accounts (`member_id IS NOT NULL`) are skipped unless `--include-linked` is passed; the member record is always kept.
- Matching `allow=true` entries in `input/warthunder-open-allowlist.csv` are reset to `allow=false` on apply.
- `--db <path>` and `--open-allowlist <path>` override the default file locations.
- Re-harvest War Thunder before the next import, otherwise a stale snapshot can recreate a removed account.

### Removing unlinked open-squadron accounts

```cmd
bun run remove-unlinked-warthunder-accounts --squadron 7BOWs --wt-id 123456
bun run remove-unlinked-warthunder-accounts --squadron 7BOWs --wt-id 123456 --apply
```

- Dry run by default; requires explicit `--wt-id` values (repeatable or comma-separated) and `--apply` to delete.
- Deletes only `member_id IS NULL` rows matching the selected IDs in the selected open squadron (`7BOWs`).
- Accounts with `allow=true` in `input/warthunder-open-allowlist.csv` are protected and skipped. Set `allow=false` first if one should really be removed.
- `--db <path>` and `--open-allowlist <path>` override the default file locations.
- Closed squadrons are intentionally unsupported because their unmatched accounts would be re-imported on the next harvest import.

### Manual links and ownership

Generate a CSV containing only unresolved accounts:

```cmd
bun run prefill-warthunder-links
```

This writes `input/warthunder-links.csv`:

```csv
wt_id,username,member_id,ownership_type
29369140,R0NIV,,
58755252,LION OF JUDAH,,
```

Fill in `member_id` and/or `ownership_type`, then apply:

```cmd
bun run import-warthunder-links --dry-run
bun run import-warthunder-links
```

- `wt_id` is required and must exist in `warthunder_accounts`.
- `username` is informational; a mismatch produces a warning.
- `member_id` must reference an existing member.
- `ownership_type` must be `main`, `alt`, `borrowed`, or `utility`.
- Blank fields leave the existing value unchanged.
- No-op rows are skipped.
- Multiple `main` accounts for one member produce warnings but are not blocked.
- Existing manual values survive future `import-warthunder-accounts` runs.
- The same CSV also acts as an open-squadron allowlist: adding a row with `wt_id` and a blank `member_id`/`ownership_type` lets an unmatched open-squadron account be imported for later linking.
- `import-warthunder-accounts` accepts `--links <path>` to use a different manual-links CSV.
- `prefill-warthunder-links` refuses to overwrite a populated CSV unless `--force` is passed.

## Schema Conventions

- Table names are plural `snake_case`.
- Primary keys use `<entity>_id`.
- Natural platform identifiers may be primary keys when already entity-specific (`discord_accounts.discord_id`, `warthunder_accounts.wt_id`).
- Foreign keys use the referenced `<entity>_id`.
- All timestamps are full ISO 8601 UTC text.

## Validation

```cmd
cd tools\member-core
bun run typecheck
bun test
```

`output/*.sqlite` and `input/warthunder-open-allowlist.csv` are gitignored. The main ERP schema is untouched.

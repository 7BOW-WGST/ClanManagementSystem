# Member Core

A standalone Bun tool for the member SQLite seed database: general member identities, Discord and War Thunder account projections, and manual nickname events. It does not call Discord or War Thunder APIs.

The platform harvesters live in `../discord-parser/` and `../warthunder-parser/`. This tool consumes their JSON output.

## Commands

```cmd
cd tools\member-core
bun install
bun run import-discord-roster
bun run import-warthunder-accounts
bun run prefill-nicknames
bun run import-nicknames --dry-run
bun run import-nicknames
```

- `import-discord-roster` — imports the Discord roster JSON into `output/members.sqlite`.
- `import-warthunder-accounts` — imports the War Thunder account JSON.
- `prefill-nicknames` — writes `input/nicknames.csv` from the current roster placeholders.
- `import-nicknames` — imports manual nickname events from `input/nicknames.csv`.

The roster importers accept `--input` to override their default JSON paths.

## Tables

```sql
CREATE TABLE members (
  member_id INTEGER PRIMARY KEY,
  nickname TEXT NOT NULL,
  joined_at TEXT
);

CREATE TABLE discord_accounts (
  discord_id TEXT PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(member_id),
  username TEXT NOT NULL,
  global_name TEXT,
  server_name TEXT,
  joined_at TEXT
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
- `nickname_events` is the authoritative manual nickname history. The Discord placeholder never creates an event.
- The current nickname is the latest manual event by `event_at DESC`, then `recorded_at DESC`, then `nickname_event_id DESC`.
- `members` and `nickname_events` persist across imports. Historically seen members stay in `members`; `discord_accounts` is replaced with the current roster only.
- `discord_accounts.member_id` links current platform accounts to general members.
- `warthunder_accounts` is the current War Thunder projection. `member_id` may be null until an account is matched or manually linked. New accounts default to `ownership_type = 'main'`; re-imports preserve manual `member_id` and `ownership_type` changes.
- `ownership_type` is `main`, `alt`, `borrowed`, or `utility`. `utility` follows the same ownership rules as `alt` and is used by officers to maintain secondary squadrons.
- All timestamps are full ISO 8601 UTC text.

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

# Discord Roster Harvester

A standalone Bun tool that fetches the current members of a Discord guild and writes a roster JSON file.

This tool covers Discord only. Member identities, nickname history, and the member SQLite database live in `../member-core/`.

Detailed processing rules and synthetic-event definitions are documented in [`docs/development/HARVEST_ALGORITHMS.md`](../../docs/development/HARVEST_ALGORITHMS.md).

## Requirements

- Bun >= 1.4
- A Discord bot that is already a member of the target guild
- The **Server Members** privileged intent enabled in the Discord Developer Portal
- Bot permissions: **View Channels** (the member-list endpoint additionally requires the Server Members intent)
- For event harvesting: **View Channel** and **Read Message History** on the events channel

The endpoint returns **current members only**. Members who already left the server are not included; those must come from message/log channels later.

## Setup

```cmd
cd tools\discord-parser
bun install
copy .env.example .env
```

Fill in `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_MEMBER_ROLE_IDS`, `DISCORD_EVENTS_CHANNEL_ID`, and `DISCORD_APEL_CHANNEL_ID` in `.env`. The role variable is a comma-separated list of qualifying role IDs; a member must have at least one of them to be treated as a clan member. The events channel is `🙋〛nowe_osoby` (`526132432655613974`); the announcements channel is `🥇〛plac_apelowy` (`706100154532364318`). The harvester reads this tool-local file explicitly, so it does not depend on the repository-root `.env`.

For the current 7BOW setup:

```dotenv
DISCORD_MEMBER_ROLE_IDS=526133207339368459,827554967103340585
DISCORD_EVENTS_CHANNEL_ID=526132432655613974
DISCORD_APEL_CHANNEL_ID=706100154532364318
```

These are `Członek Brygady` and `Weteran`. Members holding either role qualify; holding both produces both IDs in `matched_role_ids`.

## Usage

```cmd
cd tools\discord-parser
bun run harvest-members
```

Useful options:

```cmd
bun run harvest-members --limit 10          # smoke test
bun run harvest-members --include-bots      # debugging only
bun run harvest-members --include-pending   # debugging only
bun run harvest-members --output .\output\roster.json
```

Bots, pending members, and members without a qualifying role are excluded by default. The run prints counts for fetched, kept, bot, pending, and role-filtered members.

It also writes `output/discord-server-members.json`, a snapshot of **all** current guild members (not role-filtered). This file is used by `member-core` kick resolution to determine whether an account is still on the server.

## Membership Events Harvester

```cmd
cd tools\discord-parser
bun run harvest-events
```

This reads the `DISCORD_EVENTS_CHANNEL_ID` message history, caches every raw message in `cache/discord.sqlite`, and writes normalized join/leave/ban events to `output/discord-events.json`.

Useful options:

```cmd
bun run harvest-events --limit 100        # smoke test
bun run harvest-events --full            # rescan full channel history
bun run harvest-events --since 2025-01-01
bun run harvest-events --output .\output\events.json
```

The first run backfills the full channel. Later runs are incremental and fetch newer messages only, stopping at the newest cached message ID. Reruns are idempotent and upsert messages by `message_id`.

Recognized historical formats:

- Discord default system join messages (message type `7`)
- Carl-bot plain text joins/leaves/bans (2020-2021)
- ServerStats embed joins/leaves (October 2021 transition)
- Carl-bot embed joins/leaves/bans (current format)

Bans are preserved as a distinct `ban` event type. Bot-authored events remain in the output with `author_is_bot: true`. Messages with an unrecoverable deleted-user placeholder ID or no ID are listed under `unparsed` instead of being dropped. Human chatter, announcements, and unrelated bot/system messages are cached and counted as `other`.

`output/discord-events.json`:

```json
{
  "meta": {
    "guild_id": "123456789012345678",
    "guild_name": "7BOW",
    "channel_id": "526132432655613974",
    "channel_name": "🙋〛nowe_osoby",
    "fetched_at": "2026-12-26T00:00:00.000Z",
    "source": "auto",
    "message_count": 3799,
    "event_count": 3484,
    "join_count": 2022,
    "leave_count": 1290,
    "ban_count": 172,
    "other_count": 142,
    "unparsed_count": 173,
    "source_formats": {
      "discord_system": 167,
      "carl_bot_plain": 663,
      "serverstats_embed": 14,
      "carl_bot_embed": 2640
    },
    "oldest_message_at": "2018-12-22T20:23:30.301Z",
    "newest_message_at": "2026-12-25T15:51:33.069Z"
  },
  "events": [
    {
      "message_id": "1585946638663295027",
      "discord_id": "551342356667039744",
      "username": "massimo_marmoulade",
      "type": "join",
      "event_at": "2026-12-25T09:05:44.121Z",
      "source_format": "carl_bot_embed",
      "author_is_bot": true
    }
  ],
  "unparsed": []
}
```

The cache also feeds the local browser's **Discord messages** review page, where all messages (including legacy formats, chatter, and unparsed entries) can be filtered and inspected.

## plac_apelowy Kick Harvester

```cmd
cd tools\discord-parser
bun run harvest-apel
```

Reads `DISCORD_APEL_CHANNEL_ID` (`🥇〛plac_apelowy`), caches all raw messages in `cache/discord.sqlite`, and writes parsed kick events to `output/discord-apel-events.json`.

- Parses active kick announcements only: `zostaje wyrzucony/wyrzucona`, `zostają/zostaja wyrzuceni`, `zostają wyrzucone`, plus black-list follow-ups (`zostaje dodatkowo dodany do czarnej listy … po wyrzuceniu`) as a second kick.
- Classifies each kick as `kick_category: "inactivity"` or `"disciplinary"` based on reason keywords; raw reason text is preserved.
- Ignores promotions, medals, transfers, suspensions, degradations, permits, and chatter.
- Deduplicates repeated mentions within one clause; repeated kicks across different messages are separate events.
- Deleted-user placeholder mentions and name-only notices are emitted in `unresolved` instead of being imported.
- Supports `--full`, `--limit`, `--since`, `--channel`, `--output`; full history first, incremental afterward.

## Output

`output/discord-members.json`:

```json
{
  "meta": {
    "guild_id": "123456789012345678",
    "guild_name": "7BOW",
    "fetched_at": "2026-10-24T12:00:00.000Z",
    "source": "auto",
    "bot_user_id": "987654321098765432",
    "bot_user_name": "Clan Harvester",
    "fetched_count": 250,
    "kept_count": 246,
    "bot_count": 4,
    "pending_count": 0,
    "role_filtered_count": 12,
    "required_role_ids": [
      "526133207339368459",
      "827554967103340585"
    ]
  },
  "members": [
    {
      "discord_id": "123456789012345678",
      "username": "kamil",
      "global_name": "Kamil",
      "server_name": "KKamilS",
      "joined_at": "2020-04-12T18:00:00.000000+00:00",
      "matched_role_ids": [
        "526133207339368459"
      ]
    }
  ]
}
```

Fields:

- `discord_id` — stable Discord snowflake, stored as text.
- `username` — Discord account handle.
- `global_name` — Discord display name. Stays `null` when the account has no global display name.
- `server_name` — guild nickname. Stays `null` when the member has no server nickname; the tool does not fabricate one.
- `joined_at` — when the member joined this Discord server, as the raw Discord timestamp. This is not the clan join date and may be `null`.
- `matched_role_ids` — the configured qualifying roles the member holds, in configured order. Never empty in the output.

Members are sorted by server name (falling back to username), then by username and Discord ID.

## Handoff to member-core

The member database tool consumes this file:

```text
../member-core/
  import-discord-roster   -> output/members.sqlite
  prefill-nicknames       -> input/nicknames.csv
```

Run those commands from `tools/member-core/`.

## Cache

Raw roster snapshots are upserted into `cache/discord.sqlite` using Bun's native `bun:sqlite`. The cache preserves `first_seen_at`, refreshes `last_seen_at`, and records each roster run. It does **not** infer departures from absence.

The same cache stores every fetched message from the events channel in `channel_messages` (raw content, embeds, author, message type, timestamps, and classification), plus `channel_sync_state` and `event_runs` metadata for `harvest-events` and `harvest-apel`.

Existing cache files are migrated automatically: missing `global_name`, `joined_at`, and `matched_role_ids_json` columns are added with `ALTER TABLE`, as is `roster_runs.role_filtered_count`. No cache wipe is required. Older rows keep `null`/empty values until the next harvest updates them.

`cache/` and `output/raw/` are gitignored, as are `output/discord-events.json`, `output/discord-apel-events.json`, and `output/discord-server-members.json`.

## Validation

```cmd
cd tools\discord-parser
bun run typecheck
bun test
```

The tool has its own `package.json` and `tsconfig.json`. The repository-root `tsconfig.json` excludes `tools/`, so the app typecheck does not try to resolve tool-local dependencies.

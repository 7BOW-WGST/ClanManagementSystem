# Harvest Algorithms & Synthetic Events

This document records the data-processing rules used by the local harvest tools in `tools/`. It is the reference for how derived events are created, matched, classified, and regenerated.

Counts in this document are a snapshot from **2026-12-27** and will change as new Discord/War Thunder data is harvested.

## 1. Conventions

### Raw data is immutable

Harvesters write raw snapshots/caches:

- `tools/discord-parser/cache/discord.sqlite` — raw Discord channel messages, roster cache, sync state.
- `tools/discord-parser/output/discord-members.json` — current qualifying roster.
- `tools/discord-parser/output/discord-server-members.json` — all current guild members (for membership-presence checks).
- `tools/discord-parser/output/discord-events.json` — normalized `nowe_osoby` join/leave/ban events.
- `tools/discord-parser/output/discord-apel-events.json` — normalized `plac_apelowy` kick events.
- `tools/warthunder-parser/output/warthunder-accounts.json` — raw War Thunder snapshot.

Repairs and synthetic events are written **only** to `tools/member-core/output/members.sqlite`. Raw snapshots are never rewritten by repair commands.

### Event fields

- `event_at` — when an event happened according to the source. For synthetic events this is defined per algorithm below.
- `recorded_at` — when the importer/repair wrote the row (run timestamp); changes when an event is updated.
- `source` — `manual` or `auto`. All harvested/repaired rows use `auto`.
- `source_format` — provenance of the event/source template (`carl_bot_embed`, `plac_apelowy_kick`, `security_breach_repair`, etc.).
- Natural keys are deterministic so reruns update or skip rows instead of duplicating them.

### Current `source_format` values

| `source_format` | Where | Meaning |
|---|---|---|
| `discord_system` | `discord_group_events` | Discord default type-7 join notice |
| `carl_bot_plain` | `discord_group_events` | Carl-bot plain text join/leave/ban |
| `serverstats_embed` | `discord_group_events` | ServerStats embed join/leave |
| `carl_bot_embed` | `discord_group_events` | Carl-bot embed join/leave/ban |
| `security_breach_repair` | `discord_group_events` | Synthetic leave for 2021-04-23 breach |
| `plac_apelowy_kick` | `member_lifecycle_events` | Kick parsed from `plac_apelowy` |
| `plac_apelowy_kick_repair` | `discord_group_events` | Synthetic leave for unregistered kick leave |

## 2. Synthetic event catalogue

| Synthetic key | Table | Current count | Purpose |
|---|---|---:|---|
| `synthetic:security-breach:<incident_at>:<discord_id>` | `discord_group_events` | 172 | Missing leaves after the 2021-04-23 security breach |
| `synthetic:plac-kick:<kick_message_id>:<discord_id>` | `discord_group_events` | 92 | Missing Discord leave for a `plac_apelowy` kick |

### Synthetic row shape

Both synthetic repair types insert a `discord_group_events` row with:

- `event_type = 'leave'`
- `discord_id` = affected account
- `event_at` = incident/kick provenance timestamp (see sections below)
- `username = NULL`
- `source = 'auto'`
- `recorded_at` = time the repair ran
- `source_format` = repair label (`security_breach_repair` or `plac_apelowy_kick_repair`)

Synthetic rows are removed and recreated by their repair command on `--apply`; they are never created by raw harvesters.

---

## 3. Discord membership harvesting (`nowe_osoby`)

Channel: `🙋〛nowe_osoby` (`526132432655613974`).

Messages are fetched newest-first in pages of 100, cached raw in `channel_messages`, and re-analyzed on each run. Parsed events are written to `output/discord-events.json`.

### Format eras

1. **Discord default join system messages** — `message_type = 7`, author is the joining user. Join-only; no leave/ban.
2. **Carl-bot plain text** (2020-08-22 → 2021-10-18):
   - `🟢 <@id> dołączył do serwera.` → `join`
   - `🔴 <@id> wyszedł z serwera.` → `leave`
   - `🚫 <@id> został zbanowany na serwerze.` → `ban`
3. **ServerStats embeds** (2021-10-19 → 2021-10-26): join/leave embed descriptions with a mention and `ID użytkownika`.
4. **Carl-bot embeds** (current): join/leave/ban content with embed title and `ID użytkownika`; transition ban embeds with empty content.

### Rules

- `discord_id` comes from the mention/author ID and is cross-checked against `ID użytkownika` in embeds.
- **Deleted-user placeholder** `456226577798135808`:
  - If the embed has a real `ID użytkownika`, the embed ID is used (mention fallback was the placeholder).
  - If no real ID exists, the message is placed in `unresolved` with reason `deleted_user_placeholder`.
- A message with no recoverable user ID is `unresolved` (`no_user_id`).
- Non-event/chatter messages are classified `other`.
- Events are deduplicated by `message_id`; a message cannot produce two events.
- Human and bot/system formats are all retained; `author_is_bot` identifies the message author.

Current snapshot: **3,799 messages**, **3,484 events** (2,022 joins, 1,290 leaves, 172 bans), 142 other messages, 173 unresolved entries.

---

## 4. Persistent Discord accounts

`member-core` has three membership tables:

- `discord_accounts` — persistent platform accounts, `member_id` nullable; `in_latest_roster` records only presence in the latest qualifying Discord roster snapshot (not account ownership/current-account status).
- `discord_group_events` — Discord server membership events (join/leave/ban/synthetic repairs), keyed by `message_id`.
- `member_lifecycle_events` — clan lifecycle events (`join`/`leave`/`kick`); currently kicks from `plac_apelowy` and manual leaves.

Rules:

- Roster import (`import-discord-roster`) upserts accounts in the latest qualifying roster with `in_latest_roster = 1`, marks missing accounts `in_latest_roster = 0`, and never deletes platform accounts. `members.is_former` marks former member identities independently of platform account presence.
- `import-discord-events` imports `nowe_osoby` events; missing `discord_id` values are inserted as unlinked platform accounts (`member_id NULL`, `in_latest_roster = 0`).
- `import-apel-events` imports kicks into `member_lifecycle_events`; missing `discord_id` values are also created as unlinked accounts.
- No new `members` rows are invented for historical accounts; member history is derived by joining through `discord_accounts.member_id`.

Current snapshot: **1,705 Discord accounts** (183 linked, 1,522 unlinked), **182 members** (2 former: `181 Vexih@live`, `182 Foka333e`), **3,656 `discord_group_events`**, **470 `plac_apelowy` kicks + 1 manual leave**.


---

## 5. Security breach missing-leave repair (2021-04-23)

### Incident

On 2021-04-23 the logging bot was removed during a security breach; leave events after `03:40:10.750Z` were not recorded. The next available logs are default Discord joins later that morning.

### Candidate rule

For each `discord_id`:

1. Find its last event at or before `incident_at = 2021-04-23T03:40:10.750Z`.
2. It must be a `join`.
3. Look at the first event after `incident_at`:
   - If it is `leave`/`ban`, no synthetic row is needed.
   - If it is a `join` or there are no later events, insert a synthetic `leave`.

### Synthetic creation

- Command: `bun run add-discord-missing-leaves --at 2021-04-23T03:40:10.750Z --apply`
- `message_id`: `synthetic:security-breach:<incident_at>:<discord_id>`
- `event_at`: `incident_at`
- `source_format`: `security_breach_repair`
- `username`: carried from the preceding `join` event when available
- Idempotent by synthetic `message_id`; rerun inserts 0.

Applied result: **172 synthetic leaves** (108 accounts that later rejoined + 64 with no later events). The one account already banned later was excluded.

---

## 6. Member ID renumbering

Command:

```cmd
bun run renumber-members-by-join-date --creator-discord-id 394903131244462080 --apply
```

Rules:

1. Pin **WOJTEK885** (`discord_id 394903131244462080`) to `member_id = 1`.
2. Order all other members by their earliest `join` row in `discord_group_events`, then by earliest join `message_id`, then old `member_id`.
3. Assign contiguous IDs starting at 2.
4. Update `member_id` in `members`, `discord_accounts`, `nickname_events`, and `warthunder_accounts` in a transaction with deferred FK checks:
   - phase 1: move old IDs to temporary offset `old + (maxOld + 1_000_000)`;
   - phase 2: move temporary IDs to final new IDs.
5. Rewrite only the `member_id` column of `input/warthunder-links.csv` using the same old → new map.
6. Validate `PRAGMA foreign_key_check` clean.

Applied result: 180 members renumbered (`177` changed, `3` unchanged), WOJTEK885 = 1, Cevix = 2, Gregory = 3.

---

## 7. Member join-date display, unconfirmed join date, and unlinked Discord leave

`members.joined_at` is the effective clan join date with `joined_at_source`:

- `warthunder_squadron` — confirmed from War Thunder squadron join date.
- `manual` — confirmed manual entry (future).
- `discord_placeholder` — unconfirmed placeholder derived from Discord server history; flagged in the UI.

Derivation command: `bun run derive-clan-join-dates [--apply]`.

For each member, all linked `warthunder_accounts.squadron_joined_at` values are compared by UTC calendar date with all linked Discord `discord_group_events` `join` dates. A match is accepted when the WT squadron join date is the same date or exactly one day after a Discord join date. The earliest matching WT date is stored as `members.joined_at` with source `warthunder_squadron`; manual rows are skipped; all others keep the Discord placeholder and remain flagged.

Current snapshot: **67 members** confirmed from War Thunder `7BOW` squadron joins; **115 members** remain unconfirmed placeholders. All 67 current matches are single `7BOW` accounts; no member has multiple matching WT accounts.

The member list and member detail identity section use this **member identity join date**:

```text
if joined_at_source is warthunder_squadron or manual:
  Joined at = members.joined_at (confirmed; no placeholder flag)
else (discord_placeholder):
  if member has any member_lifecycle_events kick (plac_apelowy):
    Joined at = members.joined_at (last join placeholder)
  else:
    Joined at = earliest linked Discord join event (first join placeholder)
  fallback: members.joined_at when no join event exists (e.g. WOJTEK885)
  flag: unconfirmed join date
```

`members.joined_at` is populated from Discord guild-member `joined_at` (latest server join/rejoin) during roster import. The Discord accounts table on member detail shows this directly as **Last join**.

### Unlinked Discord leave flag

Separate from join-date confirmation, a member gets the **unlinked Discord leave** flag when they have a real Discord `leave`/`ban` event with no linked membership/kick event:

- `discord_group_events.event_type IN ('leave', 'ban')`
- no matching `member_kick_discord_links` row for that event
- exclude `source_format IN ('security_breach_repair', 'plac_apelowy_kick_repair')`

Interpretation: an unlinked Discord leave/ban event may mean the member left the server, or may be something else. It is a Discord-event completeness warning, not a join-date source flag. The badge appears near the member name on `/members`, in an alert near the member Discord section on `/members/:id`, and on matching rows in Discord membership history.

The two flags are independent: a member with a confirmed WT clan join date can still have unlinked Discord leave events. Current cross-tab: 91 placeholder-only, 62 WT-confirmed-only, 24 both, 5 WT-confirmed with unlinked Discord leave.

Current snapshot: **17** members display last join because of a `plac_apelowy` kick; **165** display first join; **29** members show the unlinked Discord leave flag (43 events). Confirmed WT-derived dates are unaffected by the placeholder rule; **115** members show the `unconfirmed join date` flag.

### Rejoined after kick

A currently active member with any `plac_apelowy` kick is flagged as `rejoined after kick` (former members with kicks, e.g. Foka333e, are excluded). If no `member_lifecycle_events` `join` row exists after the latest kick, the member also gets `missing_rejoin_event` and the detail view warns that the member is active again with no recorded join event.

Current snapshot: **16 active members** have `rejoined_after_kick` (15 inactivity, 1 disciplinary — Gregory #3); 13 have a later Discord `join` event, while 3 have no later Discord join but are in the latest roster: Gregory #3, aragon710 #18, Patrykos10 #54. All 16 currently have `missing_rejoin_event`.

## 8. `plac_apelowy` kick extraction

Channel: `🥇〛plac_apelowy` (`706100154532364318`).

Command: `bun run harvest-apel`.

### Parsing

- Split message content into lines and sentence clauses.
- Recognize active kick forms:
  - `zostaje wyrzucony` / `zostaje wyrzucona`
  - `zostają wyrzuceni` / `zostają wyrzucone`
  - typo `zostaja wyrzuceni`
  - past forms `został/została/zostali wyrzuconi…` when present
- A **black-list follow-up** (`<@id> zostaje dodatkowo dodany do czarnej listy … po wyrzuceniu`) is a **second kick** for that user, not part of the first one.
- Mention IDs before the kick verb become event subjects; repeated mentions in one clause are deduplicated.
- Repeated kicks across different messages remain separate events.
- Ignore promotions, medals, transfers, suspensions, degradations, permits, and chatter.
- A clause containing `wyrzuceniem`/warnings is not a kick unless an active kick pattern matches.

### Categories

Each kick gets `kick_category`:

- `inactivity`: `brak aktywności`, `nieaktywność`, `brak zainteresowania`, `brak kontaktu`, failure to leave `elew`, missing seasonal points, absence from mandatory missions.
- `disciplinary`: behavioral/disciplinary reasons such as toxicity, trolling, insults, aggression, teamkilling, „młyn”, leaking information, leaving to another clan, black-list follow-ups; also the fallback for other reasons.
- Raw `reason` text is always preserved.

### Unresolved

- `no_user_id` — name-only kicks (e.g. `Sylwia888`, 4-name notice) or vague statements.
- `deleted_user_placeholder` — mentions using `456226577798135808` without a recoverable real ID.

Event key: `plac_apelowy:<message_id>:kick:<discord_id>`.

Current snapshot: **393 messages**, **470 kicks** (431 inactivity, 39 disciplinary), 278 other, 10 unparsed messages, 31 unresolved entries.

---

## 9. Kick ↔ Discord leave resolution

Command: `bun run link-kick-discord-events --apply`.

Input: all `kick` rows in `member_lifecycle_events` plus the current all-members snapshot `output/discord-server-members.json`.

### Resolution values

- `linked` — real Discord `leave`/`ban` linked to the kick.
- `synthetic_leave` — no real leave registered; synthetic leave created at the `plac_apelowy` kick timestamp.
- `no_discord_leave` — no link and no synthetic leave; covers accounts still on server and accounts that left later after the next kick message.

### Algorithm

1. Group real Discord events by `discord_id`, excluding `security_breach_repair` and `plac_apelowy_kick_repair` rows.
2. Determine the **next kick message** timestamp after each kick message. This handles mass-kick messages edited over time: a leave before the next kick message belongs to the current kick message.
3. For each kick, with `T = kick.event_at`:
   - **Pre-kick window:** find a `leave`/`ban` for the same user within `15 minutes` before `T` and not already used. If found → `linked`, `match_method = pre_kick_window`.
   - Else look at the **first real membership event after T**:
     - `leave`/`ban` before the next kick message → `linked`, `match_method = before_next_kick_message`.
     - `leave`/`ban` at/after the next kick message → `no_discord_leave`, `match_method = left_after_next_kick_message`. The later leave stays as a normal unlinked Discord event.
     - `join` → missing leave → `synthetic_leave`, `match_method = missing_leave_later_join`.
   - If there is no later event:
     - `discord_id` is in the current guild member snapshot → `no_discord_leave`, `match_method = still_on_server`.
     - otherwise → `synthetic_leave`, `match_method = missing_leave_not_on_server`.
4. Each real Discord leave/ban can be linked to at most one kick (`UNIQUE` on `discord_event_message_id`).

### Synthetic kick-leave creation

- `message_id`: `synthetic:plac-kick:<kick_message_id>:<discord_id>`
- `event_type`: `leave`
- `event_at`: `kick.event_at` (the `plac_apelowy` kick message timestamp)
- `username`: `NULL`
- `source_format`: `plac_apelowy_kick_repair`
- `source`: `auto`
- Link row: `resolution = synthetic_leave`, `time_delta_seconds = 0`, `match_method` = `missing_leave_later_join` or `missing_leave_not_on_server`

### Link table

```sql
CREATE TABLE member_kick_discord_links (
  kick_event_key TEXT PRIMARY KEY REFERENCES member_lifecycle_events(event_key),
  resolution TEXT NOT NULL CHECK (resolution IN ('linked', 'synthetic_leave', 'no_discord_leave')),
  discord_event_message_id TEXT UNIQUE REFERENCES discord_group_events(message_id),
  time_delta_seconds INTEGER,
  match_method TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'auto',
  linked_at TEXT NOT NULL
);
```

For `no_discord_leave`, `discord_event_message_id` and `time_delta_seconds` are `NULL`.

### Rebuild behavior

On `--apply`, inside one transaction:

1. Delete previous auto-generated link rows.
2. Delete previous `plac_apelowy_kick_repair` synthetic leaves.
3. Insert needed synthetic leaves.
4. Insert all resolution/link rows for all kicks.
5. Run `PRAGMA foreign_key_check`.

Dry run performs no writes.

Current snapshot: **470 kicks**: **322 linked**, **92 synthetic_leave**, **56 no_discord_leave**.

Method breakdown: `pre_kick_window: 7`, `before_next_kick_message: 315`, `left_after_next_kick_message: 47`, `missing_leave_later_join: 19`, `missing_leave_not_on_server: 73`, `still_on_server: 9`.

---

## 10. Unmatched identities and unresolved cases

Snapshot date: **2026-12-27**. These are intentionally preserved gaps, not silent drops.

### Unlinked Discord accounts (`member_id NULL`)

| Case | Count | Notes |
|---|---:|---|
| Unlinked Discord accounts | 1,522 | Persistent `discord_accounts` rows, `member_id NULL`, `in_latest_roster = 0` |
| Unlinked accounts with `username NULL` | 318 | Source messages had no display name; not duplicate rows from `plac_apelowy` |
| Unlinked accounts with no `join` event | 87 | Have other Discord group events (leave/ban) only |
| Unlinked accounts with `plac_apelowy` kicks | 415 accounts / 452 kick events | Kick history preserved and resolvable, but not tied to a member identity |
| Real leave/ban events on unlinked accounts not linked to kicks | 1,139 | Historical server membership churn outside tracked member identities |

Rules:

- Both event importers key accounts by `discord_id` (`PRIMARY KEY`) and use `INSERT OR IGNORE`, so the same Discord account seen in both `nowe_osoby` and `plac_apelowy` is one row, never duplicated.
- All imported `plac_apelowy` kick events have an explicit numeric `discord_id` from the message mention. Name-only kick notices are not inserted into `discord_accounts`.
- A real person can still have multiple platform identities if they use multiple Discord accounts; those are separate `discord_id` rows and are not auto-merged.
- Unlinked accounts are not listed in `/members`; their events are visible in raw `/discord/messages` and the member database.
- When the account later appears in the qualifying Discord roster, `import-discord-roster` assigns a new `member_id` and upserts the same `discord_accounts` row; all history keyed by `discord_id` becomes tied automatically.

### `nowe_osoby` unparsed messages

Total: **173**.

| Reason | Count | Examples |
|---|---:|---|
| Discord deleted-user placeholder as system author | 45 | Default type-7 joins from deleted accounts |
| Event mention uses deleted-user placeholder without recoverable ID | 126 | Carl-bot mentions using `456226577798135808` |
| Event message has no resolvable user ID | 2 | `@tomash67.` leave, `@PolskiMinistrant` leave |

Handling:

- Not imported into `discord_group_events`/`discord_accounts`.
- Stored in `output/discord-events.json` under `unparsed`.
- Visible in `/discord/messages` with the `unparsed` filter.
- The placeholder ID `456226577798135808` is never treated as a real account identity; embed `ID użytkownika` recovers the real ID when available.

### `plac_apelowy` unresolved kicks

Total: **31**.

| Reason | Count | Details |
|---|---:|---|
| `deleted_user_placeholder` | 28 | Mentions using `456226577798135808` without a real embed ID |
| `no_user_id` | 3 | Name-only or vague notices |

No-ID messages:

- `739448460696223755` — 4 names: `ktelesnikcki6208`, `krysmus`, `Kitek`, `NoBiceps_PL`
- `795413975209607208` — `Sylwia888`
- `810613244812722217` — vague nickname-mismatch mass kick with no names

Handling:

- Not imported into `member_lifecycle_events` and not tied to any member identity.
- Preserved in `output/discord-apel-events.json` under `unresolved` and in the raw channel cache.
- None of the listed names currently match a member nickname; they require manual resolution if ever needed.

### Kick ↔ Discord resolution gaps

Current kick resolutions: **322 `linked`**, **92 `synthetic_leave`**, **56 `no_discord_leave`** (470 total).

- `no_discord_leave` splits into:
  - **47** left later after the next kick message; the later real leave/ban remains in `discord_group_events` unlinked to the kick
  - **9** still on server; access lost only
- **29 members** (27 current + 2 historical) have the **unlinked Discord leave** flag because they have real Discord leave/ban events not linked to a kick/membership event (**43** such events on linked accounts). Synthetic `security_breach_repair` and `plac_apelowy_kick_repair` rows are excluded from this flag.
- **14 kick accounts** have no Discord `join` event at all; kick history exists but Discord join history is missing.

### War Thunder filtered/unresolved accounts

- Snapshot `warthunder-accounts.json`: **199 accounts**, **0 unresolved** lookups.
- Member database: **158 War Thunder accounts**, all linked (`member_id` non-null).
- **40** open-squadron (`7BOWs`) snapshot accounts are filtered from the DB and tracked in `input/warthunder-open-allowlist.csv`.
- Allowlist file: **47 rows**, **7** currently `allow=true` (including former-member examples `Vexih@live` and `Foka333e`).
- Stale snapshot case: `Gometek` (`39829941`, `7BOWr`) exists in `warthunder-accounts.json` but was manually removed from `members.sqlite`; re-harvest before the next import to avoid re-inserting.

## 11. War Thunder open-squadron filtering

- Harvest metadata marks squadrons with `open: true | false` (`7BOWs` is open).
- During `import-warthunder-accounts`, an account from an open squadron is kept only if:
  1. it already exists in `warthunder_accounts`,
  2. it matches a member, or
  3. its `wt_id` is allowlisted in `input/warthunder-links.csv` or `input/warthunder-open-allowlist.csv`.
- Otherwise it is skipped and reported as `filtered`; filtered accounts are merged into `input/warthunder-open-allowlist.csv` with `allow=false`, preserving existing manual choices.
- Setting `allow=true` admits the account on the next import; `--dry-run` never modifies the allowlist file or database.
- Closed-squadron accounts keep the older behavior: unmatched accounts are inserted with `member_id NULL` for manual linking.

---

## 12. War Thunder squadron monitoring

Two separate tools split status monitoring from squadron-battles tracking.

### 12.1 Squadron status monitoring (`warthunder-status-parser`)

Tool: `tools/warthunder-status-parser`. Standalone status/roster diff checker for all three
squadrons: `7BOW` (`1039903`), `7BOWs` (`1093515`), `7BOWr` (`1060763`).

- **Schedule:** `monitor` polls every 10 minutes aligned to clock boundaries (`:10`, `:20`,
  `:30`, ...) with jitter (`WTS_POLL_JITTER_MS`, default 15 s). `poll` performs one cycle.
- **Primary source:** ThunderAPI `GET /v1/clans/{clanId}` and
  `GET /v1/clans/leaderboard/{clanId}`:
  - members keyed by stable `uid` with nickname, rank/role, `joined_at`
  - decimal `member_ratings.<uid>.dr_era5_hist`; omitted entries are stored as `0`
  - member `activity` as a measured metric only (not linked to SQB)
  - squadron `astat` rating/battles/wins/kills/deaths/flight time/activity
  - 1-based leaderboard `pos`
  - season metadata when present
- **Fallback:** public squadron page and public leaderboard JSON when ThunderAPI fails for a
  squadron. Fallback snapshots are marked `source = 'public'` and reuse known nickname→UID
  mappings.
- **Tracked changes:** joins, leaves, cross-squadron transfers by `uid`, nickname changes,
  role/rank changes, `joined_at` changes, decimal personal rating changes, activity changes,
  squadron stats/leaderboard position changes, season resets, and source switches.
- **Source baseline reset:** switching `thunderapi` ↔ `public` records `source_changed` and
  updates the baseline without diffing metrics, so rounded public integers are never compared
  against ThunderAPI decimals.
- **Not tracked here:** SQB battles/sessions, churn metrics, and `wt-profile-tool`.

`bun run monitor` projects 6 ThunderAPI requests per 10 minutes (3 squadrons × 2 endpoints).
Requests are paced, retried on `429`/`5xx` with backoff, and optionally use Bearer auth.

Storage (`tools/warthunder-status-parser/output/warthunder-status.sqlite`): `poll_runs`,
`squadron_state`, `member_state`, `status_events`; JSONL feed
`output/warthunder-status-events.jsonl` (`type: "wt_status_event"`).

### 12.2 Squadron battles monitoring (`sqb-parser`)

Tool: `tools/sqb-parser`.

#### Sources

- ThunderAPI (primary clan/member state for 7BOW `1039903`):
  `GET https://thunderapi.mahoyoshino.hu/v1/clans/1039903`
  - members with `uid`, nickname, rank, `joined_at`
  - decimal `member_ratings.<uid>.dr_era5_hist` (missing treated as `0`)
  - squadron `astat` counters (rating, battles, wins, air/ground kills, deaths, flight time)
- Public leaderboard JSON (always used for transactions/opponents):
  `GET https://warthunder.com/en/community/getclansleaderboard/dif/_hist/page/<N>/sort/dr_era5`
  - 20 squadrons per page, sorted by `dr_era5_hist`
  - `astat`: `dr_era5_hist`, `battles_hist`, `wins_hist`, `akills_hist`, `gkills_hist`, `deaths_hist`, `ftime_hist`
  - `transactions`: 100-entry ring of 63-bit IDs
- Public 7BOW clan page (fallback when ThunderAPI fails):
  `https://warthunder.com/en/community/claninfo/7%20Brygada%20Obrony%20Wybrzeza`
  - squadron rating
  - member username, personal clan rating, role, join date

Member `Activity` is **not** used for SQB battle detection; it is an all-battle metric tracked by
the status harvester instead.

#### Session windows and schedule

Fixed UTC session constants (not dynamic):

| Session | Window | Env toggle | Default |
|---|---|---|---|
| EU | `14:00-22:00 UTC` | `SQB_MONITOR_EU` | `true` |
| NA | `01:00-07:00 UTC` | `SQB_MONITOR_NA` | `false` |

`bun run monitor` polls every minute only while an enabled window is active and for 60 minutes
after session end (`SQB_SESSION_GRACE_MINUTES`); otherwise it idles until the next window start.
`bun run poll` performs one cycle regardless of the schedule.

#### Baseline, independent source states, and reconciliation

1. Fetch ThunderAPI clan/member state (or fall back to the public clan page on failure).
2. Locate 7BOW's leaderboard row: previous `pos` page hint (±4 pages), rating approximate binary-search fallback with wider nearby page scan (source ratings can differ during lag).
3. Fetch nearby leaderboard pages covering the leaderboard rating ±1000 (default), capped by `SQB_MAX_OPPONENT_PAGES`.
4. Clan-source and leaderboard fetches must succeed. Network/parse failures are logged as failed polls; a rating mismatch is normal source lag and never fails the poll.
5. First successful poll records the baseline in `member_state`, `clan_page_state` (with `source`), and `leaderboard_clans`; no event.
6. Each source is diffed against its own previous state every successful poll:
   - **Clan source**: member rating/roster/role/join-date changes plus `rating_before -> rating_after` from `clan_page_state`.
     - A source switch (`thunderapi` ↔ `public`) resets the clan/member baseline silently without metric diffs, because rounded public integers and ThunderAPI decimals are not comparable.
     - Roster-only change (rating unchanged, no member rating changes) emits `roster_change` immediately.
     - Rating/member-rating changes become pending `clan_observations` with child rows in `clan_observation_members`.
   - **Leaderboard**: target row vs stored `leaderboard_clans` row.
     - If battles, wins, or rating changed, store a pending `leaderboard_observations` row with rating transition and stat/position deltas; new transaction IDs go to `leaderboard_observation_transactions`.
     - `astat`-only changes without battle/win/rating change update state but do not create an observation.
     - Pure transaction-ring change without battle/win/rating change updates state and is ignored.
7. Reconciliation matches pending observations from both sources by rating transition:
   - Pending observations for each source form chains by `rating_after == next.rating_before`.
   - Start from the earliest pending observation of each source; require equal `rating_before`.
   - Find the earliest common `rating_after` reachable as a prefix chain on both sides.
   - One-to-one or chain-merged observation sets create one combined `sqb_events` row. Member changes are aggregated by username; leaderboard deltas are summed; transaction rows are copied to `sqb_event_transactions`.
   - Observations are marked `matched` with `matched_event_id`; unmatched observations stay pending and appear in `status`.

Combined event classification:

| Condition | `event_type` |
|---|---|
| any chained leaderboard observation has `battles_hist` or `wins_hist` decrease | `season_reset` |
| summed `battles_delta > 0` | `battle` |
| rating delta or member rating change without battle increase | `rating_adjustment` |
| only roster/role/join-date changed | `roster_change` |

Combined events store `clan_observation_count`, `leaderboard_observation_count`, `source`,
`provenance` (`observed_window`), and `confidence` (`single_battle`, `aggregate_window`, or
`partial`).

#### Per-battle placeholder records

- Every detected battle is registered separately in `sqb_battles` (and the `battles` array of the JSONL event), linked to its aggregate event.
- `provenance = 'observed_window'`; `confidence = 'single_battle'` only when the event has `battles_delta = 1`, otherwise `aggregate_window`.
- `result` and per-battle `rating_before/after/delta` are stored only for a single-battle window. Batched windows leave them `NULL`; the tool never invents per-battle win/loss or rating splits.
- Opponent fields are attached only for a single-battle window with exactly one resolved transaction (`opponent_resolution = 'transaction_ring'`). Transaction-ring entries are best-effort opponent links, not guaranteed one-per-battle.
- Per-member decimal rating deltas remain stored once per event on `sqb_event_members` as observed over the whole matched window.

#### Transaction ring and opponent resolution

- Transaction IDs exceed JavaScript's safe integer range; the parser quotes/canonicalizes them before parsing and stores exact decimal strings.
- New ring IDs are `current` entries not present in `previous` (preserves appended order).
- For a leaderboard observation with battle increase, each new transaction ID is searched in the other tracked nearby leaderboard rows.
- If exactly one opponent contains the ID, it is stored on the observation transaction with `resolution_status='resolved'`, `resolution_method='poll'`, and copied into `sqb_event_transactions` when the observation is matched into an event.
- Opponent rating/stat deltas are recorded only if that opponent row was also present in the previous poll (`last_seen_poll_id` matches the previous successful poll); otherwise delta fields stay `NULL`.
- If no opponent matches, the transaction is stored as `pending` on the observation and retried against current nearby rows on later polls (`resolution_method='retry'`). Transfers to event transactions preserve status.
- Pending transactions are retried in both tables: pending event transactions and transactions of still-pending leaderboard observations.
- When pending transactions accumulate to `SQB_AUTO_RESOLVE_PENDING_THRESHOLD` (default 2), polling automatically runs a wider backfill scan (`SQB_AUTO_RESOLVE_MAX_PAGES`, default 24). `bun run resolve-opponents` remains available for wider manual scans (`resolution_method='scan'`). Late resolution records identity but leaves opponent rating/stat deltas `NULL` because there is no before-battle snapshot.
- Multiple candidates or no candidates leave the transaction pending/informational; the tool never guesses an opponent.

#### Player submissions (stub)

`bun run panel-stub` serves a read-only Bootstrap page listing planned Discord-authorized input
fields and validation states; auth/write endpoints and validation are deferred. `session_submissions`
and `point_change_submissions` tables reserve storage separate from observed data. Planned inputs:
replay session ID, optional map/opponent/result, submitter Discord ID, per-player point changes,
and evidence. Planned validation states include `pending_validation`, `resolved_session`,
`unresolved_matching_review`, `consistent_with_observed_window`, `partially_consistent`,
`conflict`, and `insufficient_evidence`. Submitted values never overwrite observed snapshots.
Discord voice monitoring (channels `830776084818952202`, `830775764671528981`) is deferred and
will use Gateway voice-state events as evidence only; uncertain matches request clarification.

#### Participants and 0-rated losses

- `sqb_event_members.participated = 1` when the member was present before and after and their personal rating changed on a `battle` event.
- On a win, even 0-rated members gain rating, so they are detected.
- On a loss, a member at personal rating `0` stays at `0`. Snapshot data has no per-member battle count/lineup, so these participants cannot be detected.
- Participant lists on losses may therefore be incomplete; no heuristic (such as activity) is used to fill the gap.
- If multiple battles finish between polls or are chained during reconciliation, per-member rating deltas are aggregated across the matched event window; transaction IDs still identify each new battle ID/opponent independently and placeholders remain unresolved.
- The clan source and leaderboard can lag independently during active SQB; for example on 2026-12-27 the clan page showed rating 28919 while the leaderboard showed 29057 then 28855/625 battles. Unmatched observations stay pending until both sources cover the same rating path; source changes are never dropped and polls do not fail because of mismatch.

#### Public data limits

- The Gaijin replay/battle-search page redirects anonymous requests to login, and anonymous `/en/api/replay` returns empty results.
- Replay CDN files are public only when the session ID is already known. Transaction IDs are not session IDs and cannot be derived into one.
- Transactions identify a battle between two squadrons; they contain no player dimension and no public endpoint maps them to lineups/scoreboards.
- Map, vehicles, per-player kills/deaths/captures/score, exact end time, and enemy lineup therefore remain unavailable without a replay source or authentication.

Initial live baseline on 2026-12-27: 7BOW leaderboard `pos=101`, rating `29057`, battles `622`, wins `275`, members `124`; immediate idle polls recorded no state change. Later live polls during source lag recorded pending clan/leaderboard observations and resolved 3 pending opponents via `resolve-opponents` scan. On 2026-12-30 a ThunderAPI-primary live baseline recorded rating `30707`, battles `693`, wins `313`, 126 members, source `thunderapi`.

#### Storage

`tools/sqb-parser/output/sqb.sqlite`:

- `poll_runs`
- `clan_page_state`
- `member_state`
- `leaderboard_clans`
- `clan_observations`
- `clan_observation_members`
- `leaderboard_observations`
- `leaderboard_observation_transactions`
- `sqb_events`
- `sqb_battles`
- `sqb_event_transactions`
- `sqb_event_members`
- `session_submissions`
- `point_change_submissions`

`tools/sqb-parser/output/sqb-events.jsonl` (append-only): `sqb_event` records (with embedded
`battles`) and `opponent_resolved` follow-ups (`event` or `leaderboard_observation` scope).

### 12.3 Squadron log snapshots (`warthunder-logs-parser`)

Tool: `tools/warthunder-logs-parser`. Snapshots ThunderAPI squadron logs for `7BOW`
(`1039903`), `7BOWs` (`1093515`), and `7BOWr` (`1060763`), focused on kick/leave, accepted
members, and role changes.

- **Endpoint:** `GET /v1/clans/logs/{clanId}?limit=<n>&fromEntry=<last_log>`.
- **Auth / coverage:** ThunderAPI only returns member kick/leave/accept/role logs when the
  request uses a Bearer token for an account currently in that squadron; otherwise it filters
  to `create;info`. Optional per-squadron tokens:
  `WTL_THUNDERAPI_TOKEN_7BOW`, `WTL_THUNDERAPI_TOKEN_7BOWs`, `WTL_THUNDERAPI_TOKEN_7BOWr`
  (plus fallback `WTL_THUNDERAPI_TOKEN`). Each harvest records `auth_mode` per squadron:
  `member_token`, `info_only`, or `info_only_fallback` (token rejected and retried anonymously).
  Tokens are kept alive by activity; no email/password or 2FA automation is implemented.
- **Pagination:** pages newest → oldest using `last_log` as `fromEntry`. ThunderAPI returns
  HTTP `500` when the requested page size exceeds available logs from that mark (including
  short histories and end-of-history), so the harvester halves the page size and retries the
  same page; persistent `500` at page size `1` ends history with a warning. A short page is
  not treated as end-of-history because ThunderAPI drops upstream log entries with unknown
  action types; pagination continues while `last_log` advances. `429` retries use longer
  backoff and honor `Retry-After`; transient `502`/`503`/`504` are retried with backoff.
  Default request delay is 2 s to stay under the shared 30/minute clan rate limit during full
  backfills. Stops on empty page, missing/repeated mark, page cap, or tail error; one squadron
  failing does not abort the others.
- **Normalization:**
  - action `0` Kick user/Leave → `member_left` when no admin or admin equals affected,
    otherwise `member_kicked`
  - action `1` Accept membership request → `member_accepted`
  - action `2` Role change → `role_changed` with old/new role (`roleChange` or `role_change`)
  - action `3` Rejected membership request → `applicant_rejected` + comment
  - action `4` Squadron info changed → `info_changed` + changed fields
  - action `5` Squadron created → `clan_created` + info object
  - unknown actions → `other`, raw JSON retained
- **Dedupe:** log entries have no API ID; synthetic SHA-256 fingerprint of canonical raw JSON
  plus a duplicate index (assigned oldest→newest) preserves identical entries and stays stable
  across runs.
- **Storage:** `tools/warthunder-logs-parser/cache/warthunder-logs.sqlite` (`harvest_runs`,
  `clan_fetch_runs`, `clan_logs`, `wt_log_identities`) and
  `tools/warthunder-logs-parser/output/warthunder-logs.json` (latest full snapshot with metadata
  and raw entries). `wt_log_identities` is rebuilt from non-rejection log events with an
  affected WT UID: latest observed nickname only (no nickname history), first/last seen, event
  count, action counts, and squadrons. Applicant rejections are excluded.
- **Data browser:** `/warthunder/logs` shows coverage metadata, action counts, filterable and
  paginated logs (squadron, event type, member match, search), and raw JSON details. Admin and
  affected WT UIDs are joined read-only to member-core `warthunder_accounts.wt_id`; only exact
  UID matches link to `/members/:id`. Nickname/name-change matching is intentionally out of
  scope. `applicant_rejected` events remain raw log entries, are never matched to member
  identities (even when the affected UID exists in member-core), and are excluded from
  matched/unmatched member counts. On 2026-12-30 the full 7BOW logs matched 149 distinct
  affected WT UIDs / 344 non-rejection events exactly, with all admin events linked to their
  member accounts. `/warthunder/log-identities` lists the `wt_log_identities` projection with
  matched/unmatched filtering; applicant rejections are excluded. `/members/:id` shows a
  Squadron log history section built from `clan_logs` for the member's exact linked
  `warthunder_accounts.wt_id` values (admin or affected side; applicant rejections excluded as
  affected matches; latest 100 events with total count and link to filtered logs).

Live baseline on 2026-12-30 (anonymous `info_only`): 380 logs total — 7BOW 300, 7BOWs 46,
7BOWr 34; all returned entries were `info_changed` until member tokens are configured.

---

## 13. Command reference

| Command | Location | Purpose |
|---|---|---|
| `bun run harvest-members` | `tools/discord-parser` | Roster + all-server-members snapshot |
| `bun run harvest-events` | `tools/discord-parser` | `nowe_osoby` join/leave/ban events |
| `bun run harvest-apel` | `tools/discord-parser` | `plac_apelowy` kick events |
| `bun run import-discord-roster` | `tools/member-core` | Current roster → `members`/`discord_accounts` |
| `bun run import-discord-events` | `tools/member-core` | `nowe_osoby` → `discord_group_events` |
| `bun run import-discord-links` | `tools/member-core` | Manually link historical Discord accounts (`discord_id,member_id`) |
| `bun run import-apel-events` | `tools/member-core` | `plac_apelowy` → `member_lifecycle_events` |
| `bun run add-discord-missing-leaves` | `tools/member-core` | Synthetic security-breach leaves |
| `bun run link-kick-discord-events` | `tools/member-core` | Resolve kicks ↔ Discord leave/ban and synthetic leaves |
| `bun run derive-clan-join-dates` | `tools/member-core` | Derive confirmed WT-based clan join dates; flag Discord placeholders |
| `bun run renumber-members-by-join-date` | `tools/member-core` | Renumber member IDs by first Discord join |
| `bun run harvest` | `tools/warthunder-parser` | War Thunder roster snapshot |
| `bun run import-warthunder-accounts` | `tools/member-core` | War Thunder accounts + open-squadron filtering |
| `bun run poll` | `tools/warthunder-status-parser` | One 3-squadron status snapshot + diff |
| `bun run monitor` | `tools/warthunder-status-parser` | Aligned 10-minute status polling with jitter |
| `bun run status` | `tools/warthunder-status-parser` | Latest squadron snapshots and status events |
| `bun run poll` | `tools/sqb-parser` | One 7BOW SQB state fetch + diff |
| `bun run monitor` | `tools/sqb-parser` | Minute SQB polling in enabled session windows + 60m grace |
| `bun run status` | `tools/sqb-parser` | Latest SQB state, placeholders, and recent events |
| `bun run resolve-opponents` | `tools/sqb-parser` | Wider scan for pending opponent transaction IDs |
| `bun run panel-stub` | `tools/sqb-parser` | Read-only player submissions stub page |
| `bun run harvest` | `tools/warthunder-logs-parser` | ThunderAPI squadron log snapshot (all 3 squadrons) |
| `bun run status` | `tools/warthunder-logs-parser` | Latest log harvest coverage, counts, recent kick/accept/role logs |

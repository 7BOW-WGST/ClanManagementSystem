import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { DataPaths } from './data'

export function createTempPaths(): { dir: string; paths: DataPaths } {
  const dir = mkdtempSync(join(tmpdir(), 'cms-data-browser-'))
  return {
    dir,
    paths: {
      memberDbPath: join(dir, 'members.sqlite'),
      discordRosterPath: join(dir, 'discord-members.json'),
      discordEventCachePath: join(dir, 'discord.sqlite'),
      warthunderAccountsPath: join(dir, 'warthunder-accounts.json'),
    },
  }
}

export function writeMemberDb(path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path, { create: true })
  try {
    db.exec(`
      CREATE TABLE members (
        member_id INTEGER PRIMARY KEY,
        nickname TEXT NOT NULL,
        joined_at TEXT,
        is_former INTEGER NOT NULL DEFAULT 0 CHECK (is_former IN (0, 1)),
        joined_at_source TEXT NOT NULL DEFAULT 'discord_placeholder'
          CHECK (joined_at_source IN ('discord_placeholder', 'warthunder_squadron', 'manual'))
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
        resolution TEXT NOT NULL CHECK (resolution IN (
          'linked',
          'synthetic_leave',
          'no_discord_leave'
        )),
        discord_event_message_id TEXT UNIQUE REFERENCES discord_group_events(message_id),
        time_delta_seconds INTEGER,
        match_method TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'auto',
        linked_at TEXT NOT NULL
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
    `)

    db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (?, ?, ?)', [
      1,
      'Alpha',
      '2024-01-01T00:00:00.000Z',
    ])
    db.run('INSERT INTO members (member_id, nickname, joined_at) VALUES (?, ?, ?)', [
      2,
      'Bravo',
      null,
    ])

    db.run(
      `INSERT INTO discord_accounts (
        discord_id, member_id, username, global_name, server_name, joined_at
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        '1001',
        1,
        'alpha_d',
        'Alpha Global',
        'Alpha Server',
        '2023-12-31T12:00:00.000000+00:00',
      ],
    )
    db.run(
      `INSERT INTO discord_accounts (
        discord_id, member_id, username, global_name, server_name, joined_at
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      ['1002', 2, 'bravo_d', null, 'Bravo Server', null],
    )

    db.run(
      `INSERT INTO warthunder_accounts (
        wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        '9001',
        1,
        'AlphaWT',
        'main',
        '7BOW',
        'Commander',
        '2022-01-02T00:00:00.000Z',
      ],
    )
    db.run(
      `INSERT INTO warthunder_accounts (
        wt_id, member_id, username, ownership_type, squadron, squadron_role, squadron_joined_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['9002', null, 'UnlinkedWT', 'utility', '7BOWs', null, '2021-05-05T00:00:00.000Z'],
    )

    db.run(
      `INSERT INTO nickname_events (
        nickname_event_id, member_id, nickname, event_at, source, recorded_at, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [1, 1, 'AlphaOld', '2024-01-01T00:00:00.000Z', 'manual', '2024-01-01T00:00:00.000Z', 'owner'],
    )
    db.run(
      `INSERT INTO nickname_events (
        nickname_event_id, member_id, nickname, event_at, source, recorded_at, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [2, 1, 'Alpha', '2024-06-01T00:00:00.000Z', 'manual', '2024-06-02T00:00:00.000Z', 'owner'],
    )

    db.run(
      `INSERT INTO discord_group_events (
        message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'auto', ?)`,
      [
        '7000',
        '1001',
        'join',
        '2023-06-01T00:00:00.000Z',
        'AlphaD',
        'carl_bot_embed',
        '2026-01-01T00:00:00.000Z',
      ],
    )
    db.run(
      `INSERT INTO discord_group_events (
        message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'auto', ?)`,
      [
        '7001',
        '1001',
        'join',
        '2024-01-01T00:00:00.000Z',
        'AlphaD',
        'carl_bot_embed',
        '2026-01-01T00:00:00.000Z',
      ],
    )
    db.run(
      `INSERT INTO discord_group_events (
        message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'auto', ?)`,
      [
        '7002',
        '1001',
        'leave',
        '2024-02-01T00:00:00.000Z',
        'AlphaD',
        'carl_bot_embed',
        '2026-01-01T00:00:00.000Z',
      ],
    )
    db.run(
      `INSERT INTO discord_group_events (
        message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'auto', ?)`,
      [
        '7003',
        '1002',
        'join',
        '2023-12-01T00:00:00.000Z',
        'bravo_d',
        'discord_system',
        '2026-01-01T00:00:00.000Z',
      ],
    )
    db.run(
      `INSERT INTO discord_group_events (
        message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'auto', ?)`,
      [
        '7004',
        '1002',
        'leave',
        '2024-03-01T00:00:00.000Z',
        'bravo_d',
        'carl_bot_embed',
        '2026-01-01T00:00:00.000Z',
      ],
    )

    db.run(
      `INSERT INTO member_lifecycle_events (
        event_key, message_id, discord_id, event_type, event_at, reason, kick_category,
        source_format, source, recorded_at
      ) VALUES (?, ?, ?, 'kick', ?, ?, ?, ?, 'auto', ?)`,
      [
        'plac_apelowy:7101:kick:1001',
        '7101',
        '1001',
        '2024-01-10T00:00:00.000Z',
        'za brak aktywności',
        'inactivity',
        'plac_apelowy_kick',
        '2026-01-01T00:00:00.000Z',
      ],
    )
    db.run(
      `INSERT INTO member_lifecycle_events (
        event_key, message_id, discord_id, event_type, event_at, reason, kick_category,
        source_format, source, recorded_at
      ) VALUES (?, ?, ?, 'kick', ?, ?, ?, ?, 'auto', ?)`,
      [
        'plac_apelowy:7102:kick:1001',
        '7102',
        '1001',
        '2024-09-16T19:16:39.007Z',
        'za pisanie wyjątkowych głupot po wyrzuceniu',
        'disciplinary',
        'plac_apelowy_kick',
        '2026-01-01T00:00:00.000Z',
      ],
    )
    db.run(
      `INSERT INTO discord_group_events (
        message_id, discord_id, event_type, event_at, username, source_format, source, recorded_at
      ) VALUES (?, ?, 'leave', ?, NULL, 'plac_apelowy_kick_repair', 'auto', ?)`,
      [
        'synthetic:plac-kick:7102:1001',
        '1001',
        '2024-09-16T19:16:39.007Z',
        '2026-01-01T00:00:00.000Z',
      ],
    )
    db.run(
      `INSERT INTO member_kick_discord_links (
        kick_event_key, resolution, discord_event_message_id, time_delta_seconds,
        match_method, source, linked_at
      ) VALUES (?, 'linked', ?, ?, 'before_next_kick_message', 'auto', ?)`,
      [
        'plac_apelowy:7101:kick:1001',
        '7002',
        1900800,
        '2026-01-01T00:00:00.000Z',
      ],
    )
    db.run(
      `INSERT INTO member_kick_discord_links (
        kick_event_key, resolution, discord_event_message_id, time_delta_seconds,
        match_method, source, linked_at
      ) VALUES (?, 'synthetic_leave', ?, 0, 'missing_leave_not_on_server', 'auto', ?)`,
      [
        'plac_apelowy:7102:kick:1001',
        'synthetic:plac-kick:7102:1001',
        '2026-01-01T00:00:00.000Z',
      ],
    )
  } finally {
    db.close()
  }
}

export function writeDiscordEventCache(path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path, { create: true })
  try {
    db.exec(`
      CREATE TABLE channel_messages (
        guild_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        author_id TEXT,
        author_username TEXT,
        author_global_name TEXT,
        author_is_bot INTEGER NOT NULL DEFAULT 0,
        message_type INTEGER NOT NULL DEFAULT 0,
        content TEXT NOT NULL DEFAULT '',
        embeds_json TEXT NOT NULL DEFAULT '[]',
        message_at TEXT NOT NULL,
        raw_json TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        classification TEXT NOT NULL DEFAULT 'other',
        event_type TEXT,
        source_format TEXT,
        unparsed_reason TEXT,
        PRIMARY KEY (channel_id, message_id)
      );
      CREATE TABLE channel_sync_state (
        channel_id TEXT PRIMARY KEY,
        guild_id TEXT NOT NULL,
        guild_name TEXT,
        channel_name TEXT,
        oldest_message_id TEXT,
        newest_message_id TEXT,
        last_synced_at TEXT NOT NULL,
        last_mode TEXT NOT NULL
      );
    `)

    const seenAt = '2026-12-26T00:00:00.000Z'
    const rows: Array<Array<string | number | null>> = [
      [
        '1001',
        '2001',
        '9001',
        '235148962103951360',
        'Carl-bot',
        null,
        1,
        0,
        '🔴 @OldUser wyszedł z serwera.',
        '[]',
        '2021-09-05T11:46:12.418Z',
        JSON.stringify({ id: '9001' }),
        seenAt,
        seenAt,
        'unparsed',
        null,
        null,
        'Event message has no resolvable user ID.',
      ],
      [
        '1001',
        '2001',
        '9002',
        '888888888888888888',
        'human_user',
        'Human User',
        0,
        0,
        'hello from a human',
        '[]',
        '2026-12-23T09:00:00.000Z',
        JSON.stringify({ id: '9002' }),
        seenAt,
        seenAt,
        'other',
        null,
        null,
        null,
      ],
      [
        '1001',
        '2001',
        '9003',
        '458276816071950337',
        'ServerStats',
        null,
        1,
        0,
        '',
        JSON.stringify([
          {
            title: 'Leaver#1234',
            description:
              '<@555555555555555555> wyszedł z serwera\n\nID użytkownika: **555555555555555555**',
          },
        ]),
        '2026-12-24T10:00:00.000Z',
        JSON.stringify({ id: '9003' }),
        seenAt,
        seenAt,
        'leave',
        'leave',
        'serverstats_embed',
        null,
      ],
      [
        '1001',
        '2001',
        '9004',
        '235148962103951360',
        'Carl-bot',
        null,
        1,
        0,
        '🟢 <@123456789012345678> dołączył do serwera.',
        JSON.stringify([
          {
            title: 'Joiner',
            description: 'ID użytkownika: **123456789012345678**',
          },
        ]),
        '2026-12-25T15:51:33.069Z',
        JSON.stringify({ id: '9004' }),
        seenAt,
        seenAt,
        'join',
        'join',
        'carl_bot_embed',
        null,
      ],
    ]
    for (const row of rows) {
      db.run(
        `INSERT INTO channel_messages (
          guild_id, channel_id, message_id, author_id, author_username, author_global_name,
          author_is_bot, message_type, content, embeds_json, message_at, raw_json,
          first_seen_at, last_seen_at, classification, event_type, source_format, unparsed_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row,
      )
    }
    db.run(
      `INSERT INTO channel_sync_state (
        channel_id, guild_id, guild_name, channel_name, oldest_message_id,
        newest_message_id, last_synced_at, last_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        '2001',
        '1001',
        'Test Guild',
        'nowe_osoby',
        '9001',
        '9004',
        '2026-12-26T00:00:00.000Z',
        'full',
      ],
    )
  } finally {
    db.close()
  }
}

export function writeDiscordJson(path: string): void {
  writeJson(path, {
    meta: {
      guild_id: 'guild-1',
      guild_name: 'Test Guild',
      fetched_at: '2026-10-25T00:02:36.926Z',
      source: 'auto',
      bot_user_id: 'bot-1',
      bot_user_name: 'Test Bot',
      fetched_count: 3,
      kept_count: 2,
      bot_count: 1,
      pending_count: 0,
      role_filtered_count: 0,
      required_role_ids: ['role-1'],
    },
    members: [
      {
        discord_id: '1001',
        username: 'alpha_d',
        global_name: 'Alpha Global',
        server_name: 'Alpha Server',
        joined_at: '2023-12-31T12:00:00.000000+00:00',
        matched_role_ids: ['role-1'],
      },
      {
        discord_id: '1002',
        username: 'bravo_d',
        global_name: null,
        server_name: 'Bravo Server',
        joined_at: null,
        matched_role_ids: ['role-1'],
      },
    ],
  })
}

export function writeWarthunderJson(path: string): void {
  writeJson(path, {
    meta: {
      fetched_at: '2026-10-28T12:00:00.000Z',
      squadrons: [
        {
          squadron: '7BOW',
          open: false,
          clan_url: 'https://warthunder.com/en/community/claninfo/Test',
          clan_name: 'Test Squadron',
          clan_tag: 'TEST',
          member_count: 4,
          processed_count: 4,
          resolved_count: 1,
          unresolved_count: 1,
        },
        {
          squadron: '7BOWs',
          open: true,
          clan_url: 'https://warthunder.com/en/community/claninfo/TestOpen',
          clan_name: 'Test Open',
          clan_tag: '=TESTO=',
          member_count: 2,
          processed_count: 2,
          resolved_count: 2,
          unresolved_count: 0,
        },
        {
          squadron: '7BOWr',
          open: false,
          clan_url: 'https://warthunder.com/en/community/claninfo/TestReserve',
          clan_name: 'Test Reserve',
          clan_tag: '=TESTR=',
          member_count: 2,
          processed_count: 2,
          resolved_count: 1,
          unresolved_count: 1,
        },
      ],
      member_count: 8,
      processed_count: 8,
      resolved_count: 4,
      unresolved_count: 2,
    },
    accounts: [
      {
        wt_id: '9001',
        username: 'AlphaWT',
        squadron: '7BOW',
        squadron_role: 'Commander',
        squadron_joined_at: '2022-01-02T00:00:00.000Z',
      },
      {
        wt_id: '9004',
        username: 'ReserveWT',
        squadron: '7BOWr',
        squadron_role: 'Private',
        squadron_joined_at: '2023-03-04T00:00:00.000Z',
      },
      {
        wt_id: '9002',
        username: 'UnlinkedWT',
        squadron: '7BOWs',
        squadron_role: null,
        squadron_joined_at: '2021-05-05T00:00:00.000Z',
      },
      {
        wt_id: '9005',
        username: 'AutoJoinerWT',
        squadron: '7BOWs',
        squadron_role: 'Private',
        squadron_joined_at: '2024-02-03T00:00:00.000Z',
      },
    ],
    unresolved: [
      {
        squadron: '7BOW',
        username: 'Mystery',
        reason: 'no_exact_match',
        candidates: [{ wtId: '7777', username: 'MysteryCandidate' }],
      },
      {
        squadron: '7BOWr',
        username: 'ReserveBroken',
        reason: 'lookup_failed',
        candidates: [],
        error: 'Companion API returned 503.',
      },
    ],
  })
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2))
}

export function cleanupTempDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
}

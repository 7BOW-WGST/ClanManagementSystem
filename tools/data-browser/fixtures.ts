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
      warthunderStatusDbPath: join(dir, 'warthunder-status.sqlite'),
      warthunderLogsDbPath: join(dir, 'warthunder-logs.sqlite'),
      sqbDbPath: join(dir, 'sqb.sqlite'),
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

export function writeWarthunderStatusDb(path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path, { create: true })
  try {
    db.exec(`
      CREATE TABLE poll_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        ok INTEGER NOT NULL,
        error TEXT,
        squadrons_ok INTEGER NOT NULL DEFAULT 0,
        events_recorded INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE squadron_state (
        squadron_id TEXT PRIMARY KEY,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        tag TEXT NOT NULL,
        status TEXT,
        member_count INTEGER NOT NULL,
        mlimit INTEGER,
        rating REAL NOT NULL,
        activity INTEGER NOT NULL,
        activity_current INTEGER NOT NULL,
        leaderboard_pos INTEGER,
        battles INTEGER NOT NULL,
        wins INTEGER NOT NULL,
        akills INTEGER NOT NULL,
        gkills INTEGER NOT NULL,
        deaths INTEGER NOT NULL,
        ftime INTEGER NOT NULL,
        season_id INTEGER,
        source TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        last_poll_id INTEGER
      );
      CREATE TABLE member_state (
        squadron_id TEXT NOT NULL,
        member_key TEXT NOT NULL,
        uid TEXT,
        nickname TEXT NOT NULL,
        rank INTEGER,
        role TEXT,
        joined_at TEXT,
        personal_rating REAL NOT NULL,
        activity INTEGER NOT NULL,
        activity_current INTEGER NOT NULL,
        activity_total INTEGER NOT NULL,
        activity_history_json TEXT NOT NULL,
        exp_activity_json TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        PRIMARY KEY (squadron_id, member_key)
      );
      CREATE TABLE status_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        detected_at TEXT NOT NULL,
        squadron_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        member_key TEXT,
        uid TEXT,
        nickname TEXT,
        details_json TEXT NOT NULL
      );
    `)
    db.run(
      `INSERT INTO poll_runs (id, started_at, finished_at, ok, error, squadrons_ok, events_recorded)
       VALUES (1, '2026-12-30T10:00:00.000Z', '2026-12-30T10:00:02.000Z', 1, NULL, 3, 1)`,
    )
    db.run(
      `INSERT INTO squadron_state (
         squadron_id, code, name, tag, status, member_count, mlimit, rating, activity,
         activity_current, leaderboard_pos, battles, wins, akills, gkills, deaths, ftime,
         season_id, source, fetched_at, last_poll_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        '1039903',
        '7BOW',
        '7 Brygada Obrony Wybrzeza',
        '7BOW',
        'active',
        126,
        128,
        30707.5,
        168807,
        360,
        79,
        693,
        313,
        1626,
        2338,
        4281,
        14990,
        63,
        'thunderapi',
        '2026-12-30T10:00:02.000Z',
        1,
      ],
    )
    db.run(
      `INSERT INTO member_state (
         squadron_id, member_key, uid, nickname, rank, role, joined_at,
         personal_rating, activity, activity_current, activity_total,
         activity_history_json, exp_activity_json, first_seen_at, last_seen_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        '1039903',
        '1',
        '1',
        'WOJTEK885',
        1,
        'Commander',
        '2020-04-28T00:00:00.000Z',
        1531.4836,
        1580,
        120,
        1580,
        '{}',
        '{}',
        '2026-12-30T10:00:02.000Z',
        '2026-12-30T10:00:02.000Z',
      ],
    )
    db.run(
      `INSERT INTO status_events (
         id, detected_at, squadron_id, event_type, member_key, uid, nickname, details_json
       ) VALUES (1, '2026-12-30T10:00:02.000Z', '1039903', 'rating_changed', '1', '1', 'WOJTEK885', ?)`,
      [JSON.stringify({ before: 1500.1, after: 1531.4836, delta: 31.3836 })],
    )
  } finally {
    db.close()
  }
}

export function writeSqbDb(path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path, { create: true })
  try {
    db.exec(`
      CREATE TABLE poll_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        ok INTEGER NOT NULL,
        error TEXT,
        clan_rating REAL,
        leaderboard_pos INTEGER,
        pages_fetched INTEGER NOT NULL DEFAULT 0,
        events_recorded INTEGER NOT NULL DEFAULT 0,
        pending_transactions INTEGER NOT NULL DEFAULT 0,
        source TEXT
      );
      CREATE TABLE clan_page_state (
        clan_id TEXT PRIMARY KEY,
        rating REAL NOT NULL,
        source TEXT NOT NULL DEFAULT 'public',
        last_seen_at TEXT NOT NULL
      );
      CREATE TABLE member_state (
        username TEXT PRIMARY KEY,
        uid TEXT,
        personal_clan_rating REAL NOT NULL,
        squadron_role TEXT,
        squadron_joined_at TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'public',
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE TABLE leaderboard_clans (
        clan_id TEXT PRIMARY KEY,
        pos INTEGER NOT NULL,
        name TEXT NOT NULL,
        tag TEXT NOT NULL,
        members_cnt INTEGER NOT NULL,
        rating INTEGER NOT NULL,
        battles INTEGER NOT NULL,
        wins INTEGER NOT NULL,
        akills INTEGER NOT NULL,
        gkills INTEGER NOT NULL,
        deaths INTEGER NOT NULL,
        ftime INTEGER NOT NULL,
        transactions_json TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        last_seen_poll_id INTEGER
      );
      CREATE TABLE clan_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        observed_at TEXT NOT NULL,
        rating_before REAL NOT NULL,
        rating_after REAL NOT NULL,
        rating_delta REAL NOT NULL,
        source TEXT NOT NULL DEFAULT 'public',
        status TEXT NOT NULL DEFAULT 'pending',
        matched_event_id INTEGER
      );
      CREATE TABLE leaderboard_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        observed_at TEXT NOT NULL,
        clan_id TEXT NOT NULL,
        rating_before INTEGER NOT NULL,
        rating_after INTEGER NOT NULL,
        rating_delta INTEGER NOT NULL,
        battles_delta INTEGER NOT NULL DEFAULT 0,
        wins_delta INTEGER NOT NULL DEFAULT 0,
        losses_delta INTEGER NOT NULL DEFAULT 0,
        akills_delta INTEGER NOT NULL DEFAULT 0,
        gkills_delta INTEGER NOT NULL DEFAULT 0,
        deaths_delta INTEGER NOT NULL DEFAULT 0,
        ftime_delta INTEGER NOT NULL DEFAULT 0,
        pos_before INTEGER NOT NULL,
        pos_after INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        matched_event_id INTEGER
      );
      CREATE TABLE leaderboard_observation_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        observation_id INTEGER NOT NULL,
        transaction_id TEXT NOT NULL,
        resolution_status TEXT NOT NULL,
        resolution_method TEXT,
        resolution_note TEXT,
        opponent_clan_id TEXT,
        opponent_name TEXT,
        opponent_tag TEXT,
        opponent_rating_before INTEGER,
        opponent_rating_after INTEGER,
        opponent_rating_delta INTEGER,
        opponent_battles_delta INTEGER,
        opponent_wins_delta INTEGER,
        opponent_akills_delta INTEGER,
        opponent_gkills_delta INTEGER,
        opponent_deaths_delta INTEGER,
        opponent_ftime_delta INTEGER,
        resolved_at TEXT
      );
      CREATE TABLE sqb_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        detected_at TEXT NOT NULL,
        previous_snapshot_at TEXT,
        event_type TEXT NOT NULL,
        battles_delta INTEGER NOT NULL DEFAULT 0,
        wins_delta INTEGER NOT NULL DEFAULT 0,
        losses_delta INTEGER NOT NULL DEFAULT 0,
        rating_before REAL,
        rating_after REAL,
        rating_delta REAL,
        akills_delta INTEGER NOT NULL DEFAULT 0,
        gkills_delta INTEGER NOT NULL DEFAULT 0,
        deaths_delta INTEGER NOT NULL DEFAULT 0,
        ftime_delta INTEGER NOT NULL DEFAULT 0,
        leaderboard_pos_before INTEGER,
        leaderboard_pos_after INTEGER,
        new_transaction_count INTEGER NOT NULL DEFAULT 0,
        matched_opponent_count INTEGER NOT NULL DEFAULT 0,
        clan_observation_count INTEGER NOT NULL DEFAULT 0,
        leaderboard_observation_count INTEGER NOT NULL DEFAULT 0,
        provenance TEXT NOT NULL DEFAULT 'observed_window',
        source TEXT NOT NULL DEFAULT 'public',
        confidence TEXT NOT NULL DEFAULT 'partial'
      );
      CREATE TABLE sqb_event_members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        rating_before REAL,
        rating_after REAL,
        rating_delta REAL,
        is_roster_join INTEGER NOT NULL DEFAULT 0,
        is_roster_leave INTEGER NOT NULL DEFAULT 0,
        is_rating_change INTEGER NOT NULL DEFAULT 0,
        role_before TEXT,
        role_after TEXT,
        role_changed INTEGER NOT NULL DEFAULT 0,
        joined_at_before TEXT,
        joined_at_after TEXT,
        joined_at_changed INTEGER NOT NULL DEFAULT 0,
        participated INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE sqb_event_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER NOT NULL,
        transaction_id TEXT NOT NULL,
        resolution_status TEXT NOT NULL,
        resolution_method TEXT,
        resolution_note TEXT,
        opponent_clan_id TEXT,
        opponent_name TEXT,
        opponent_tag TEXT,
        opponent_rating_before INTEGER,
        opponent_rating_after INTEGER,
        opponent_rating_delta INTEGER,
        opponent_battles_delta INTEGER,
        opponent_wins_delta INTEGER,
        opponent_akills_delta INTEGER,
        opponent_gkills_delta INTEGER,
        opponent_deaths_delta INTEGER,
        opponent_ftime_delta INTEGER,
        resolved_at TEXT
      );
      CREATE TABLE sqb_battles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER NOT NULL,
        battle_index INTEGER NOT NULL,
        detected_at TEXT NOT NULL,
        observed_from TEXT,
        observed_to TEXT NOT NULL,
        source TEXT NOT NULL,
        provenance TEXT NOT NULL DEFAULT 'observed_window',
        confidence TEXT NOT NULL DEFAULT 'partial',
        result TEXT,
        rating_before REAL,
        rating_after REAL,
        rating_delta REAL,
        opponent_clan_id TEXT,
        opponent_name TEXT,
        opponent_tag TEXT,
        opponent_resolution TEXT,
        replay_session_id TEXT,
        submission_status TEXT
      );
      CREATE TABLE session_submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        submitted_at TEXT NOT NULL,
        submitter_discord_id TEXT NOT NULL,
        replay_session_id TEXT NOT NULL UNIQUE,
        map TEXT,
        opponent TEXT,
        result TEXT,
        notes TEXT,
        evidence_json TEXT NOT NULL DEFAULT '{}',
        validation_status TEXT NOT NULL DEFAULT 'pending_validation',
        validation_note TEXT,
        matched_event_id INTEGER,
        matched_battle_id INTEGER
      );
      CREATE TABLE point_change_submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_submission_id INTEGER,
        battle_id INTEGER,
        submitted_at TEXT NOT NULL,
        submitter_discord_id TEXT NOT NULL,
        username TEXT NOT NULL,
        uid TEXT,
        points_delta REAL NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '{}',
        validation_status TEXT NOT NULL DEFAULT 'pending_validation',
        validation_note TEXT
      );
    `)
    db.run(
      `INSERT INTO poll_runs (
         id, started_at, finished_at, ok, error, clan_rating, leaderboard_pos,
         pages_fetched, events_recorded, pending_transactions, source
       ) VALUES (1, '2026-12-30T14:02:00.000Z', '2026-12-30T14:02:03.000Z', 1, NULL,
         990, 78, 2, 1, 1, 'thunderapi')`,
    )
    db.run(
      `INSERT INTO clan_page_state (clan_id, rating, source, last_seen_at)
       VALUES ('1039903', 990, 'thunderapi', '2026-12-30T14:02:03.000Z')`,
    )
    db.run(
      `INSERT INTO leaderboard_clans (
         clan_id, pos, name, tag, members_cnt, rating, battles, wins, akills, gkills,
         deaths, ftime, transactions_json, first_seen_at, last_seen_at, last_seen_poll_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        '1039903',
        78,
        '7 Brygada Obrony Wybrzeza',
        '7BOW',
        126,
        990,
        11,
        6,
        0,
        0,
        0,
        0,
        '[]',
        '2026-12-30T14:02:03.000Z',
        '2026-12-30T14:02:03.000Z',
        1,
      ],
    )
    db.run(
      `INSERT INTO member_state (
         username, uid, personal_clan_rating, squadron_role, squadron_joined_at,
         source, first_seen_at, last_seen_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'Alice',
        '1',
        1012.25,
        'Private',
        '2025-05-07T00:00:00.000Z',
        'thunderapi',
        '2026-12-30T14:00:00.000Z',
        '2026-12-30T14:02:03.000Z',
      ],
    )
    db.run(
      `INSERT INTO sqb_events (
         id, detected_at, previous_snapshot_at, event_type,
         battles_delta, wins_delta, losses_delta,
         rating_before, rating_after, rating_delta,
         akills_delta, gkills_delta, deaths_delta, ftime_delta,
         leaderboard_pos_before, leaderboard_pos_after,
         new_transaction_count, matched_opponent_count,
         clan_observation_count, leaderboard_observation_count,
         provenance, source, confidence
       ) VALUES (1, '2026-12-30T14:02:00.000Z', '2026-12-30T14:01:00.000Z', 'battle',
         1, 1, 0, 1000, 990, -10, 0, 0, 0, 0, 78, 78, 1, 0, 1, 1,
         'observed_window', 'thunderapi', 'single_battle')`,
    )
    db.run(
      `INSERT INTO sqb_event_members (
         event_id, username, rating_before, rating_after, rating_delta,
         is_rating_change, participated
       ) VALUES (1, 'Alice', 1000.7, 1012.25, 11.55, 1, 1)`,
    )
    db.run(
      `INSERT INTO sqb_event_transactions (
         id, event_id, transaction_id, resolution_status
       ) VALUES (1, 1, '9007199254740993', 'pending')`,
    )
    db.run(
      `INSERT INTO sqb_battles (
         id, event_id, battle_index, detected_at, observed_from, observed_to,
         source, provenance, confidence, result,
         rating_before, rating_after, rating_delta,
         opponent_clan_id, opponent_name, opponent_tag, opponent_resolution,
         replay_session_id, submission_status
       ) VALUES (1, 1, 0, '2026-12-30T14:02:00.000Z', '2026-12-30T14:01:00.000Z',
         '2026-12-30T14:02:00.000Z', 'thunderapi', 'observed_window', 'single_battle',
         'win', 1000, 990, -10, NULL, NULL, NULL, NULL, NULL, NULL)`,
    )
  } finally {
    db.close()
  }
}

export function writeWarthunderLogsDb(path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path, { create: true })
  try {
    db.exec(`
      CREATE TABLE harvest_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        ok INTEGER NOT NULL,
        total_logs INTEGER NOT NULL DEFAULT 0,
        snapshot_path TEXT,
        warnings_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE clan_fetch_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        harvest_run_id INTEGER NOT NULL,
        clan_id TEXT NOT NULL,
        code TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        auth_mode TEXT NOT NULL,
        fetch_status TEXT NOT NULL,
        pages_fetched INTEGER NOT NULL DEFAULT 0,
        logs_fetched INTEGER NOT NULL DEFAULT 0,
        newest_at TEXT,
        oldest_at TEXT,
        first_mark TEXT,
        last_mark TEXT,
        stop_reason TEXT,
        error TEXT,
        warning TEXT,
        action_counts_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE clan_logs (
        log_key TEXT PRIMARY KEY,
        clan_id TEXT NOT NULL,
        code TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        duplicate_index INTEGER NOT NULL DEFAULT 1,
        timestamp INTEGER NOT NULL,
        event_at TEXT NOT NULL,
        action_value INTEGER NOT NULL,
        action_detail TEXT NOT NULL,
        event_type TEXT NOT NULL,
        admin_id TEXT,
        admin_nickname TEXT,
        affected_id TEXT,
        affected_nickname TEXT,
        old_role TEXT,
        new_role TEXT,
        comment TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        raw_json TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        last_harvest_run_id INTEGER NOT NULL
      );
      CREATE TABLE wt_log_identities (
        wt_id TEXT PRIMARY KEY,
        latest_nickname TEXT,
        latest_nickname_at TEXT,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        event_count INTEGER NOT NULL,
        action_counts_json TEXT NOT NULL DEFAULT '{}',
        clans_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );
    `)
    db.run(
      `INSERT INTO harvest_runs (id, started_at, finished_at, ok, total_logs, snapshot_path, warnings_json)
       VALUES (1, '2026-12-30T16:00:00.000Z', '2026-12-30T16:00:10.000Z', 1, 5, 'output/warthunder-logs.json', ?)`,
      [JSON.stringify(['7BOWs: info_only coverage'])],
    )
    db.run(
      `INSERT INTO clan_fetch_runs (
         harvest_run_id, clan_id, code, started_at, finished_at, auth_mode, fetch_status,
         pages_fetched, logs_fetched, newest_at, oldest_at, first_mark, last_mark, stop_reason,
         error, warning, action_counts_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        1,
        '1039903',
        '7BOW',
        '2026-12-30T16:00:00.000Z',
        '2026-12-30T16:00:10.000Z',
        'member_token',
        'ok',
        1,
        3,
        '2026-12-30T15:00:00.000Z',
        '2026-12-30T13:00:00.000Z',
        'mark-1',
        'mark-1',
        'short_page',
        null,
        null,
        JSON.stringify({ member_kicked: 1, member_accepted: 1, role_changed: 1 }),
      ],
    )
    db.run(
      `INSERT INTO clan_fetch_runs (
         harvest_run_id, clan_id, code, started_at, finished_at, auth_mode, fetch_status,
         pages_fetched, logs_fetched, newest_at, oldest_at, first_mark, last_mark, stop_reason,
         error, warning, action_counts_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        1,
        '1093515',
        '7BOWs',
        '2026-12-30T16:00:00.000Z',
        '2026-12-30T16:00:10.000Z',
        'info_only',
        'ok',
        1,
        1,
        '2026-12-30T12:00:00.000Z',
        '2026-12-30T12:00:00.000Z',
        'mark-s',
        'mark-s',
        'short_page',
        null,
        'info_only coverage',
        JSON.stringify({ info_changed: 1 }),
      ],
    )
    const logs = [
      {
        key: 'log-kicked',
        code: '7BOW',
        clan: '1039903',
        ts: 1767106800,
        iso: '2025-12-30T15:00:00.000Z',
        value: 0,
        detail: 'Kick user/Leave',
        type: 'member_kicked',
        adminId: '9001',
        adminNick: 'AlphaWT',
        affectedId: '9001',
        affectedNick: 'AlphaWT',
        oldRole: null,
        newRole: null,
        comment: null,
        details: '{}',
        raw: '{"timestamp":1767106800,"action":{"value":0,"detail":"Kick user/Leave"}}',
      },
      {
        key: 'log-accepted',
        code: '7BOW',
        clan: '1039903',
        ts: 1767103200,
        iso: '2025-12-30T14:00:00.000Z',
        value: 1,
        detail: 'Accept membership request',
        type: 'member_accepted',
        adminId: '777',
        adminNick: 'Recruiter',
        affectedId: '2',
        affectedNick: 'Recruit',
        oldRole: null,
        newRole: null,
        comment: null,
        details: '{}',
        raw: '{"timestamp":1767103200,"action":{"value":1,"detail":"Accept membership request"}}',
      },
      {
        key: 'log-role',
        code: '7BOW',
        clan: '1039903',
        ts: 1767099600,
        iso: '2025-12-30T13:00:00.000Z',
        value: 2,
        detail: 'Role change',
        type: 'role_changed',
        adminId: '777',
        adminNick: 'Recruiter',
        affectedId: '2',
        affectedNick: 'Recruit',
        oldRole: 'Private',
        newRole: 'Officer',
        comment: null,
        details: '{}',
        raw: '{"timestamp":1767099600,"action":{"value":2,"detail":"Role change"}}',
      },
      {
        key: 'log-info',
        code: '7BOWs',
        clan: '1093515',
        ts: 1767096000,
        iso: '2025-12-30T12:00:00.000Z',
        value: 4,
        detail: 'Squadron info changed',
        type: 'info_changed',
        adminId: '9001',
        adminNick: 'AlphaWT',
        affectedId: null,
        affectedNick: null,
        oldRole: null,
        newRole: null,
        comment: null,
        details: JSON.stringify({ tag: '7BOWs' }),
        raw: '{"timestamp":1767096000,"action":{"value":4,"detail":"Squadron info changed"}}',
      },
      {
        key: 'log-rejected',
        code: '7BOW',
        clan: '1039903',
        ts: 1767092400,
        iso: '2025-12-30T11:00:00.000Z',
        value: 3,
        detail: 'Rejected membership request',
        type: 'applicant_rejected',
        adminId: '888',
        adminNick: 'Approver',
        affectedId: '9001',
        affectedNick: 'AlphaWT',
        oldRole: null,
        newRole: null,
        comment: 'Not now',
        details: JSON.stringify({ comment: 'Not now' }),
        raw: '{"timestamp":1767092400,"action":{"value":3,"detail":"Rejected membership request"}}',
      },
    ]
    for (const entry of logs) {
      db.run(
        `INSERT INTO clan_logs (
           log_key, clan_id, code, fingerprint, duplicate_index, timestamp, event_at,
           action_value, action_detail, event_type,
           admin_id, admin_nickname, affected_id, affected_nickname,
           old_role, new_role, comment, details_json, raw_json,
           first_seen_at, last_seen_at, last_harvest_run_id
         ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          entry.key,
          entry.clan,
          entry.code,
          `fp-${entry.key}`,
          entry.ts,
          entry.iso,
          entry.value,
          entry.detail,
          entry.type,
          entry.adminId,
          entry.adminNick,
          entry.affectedId,
          entry.affectedNick,
          entry.oldRole,
          entry.newRole,
          entry.comment,
          entry.details,
          entry.raw,
          '2026-12-30T16:00:10.000Z',
          '2026-12-30T16:00:10.000Z',
        ],
      )
    }
    db.run(
      `INSERT INTO wt_log_identities (
         wt_id, latest_nickname, latest_nickname_at, first_seen_at, last_seen_at,
         event_count, action_counts_json, clans_json, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        '9001',
        'AlphaWT',
        '2025-12-30T15:00:00.000Z',
        '2025-12-30T15:00:00.000Z',
        '2025-12-30T15:00:00.000Z',
        1,
        JSON.stringify({ member_kicked: 1 }),
        JSON.stringify(['7BOW']),
        '2026-12-30T16:00:10.000Z',
      ],
    )
    db.run(
      `INSERT INTO wt_log_identities (
         wt_id, latest_nickname, latest_nickname_at, first_seen_at, last_seen_at,
         event_count, action_counts_json, clans_json, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        '2',
        'Recruit',
        '2025-12-30T14:00:00.000Z',
        '2025-12-30T13:00:00.000Z',
        '2025-12-30T14:00:00.000Z',
        2,
        JSON.stringify({ member_accepted: 1, role_changed: 1 }),
        JSON.stringify(['7BOW']),
        '2026-12-30T16:00:10.000Z',
      ],
    )
  } finally {
    db.close()
  }
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2))
}

export function cleanupTempDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
}

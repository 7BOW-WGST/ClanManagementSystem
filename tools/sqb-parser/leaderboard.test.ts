import { describe, expect, test } from 'bun:test'
import { newTransactionIds } from './diff'
import {
  collectNearbyRows,
  locateTargetPage,
  parseLeaderboardResponse,
  preserveTransactionIds,
  rowsContainingTransaction,
  type LeaderboardRow,
} from './leaderboard'
import { TARGET_CLAN_ID, makeRow } from './test-helpers'

const RAW_RESPONSE = `{
  "status": "ok",
  "data": [
    {
      "pos": 101,
      "_id": 1039903,
      "name": "7 Brygada Obrony Wybrzeza",
      "tag": "┾7BOW┿",
      "members_cnt": 124,
      "astat": {
        "dr_era5_hist": 29057,
        "battles_hist": 622,
        "wins_hist": 275,
        "akills_hist": 1408,
        "gkills_hist": 2133,
        "deaths_hist": 3887,
        "ftime_hist": 13307
      },
      "transactions": [8372223191533718555, 5596864175516834586, 7156002641614052891]
    },
    {
      "pos": 102,
      "_id": "1040000",
      "name": "No Stats Clan",
      "tag": "NSC",
      "members_cnt": 10,
      "transactions": [9007199254740993123]
    }
  ]
}`

describe('leaderboard parsing', () => {
  test('preserves 63-bit transaction ids exactly and maps astat fields', () => {
    const rows = parseLeaderboardResponse(RAW_RESPONSE)
    expect(rows).toHaveLength(2)
    const target = rows[0]
    expect(target).toMatchObject({
      clan_id: TARGET_CLAN_ID,
      pos: 101,
      name: '7 Brygada Obrony Wybrzeza',
      tag: '┾7BOW┿',
      members_cnt: 124,
      rating: 29057,
      battles: 622,
      wins: 275,
      akills: 1408,
      gkills: 2133,
      deaths: 3887,
      ftime: 13307,
      has_astat: true,
      transactions: [
        '8372223191533718555',
        '5596864175516834586',
        '7156002641614052891',
      ],
    })
    const noStats = rows[1]
    expect(noStats).toMatchObject({
      clan_id: '1040000',
      rating: 0,
      battles: 0,
      has_astat: false,
      transactions: ['9007199254740993123'],
    })
  })

  test('preserveTransactionIds canonicalizes numbers without precision loss', () => {
    const normalized = preserveTransactionIds(
      '{"transactions":[9007199254740993123, 9007199254740993123]}',
    )
    expect(normalized).toBe(
      '{"transactions":["9007199254740993123","9007199254740993123"]}',
    )
  })

  test('rejects invalid status and data', () => {
    expect(() => parseLeaderboardResponse('{"status":"error","data":[]}')).toThrow(
      'returned status',
    )
    expect(() => parseLeaderboardResponse('{"status":"ok"}')).toThrow('missing the "data" array')
    expect(() =>
      parseLeaderboardResponse(
        '{"status":"ok","data":[{"pos":1,"_id":1,"name":"X","tag":"X","transactions":["12x"]}]}',
      ),
    ).toThrow('Invalid transaction id')
  })

  test('rowsContainingTransaction excludes the target squadron', () => {
    const rows = parseLeaderboardResponse(RAW_RESPONSE)
    expect(rowsContainingTransaction('8372223191533718555', rows, TARGET_CLAN_ID)).toEqual([])
    const other = makeRow({
      clan_id: '200',
      transactions: ['8372223191533718555', '42'],
    })
    expect(
      rowsContainingTransaction('8372223191533718555', [rows[0] as LeaderboardRow, other], TARGET_CLAN_ID),
    ).toEqual([other])
  })
})

describe('newTransactionIds', () => {
  test('finds appended ids through a ring shift', () => {
    expect(newTransactionIds(['1', '2', '3'], ['2', '3', '4'])).toEqual(['4'])
    expect(newTransactionIds(['1', '2', '3'], ['2', '3', '4', '5'])).toEqual(['4', '5'])
    expect(newTransactionIds(['1', '2'], ['1', '2'])).toEqual([])
    expect(newTransactionIds([], ['1', '1', '2'])).toEqual(['1', '2'])
  })
})

describe('leaderboard page navigation', () => {
  function pages(): Map<number, LeaderboardRow[]> {
    return new Map([
      [1, [makeRow({ clan_id: '1', pos: 0, rating: 40000 }), makeRow({ clan_id: '2', pos: 1, rating: 31000 })]],
      [
        2,
        [
          makeRow({ clan_id: TARGET_CLAN_ID, pos: 20, rating: 29000 }),
          makeRow({ clan_id: '3', pos: 21, rating: 28500 }),
        ],
      ],
      [3, [makeRow({ clan_id: '4', pos: 40, rating: 28000 }), makeRow({ clan_id: '5', pos: 41, rating: 20000 })]],
      [4, []],
    ])
  }

  test('uses the hint position to locate the target page', async () => {
    const map = pages()
    const calls: number[] = []
    const located = await locateTargetPage({
      targetClanId: TARGET_CLAN_ID,
      targetRating: 29000,
      hintPos: 20,
      fetchPage: async (page) => {
        calls.push(page)
        return map.get(page) ?? []
      },
    })
    expect(located.page).toBe(2)
    expect(located.row.clan_id).toBe(TARGET_CLAN_ID)
    expect(calls).toEqual([2])
  })

  test('falls back to binary search when no hint exists', async () => {
    const map = pages()
    const located = await locateTargetPage({
      targetClanId: TARGET_CLAN_ID,
      targetRating: 29000,
      hintPos: null,
      fetchPage: async (page) => map.get(page) ?? [],
    })
    expect(located.page).toBe(2)
    expect(located.row.clan_id).toBe(TARGET_CLAN_ID)
  })

  test('collects pages needed to cover the rating window', async () => {
    const map = pages()
    const calls: number[] = []
    const result = await collectNearbyRows({
      targetPage: 2,
      targetPageRows: map.get(2) ?? [],
      targetRating: 29000,
      window: 1000,
      maxPages: 12,
      fetchPage: async (page) => {
        calls.push(page)
        return map.get(page) ?? []
      },
    })
    expect(calls).toContain(1)
    expect(calls).toContain(3)
    expect(result.truncated).toBe(false)
    expect(result.rows.map((row) => row.clan_id).sort()).toEqual([
      '1',
      TARGET_CLAN_ID,
      '2',
      '3',
      '4',
      '5',
    ])
  })

  test('caps extra page fetches with maxPages', async () => {
    const map = pages()
    const result = await collectNearbyRows({
      targetPage: 2,
      targetPageRows: map.get(2) ?? [],
      targetRating: 29000,
      window: 1000,
      maxPages: 1,
      fetchPage: async (page) => map.get(page) ?? [],
    })
    expect(result.pagesFetched).toBe(1)
    expect(result.truncated).toBe(true)
    expect(result.rows.every((row) => row.clan_id === TARGET_CLAN_ID || row.clan_id === '3')).toBe(true)
  })
})

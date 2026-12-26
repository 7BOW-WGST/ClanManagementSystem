import { describe, expect, test } from 'bun:test'
import {
  buildOpenAllowlistCsv,
  mergeOpenAllowlist,
  parseOpenAllowlistCsv,
  resetOpenAllowlist,
} from './open-allowlist'

describe('parseOpenAllowlistCsv', () => {
  test('parses boolean aliases and quoted usernames', () => {
    const rows = parseOpenAllowlistCsv(
      'wt_id,username,squadron,allow\n' +
        '101,Alpha,7BOWs,true\n' +
        '102,"Comma, Name",7BOWs,false\n' +
        '103,Beta,7BOWs,yes\n' +
        '104,Gamma,7BOWs,0\n',
    )

    expect(rows).toEqual([
      { wt_id: '101', username: 'Alpha', squadron: '7BOWs', allow: true },
      { wt_id: '102', username: 'Comma, Name', squadron: '7BOWs', allow: false },
      { wt_id: '103', username: 'Beta', squadron: '7BOWs', allow: true },
      { wt_id: '104', username: 'Gamma', squadron: '7BOWs', allow: false },
    ])
  })

  test('rejects invalid allow values, duplicate IDs, and missing columns', () => {
    expect(() =>
      parseOpenAllowlistCsv('wt_id,username,squadron,allow\n101,Alpha,7BOWs,maybe\n'),
    ).toThrow('allow must be true or false')
    expect(() =>
      parseOpenAllowlistCsv(
        'wt_id,username,squadron,allow\n101,Alpha,7BOWs,true\n101,Beta,7BOWs,false\n',
      ),
    ).toThrow('duplicate wt_id')
    expect(() =>
      parseOpenAllowlistCsv('wt_id,username,squadron\n101,Alpha,7BOWs\n'),
    ).toThrow('"allow" column')
  })
})

describe('buildOpenAllowlistCsv', () => {
  test('round-trips rows and escapes values', () => {
    const rows = [
      { wt_id: '101', username: 'Alpha', squadron: '7BOWs', allow: true },
      { wt_id: '102', username: 'Comma, "Name"', squadron: '7BOWs', allow: false },
    ]

    const csv = buildOpenAllowlistCsv(rows)
    expect(csv).toBe(
      'wt_id,username,squadron,allow\n' +
        '101,Alpha,7BOWs,true\n' +
        '102,"Comma, ""Name""",7BOWs,false\n',
    )
    expect(parseOpenAllowlistCsv(csv)).toEqual(rows)
  })
})

describe('resetOpenAllowlist', () => {
  test('resets only matching allow decisions', () => {
    const rows = [
      { wt_id: '1', username: 'One', squadron: '7BOWs', allow: true },
      { wt_id: '2', username: 'Two', squadron: '7BOWs', allow: true },
      { wt_id: '3', username: 'Three', squadron: '7BOWs', allow: false },
    ]

    const result = resetOpenAllowlist(rows, new Set(['1', '3']))

    expect(result.changed).toBe(1)
    expect(result.rows).toEqual([
      { wt_id: '1', username: 'One', squadron: '7BOWs', allow: false },
      { wt_id: '2', username: 'Two', squadron: '7BOWs', allow: true },
      { wt_id: '3', username: 'Three', squadron: '7BOWs', allow: false },
    ])
  })
})

describe('mergeOpenAllowlist', () => {
  test('preserves decisions, refreshes names, and appends only new filtered accounts', () => {
    const existing = [
      { wt_id: '202', username: 'OldName', squadron: '7BOWs', allow: true },
      { wt_id: '303', username: 'StillFiltered', squadron: '7BOWs', allow: false },
      { wt_id: '999', username: 'NoLongerListed', squadron: '7BOWs', allow: false },
    ]
    const filtered = [
      { wt_id: '202', username: 'NewName', squadron: '7BOWs' },
      { wt_id: '303', username: 'StillFiltered', squadron: '7BOWs' },
      { wt_id: '101', username: 'Newcomer', squadron: '7BOWs' },
    ]

    const result = mergeOpenAllowlist(existing, filtered)

    expect(result.added).toBe(1)
    expect(result.rows).toEqual([
      { wt_id: '202', username: 'NewName', squadron: '7BOWs', allow: true },
      { wt_id: '303', username: 'StillFiltered', squadron: '7BOWs', allow: false },
      { wt_id: '999', username: 'NoLongerListed', squadron: '7BOWs', allow: false },
      { wt_id: '101', username: 'Newcomer', squadron: '7BOWs', allow: false },
    ])
  })
})

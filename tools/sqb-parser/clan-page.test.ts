import { describe, expect, test } from 'bun:test'
import { normalizeSquadronRole, parseClanDate, parseClanPage } from './clan-page'

function memberRow(input: {
  index: number
  nickname: string
  hrefNickname: string
  rating: string
  activity: string
  role: string
  date: string
  noindex?: boolean
}): string {
  const inner = `<a href="en/community/userinfo/?nick=${input.hrefNickname}">${input.nickname}</a>`
  const nickCell = input.noindex
    ? `<noindex><div class="robots-nocontent">${inner}</div></noindex>`
    : inner

  return `
    <div class="squadrons-members__grid-item">${input.index}</div>
    <div class="squadrons-members__grid-item">${nickCell}</div>
    <div class="squadrons-members__grid-item">${input.rating}</div>
    <div class="squadrons-members__grid-item">${input.activity}</div>
    <div class="squadrons-members__grid-item global__mobile-hidden">${input.role}</div>
    <div class="squadrons-members__grid-item global__mobile-hidden">${input.date}</div>
  `
}

function ratingCounter(rating: string, activity = '162717'): string {
  return `
    <div class="squadrons-profile__header-aside squadrons-counter">
      <div class="squadrons-counter__title">Squadron rating</div>
      <div class="squadrons-counter__count-wrapper">
        <div class="squadrons-counter__item">
          <div class="squadrons-counter__count-icon squadrons-counter__count-icon--stat new-tooltip js-tooltip">
            <svg><use href="/assets/img/svg/colored/logo-squadrons-stat.svg#logo-squadrons-stat" /></svg>
          </div>
          <div class="squadrons-counter__value"> ${rating} </div>
        </div>
        <div class="squadrons-counter__item">
          <div class="squadrons-counter__count-icon squadrons-counter__count-icon--activity new-tooltip js-tooltip">
            <svg><use href="/assets/img/svg/colored/logo-squadrons-activity.svg#logo-squadrons-activity" /></svg>
          </div>
          <div class="squadrons-counter__value"> ${activity} </div>
        </div>
      </div>
    </div>
  `
}

describe('parseClanDate', () => {
  test('converts DD.MM.YYYY to ISO 8601 UTC', () => {
    expect(parseClanDate('28.04.2020')).toBe('2020-04-28T00:00:00.000Z')
    expect(parseClanDate('01.01.1970')).toBe('1970-01-01T00:00:00.000Z')
  })

  test('rejects invalid calendar dates', () => {
    expect(() => parseClanDate('31.02.2020')).toThrow('Invalid clan date')
    expect(() => parseClanDate('2020-01-01')).toThrow('Invalid clan date')
  })
})

describe('normalizeSquadronRole', () => {
  test('maps clan/sergeant to Sergeant and leaves other roles unchanged', () => {
    expect(normalizeSquadronRole('clan/sergeant')).toBe('Sergeant')
    expect(normalizeSquadronRole('CLAN/SERGEANT')).toBe('Sergeant')
    expect(normalizeSquadronRole(' Private ')).toBe('Private')
    expect(normalizeSquadronRole('')).toBeNull()
  })
})

describe('parseClanPage', () => {
  test('parses squadron rating, member ratings, roles, dates, and noindex wrappers', () => {
    const html = `
      <div class="squadrons-info__title">[┾7BOW┿] 7 Brygada Obrony Wybrzeza</div>
      <div class="squadrons-info__meta-item">Number of players: 2</div>
      ${ratingCounter('29,057')}
      <div class="squadrons-profile__body squadrons-members">
        ${memberRow({
          index: 1,
          nickname: 'WOJTEK885',
          hrefNickname: 'WOJTEK885',
          rating: '1,384',
          activity: '1163',
          role: 'Commander',
          date: '28.04.2020',
        })}
        ${memberRow({
          index: 2,
          nickname: 'LION OF JUDAH',
          hrefNickname: 'LION%20OF%20JUDAH',
          rating: '0',
          activity: 'N/A',
          role: 'clan/sergeant',
          date: '02.08.2024',
          noindex: true,
        })}
      </div>
    `

    const page = parseClanPage(html, 'https://warthunder.com/en/community/claninfo/test')

    expect(page.clanName).toBe('7 Brygada Obrony Wybrzeza')
    expect(page.clanTag).toBe('┾7BOW┿')
    expect(page.memberCount).toBe(2)
    expect(page.squadronRating).toBe(29057)
    expect(page.members).toEqual([
      {
        username: 'WOJTEK885',
        squadronRole: 'Commander',
        squadronJoinedAt: '2020-04-28T00:00:00.000Z',
        personalClanRating: 1384,
      },
      {
        username: 'LION OF JUDAH',
        squadronRole: 'Sergeant',
        squadronJoinedAt: '2024-08-02T00:00:00.000Z',
        personalClanRating: 0,
      },
    ])
  })

  test('decodes HTML entities in nicknames', () => {
    const html = `
      <div class="squadrons-info__title">[TAG] Clan</div>
      ${ratingCounter('1234')}
      ${memberRow({
        index: 1,
        nickname: 'A &amp; B',
        hrefNickname: 'A%20%26%20B',
        rating: '0',
        activity: '0',
        role: 'Private',
        date: '01.01.2024',
      })}
    `

    const page = parseClanPage(html, 'x')
    expect(page.members[0]?.username).toBe('A & B')
  })

  test('fails when the title, rating, or member rows are missing', () => {
    expect(() => parseClanPage('<html></html>', 'x')).toThrow('squadron title')
    expect(() =>
      parseClanPage(
        `<div class="squadrons-info__title">[TAG] Clan</div>${memberRow({
          index: 1,
          nickname: 'A',
          hrefNickname: 'A',
          rating: '1',
          activity: '0',
          role: 'Private',
          date: '01.01.2024',
        })}`,
        'x',
      ),
    ).toThrow('squadron rating')
    expect(() =>
      parseClanPage(
        `<div class="squadrons-info__title">[TAG] Clan</div>${ratingCounter('1234')}`,
        'x',
      ),
    ).toThrow('No squadron members')
  })
})

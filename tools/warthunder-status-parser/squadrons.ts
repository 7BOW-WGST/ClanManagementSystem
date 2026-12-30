export interface SquadronTarget {
  code: '7BOW' | '7BOWs' | '7BOWr'
  id: string
  name: string
  clanUrl: string
}

export const SQUADRONS: readonly SquadronTarget[] = [
  {
    code: '7BOW',
    id: '1039903',
    name: '7 Brygada Obrony Wybrzeza',
    clanUrl: 'https://warthunder.com/en/community/claninfo/7%20Brygada%20Obrony%20Wybrzeza',
  },
  {
    code: '7BOWs',
    id: '1093515',
    name: '7BOW - Dywizjon Rozszerzony',
    clanUrl: 'https://warthunder.com/en/community/claninfo/7BOW%20-%20Dywizjon%20Rozszerzony',
  },
  {
    code: '7BOWr',
    id: '1060763',
    name: '7BOW - Dywizjon Rezerwowy',
    clanUrl: 'https://warthunder.com/en/community/claninfo/7BOW%20-%20Dywizjon%20Rezerwowy',
  },
]

export function roleFromRank(rank: number | null): string | null {
  if (rank === null) {
    return null
  }
  switch (rank) {
    case 1:
      return 'Commander'
    case 2:
      return 'Deputy'
    case 3:
      return 'Officer'
    case 4:
      return 'Sergeant'
    case 5:
      return 'Private'
    default:
      return `Rank ${rank}`
  }
}

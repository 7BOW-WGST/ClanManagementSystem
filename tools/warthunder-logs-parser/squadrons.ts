export type SquadronCode = '7BOW' | '7BOWs' | '7BOWr'

export interface SquadronTarget {
  code: SquadronCode
  id: string
  name: string
}

export const SQUADRONS: readonly SquadronTarget[] = [
  { code: '7BOW', id: '1039903', name: '7 Brygada Obrony Wybrzeza' },
  { code: '7BOWs', id: '1093515', name: '7BOW - Dywizjon Rozszerzony' },
  { code: '7BOWr', id: '1060763', name: '7BOW - Dywizjon Rezerwowy' },
]

export function squadronsByTokenKey(): readonly SquadronCode[] {
  return SQUADRONS.map((squadron) => squadron.code)
}

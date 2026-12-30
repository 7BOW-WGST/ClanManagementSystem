import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export interface StatusEventJson {
  type: 'wt_status_event'
  event_id?: number
  detected_at: string
  squadron_id: string
  event_type: string
  member_key: string | null
  uid: string | null
  nickname: string | null
  details: Record<string, unknown>
}

export function appendJsonl(path: string, records: readonly unknown[]): void {
  if (path.trim() === '' || records.length === 0) {
    return
  }
  mkdirSync(dirname(path), { recursive: true })
  const lines = records.map((record) => JSON.stringify(record)).join('\n')
  appendFileSync(path, `${lines}\n`, 'utf8')
}

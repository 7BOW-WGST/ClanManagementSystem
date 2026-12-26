import { findExactNickname } from './companion'

const nickname = Bun.argv[2]?.trim() || 'WOJTEK885'
const timeoutMs = 8000
const startedAt = Date.now()

try {
  const result = await findExactNickname(nickname, { timeoutMs, retries: 0 })
  const elapsed = Date.now() - startedAt
  const exact =
    result.exact === null
      ? 'no exact match'
      : `${result.exact.username} -> ${result.exact.wtId}`
  console.log(
    `Companion probe: RECOVERED in ${elapsed} ms ` +
      `(candidates=${result.candidates.length}, exact=${exact}).`,
  )
} catch (error) {
  const elapsed = Date.now() - startedAt
  const message = error instanceof Error ? error.message : String(error)
  const name = error instanceof Error ? error.name : ''

  let status = 'ERROR'
  if (name === 'TimeoutError' || /timed out/i.test(message)) {
    status = 'TIMEOUT'
  } else if (/Companion API returned 404\b/.test(message)) {
    status = 'HTTP 404 (route missing)'
  } else if (/Companion API returned \d+/.test(message)) {
    status = 'HTTP error'
  }

  console.error(`Companion probe: ${status} after ${elapsed} ms: ${message}`)
  process.exitCode = 1
}

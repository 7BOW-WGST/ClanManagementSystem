export function nextAlignedPollTime(
  nowMs: number,
  intervalMs: number,
  jitterMs: number,
  random: () => number = Math.random,
): number {
  const interval = Math.max(1, intervalMs)
  const boundary = (Math.floor(nowMs / interval) + 1) * interval
  const jitter = jitterMs > 0 ? Math.floor(random() * (jitterMs + 1)) : 0
  return boundary + jitter
}

export function nextAlignedPollTimeStrictlyAfter(
  nowMs: number,
  intervalMs: number,
  jitterMs: number,
  random: () => number = Math.random,
): number {
  let target = nextAlignedPollTime(nowMs, intervalMs, jitterMs, random)
  while (target <= nowMs) {
    target += intervalMs
  }
  return target
}

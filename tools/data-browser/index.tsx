import { createApp } from './app'

function resolvePort(value: string | undefined): number {
  const port = Number(value ?? 3001)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT must be an integer between 1 and 65535 (got "${value ?? ''}").`)
  }
  return port
}

const hostname = process.env.HOST ?? '127.0.0.1'
const port = resolvePort(process.env.PORT)
const app = createApp()

const server = Bun.serve({
  hostname,
  port,
  fetch: app.fetch,
})

console.log(`Harvest data browser listening on http://${hostname}:${port}`)

async function shutdown(): Promise<void> {
  await server.stop()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())

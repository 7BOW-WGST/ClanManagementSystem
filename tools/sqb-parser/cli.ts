import { resolve } from 'node:path'
import type { SqbConfigOverrides } from './config'

export interface ParsedCliArgs {
  dbPath?: string
  eventsPath?: string
  intervalMs?: number
  radiusPages?: number
  maxPages?: number
  help: boolean
}

function positiveInteger(raw: string | undefined, flag: string): number {
  if (raw === undefined) {
    throw new Error(`${flag} requires a value.`)
  }
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${flag} must be a positive integer.`)
  }
  return value
}

function nonNegativeInteger(raw: string | undefined, flag: string): number {
  if (raw === undefined) {
    throw new Error(`${flag} requires a value.`)
  }
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${flag} must be a non-negative integer.`)
  }
  return value
}

export function parseCommonArgs(argv: readonly string[]): ParsedCliArgs {
  const options: ParsedCliArgs = { help: false }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
      case '--db': {
        index += 1
        const value = argv[index]
        if (value === undefined) {
          throw new Error('--db requires a value.')
        }
        options.dbPath = resolve(process.cwd(), value)
        break
      }
      case '--events': {
        index += 1
        const value = argv[index]
        if (value === undefined) {
          throw new Error('--events requires a value.')
        }
        options.eventsPath = resolve(process.cwd(), value)
        break
      }
      case '--interval-ms':
        index += 1
        options.intervalMs = positiveInteger(argv[index], '--interval-ms')
        break
      case '--radius-pages':
        index += 1
        options.radiusPages = nonNegativeInteger(argv[index], '--radius-pages')
        break
      case '--max-pages':
        index += 1
        options.maxPages = positiveInteger(argv[index], '--max-pages')
        break
      case '-h':
      case '--help':
        options.help = true
        break
      default:
        throw new Error(`Unknown argument: ${argument ?? ''}`)
    }
  }

  return options
}

export function configOverrides(args: ParsedCliArgs): SqbConfigOverrides {
  return {
    dbPath: args.dbPath,
    eventsPath: args.eventsPath,
    pollIntervalMs: args.intervalMs,
  }
}

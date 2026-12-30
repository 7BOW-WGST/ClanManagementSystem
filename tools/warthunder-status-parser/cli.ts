import { resolve } from 'node:path'

export interface ParsedArgs {
  dbPath?: string
  eventsPath?: string
  help: boolean
}

export function parseCommonArgs(argv: readonly string[]): ParsedArgs {
  const options: ParsedArgs = { help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
      case '--db': {
        index += 1
        const value = argv[index]
        if (value === undefined) throw new Error('--db requires a value.')
        options.dbPath = resolve(process.cwd(), value)
        break
      }
      case '--events': {
        index += 1
        const value = argv[index]
        if (value === undefined) throw new Error('--events requires a value.')
        options.eventsPath = resolve(process.cwd(), value)
        break
      }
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

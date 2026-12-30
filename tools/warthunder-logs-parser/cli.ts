import { resolve } from 'node:path'

export interface ParsedLogsArgs {
  dbPath?: string
  snapshotPath?: string
  help: boolean
}

export function parseLogsArgs(argv: readonly string[]): ParsedLogsArgs {
  const options: ParsedLogsArgs = { help: false }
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
      case '--snapshot': {
        index += 1
        const value = argv[index]
        if (value === undefined) {
          throw new Error('--snapshot requires a value.')
        }
        options.snapshotPath = resolve(process.cwd(), value)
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

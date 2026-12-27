import { resolve } from 'node:path'
import { importApelEvents } from './apel-events'
import { openMemberDatabase } from './db'
import { defaultApelEventsPath, defaultMemberDbPath } from './paths'

interface CliOptions {
  input?: string
  db?: string
  dryRun: boolean
  help: boolean
}

const HELP = `Usage: bun run import-apel-events [options]

Import plac_apelowy membership kick events into the member SQLite database.
Missing Discord accounts are created as unlinked historical accounts.

Options:
  --input <path>   plac_apelowy events JSON (default: ../discord-parser/output/discord-apel-events.json)
  --db <path>      SQLite database path (default: output/members.sqlite)
  --dry-run        Validate and count without writing
  -h, --help       Show this help
`

function parseCli(argv: string[]): CliOptions {
  const options: CliOptions = { dryRun: false, help: false }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
      case '--input':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--input requires a value.')
        }
        options.input = argv[index]
        break
      case '--db':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--db requires a value.')
        }
        options.db = argv[index]
        break
      case '--dry-run':
        options.dryRun = true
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

async function main(): Promise<void> {
  const cli = parseCli(Bun.argv.slice(2))
  if (cli.help) {
    console.log(HELP)
    return
  }

  const inputPath =
    cli.input === undefined ? defaultApelEventsPath : resolve(process.cwd(), cli.input)
  const dbPath = cli.db === undefined ? defaultMemberDbPath : resolve(process.cwd(), cli.db)
  const inputFile = Bun.file(inputPath)
  if (!(await inputFile.exists())) {
    throw new Error(
      `plac_apelowy events JSON not found: ${inputPath}. Run discord-parser harvest-apel first.`,
    )
  }

  const raw: unknown = await inputFile.json()
  const db = openMemberDatabase(dbPath)
  try {
    const result = importApelEvents(db, raw, { dryRun: cli.dryRun })
    console.log(
      `${cli.dryRun ? 'Dry run' : 'Import complete'}: ` +
        `processed=${result.processed} inserted=${result.inserted} updated=${result.updated} ` +
        `unchanged=${result.unchanged} accounts_created=${result.accountsCreated} ` +
        `linked_events=${result.eventsLinked} unlinked_events=${result.eventsUnlinked} ` +
        `unresolved_skipped=${result.unresolvedSkipped}`,
    )
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

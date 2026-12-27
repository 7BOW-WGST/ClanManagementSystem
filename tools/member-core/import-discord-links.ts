import { resolve } from 'node:path'
import { openMemberDatabase } from './db'
import { importDiscordLinks } from './discord-links'
import { defaultDiscordLinksPath, defaultMemberDbPath } from './paths'

interface CliOptions {
  input?: string
  db?: string
  reassign: boolean
  dryRun: boolean
  help: boolean
}

const HELP = `Usage: bun run import-discord-links [options]

Link historical Discord accounts to existing member identities.
The CSV only needs discord_id and member_id; extra columns such as username are ignored.

Options:
  --input <path>   Discord links CSV (default: input/discord-links.csv)
  --db <path>      SQLite database path (default: output/members.sqlite)
  --dry-run        Validate and count without writing
  --reassign       Allow moving an already-linked Discord account to another member
  -h, --help       Show this help
`

function parseCli(argv: string[]): CliOptions {
  const options: CliOptions = { reassign: false, dryRun: false, help: false }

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
      case '--reassign':
        options.reassign = true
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
    cli.input === undefined ? defaultDiscordLinksPath : resolve(process.cwd(), cli.input)
  const dbPath = cli.db === undefined ? defaultMemberDbPath : resolve(process.cwd(), cli.db)
  const inputFile = Bun.file(inputPath)
  if (!(await inputFile.exists())) {
    throw new Error(`Discord links CSV not found: ${inputPath}`)
  }

  const text = await inputFile.text()
  const db = openMemberDatabase(dbPath)
  try {
    const result = importDiscordLinks(db, text, {
      dryRun: cli.dryRun,
      reassign: cli.reassign,
    })
    console.log(
      `${cli.dryRun ? 'Dry run' : 'Import complete'}: ` +
        `processed=${result.processed} updated=${result.updated} skipped=${result.skipped} ` +
        `reassigned=${result.reassigned}`,
    )
    for (const update of result.updates) {
      const previous = update.previous_member_id === null
        ? 'unlinked'
        : `member ${update.previous_member_id}`
      console.log(
        `  line ${update.line}: ${update.discord_id} ${previous} -> member ` +
          `${update.member_id} "${update.member_nickname}"`,
      )
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

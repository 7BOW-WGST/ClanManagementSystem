import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { openMemberDatabase, toIsoTimestamp } from './db'
import { addMissingLeaveEvents } from './discord-repairs'
import { defaultMemberDbPath } from './paths'

interface CliOptions {
  at?: string
  sourceFormat: string
  db?: string
  apply: boolean
  help: boolean
}

const HELP = `Usage: bun run add-discord-missing-leaves --at <iso-timestamp> [options]

Insert synthetic leave events for accounts whose last event before the incident was
a join and that have no leave/ban starting after the incident.

Dry run by default; pass --apply to write synthetic leave events.

Options:
  --at <iso-timestamp>    Incident timestamp (required)
  --source-format <label> Source format label for synthetic events (default: security_breach_repair)
  --db <path>             SQLite database path (default: output/members.sqlite)
  --apply                 Write the synthetic leave events (default: dry run)
  -h, --help              Show this help
`

function parseCli(argv: string[]): CliOptions {
  const options: CliOptions = {
    sourceFormat: 'security_breach_repair',
    apply: false,
    help: false,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
      case '--at':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--at requires a value.')
        }
        options.at = toIsoTimestamp(argv[index] ?? '', '--at value') ?? undefined
        break
      case '--source-format':
        index += 1
        if (argv[index] === undefined || argv[index]?.trim() === '') {
          throw new Error('--source-format requires a value.')
        }
        options.sourceFormat = argv[index] ?? ''
        break
      case '--db':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--db requires a value.')
        }
        options.db = argv[index]
        break
      case '--apply':
        options.apply = true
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
  if (cli.at === undefined) {
    throw new Error('--at is required.')
  }

  const dbPath = cli.db === undefined ? defaultMemberDbPath : resolve(process.cwd(), cli.db)
  if (!existsSync(dbPath)) {
    throw new Error(`Member database not found: ${dbPath}`)
  }

  const db = openMemberDatabase(dbPath)
  try {
    const result = addMissingLeaveEvents(db, {
      incidentAt: cli.at,
      sourceFormat: cli.sourceFormat,
      dryRun: !cli.apply,
    })
    console.log(
      `Missing leaves at ${result.incidentAt}: processed_accounts=${result.processedAccounts} ` +
        `candidates=${result.candidates.length} existing=${result.existing} ` +
        `inserted=${result.inserted}`,
    )
    for (const candidate of result.candidates.slice(0, 20)) {
      console.log(
        `  ${candidate.discord_id} "${candidate.username ?? ''}" ` +
          `last_join=${candidate.last_join_at} next=${candidate.next_event_type ?? 'none'}`,
      )
    }
    if (result.candidates.length > 20) {
      console.log(`  ... ${result.candidates.length - 20} more`)
    }
    if (result.dryRun) {
      console.log(
        `Dry run: no changes. Re-run with --apply to insert ${result.inserted} synthetic leave events.`,
      )
    } else {
      console.log(`Inserted ${result.inserted} synthetic leave events into ${dbPath}.`)
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

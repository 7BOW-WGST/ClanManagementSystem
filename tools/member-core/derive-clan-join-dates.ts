import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { deriveClanJoinDates } from './clan-join-dates'
import { openMemberDatabase } from './db'
import { defaultMemberDbPath } from './paths'

interface CliOptions {
  db?: string
  apply: boolean
  help: boolean
}

const HELP = `Usage: bun run derive-clan-join-dates [options]

Derive confirmed clan join dates from War Thunder squadron joins that match
a linked Discord account join on the same or next UTC calendar date.
Other members keep the Discord placeholder and are flagged as unconfirmed.

Options:
  --db <path>   SQLite database path (default: output/members.sqlite)
  --apply       Write the derived join dates (default: dry run)
  -h, --help    Show this help
`

function parseCli(argv: string[]): CliOptions {
  const options: CliOptions = { apply: false, help: false }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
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

  const dbPath = cli.db === undefined ? defaultMemberDbPath : resolve(process.cwd(), cli.db)
  if (!existsSync(dbPath)) {
    throw new Error(`Member database not found: ${dbPath}`)
  }

  const db = openMemberDatabase(dbPath)
  try {
    const result = deriveClanJoinDates(db, { dryRun: !cli.apply })
    console.log(
      `Clan join dates: processed=${result.processed} confirmed=${result.confirmed} ` +
        `unconfirmed=${result.unconfirmed} manual_skipped=${result.manualSkipped} ` +
        `updated=${result.updated} unchanged=${result.unchanged}`,
    )
    for (const match of result.matches.slice(0, 20)) {
      console.log(
        `  ${match.member_id} "${match.nickname}" -> ${match.joined_at.slice(0, 10)} ` +
          `(${match.squadron}, wt=${match.wt_id}, discord=${match.discord_join_at.slice(0, 10)}, offset=${match.day_offset}d)`,
      )
    }
    if (result.matches.length > 20) {
      console.log(`  ... ${result.matches.length - 20} more confirmed`)
    }
    if (result.dryRun) {
      console.log(
        `Dry run: no changes. Re-run with --apply to update ${result.updated} members.`,
      )
    } else {
      console.log(`Updated ${result.updated} members in ${dbPath}.`)
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

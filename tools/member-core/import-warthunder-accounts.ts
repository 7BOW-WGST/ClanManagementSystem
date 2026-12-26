import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { openMemberDatabase } from './db'
import {
  buildOpenAllowlistCsv,
  mergeOpenAllowlist,
  parseOpenAllowlistCsv,
  type OpenAllowlistRow,
} from './open-allowlist'
import {
  defaultMemberDbPath,
  defaultWarthunderAccountsPath,
  defaultWarthunderLinksPath,
  defaultWarthunderOpenAllowlistPath,
} from './paths'
import { importWarthunderAccounts } from './warthunder-accounts'
import { parseWarthunderLinksCsv } from './warthunder-links'

interface CliOptions {
  input?: string
  db?: string
  links?: string
  openAllowlist?: string
  dryRun: boolean
  help: boolean
}

const HELP = `Usage: bun run import-warthunder-accounts [options]

Import War Thunder account projections into the member database.
Unmatched accounts from open squadrons are skipped and written to the open-allowlist CSV.

Options:
  --input <path>          War Thunder account JSON (default: ../warthunder-parser/output/warthunder-accounts.json)
  --db <path>             SQLite database path (default: output/members.sqlite)
  --links <path>          Manual links/allowlist CSV (default: input/warthunder-links.csv)
  --open-allowlist <path> Open-squadron review CSV (default: input/warthunder-open-allowlist.csv)
  --dry-run               Validate and count without writing
  -h, --help              Show this help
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
      case '--links':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--links requires a value.')
        }
        options.links = argv[index]
        break
      case '--open-allowlist':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--open-allowlist requires a value.')
        }
        options.openAllowlist = argv[index]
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
    cli.input === undefined
      ? defaultWarthunderAccountsPath
      : resolve(process.cwd(), cli.input)
  const dbPath = cli.db === undefined ? defaultMemberDbPath : resolve(process.cwd(), cli.db)

  const inputFile = Bun.file(inputPath)
  if (!(await inputFile.exists())) {
    throw new Error(
      `War Thunder account JSON not found: ${inputPath}. Run warthunder-parser harvest first.`,
    )
  }

  const linksPath =
    cli.links === undefined ? defaultWarthunderLinksPath : resolve(process.cwd(), cli.links)
  const linksFile = Bun.file(linksPath)
  let allowlist = new Set<string>()
  if (await linksFile.exists()) {
    allowlist = new Set(
      parseWarthunderLinksCsv(await linksFile.text()).map((row) => row.wt_id),
    )
  } else if (cli.links !== undefined) {
    throw new Error(`Links CSV not found: ${linksPath}`)
  }

  const openAllowlistPath =
    cli.openAllowlist === undefined
      ? defaultWarthunderOpenAllowlistPath
      : resolve(process.cwd(), cli.openAllowlist)
  const openAllowlistFile = Bun.file(openAllowlistPath)
  let openAllowlistRows: OpenAllowlistRow[] = []
  if (await openAllowlistFile.exists()) {
    openAllowlistRows = parseOpenAllowlistCsv(await openAllowlistFile.text())
    for (const row of openAllowlistRows) {
      if (row.allow) {
        allowlist.add(row.wt_id)
      }
    }
  }

  const raw: unknown = await inputFile.json()
  const db = openMemberDatabase(dbPath)
  try {
    const result = importWarthunderAccounts(db, raw, { dryRun: cli.dryRun, allowlist })
    console.log(
      `${result.dryRun ? 'Dry run' : 'Import'} complete: ` +
        `processed=${result.processed} inserted=${result.inserted} updated=${result.updated} ` +
        `linked=${result.linked} unlinked=${result.unlinked} ambiguous=${result.ambiguous} ` +
        `filtered=${result.filtered}`,
    )

    for (const account of result.unlinkedAccounts.slice(0, 20)) {
      console.log(`  unlinked ${account.wt_id} "${account.username}" (${account.reason})`)
    }
    if (result.unlinkedAccounts.length > 20) {
      console.log(`  ... ${result.unlinkedAccounts.length - 20} more unlinked accounts`)
    }

    if (result.filteredAccounts.length > 0) {
      console.log(
        `Filtered ${result.filteredAccounts.length} open-squadron non-members ` +
          `(not written to the database; review ${openAllowlistPath}):`,
      )
      for (const account of result.filteredAccounts.slice(0, 20)) {
        console.log(
          `  filtered ${account.wt_id} "${account.username}" ` +
            `(${account.squadron}, ${account.reason})`,
        )
      }
      if (result.filteredAccounts.length > 20) {
        console.log(`  ... ${result.filteredAccounts.length - 20} more filtered accounts`)
      }
    }

    const merged = mergeOpenAllowlist(openAllowlistRows, result.filteredAccounts)
    if (cli.dryRun) {
      console.log(
        `Dry run: ${openAllowlistPath} not modified ` +
          `(${result.filteredAccounts.length} filtered, ${merged.added} new rows would be added).`,
      )
    } else {
      mkdirSync(dirname(openAllowlistPath), { recursive: true })
      await Bun.write(openAllowlistPath, buildOpenAllowlistCsv(merged.rows))
      console.log(
        `Open-squadron review file updated: ${openAllowlistPath} ` +
          `(${merged.rows.length} rows, ${merged.added} added). Set allow=true to admit accounts on the next import.`,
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

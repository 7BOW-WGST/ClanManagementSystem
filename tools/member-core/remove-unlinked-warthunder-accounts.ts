import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { openMemberDatabase } from './db'
import {
  parseOpenAllowlistCsv,
  type OpenAllowlistRow,
} from './open-allowlist'
import {
  defaultMemberDbPath,
  defaultWarthunderOpenAllowlistPath,
} from './paths'
import {
  listUnlinkedWarthunderAccounts,
  removeUnlinkedWarthunderAccounts,
} from './remove-unlinked'
import type { WtSquadron } from './warthunder-accounts'

interface CliOptions {
  squadron?: string
  wtIds: Set<string>
  db?: string
  openAllowlist?: string
  apply: boolean
  help: boolean
}

const OPEN_SQUADRONS: WtSquadron[] = ['7BOWs']

const HELP = `Usage: bun run remove-unlinked-warthunder-accounts --squadron <code> --wt-id <id> [options]

Delete specific unlinked accounts from an open squadron.
Accounts with allow=true in the review CSV are protected and skipped.
Dry run by default; pass --apply to delete the selected rows.

Options:
  --squadron <code>       Open squadron to clean (supported: 7BOWs)
  --wt-id <id[,id...]>    War Thunder account ID(s) to delete (required; repeatable)
  --db <path>             SQLite database path (default: output/members.sqlite)
  --open-allowlist <path> Review CSV path (default: input/warthunder-open-allowlist.csv)
  --apply                 Delete the selected rows (default: dry run)
  -h, --help              Show this help
`

function addWtIds(target: Set<string>, raw: string): void {
  const parts = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '')
  if (parts.length === 0) {
    throw new Error('--wt-id requires at least one numeric ID.')
  }
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      throw new Error(`--wt-id must be numeric: ${part}`)
    }
    target.add(part)
  }
}

function parseCli(argv: string[]): CliOptions {
  const options: CliOptions = { wtIds: new Set<string>(), apply: false, help: false }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
      case '--squadron':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--squadron requires a value.')
        }
        options.squadron = argv[index]
        break
      case '--wt-id':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--wt-id requires a value.')
        }
        addWtIds(options.wtIds, argv[index] ?? '')
        break
      case '--db':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--db requires a value.')
        }
        options.db = argv[index]
        break
      case '--open-allowlist':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--open-allowlist requires a value.')
        }
        options.openAllowlist = argv[index]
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

function resolveSquadron(value: string | undefined): WtSquadron {
  if (value === undefined || value.trim() === '') {
    throw new Error('--squadron is required (supported: 7BOWs).')
  }
  const squadron = value.trim()
  if (!OPEN_SQUADRONS.includes(squadron as WtSquadron)) {
    throw new Error('Only open squadrons can be removed safely (supported: 7BOWs).')
  }
  return squadron as WtSquadron
}

async function main(): Promise<void> {
  const cli = parseCli(Bun.argv.slice(2))
  if (cli.help) {
    console.log(HELP)
    return
  }

  const squadron = resolveSquadron(cli.squadron)
  if (cli.wtIds.size === 0) {
    throw new Error('At least one --wt-id is required.')
  }

  const dbPath = cli.db === undefined ? defaultMemberDbPath : resolve(process.cwd(), cli.db)
  if (!existsSync(dbPath)) {
    throw new Error(`Member database not found: ${dbPath}`)
  }

  const openAllowlistPath =
    cli.openAllowlist === undefined
      ? defaultWarthunderOpenAllowlistPath
      : resolve(process.cwd(), cli.openAllowlist)
  const openAllowlistFile = Bun.file(openAllowlistPath)
  let allowlistRows: OpenAllowlistRow[] = []
  if (await openAllowlistFile.exists()) {
    allowlistRows = parseOpenAllowlistCsv(await openAllowlistFile.text())
  }
  const allowById = new Map(allowlistRows.map((row) => [row.wt_id, row.allow]))

  const db = openMemberDatabase(dbPath)
  try {
    const accounts = listUnlinkedWarthunderAccounts(db, squadron)
    const unlinkedById = new Map(accounts.map((account) => [account.wt_id, account]))

    const notFound = [...cli.wtIds].filter((wtId) => !unlinkedById.has(wtId))
    if (notFound.length > 0) {
      console.log(`Not unlinked in ${squadron}: ${notFound.join(', ')}`)
    }

    const selected = accounts.filter((account) => cli.wtIds.has(account.wt_id))
    if (selected.length === 0) {
      console.log(`No matching unlinked ${squadron} accounts found in ${dbPath}.`)
      return
    }

    const removable = selected.filter((account) => allowById.get(account.wt_id) !== true)

    console.log(`Selected unlinked ${squadron} accounts (${selected.length}):`)
    for (const account of selected) {
      const allow = allowById.get(account.wt_id) === true
      console.log(
        `  ${account.wt_id} "${account.username}" ` +
          `(allow=${String(allow)})` +
          (allow ? ' — protected, skipped' : ''),
      )
    }

    if (removable.length === 0) {
      console.log(
        'All selected accounts are allowlisted (allow=true); nothing deleted. ' +
          'Set allow=false in the review CSV first if you really want to remove one.',
      )
      return
    }

    if (!cli.apply) {
      console.log(
        `Dry run: no changes. Re-run with --apply to delete ${removable.length} database ` +
          `${removable.length === 1 ? 'row' : 'rows'}.`,
      )
      return
    }

    const deleted = removeUnlinkedWarthunderAccounts(
      db,
      squadron,
      new Set(removable.map((account) => account.wt_id)),
    )
    console.log(`Deleted ${deleted} unlinked ${squadron} accounts from ${dbPath}.`)
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

import { existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { openMemberDatabase } from './db'
import {
  buildOpenAllowlistCsv,
  parseOpenAllowlistCsv,
  resetOpenAllowlist,
  type OpenAllowlistRow,
} from './open-allowlist'
import {
  defaultMemberDbPath,
  defaultWarthunderOpenAllowlistPath,
} from './paths'
import {
  findWarthunderAccountsByIds,
  removeWarthunderAccountsByIds,
} from './remove-warthunder'

interface CliOptions {
  wtIds: Set<string>
  db?: string
  openAllowlist?: string
  includeLinked: boolean
  apply: boolean
  help: boolean
}

const HELP = `Usage: bun run remove-warthunder-accounts --wt-id <id> [options]

Delete specific War Thunder accounts from the member database by wt_id.
Linked accounts are skipped unless --include-linked is passed.
Dry run by default; pass --apply to delete the selected rows.

Options:
  --wt-id <id[,id...]>    War Thunder account ID(s) to delete (required; repeatable)
  --include-linked        Also delete accounts with member_id set (member record is kept)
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
  const options: CliOptions = {
    wtIds: new Set<string>(),
    includeLinked: false,
    apply: false,
    help: false,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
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
      case '--include-linked':
        options.includeLinked = true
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

  const db = openMemberDatabase(dbPath)
  try {
    const targets = findWarthunderAccountsByIds(db, cli.wtIds)
    const foundIds = new Set(targets.map((target) => target.wt_id))
    const missing = [...cli.wtIds].filter((wtId) => !foundIds.has(wtId))
    if (missing.length > 0) {
      console.log(`Not found in member database: ${missing.join(', ')}`)
    }

    if (targets.length === 0) {
      console.log(`No matching War Thunder accounts found in ${dbPath}.`)
      return
    }

    const removable = targets.filter(
      (target) => target.member_id === null || cli.includeLinked,
    )

    console.log(`War Thunder accounts matching --wt-id (${targets.length}):`)
    for (const target of targets) {
      const linked = target.member_id !== null
      const details =
        linked
          ? `member=${target.member_id} "${target.member_nickname ?? ''}"`
          : 'member=none'
      console.log(
        `  ${target.wt_id} "${target.username}" ` +
          `(squadron=${target.squadron ?? 'none'}, ${details})` +
          (linked && !cli.includeLinked ? ' — linked, skipped (use --include-linked)' : ''),
      )
    }

    if (removable.length === 0) {
      console.log(
        'All matching accounts are linked; nothing deleted. Pass --include-linked to delete them anyway.',
      )
      return
    }

    const removableIds = new Set(removable.map((target) => target.wt_id))
    const reset = resetOpenAllowlist(allowlistRows, removableIds)

    if (!cli.apply) {
      console.log(
        `Dry run: no changes. Re-run with --apply to delete ${removable.length} account` +
          `${removable.length === 1 ? '' : 's'}` +
          (reset.changed > 0 ? ` and reset ${reset.changed} allowlist entries.` : '.'),
      )
      return
    }

    const deleted = removeWarthunderAccountsByIds(db, removableIds)
    console.log(`Deleted ${deleted} War Thunder account${deleted === 1 ? '' : 's'} from ${dbPath}.`)

    if (reset.changed > 0) {
      mkdirSync(dirname(openAllowlistPath), { recursive: true })
      await Bun.write(openAllowlistPath, buildOpenAllowlistCsv(reset.rows))
      console.log(
        `Reset ${reset.changed} allowlist entr${reset.changed === 1 ? 'y' : 'ies'} to allow=false in ${openAllowlistPath}.`,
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

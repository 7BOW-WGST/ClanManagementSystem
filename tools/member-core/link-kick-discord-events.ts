import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { openMemberDatabase } from './db'
import { parseServerMembers, resolveKickDiscordLinks } from './kick-discord-links'
import { defaultMemberDbPath, defaultServerMembersPath } from './paths'

interface CliOptions {
  db?: string
  serverMembers?: string
  apply: boolean
  help: boolean
}

const HELP = `Usage: bun run link-kick-discord-events [options]

Resolve plac_apelowy kick events against Discord leave/ban events.
Creates synthetic Discord leaves when the kick was not registered.

Dry run by default; pass --apply to rebuild links and synthetic leaves.

Options:
  --db <path>              SQLite database path (default: output/members.sqlite)
  --server-members <path>  Current guild members snapshot (default: ../discord-parser/output/discord-server-members.json)
  --apply                  Write resolutions, links, and synthetic leaves (default: dry run)
  -h, --help               Show this help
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
      case '--server-members':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--server-members requires a value.')
        }
        options.serverMembers = argv[index]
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
  const serverMembersPath =
    cli.serverMembers === undefined
      ? defaultServerMembersPath
      : resolve(process.cwd(), cli.serverMembers)
  const serverFile = Bun.file(serverMembersPath)
  if (!(await serverFile.exists())) {
    throw new Error(
      `Server members snapshot not found: ${serverMembersPath}. ` +
        'Run "bun run harvest-members" in tools/discord-parser first.',
    )
  }

  const snapshot = parseServerMembers(await serverFile.json())
  const db = openMemberDatabase(dbPath)
  try {
    const result = resolveKickDiscordLinks(db, snapshot.ids, { dryRun: !cli.apply })
    console.log(
      `Kick/Discord resolution: kicks=${result.totalKicks} linked=${result.linked} ` +
        `synthetic_leave=${result.syntheticLeave} no_discord_leave=${result.noDiscordLeave} ` +
        `(server snapshot: ${snapshot.memberCount} members, fetched=${snapshot.fetchedAt ?? 'unknown'})`,
    )
    console.log(
      `methods=${Object.entries(result.methods)
        .map(([method, count]) => `${method}:${count}`)
        .join(' ')}`,
    )
    if (result.dryRun) {
      console.log(
        `Dry run: no changes. Re-run with --apply to write ${result.totalKicks} resolutions ` +
          `and ${result.syntheticLeave} synthetic leaves.`,
      )
    } else {
      console.log(
        `Applied ${result.totalKicks} kick resolutions and ${result.syntheticLeave} synthetic leaves.`,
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

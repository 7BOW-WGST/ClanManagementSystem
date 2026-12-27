import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { openMemberDatabase } from './db'
import {
  applyMemberRenumbering,
  planMemberRenumbering,
  remapWarthunderLinksCsv,
} from './member-renumber'
import { defaultMemberDbPath, defaultWarthunderLinksPath } from './paths'

interface CliOptions {
  creatorDiscordId?: string
  db?: string
  links?: string
  apply: boolean
  help: boolean
}

const HELP = `Usage: bun run renumber-members-by-join-date --creator-discord-id <id> [options]

Renumber member_id in member tables by earliest Discord join event.
The creator account is always member_id 1; other members follow by first join time.

Options:
  --creator-discord-id <id>  Discord ID pinned to member_id 1 (required)
  --db <path>                SQLite database path (default: output/members.sqlite)
  --links <path>             War Thunder links CSV to remap (default: input/warthunder-links.csv)
  --apply                    Write the new member IDs and remap the CSV (default: dry run)
  -h, --help                 Show this help
`

function parseCli(argv: string[]): CliOptions {
  const options: CliOptions = { apply: false, help: false }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
      case '--creator-discord-id':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--creator-discord-id requires a value.')
        }
        options.creatorDiscordId = argv[index]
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
  if (cli.creatorDiscordId === undefined) {
    throw new Error('--creator-discord-id is required.')
  }

  const dbPath = cli.db === undefined ? defaultMemberDbPath : resolve(process.cwd(), cli.db)
  if (!existsSync(dbPath)) {
    throw new Error(`Member database not found: ${dbPath}`)
  }
  const linksPath =
    cli.links === undefined ? defaultWarthunderLinksPath : resolve(process.cwd(), cli.links)

  const db = openMemberDatabase(dbPath)
  try {
    const plan = planMemberRenumbering(db, cli.creatorDiscordId)
    const linksFile = Bun.file(linksPath)
    let remappedLinks: { text: string; rowsUpdated: number } | null = null
    if (await linksFile.exists()) {
      remappedLinks = remapWarthunderLinksCsv(await linksFile.text(), plan)
    }

    console.log(
      `Member renumber plan: members=${plan.rows.length} changed=${plan.changed} ` +
        `links_rows_to_update=${remappedLinks?.rowsUpdated ?? 0}`,
    )
    for (const row of plan.rows) {
      console.log(
        `${String(row.newMemberId).padStart(3, ' ')} <- ${String(row.oldMemberId).padStart(3, ' ')} ` +
          `"${row.nickname}" (${row.discordId}, join=${row.firstJoinAt ?? 'creator override'})`,
      )
    }

    if (!cli.apply) {
      console.log('Dry run: no changes. Re-run with --apply to update the database and links CSV.')
      return
    }

    const updated = applyMemberRenumbering(db, plan)
    console.log(`Renumbered ${updated} members in ${dbPath}.`)

    if (remappedLinks !== null && remappedLinks.rowsUpdated > 0) {
      await Bun.write(linksPath, remappedLinks.text)
      console.log(
        `Updated ${remappedLinks.rowsUpdated} member_id values in ${linksPath}.`,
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

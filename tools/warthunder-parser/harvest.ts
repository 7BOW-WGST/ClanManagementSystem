import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { WtCache } from './cache'
import { fetchClanPage, parseClanPage } from './clan-page'
import { findExactNickname as findCompanionNickname } from './companion'
import { loadConfig, type WtConfig } from './config'
import type { NicknameLookupResult, WtCandidate } from './lookup'
import {
  findClanMemberIds,
  findExactNickname as findThunderApiNickname,
} from './thunderapi'

interface CliOptions {
  limit?: number
  refresh: boolean
  rosterOnly: boolean
  delayMs?: number
  output?: string
  help: boolean
}

interface WtAccount {
  wt_id: string
  username: string
  squadron: string
  squadron_role: string | null
  squadron_joined_at: string
}

type UnresolvedReason =
  | 'no_exact_match'
  | 'ambiguous_exact_match'
  | 'lookup_failed'
  | 'lookup_skipped'

const MAX_CONSECUTIVE_LOOKUP_FAILURES = 3

interface UnresolvedMember {
  squadron: string
  username: string
  reason: UnresolvedReason
  candidates: WtCandidate[]
  error?: string
}

interface WtSquadronMeta {
  squadron: string
  open: boolean
  clan_url: string
  clan_name: string
  clan_tag: string
  member_count: number
  processed_count: number
  resolved_count: number
  unresolved_count: number
}

interface WtOutput {
  meta: {
    fetched_at: string
    squadrons: WtSquadronMeta[]
    member_count: number
    processed_count: number
    resolved_count: number
    unresolved_count: number
  }
  accounts: WtAccount[]
  unresolved: UnresolvedMember[]
}

const HELP = `Usage: bun run harvest [options]

Harvest the War Thunder squadron rosters and resolve account IDs.
Squadrons are selected with WT_SQUADRONS (default: 7BOW,7BOWs,7BOWr).

Options:
  --limit <n>       Process at most n members per squadron (smoke testing)
  --refresh         Ignore the nickname ID cache
  --roster-only     Skip lookup API requests (cached IDs are still reused)
  --delay-ms <n>    Delay between lookup API requests
  --output <path>   Override the JSON output path
  -h, --help        Show this help
`

function positiveInteger(raw: string | undefined, flag: string): number {
  if (raw === undefined) {
    throw new Error(`${flag} requires a value.`)
  }
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${flag} must be a positive integer.`)
  }
  return value
}

function nonNegativeInteger(raw: string | undefined, flag: string): number {
  if (raw === undefined) {
    throw new Error(`${flag} requires a value.`)
  }
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${flag} must be a non-negative integer.`)
  }
  return value
}

function parseCli(argv: string[]): CliOptions {
  const options: CliOptions = { refresh: false, rosterOnly: false, help: false }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
      case '--limit':
        index += 1
        options.limit = positiveInteger(argv[index], '--limit')
        break
      case '--refresh':
        options.refresh = true
        break
      case '--roster-only':
        options.rosterOnly = true
        break
      case '--delay-ms':
        index += 1
        options.delayMs = nonNegativeInteger(argv[index], '--delay-ms')
        break
      case '--output':
        index += 1
        if (argv[index] === undefined) {
          throw new Error('--output requires a value.')
        }
        options.output = argv[index]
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

async function lookupNickname(
  nickname: string,
  config: WtConfig,
): Promise<NicknameLookupResult> {
  if (config.lookupProvider === 'companion') {
    return findCompanionNickname(nickname, {
      timeoutMs: config.requestTimeoutMs,
      userAgent: config.userAgent,
    })
  }

  return findThunderApiNickname(nickname, {
    baseUrl: config.thunderApiUrl,
    token: config.thunderApiToken,
    timeoutMs: config.requestTimeoutMs,
    userAgent: config.userAgent,
  })
}

async function main(): Promise<void> {
  const cli = parseCli(Bun.argv.slice(2))
  if (cli.help) {
    console.log(HELP)
    return
  }

  const config = await loadConfig()
  const outputPath =
    cli.output === undefined ? config.outputPath : resolve(process.cwd(), cli.output)
  const delayMs = cli.delayMs ?? config.searchDelayMs
  const fetchedAt = new Date().toISOString()

  if (!cli.rosterOnly) {
    console.log(
      config.lookupProvider === 'companion'
        ? 'Lookup provider: companion (legacy endpoint)'
        : `Lookup provider: ThunderAPI (${config.thunderApiUrl})`,
    )
  }

  const cache = new WtCache(config.cachePath)
  const accounts: WtAccount[] = []
  const unresolved: UnresolvedMember[] = []
  const squadronMetas: WtSquadronMeta[] = []
  const seenAccountIds = new Set<string>()
  let apiCalls = 0
  let parsedMembersTotal = 0

  try {
    for (const target of config.squadrons) {
      console.log(`Fetching clan page (${target.code}): ${target.clanUrl}`)
      const html = await fetchClanPage(
        target.clanUrl,
        config.requestTimeoutMs,
        config.userAgent,
      )
      const page = parseClanPage(html, target.clanUrl)
      const selected = page.members.slice(0, cli.limit)
      parsedMembersTotal += page.members.length

      console.log(
        cli.rosterOnly
          ? `Parsed ${page.members.length} squadron members from ${target.code}${target.open ? ' (open squadron)' : ''}; roster-only mode, skipping lookup API requests for ${selected.length} selected members.`
          : `Parsed ${page.members.length} squadron members from ${target.code}${target.open ? ' (open squadron)' : ''}; resolving account IDs for ${selected.length} selected members.`,
      )

      cache.upsertClanMembers(target.code, page.members, fetchedAt)

      const accountCountBefore = accounts.length
      const unresolvedCountBefore = unresolved.length
      let processed = 0
      let consecutiveLookupFailures = 0

      for (const member of selected) {
        let wtId: string | null = null
        let outcome = ''

        if (!cli.refresh) {
          const cached = cache.getCachedId(member.username)
          if (cached !== null) {
            wtId = cached.wtId
          }
        }

        if (wtId !== null) {
          outcome = `cached WT ID ${wtId}`
        } else if (cli.rosterOnly) {
          unresolved.push({
            squadron: target.code,
            username: member.username,
            reason: 'lookup_skipped',
            candidates: [],
          })
          outcome = 'skipped lookup (roster-only)'
        } else {
          if (apiCalls > 0 && delayMs > 0) {
            await Bun.sleep(delayMs)
          }
          apiCalls += 1
          console.log(
            `[${target.code} ${processed + 1}/${selected.length}] ${member.username}: looking up WT ID...`,
          )

          try {
            const result = await lookupNickname(member.username, config)
            consecutiveLookupFailures = 0

            if (result.exact !== null) {
              wtId = result.exact.wtId
              cache.setCachedId(
                member.username,
                wtId,
                result.exact.username,
                new Date().toISOString(),
              )
              outcome = `resolved to WT ID ${wtId}`
            } else if (result.exactMatches.length > 1) {
              unresolved.push({
                squadron: target.code,
                username: member.username,
                reason: 'ambiguous_exact_match',
                candidates: result.exactMatches,
              })
              outcome = `unresolved (ambiguous_exact_match, ${result.exactMatches.length} exact matches)`
            } else {
              unresolved.push({
                squadron: target.code,
                username: member.username,
                reason: 'no_exact_match',
                candidates: result.candidates.slice(0, 10),
              })
              outcome = 'unresolved (no_exact_match)'
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            consecutiveLookupFailures += 1
            unresolved.push({
              squadron: target.code,
              username: member.username,
              reason: 'lookup_failed',
              candidates: [],
              error: message,
            })
            processed += 1
            console.log(
              `[${target.code} ${processed}/${selected.length}] ${member.username}: lookup failed ` +
                `(${consecutiveLookupFailures}/${MAX_CONSECUTIVE_LOOKUP_FAILURES}): ${message}`,
            )

            if (consecutiveLookupFailures >= MAX_CONSECUTIVE_LOOKUP_FAILURES) {
              const detail = message.endsWith('.') ? message : `${message}.`
              throw new Error(
                `Aborting after ${consecutiveLookupFailures} consecutive lookup failures. ` +
                  `Last error: ${detail} Successful lookups remain cached; rerun later or use --roster-only.`,
              )
            }
            continue
          }
        }

        if (wtId !== null) {
          if (seenAccountIds.has(wtId)) {
            console.warn(
              `Skipping duplicate WT ID ${wtId} (${member.username}) in ${target.code}; already recorded in an earlier squadron.`,
            )
          } else {
            seenAccountIds.add(wtId)
            accounts.push({
              wt_id: wtId,
              username: member.username,
              squadron: target.code,
              squadron_role: member.squadronRole,
              squadron_joined_at: member.squadronJoinedAt,
            })
          }
        }

        processed += 1
        console.log(`[${target.code} ${processed}/${selected.length}] ${member.username}: ${outcome}`)
      }

      if (!cli.rosterOnly && config.lookupProvider === 'thunderapi') {
        const missed = unresolved.filter(
          (item) => item.squadron === target.code && item.reason === 'no_exact_match',
        )
        if (missed.length > 0) {
          try {
            const clanMemberIds = await findClanMemberIds(page.clanName, {
              baseUrl: config.thunderApiUrl,
              token: config.thunderApiToken,
              timeoutMs: config.requestTimeoutMs,
              userAgent: config.userAgent,
            })
            const selectedByUsername = new Map<string, (typeof selected)[number]>()
            for (const member of selected) {
              selectedByUsername.set(member.username, member)
            }

            const resolvedEntries = new Set<UnresolvedMember>()
            for (const item of missed) {
              const wtId = clanMemberIds.get(item.username)
              const member = selectedByUsername.get(item.username)
              if (wtId === undefined || member === undefined) {
                continue
              }

              resolvedEntries.add(item)
              if (seenAccountIds.has(wtId)) {
                console.warn(
                  `Skipping duplicate WT ID ${wtId} (${item.username}) in ${target.code}; already recorded in an earlier squadron.`,
                )
              } else {
                seenAccountIds.add(wtId)
                accounts.push({
                  wt_id: wtId,
                  username: member.username,
                  squadron: target.code,
                  squadron_role: member.squadronRole,
                  squadron_joined_at: member.squadronJoinedAt,
                })
              }
              cache.setCachedId(item.username, wtId, member.username, new Date().toISOString())
              console.log(
                `[${target.code}] ${item.username}: resolved via clan roster fallback to WT ID ${wtId}`,
              )
            }

            if (resolvedEntries.size > 0) {
              for (let index = unresolved.length - 1; index >= 0; index -= 1) {
                const entry = unresolved[index]
                if (entry !== undefined && resolvedEntries.has(entry)) {
                  unresolved.splice(index, 1)
                }
              }
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            console.warn(`Clan roster fallback unavailable for ${target.code}: ${message}`)
          }
        }
      }

      squadronMetas.push({
        squadron: target.code,
        open: target.open,
        clan_url: target.clanUrl,
        clan_name: page.clanName,
        clan_tag: page.clanTag,
        member_count: page.memberCount,
        processed_count: selected.length,
        resolved_count: accounts.length - accountCountBefore,
        unresolved_count: unresolved.length - unresolvedCountBefore,
      })
    }

    const meta = {
      fetched_at: fetchedAt,
      squadrons: squadronMetas,
      member_count: squadronMetas.reduce((sum, squadron) => sum + squadron.member_count, 0),
      processed_count: squadronMetas.reduce((sum, squadron) => sum + squadron.processed_count, 0),
      resolved_count: accounts.length,
      unresolved_count: unresolved.length,
    }

    const output: WtOutput = {
      meta,
      accounts,
      unresolved,
    }

    mkdirSync(dirname(outputPath), { recursive: true })
    await Bun.write(outputPath, `${JSON.stringify(output, null, 2)}\n`)

    console.log(`War Thunder accounts written to ${outputPath}`)
    console.log(
      `squadrons=${config.squadrons.map((squadron) => squadron.code).join(',')} ` +
        `parsed=${parsedMembersTotal} processed=${meta.processed_count} ` +
        `resolved=${meta.resolved_count} unresolved=${meta.unresolved_count} ` +
        `api_calls=${apiCalls}`,
    )
  } finally {
    cache.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

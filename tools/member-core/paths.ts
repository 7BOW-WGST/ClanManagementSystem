import { resolve } from 'node:path'

export const toolDir = import.meta.dir
export const defaultRosterPath = resolve(toolDir, '../discord-parser/output/discord-members.json')
export const defaultWarthunderAccountsPath = resolve(
  toolDir,
  '../warthunder-parser/output/warthunder-accounts.json',
)
export const defaultMemberDbPath = resolve(toolDir, './output/members.sqlite')
export const defaultDiscordEventsPath = resolve(
  toolDir,
  '../discord-parser/output/discord-events.json',
)
export const defaultApelEventsPath = resolve(
  toolDir,
  '../discord-parser/output/discord-apel-events.json',
)
export const defaultServerMembersPath = resolve(
  toolDir,
  '../discord-parser/output/discord-server-members.json',
)
export const defaultNicknameCsvPath = resolve(toolDir, './input/nicknames.csv')
export const defaultDiscordLinksPath = resolve(toolDir, './input/discord-links.csv')
export const defaultWarthunderLinksPath = resolve(toolDir, './input/warthunder-links.csv')
export const defaultWarthunderOpenAllowlistPath = resolve(
  toolDir,
  './input/warthunder-open-allowlist.csv',
)

// PreToolUse hook for Bash.
// - Blocks any command that names an environment or secret file, so secrets
//   are never written by redirection, copied, or read into the transcript.
// - Before a commit, scans everything that could land: tracked changes
//   against HEAD plus untracked, not-ignored files. This does not depend on
//   how the command is phrased (`git add . && git commit`, `git -C dir
//   commit`, pathspec commits).
// - Before a push, scans the commits the push would publish.
// - Blocks pushes to main, skipping git hooks, and live deploys by hand.
// - Blocks remote D1 commands and Cloudflare API calls that touch the
//   encrypted safeguarding table, `wrangler secret` commands on the
//   safeguarding key, and any `wrangler d1` or D1 API command on a database
//   that is not a main DB database (#89, #109).
// - Blocks remote D1 commands and D1 API calls that would copy or change live
//   personal data; live D1 metadata stays readable (#111).
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import {
  LIVE_CLOUDFLARE_ENV,
  LIVE_DATA_MESSAGE,
  liveD1ApiReason,
  liveD1CommandReason,
} from './lib/live-data.mjs'
import { block, findSecrets, isSecretFile, runGuard } from './lib/patterns.mjs'
import {
  SAFEGUARDING_KEY,
  SAFEGUARDING_MESSAGE,
  SAFEGUARDING_TABLE,
  allowedDatabases,
  cloudflareCallReason,
  liveDatabases,
  restoresLiveDatabase,
  unknownD1Paths,
} from './lib/safeguarding.mjs'

const MAX_SCAN_BYTES = 1024 * 1024

// Message text (commit messages, PR and issue titles and bodies) may mention
// `.env` or `--no-verify` in prose, so it is removed before the command is
// checked, but only within the command it belongs to (#200): `-b` or `-t`
// before a quoted path is an ordinary flag in `cat`, `sort` or `head`.
// Content is still scanned for secrets before a commit or push.
const GIT_COMMIT = /\bgit\b[^;&|\n]*\bcommit\b/
const GH_TEXT = /\bgh\s+(pr|issue)\b/
const GH_API = /\bgh\s+api\b/
const PROSE_COMMAND = new RegExp(`${GIT_COMMIT.source}|${GH_TEXT.source}|${GH_API.source}`)

// A quoted value, unless it is double-quoted and runs a command: `$(...)` and
// backticks inside double quotes are run, so that text is checked.
const QUOTED = `("(?:[^"\\\\$\`]|\\\\.|\\$(?!\\())*"|'[^']*')`

function messageFlags(segment) {
  // `git commit -t` is a template file, so only -m and --message are text.
  if (GIT_COMMIT.test(segment)) return '-m|--message'
  if (GH_TEXT.test(segment)) return '-b|--body|-t|--title'
  if (GH_API.test(segment)) return '(?:-[fF]|--field|--raw-field)\\s+(?:title|body)='
  return null
}

function withoutMessages(segment) {
  const flags = messageFlags(segment)
  if (!flags) return segment
  const flag = flags.endsWith('=') ? `(${flags})()` : `(${flags})(\\s+|=)`
  return segment.replace(new RegExp(`(^|\\s)${flag}${QUOTED}`, 'g'), '$1')
}

// Splits a command into the commands it runs, at `;`, `&`, `&&`, `|`, `||`
// and line breaks outside quotes, so a quoted message may hold any of them.
// The parts join back to the original text.
function segments(text) {
  const parts = []
  let start = 0
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === '\\' && quote === '"') i++
      else if (c === quote) quote = null
      continue
    }
    if (c === '\\') i++
    else if (c === '"' || c === "'") quote = c
    else if (c === ';' || c === '&' || c === '|' || c === '\n') {
      if (i > start) parts.push(text.slice(start, i))
      start = i
      while (text[i + 1] === c) i++
    }
  }
  parts.push(text.slice(start))
  return parts
}

// Prose may be skipped, but nothing else: the message of a `git commit` and
// the title or body of a `gh pr`, `gh issue` or `gh api` command. Any other
// heredoc or quoted text is checked, because it could name a secret file or
// feed a query.
function withoutProse(command) {
  // Heredoc bodies first, judged by the command that reads them. A body is
  // prose only if it is fed to a prose command and nothing in it is run (a
  // quoted delimiter, or no `$(...)` or backticks). Other bodies stay in
  // place, set aside while the command is split so a stray quote in them
  // cannot hide what follows.
  const bodies = []
  const rest = command.replace(
    /(^|\n)([^\n]*?)(<<-?\s*(['"]?)(\w+)\4)([^\n]*)((?:\n[\s\S]*?)?\n\t*\5)(?=\s|$)/g,
    (heredoc, start, opener, marker, quote, word, after, body) => {
      const reader = opener.split(/;|&&|\|\||\|/).pop()
      const literal = quote !== '' || !/\$\(|`/.test(body)
      if (PROSE_COMMAND.test(reader) && literal) return `${start}${opener} ${after}`
      bodies.push(body)
      return `${start}${opener}${marker}${after}\0${bodies.length - 1}\0`
    },
  )
  return segments(rest)
    .map(withoutMessages)
    .join('')
    .replace(/\0(\d+)\0/g, (_, n) => bodies[Number(n)])
}

// `wrangler d1 <command> <database>`: the database must be the DB binding, a
// main database name or a literal main id from wrangler.jsonc. Anything else,
// including a shell variable or command substitution, is refused.
const D1_NO_DATABASE = new Set(['list', 'create', '--help', '-h'])

function unknownD1Databases(command, projectDir) {
  const { ids, names } = allowedDatabases(projectDir)
  const words = command.match(/"[^"]*"|'[^']*'|\S+/g) ?? []
  const unknown = []
  for (let i = 0; i < words.length; i++) {
    if (words[i] !== 'd1' || !words.slice(Math.max(0, i - 3), i).some((w) => /wrangler$/.test(w)))
      continue
    let j = i + 1
    // `migrations apply`, `time-travel info` and similar take two words.
    if (['migrations', 'time-travel', 'insights'].includes(words[j])) j++
    if (D1_NO_DATABASE.has(words[i + 1])) continue
    j++
    while (j < words.length && words[j].startsWith('-')) j += words[j].includes('=') ? 1 : 2
    const database = (words[j] ?? '').replace(/^['"]|['"]$/g, '')
    if (!database || /[;&|]/.test(database)) {
      unknown.push('(missing)')
      continue
    }
    const known = names.has(database.toLowerCase()) || ids.has(database.toLowerCase())
    if (!known || /[$`]/.test(words[j])) unknown.push(database)
  }
  return unknown
}

// The file given to `wrangler secret bulk`, or null when the secrets come from
// standard input. Flags and their values are skipped.
function bulkSecretsFile(args) {
  const words = (args.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^['"]|['"]$/g, ''))
  for (let i = 0; i < words.length; i++) {
    if (words[i].startsWith('-')) {
      if (!words[i].includes('=')) i++
      continue
    }
    return words[i]
  }
  return null
}

// Why a command touches the safeguarding store, or null. Local D1 (`--local`,
// the default) holds made-up data, so only a remote D1 command, a Cloudflare
// API call or a `wrangler secret` command is checked. SQL in a `--file`, and
// the secrets file given to `wrangler secret bulk`, are read so they are
// checked too.
function safeguardingReason(command, cwd, projectDir) {
  if (restoresLiveDatabase(command, projectDir))
    return 'a Time Travel restore of a live database is founder-only, because it also changes the safeguarding records'
  if (/\bwrangler\b[\s\S]*\bd1\b/.test(command) && /--remote\b/.test(command)) {
    let sql = command
    for (const [, , path] of command.matchAll(/--file(?:=|\s+)(['"]?)([^\s'"]+)\1/g)) {
      const file = isAbsolute(path) ? path : join(cwd, path)
      if (existsSync(file) && statSync(file).isFile() && statSync(file).size <= MAX_SCAN_BYTES)
        sql += `\n${readFileSync(file, 'utf8')}`
    }
    if (SAFEGUARDING_TABLE.test(sql))
      return 'it touches the safeguarding_items table on a real database'
  }
  if (/\bwrangler\b[^;&|\n]*\bsecret\b/.test(command) && SAFEGUARDING_KEY.test(command))
    return 'it reads or sets a safeguarding key'
  for (const [, args] of command.matchAll(/\bwrangler\b[^;&|\n]*\bsecret\s+bulk\b([^;&|\n]*)/g)) {
    const name = bulkSecretsFile(args)
    const file = name && (isAbsolute(name) ? name : join(cwd, name))
    if (
      !file ||
      !existsSync(file) ||
      !statSync(file).isFile() ||
      statSync(file).size > MAX_SCAN_BYTES
    )
      return 'the secrets given to wrangler secret bulk cannot be checked; pass a readable file'
    if (SAFEGUARDING_KEY.test(readFileSync(file, 'utf8')))
      return 'its secrets file sets a safeguarding key'
  }
  if (/api\.cloudflare\.com/i.test(command)) return cloudflareCallReason(command)
  return null
}

// After a build, Wrangler deploys the generated config whatever the command
// says (ADR-0009). So a hand deploy is live if it sets CLOUDFLARE_ENV=live or
// names `--env live`, or if the last build was for live: its generated config
// names a live database. A dry run deploys nothing.
function deploysLiveByHand(command, projectDir) {
  for (const segment of command.split(/;|&&|\|\||\n/)) {
    if (!/\bwrangler\b[^|]*\bdeploy\b/.test(segment)) continue
    if (/(--env|-e)[=\s]+['"]?live\b/.test(segment) || LIVE_CLOUDFLARE_ENV.test(command))
      return true
    if (/--dry-run\b/.test(segment)) continue
    const generated = join(projectDir, '.output', 'server', 'wrangler.json')
    if (!existsSync(generated)) continue
    const text = readFileSync(generated, 'utf8').toLowerCase()
    if ([...liveDatabases(projectDir).ids].some((id) => text.includes(id))) return true
  }
  return false
}

// Wrangler is the only migration runner (ADR-0009, condition 2). The Drizzle
// schema leaves out safeguarding_items on purpose, so drizzle-kit would treat
// that table as something to drop; it may only generate SQL for review.
const DRIZZLE_KIT_WRITES = /\bdrizzle-kit\b[^;&|\n]*\b(push|migrate|drop|up)\b/

// `$'...'` (ANSI-C quoting) with its escapes decoded, so `$'\x2eenv'` is seen
// as `.env`.
function decodeAnsiC(text) {
  return text.replace(/\$'((?:[^'\\]|\\.)*)'/g, (_, body) =>
    body.replace(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)/g, (_, code) => {
      if (code[0] === 'x') return String.fromCharCode(parseInt(code.slice(1), 16))
      if (/^[0-7]/.test(code)) return String.fromCharCode(parseInt(code, 8))
      return { n: '\n', t: '\t', r: '\r' }[code] ?? code
    }),
  )
}

function tokens(command) {
  // Split on whitespace, shell operators and backticks, and on `=` so
  // `--file=.env` is seen. Simple quoting is then undone, so `'.e''nv'` and
  // `.\env` are seen as `.env` (#47). A determined bypass is out of scope.
  return command
    .split(/[\s;&|()<>=`]+/)
    .map((token) => decodeAnsiC(token).replace(/['"\\]/g, ''))
    .filter(Boolean)
}

// Names a glob could expand to though the file is not here, such as when the
// command changes directory first.
const SECRET_DOTFILES = ['.env', '.env.local', '.envrc', '.dev.vars', '.dev.vars.live', '.npmrc']

function globPattern(glob) {
  let source = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    const close = c === '[' ? glob.indexOf(']', i + 2) : -1
    if (c === '*') source += '[^/]*'
    else if (c === '?') source += '[^/]'
    else if (close !== -1) {
      const set = glob
        .slice(i + 1, close)
        .replace(/^!/, '^')
        .replace(/\\/g, '\\\\')
      source += `[${set}]`
      i = close
    } else source += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  }
  return new RegExp(`^${source}$`)
}

// True when a glob such as `.env*` or `*.pem` could match a secret file (#47).
// As in the shell, a wildcard never matches a leading dot. Files in the
// working directory are matched for real; dotfiles also against known names.
function isSecretGlob(token, cwd) {
  if (!/[*?[]/.test(token)) return false
  const slash = token.lastIndexOf('/')
  const dir = token.slice(0, slash + 1)
  const base = token.slice(slash + 1)
  if (!base) return false
  let pattern
  try {
    pattern = globPattern(base)
  } catch {
    return true
  }
  const matches = (name) => pattern.test(name) && (base.startsWith('.') || !name.startsWith('.'))
  if (base.startsWith('.') && SECRET_DOTFILES.some(matches)) return true
  if (/[*?[]/.test(dir)) return false
  const folder = isAbsolute(dir) ? dir : join(cwd, dir)
  let names
  try {
    names = readdirSync(folder)
  } catch {
    return false
  }
  return names.some((name) => matches(name) && isSecretFile(`${dir}${name}`))
}

function gitDir(command, cwd) {
  const match = command.match(/\bgit\s+(?:-c\s+\S+\s+)*-C\s+(\S+)/)
  if (!match) return cwd
  const dir = match[1].replace(/^['"]|['"]$/g, '')
  return isAbsolute(dir) ? dir : join(cwd, dir)
}

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

function tryGit(cwd, args) {
  try {
    return git(cwd, args)
  } catch {
    return null
  }
}

function addedLines(diff) {
  return diff
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1))
    .join('\n')
}

function check(files, text, when) {
  const secretFiles = files.filter(isSecretFile)
  if (secretFiles.length > 0) {
    block(
      `${when} would include secret or environment files: ${secretFiles.join(', ')}. Remove or unstage them.`,
    )
  }
  const findings = findSecrets(text)
  if (findings.length > 0) {
    const names = [...new Set(findings.map((f) => f.name))].join(', ')
    block(
      `${when} would include something that looks like a secret (${names}). Remove it, and if it was ever ` +
        'real, tell your EM so it can be rotated.',
    )
  }
}

function scanBeforeCommit(cwd) {
  const hasHead = tryGit(cwd, ['rev-parse', '--verify', 'HEAD']) !== null
  const base = hasHead ? ['diff', 'HEAD'] : ['diff', '--cached']
  const changed = (tryGit(cwd, [...base, '--name-only', '--diff-filter=ACMR']) ?? '')
    .split('\n')
    .filter(Boolean)
  const untracked = (tryGit(cwd, ['ls-files', '--others', '--exclude-standard']) ?? '')
    .split('\n')
    .filter(Boolean)

  let text = addedLines(tryGit(cwd, [...base, '--unified=0', '--diff-filter=ACMR']) ?? '')
  for (const file of untracked) {
    const path = join(cwd, file)
    // A symlink to a directory (a linked node_modules, say) is not a file to scan.
    if (!existsSync(path) || !statSync(path).isFile() || statSync(path).size > MAX_SCAN_BYTES)
      continue
    text += `\n${readFileSync(path, 'utf8')}`
  }
  check([...changed, ...untracked], text, 'this commit')
}

function scanBeforePush(cwd) {
  // Compare with main as last fetched; with no remote main, scan everything
  // since the empty tree.
  const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
  const range =
    tryGit(cwd, ['rev-parse', '--verify', 'origin/main']) !== null
      ? 'origin/main...HEAD'
      : `${emptyTree}..HEAD`
  const files = (tryGit(cwd, ['diff', '--name-only', '--diff-filter=ACMR', range]) ?? '')
    .split('\n')
    .filter(Boolean)
  const text = addedLines(tryGit(cwd, ['diff', '--unified=0', '--diff-filter=ACMR', range]) ?? '')
  check(files, text, 'this push')
}

await runGuard(async (input) => {
  const fullCommand = input.tool_input?.command ?? ''
  // Prose aside, heredocs and quoted text are command too: they could name a
  // secret file, or feed a query or an API call.
  const command = withoutProse(fullCommand)
  const cwd = input.cwd || process.cwd()

  const named = tokens(command).filter((token) => isSecretFile(token) || isSecretGlob(token, cwd))
  if (named.length > 0) {
    block(
      `this command names a secret or environment file (${[...new Set(named)].join(', ')}). Agents never read, ` +
        'write, copy or move these files. Use a .example file, or ask your EM.',
    )
  }

  const projectDir = process.env.CLAUDE_PROJECT_DIR || cwd
  const reason = safeguardingReason(command, cwd, projectDir)
  if (reason) block(`this command is not allowed: ${reason}. ${SAFEGUARDING_MESSAGE}`)
  const liveReason =
    liveD1CommandReason(command, projectDir) ??
    (/api\.cloudflare\.com/i.test(command) ? liveD1ApiReason(command, projectDir) : null)
  if (liveReason) block(`this command is not allowed: ${liveReason}. ${LIVE_DATA_MESSAGE}`)
  const unknown = [
    ...unknownD1Databases(command, projectDir),
    ...(/api\.cloudflare\.com/i.test(command)
      ? unknownD1Paths(command, allowedDatabases(projectDir).ids)
      : []),
  ]
  if (unknown.length > 0) {
    block(
      `this D1 command uses database ${unknown.join(', ')}, which is not the DB binding or a main ` +
        `database in wrangler.jsonc.`,
    )
  }

  if (deploysLiveByHand(command, projectDir)) {
    block(
      "live deploys happen only from the founder's `live` branch in Workers Builds, never by hand. " +
        'If the last build was for live, rebuild without CLOUDFLARE_ENV first.',
    )
  }

  if (DRIZZLE_KIT_WRITES.test(command)) {
    block(
      'drizzle-kit never applies or drops anything: Wrangler is the only migration runner. Use ' +
        '`drizzle-kit generate` for SQL to review, then `bun run db:migrate:local` (ADR-0009).',
    )
  }

  for (const segment of command.split(/;|&&|\|\||\n/)) {
    if (
      /\bwrangler\b[^|]*\bd1\s+migrations\b/.test(segment) &&
      /--remote\b/.test(segment) &&
      !/--config\b/.test(segment)
    ) {
      block(
        'a remote `wrangler d1 migrations` command must pass `--config wrangler.jsonc`: after a build, ' +
          'Wrangler reads the generated config and ignores --env (ADR-0009).',
      )
    }
  }

  if (!/\bgit\b/.test(command)) return

  if (
    /\bgit\b[^;&|]*\s--no-verify\b/.test(command) ||
    /\bgit\b[^;&|]*\bcommit\b[^;&|]*\s-n\b/.test(command)
  ) {
    block('do not skip git hooks (--no-verify). Fix what the hook reports instead.')
  }

  if (
    /\bgit\b[^;&|]*\bpush\b[^;&|]*(\s|:|\+)(refs\/heads\/)?(main|master)(?=\s|$|[;&|])/.test(
      command,
    )
  ) {
    block('never push to main. Push your branch and open a pull request.')
  }

  const dir = gitDir(command, cwd)
  if (/\bgit\b[^;&|]*\bcommit\b/.test(command)) scanBeforeCommit(dir)
  if (/\bgit\b[^;&|]*\bpush\b/.test(command)) scanBeforePush(dir)
})

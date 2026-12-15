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
import { homedir } from 'node:os'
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
// checked, but only from the command it belongs to (#200): `-b` or `-t`
// before a quoted path is an ordinary flag in `cat`, `sort` or `head`.
// Content is still scanned for secrets before a commit or push.

// The start of a command: operators and space, then subshell or group
// openers, then environment assignments and wrappers such as `env`. A prose
// command is recognised only as the command word, never as a later argument
// or in a comment (Security Reviewer, #251).
const COMMAND_START = String.raw`^[\s;&|]*(?:[({!]\s*)*(?:(?:\w+=\S*|command|env|exec|nohup|time)\s+)*`
const GIT_OPTIONS = String.raw`(?:\s+(?:-[cC]\s+\S+|--[\w-]+(?:=\S+)?))*`
const GH_OPTIONS = String.raw`(?:\s+(?:-R|--repo)(?:\s+|=)\S+)?`
const GIT_COMMIT = new RegExp(String.raw`${COMMAND_START}git${GIT_OPTIONS}\s+commit\b`)
const GH_TEXT = new RegExp(String.raw`${COMMAND_START}gh${GH_OPTIONS}\s+(?:pr|issue)\b`)
const GH_API = new RegExp(String.raw`${COMMAND_START}gh${GH_OPTIONS}\s+api\b`)

// A quoted value, unless it is double-quoted and runs a command: `$(...)` and
// backticks inside double quotes are run, so that text is checked.
const QUOTED = String.raw`("(?:[^"\\$` + '`' + String.raw`]|\\.|\$(?!\())*"|'[^']*')`

// The message flags of one command: `flag` is the option, `joiner` what
// comes between it and the quoted value.
function messageFlags(segment) {
  // `git commit -t` is a template file, so only -m and --message are text.
  if (GIT_COMMIT.test(segment)) return { flag: '-m|--message', joiner: String.raw`(?:\s+|=)` }
  if (GH_TEXT.test(segment)) return { flag: '-b|--body|-t|--title', joiner: String.raw`(?:\s+|=)` }
  // `-F` and `--field` read a file when the value starts with `@`, so only
  // the raw fields are text.
  if (GH_API.test(segment))
    return { flag: '-f|--raw-field', joiner: String.raw`\s+(?:title|body)=` }
  return null
}

function isProseCommand(segment) {
  return messageFlags(segment) !== null
}

function withoutMessages(segment) {
  const message = messageFlags(segment)
  if (!message) return segment
  const pattern = new RegExp(String.raw`(^|\s)(?:${message.flag})${message.joiner}${QUOTED}`, 'g')
  return segment.replace(pattern, '$1')
}

// Splits a command into the commands it runs, at `;`, `&`, `&&`, `|`, `||`
// and line breaks outside quotes, so a quoted message may hold any of them.
// `$'...'` is a quote in which `\'` is escaped. A `#` at the start of a word
// begins a comment, whose quotes mean nothing. The parts join back to the
// original text.
function segments(text) {
  const parts = []
  let start = 0
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === '\\' && quote !== "'") i++
      else if (c === quote[quote.length - 1]) quote = null
      continue
    }
    if (c === '\\') i++
    else if (c === '$' && text[i + 1] === "'") {
      quote = "$'"
      i++
    } else if (c === '"' || c === "'") quote = c
    else if (c === '#' && (i === 0 || /[\s;&|()]/.test(text[i - 1]))) {
      const end = text.indexOf('\n', i)
      i = (end === -1 ? text.length : end) - 1
    } else if (c === ';' || c === '&' || c === '|' || c === '\n') {
      if (i > start) parts.push(text.slice(start, i))
      start = i
      while (text[i + 1] === c) i++
    }
  }
  parts.push(text.slice(start))
  return parts
}

// A heredoc: the line that opens it, and its body up to the delimiter line.
const HEREDOC = new RegExp(
  [
    String.raw`(?<start>^|\n)`,
    String.raw`(?<opener>[^\n]*?)`, // the command line up to `<<`
    String.raw`(?<marker><<-?\s*(?<quote>['"]?)(?<word>\w+)\k<quote>)`, // <<EOF, <<'EOF', <<-"EOF"
    String.raw`(?<after>[^\n]*)`, // the rest of the opening line
    String.raw`(?<body>(?:\n[\s\S]*?)?\n\t*\k<word>)(?=\s|$)`, // the body and the delimiter line
  ].join(''),
  'g',
)

// True when a heredoc opened by this line is read by a prose command: the
// command it is fed to is `git commit` or `gh`, or it is `cat` inside a
// `$(...)` in such a command's message. `bash -s gh pr <<EOF` is a script.
function feedsProse(opener) {
  const command = segments(opener).at(-1)
  if (!isProseCommand(command)) return false
  const inner = Math.max(command.lastIndexOf('$('), command.lastIndexOf('`'))
  return inner === -1 || /^[$(`]*\s*cat\s*$/.test(command.slice(inner))
}

// Prose may be skipped, but nothing else: the message of a `git commit` and
// the title or body of a `gh pr`, `gh issue` or `gh api` command. Any other
// heredoc or quoted text is checked, because it could name a secret file or
// feed a query. Returns the text to check, and `bare`: the same without
// heredoc bodies or quoted text, to tell where a name was found.
function withoutProse(command) {
  // Heredoc bodies first. A body is prose only if a prose command reads it
  // and nothing in it is run (a quoted delimiter, or no `$(...)` or
  // backticks). Other bodies are set aside as `\0<n>\0` while the command is
  // split, so a stray quote in them cannot hide what follows, then put back.
  const bodies = []
  const rest = command.replace(HEREDOC, (...match) => {
    const { start, opener, marker, quote, after, body } = match.at(-1)
    const literal = quote !== '' || !/\$\(|`/.test(body)
    if (feedsProse(opener) && literal) return `${start}${opener} ${after}`
    bodies.push(body)
    return `${start}${opener}${marker}${after}\0${bodies.length - 1}\0`
  })
  const split = segments(rest).map(withoutMessages).join('')
  const bare = split
    .replace(/\0\d+\0/g, ' ')
    .replace(/\$'(?:[^'\\]|\\.)*'|'[^']*'|"(?:[^"\\]|\\.)*"/g, ' ')
  const text = split.replace(/\0(\d+)\0/g, (_, n) => bodies[Number(n)])
  return { text, bare }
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
  for (const segment of segments(command)) {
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
  // `.\env` are seen as `.env` (#47), and a leading `@` (a file to upload, as
  // in `curl -d @file`) is dropped. A determined bypass is out of scope.
  return command
    .split(/[\s;&|()<>=`]+/)
    .map((token) =>
      decodeAnsiC(token)
        .replace(/\$(?=")/g, '')
        .replace(/['"\\]/g, '')
        .replace(/^@/, ''),
    )
    .filter(Boolean)
}

// Names a glob could expand to though the file is not here, such as when the
// command changes directory first or the glob is in another directory.
const SECRET_DOTFILES = ['.env', '.env.local', '.envrc', '.dev.vars', '.dev.vars.live', '.npmrc']
const SECRET_NAMES = [
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'credentials',
  'server.pem',
  'server.key',
  'store.p12',
  'store.pfx',
  'store.jks',
  'store.keystore',
]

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
// As in the shell, a wildcard never matches a leading dot. The glob is
// matched against known secret names, and against the files really in its
// directory. A glob that is all wildcards (`*`, `dist/*`) is matched against
// real files only, so it doesn't refuse every `rm -rf dist/*`.
function isSecretGlob(rawToken, cwd) {
  if (!/[*?[]/.test(rawToken)) return false
  const token = rawToken.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir())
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
  const known = base.startsWith('.') ? SECRET_DOTFILES : SECRET_NAMES
  const literal = base.replace(/\[[^\]]*\]|[*?]/g, '')
  if (literal && known.some(matches)) return true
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
  // Prose aside, heredocs and quoted text are checked too: they could name a
  // secret file, or feed a query or an API call.
  const { text: command, bare } = withoutProse(input.tool_input?.command ?? '')
  const cwd = input.cwd || process.cwd()

  const isSecret = (token) => isSecretFile(token) || isSecretGlob(token, cwd)
  const named = [...new Set(tokens(command).filter(isSecret))]
  if (named.length > 0) {
    const list = named.join(', ')
    // A name found only in a heredoc body or quoted text is most likely notes
    // or a PR body, so say how to write those instead (Tech Lead, #251).
    if (!tokens(bare).some(isSecret)) {
      block(
        `this command's heredoc or quoted text names a secret or environment file (${list}). That ` +
          'text is checked unless it is a git commit message or a gh title or body. To write notes or ' +
          'a PR body that mention one, use the Write tool, or feed the heredoc straight to ' +
          '`gh … --body-file -` or `git commit -F -`. Agents never read, write, copy or move these files.',
      )
    }
    block(
      `this command names a secret or environment file (${list}). Agents never read, ` +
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

  for (const segment of segments(command)) {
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

  // Checked over de-quoted words, so `'main'` and `HEAD:"main"` are seen.
  const pushesToMain = segments(command).some((segment) => {
    const words = tokens(segment)
    const push = words.indexOf('push')
    return (
      words.includes('git') &&
      push !== -1 &&
      words.slice(push + 1).some((w) => /^\+?(?:[^:]*:)?(?:refs\/heads\/)?(?:main|master)$/.test(w))
    )
  })
  if (pushesToMain) block('never push to main. Push your branch and open a pull request.')

  const dir = gitDir(command, cwd)
  if (/\bgit\b[^;&|]*\bcommit\b/.test(command)) scanBeforeCommit(dir)
  if (/\bgit\b[^;&|]*\bpush\b/.test(command)) scanBeforePush(dir)
})

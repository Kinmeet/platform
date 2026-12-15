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
//
// What is prose is decided from the words that `scan()` finds, never by a
// pattern over the raw text (Security Reviewer, #251). A flag and its value
// are removed only where the scan sees both as words outside quotes and
// comments, and only when the scan is sure it reads the command as bash
// does. Anywhere the two could disagree, the text stays checked.

// Blanks and the characters that end a word without ending a command.
const BLANKS = new Set([' ', '\t', '(', ')', '<', '>'])
// The characters that end a command: `;`, `&`, `&&`, `|`, `||`, line breaks.
const SEPARATORS = new Set([';', '&', '|', '\n'])

// Scans a command the way bash splits it into commands and words. Returns
// `parts`, the commands as [start, end) ranges that join back to the
// original text; `words`, the [start, end) ranges of the words outside
// comments, each with the index of its part; and `unsure`, true when bash
// could read the quoting differently: a quote is left open, or a double
// quote holds `$(...)`, `${...}` or backticks whose own quotes bash would
// nest (`"$(echo "'")"`).
//
// `$'...'` is a quote in which `\'` is escaped. A `#` begins a comment only
// at the start of a word, that is after an unescaped blank or separator, so
// `x\ #` and `x\;#` are one word, as in bash. A backslash before a line
// break joins the lines.
function scan(text) {
  const parts = []
  const words = []
  let partStart = 0
  let wordStart = -1
  let unsure = false
  const endWord = (i) => {
    if (wordStart !== -1) words.push({ start: wordStart, end: i, part: parts.length })
    wordStart = -1
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\\' && text[i + 1] === '\n') {
      i++
      continue
    }
    if (BLANKS.has(c) || SEPARATORS.has(c)) {
      endWord(i)
      if (SEPARATORS.has(c)) {
        if (i > partStart) parts.push({ start: partStart, end: i })
        partStart = i
        while (text[i + 1] === c) i++
      }
      continue
    }
    if (c === '#' && wordStart === -1) {
      const end = text.indexOf('\n', i)
      i = (end === -1 ? text.length : end) - 1
      continue
    }
    if (wordStart === -1) wordStart = i
    if (c === '\\') i++
    else if (c === "'") {
      const end = text.indexOf("'", i + 1)
      if (end === -1) unsure = true
      i = end === -1 ? text.length : end
    } else if (c === '$' && text[i + 1] === "'") {
      let j = i + 2
      while (j < text.length && text[j] !== "'") j += text[j] === '\\' ? 2 : 1
      if (j >= text.length) unsure = true
      i = j
    } else if (c === '"') {
      let j = i + 1
      let nests = false
      let depth = 0
      let backticks = 0
      for (; j < text.length && text[j] !== '"'; j++) {
        const d = text[j]
        if (d === '\\') j++
        else if (d === '`') backticks++
        else if (d === '$' && (text[j + 1] === '(' || text[j + 1] === '{')) nests = true
        else if (d === '(' || d === '{') depth++
        else if (d === ')' || d === '}') depth--
      }
      if (j >= text.length || backticks % 2 === 1 || (nests && depth !== 0)) unsure = true
      i = j
    }
  }
  endWord(text.length)
  parts.push({ start: partStart, end: text.length })
  return { parts, words, unsure }
}

// Splits a command into the commands it runs. The parts join back to the
// original text.
function segments(text) {
  return scan(text).parts.map(({ start, end }) => text.slice(start, end))
}

// Words that may come before the command word: environment assignments and
// wrappers such as `env`. A group opener (`{`, `!`) is skipped too.
const ASSIGNMENT = /^[A-Za-z_]\w*=/
const WRAPPERS = new Set(['{', '!', 'command', 'env', 'exec', 'nohup', 'time'])

// The message flags of a prose command, given its words as text: `flags`
// the options whose value is message text, and `field` for `gh api`, where
// the value is `title=` or `body=` and then the text. Null for any other
// command. The command word and subcommand must be plain words, so an
// escaped or quoted spelling (`X=\ gh pr` runs `pr`) is never prose.
function messageFlags(words) {
  let i = 0
  while (i < words.length && (ASSIGNMENT.test(words[i]) || WRAPPERS.has(words[i]))) i++
  if (words[i] === 'git') {
    i++
    while (/^-[cC]$/.test(words[i] ?? '') || /^--[\w-]+(?:=\S+)?$/.test(words[i] ?? ''))
      i += /^-[cC]$/.test(words[i]) ? 2 : 1
    // `git commit -t` is a template file, so only -m and --message are text.
    return words[i] === 'commit' ? { flags: ['-m', '--message'] } : null
  }
  if (words[i] !== 'gh') return null
  i++
  if (words[i] === '-R' || words[i] === '--repo') i += 2
  else if (/^--repo=\S+$/.test(words[i] ?? '')) i++
  if (words[i] === 'pr' || words[i] === 'issue') return { flags: ['-b', '--body', '-t', '--title'] }
  // `-F` and `--field` read a file when the value starts with `@`, so only
  // the raw fields are text.
  if (words[i] === 'api') return { flags: ['-f', '--raw-field'], field: /^(?:title|body)=/ }
  return null
}

// A quoted value whose text is not run: single quotes, or double quotes
// without `$(...)` or backticks.
const QUOTED = new RegExp(
  String.raw`^(?:"(?:[^"\\$` + '`' + String.raw`]|\\.|\$(?!\())*"|'[^']*')$`,
)

// The words of each part of a scan, as text.
function wordsByPart(text, { parts, words }) {
  return parts.map((_, n) =>
    words
      .filter((word) => word.part === n)
      .map((word) => ({ ...word, text: text.slice(word.start, word.end) })),
  )
}

// True when the last command on a line is a prose command.
function endsInProseCommand(line) {
  const words = wordsByPart(line, scan(line)).at(-1)
  return messageFlags(words.map((word) => word.text)) !== null
}

// The text with every message flag and its quoted value removed, as the scan
// sees them. If the scan is unsure, nothing is removed.
function withoutMessages(text) {
  const result = scan(text)
  if (result.unsure) return text
  const cuts = []
  for (const words of wordsByPart(text, result)) {
    const message = messageFlags(words.map((word) => word.text))
    if (!message) continue
    for (let i = 0; i < words.length; i++) {
      const word = words[i].text
      const flag = message.flags.find((f) => word === f || word.startsWith(`${f}=`))
      if (!flag) continue
      // `-m 'text'`, or `--message='text'` in one word.
      const joined = word.length > flag.length && !message.field
      const value = joined ? words[i] : words[i + 1]
      if (!value) continue
      let quoted = joined ? value.text.slice(flag.length + 1) : value.text
      if (message.field) {
        if (!message.field.test(quoted)) continue
        quoted = quoted.replace(message.field, '')
      }
      if (!QUOTED.test(quoted)) continue
      cuts.push([words[i].start, value.end])
      if (!joined) i++
    }
  }
  let out = text
  for (const [start, end] of cuts.reverse()) out = out.slice(0, start) + out.slice(end)
  return out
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
  if (!endsInProseCommand(opener)) return false
  const command = segments(opener).at(-1)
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
  const split = withoutMessages(rest)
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

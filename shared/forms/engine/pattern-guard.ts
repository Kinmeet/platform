// The guard on a free regular expression (the `regex` rule, FE-06). JavaScript runs regular
// expressions by backtracking, so a badly written pattern can take for ever on a long answer
// (ReDoS). An author's pattern is only ever run once it passes every test here, and only on an
// answer the engine has already capped at its type's ceiling (`TEXT_MAX`), so the work it can do
// is bounded:
//
// - the pattern is at most `PATTERN_MAX` characters, and compiles with the `u` flag;
// - no backreference (`\1`, `\k<name>`) and no lookahead or lookbehind;
// - no repeated group that holds a quantifier or a choice (`(a+)+`, `(a|a)*`, `(a?a){2,}`):
//   those are what make the work grow exponentially with the answer's length;
// - what is left grows at most as a power of the answer's length, one power for each open-ended
//   repeat and one more unless the pattern starts with `^`. The guard multiplies those out for the
//   longest answer the question takes and refuses a pattern whose worst case is over `STEP_BUDGET`.
//   A bounded repeat counts as its upper bound plus one, not its range: the engine re-matches the
//   minimum each time it backtracks into the repeat, so `a{800,809}` costs far more than `a{0,9}`.
//
// The budget is per answer, and one response can run a pattern many times (a repeating group runs
// it once per entry), so it is kept small: 100,000 steps is a few milliseconds, and still allows
// every ordinary pattern (codes, references, dates, postcodes).
//
// Written here rather than taken from a package: the candidates either check only the nesting
// (`safe-regex2`) or bring a large dependency tree for this one need (`recheck`, `redos-detector`).

/** The longest free pattern an author may write. */
export const PATTERN_MAX = 200
/** The most backtracking steps the guard allows a pattern on the longest answer it may meet. */
export const STEP_BUDGET = 100_000

export type PatternFault =
  'too-long' | 'invalid' | 'backreference' | 'lookaround' | 'nested-repeat' | 'too-slow'

interface Frame {
  /** The cost of each choice (`|`) so far; the last is the one being read. */
  branches: number[]
  /** Whether each choice starts with `^`. */
  anchored: boolean[]
  /** A quantifier or a choice somewhere inside, at any depth. */
  quantified: boolean
  choice: boolean
}

interface Atom {
  cost: number
  /** A group holding a quantifier or a choice: it may not be repeated. */
  risky: boolean
}

/** Why a pattern is refused for answers of up to `longest` characters, or `null` when it is safe to run. */
export function patternFault(source: string, longest: number): PatternFault | null {
  if (source.length > PATTERN_MAX) return 'too-long'
  try {
    new RegExp(source, 'u')
  } catch {
    return 'invalid'
  }
  const stack: Frame[] = [{ branches: [1], anchored: [false], quantified: false, choice: false }]
  const top = () => stack[stack.length - 1]!
  let last: Atom | null = null
  // At the start of a choice, `^` anchors it.
  let atStart = true
  const multiply = (cost: number) => {
    const frame = top()
    frame.branches[frame.branches.length - 1] = Math.min(
      frame.branches[frame.branches.length - 1]! * cost,
      Number.MAX_SAFE_INTEGER,
    )
  }
  const atom = (a: Atom) => {
    // Its cost is counted when the next token shows whether it is repeated.
    if (last) multiply(last.cost)
    last = a
    atStart = false
  }
  const flush = () => {
    if (last) multiply(last.cost)
    last = null
  }

  let i = 0
  while (i < source.length) {
    const c = source[i]!
    if (c === '\\') {
      const next = source[i + 1] ?? ''
      if (/[1-9]/.test(next) || next === 'k') return 'backreference'
      // `\p{…}`, `\P{…}` and `\u{…}` carry braces that are not a quantifier.
      if ('pPu'.includes(next) && source[i + 2] === '{') {
        i = source.indexOf('}', i + 2) + 1
      } else i += 2
      atom({ cost: 1, risky: false })
      continue
    }
    if (c === '[') {
      // A character class is one character, whatever is inside. `u` mode has no nested classes.
      let j = i + 1
      while (j < source.length && source[j] !== ']') j += source[j] === '\\' ? 2 : 1
      i = j + 1
      atom({ cost: 1, risky: false })
      continue
    }
    if (c === '(') {
      if (source.startsWith('(?=', i) || source.startsWith('(?!', i)) return 'lookaround'
      if (source.startsWith('(?<=', i) || source.startsWith('(?<!', i)) return 'lookaround'
      flush()
      if (source.startsWith('(?:', i)) i += 3
      else if (source.startsWith('(?<', i)) i = source.indexOf('>', i) + 1
      // Any other `(?` (such as a modifier group) is newer syntax the guard does not read.
      else if (source.startsWith('(?', i)) return 'invalid'
      else i += 1
      stack.push({ branches: [1], anchored: [false], quantified: false, choice: false })
      atStart = true
      continue
    }
    if (c === ')') {
      flush()
      const inner = stack.pop()!
      const parent = top()
      parent.quantified ||= inner.quantified
      parent.choice ||= inner.choice
      i += 1
      const cost = inner.branches.reduce((a, b) => a + b, 0)
      atom({ cost, risky: inner.quantified || inner.choice })
      continue
    }
    if (c === '|') {
      flush()
      const frame = top()
      frame.branches.push(1)
      frame.anchored.push(false)
      frame.choice = true
      atStart = true
      i += 1
      continue
    }
    const quantifier = /^(?:[*+?]|\{(\d+)(,(\d*))?\})\??/.exec(source.slice(i))
    if (quantifier && last) {
      const [text, min, comma, max] = quantifier
      // Only the upper bound matters (see `choices` below).
      let hi: number
      if (text[0] === '*' || text[0] === '+') hi = Infinity
      else if (text[0] === '?') hi = 1
      else hi = comma === undefined ? Number(min) : max ? Number(max) : Infinity
      const repeated: Atom = last
      if (hi > 1 && repeated.risky) return 'nested-repeat'
      // An open-ended repeat can take any length up to the whole answer. A bounded one counts its
      // upper bound, not its range, because backtracking into it matches the minimum again.
      const choices = hi === Infinity ? longest + 1 : Math.min(hi, longest) + 1
      last = { cost: repeated.cost * Math.max(choices, 1), risky: false }
      top().quantified = true
      i += text.length
      continue
    }
    if (c === '^' && atStart) {
      const frame = top()
      if (stack.length === 1) frame.anchored[frame.anchored.length - 1] = true
      i += 1
      continue
    }
    atom({ cost: 1, risky: false })
    i += 1
  }
  flush()
  const whole = stack[0]!
  // A pattern that does not start with `^` is tried again from every place in the answer.
  const cost = whole.branches.reduce(
    (sum, b, n) => sum + b * (whole.anchored[n] ? 1 : longest + 1),
    0,
  )
  return cost > STEP_BUDGET ? 'too-slow' : null
}

/**
 * The compiled pattern, only when it passes the guard for answers of up to `longest` characters.
 * Anything else is never run.
 */
export function safePattern(source: string, longest: number): RegExp | null {
  return patternFault(source, longest) === null ? new RegExp(source, 'u') : null
}

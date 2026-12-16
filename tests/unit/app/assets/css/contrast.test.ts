import { describe, expect, it } from 'vitest'
import components from '../../../../../app/assets/css/components.css?raw'
import tokens from '../../../../../app/assets/css/tokens.css?raw'
import nuxtUiTheme from '../../../../../app/assets/css/nuxt-ui-theme.css?raw'
import appConfig from '../../../../../app/app.config.ts?raw'

// WCAG 2.2 AA minimums: 4.5 for body text (1.4.3), 3 for outlines such as the
// focus ring and invalid-field borders (1.4.11).
const TEXT = 4.5
const OUTLINE = 3

/** Custom properties declared in one CSS block, values as written. */
function declarations(block: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const match of block.matchAll(/--colour-([a-z-]+):\s*([^;]+);/gi)) {
    found.set(match[1]!, match[2]!.trim())
  }
  return found
}

/** The body of the first rule whose selector is exactly `selector`. */
function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`No "${selector}" rule in components.css`)
  return css.slice(start, css.indexOf('}', start))
}

const root = declarations(tokens)

/** Resolves a token to a hex colour, following var() through a scope's overrides. */
function resolve(name: string, scope: Map<string, string> = new Map()): string {
  const value = scope.get(name) ?? root.get(name)
  if (!value) throw new Error(`--colour-${name} is not defined`)
  if (/^#[0-9a-f]{6}$/i.test(value)) return value
  const reference = value.match(/^var\(--colour-([a-z-]+)\)$/)
  if (!reference) throw new Error(`--colour-${name} has a value the test cannot read: ${value}`)
  // A scope's override points at a palette colour or root role, never at itself.
  return resolve(reference[1]!, reference[1] === name ? new Map() : scope)
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
  const [r, g, b] = channels.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light! + 0.05) / (dark! + 0.05)
}

// Each surface, with the role tokens it re-points. Every role colour must
// pass on its own surface, so nothing inside the footer or a band can turn
// green on green or cream on cream.
const surfaces = [
  { name: 'cream page', background: 'cream', scope: new Map<string, string>() },
  { name: 'sand band', background: 'sand', scope: new Map<string, string>() },
  {
    name: 'meadow band (.band)',
    background: 'meadow',
    scope: declarations(ruleBody(components, '.band')),
  },
  {
    name: 'wilder-green surface (.on-dark)',
    background: 'wilder-green',
    scope: declarations(ruleBody(components, '.on-dark')),
  },
  {
    name: 'patch or note',
    background: 'elevated',
    scope: declarations(ruleBody(components, ':is(.patch, .note)')),
  },
]

const roles = [
  { role: 'text', minimum: TEXT },
  { role: 'text-muted', minimum: TEXT },
  { role: 'heading', minimum: TEXT },
  { role: 'link', minimum: TEXT },
  { role: 'link-hover', minimum: TEXT },
  { role: 'error', minimum: TEXT },
  { role: 'focus', minimum: OUTLINE },
]

const roleChecks = surfaces.flatMap((surface) => roles.map((role) => ({ ...surface, ...role })))

// Components that set their own colours, whatever surface they sit on.
const fixedPairings: { what: string; text: string; background: string; minimum: number }[] = [
  { what: 'primary button text', text: 'bark', background: 'sunwarm', minimum: TEXT },
  {
    what: 'admin safeguarding band text (#388)',
    text: 'bark',
    background: 'sunwarm-light',
    minimum: TEXT,
  },
  { what: 'secondary button text', text: 'bark', background: 'elevated', minimum: TEXT },
  {
    what: 'cream text on wilder-green (footer)',
    text: 'cream',
    background: 'wilder-green',
    minimum: TEXT,
  },
  { what: 'disabled button text', text: 'disabled-text', background: 'disabled', minimum: TEXT },
  {
    what: 'selected item in the form builder outline',
    text: 'bark',
    background: 'selected',
    minimum: TEXT,
  },
  { what: 'paid tag', text: 'cream', background: 'wilder-green', minimum: TEXT },
  { what: 'bark text on a meadow band (.band)', text: 'bark', background: 'meadow', minimum: TEXT },
  { what: 'sticker', text: 'bark', background: 'sunwarm', minimum: TEXT },
  { what: 'muted text on a sand note', text: 'bark-muted', background: 'sand', minimum: TEXT },
  {
    what: 'wilder-green text on white (patch headings and links)',
    text: 'wilder-green',
    background: 'elevated',
    minimum: TEXT,
  },
  { what: 'skip link', text: 'cream', background: 'wilder-green', minimum: TEXT },
  { what: 'focus ring on primary buttons', text: 'bark', background: 'sunwarm', minimum: OUTLINE },
  {
    what: 'Nuxt UI error ring on white (invalid field)',
    text: 'error-base',
    background: 'elevated',
    minimum: OUTLINE,
  },
  {
    what: 'Nuxt UI error text on white (field errors)',
    text: 'error-base',
    background: 'elevated',
    minimum: TEXT,
  },
  { what: 'success alert text', text: 'wilder-green', background: 'cream', minimum: TEXT },
  // Nuxt UI's warning words outside a notice, such as a field's warning (#368). The notices
  // themselves are read from app.config.ts below.
  {
    what: 'Nuxt UI warning text on cream',
    text: 'warning-base',
    background: 'cream',
    minimum: TEXT,
  },
  {
    what: 'Nuxt UI warning text on white',
    text: 'warning-base',
    background: 'elevated',
    minimum: TEXT,
  },
]

// Pairings the design rules out. If one starts passing, the rule can be
// relaxed; until then nothing should use it.
const ruledOut: { what: string; text: string; background: string; below: number }[] = [
  { what: 'sunwarm focus ring on cream', text: 'sunwarm', background: 'cream', below: OUTLINE },
  { what: 'wilder-green text on meadow', text: 'wilder-green', background: 'meadow', below: TEXT },
  { what: 'bark-muted text on meadow', text: 'bark-muted', background: 'meadow', below: TEXT },
  { what: 'error text on meadow', text: 'error-base', background: 'meadow', below: TEXT },
  {
    what: 'bark focus ring on wilder-green',
    text: 'bark',
    background: 'wilder-green',
    below: OUTLINE,
  },
]

// Notices (Nuxt UI alerts, #368), read from the `alert` override in app.config.ts rather than
// copied here, so a changed tint, outline or icon colour is checked as soon as it is written.
// Each compound variant names its background, outline and icon tokens; the words are always
// bark (`--colour-text`), and a link inside a notice is `--colour-link`.
const alertBlock = appConfig.slice(appConfig.indexOf('alert: {'), appConfig.indexOf('separator: {'))
const notices = [
  ...alertBlock.matchAll(
    /color: (\[[^\]]*\]|'[a-z]+'),\s*variant: (\[[^\]]*\]),\s*class: \{\s*root: '([^']*)',\s*icon: '([^']*)'/g,
  ),
].map(([, colours, variants, root, icon]) => {
  const token = (classes: string, utility: string) => {
    const found = classes.match(new RegExp(`(?:^| )${utility}-\\(--colour-([a-z-]+)\\)`))
    if (!found) throw new Error(`No ${utility}-(--colour-…) in "${classes}"`)
    return found[1]!
  }
  return {
    colours: [...colours!.matchAll(/'([a-z]+)'/g)].map((m) => m[1]!),
    variants: [...variants!.matchAll(/'([a-z]+)'/g)].map((m) => m[1]!),
    background: token(root!, 'bg'),
    outline: token(root!, 'border'),
    icon: token(icon!, 'text'),
    words: token(root!, 'text'),
  }
})
const NOTICE_COLOURS = ['error', 'warning', 'success', 'primary', 'info', 'neutral', 'secondary']
const NOTICE_VARIANTS = ['solid', 'subtle', 'soft', 'outline']
const noticePairings = notices.flatMap((notice) => {
  const name = notice.colours.join(', ')
  return [
    {
      what: `${name} notice words`,
      text: notice.words,
      background: notice.background,
      minimum: TEXT,
    },
    { what: `${name} notice link`, text: 'link', background: notice.background, minimum: TEXT },
    {
      what: `${name} notice outline`,
      text: notice.outline,
      background: notice.background,
      minimum: OUTLINE,
    },
    {
      what: `${name} notice icon`,
      text: notice.icon,
      background: notice.background,
      minimum: OUTLINE,
    },
  ]
})

describe('notice contrast', () => {
  it('reads every colour and variant of notice from app.config.ts, each once', () => {
    const covered = notices.flatMap((notice) =>
      notice.colours.flatMap((colour) => notice.variants.map((variant) => `${colour} ${variant}`)),
    )
    const expected = NOTICE_COLOURS.flatMap((colour) =>
      NOTICE_VARIANTS.map((variant) => `${colour} ${variant}`),
    )
    expect([...covered].sort()).toEqual([...expected].sort())
  })

  it('keeps notice words in bark', () => {
    for (const notice of notices) expect(notice.words).toBe('text')
  })

  it.each(noticePairings)('$what meets $minimum:1', ({ text, background, minimum }) => {
    expect(contrast(resolve(text), resolve(background))).toBeGreaterThanOrEqual(minimum)
  })

  it("points Nuxt UI's warning colour at the deep amber the pairings above check", () => {
    expect(nuxtUiTheme).toMatch(/--ui-warning: var\(--colour-warning-base\);/)
  })
})

describe('design token contrast', () => {
  it('reads the palette from tokens.css', () => {
    expect(root.size).toBeGreaterThanOrEqual(10)
  })

  it.each(roleChecks)(
    '$role on the $name meets $minimum:1',
    ({ role, minimum, background, scope }) => {
      expect(contrast(resolve(role, scope), resolve(background))).toBeGreaterThanOrEqual(minimum)
    },
  )

  it.each(fixedPairings)('$what meets $minimum:1', ({ text, background, minimum }) => {
    expect(contrast(resolve(text), resolve(background))).toBeGreaterThanOrEqual(minimum)
  })

  it.each(ruledOut)(
    '$what is below $below:1, so stays ruled out',
    ({ text, background, below }) => {
      expect(contrast(resolve(text), resolve(background))).toBeLessThan(below)
    },
  )
})

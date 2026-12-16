import { describe, expect, it } from 'vitest'

// The public pages' wide-screen gutter (#369). --gutter-wide grows on a wide screen to keep the
// content in an 80rem column. Its percentage is of the containing block, not of the box it pads,
// so a box with both that padding and a max-width must count the padding in its cap, or a wide
// screen squeezes its text to nothing (Robin and Theo, #369). Pages that are still drafts answer
// 404, so the end-to-end tests can't measure them; this reads every stylesheet instead.
import errorPage from '../../../../../app/assets/css/error-page.css?raw'
import formsParity from '../../../../../app/assets/css/forms-parity.css?raw'
import home from '../../../../../app/assets/css/home.css?raw'
import layout from '../../../../../app/assets/css/layout.css?raw'
import privacy from '../../../../../app/assets/css/privacy.css?raw'
import promise from '../../../../../app/assets/css/promise.css?raw'
import rolePage from '../../../../../app/assets/css/role-page.css?raw'
import statement from '../../../../../app/assets/css/statement.css?raw'
import nuxtUiTheme from '../../../../../app/assets/css/nuxt-ui-theme.css?raw'
import tokens from '../../../../../app/assets/css/tokens.css?raw'

const sheets: Record<string, string> = {
  'error-page.css': errorPage,
  'forms-parity.css': formsParity,
  'home.css': home,
  'layout.css': layout,
  'privacy.css': privacy,
  'promise.css': promise,
  'role-page.css': rolePage,
  'statement.css': statement,
}

/** Each rule's selector and body, nested at-rules flattened. */
function rules(css: string): { selector: string; body: string }[] {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    (match) => ({ selector: match[1]!.trim(), body: match[2]! }),
  )
}

const padded = Object.entries(sheets).flatMap(([file, css]) =>
  rules(css)
    .filter((rule) => /padding[^;]*var\(--gutter-wide\)/.test(rule.body))
    .map((rule) => ({ file, ...rule })),
)

describe('--gutter-wide padding', () => {
  // A merge once dropped the token itself, and every rule fell back to no padding at all.
  it('is defined in the tokens, centring the page-width column', () => {
    expect(tokens).toMatch(
      /--gutter-wide:\s*max\(var\(--gutter\), calc\(\(100% - var\(--page-max\)\) \/ 2\)\);/,
    )
    expect(tokens).toMatch(/--page-max:\s*80rem;/)
  })

  it('is used on the public pages', () => {
    expect(padded.length).toBeGreaterThan(5)
  })

  it.each(padded)('$file $selector counts the gutter in any max-width', ({ body }) => {
    const cap = body.match(/max-width:\s*([^;]+);/)?.[1]
    if (cap) expect(cap).toContain('var(--gutter-wide)')
  })
})

// The contrast tests check the tokens; this checks Nuxt UI's colours really point at them, so a
// warning or info alert can't drift back to Nuxt UI's own yellow or blue (Kit, #369).
describe('Nuxt UI alert colours', () => {
  it.each([
    ['--ui-warning', 'var(--colour-warning-base)'],
    ['--ui-info', 'var(--colour-text)'],
    ['--ui-success', 'var(--colour-wilder-green)'],
    ['--ui-error', 'var(--colour-error-base)'],
  ])('%s is %s', (name, value) => {
    expect(nuxtUiTheme).toMatch(new RegExp(`${name}:\\s*${value.replace(/[()]/g, '\\$&')};`))
  })
})

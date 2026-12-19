import { expect, it } from 'vitest'
import siteHead from '../../../app/composables/useSiteHead.ts?raw'
import tokens from '../../../app/assets/css/tokens.css?raw'

// The browser's theme colour is written as a literal in the head, since no CSS has loaded when the
// browser reads it. It must stay the page background, --colour-cream.
it('the theme colour is the page background token', () => {
  const cream = tokens.match(/--colour-cream:\s*(#[0-9a-f]{6});/i)?.[1]
  const theme = siteHead.match(/name: 'theme-color', content: '(#[0-9a-f]{6})'/i)?.[1]
  expect(cream).toBeTruthy()
  expect(theme).toBe(cream)
})

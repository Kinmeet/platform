import type { NuxtRenderHTMLContext } from 'nuxt/app'

const tagWithoutNonce = /<(script|style)(?![^>]*\bnonce=)([\s>])/g
// Empty attributes Nuxt renders on <html> and <body>; an inline style
// attribute, even an empty one, is a CSP violation under style-src 'self'.
const emptyAttribute = /\s(?:class|style)=""/g
// The same in the rendered page: Nuxt Icon draws every icon as an <svg> with
// `style=""` (ADR-0013). Text and attribute values are escaped (`"` becomes
// `&quot;`), so outside raw-text elements this only matches an attribute;
// inline scripts and styles in the body carry no nonce and are blocked anyway.
// Only empty values match: a style with anything in it is left for the CSP.
const emptyStyle = /\sstyle=""/g

/** Adds the nonce to every inline script and style tag that lacks one. */
export function addNonce(chunk: string, nonce: string): string {
  return chunk.replace(tagWithoutNonce, `<$1 nonce="${nonce}"$2`)
}

/** Removes empty class and style attributes. */
export function removeEmptyAttributes(attrs: string): string {
  return attrs.replace(emptyAttribute, '')
}

/** Removes empty style attributes, which break style-src 'self' just as a full one would. */
export function removeEmptyStyles(chunk: string): string {
  return chunk.replace(emptyStyle, '')
}

type HtmlParts = Pick<
  NuxtRenderHTMLContext,
  'head' | 'body' | 'bodyAppend' | 'htmlAttrs' | 'bodyAttrs'
>

/**
 * Adds the nonce to the tags Nuxt itself writes, which are all in `head`
 * (import map, entry module) and `bodyAppend` (runtime config, payload).
 * `body` and `bodyPrepend` hold the rendered app and are never stamped, so a
 * tag injected into page content by a bug does not get a valid nonce. The
 * page content only loses its empty style attributes, which remove nothing.
 */
export function applyNonce(html: HtmlParts, nonce: string): void {
  html.head = html.head.map((chunk) => addNonce(chunk, nonce))
  html.bodyAppend = html.bodyAppend.map((chunk) => addNonce(chunk, nonce))
  html.body = html.body.map(removeEmptyStyles)
  html.htmlAttrs = html.htmlAttrs.map(removeEmptyAttributes)
  html.bodyAttrs = html.bodyAttrs.map(removeEmptyAttributes)
}

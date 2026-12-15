/**
 * Text people sent, made safe to read: Unicode format and control characters (direction
 * overrides and isolates, zero-width marks, and other invisible controls) are shown as their
 * code, such as [U+202E], so a right-to-left override can't make an answer, a name or an
 * address read as something else to staff (docs/api/forms.md, Nadia, #182). Line breaks and
 * tabs are kept. Everything is still shown as text, never as HTML.
 */
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/gu

export function visibleText(text: string): string {
  return text.replace(HIDDEN, (char) =>
    char === '\n' || char === '\t' || char === '\r'
      ? char
      : `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`,
  )
}

import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser'

/**
 * Reads a JSONC file such as wrangler.jsonc, with the same parser VS Code
 * uses (INF-14). Throws on any syntax error, so a broken config fails its
 * test rather than being read as something else.
 */
export function parseJsonc(text: string): unknown {
  const errors: ParseError[] = []
  const value: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length > 0) {
    const { error, offset } = errors[0]!
    throw new SyntaxError(`JSONC: ${printParseErrorCode(error)} at offset ${offset}`)
  }
  return value
}

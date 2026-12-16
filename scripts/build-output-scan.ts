// What the build output check looks for, and where (#141, #377). Kept apart from
// check-build-output.ts so it can be tested without a build.

/** Bot detection or fingerprinting code. `botDetection`, the option's own name, is not a match. */
export const FORBIDDEN = /\bbotd\b|fingerprintjs/i

/**
 * The forbidden name a file's text holds, if any. In a source map, the `mappings` field is
 * base64 VLQ, which can spell "BotD" by chance, so it is left out; the map's `sources` (where a
 * bundled copy would be listed) and `names` are still checked, and the code itself is checked in
 * its own file. A `.map` that isn't JSON is checked whole.
 */
export function forbiddenIn(path: string, text: string): string | null {
  return FORBIDDEN.exec(path.endsWith('.map') ? withoutMappings(text) : text)?.[0] ?? null
}

function withoutMappings(text: string): string {
  try {
    const map = JSON.parse(text) as Record<string, unknown>
    delete map.mappings
    return JSON.stringify(map)
  } catch {
    return text
  }
}

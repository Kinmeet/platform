/**
 * Whether a browser-only fetch (`useFetch(..., { server: false })`) is still loading and has
 * nothing to show yet. During the server render such a fetch is `idle`, not `pending`, so a
 * check on `pending` alone renders the empty state on the server and swaps in the list in the
 * browser: a false "nothing here" flash and a hydration mismatch (D1). Idle counts as loading,
 * so the server and the browser's first render both show the loading line.
 *
 * A fetch started with `immediate: false` stays idle until it is run: only use this where the
 * fetch runs on its own, or treat idle the way that page needs.
 */
export function isLoading(status: string, data: unknown): boolean {
  return (status === 'idle' || status === 'pending') && (data === null || data === undefined)
}

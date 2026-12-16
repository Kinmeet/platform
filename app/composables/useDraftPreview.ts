/**
 * A draft page (`shared/pages/`) is a 404, except to a signed-in admin, who reads it with a
 * "Draft, not public" notice (the founder, 16 December 2026; `server/middleware/20.draft-preview.ts`).
 * Call it at the top of the page's setup with the page's `published` flag. Returns whether this is
 * a preview, so the page shows the notice. Draft pages are reached by typing their address, so the
 * server's answer is carried to the browser in `useState`; a move inside the site to a draft page
 * (nothing links to one) finds no answer and stays a 404.
 *
 * `written: false` keeps a page whose copy isn't written yet a 404 even to an admin, so nobody
 * meets a page with an empty title and headings.
 *
 * The page asks not to be indexed twice: a robots meta tag, and an `X-Robots-Tag` header set
 * while it renders, which comes after every server middleware, `@nuxtjs/robots` included.
 */
export function useDraftPreview(
  published: boolean,
  path: string,
  { written = true }: { written?: boolean } = {},
): boolean {
  if (published) return false
  const event = useRequestEvent()
  const preview = useState<boolean>(`draft-preview:${path}`, () =>
    Boolean(event?.context.draftPreview),
  )
  if (!preview.value || !written) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  if (import.meta.server) useResponseHeader('X-Robots-Tag').value = 'noindex, nofollow'
  useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] })
  return true
}

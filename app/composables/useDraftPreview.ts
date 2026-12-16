/**
 * A draft page (`shared/pages/`) is a 404, except to a signed-in admin, who reads it with a
 * "Draft, not public" notice (the founder, 16 December 2026; `server/middleware/20.draft-preview.ts`).
 * Call it at the top of the page's setup with the page's `published` flag. Returns whether this is
 * a preview, so the page shows the notice. Draft pages are reached by typing their address, so the
 * server's answer is carried to the browser in `useState`; a move inside the site to a draft page
 * (nothing links to one) finds no answer and stays a 404.
 */
export function useDraftPreview(published: boolean, path: string): boolean {
  if (published) return false
  const event = useRequestEvent()
  const preview = useState<boolean>(`draft-preview:${path}`, () =>
    Boolean(event?.context.draftPreview),
  )
  if (!preview.value) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] })
  return true
}

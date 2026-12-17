import type { MaybeRefOrGetter } from 'vue'

/**
 * A public page's title and description, and the same again as its Open Graph title and
 * description, so a link shared in chat shows what the page is. The description is left out when
 * it is empty, rather than sent as an empty tag.
 */
export function usePageHead(head: {
  title: MaybeRefOrGetter<string>
  description?: MaybeRefOrGetter<string | null | undefined>
}) {
  const description = () => toValue(head.description) || undefined
  useSeoMeta({
    title: head.title,
    ogTitle: head.title,
    description,
    ogDescription: description,
  })
}

import { siteIndexable } from '../../shared/indexing'

interface CloudflareContext {
  cloudflare?: { env?: { KINMEET_ENV?: string } }
}

// D-14: only live is indexed. nuxt-site-config runs this hook on every request,
// after every other source, so KINMEET_ENV always has the last word, even over
// a NUXT_SITE_INDEXABLE var. @nuxtjs/robots then sends the matching
// X-Robots-Tag, robots meta tag and robots.txt.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('site-config:init', ({ event, siteConfig }) => {
    const env = (event.context as CloudflareContext).cloudflare?.env
    siteConfig.push({ _context: 'KINMEET_ENV', indexable: siteIndexable(env?.KINMEET_ENV) })
  })
})

// The title pattern and the locale head (#11). Both app.vue and error.vue use
// this, because Nuxt shows error.vue in place of app.vue, so a missing page
// still gets "Page – Kinmeet" and the page language. A title that already names the site, like
// "About Kinmeet", keeps it once (siteTitle, A19). It also sets what every
// page shares: the icon, the browser's theme colour and the site's own Open
// Graph tags, so a link shared in chat shows the site's name. Each page adds
// its own title and description with usePageHead.
export function useSiteHead() {
  const { t, locale } = useI18n()
  useHead({
    titleTemplate: (page) => {
      const site = t('site.name')
      return siteTitle(page, site, (title) => t('site.title_pattern', { page: title, site }))
    },
    // A placeholder mark (public/favicon.svg), from our own origin, that the founder can swap.
    link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    // The page background, --colour-cream in tokens.css. A literal, because the head is written
    // before any CSS loads; tests/unit/app/theme-colour.test.ts keeps the two the same.
    meta: [{ name: 'theme-color', content: '#f7f3e8' }],
  })
  useSeoMeta({
    ogSiteName: () => t('site.name'),
    ogType: 'website',
    // Open Graph writes locales with an underscore: en_GB.
    ogLocale: () => locale.value.replace('-', '_'),
  })
  return useLocaleHead()
}

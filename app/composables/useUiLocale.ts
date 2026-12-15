// Nuxt UI's own words (such as a number field's "Increment" or a select's "No data") in the
// site's language (#213). app.vue and error.vue pass this to UApp. Every site language must map
// to a Nuxt UI locale, so adding one to siteLocales fails the type check until it does. Nuxt UI
// has no Welsh: a Welsh site language will need its own with defineLocale.
import type { Locale, Messages } from '@nuxt/ui'
import { en_gb } from '@nuxt/ui/locale'
import type { siteLocales } from '#shared/site-locales'

type SiteLocale = (typeof siteLocales)[number]['code']

const uiLocales: Record<SiteLocale, Locale<Messages>> = {
  'en-GB': en_gb,
}

export function useUiLocale() {
  const { locale } = useI18n()
  return computed(() => uiLocales[locale.value as SiteLocale] ?? en_gb)
}

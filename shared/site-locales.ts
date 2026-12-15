/**
 * The languages the site is offered in, for @nuxtjs/i18n (nuxt.config.ts). Each needs a file in
 * i18n/locales/. Forms keep their own list of the languages a form may be offered in
 * (shared/forms/engine/types.ts, LOCALES): every site language must be in it, with the same code,
 * so a form can always be shown in the language the rest of the page is in. A unit test checks.
 */
export const siteLocales = [
  { code: 'en-GB', language: 'en-GB', name: 'English', file: 'en-GB.json' },
] as const

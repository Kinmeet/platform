/**
 * How we handle data (plan 6.3, #302): a plain-English table of every
 * purpose in `shared/privacy/purposes.ts`, how long it is kept and who can
 * read it. The rows, the keeping times and the readers all come from the
 * registry, so the page can't drift from what the code does (plan 15.1). Its
 * fixed words live under `data_page` in `i18n/locales/`.
 *
 * It waits for the founder's M1 review with the privacy notice: its route
 * answers 404 and isn't in `publicRoutes`, so the footer link stays hidden.
 */
export const dataPage = {
  path: '/how-we-handle-data',
  published: false,
}

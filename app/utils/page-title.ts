/**
 * The tab title (#11): the page's own title, then the site's name through the locale's pattern
 * ("Roles we're looking for – Kinmeet"). A title that already names the site, such as "About
 * Kinmeet", is left as it is, so the name never appears twice (A19). With no page title, the
 * title is the site's name alone. The name anywhere in the title counts, as a whole word: a title
 * like "Kinmeet's data notice" would also go without the suffix, so word such a title to end well.
 */
export function siteTitle(
  page: string | undefined,
  site: string,
  pattern: (page: string) => string,
): string {
  if (!page) return site
  const escaped = site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(page)
    ? page
    : pattern(page)
}

import type { FormArea } from '#shared/forms/areas'

/**
 * The admin area the current page belongs to, when its address doesn't say (#321): a form's
 * editor and responses are at `/admin/forms/<id>`, whichever area the form is in. Such a page
 * sets it once its form has loaded, so the sidebar lights up the right area and the top bar's
 * trail leads back to it. Other pages leave it empty; the layout clears it on every navigation.
 */
export function useAdminArea() {
  return useState<FormArea | null>('admin:area', () => null)
}

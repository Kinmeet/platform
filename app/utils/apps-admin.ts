// What the apps page (/admin/apps) reads from `/api/admin/apps`, and the checks it makes before
// saving. The server checks everything again; these only say what is wrong sooner.
import { isAllowedRedirectUri, MAX_REDIRECT_URIS } from '#shared/identity/redirect-uris'

export interface AdminApp {
  id: string
  clientId: string
  name: string
  redirectUris: string[]
  confidential: boolean
  secretPrefix: string | null
  allowedRoles: string[]
  allowedGroups: string[]
  disabled: boolean
  createdAt: number
  updatedAt: number
}

export interface AppGroupChoice {
  id: string
  name: string
}

/** A secret straight after it was made: kept in the page's memory only, never stored. */
export interface FreshSecret {
  appId: string
  secret: string
}

export type RedirectProblem = 'invalid' | 'duplicate' | 'too_many'

/** What is wrong with adding `uri` to `list`, if anything. */
export function redirectProblem(uri: string, list: readonly string[]): RedirectProblem | null {
  if (!isAllowedRedirectUri(uri)) return 'invalid'
  if (list.includes(uri)) return 'duplicate'
  if (list.length >= MAX_REDIRECT_URIS) return 'too_many'
  return null
}

/** Whether two lists hold the same values, in any order. */
export function sameValues(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value))
}

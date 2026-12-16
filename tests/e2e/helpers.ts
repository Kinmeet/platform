import type { Page } from '@playwright/test'
import type { PublicRoute } from '../../shared/routes'
import { TURNSTILE_ORIGIN } from '../../shared/turnstile'

/** Origins a page may load from, besides its own (S5: Turnstile on form pages only). */
export function allowedOrigins(route: PublicRoute, baseURL: string): Set<string> {
  const origins = new Set([new URL(baseURL).origin])
  if (route.form) origins.add(TURNSTILE_ORIGIN)
  return origins
}

export interface PageProblems {
  thirdPartyRequests: string[]
  cspViolations: string[]
  pageErrors: string[]
  /** Every origin other than the page's own that was requested, allowed or not. */
  otherOrigins: string[]
}

/**
 * Records every request to another origin and every content security policy
 * violation while a page loads. Requests to other origins are blocked as well
 * as recorded, so a failing test never reaches a third party.
 */
export async function watchPage(
  page: Page,
  allowed: Set<string>,
  ownOrigin: string,
): Promise<PageProblems> {
  const problems: PageProblems = {
    thirdPartyRequests: [],
    cspViolations: [],
    pageErrors: [],
    otherOrigins: [],
  }

  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.protocol === 'data:' || url.protocol === 'blob:' || allowed.has(url.origin)) {
      return route.continue()
    }
    problems.thirdPartyRequests.push(url.href)
    return route.abort('blockedbyclient')
  })

  // Some requests (service workers, beacons) can bypass routing, so also
  // check every request the page makes.
  page.on('request', (request) => {
    const url = new URL(request.url())
    const isOther = url.protocol !== 'data:' && url.protocol !== 'blob:' && url.origin !== ownOrigin
    if (isOther && !problems.otherOrigins.includes(url.origin))
      problems.otherOrigins.push(url.origin)
    if (url.protocol === 'data:' || url.protocol === 'blob:' || allowed.has(url.origin)) return
    if (!problems.thirdPartyRequests.includes(url.href)) problems.thirdPartyRequests.push(url.href)
  })

  // page.route never sees WebSockets, so check each one as it opens. A
  // ws: or wss: URL is compared with the matching http: or https: origin.
  page.on('websocket', (socket) => {
    const url = new URL(socket.url())
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:'
    if (!allowed.has(url.origin)) problems.thirdPartyRequests.push(socket.url())
  })

  const policy = await watchPolicy(page)
  problems.cspViolations = policy.cspViolations
  problems.pageErrors = policy.pageErrors
  return problems
}

/**
 * Records every content security policy violation and script error, without touching requests.
 * For tests that route requests themselves, such as those with the Turnstile stand-in.
 */
export async function watchPolicy(
  page: Page,
): Promise<Pick<PageProblems, 'cspViolations' | 'pageErrors'>> {
  const problems = { cspViolations: [] as string[], pageErrors: [] as string[] }

  page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) {
      problems.cspViolations.push(message.text())
    }
  })

  page.on('pageerror', (error) => problems.pageErrors.push(error.message))

  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      console.error(
        `Content Security Policy violation: ${event.violatedDirective} blocked ${event.blockedURI || 'inline'}`,
      )
    })
  })

  return problems
}

/**
 * Waits until Vue has taken over the server's HTML. A click before then is
 * an ordinary browser navigation, so tests about client-side links must
 * wait for this first.
 */
export async function waitForApp(page: Page) {
  await page.waitForFunction(() =>
    Boolean((document.querySelector('#__nuxt') as { __vue_app__?: unknown } | null)?.__vue_app__),
  )
}

/*
 * A public form's error summary, and the box saying why sending failed. Focus moves to each when
 * it appears, so neither is a live alert as well (APP-14, #211), and both can be on a page at
 * once, so each has its own hook.
 */
export const errorSummary = (page: Page) => page.getByTestId('error-summary')
export const sendProblem = (page: Page) => page.getByTestId('send-problem')

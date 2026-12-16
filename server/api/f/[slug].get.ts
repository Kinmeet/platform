import {
  defineEventHandler,
  getQuery,
  getRouterParam,
  setResponseHeader,
  setResponseStatus,
} from 'h3'
import {
  localise,
  publicDefinition,
  withoutWorkflow,
  type Definition,
  type Locale,
} from '../../../shared/forms/engine'
import { needsTurnstile } from '../../../shared/forms/policy'
import { localesOf } from '../../../shared/forms/settings'
import { isOpen } from '../../forms/responses'
import { findFormBySlug, usableLiveVersion } from '../../forms/store'
import { heldBackByRole } from '../../volunteer-roles/store'
import { useDb } from '../../utils/db/env'
import { logFormCode } from '../../utils/forms/handler'

/**
 * An open form as its page draws it, in the language asked for if the form is offered in it
 * (#173). Only what the page needs: the definition without correct answers or translations, the
 * version to send back, the languages offered and whether there is a spam check. Never the
 * purpose, readers or retention.
 */
export default defineEventHandler(
  async (
    event,
  ): Promise<
    | {
        ok: true
        form: {
          slug: string
          version: number
          locale: Locale
          locales: readonly Locale[]
          spamCheck: boolean
          definition: Definition
        }
      }
    | { ok: false; error: 'not_found' | 'closed' | 'unavailable' }
  > => {
    setResponseHeader(event, 'Cache-Control', 'no-store')
    const slug = (getRouterParam(event, 'slug') ?? '').toLowerCase()
    try {
      const db = useDb(event)
      const form = await findFormBySlug(db, slug)
      const version = form ? await usableLiveVersion(db, form) : null
      // Forms for signed-in people are not served here (see server/forms/submit.ts).
      if (
        !form ||
        !version ||
        version.number === null ||
        form.status === 'draft' ||
        version.settings.audience !== 'anyone' ||
        // A volunteer role's application is shown only while the role is open (ADR-0020).
        (await heldBackByRole(db, form.slug))
      ) {
        setResponseStatus(event, 404)
        return { ok: false, error: 'not_found' }
      }
      if (!isOpen(form)) {
        setResponseStatus(event, 409)
        return { ok: false, error: 'closed' }
      }
      const locales = localesOf(version.settings)
      const asked = getQuery(event).lang
      const locale = locales.find((l) => l === asked) ?? locales[0]!
      return {
        ok: true,
        form: {
          slug: form.slug,
          version: version.number,
          locale,
          locales,
          spamCheck: needsTurnstile(version.settings),
          // The stages stay on the server: they name reviewers and readers, and the page never uses them.
          definition: withoutWorkflow(publicDefinition(localise(version.definition, locale))),
        },
      }
    } catch {
      logFormCode('response_form_read_unavailable')
      setResponseStatus(event, 503)
      return { ok: false, error: 'unavailable' }
    }
  },
)

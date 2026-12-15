<script setup lang="ts">
// A form built in the forms builder, as the person answering it sees it (ADR-0011, #173): at
// /f/<slug>, and at the addresses of say hello and the role applications (phase 4). The
// questions, pages, endings and checks come from the form's live version through the one engine,
// so what the page accepts is what the server stores. Every page that draws one is a form page
// (shared/routes.ts): the spam check loads with it, and moving onto or off it loads a new
// document (#20). Answers are held in memory only, and kept on any failure.
import type { Answers, Definition, Locale } from '#shared/forms/engine'

const props = withDefaults(
  defineProps<{
    /** The form's slug, as /api/f/<slug> knows it. */
    slug: string
    /** A form with an address of its own is listed by search engines; one at /f/<slug> is not. */
    indexed?: boolean
    /**
     * False to load the spam check only on the form's last page, so Cloudflare is contacted
     * only once it's needed (Callum, #81), as the route says (`spamCheckOnLoad`).
     */
    spamCheckOnLoad?: boolean
    /**
     * An address people can write to instead when the form can't run (ADR-0018). Only a page
     * whose purpose that inbox already serves passes one (say hello's hello inbox): an
     * application sent there would reach the wrong readers and lose its keeping time (P3, P4).
     */
    contact?: string
  }>(),
  { indexed: false, spamCheckOnLoad: true, contact: undefined },
)

interface OpenForm {
  slug: string
  version: number
  locale: Locale
  locales: Locale[]
  spamCheck: boolean
  definition: Definition
}

const { t } = useI18n()
const route = useRoute()
const slug = computed(() => props.slug)
const lang = computed(() => (typeof route.query.lang === 'string' ? route.query.lang : undefined))

const { data, error, refresh } = await useFetch<{ ok: true; form: OpenForm }>(
  () => `/api/f/${encodeURIComponent(slug.value)}`,
  { query: { lang }, key: `stored-form:${slug.value}:${lang.value ?? ''}` },
)
const form = computed(() => data.value?.form)
const failure = computed<'not_found' | 'closed' | 'unavailable' | null>(() => {
  if (form.value) return null
  const status = error.value?.statusCode
  return status === 404 ? 'not_found' : status === 409 ? 'closed' : 'unavailable'
})
// A slug that is not a form is a real 404, with the site's own page.
if (failure.value === 'not_found')
  throw createError({ statusCode: 404, statusMessage: 'Not found', fatal: true })

const title = computed(() => {
  const def = form.value?.definition
  return (
    def?.presentation?.title ||
    def?.pages[0]?.title ||
    t(`forms.fill.${failure.value ?? 'unavailable'}_title`)
  )
})
useHead({
  title,
  meta: [
    { name: 'description', content: () => form.value?.definition.presentation?.introduction ?? '' },
    ...(props.indexed ? [] : [{ name: 'robots', content: 'noindex' }]),
  ],
})

// The author's words are marked with their language where the form is shown in another one than
// the site's, so screen readers read each in the right voice; our own words stay in the site's.
const { locale: siteLocale } = useI18n()
const textLang = computed(() =>
  form.value && form.value.locale !== siteLocale.value ? form.value.locale : undefined,
)

// The engine reads dates in UK time, as the server does.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date())
const answers = ref<Answers>({})
const submissionId = ref(import.meta.client ? crypto.randomUUID() : '')
const problem = ref<string | null>(null)
const turnstile = ref<{ getToken: () => Promise<string>; reset: () => void } | null>(null)
const problemBox = ref<HTMLElement | null>(null)

async function showProblem(key: string) {
  problem.value = key
  await nextTick()
  problemBox.value?.focus()
}

/**
 * Sends the answers. True only once they are stored; the server's issues when it found answers
 * that need another look, so the form can show them against their questions.
 */
async function send(kept: Answers): Promise<boolean | { issues: Record<string, unknown[]> }> {
  if (!form.value) return false
  problem.value = null
  let turnstileToken: string | undefined
  if (form.value.spamCheck) {
    try {
      turnstileToken = await turnstile.value!.getToken()
    } catch (reason) {
      const failed = reason instanceof TurnstileError && reason.reason === 'failed'
      await showProblem(failed ? 'forms.turnstile.failed' : 'forms.turnstile.unavailable')
      return false
    }
  }
  try {
    const response = await fetch(`/api/f/${encodeURIComponent(slug.value)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        submissionId: submissionId.value,
        version: form.value.version,
        locale: form.value.locale,
        answers: kept,
        ...(turnstileToken ? { turnstileToken } : {}),
      }),
    })
    const reply = (await response.json().catch(() => null)) as {
      error?: string
      issues?: Record<string, unknown[]>
    } | null
    if (response.ok) return true
    if (response.status === 422 && reply?.issues && Object.keys(reply.issues).length)
      return { issues: reply.issues }
    const key =
      {
        turnstile_failed: 'forms.turnstile.failed',
        version_changed: 'forms.fill.version_changed',
        rate_limited: 'forms.fill.rate_limited',
        full: 'forms.fill.full',
        closed: 'forms.fill.closed',
      }[reply?.error ?? ''] ?? 'forms.fill.failed'
    await showProblem(key)
    return false
  } catch {
    await showProblem('forms.fill.failed')
    return false
  } finally {
    // Every token is single use, whatever came back (#20).
    turnstile.value?.reset()
  }
}

const languageNames: Record<Locale, string> = { 'en-GB': 'English', cy: 'Cymraeg' }
</script>

<template>
  <div class="mx-auto w-full max-w-2xl px-4 py-8">
    <div v-if="form" class="space-y-6">
      <nav
        v-if="form.locales.length > 1"
        :aria-label="t('forms.fill.language')"
        class="flex gap-3 text-sm"
      >
        <template v-for="code in form.locales" :key="code">
          <!-- The language in use is plain bold text, so it shows as well as being announced. -->
          <span v-if="code === form.locale" :lang="code" aria-current="true" class="font-semibold">
            {{ languageNames[code] }}
          </span>
          <NuxtLink v-else :to="{ query: { lang: code } }" :lang="code" external class="underline">
            {{ languageNames[code] }}
          </NuxtLink>
        </template>
      </nav>
      <h1 class="text-2xl font-semibold" :lang="textLang">{{ title }}</h1>
      <!-- What the page says before its form, such as what to do if someone is in danger
           (plan 6.3, go-live condition 2): read before the first question, never after Send. -->
      <slot name="before" :has-form="true" />
      <!-- Drawn in the browser only: the controls set inline styles, which our policy refuses in
           server-rendered HTML but allows from script (P5). Sending needs the browser anyway. -->
      <!-- With scripts on, the browser treats a noscript's contents as text, so Vue would report
           a mismatch; it is expected here. -->
      <!-- This text is fixed, in the site's language, not the form's: a page that offers an
           address passes it in, so a translated form can't drop or change it. -->
      <noscript data-allow-mismatch="children">
        <i18n-t v-if="contact" keypath="forms.fill.noscript_email" tag="p" scope="global">
          <template #address>
            <a :href="`mailto:${contact}`">{{ contact }}</a>
          </template>
        </i18n-t>
        <p v-else>{{ t('forms.fill.noscript') }}</p>
      </noscript>
      <ClientOnly>
        <template #fallback>
          <!-- Hidden where scripts can't run, so it never says "loading" under the noscript text
               (ADR-0018). -->
          <p class="[@media(scripting:none)]:hidden">{{ t('forms.fill.loading') }}</p>
        </template>
        <div>
          <FormsFill
            v-model="answers"
            :definition="form.definition"
            :context="{ today, guest: true }"
            :send="send"
            :text-lang="textLang"
          >
            <template #before-send>
              <!-- Always focused when it appears (showProblem), so not also role="alert": many
                   screen readers would read it twice (APP-14, #211). -->
              <div
                v-if="problem"
                ref="problemBox"
                tabindex="-1"
                data-testid="send-problem"
                class="rounded-md border-2 border-error p-4"
              >
                <p>{{ t(problem) }}</p>
                <UButton
                  v-if="problem === 'forms.fill.version_changed'"
                  class="mt-3"
                  :label="t('forms.fill.reload')"
                  color="neutral"
                  variant="outline"
                  @click="refresh()"
                />
              </div>
            </template>
            <template #after-send="{ last }">
              <TurnstileCheck
                v-if="form.spamCheck && (spamCheckOnLoad || last)"
                ref="turnstile"
                :action="form.slug"
              />
            </template>
          </FormsFill>
        </div>
      </ClientOnly>
    </div>
    <div v-else class="space-y-4">
      <h1 class="text-2xl font-semibold">{{ title }}</h1>
      <!-- The page's notes still show when its form can't be loaded, so the danger note is never
           lost with it. -->
      <slot name="before" :has-form="false" />
      <p>{{ t(`forms.fill.${failure}`) }}</p>
      <UButton
        v-if="failure === 'unavailable'"
        :label="t('forms.fill.try_again')"
        color="neutral"
        variant="outline"
        @click="refresh()"
      />
    </div>
  </div>
</template>

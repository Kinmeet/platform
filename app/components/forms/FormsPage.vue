<script setup lang="ts">
// A form built in the forms builder, as the person answering it sees it (ADR-0011, #173): at
// /f/<slug>, and at the addresses of say hello and the role applications (phase 4). The
// questions, pages, endings and checks come from the form's live version through the one engine,
// so what the page accepts is what the server stores. Every page that draws one is a form page
// (shared/routes.ts): the spam check loads with it, and moving onto or off it loads a new
// document (#20). Answers are held in memory only, and kept on any failure.
import {
  isEmpty,
  respondentOf,
  type Answers,
  type Definition,
  type Locale,
} from '#shared/forms/engine'
import { ukToday } from '#shared/dates'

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
    /**
     * The page's frame (#308): `page`, a title and the form on the site's gutter; `card`, the
     * form in a white patch beside the page's notes, as say hello was; `steps`, an application,
     * with the step list beside it and each step's title as the page's heading.
     */
    layout?: 'page' | 'card' | 'steps'
    /** What an application is for, above its steps ("Applying for: Trustee"). */
    eyebrow?: string
    /** The heading once the answers are sent, such as "Your application is with us" (#323). */
    sentTitle?: string
  }>(),
  {
    indexed: false,
    spamCheckOnLoad: true,
    contact: undefined,
    layout: 'page',
    eyebrow: undefined,
    sentTitle: undefined,
  },
)
defineSlots<{
  /** What the page says before its form, such as what to do if someone is in danger. */
  before?: (props: { hasForm: boolean }) => unknown
  /**
   * More for the page once the answers are kept: next steps, a way to send another. `replyTo` is
   * true when the person gave an address we can reply to (B30).
   */
  sent?: (props: { again: () => void; replyTo: boolean }) => unknown
  /** A note under the answers on the "check and send" step, such as where they go (#310). */
  'review-note'?: () => unknown
}>()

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
// A form with no introduction has no description, rather than an empty one.
usePageHead({ title, description: () => form.value?.definition.presentation?.introduction })
if (!props.indexed) useHead({ meta: [{ name: 'robots', content: 'noindex' }] })

// The author's words are marked with their language where the form is shown in another one than
// the site's, so screen readers read each in the right voice; our own words stay in the site's.
const { locale: siteLocale } = useI18n()
const textLang = computed(() =>
  form.value && form.value.locale !== siteLocale.value ? form.value.locale : undefined,
)

// The engine reads dates in UK time, as the server does.
const today = ukToday()
const answers = ref<Answers>({})
const submissionId = ref(import.meta.client ? crypto.randomUUID() : '')
const problem = ref<string | null>(null)
const turnstile = ref<{
  getToken: () => Promise<string>
  reset: () => void
  retry: () => Promise<boolean>
} | null>(null)
const problemBox = ref<HTMLElement | null>(null)
/** What the page says politely once something has changed in place (4.1.3). */
const notice = ref('')

async function showProblem(key: string) {
  notice.value = ''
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
        closed: 'forms.fill.send_closed',
        // Our side, not the person's connection.
        unavailable: 'forms.fill.send_unavailable',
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

// Once the answers are kept, an application's header stops offering to leave it (#17, #308).
const sent = useFormSent()
const fill = useTemplateRef<{ restart: () => Promise<void>; focusHeading: () => void }>('fill')
const ended = ref(false)
function onEnded(ending: { submits: boolean } | 'sent' | null) {
  sent.value = ending === 'sent' || ending?.submits === true
  ended.value = ending !== null
}
// Leaving with answers typed but not sent asks first (APP-17, #216).
const leaving = useLeaveWarning(() => !ended.value && !isEmpty(answers.value))
/** Starts a new set of answers, with an id of its own, so it isn't taken for the last one. */
async function again() {
  submissionId.value = crypto.randomUUID()
  problem.value = null
  sent.value = false
  await fill.value?.restart()
}
onBeforeUnmount(() => (sent.value = false))
/** The person gave an address to reply to: the form asks for one and it was answered (B30). */
const replyTo = computed(() => {
  const asked = form.value && respondentOf(form.value.definition)
  const given = asked ? answers.value[asked.item.id] : undefined
  return typeof given === 'string' && given.trim() !== ''
})
const firstPageTitle = computed(() => form.value?.definition.pages[0]?.title || title.value)

const reloading = ref(false)
/**
 * Gets the new version of a form that changed, in place, so the answers stay. Focus goes to the
 * page's heading before the box and its button go, and the page says the new version is there.
 */
async function reload() {
  if (reloading.value) return
  reloading.value = true
  notice.value = ''
  try {
    await refresh()
  } finally {
    reloading.value = false
  }
  if (error.value) return showProblem('forms.fill.version_changed')
  fill.value?.focusHeading()
  problem.value = null
  await nextTick()
  notice.value = t('forms.fill.reloaded')
}
const retryingSpamCheck = ref(false)
/** Tries the spam check again from the problem box, which stays if it still can't load. */
async function retrySpamCheck() {
  if (retryingSpamCheck.value) return
  retryingSpamCheck.value = true
  const ready = await turnstile.value?.retry()
  retryingSpamCheck.value = false
  if (ready) problem.value = null
  // Read out again, so a screen reader hears that it still couldn't load.
  else await showProblem('forms.turnstile.unavailable')
}
</script>

<template>
  <div class="forms-page" :class="`forms-page--${layout}`">
    <nav
      v-if="form && form.locales.length > 1"
      :aria-label="t('forms.fill.language')"
      class="forms-page__languages"
    >
      <template v-for="code in form.locales" :key="code">
        <!-- The language in use is plain bold text, so it shows as well as being announced. -->
        <span v-if="code === form.locale" :lang="code" aria-current="true" class="font-semibold">
          {{ languageNames[code] }}
        </span>
        <NuxtLink
          v-else
          :to="{ query: { lang: code } }"
          :lang="code"
          external
          class="underline"
          @click="leaving.askBefore($event, 'language')"
        >
          {{ languageNames[code] }}
        </NuxtLink>
      </template>
    </nav>
    <!-- An application's heading is its step's title, drawn with the form (`steps`); every other
         form page is headed by the form's title and introduction. -->
    <div v-if="layout !== 'steps' || !form" class="forms-page__intro">
      <h1 :lang="form ? textLang : undefined">{{ title }}</h1>
      <FormsText
        v-if="form?.definition.presentation?.introduction"
        class="lede"
        :lang="textLang"
        :text="form.definition.presentation.introduction"
      />
    </div>
    <div v-if="form" class="forms-page__layout">
      <!-- What the page says before its form, such as what to do if someone is in danger (plan
           6.3, go-live condition 2): first in reading order, so it is read before the first
           question, never after Send. On a wide screen it sits in the side column. -->
      <div v-if="$slots.before" class="forms-page__side">
        <slot name="before" :has-form="true" />
      </div>
      <div class="forms-page__main" :class="layout === 'card' ? 'patch' : ''">
        <!-- Drawn in the browser only: the controls set inline styles, which our policy refuses
             in server-rendered HTML but allows from script (P5). Sending needs the browser
             anyway. -->
        <!-- With scripts on, the browser treats a noscript's contents as text, so Vue would
             report a mismatch; it is expected here. -->
        <!-- This text is fixed, in the site's language, not the form's: a page that offers an
             address passes it in, so a translated form can't drop or change it. -->
        <noscript data-allow-mismatch="children">
          <h1 v-if="layout === 'steps'" :lang="textLang">{{ title }}</h1>
          <i18n-t v-if="contact" keypath="forms.fill.noscript_email" tag="p" scope="global">
            <template #address>
              <a :href="`mailto:${contact}`">{{ contact }}</a>
            </template>
          </i18n-t>
          <p v-else>{{ t('forms.fill.noscript') }}</p>
        </noscript>
        <p class="sr-only" role="status" data-testid="form-notice">{{ notice }}</p>
        <ClientOnly>
          <template #fallback>
            <!-- Holds the form's place while it is drawn, so the page doesn't jump. Hidden where
                 scripts can't run, so it never says "loading" under the noscript text
                 (ADR-0018). -->
            <div class="forms-page__placeholder [@media(scripting:none)]:hidden">
              <p v-if="layout === 'steps' && eyebrow" class="forms-eyebrow">{{ eyebrow }}</p>
              <h1 v-if="layout === 'steps'" class="forms-fill__title" :lang="textLang">
                {{ firstPageTitle }}
              </h1>
              <p class="sr-only">{{ t('forms.fill.loading') }}</p>
            </div>
          </template>
          <FormsFill
            ref="fill"
            v-model="answers"
            :definition="form.definition"
            :context="{ today, guest: true }"
            :send="send"
            :text-lang="textLang"
            :variant="layout === 'steps' ? 'steps' : 'page'"
            :eyebrow="eyebrow"
            :sent-title="sentTitle"
            history
            @ended="onEnded"
            @unplaced="showProblem('forms.fill.send_unavailable')"
          >
            <template #before-send>
              <!-- Always focused when it appears (showProblem), so not also role="alert": many
                   screen readers would read it twice (APP-14, #211). -->
              <div
                v-if="problem"
                ref="problemBox"
                tabindex="-1"
                data-testid="send-problem"
                class="forms-send-problem"
              >
                <p>{{ t(problem) }}</p>
                <UButton
                  v-if="problem === 'forms.fill.version_changed'"
                  class="mt-3"
                  :label="t('forms.fill.reload')"
                  :loading="reloading"
                  color="neutral"
                  variant="outline"
                  @click="reload"
                />
                <!-- A form that filled up or closed can't take these answers: somewhere else to go
                     (B31). -->
                <FormsNextSteps
                  v-if="problem === 'forms.fill.full' || problem === 'forms.fill.send_closed'"
                  class="mt-3"
                />
                <UButton
                  v-if="problem === 'forms.turnstile.unavailable'"
                  class="mt-3"
                  :label="t('forms.turnstile.retry')"
                  :loading="retryingSpamCheck"
                  color="neutral"
                  variant="outline"
                  @click="retrySpamCheck"
                />
              </div>
            </template>
            <template #after-send="{ last }">
              <TurnstileCheck
                v-if="form.spamCheck && (spamCheckOnLoad || last)"
                ref="turnstile"
                :action="form.slug"
                :quiet="problem === 'forms.turnstile.unavailable'"
              />
            </template>
            <template v-if="$slots['review-note']" #review-note>
              <slot name="review-note" />
            </template>
            <template #ended="{ stored }">
              <slot v-if="stored" name="sent" :again="again" :reply-to="replyTo" />
            </template>
          </FormsFill>
        </ClientOnly>
      </div>
    </div>
    <div v-else class="forms-page__layout">
      <!-- The page's notes still show when its form can't be loaded, so the danger note is never
           lost with it. -->
      <div v-if="$slots.before" class="forms-page__side">
        <slot name="before" :has-form="false" />
      </div>
      <div class="forms-page__main forms-page__failed">
        <p>{{ t(`forms.fill.${failure}`) }}</p>
        <FormsNextSteps v-if="failure === 'closed'" />
        <UButton
          v-if="failure === 'unavailable'"
          class="self-start"
          :label="t('forms.fill.try_again')"
          color="neutral"
          variant="outline"
          @click="refresh()"
        />
      </div>
    </div>
  </div>
</template>

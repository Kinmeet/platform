<script setup lang="ts">
// A form built in the forms builder, as the person answering it sees it (ADR-0011, #173). The
// questions, pages, endings and checks come from the form's live version through the one engine,
// so what the page accepts is what the server stores. The page is a form page (shared/routes.ts):
// the spam check loads with it, and moving onto or off it loads a new document (#20). Answers
// are held in memory only, and kept on any failure.
import type { Answers, Definition, Locale } from '#shared/forms/engine'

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
const slug = computed(() => String(route.params.slug))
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
    { name: 'robots', content: 'noindex' },
  ],
})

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

/** Sends the answers. True only once they are stored. */
async function send(kept: Answers): Promise<boolean> {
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
    const reply = (await response.json().catch(() => null)) as { error?: string } | null
    if (response.ok) return true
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
        <NuxtLink
          v-for="code in form.locales"
          :key="code"
          :to="{ query: { lang: code } }"
          :lang="code"
          :aria-current="code === form.locale ? 'true' : undefined"
          external
          class="underline"
        >
          {{ languageNames[code] }}
        </NuxtLink>
      </nav>
      <h1 class="text-2xl font-semibold">{{ title }}</h1>
      <!-- Drawn in the browser only: the controls set inline styles, which our policy refuses in
           server-rendered HTML but allows from script (P5). Sending needs the browser anyway. -->
      <ClientOnly>
        <template #fallback>
          <p>{{ t('forms.fill.loading') }}</p>
        </template>
        <div :lang="form.locale">
          <FormsFill
            v-model="answers"
            :definition="form.definition"
            :context="{ today, guest: true }"
            :send="send"
          >
            <template #before-send>
              <div
                v-if="problem"
                ref="problemBox"
                tabindex="-1"
                role="alert"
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
            <template #after-send>
              <TurnstileCheck v-if="form.spamCheck" ref="turnstile" :action="form.slug" />
            </template>
          </FormsFill>
        </div>
      </ClientOnly>
    </div>
    <div v-else class="space-y-4">
      <h1 class="text-2xl font-semibold">{{ title }}</h1>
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

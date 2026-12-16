<script setup lang="ts">
// Signing in (#174, #232). A passkey on the platform is the way in
// (ADR-0016); until the switch-over, Kinmeet mail still works too. A mail
// sign-in that did not work lands here with `?problem=<code>`, and the page
// says what happened and what to do. Every message is announced, and when
// the button pressed is swapped out, focus moves to the next step.
import { AFTER_CEREMONY, PasskeyFailure, passkeyAssertion } from '~/composables/usePasskey'

const { t, te } = useI18n()
const route = useRoute()

const problems = [
  'two_step_required',
  'address_not_allowed',
  'no_role',
  'passkey_required',
  'expired',
  'refused',
  'unavailable',
] as const
const mailProblem = computed(() =>
  route.query.problem === undefined
    ? null
    : (problems.find((code) => code === route.query.problem) ?? 'refused'),
)
const next = computed(() => (typeof route.query.next === 'string' ? route.query.next : '/admin'))

const busy = ref(false)
const failure = ref<string | null>(null)
const recoveredNext = ref<string | null>(null)

async function signIn() {
  busy.value = true
  failure.value = null
  try {
    const result = await passkeyAssertion('/api/auth/passkey/sign-in', next.value)
    if (result.notice === 'recovered') {
      recoveredNext.value = result.next
      return
    }
    await navigateTo(result.next, { external: true })
  } catch (error) {
    const code = error instanceof PasskeyFailure ? error.code : 'failed'
    failure.value = te(`passkey.problem.${code}`) ? code : 'failed'
  } finally {
    busy.value = false
    await focusFirst(...AFTER_CEREMONY)
  }
}

useHead({
  title: () => t('signIn.title'),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})
</script>

<template>
  <div class="statement-page">
    <h1>{{ t('signIn.title') }}</h1>
    <template v-if="mailProblem">
      <p>{{ t('signIn.lead') }}</p>
      <p role="status">{{ t(`signIn.problem.${mailProblem}`) }}</p>
    </template>
    <p v-else>{{ t('signIn.intro') }}</p>

    <div id="passkey-announcement" role="alert" aria-live="assertive" tabindex="-1">
      <UAlert
        v-if="failure"
        color="error"
        variant="subtle"
        :title="t(`passkey.problem.${failure}`)"
      />
      <UAlert
        v-if="recoveredNext"
        color="warning"
        variant="subtle"
        :title="t('signIn.passkey.recovered')"
      />
    </div>

    <p v-if="recoveredNext">
      <UButton
        id="passkey-next"
        :to="recoveredNext"
        external
        :label="t('signIn.passkey.continue')"
      />
    </p>
    <template v-else>
      <p>
        <UButton
          id="passkey-button"
          :loading="busy"
          :label="t('signIn.passkey.button')"
          @click="signIn"
        />
      </p>
      <p>{{ t('signIn.passkey.noPasskey') }}</p>

      <SignInEmailLink />

      <h2>{{ t('signIn.mail.heading') }}</h2>
      <p>{{ t('signIn.mail.intro') }}</p>
      <!-- A form, not a link: it starts a sign-in at Kinmeet mail rather than
           opening a page here, so the server answers with a redirect. -->
      <form method="get" action="/api/auth/sign-in">
        <input v-if="route.query.next" type="hidden" name="next" :value="next" />
        <button type="submit" class="button button--secondary">
          {{ mailProblem ? t('signIn.tryAgain') : t('signIn.mail.button') }}
        </button>
      </form>
    </template>
  </div>
</template>

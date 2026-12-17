<script setup lang="ts">
// Signing in (#174, #232). A passkey on the platform is the way in
// (ADR-0016); until the switch-over, Kinmeet mail still works too. A mail
// sign-in that did not work lands here with `?problem=<code>`, and the page
// says what happened and what to do. Every message is announced, and when
// the button pressed is swapped out, focus moves to the next step.
import {
  AFTER_CEREMONY,
  PasskeyFailure,
  TRY_AGAIN_CODES,
  passkeyAssertion,
} from '~/composables/usePasskey'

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
const mailSignInHref = computed(() =>
  route.query.next
    ? `/api/auth/sign-in?next=${encodeURIComponent(next.value)}`
    : '/api/auth/sign-in',
)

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

definePageMeta({ layout: 'sign-in' })

useHead({ title: () => t('signIn.title') })
</script>

<template>
  <SignInShell :title="t('signIn.title')" :intro="t('signIn.intro')">
    <!-- Shown as the page loads, so it is read in order straight after the heading and intro;
         a live region would not announce text that was already there. -->
    <div v-if="mailProblem">
      <UAlert
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="t('signIn.lead')"
        :description="t(`signIn.problem.${mailProblem}`)"
      />
    </div>

    <div id="passkey-announcement" role="alert" aria-live="assertive" tabindex="-1">
      <!-- No passkey given, or cancelled: a nudge to try again, not an error. -->
      <UAlert
        v-if="failure"
        :color="TRY_AGAIN_CODES.has(failure) ? 'warning' : 'error'"
        variant="subtle"
        :icon="TRY_AGAIN_CODES.has(failure) ? 'i-lucide-info' : 'i-lucide-circle-alert'"
        :title="
          failure === 'no_passkey'
            ? t('signIn.passkey.noPasskeyHere')
            : t(`passkey.problem.${failure}`)
        "
      />
      <UAlert
        v-if="recoveredNext"
        color="warning"
        variant="subtle"
        icon="i-lucide-shield-alert"
        :title="t('signIn.passkey.recovered')"
      />
    </div>

    <UButton
      v-if="recoveredNext"
      id="passkey-next"
      :to="recoveredNext"
      external
      block
      size="lg"
      :label="t('signIn.passkey.continue')"
    />
    <template v-else>
      <section class="sign-in-method" aria-labelledby="passkey-heading">
        <h2 id="passkey-heading" class="sr-only">{{ t('signIn.passkey.heading') }}</h2>
        <UButton
          id="passkey-button"
          block
          size="lg"
          icon="i-lucide-key-round"
          :loading="busy"
          :label="t('signIn.passkey.button')"
          @click="signIn"
        />
        <p class="small muted">{{ t('signIn.passkey.noPasskey') }}</p>
      </section>

      <USeparator :label="t('signIn.or')" decorative />

      <SignInEmailLink />

      <USeparator :label="t('signIn.or')" decorative />

      <section class="sign-in-method" aria-labelledby="mail-heading">
        <h2 id="mail-heading">{{ t('signIn.mail.heading') }}</h2>
        <p class="small muted">{{ t('signIn.mail.intro') }}</p>
        <!-- A link, not a form: the server answers with a redirect to Kinmeet
             mail, and the CSP's form-action 'self' blocks a form whose
             redirect leaves this origin, so a form button here did nothing. -->
        <UButton
          :to="mailSignInHref"
          external
          block
          size="lg"
          variant="outline"
          icon="i-lucide-mail"
          :label="mailProblem ? t('signIn.tryAgain') : t('signIn.mail.button')"
        />
      </section>
    </template>
  </SignInShell>
</template>

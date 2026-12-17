<script setup lang="ts">
// The passkey re-check before a sensitive action (#232, ADR-0016
// "Step-up"), for someone signed in with a platform passkey. Screens send
// people to `CONFIRM_PATH`, which brings platform sessions here with
// `?next=`; the server checks that address again before going back to it.
// If the session has ended, the button is swapped for a way to sign in
// again, and focus moves to it.
import {
  AFTER_CEREMONY,
  PasskeyFailure,
  TRY_AGAIN_CODES,
  passkeyAssertion,
} from '~/composables/usePasskey'

const { t, te } = useI18n()
const route = useRoute()
const next = computed(() => (typeof route.query.next === 'string' ? route.query.next : '/admin'))
const back = computed(() => (/^\/admin(\/|$)/.test(next.value) ? next.value : '/admin'))
// Signing in again comes back to the same admin page, from the already-checked `back`; the
// server checks `next` once more.
const signInAgain = computed(() => `/sign-in?${new URLSearchParams({ next: back.value })}`)

const busy = ref(false)
const failure = ref<string | null>(null)

async function confirm() {
  busy.value = true
  failure.value = null
  try {
    const result = await passkeyAssertion('/api/auth/passkey/step-up', next.value)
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

useHead({ title: () => t('passkey.confirm.title') })
</script>

<template>
  <SignInShell :title="t('passkey.confirm.title')" :intro="t('passkey.confirm.intro')">
    <div id="passkey-announcement" role="alert" aria-live="assertive" tabindex="-1">
      <!-- No passkey given, or cancelled: a nudge to try again, not an error. -->
      <UAlert
        v-if="failure"
        :color="TRY_AGAIN_CODES.has(failure) ? 'warning' : 'error'"
        variant="subtle"
        :icon="TRY_AGAIN_CODES.has(failure) ? 'i-lucide-info' : 'i-lucide-circle-alert'"
        :title="t(`passkey.problem.${failure}`)"
      />
    </div>
    <UButton
      v-if="failure === 'signed_out'"
      id="passkey-next"
      :to="signInAgain"
      block
      size="lg"
      :label="t('passkey.enrol.signIn')"
    />
    <UButton
      v-else
      id="passkey-button"
      block
      size="lg"
      icon="i-lucide-key-round"
      :loading="busy"
      :label="t('passkey.confirm.button')"
      @click="confirm"
    />
    <p>
      <NuxtLink :to="back">{{ t('passkey.confirm.back') }}</NuxtLink>
    </p>
  </SignInShell>
</template>

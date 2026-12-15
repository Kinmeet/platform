<script setup lang="ts">
// The passkey re-check before a sensitive action (#232, ADR-0016
// "Step-up"), for someone signed in with a platform passkey. Screens send
// people to `CONFIRM_PATH`, which brings platform sessions here with
// `?next=`; the server checks that address again before going back to it.
// If the session has ended, the button is swapped for a way to sign in
// again, and focus moves to it.
import { AFTER_CEREMONY, PasskeyFailure, passkeyAssertion } from '~/composables/usePasskey'

const { t, te } = useI18n()
const route = useRoute()
const next = computed(() => (typeof route.query.next === 'string' ? route.query.next : '/admin'))
const back = computed(() => (/^\/admin(\/|$)/.test(next.value) ? next.value : '/admin'))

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

useHead({
  title: () => t('passkey.confirm.title'),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})
</script>

<template>
  <div class="statement-page">
    <h1>{{ t('passkey.confirm.title') }}</h1>
    <p>{{ t('passkey.confirm.intro') }}</p>
    <div id="passkey-announcement" role="alert" aria-live="assertive" tabindex="-1">
      <UAlert
        v-if="failure"
        color="error"
        variant="subtle"
        :title="t(`passkey.problem.${failure}`)"
      />
    </div>
    <p v-if="failure === 'signed_out'">
      <UButton id="passkey-next" to="/sign-in" :label="t('passkey.enrol.signIn')" />
    </p>
    <p v-else>
      <UButton
        id="passkey-button"
        :loading="busy"
        :label="t('passkey.confirm.button')"
        @click="confirm"
      />
    </p>
    <p>
      <NuxtLink :to="back">{{ t('passkey.confirm.back') }}</NuxtLink>
    </p>
  </div>
</template>

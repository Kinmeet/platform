<script setup lang="ts">
// Setting up a platform passkey from a Kinmeet mail session, ready for the
// switch-over (#232, ADR-0016). Only for someone signed in through Kinmeet
// mail, with two steps, within the last 5 minutes, who has no passkey here
// yet; the server checks all of it and says which part is missing. This page
// goes at the switch-over, with Kinmeet mail sign-in. Once it is done the
// button goes, so focus moves to the message rather than to the page.
import { AFTER_CEREMONY, PasskeyFailure, passkeyEnrolment } from '~/composables/usePasskey'

const { t, te } = useI18n()
const busy = ref(false)
const failure = ref<string | null>(null)
const confirmLink = ref<string | null>(null)
const done = ref(false)

async function enrol() {
  busy.value = true
  failure.value = null
  confirmLink.value = null
  try {
    await passkeyEnrolment('/api/auth/passkey/switch-over')
    done.value = true
  } catch (error) {
    const code = error instanceof PasskeyFailure ? error.code : 'failed'
    failure.value = te(`passkey.problem.${code}`) ? code : 'failed'
    if (error instanceof PasskeyFailure && error.confirm) {
      confirmLink.value = `${error.confirm}&next=${encodeURIComponent('/admin/passkey')}`
    }
  } finally {
    busy.value = false
    await focusFirst(...AFTER_CEREMONY)
  }
}

useHead({
  title: () => t('passkey.switchOver.title'),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
    <h1 class="text-2xl font-semibold">{{ t('passkey.switchOver.title') }}</h1>
    <p>{{ t('passkey.switchOver.intro') }}</p>
    <div id="passkey-announcement" role="alert" aria-live="assertive" tabindex="-1">
      <UAlert
        v-if="failure"
        color="error"
        variant="subtle"
        :title="t(`passkey.problem.${failure}`)"
      >
        <template v-if="confirmLink" #description>
          <a :href="confirmLink">{{ t('passkey.switchOver.confirm') }}</a>
        </template>
      </UAlert>
      <UAlert v-if="done" color="success" variant="subtle" :title="t('passkey.switchOver.done')" />
    </div>
    <p v-if="!done">
      <UButton
        id="passkey-button"
        :loading="busy"
        :label="t('passkey.switchOver.button')"
        @click="enrol"
      />
    </p>
  </div>
</template>

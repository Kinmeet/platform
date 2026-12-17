<script setup lang="ts">
// Setting up a platform passkey from a Kinmeet mail session, ready for the
// switch-over (#232, ADR-0016). Only for someone signed in through Kinmeet
// mail, with two steps, within the last 5 minutes, who has no passkey here
// yet; the server checks all of it and says which part is missing. This page
// goes at the switch-over, with Kinmeet mail sign-in. Once it is done the
// button goes, so focus moves to the message rather than to the page. A mail
// sign-in that is too old isn't an error to read: the page goes straight to
// Kinmeet mail to confirm it, and comes back here.
import { AFTER_CEREMONY, PasskeyFailure, passkeyEnrolment } from '~/composables/usePasskey'

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const busy = ref(false)
const failure = ref<string | null>(null)
const addPeopleLink = ref<string | null>(null)
const done = ref(false)

async function enrol() {
  let leaving = false
  busy.value = true
  failure.value = null
  addPeopleLink.value = null
  try {
    await passkeyEnrolment('/api/auth/passkey/switch-over')
    done.value = true
  } catch (error) {
    // Only ever our own path, never another site (no open redirect).
    if (error instanceof PasskeyFailure && error.confirm && /^\/(?![/\\])/.test(error.confirm)) {
      // The button stays busy and keeps no focus while the page leaves.
      leaving = true
      await navigateTo(`${error.confirm}&next=${encodeURIComponent('/admin/passkey')}`, {
        external: true,
      })
      return
    }
    const code = error instanceof PasskeyFailure ? error.code : 'failed'
    failure.value = te(`passkey.problem.${code}`) ? code : 'failed'
    if (error instanceof PasskeyFailure && error.addPeople) addPeopleLink.value = error.addPeople
  } finally {
    if (!leaving) {
      busy.value = false
      await focusFirst(...AFTER_CEREMONY)
    }
  }
}

useHead({
  title: () => t('passkey.switchOver.title'),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})
</script>

<template>
  <div class="admin-page max-w-3xl space-y-6">
    <h1>{{ t('passkey.switchOver.title') }}</h1>
    <p>{{ t('passkey.switchOver.intro') }}</p>
    <div id="passkey-announcement" role="alert" aria-live="assertive" tabindex="-1">
      <UAlert
        v-if="failure"
        color="error"
        variant="subtle"
        :title="t(`passkey.problem.${failure}`)"
      >
        <template v-if="addPeopleLink" #description>
          <NuxtLink :to="addPeopleLink">{{ t('passkey.switchOver.addYourself') }}</NuxtLink>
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

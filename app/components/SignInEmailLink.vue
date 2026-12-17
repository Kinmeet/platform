<script setup lang="ts">
// Asking for an email sign-in link (#232, ADR-0016): for own-email helpers.
// The answer is the same whether or not the address has an account, so the
// page says the same thing too. Every message is announced, and focus moves
// to it once the request is done.
//
// An empty box, or one without an address's shape (one `@`, with text on
// both sides), is caught here before anything is sent: the problem shows on
// the field and focus goes back to it. That checks the format only, so it
// says nothing about who has an account. The server refuses the same.
import { refusalOf } from '~/composables/useFormDraft'
import { EMAIL_LINK_MINUTES, looksLikeEmailAddress } from '#shared/identity/email-links'

const { t, te } = useI18n()

const address = ref('')
const busy = ref(false)
const sent = ref(false)
const failure = ref<string | null>(null)
/** The problem with what was typed, shown on the field rather than under the button. */
const fieldProblem = ref<string | null>(null)
/**
 * The same problem, said once more in the status region but not shown. Sent with Enter, focus is
 * already on the field, so moving it there tells a screen reader nothing, and most don't read a
 * changed description on a focused field (WCAG 4.1.3). Emptied first, so a second try is heard.
 */
const spokenProblem = ref('')

async function showOnField() {
  fieldProblem.value = t('signIn.email.problem.bad_request')
  spokenProblem.value = ''
  await nextTick()
  spokenProblem.value = fieldProblem.value
  await focusFirst('email-link-address')
}

function clearProblem() {
  fieldProblem.value = null
  spokenProblem.value = ''
}

async function request() {
  failure.value = null
  sent.value = false
  spokenProblem.value = ''
  const typed = address.value.trim()
  if (!looksLikeEmailAddress(typed)) {
    await showOnField()
    return
  }
  fieldProblem.value = null
  busy.value = true
  try {
    await $fetch('/api/auth/email-link/request', {
      method: 'POST',
      body: { address: typed },
    })
    sent.value = true
  } catch (error) {
    const code = refusalOf(error) ?? 'failed'
    if (code === 'bad_request') {
      await showOnField()
      return
    }
    failure.value = te(`signIn.email.problem.${code}`) ? code : 'failed'
  } finally {
    busy.value = false
  }
  await focusFirst('email-link-announcement')
}
</script>

<template>
  <section class="sign-in-method" aria-labelledby="email-link-heading">
    <h2 id="email-link-heading">{{ t('signIn.email.heading') }}</h2>
    <p class="small muted">{{ t('signIn.email.intro') }}</p>
    <form novalidate @submit.prevent="request">
      <UFormField
        :label="t('signIn.email.label')"
        :help="fieldProblem ? undefined : t('signIn.email.hint')"
        :error="fieldProblem ?? undefined"
        name="address"
        required
      >
        <UInput
          id="email-link-address"
          v-model="address"
          type="email"
          autocomplete="email"
          spellcheck="false"
          required
          class="w-full"
          @update:model-value="clearProblem"
        />
      </UFormField>
      <UButton
        type="submit"
        block
        size="lg"
        variant="outline"
        icon="i-lucide-send"
        :loading="busy"
        :label="t('signIn.email.button')"
      />
    </form>
    <div id="email-link-announcement" role="status" aria-live="polite" tabindex="-1">
      <p v-if="spokenProblem" class="sr-only">{{ spokenProblem }}</p>
      <UAlert
        v-if="sent"
        color="success"
        variant="subtle"
        icon="i-lucide-mail-check"
        :title="t('signIn.email.sent', { minutes: EMAIL_LINK_MINUTES })"
      />
      <UAlert
        v-if="failure"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="t(`signIn.email.problem.${failure}`)"
      />
    </div>
  </section>
</template>

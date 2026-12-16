<script setup lang="ts">
// Asking for an email sign-in link (#232, ADR-0016): for own-email helpers.
// The answer is the same whether or not the address has an account, so the
// page says the same thing too. Every message is announced, and focus moves
// to it once the request is done.
import { refusalOf } from '~/composables/useFormDraft'

const { t, te } = useI18n()

const address = ref('')
const busy = ref(false)
const sent = ref(false)
const failure = ref<string | null>(null)

async function request() {
  busy.value = true
  failure.value = null
  sent.value = false
  try {
    await $fetch('/api/auth/email-link/request', {
      method: 'POST',
      body: { address: address.value.trim() },
    })
    sent.value = true
  } catch (error) {
    const code = refusalOf(error) ?? 'failed'
    failure.value = te(`signIn.email.problem.${code}`) ? code : 'failed'
  } finally {
    busy.value = false
    await focusFirst('email-link-announcement')
  }
}
</script>

<template>
  <section class="sign-in-method" aria-labelledby="email-link-heading">
    <h2 id="email-link-heading">{{ t('signIn.email.heading') }}</h2>
    <p class="small muted">{{ t('signIn.email.intro') }}</p>
    <form novalidate @submit.prevent="request">
      <UFormField
        :label="t('signIn.email.label')"
        :help="t('signIn.email.hint')"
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
      <UAlert
        v-if="sent"
        color="success"
        variant="subtle"
        icon="i-lucide-mail-check"
        :title="t('signIn.email.sent')"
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

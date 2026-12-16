<script setup lang="ts">
// The passkey re-check as a small modal on the page (#377, ADR-0016 "Step-up"). Opened by
// `askForPasskey` (usePasskeyCheck.ts) when an action needs it; the page stays where it was.
// Confirming closes it and lets the action try again. A Kinmeet mail session can't confirm with
// a passkey (the step-up routes refuse it), so the modal offers the way through Kinmeet mail
// instead, which comes back to this page.
import { PasskeyFailure, passkeyAssertion } from '~/composables/usePasskey'
import {
  passkeyCheckOpen,
  registerPasskeyCheck,
  settlePasskeyCheck,
} from '~/composables/usePasskeyCheck'

const { t, te } = useI18n()
const route = useRoute()

const busy = ref(false)
const failure = ref<string | null>(null)
const mailLink = computed(() => passkeyConfirmLink(route.fullPath))

let unregister: (() => void) | undefined
onMounted(() => (unregister = registerPasskeyCheck()))
onBeforeUnmount(() => unregister?.())

// Each time it opens, it starts afresh.
watch(passkeyCheckOpen, (open) => {
  if (open) failure.value = null
})

const open = computed({
  get: () => passkeyCheckOpen.value,
  set: (value: boolean) => {
    if (!value && !busy.value) settlePasskeyCheck(false)
  },
})

async function confirm() {
  if (busy.value) return
  busy.value = true
  failure.value = null
  try {
    await passkeyAssertion('/api/auth/passkey/step-up', route.fullPath)
    busy.value = false
    settlePasskeyCheck(true)
  } catch (error) {
    const code = error instanceof PasskeyFailure ? error.code : 'failed'
    failure.value =
      code === 'not_a_passkey_session' || te(`passkey.problem.${code}`) ? code : 'failed'
    busy.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="t('passkey.check.title')"
    :description="t('passkey.check.intro')"
    :dismissible="!busy"
    :ui="{
      content:
        'max-w-md rounded-(--radius-patch) border-3 border-(--colour-outline) bg-(--colour-elevated) shadow-(--shadow-hero) ring-0 divide-y-0',
      header: 'pb-0',
      title: 'font-(family-name:--font-display) text-(length:--text-card) leading-tight',
      description: 'text-(length:--text-body) text-(--colour-text)',
      body: 'pt-4',
    }"
  >
    <!-- Its own close button, so it can say what closing means. -->
    <template #close="{ ui }">
      <UButton
        :class="ui.close()"
        color="neutral"
        variant="ghost"
        icon="i-lucide-x"
        :aria-label="t('passkey.check.close')"
        :disabled="busy"
        @click="open = false"
      />
    </template>
    <template #body>
      <div class="grid gap-(--space-4)">
        <div role="alert" aria-live="assertive">
          <UAlert
            v-if="failure === 'not_a_passkey_session'"
            color="info"
            variant="subtle"
            icon="i-lucide-mail"
            :title="t('passkey.check.through_mail')"
          />
          <UAlert
            v-else-if="failure"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-alert"
            :title="t(`passkey.problem.${failure}`)"
          />
        </div>
        <UButton
          v-if="failure === 'not_a_passkey_session'"
          :to="mailLink"
          external
          block
          size="lg"
          icon="i-lucide-mail"
          :label="t('passkey.check.mail_button')"
        />
        <UButton
          v-else-if="failure === 'signed_out'"
          :to="signInAgainLink(route.fullPath)"
          external
          block
          size="lg"
          :label="t('admin.sign_in_again')"
        />
        <UButton
          v-else
          block
          size="lg"
          icon="i-lucide-key-round"
          :loading="busy"
          :label="t('passkey.confirm.button')"
          @click="confirm"
        />
      </div>
    </template>
  </UModal>
</template>

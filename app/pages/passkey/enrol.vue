<script setup lang="ts">
// Setting up a passkey from a one-time enrolment link (#232, ADR-0016): a
// managed account's first passkey, or a recovery. The link puts its token
// after `#`, which the browser never sends to a server, so it can't reach a
// request log; the page reads it, takes it out of the address bar, and posts
// it. An expired or used link says plainly who to ask for a new one, and
// every message is announced (the Accessibility Reviewer, #232). The
// warning that a recovery replaces old passkeys shows only once the server
// says the link is a recovery link. When the button pressed is swapped out,
// focus moves to the next step, or to the message, never to the page.
import {
  AFTER_CEREMONY,
  PasskeyFailure,
  TRY_AGAIN_CODES,
  passkeyEnrolment,
} from '~/composables/usePasskey'

const { t, te } = useI18n()

const token = ref<string | null>(null)
const ready = ref(false)
const busy = ref(false)
const failure = ref<string | null>(null)
const done = ref<'first' | 'recovery' | null>(null)
const kind = ref<'first' | 'recovery' | null>(null)

/** The token from `#<token>` or `#token=<token>`. */
function tokenFrom(hash: string): string | null {
  const raw = hash.replace(/^#/, '')
  const value = raw.includes('=') ? new URLSearchParams(raw).get('token') : raw
  return value && /^[A-Za-z0-9_-]{32,100}$/.test(value) ? value : null
}

onMounted(() => {
  token.value = tokenFrom(window.location.hash)
  if (window.location.hash) {
    history.replaceState(history.state, '', window.location.pathname + window.location.search)
  }
  if (!token.value) failure.value = 'link_missing'
  ready.value = true
})

async function enrol() {
  if (!token.value) return
  busy.value = true
  failure.value = null
  try {
    const result = await passkeyEnrolment<{ kind: 'first' | 'recovery' }>(
      '/api/auth/passkey/enrol',
      { token: token.value },
      (started) => {
        kind.value = started.kind === 'recovery' ? 'recovery' : 'first'
      },
    )
    done.value = result.kind
  } catch (error) {
    const code = error instanceof PasskeyFailure ? error.code : 'failed'
    failure.value = te(`passkey.problem.${code}`) ? code : 'failed'
  } finally {
    busy.value = false
    await focusFirst(...AFTER_CEREMONY)
  }
}

definePageMeta({ layout: 'sign-in' })

useHead({ title: () => t('passkey.enrol.title') })
</script>

<template>
  <SignInShell :title="t('passkey.enrol.title')">
    <template #intro>
      <p>{{ t('passkey.enrol.intro') }}</p>
      <p v-if="kind === 'recovery' && !done">{{ t('passkey.enrol.recoveryNote') }}</p>
    </template>

    <div id="passkey-announcement" role="alert" aria-live="assertive" tabindex="-1">
      <!-- No passkey given, or cancelled: a nudge to try again, not an error. -->
      <UAlert
        v-if="failure"
        :color="TRY_AGAIN_CODES.has(failure) ? 'warning' : 'error'"
        variant="subtle"
        :icon="TRY_AGAIN_CODES.has(failure) ? 'i-lucide-info' : 'i-lucide-circle-alert'"
        :title="t(`passkey.problem.${failure}`)"
      />
      <UAlert
        v-if="done"
        color="success"
        variant="subtle"
        icon="i-lucide-circle-check"
        :title="done === 'recovery' ? t('passkey.enrol.doneRecovery') : t('passkey.enrol.done')"
      />
    </div>

    <UButton
      v-if="done"
      id="passkey-next"
      to="/sign-in"
      block
      size="lg"
      :label="t('passkey.enrol.signIn')"
    />
    <UButton
      v-else-if="ready && token && failure !== 'link_expired'"
      id="passkey-button"
      block
      size="lg"
      icon="i-lucide-key-round"
      :loading="busy"
      :label="t('passkey.enrol.button')"
      @click="enrol"
    />
  </SignInShell>
</template>

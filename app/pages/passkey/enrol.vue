<script setup lang="ts">
// Setting up a passkey from a one-time enrolment link (#232, ADR-0016): a
// managed account's first passkey, or a recovery. The link puts its token
// after `#`, which the browser never sends to a server, so it can't reach a
// request log; the page reads it, takes it out of the address bar, and posts
// it. An expired or used link says plainly who to ask for a new one, and
// every message is announced (the Accessibility Reviewer, #232).
//
// Before offering the button, the page asks the server what the link will
// do (`enrol/check`, which uses nothing up). A recovery link shows its
// warning first, that it stops the old passkeys working, and its button
// says so: pressing it is the confirmation, and only then does the passkey
// dialog open (ask C8). If the check can't be made, the button checks
// again rather than opening the dialog. When the button pressed is swapped
// out, focus moves to the next step, or to the message, never to the page.
import {
  AFTER_CEREMONY,
  PasskeyFailure,
  TRY_AGAIN_CODES,
  passkeyEnrolment,
} from '~/composables/usePasskey'
import { refusalOf } from '~/composables/useFormDraft'

type Kind = 'first' | 'recovery'

/** Failures that no button on this page can put right: the person needs a new link. */
const FINAL = new Set(['link_missing', 'link_expired', 'cannot_sign_in'])

const { t, te } = useI18n()

const token = ref<string | null>(null)
const ready = ref(false)
const busy = ref(false)
const failure = ref<string | null>(null)
const done = ref<Kind | null>(null)
const kind = ref<Kind | null>(null)

/** The token from `#<token>` or `#token=<token>`. */
function tokenFrom(hash: string): string | null {
  const raw = hash.replace(/^#/, '')
  const value = raw.includes('=') ? new URLSearchParams(raw).get('token') : raw
  return value && /^[A-Za-z0-9_-]{32,100}$/.test(value) ? value : null
}

const known = (code: string) => (te(`passkey.problem.${code}`) ? code : 'failed')

/** Asks the server what the link will do. Starts nothing and uses nothing up. */
async function learnKind() {
  if (!token.value) return
  failure.value = null
  try {
    const answer = await $fetch<{ kind?: unknown }>('/api/auth/passkey/enrol/check', {
      method: 'POST',
      body: { token: token.value },
    })
    kind.value = answer.kind === 'recovery' ? 'recovery' : 'first'
  } catch (error) {
    failure.value = known(refusalOf(error) ?? 'failed')
  }
}

onMounted(async () => {
  token.value = tokenFrom(window.location.hash)
  if (window.location.hash) {
    history.replaceState(history.state, '', window.location.pathname + window.location.search)
  }
  if (token.value) await learnKind()
  else failure.value = 'link_missing'
  ready.value = true
})

async function checkAgain() {
  busy.value = true
  try {
    await learnKind()
  } finally {
    busy.value = false
    await focusFirst(...AFTER_CEREMONY)
  }
}

async function enrol() {
  if (!token.value) return
  busy.value = true
  failure.value = null
  try {
    const result = await passkeyEnrolment<{ kind: Kind }>('/api/auth/passkey/enrol', {
      token: token.value,
    })
    done.value = result.kind
  } catch (error) {
    failure.value = known(error instanceof PasskeyFailure ? error.code : 'failed')
  } finally {
    busy.value = false
    await focusFirst(...AFTER_CEREMONY)
  }
}

definePageMeta({ layout: 'sign-in' })

useHead({ title: () => t('passkey.enrol.title') })
</script>

<template>
  <SignInShell :title="t('passkey.enrol.title')" :intro="t('passkey.enrol.intro')">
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
    <template v-else-if="ready && token && kind && !(failure && FINAL.has(failure))">
      <!-- Read before the button, and again as the button's description. -->
      <UAlert
        v-if="kind === 'recovery'"
        id="recovery-warning"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :title="t('passkey.enrol.recoveryTitle')"
        :description="t('passkey.enrol.recoveryNote')"
      />
      <UButton
        id="passkey-button"
        block
        size="lg"
        icon="i-lucide-key-round"
        :aria-describedby="kind === 'recovery' ? 'recovery-warning' : undefined"
        :loading="busy"
        :label="kind === 'recovery' ? t('passkey.enrol.recoveryButton') : t('passkey.enrol.button')"
        @click="enrol"
      />
    </template>
    <!-- The check couldn't be made (too many attempts, or unavailable): check again, never
         straight into the passkey dialog, so a recovery is always warned about first. -->
    <UButton
      v-else-if="ready && token && failure && !FINAL.has(failure)"
      id="passkey-button"
      block
      size="lg"
      variant="outline"
      icon="i-lucide-rotate-ccw"
      :loading="busy"
      :label="t('passkey.enrol.checkAgain')"
      @click="checkAgain"
    />
  </SignInShell>
</template>

<script setup lang="ts">
// Where an email sign-in link lands (#232, ADR-0016). The link puts its
// token after `#`, which the browser never sends to a server, so it can't
// reach a request log or a link preview. Opening the page uses nothing up:
// the person presses "Sign in", and only that POST uses the link, once. An
// expired or used link says plainly what to do next, and every message is
// announced. When the button is swapped out, focus moves to the message.
import { refusalOf } from '~/composables/useFormDraft'

const { t, te } = useI18n()

const token = ref<string | null>(null)
const busy = ref(false)
const failure = ref<string | null>(null)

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
  // Announced by the alert region. Focus stays where the page starts, so the
  // skip link is still the first thing to focus (site shell).
  if (!token.value) failure.value = 'link_missing'
})

async function signIn() {
  if (!token.value) return
  busy.value = true
  failure.value = null
  try {
    const result = await $fetch<{ next: string }>('/api/auth/email-link/sign-in', {
      method: 'POST',
      body: { token: token.value },
    })
    await navigateTo(result.next, { external: true })
  } catch (error) {
    const code = refusalOf(error) ?? 'failed'
    failure.value = te(`signInLink.problem.${code}`) ? code : 'failed'
    // A used or refused link can't be tried again.
    if (failure.value !== 'rate_limited' && failure.value !== 'unavailable') token.value = null
  } finally {
    busy.value = false
    if (failure.value) await focusFirst('sign-in-link-announcement')
  }
}

definePageMeta({ layout: 'sign-in' })

useHead({ title: () => t('signInLink.title') })
</script>

<template>
  <SignInShell :title="t('signInLink.title')" :intro="t('signInLink.intro')">
    <div id="sign-in-link-announcement" role="alert" aria-live="assertive" tabindex="-1">
      <UAlert
        v-if="failure"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="t(`signInLink.problem.${failure}`)"
      />
    </div>

    <UButton
      v-if="token"
      id="sign-in-link-button"
      block
      size="lg"
      icon="i-lucide-log-in"
      :loading="busy"
      :label="t('signInLink.button')"
      @click="signIn"
    />
    <UButton
      v-else
      to="/sign-in"
      block
      size="lg"
      variant="outline"
      :label="t('signInLink.again')"
    />
  </SignInShell>
</template>

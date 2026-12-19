<script setup lang="ts">
// Where an email sign-in link lands (#232, ADR-0016). The link puts its
// token after `#`, which the browser never sends to a server, so it can't
// reach a request log or a link preview. Opening the page uses nothing up:
// the person presses "Sign in", and only that POST uses the link, once. An
// expired or used link says plainly what to do next, and every message is
// announced. When the button is swapped out, focus moves to the message.
// The token can only be read in the browser, so neither the button nor "Ask
// for a new link" shows until it has been (`ready`): otherwise the server's
// page offers a new link for a moment, and a quick tap goes the wrong way.
// The intro, which says to press the button, shows only with the button. With
// scripts off there is no button, so a noscript line says the link needs
// JavaScript and links back to the sign-in page (as forms do, ADR-0018).
import { refusalOf } from '~/composables/useFormDraft'
import { EMAIL_LINK_MINUTES } from '#shared/identity/email-links'

const { t, te } = useI18n()

const token = ref<string | null>(null)
const ready = ref(false)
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
  ready.value = true
})

// Only once the token is read, and only while the button is there: with scripts off there is
// no button to press, and the noscript line says what to do instead.
const intro = computed(() =>
  ready.value && token.value ? t('signInLink.intro', { minutes: EMAIL_LINK_MINUTES }) : undefined,
)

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
  <SignInShell :title="t('signInLink.title')" :intro="intro">
    <!-- With scripts on, the browser treats a noscript's contents as text, so Vue would report a
         mismatch; it is expected here. -->
    <noscript data-allow-mismatch="children">
      <p>{{ t('signInLink.noscript') }}</p>
      <p>
        <a href="/sign-in">{{ t('signInLink.noscriptLink') }}</a>
      </p>
    </noscript>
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
      v-if="ready && token"
      id="sign-in-link-button"
      block
      size="lg"
      icon="i-lucide-log-in"
      :loading="busy"
      :label="t('signInLink.button')"
      @click="signIn"
    />
    <UButton
      v-else-if="ready"
      id="sign-in-link-again"
      to="/sign-in"
      block
      size="lg"
      variant="outline"
      :label="t('signInLink.again')"
    />
  </SignInShell>
</template>

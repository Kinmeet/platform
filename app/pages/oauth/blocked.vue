<script setup lang="ts">
// Where a sign-in to a registered app stops (#233, ADR-0016): the person's
// account can't sign in, the app is not for them, or the app itself sent a
// request we won't send anyone back from. Nothing here goes back to the app.
// `?reason=` picks the words; anything unknown gets the general ones.
// `?retry=` is the app's sign-in request, offered again after signing in as
// someone else; the server checks it once more before using it.
const { t, te } = useI18n()
const route = useRoute()

const reason = computed(() => {
  const value = typeof route.query.reason === 'string' ? route.query.reason : ''
  return /^[a-z_]{1,40}$/.test(value) && te(`oauth.blocked.reasons.${value}`)
    ? value
    : 'invalid_request'
})
const otherAccount = computed(() => {
  const retry = typeof route.query.retry === 'string' ? route.query.retry : ''
  if (!retry.startsWith('/oauth/authorize?') || retry.length > 2048) return null
  return `/sign-in?${new URLSearchParams({ next: retry })}`
})

// A passing outage is not the person's account or the app: it gets its own heading.
const title = computed(() =>
  reason.value === 'unavailable' ? t('oauth.blocked.titleUnavailable') : t('oauth.blocked.title'),
)

definePageMeta({ layout: 'sign-in' })

useHead({ title })
</script>

<template>
  <SignInShell :title="title">
    <UAlert
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :title="t(`oauth.blocked.reasons.${reason}`)"
    />
    <UButton
      v-if="otherAccount"
      :to="otherAccount"
      external
      block
      size="lg"
      :label="t('oauth.blocked.other_account')"
    />
    <p>
      <NuxtLink to="/">{{ t('oauth.blocked.home') }}</NuxtLink>
    </p>
  </SignInShell>
</template>

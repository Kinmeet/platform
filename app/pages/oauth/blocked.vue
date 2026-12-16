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

useHead({
  title: () => t('oauth.blocked.title'),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})
</script>

<template>
  <div class="statement-page">
    <h1>{{ t('oauth.blocked.title') }}</h1>
    <p>{{ t(`oauth.blocked.reasons.${reason}`) }}</p>
    <p v-if="otherAccount">
      <UButton :to="otherAccount" external :label="t('oauth.blocked.other_account')" />
    </p>
    <p>
      <NuxtLink to="/">{{ t('oauth.blocked.home') }}</NuxtLink>
    </p>
  </div>
</template>

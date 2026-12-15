<script setup lang="ts">
// Where a sign-in that did not work lands (#174). The server sends the
// browser here with `?problem=<code>`; the page says what happened and what
// to do. Signing in itself happens at Kinmeet mail, not on this page.
const { t } = useI18n()
const route = useRoute()

const problems = [
  'two_step_required',
  'address_not_allowed',
  'no_role',
  'passkey_required',
  'expired',
  'refused',
  'unavailable',
] as const
const problem = computed(() => problems.find((code) => code === route.query.problem) ?? 'refused')

useHead({
  title: () => t('signIn.title'),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})
</script>

<template>
  <div class="statement-page">
    <h1>{{ t('signIn.title') }}</h1>
    <p>{{ t('signIn.lead') }}</p>
    <p role="status">{{ t(`signIn.problem.${problem}`) }}</p>
    <p>
      <a href="/api/auth/sign-in">{{ t('signIn.tryAgain') }}</a>
    </p>
  </div>
</template>

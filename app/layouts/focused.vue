<script setup lang="ts">
import { ROLE_PAGE } from '#shared/routes'

// The application's layout: the wordmark and a way out, nothing else to
// distract from the form (W2, W6). Cancel goes back to the role's page if
// that role is open, otherwise to the home page. The answers are held
// only by the form on the page, so once something is filled in, the form
// asks in a dialog before leaving (useLeaveWarning, #373). Once an
// application is sent there's nothing to cancel, so it becomes "Back to the
// roles" (#17, #308).
const { t } = useI18n()
const route = useRoute()
const sent = useFormSent()
const leaveTo = computed(() => {
  const slug = route.params.role
  // Only an open role's application is ever drawn in this layout, so its page exists (ADR-0020).
  return typeof slug === 'string' && ROLE_PAGE.test(`/roles/${slug}`) ? `/roles/${slug}` : '/'
})
</script>

<template>
  <div class="site site--public">
    <SkipLink />
    <header class="site-header">
      <SiteWordmark />
      <NuxtLink v-if="sent" to="/roles" class="site-header__leave">
        {{ t('apply.sent.back_to_roles') }}
      </NuxtLink>
      <NuxtLink v-else :to="leaveTo" class="site-header__leave">
        {{ t('site.leave') }}
      </NuxtLink>
    </header>
    <main id="main" class="site__main site__main--focused" tabindex="-1">
      <slot />
    </main>
  </div>
</template>

<script setup lang="ts">
import { findRole } from '#shared/forms/roles'

// The application's layout: the wordmark and a way out, nothing else to
// distract from the form (W2, W6). Leave goes back to the role's page if
// that role is published, otherwise to the home page. The answers are held
// only by the form on the page, so leaving empties them, as its label
// promises. Once an application is sent there's nothing to leave, so it
// becomes "Back to the roles" (#17, #308).
const { t } = useI18n()
const route = useRoute()
const sent = useFormSent()
const allowLeaving = useAllowLeaving()
const leaveTo = computed(() => {
  const slug = route.params.role
  const role = typeof slug === 'string' ? findRole(slug) : undefined
  return role?.published ? `/roles/${role.slug}` : '/'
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
      <!-- Its words already say the answers won't be kept, so it doesn't ask again (#216). -->
      <NuxtLink v-else :to="leaveTo" class="site-header__leave" @click="allowLeaving">
        {{ t('site.leave') }}
      </NuxtLink>
    </header>
    <main id="main" class="site__main site__main--focused" tabindex="-1">
      <slot />
    </main>
  </div>
</template>

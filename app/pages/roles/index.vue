<script setup lang="ts">
// The open roles list (plan 6.2, #301): the published roles, as on the home
// page, with each card linking to its role page. Its words are the home
// page's, so the two say the same thing.
const { t } = useI18n()

usePageHead({
  title: () => t('home.roles.title'),
  // Its own words, which make sense alone in a link preview (A24).
  description: () => t('roles_page.description'),
})
</script>

<template>
  <div class="home-roles roles-page">
    <h1>{{ t('home.roles.title') }}</h1>
    <p class="lede">{{ t('home.roles.lede') }}</p>
    <RoleList :heading-level="2" />
  </div>
</template>

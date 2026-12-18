<script setup lang="ts">
// Somewhere to go when a form can't take answers, because it is closed or full (B31): say hello,
// or the roles we're looking for. A page never links to itself, and a link shows only once its
// page is published.
import { hasPage } from '#shared/site-nav'

const { t } = useI18n()
const route = useRoute()
const links = computed(() =>
  [
    { path: '/say-hello', label: t('forms.fill.next_steps.say_hello') },
    { path: '/roles', label: t('forms.fill.next_steps.roles') },
  ].filter((link) => hasPage(link.path) && route.path !== link.path),
)
</script>

<template>
  <div v-if="links.length" class="forms-next-steps">
    <p>{{ t('forms.fill.next_steps.intro') }}</p>
    <ul role="list">
      <li v-for="link in links" :key="link.path">
        <NuxtLink :to="link.path">{{ link.label }}</NuxtLink>
      </li>
    </ul>
  </div>
</template>

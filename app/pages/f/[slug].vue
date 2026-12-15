<script setup lang="ts">
// A form built in the forms builder, at its own address (ADR-0011, #173). Say hello and the role
// applications have addresses of their own (phase 4), so their slugs move there instead, and a
// form is only ever at one address.
import { formHomes } from '#shared/routes'

const route = useRoute()
const slug = computed(() => String(route.params.slug))
const home = computed(() =>
  Object.hasOwn(formHomes, slug.value) ? formHomes[slug.value] : undefined,
)
if (home.value) await navigateTo({ path: home.value, query: route.query }, { redirectCode: 301 })
</script>

<template>
  <FormsPage v-if="!home" :key="slug" :slug="slug" />
</template>

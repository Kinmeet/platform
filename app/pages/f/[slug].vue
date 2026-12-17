<script setup lang="ts">
// A form built in the forms builder, at its own address (ADR-0011, #173). Say hello and the role
// applications have addresses of their own (phase 4), so their slugs move there instead, and a
// form is only ever at one address. Which slugs are open volunteer roles is in D1 (ADR-0020), so
// the page asks; a role that isn't open has no application to show at either address.
import { formHomes } from '#shared/routes'

const route = useRoute()
const slug = computed(() => String(route.params.slug).toLowerCase())
const fixedHome = Object.hasOwn(formHomes, slug.value) ? formHomes[slug.value] : undefined
const { data: role } = fixedHome
  ? { data: ref(null) }
  : await useFetch<{ ok: true }>(`/api/roles/${encodeURIComponent(slug.value)}`, {
      key: `roles:open:${slug.value}`,
    })
const home = computed(
  () => fixedHome ?? (role.value?.ok ? `/roles/${slug.value}/apply` : undefined),
)
if (home.value) await navigateTo({ path: home.value, query: route.query }, { redirectCode: 301 })
</script>

<template>
  <FormsPage v-if="!home" :key="slug" :slug="slug" />
</template>

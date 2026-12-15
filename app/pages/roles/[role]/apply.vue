<script setup lang="ts">
// A role's application (#15), drawn by the forms engine from the role's stored form (ADR-0011
// phase 4): the form's slug is the role's. Its pages, the endings that stop an application, the
// checks and the stages are in the builder. Only a published role has the page; any other answers
// 404. The route is a form page, so the spam check may load, but it loads only on the last page,
// once it's needed (#81).
definePageMeta({ layout: 'focused' })

const route = useRoute()
const role = requirePublishedRole(route.params.role)
</script>

<template>
  <FormsPage :slug="role.slug" indexed :spam-check-on-load="false" />
</template>

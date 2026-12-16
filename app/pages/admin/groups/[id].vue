<script setup lang="ts">
// One local group or team (#230, ADR-0016), open in the groups split view (#395), so it has an
// address of its own. The group's part sets the page title once it has loaded. Opening it is
// recorded in the audit log.
definePageMeta({ layout: 'admin' })
const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))
</script>

<template>
  <div class="admin-page admin-page--wide">
    <AdminGroupsWorkspace :selected-id="id" />
  </div>
</template>

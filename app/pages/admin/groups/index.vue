<script setup lang="ts">
// Local groups and teams (#230, ADR-0016), as one split view (#395). With nothing chosen, the
// right side asks which to open. Reading needs `people.read`; changes need `groups.manage`. Both
// are checked on the server.
definePageMeta({ layout: 'admin' })
const { t } = useI18n()
useHead({ title: () => t('admin.groups.title') })
</script>

<template>
  <div class="admin-page admin-page--wide">
    <AdminGroupsWorkspace />
  </div>
</template>

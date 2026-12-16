<script setup lang="ts">
// Local groups and teams (#230, ADR-0016), as one split view (#395): `/admin/groups` with nothing
// chosen, and `/admin/groups/<id>` with one open, so a group has an address of its own. One page
// with a fixed key, so moving between groups keeps the list (its scroll, search and focus) rather
// than building the page again (Robin, #409). A fixed key also means Nuxt skips `page:finish`
// between them, so the layout doesn't move focus: the workspace and the group do it themselves.
// Reading needs `people.read`; changes need `groups.manage`. Both are checked on the server, and
// opening a group is audited.
definePageMeta({ layout: 'admin', key: 'admin-groups' })
const { t } = useI18n()
const route = useRoute()
const id = computed(() => (route.params.id ? String(route.params.id) : undefined))
// The open group's part sets the title to its name once it has loaded.
useHead({ title: () => t('admin.groups.title') })
</script>

<template>
  <div class="admin-page admin-page--wide">
    <AdminGroupsWorkspace :selected-id="id" />
  </div>
</template>

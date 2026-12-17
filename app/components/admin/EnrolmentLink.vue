<script setup lang="ts">
// A one-time passkey enrolment link (#230, ADR-0016), shown once to the person who made it, to
// give out of band. It is never stored in the browser: leaving the page loses it, and a new link
// can be made on the person's page.
const props = defineProps<{ url: string; expiresAt: number }>()
const { t } = useI18n()
</script>

<template>
  <section class="space-y-3" aria-labelledby="enrolment-link">
    <h2 id="enrolment-link">{{ t('admin.people.link.heading') }}</h2>
    <UAlert color="warning" variant="subtle" :title="t('admin.people.link.once')" />
    <p>{{ t('admin.people.link.expires', { when: adminWhen(props.expiresAt) }) }}</p>
    <UFormField :label="t('admin.people.link.label')" name="enrolment-link">
      <UInput :model-value="props.url" readonly class="w-full" spellcheck="false" />
    </UFormField>
    <AdminCopyButton :value="props.url" :label="t('admin.people.link.copy')" />
  </section>
</template>

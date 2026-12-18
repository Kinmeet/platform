<script setup lang="ts">
// A one-time passkey enrolment link (#230, ADR-0016), shown once to the person who made it, to
// give out of band. It is never stored in the browser: leaving the page loses it, and a new link
// can be made on the person's page. The panel it sits in stays open while it shows, and only
// Done puts it away, so a stray Escape or click can't lose it (D25).
const props = defineProps<{ url: string; expiresAt: number }>()
const emit = defineEmits<{ done: [] }>()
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
    <div class="flex flex-wrap items-start gap-3">
      <AdminCopyButton :value="props.url" :label="t('admin.people.link.copy')" />
      <UButton
        size="sm"
        :label="t('admin.people.link.done')"
        aria-describedby="enrolment-link-done"
        @click="emit('done')"
      />
    </div>
    <p id="enrolment-link-done" class="text-sm text-muted">
      {{ t('admin.people.link.done_help') }}
    </p>
  </section>
</template>

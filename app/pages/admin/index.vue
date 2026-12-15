<script setup lang="ts">
// The admin home (#32): where a signed-in volunteer starts. Each area links from here; what a
// person may do in it is checked again on the server. Today that is the forms and their
// responses (ADR-0011), and the reviews waiting for this person; the ADR-0010 lists of messages and applications are gone, and their
// answers are with each form's responses.
const { t } = useI18n()

useHead({
  title: () => t('admin.title'),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
    <h1 class="text-2xl font-semibold">{{ t('admin.title') }}</h1>
    <ul class="space-y-2">
      <li>
        <NuxtLink to="/admin/forms" class="underline">{{ t('admin.forms_link') }}</NuxtLink>
        <p class="text-sm">{{ t('admin.forms_help') }}</p>
      </li>
      <li>
        <NuxtLink to="/admin/forms/reviews" class="underline">{{
          t('admin.reviews_link')
        }}</NuxtLink>
        <p class="text-sm">{{ t('admin.reviews_help') }}</p>
      </li>
    </ul>
  </div>
</template>

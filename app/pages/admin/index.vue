<script setup lang="ts">
// The admin home (#32): where a signed-in volunteer starts. Each area links from here; what a
// person may do in it is checked again on the server. Today that is the forms and their
// responses (ADR-0011), and, for the safeguarding lead and deputy only, what has been passed to
// safeguarding, with how many items nobody has opened yet (#93), and people and groups (#230). The admin layout sets noindex.
definePageMeta({ layout: 'admin' })
const { t } = useI18n()

useHead({ title: () => t('admin.title') })

const { data: me } = useFetch<{
  ok: true
  permissions: string[]
  safeguardingUnopened: number | 'unknown' | null
}>('/api/admin/me', { server: false, key: 'admin:me' })
// The link follows the permission, so a failed count never hides it (Ezra, #244).
// People and groups (#230): shown to the roles that can read them; the server checks again.
const peopleReader = computed(() => me.value?.permissions.includes('people.read') ?? false)
const lead = computed(() => me.value?.permissions.includes('safeguarding.read') ?? false)
const unopened = computed(() => me.value?.safeguardingUnopened ?? null)
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
    <h1 class="text-2xl font-semibold">{{ t('admin.title') }}</h1>
    <ul class="space-y-2">
      <li>
        <NuxtLink to="/admin/forms" class="underline">{{ t('admin.forms_link') }}</NuxtLink>
        <p class="text-sm">{{ t('admin.forms_help') }}</p>
      </li>
      <template v-if="peopleReader">
        <li>
          <NuxtLink to="/admin/people" class="underline">{{ t('admin.people_link') }}</NuxtLink>
          <p class="text-sm">{{ t('admin.people_help') }}</p>
        </li>
        <li>
          <NuxtLink to="/admin/groups" class="underline">{{ t('admin.groups_link') }}</NuxtLink>
          <p class="text-sm">{{ t('admin.groups_help') }}</p>
        </li>
      </template>
      <li>
        <NuxtLink to="/admin/passkey" class="underline">{{ t('admin.passkey_link') }}</NuxtLink>
        <p class="text-sm">{{ t('admin.passkey_help') }}</p>
      </li>
      <li v-if="lead">
        <NuxtLink to="/admin/safeguarding" class="underline">
          {{ t('admin.safeguarding_link') }}
        </NuxtLink>
        <UBadge
          v-if="unopened === 'unknown'"
          class="ms-2"
          color="neutral"
          variant="subtle"
          :label="t('admin.safeguarding_unknown')"
        />
        <UBadge
          v-else-if="typeof unopened === 'number' && unopened > 0"
          class="ms-2"
          color="warning"
          variant="subtle"
          :label="t('admin.safeguarding_waiting', { n: unopened })"
        />
        <p class="text-sm">{{ t('admin.safeguarding_help') }}</p>
      </li>
    </ul>
  </div>
</template>

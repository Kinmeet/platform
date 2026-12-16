<script setup lang="ts">
// The admin home (#32): where a signed-in volunteer starts. Each area links from here; what a
// person may do in it is checked again on the server. Today that is say hello messages
// and applications (#322), the reviews waiting for this person, and, for the safeguarding lead and
// deputy only, what has been passed to safeguarding, with how many items nobody has opened yet (#93),
// people and groups (#230), and, for whoever manages them, the apps that sign people in through
// the platform (#233). The admin layout sets noindex.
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
const directory = computed(() => me.value?.permissions.includes('directory.read') ?? false)
const unopened = computed(() => me.value?.safeguardingUnopened ?? null)
const managesApps = computed(() => me.value?.permissions.includes('apps.manage') ?? false)
// The volunteer roles the site lists (ADR-0020).
const volunteerRoles = computed(
  () => me.value?.permissions.includes('volunteer_roles.edit') ?? false,
)
// Say hello and applications read the forms list, which needs `forms.edit`, so their links follow
// it too, rather than ending at a refusal (Theo, #322). The central team's read-only say hello
// view is its own ticket (#325).
const forms = computed(() => me.value?.permissions.includes('forms.edit') ?? false)
// The reviews waiting for this person follow `submissions.read`, as their route does (#196).
const reviews = computed(() => me.value?.permissions.includes('submissions.read') ?? false)
const nothing = computed(
  () =>
    me.value !== undefined &&
    me.value !== null &&
    !forms.value &&
    !lead.value &&
    !reviews.value &&
    !peopleReader.value &&
    !managesApps.value &&
    !volunteerRoles.value &&
    !directory.value,
)
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
    <h1 class="text-2xl font-semibold">{{ t('admin.title') }}</h1>
    <ul class="space-y-2">
      <template v-if="forms">
        <li>
          <NuxtLink to="/admin/hello" class="underline">{{ t('admin.hello_link') }}</NuxtLink>
          <p class="text-sm">{{ t('admin.hello_help') }}</p>
        </li>
        <li>
          <NuxtLink to="/admin/applications" class="underline">
            {{ t('admin.applications_link') }}
          </NuxtLink>
          <p class="text-sm">{{ t('admin.applications_help') }}</p>
        </li>
      </template>
      <li v-if="reviews">
        <NuxtLink to="/admin/forms/reviews" class="underline">{{
          t('admin.reviews_link')
        }}</NuxtLink>
        <p class="text-sm">{{ t('admin.reviews_help') }}</p>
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
      <li v-if="volunteerRoles">
        <NuxtLink to="/admin/roles" class="underline">{{ t('admin.roles_link') }}</NuxtLink>
        <p class="text-sm">{{ t('admin.roles_help') }}</p>
      </li>
      <li v-if="directory">
        <NuxtLink to="/admin/directory" class="underline">{{ t('admin.directory_link') }}</NuxtLink>
        <p class="text-sm">{{ t('admin.directory_help') }}</p>
      </li>
      <li>
        <NuxtLink to="/admin/passkey" class="underline">{{ t('admin.passkey_link') }}</NuxtLink>
        <p class="text-sm">{{ t('admin.passkey_help') }}</p>
      </li>
      <li v-if="managesApps">
        <NuxtLink to="/admin/apps" class="underline">{{ t('admin.apps_link') }}</NuxtLink>
        <p class="text-sm">{{ t('admin.apps_help') }}</p>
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
    <p v-if="nothing">{{ t('admin.nothing_yet') }}</p>
  </div>
</template>

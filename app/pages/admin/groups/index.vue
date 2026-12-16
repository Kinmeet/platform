<script setup lang="ts">
// Local groups and teams (#230 part 2, ADR-0016), and creating one. Reading needs `people.read`;
// creating needs `groups.manage`. Both are checked on the server.
interface Group {
  id: string
  kind: 'local_group' | 'team'
  slug: string
  name: string
}

definePageMeta({ layout: 'admin' })
const { t } = useI18n()
useHead({ title: () => t('admin.groups.title') })

const { data, status, error, refresh } = useFetch<{ ok: true; groups: Group[] }>(
  '/api/admin/groups',
  { server: false, key: 'admin:groups' },
)
const { data: me } = useFetch<{ permissions: string[] }>('/api/admin/me', {
  server: false,
  key: 'admin:me',
})
const canManage = computed(() => me.value?.permissions.includes('groups.manage') ?? false)
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))

const kind = ref<'local_group' | 'team'>('local_group')
const name = ref('')
const slug = ref('')
const busy = ref(false)
const said = ref<{ ok: true; text: string } | { ok: false; code: string } | null>(null)
const kindItems = computed(() => [
  { value: 'local_group', label: t('admin.groups.kinds.local_group') },
  { value: 'team', label: t('admin.groups.kinds.team') },
])

async function create() {
  if (busy.value) return
  busy.value = true
  said.value = null
  try {
    await withPasskeyCheck(() =>
      $fetch('/api/admin/groups', {
        method: 'POST',
        body: { kind: kind.value, name: name.value, slug: slug.value },
        retry: 0,
      }),
    )
    said.value = { ok: true, text: t('admin.groups.created', { name: name.value.trim() }) }
    name.value = ''
    slug.value = ''
    await refresh()
  } catch (failure) {
    said.value = { ok: false, code: refusalOf(failure) ?? 'failed' }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="admin-page">
    <h1>{{ t('admin.groups.title') }}</h1>
    <p>{{ t('admin.groups.lead') }}</p>

    <section aria-labelledby="groups-list">
      <h2 id="groups-list">{{ t('admin.groups.title') }}</h2>
      <p v-if="status === 'pending' && !data" role="status">{{ t('admin.groups.loading') }}</p>
      <div v-else-if="refusal" role="alert">
        <AdminPeopleRefusal :code="refusal" />
      </div>
      <p v-else-if="(data?.groups.length ?? 0) === 0">{{ t('admin.groups.none') }}</p>
      <div v-else class="admin-table-scroll">
        <table class="forms-table">
          <caption class="sr-only">
            {{
              t('admin.groups.caption')
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ t('admin.groups.name') }}</th>
              <th scope="col">{{ t('admin.groups.kind_heading') }}</th>
              <th scope="col">{{ t('admin.groups.slug') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="group in data?.groups ?? []" :key="group.id">
              <td>
                <NuxtLink :to="`/admin/groups/${group.id}`">{{ group.name }}</NuxtLink>
              </td>
              <td>{{ t(`admin.groups.kinds.${group.kind}`) }}</td>
              <td>{{ group.slug }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="canManage" aria-labelledby="groups-new">
      <h2 id="groups-new">{{ t('admin.groups.new_heading') }}</h2>
      <ClientOnly>
        <form class="forms-new" novalidate @submit.prevent="create">
          <UFormField :label="t('admin.groups.kind')" name="kind">
            <URadioGroup v-model="kind" :items="kindItems" />
          </UFormField>
          <UFormField
            :label="t('admin.groups.name')"
            :help="t('admin.groups.name_help')"
            name="name"
            required
          >
            <UInput v-model="name" autocomplete="off" maxlength="80" class="w-full" />
          </UFormField>
          <UFormField
            :label="t('admin.groups.slug')"
            :help="t('admin.groups.slug_help')"
            name="slug"
            required
          >
            <UInput
              v-model.trim="slug"
              autocomplete="off"
              spellcheck="false"
              maxlength="40"
              class="w-full"
            />
          </UFormField>
          <div role="status" aria-live="polite">
            <UAlert v-if="said?.ok" color="success" variant="subtle" :title="said.text" />
            <AdminPeopleRefusal v-else-if="said" :code="said.code" />
          </div>
          <UButton
            type="submit"
            :loading="busy"
            :label="busy ? t('admin.groups.creating') : t('admin.groups.create')"
          />
        </form>
      </ClientOnly>
    </section>
  </div>
</template>

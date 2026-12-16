<script setup lang="ts">
// One local group or team (#230 part 2, ADR-0016): who is in it, who manages it, and the roles
// being in it gives. Adding or removing people needs `groups.manage`; for a team that gives
// roles, it is a role grant, so it also needs `roles.grant` and a passkey check. Opening it is
// recorded in the audit log.
interface Member {
  id: string
  callName: string
  status: string
  kind: 'managed' | 'own_email'
  role: 'member' | 'manager'
}
interface Group {
  id: string
  kind: 'local_group' | 'team'
  slug: string
  name: string
}

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))

const { data, status, error, refresh } = useFetch<{
  ok: true
  group: Group
  roles: string[]
  members: Member[]
}>(() => `/api/admin/groups/${encodeURIComponent(id.value)}`, {
  server: false,
  key: `admin:group:${id.value}`,
})
// The title reads the fetched data, so it comes after the fetch is declared (#384).
useHead({ title: () => data.value?.group.name ?? t('admin.groups.title') })
const { data: me } = useFetch<{ permissions: string[] }>('/api/admin/me', {
  server: false,
  key: 'admin:me',
})
const canManage = computed(() => me.value?.permissions.includes('groups.manage') ?? false)
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))

// The people who could be added: only fetched for someone who can add them.
const { data: everyone, execute: loadEveryone } = useFetch<{
  people: { id: string; callName: string; status: string }[]
}>('/api/admin/people', {
  server: false,
  key: 'admin:group:people',
  immediate: false,
})
watch(
  canManage,
  (yes) => {
    if (yes && !everyone.value) loadEveryone()
  },
  { immediate: true },
)
const candidates = computed(() => {
  const inGroup = new Set((data.value?.members ?? []).map((member) => member.id))
  return (everyone.value?.people ?? [])
    .filter((person) => person.status !== 'closed' && !inGroup.has(person.id))
    .map((person) => ({ value: person.id, label: person.callName }))
})

const busy = ref<string | null>(null)
const notice = useTemplateRef<HTMLElement>('notice')
const said = ref<{ ok: true; text: string } | { ok: false; code: string } | null>(null)
const personId = ref<string | undefined>(undefined)
const memberRole = ref<'member' | 'manager'>('member')
const roleItems = computed(() => [
  { value: 'member', label: t('admin.groups.member') },
  { value: 'manager', label: t('admin.groups.manager') },
])

async function send(name: string, path: string, body: Record<string, unknown>, done: string) {
  if (busy.value) return false
  busy.value = name
  said.value = null
  try {
    const url: string = `/api/admin/groups/${encodeURIComponent(id.value)}${path}`
    await withPasskeyCheck(() =>
      $fetch(url, {
        method: 'POST',
        body,
        retry: 0,
      }),
    )
    said.value = { ok: true, text: done }
    await refresh()
    return true
  } catch (failure) {
    said.value = { ok: false, code: refusalOf(failure) ?? 'failed' }
    return false
  } finally {
    busy.value = null
    // The button pressed may be gone (an ended role, a removed member, a section that closes),
    // so focus moves to what was said, and the next Tab carries on from there (Robin, #342).
    await nextTick()
    notice.value?.focus()
  }
}

async function add() {
  if (!personId.value) {
    said.value = { ok: false, code: 'invalid' }
    return
  }
  const label = candidates.value.find((item) => item.value === personId.value)?.label ?? ''
  const ok = await send(
    'add',
    '/members',
    { personId: personId.value, role: memberRole.value },
    t('admin.groups.added', { name: label }),
  )
  if (ok) personId.value = undefined
}

function remove(member: Member) {
  return send(
    `remove:${member.id}`,
    `/members/${member.id}/remove`,
    {},
    t('admin.groups.removed', { name: member.callName }),
  )
}

const rolesText = computed(() =>
  (data.value?.roles ?? []).map((role) => roleName(role, { t, te })).join(', '),
)
</script>

<template>
  <div class="admin-page">
    <p>
      <NuxtLink to="/admin/groups">{{ t('admin.groups.back') }}</NuxtLink>
    </p>
    <h1>{{ data?.group.name ?? t('admin.groups.title') }}</h1>

    <p v-if="status === 'pending' && !data" role="status">{{ t('admin.groups.loading') }}</p>
    <div v-else-if="refusal" role="alert">
      <AdminPeopleRefusal :code="refusal" />
    </div>
    <template v-else-if="data">
      <p>{{ t(`admin.groups.kinds.${data.group.kind}`) }} ({{ data.group.slug }})</p>
      <p v-if="data.roles.length > 0">{{ t('admin.groups.roles_given', { roles: rolesText }) }}</p>

      <div ref="notice" role="status" aria-live="polite" tabindex="-1">
        <UAlert v-if="said?.ok" color="success" variant="subtle" :title="said.text" />
        <AdminPeopleRefusal v-else-if="said" :code="said.code" />
      </div>

      <section aria-labelledby="group-members">
        <h2 id="group-members">{{ t('admin.groups.members_heading') }}</h2>
        <p v-if="data.members.length === 0">{{ t('admin.groups.no_members') }}</p>
        <ul v-else class="space-y-2">
          <li
            v-for="member in data.members"
            :key="member.id"
            class="flex flex-wrap items-center gap-3"
          >
            <NuxtLink :to="`/admin/people/${member.id}`">{{
              visibleText(member.callName)
            }}</NuxtLink>
            <span v-if="member.role === 'manager'">({{ t('admin.people.manager') }})</span>
            <UButton
              v-if="canManage"
              size="sm"
              variant="outline"
              color="error"
              :loading="busy === `remove:${member.id}`"
              :label="t('admin.groups.remove', { name: member.callName })"
              @click="remove(member)"
            />
          </li>
        </ul>
      </section>

      <section v-if="canManage" aria-labelledby="group-add">
        <h2 id="group-add">{{ t('admin.groups.add_heading') }}</h2>
        <p v-if="candidates.length === 0">{{ t('admin.groups.no_people') }}</p>
        <ClientOnly v-else>
          <form class="forms-new" novalidate @submit.prevent="add">
            <UFormField :label="t('admin.groups.person')" name="person" required>
              <USelect
                v-model="personId"
                :items="candidates"
                :placeholder="t('admin.groups.choose')"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('admin.groups.member_role')" name="memberRole">
              <URadioGroup v-model="memberRole" :items="roleItems" />
            </UFormField>
            <UButton type="submit" :loading="busy === 'add'" :label="t('admin.groups.add')" />
          </form>
        </ClientOnly>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
// One person (#230 part 2, ADR-0016): their account, roles and groups, and what can be done:
// give or end a role, make a new passkey link, suspend or reinstate, or close the account. The
// server checks each permission and records each action in the audit log; giving roles, making
// links, suspending and closing need a passkey check in the last five minutes.
import { boardApprovedRoles } from '#shared/auth/board-approval'
import { groupScopedRoles, managedOnly, p4Roles, type P4Role } from '#shared/privacy/roles'

interface RoleHeld {
  id: string
  role: string
  groupId: string | null
  approvalRef: string | null
}
interface Person {
  id: string
  kind: 'managed' | 'own_email'
  callName: string
  mailbox: string | null
  status: 'invited' | 'active' | 'suspended' | 'closed'
  createdAt: number
  lastSignInAt: number | null
  roles: RoleHeld[]
  groups: { groupId: string; role: 'member' | 'manager' }[]
}
interface Group {
  id: string
  kind: 'local_group' | 'team'
  name: string
}

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))

const { data, status, error, refresh } = useFetch<{
  ok: true
  person: Person
  passkey: boolean
  groups: Group[]
}>(() => `/api/admin/people/${encodeURIComponent(id.value)}`, {
  server: false,
  key: `admin:person:${id.value}`,
})
// The title reads the fetched data, so it comes after the fetch is declared (#384).
useHead({ title: () => data.value?.person.callName ?? t('admin.people.person.title') })
const { data: me } = useFetch<{ permissions: string[] }>('/api/admin/me', {
  server: false,
  key: 'admin:me',
})
const can = (permission: string) => me.value?.permissions.includes(permission) ?? false
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))
const person = computed(() => data.value?.person ?? null)
const groupName = computed(
  () => new Map((data.value?.groups ?? []).map((group) => [group.id, group.name])),
)
const localGroups = computed(() =>
  (data.value?.groups ?? []).filter((group) => group.kind === 'local_group'),
)

function roleText(held: RoleHeld) {
  const role = roleName(held.role, { t, te })
  const group = held.groupId ? groupName.value.get(held.groupId) : undefined
  return group ? t('admin.people.role_in_group', { role, group }) : role
}

// One action at a time; each is said in the live region, success or refusal.
const busy = ref<string | null>(null)
const notice = useTemplateRef<HTMLElement>('notice')
const said = ref<{ ok: true; text: string } | { ok: false; code: string } | null>(null)
const link = ref<{ url: string; expiresAt: number } | null>(null)

async function act(name: string, path: string, body: Record<string, unknown>, done: string) {
  if (busy.value) return
  busy.value = name
  said.value = null
  try {
    // Never retried: every action is recorded, and a link replaces the one before.
    // The one exception is after the passkey re-check (#377): the refusal did nothing, so
    // the second try is the first that counts.
    const reply = await withPasskeyCheck(() =>
      $fetch<{ ok: true; link?: { url: string; expiresAt: number } }>(
        `/api/admin/people/${encodeURIComponent(id.value)}${path}`,
        { method: 'POST', body, retry: 0 },
      ),
    )
    if (reply.link) link.value = reply.link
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

const role = ref<string | undefined>(undefined)
const scope = ref<string | undefined>(undefined)
const needsGroup = computed(() => (role.value ? groupScopedRoles.has(role.value as P4Role) : false))
const needsApproval = computed(() => (role.value ? boardApprovedRoles.has(role.value) : false))
const approvalRef = ref('')
const roleItems = computed(() =>
  // An own-email account may hold only the helper role (plan 5.4); the server refuses others.
  p4Roles
    .filter((value: P4Role) => person.value?.kind !== 'own_email' || !managedOnly(value))
    // A role that acts in one local group can't apply until there is a local group.
    .filter((value) => !groupScopedRoles.has(value) || localGroups.value.length > 0)
    .map((value) => ({ value: value as string, label: roleName(value, { t, te }) })),
)
const groupItems = computed(() =>
  localGroups.value.map((group) => ({ value: group.id, label: group.name })),
)

async function grant() {
  if (!role.value) {
    said.value = { ok: false, code: 'role_unknown' }
    return
  }
  if (needsGroup.value && !scope.value) {
    said.value = { ok: false, code: 'role_needs_scope' }
    return
  }
  const ok = await act(
    'grant',
    '/roles',
    {
      role: role.value,
      scopeGroupId: needsGroup.value ? (scope.value ?? null) : null,
      approvalRef: needsApproval.value ? approvalRef.value : null,
    },
    t('admin.people.person.granted'),
  )
  if (ok) {
    role.value = undefined
    scope.value = undefined
    approvalRef.value = ''
  }
}

const closeConfirmed = ref(false)
</script>

<template>
  <div class="admin-page">
    <p>
      <NuxtLink to="/admin/people">{{ t('admin.people.back') }}</NuxtLink>
    </p>
    <h1>{{ person ? visibleText(person.callName) : t('admin.people.person.title') }}</h1>

    <p v-if="status === 'pending' && !data" role="status">{{ t('admin.people.person.loading') }}</p>
    <div v-else-if="refusal" role="alert">
      <AdminPeopleRefusal :code="refusal" />
    </div>
    <template v-else-if="person">
      <div ref="notice" role="status" aria-live="polite" tabindex="-1">
        <UAlert v-if="said?.ok" color="success" variant="subtle" :title="said.text" />
        <AdminPeopleRefusal v-else-if="said" :code="said.code" />
      </div>

      <AdminEnrolmentLink v-if="link" :url="link.url" :expires-at="link.expiresAt" />

      <section aria-labelledby="person-facts">
        <h2 id="person-facts">{{ t('admin.people.person.facts') }}</h2>
        <dl class="forms-publish__facts">
          <dt>{{ t('admin.people.account') }}</dt>
          <dd>
            {{ t(`admin.people.kinds.${person.kind}`) }}
            <template v-if="person.mailbox">
              ({{ t('admin.people.managed_address', { mailbox: person.mailbox }) }})
            </template>
          </dd>
          <dt>{{ t('admin.people.status_heading') }}</dt>
          <dd>{{ t(`admin.people.statuses.${person.status}`) }}</dd>
          <dt>{{ t('admin.people.person.added_on') }}</dt>
          <dd>{{ adminWhen(person.createdAt) }}</dd>
          <dt>{{ t('admin.people.person.last_sign_in') }}</dt>
          <dd>
            {{
              person.lastSignInAt ? adminWhen(person.lastSignInAt) : t('admin.people.person.never')
            }}
          </dd>
          <template v-if="person.kind === 'managed'">
            <dt>{{ t('admin.people.person.passkey') }}</dt>
            <dd>
              {{
                data?.passkey
                  ? t('admin.people.person.has_passkey')
                  : t('admin.people.person.no_passkey')
              }}
            </dd>
          </template>
          <dt>{{ t('admin.people.groups_heading') }}</dt>
          <dd>
            <template v-if="person.groups.length === 0">{{ t('admin.people.no_groups') }}</template>
            <ul v-else>
              <li v-for="membership in person.groups" :key="membership.groupId">
                <NuxtLink :to="`/admin/groups/${membership.groupId}`">
                  {{ groupName.get(membership.groupId) ?? membership.groupId }}
                </NuxtLink>
                <template v-if="membership.role === 'manager'">
                  ({{ t('admin.people.manager') }})
                </template>
              </li>
            </ul>
          </dd>
        </dl>
      </section>

      <section aria-labelledby="person-roles">
        <h2 id="person-roles">{{ t('admin.people.roles_heading') }}</h2>
        <p>{{ t('admin.people.person.roles_lead') }}</p>
        <p v-if="person.roles.length === 0">{{ t('admin.people.no_roles') }}</p>
        <ul v-else class="space-y-2">
          <li v-for="held in person.roles" :key="held.id" class="flex flex-wrap items-center gap-3">
            <span>{{ roleText(held) }}</span>
            <span v-if="held.approvalRef" class="text-sm">
              {{ t('admin.people.person.approved', { ref: visibleText(held.approvalRef) }) }}
            </span>
            <UButton
              v-if="can('roles.grant')"
              size="sm"
              variant="outline"
              color="error"
              :loading="busy === `end:${held.id}`"
              :aria-label="`${t('admin.people.person.end_role')}: ${roleText(held)}`"
              :label="t('admin.people.person.end_role')"
              @click="
                act(
                  `end:${held.id}`,
                  `/roles/${held.id}/end`,
                  {},
                  t('admin.people.person.role_ended'),
                )
              "
            />
          </li>
        </ul>

        <ClientOnly v-if="can('roles.grant') && person.status !== 'closed' && roleItems.length > 0">
          <form class="forms-new" novalidate @submit.prevent="grant">
            <h3>{{ t('admin.people.person.grant_heading') }}</h3>
            <UFormField :label="t('admin.people.person.role')" name="role" required>
              <USelect
                v-model="role"
                :items="roleItems"
                :placeholder="t('admin.people.person.choose')"
                class="w-full"
              />
            </UFormField>
            <UFormField
              v-if="needsGroup"
              :label="t('admin.people.person.group')"
              :help="t('admin.people.person.group_help')"
              name="scope"
              required
            >
              <USelect
                v-model="scope"
                :items="groupItems"
                :placeholder="t('admin.people.person.choose')"
                class="w-full"
              />
            </UFormField>
            <UFormField
              v-if="needsApproval"
              :label="t('admin.people.person.approval')"
              :help="t('admin.people.person.approval_help')"
              name="approvalRef"
              required
            >
              <UInput v-model="approvalRef" autocomplete="off" maxlength="120" class="w-full" />
            </UFormField>
            <UButton
              type="submit"
              :loading="busy === 'grant'"
              :label="t('admin.people.person.grant')"
            />
          </form>
        </ClientOnly>
      </section>

      <section
        v-if="person.kind === 'managed' && can('passkeys.reset') && person.status !== 'closed'"
        aria-labelledby="person-link"
      >
        <h2 id="person-link">{{ t('admin.people.person.link_heading') }}</h2>
        <p>
          {{
            data?.passkey
              ? t('admin.people.person.link_lead_recovery')
              : t('admin.people.person.link_lead_first')
          }}
        </p>
        <UButton
          :loading="busy === 'link'"
          :label="
            busy === 'link' ? t('admin.people.person.making') : t('admin.people.person.make_link')
          "
          @click="act('link', '/enrolment-link', {}, t('admin.people.link.heading'))"
        />
      </section>

      <section
        v-if="person.status !== 'closed' && (can('people.suspend') || can('people.close'))"
        aria-labelledby="person-account"
      >
        <h2 id="person-account">{{ t('admin.people.person.account_heading') }}</h2>
        <template v-if="can('people.suspend')">
          <p>{{ t('admin.people.person.suspend_lead') }}</p>
          <UButton
            v-if="person.status === 'suspended'"
            :loading="busy === 'reinstate'"
            variant="outline"
            :label="t('admin.people.person.reinstate')"
            @click="act('reinstate', '/reinstate', {}, t('admin.people.person.reinstated'))"
          />
          <UButton
            v-else
            :loading="busy === 'suspend'"
            color="warning"
            :label="t('admin.people.person.suspend')"
            @click="act('suspend', '/suspend', {}, t('admin.people.person.suspended'))"
          />
        </template>
        <template v-if="can('people.close')">
          <p class="mt-4">{{ t('admin.people.person.close_lead') }}</p>
          <UCheckbox v-model="closeConfirmed" :label="t('admin.people.person.close_confirm')" />
          <UButton
            class="mt-2"
            color="error"
            :disabled="!closeConfirmed"
            :loading="busy === 'close'"
            :label="t('admin.people.person.close')"
            @click="act('close', '/close', {}, t('admin.people.person.closed'))"
          />
        </template>
      </section>
    </template>
  </div>
</template>

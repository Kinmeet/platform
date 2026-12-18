<script setup lang="ts">
// One person (#230 part 2, ADR-0016), in a slide-over above the people list (the founder's rule
// for the whole dashboard): their account, roles and groups, and what can be done: give or end a
// role, make a new passkey link, suspend or reinstate, or close the account. The server checks each
// permission and records each action in the audit log; giving roles, making links, suspending and
// closing need a passkey check in the last five minutes.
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
  status: PeopleStatus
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

const { t, te } = useI18n()
const route = useRoute()
const router = useRouter()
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
const { data: me } = useFetch<{ permissions: string[]; address?: string }>('/api/admin/me', {
  server: false,
  key: 'admin:me',
})
// The title reads the fetched data, so it comes after the fetch is declared (#384).
useHead({ title: () => data.value?.person.callName ?? t('admin.people.person.title') })

const can = (permission: string) => me.value?.permissions.includes(permission) ?? false
const domain = computed(() => me.value?.address?.split('@')[1] ?? 'kinmeet.org.uk')
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))
const person = computed(() => data.value?.person ?? null)
const groupName = computed(
  () => new Map((data.value?.groups ?? []).map((group) => [group.id, group.name])),
)
const localGroups = computed(() =>
  (data.value?.groups ?? []).filter((group) => group.kind === 'local_group'),
)
const address = computed(() =>
  person.value?.mailbox
    ? `${person.value.mailbox}@${domain.value}`
    : t('admin.people.kinds.own_email'),
)

// Closing the slide-over goes back to the list as it was left.
const open = ref(true)
function close() {
  open.value = false
  router.push({ path: '/admin/people', query: route.query })
}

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
    // The list behind shows the change too.
    refreshNuxtData('admin:people')
    return true
  } catch (failure) {
    said.value = { ok: false, code: refusalOf(failure) ?? 'failed' }
    return false
  } finally {
    busy.value = null
    // The button pressed may be gone (an ended role, a section that closes), so focus moves to
    // what was said, and the next Tab carries on from there (Robin, #342).
    await nextTick()
    notice.value?.focus()
  }
}

const granting = ref(false)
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
const grantButton = useTemplateRef<{ $el: HTMLElement }>('grantButton')
// A missing role or group is shown on its field, not in the notice at the top (Robin, #401).
const grantProblem = ref<'role_unknown' | 'role_needs_scope' | null>(null)
const grantFieldError = (code: 'role_unknown' | 'role_needs_scope') =>
  grantProblem.value === code ? peopleRefusal(code, { t, te }) : undefined
// A select's root element isn't its button, so the button is found by the id the field gives it.
const focusSelect = (id: string) => document.getElementById(id)?.focus()

async function startGranting() {
  granting.value = true
  await nextTick()
  focusSelect('grant-role')
}
function stopGranting() {
  granting.value = false
  grantProblem.value = null
  role.value = undefined
  scope.value = undefined
  approvalRef.value = ''
}
// Cancel removes the form, Cancel included, so focus goes back to the button that opened it.
async function cancelGranting() {
  stopGranting()
  await nextTick()
  grantButton.value?.$el.focus()
}

async function grant() {
  grantProblem.value = null
  if (!role.value) {
    grantProblem.value = 'role_unknown'
    focusSelect('grant-role')
    return
  }
  if (needsGroup.value && !scope.value) {
    grantProblem.value = 'role_needs_scope'
    focusSelect('grant-scope')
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
  if (ok) stopGranting()
}

// Closing can't be undone, so it asks first, in a dialog that says what is lost.
const confirmingClose = ref(false)
const closeConfirmed = ref(false)
watch(confirmingClose, (value) => {
  if (!value) closeConfirmed.value = false
})
// The dialog closes first and only then is the account closed, so focus can go to what was said
// once the dialog has given focus back (Robin, #342).
let closeAfterDialog = false
function closeAccount() {
  closeAfterDialog = true
  confirmingClose.value = false
}
function afterDialog() {
  if (!closeAfterDialog) return
  closeAfterDialog = false
  act('close', '/close', {}, t('admin.people.person.closed'))
}

// Ending a role and suspending act at once for everyone affected, so each asks first in a small
// dialog that says what happens, with the safe choice focused (D26). As with closing, the dialog
// closes first and only then does the action run, so focus can go to what was said. What was
// asked stays until the dialog has gone, so its words don't change while it fades (Theo, #434).
type Asked = { kind: 'end'; held: RoleHeld } | { kind: 'suspend' }
const asking = ref<Asked | null>(null)
const askOpen = ref(false)
const askTrigger = (asked: Asked) =>
  asked.kind === 'end' ? `person-end-${asked.held.id}` : 'person-suspend'
function ask(asked: Asked) {
  asking.value = asked
  askOpen.value = true
}
const askName = computed(() => (person.value ? visibleText(person.value.callName) : ''))
let askAfterDialog: (() => void) | null = null
function confirmAsked() {
  const was = asking.value
  if (!was) return
  askAfterDialog =
    was.kind === 'end'
      ? () =>
          act(
            `end:${was.held.id}`,
            `/roles/${was.held.id}/end`,
            {},
            t('admin.people.person.role_ended'),
          )
      : () => act('suspend', '/suspend', {}, t('admin.people.person.suspended'))
  askOpen.value = false
}
// Once the dialog has gone: the action runs and its notice takes focus, or, kept as it was, focus
// goes back to the button that asked.
function afterAsk() {
  const then = askAfterDialog
  const asked = asking.value
  askAfterDialog = null
  asking.value = null
  if (then) then()
  else if (asked) document.getElementById(askTrigger(asked))?.focus()
}
// The page decides where focus goes once the dialog has gone, in `afterAsk`.
const keepFocus = (event: Event) => event.preventDefault()
// The safe choice takes focus when the dialog opens, so a stray Enter changes nothing.
function focusKeep(event: Event) {
  event.preventDefault()
  document.getElementById('person-ask-keep')?.focus()
}

// While a new passkey link is on screen the panel stays open: Escape, a click outside or the
// close button would lose the link for good, so only Done puts it away (D25).
const showingLink = computed(() => link.value !== null)
// Done puts the link away, so the notice that it is ready goes too, and focus goes back to the
// button that made it rather than to a notice about a link no longer there (Robin, #434).
async function linkDone() {
  link.value = null
  said.value = null
  await nextTick()
  document.getElementById('person-make-link')?.focus()
}
</script>

<template>
  <USlideover
    :open="open"
    side="right"
    :title="person ? visibleText(person.callName) : t('admin.people.person.title')"
    :dismissible="!showingLink"
    :close="!showingLink"
    :ui="{
      content: 'max-w-xl bg-(--colour-cream)',
      body: 'person-panel flex flex-col gap-6',
      title:
        'font-(family-name:--font-display) text-2xl leading-tight font-semibold text-(--colour-heading) pe-10',
    }"
    @update:open="(value: boolean) => !value && !showingLink && close()"
  >
    <template #description>
      <span v-if="person" class="flex flex-wrap items-center gap-2">
        <UBadge
          variant="subtle"
          :color="peopleStatusColour[person.status]"
          :label="t(`admin.people.statuses.${person.status}`)"
        />
        <span class="text-muted">{{ address }}</span>
      </span>
      <span v-else class="sr-only">{{ t('admin.people.person.title') }}</span>
    </template>

    <template #body>
      <p v-if="isLoading(status, data)" role="status">
        {{ t('admin.people.person.loading') }}
      </p>
      <div v-else-if="refusal" role="alert">
        <AdminPeopleRefusal :code="refusal" :retry="refresh" />
      </div>
      <template v-else-if="person">
        <div
          v-if="
            person.status !== 'closed' &&
            (can('roles.grant') || (person.kind === 'managed' && can('passkeys.reset')))
          "
          class="flex flex-wrap gap-3"
        >
          <UButton
            v-if="
              person.kind === 'managed' && can('passkeys.reset') && person.status !== 'suspended'
            "
            id="person-make-link"
            size="sm"
            variant="outline"
            icon="i-lucide-key-round"
            :loading="busy === 'link'"
            :label="
              busy === 'link' ? t('admin.people.person.making') : t('admin.people.person.make_link')
            "
            aria-describedby="person-link-help"
            @click="act('link', '/enrolment-link', {}, t('admin.people.link.made'))"
          />
          <UButton
            v-if="can('roles.grant') && roleItems.length > 0 && !granting"
            ref="grantButton"
            size="sm"
            variant="outline"
            icon="i-lucide-plus"
            :label="t('admin.people.person.grant_heading')"
            @click="startGranting"
          />
        </div>

        <!-- Said before the link is made, as making one stops any earlier link working (D27). -->
        <p
          v-if="
            person.status !== 'closed' &&
            person.kind === 'managed' &&
            can('passkeys.reset') &&
            person.status !== 'suspended'
          "
          id="person-link-help"
          class="-mt-3 text-sm text-muted"
        >
          {{
            data?.passkey
              ? t('admin.people.person.make_link_help_passkey')
              : t('admin.people.person.make_link_help')
          }}
        </p>

        <div
          ref="notice"
          :class="{ '-mb-6': !said }"
          role="status"
          aria-live="polite"
          tabindex="-1"
        >
          <UAlert v-if="said?.ok" color="success" variant="subtle" :title="said.text" />
          <AdminPeopleRefusal v-else-if="said" :code="said.code" />
        </div>

        <AdminEnrolmentLink
          v-if="link"
          :url="link.url"
          :expires-at="link.expiresAt"
          @done="linkDone"
        />

        <section aria-labelledby="person-facts">
          <h3 id="person-facts" class="sr-only">{{ t('admin.people.person.facts') }}</h3>
          <dl class="person-facts">
            <div>
              <dt>{{ t('admin.people.account') }}</dt>
              <dd>{{ t(`admin.people.kinds.${person.kind}`) }}</dd>
            </div>
            <div v-if="person.kind === 'managed'">
              <dt>{{ t('admin.people.person.passkey') }}</dt>
              <dd>
                {{
                  data?.passkey
                    ? t('admin.people.person.has_passkey')
                    : t('admin.people.person.no_passkey')
                }}
              </dd>
            </div>
            <div>
              <dt>{{ t('admin.people.person.added_on') }}</dt>
              <dd>{{ adminDay(person.createdAt) }}</dd>
            </div>
            <div>
              <dt>{{ t('admin.people.person.last_sign_in') }}</dt>
              <dd>
                {{
                  person.lastSignInAt
                    ? adminWhen(person.lastSignInAt)
                    : t('admin.people.person.never')
                }}
              </dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby="person-roles">
          <h3 id="person-roles">{{ t('admin.people.roles_heading') }}</h3>
          <p class="text-muted">{{ t('admin.people.person.roles_lead') }}</p>
          <p v-if="person.roles.length === 0" class="person-empty">
            {{ t('admin.people.person.no_roles_yet') }}
          </p>
          <ul v-else class="person-rows">
            <li v-for="held in person.roles" :key="held.id">
              <div>
                <strong>{{ roleText(held) }}</strong>
                <span v-if="held.approvalRef" class="block text-muted">
                  {{ t('admin.people.person.approved', { ref: visibleText(held.approvalRef) }) }}
                </span>
              </div>
              <UButton
                v-if="can('roles.grant')"
                :id="`person-end-${held.id}`"
                size="sm"
                variant="outline"
                color="error"
                :loading="busy === `end:${held.id}`"
                :aria-label="t('admin.people.person.end_role_named', { role: roleText(held) })"
                :label="t('admin.people.person.end_role')"
                @click="ask({ kind: 'end', held })"
              />
            </li>
          </ul>

          <form
            v-if="granting && can('roles.grant') && person.status !== 'closed'"
            class="person-grant"
            novalidate
            @submit.prevent="grant"
          >
            <h4>{{ t('admin.people.person.grant_heading') }}</h4>
            <UFormField
              :label="t('admin.people.person.role')"
              :error="grantFieldError('role_unknown')"
              name="role"
              required
            >
              <USelect
                id="grant-role"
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
              :error="grantFieldError('role_needs_scope')"
              name="scope"
              required
            >
              <USelect
                id="grant-scope"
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
            <p class="text-muted">{{ t('admin.people.person.passkey_note') }}</p>
            <div class="flex flex-wrap gap-3">
              <UButton
                type="submit"
                size="sm"
                :loading="busy === 'grant'"
                :label="t('admin.people.person.grant')"
              />
              <UButton
                size="sm"
                variant="outline"
                :label="t('admin.people.person.cancel')"
                @click="cancelGranting"
              />
            </div>
          </form>
        </section>

        <section aria-labelledby="person-groups">
          <h3 id="person-groups">{{ t('admin.people.person.groups_heading') }}</h3>
          <p v-if="person.groups.length === 0" class="text-muted">
            {{ t('admin.people.person.no_groups_yet') }}
          </p>
          <ul v-else class="person-rows">
            <li v-for="membership in person.groups" :key="membership.groupId">
              <NuxtLink :to="`/admin/groups/${membership.groupId}`">
                {{ groupName.get(membership.groupId) ?? membership.groupId }}
              </NuxtLink>
              <UBadge
                v-if="membership.role === 'manager'"
                variant="outline"
                color="neutral"
                :label="t('admin.people.person.manager_badge')"
              />
            </li>
          </ul>
        </section>

        <section
          v-if="person.status !== 'closed' && (can('people.suspend') || can('people.close'))"
          class="person-careful"
          aria-labelledby="person-account"
        >
          <h3 id="person-account">{{ t('admin.people.person.account_heading') }}</h3>
          <template v-if="can('people.suspend')">
            <p>{{ t('admin.people.person.suspend_lead') }}</p>
            <UButton
              v-if="person.status === 'suspended'"
              size="sm"
              variant="outline"
              :loading="busy === 'reinstate'"
              :label="t('admin.people.person.reinstate')"
              @click="act('reinstate', '/reinstate', {}, t('admin.people.person.reinstated'))"
            />
            <UButton
              v-else
              id="person-suspend"
              size="sm"
              variant="outline"
              :loading="busy === 'suspend'"
              :label="t('admin.people.person.suspend')"
              @click="ask({ kind: 'suspend' })"
            />
          </template>
          <template v-if="can('people.close')">
            <p :class="{ 'person-careful__close': can('people.suspend') }">
              {{ t('admin.people.person.close_short') }}
            </p>
            <UButton
              size="sm"
              color="error"
              :loading="busy === 'close'"
              :label="t('admin.people.person.close_open')"
              @click="confirmingClose = true"
            />
          </template>
        </section>
      </template>

      <UModal
        v-model:open="askOpen"
        :title="
          asking?.kind === 'end'
            ? t('admin.people.person.end_title', { role: roleText(asking.held), name: askName })
            : t('admin.people.person.suspend_title', { name: askName })
        "
        :description="
          asking?.kind === 'end'
            ? t('admin.people.person.end_lead')
            : t('admin.people.person.suspend_check')
        "
        :content="{ onOpenAutoFocus: focusKeep, onCloseAutoFocus: keepFocus }"
        :ui="{
          content: 'bg-(--colour-cream)',
          footer: 'flex flex-wrap gap-3',
          title:
            'font-(family-name:--font-display) text-2xl leading-tight font-semibold text-(--colour-heading) pe-10',
        }"
        @after:leave="afterAsk"
      >
        <template #footer>
          <UButton
            color="error"
            :label="
              asking?.kind === 'end'
                ? t('admin.people.person.end_yes')
                : t('admin.people.person.suspend_yes')
            "
            @click="confirmAsked"
          />
          <UButton
            id="person-ask-keep"
            variant="outline"
            :label="
              asking?.kind === 'end'
                ? t('admin.people.person.end_keep')
                : t('admin.people.person.suspend_keep')
            "
            @click="askOpen = false"
          />
        </template>
      </UModal>

      <UModal
        v-model:open="confirmingClose"
        :title="
          t('admin.people.person.close_title', { name: person ? visibleText(person.callName) : '' })
        "
        :description="t('admin.people.person.close_lead')"
        :ui="{
          content: 'bg-(--colour-cream)',
          footer: 'flex flex-wrap gap-3',
          title:
            'font-(family-name:--font-display) text-2xl leading-tight font-semibold text-(--colour-heading) pe-10',
        }"
        @after:leave="afterDialog"
      >
        <template #body>
          <UCheckbox v-model="closeConfirmed" :label="t('admin.people.person.close_confirm')" />
        </template>
        <template #footer>
          <UButton
            color="error"
            :disabled="!closeConfirmed"
            :label="t('admin.people.person.close')"
            @click="closeAccount"
          />
          <UButton
            variant="outline"
            :label="t('admin.people.person.keep')"
            @click="confirmingClose = false"
          />
        </template>
      </UModal>
    </template>
  </USlideover>
</template>

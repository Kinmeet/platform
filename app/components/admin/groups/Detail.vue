<script setup lang="ts">
// One local group or team, in the right of the groups page (#395, design C1): its name, where it
// sits, what being in it gives, and its people, managers first. Every change says what it did
// and can be undone. Changes need `groups.manage`; for a team that gives roles they are role
// grants, so the server also asks for `roles.grant` and a passkey check. Opening a group is
// recorded in the audit log.
import type { DropdownMenuItem } from '@nuxt/ui'
import type { GroupDetail, GroupMember, GroupOverview } from '~/utils/groups-admin'

const props = defineProps<{ id: string; groups: GroupOverview[]; canManage: boolean }>()
const { t, te } = useI18n()
const route = useRoute()

const { data, status, error, refresh } = useFetch<GroupDetail>(
  () => `/api/admin/groups/${encodeURIComponent(props.id)}`,
  // Keyed by the open group, so another group's data never shows while this one loads (Theo, #409).
  { server: false, key: () => `admin:group:${props.id}` },
)
useHead({ title: () => data.value?.group.name ?? t('admin.groups.title') })
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))
const group = computed(() => data.value?.group)
const rolesText = computed(() =>
  (data.value?.roles ?? []).map((role) => roleName(role, { t, te })).join(', '),
)

// What was said after a change, and how to undo it. Focus moves here after each change, since
// the control used may be gone (Robin, #342).
const notice = useTemplateRef<HTMLElement>('notice')
const root = useTemplateRef<HTMLElement>('root')
/** Moves focus to the first element in this part that matches `selector`, once it is drawn. */
async function focusOn(selector: string) {
  await nextTick()
  root.value?.querySelector<HTMLElement>(selector)?.focus()
}
const said = ref<{ ok: true; text: string } | { ok: false; code: string } | null>(null)
const undoLast = ref<(() => Promise<void>) | null>(null)
const busy = ref<string | null>(null)

async function post(path: string, body: Record<string, unknown> = {}) {
  // Typed as a plain string, so $fetch doesn't narrow it to the GET route of the same name.
  const url: string = `/api/admin/groups/${encodeURIComponent(props.id)}${path}`
  // A change that needs a fresh passkey asks for it in the page's modal, then runs once more.
  await withPasskeyCheck(() =>
    $fetch(url, {
      method: 'POST',
      body,
      retry: 0,
    }),
  )
}

/**
 * Runs one change, then says what happened, offers `undo`, and reloads the group and list. Focus
 * then goes to the notice, since the control used may be gone, or to `focusAfter` if given.
 */
async function change(
  key: string,
  run: () => Promise<void>,
  done: string,
  undo: (() => Promise<void>) | null = null,
  focusAfter: string | null = null,
) {
  if (busy.value) return false
  busy.value = key
  said.value = null
  undoLast.value = null
  let ok = false
  try {
    await run()
    said.value = { ok: true, text: done }
    undoLast.value = undo
    ok = true
  } catch (failure) {
    said.value = { ok: false, code: refusalOf(failure) ?? 'failed' }
  } finally {
    busy.value = null
    await Promise.all([refresh(), refreshNuxtData('admin:groups')])
    if (focusAfter) await focusOn(focusAfter)
    else {
      await nextTick()
      notice.value?.focus()
    }
  }
  return ok
}

async function undo() {
  const run = undoLast.value
  if (!run) return
  await change('undo', run, t('admin.groups.undone'))
}

// Reset what belongs to the last group when another opens.
watch(
  () => props.id,
  () => {
    focusWhenLoaded = true
    said.value = null
    undoLast.value = null
    editing.value = false
    nesting.value = false
    adding.value = route.query.new === '1'
    addRole.value = route.query.new === '1' ? 'manager' : 'member'
    selecting.value = false
    checked.value = []
    asking.value = null
    bulkAsking.value = false
    takeCreatedRefusal()
  },
)

// Renaming, in place. The short name never changes.
const editing = ref(false)
const newName = ref('')
async function startRename() {
  newName.value = group.value?.name ?? ''
  editing.value = true
  await focusOn('#groups-new-name')
  root.value?.querySelector<HTMLInputElement>('#groups-new-name')?.select()
}
function stopRename() {
  editing.value = false
  return focusOn('#groups-rename-start')
}
async function saveRename() {
  const before = group.value?.name ?? ''
  const name = newName.value.trim()
  if (!name || name === before) {
    await stopRename()
    return
  }
  const ok = await change(
    'rename',
    () => post('/rename', { name }),
    t('admin.groups.renamed', { name }),
    () => post('/rename', { name: before }),
  )
  if (ok) editing.value = false
}

// Where it sits: put it inside a team, or take it out.
const nesting = ref(false)
const parentId = ref<string | undefined>(undefined)
const teamChoices = computed(() => {
  const inside = new Set((data.value?.parents ?? []).map((parent) => parent.id))
  return props.groups
    .filter((other) => other.kind === 'team' && other.id !== props.id && !inside.has(other.id))
    .map((other) => ({ value: other.id, label: other.name }))
})
async function startNesting() {
  nesting.value = true
  await focusOn('#groups-choose-team')
}
function stopNesting() {
  nesting.value = false
  return focusOn('#groups-nest-start')
}
async function nest() {
  const chosen = parentId.value
  if (!chosen) return
  const name = teamChoices.value.find((choice) => choice.value === chosen)?.label ?? ''
  const ok = await change(
    'nest',
    () => post('/parents', { parentId: chosen }),
    t('admin.groups.nested', { group: group.value?.name ?? '', team: name }),
    () => post(`/parents/${chosen}/remove`),
  )
  if (ok) {
    nesting.value = false
    parentId.value = undefined
  }
}
function unnest(parent: { id: string; name: string }) {
  return change(
    `unnest:${parent.id}`,
    () => post(`/parents/${parent.id}/remove`),
    t('admin.groups.unnested', { group: group.value?.name ?? '', team: parent.name }),
    () => post('/parents', { parentId: parent.id }),
  )
}

// People, managers first.
const members = computed(() => data.value?.members ?? [])
const managers = computed(() => members.value.filter((member) => member.role === 'manager'))
const others = computed(() => members.value.filter((member) => member.role !== 'manager'))
const blocks = computed(() =>
  [
    {
      key: 'managers',
      title: t('admin.groups.managers', { count: managers.value.length }),
      rows: managers.value,
    },
    {
      key: 'members',
      title: t('admin.groups.members', { count: others.value.length }),
      rows: others.value,
    },
  ].filter((block) => block.rows.length > 0 || block.key === 'managers'),
)

function setRole(member: GroupMember, role: 'member' | 'manager') {
  const name = visibleText(member.callName)
  return change(
    `role:${member.id}`,
    () => post('/members', { personId: member.id, role }),
    role === 'manager'
      ? t('admin.groups.now_manager', { name, group: group.value?.name ?? '' })
      : t('admin.groups.now_member', { name }),
    () => post('/members', { personId: member.id, role: member.role }),
  )
}
const asking = ref<string | null>(null)
// Asking moves focus to Keep, the safe choice; keeping goes back to that person's menu button.
function ask(member: GroupMember) {
  asking.value = member.id
  return focusOn(`[data-keep="${member.id}"]`)
}
function keep(member: GroupMember) {
  asking.value = null
  return focusOn(`[data-actions="${member.id}"]`)
}
function remove(member: GroupMember) {
  asking.value = null
  return change(
    `remove:${member.id}`,
    () => post(`/members/${member.id}/remove`),
    t('admin.groups.removed_from', {
      name: visibleText(member.callName),
      group: group.value?.name ?? '',
    }),
    () => post('/members', { personId: member.id, role: member.role }),
  )
}
// The menu hands focus back to its button when it closes, unless Remove was chosen: then the
// question takes it.
function keepFocusWhenAsking(event: Event) {
  if (asking.value) event.preventDefault()
}
function menuFor(member: GroupMember): DropdownMenuItem[][] {
  const manager = member.role === 'manager'
  return [
    [
      {
        label: manager ? t('admin.groups.make_member') : t('admin.groups.make_manager'),
        icon: manager ? 'i-lucide-user' : 'i-lucide-star',
        onSelect: () => setRole(member, manager ? 'member' : 'manager'),
      },
      {
        label: t('admin.groups.open_person'),
        icon: 'i-lucide-arrow-up-right',
        to: `/admin/people/${member.id}`,
      },
    ],
    [
      {
        label: t('admin.groups.remove_from', { group: group.value?.name ?? '' }),
        icon: 'i-lucide-user-minus',
        color: 'error',
        onSelect: () => ask(member),
      },
    ],
  ]
}

// Several at once.
const selecting = ref(false)
const checked = ref<string[]>([])
function toggleSelecting() {
  selecting.value = !selecting.value
  checked.value = []
}
function toggle(id: string, on: boolean | 'indeterminate') {
  checked.value = on === true ? [...checked.value, id] : checked.value.filter((x) => x !== id)
}
const chosen = computed(() => members.value.filter((member) => checked.value.includes(member.id)))
const chosenText = computed(() =>
  chosen.value.length === 1
    ? visibleText(chosen.value[0]!.callName)
    : t('admin.groups.people_count', { count: chosen.value.length }),
)
const bulkAsking = ref(false)
function bulkAsk() {
  bulkAsking.value = true
  return focusOn('[data-keep="bulk"]')
}
function bulkKeep() {
  bulkAsking.value = false
  return focusOn('[data-bulk-remove]')
}
async function bulk(kind: 'manager' | 'member' | 'remove') {
  const list = [...chosen.value]
  const text = chosenText.value
  bulkAsking.value = false
  const ok = await change(
    `bulk:${kind}`,
    async () => {
      for (const member of list) {
        if (kind === 'remove') await post(`/members/${member.id}/remove`)
        else if (member.role !== kind) await post('/members', { personId: member.id, role: kind })
      }
    },
    t(`admin.groups.bulk_done.${kind}`, { who: text, group: group.value?.name ?? '' }, list.length),
    async () => {
      for (const member of list) await post('/members', { personId: member.id, role: member.role })
    },
  )
  if (ok) checked.value = []
}

// Adding people: find them, choose how they join, add.
const adding = ref(route.query.new === '1')
const addRole = ref<'member' | 'manager'>(route.query.new === '1' ? 'manager' : 'member')
const find = ref('')
// How many match, said only when the search changes, so it doesn't talk over the notice after
// someone is added (Robin, #409).
const matchText = ref('')
// The people list is fetched (and audited) only when someone opens the add box.
const { data: everyone, execute: loadEveryone } = useFetch<{
  people: { id: string; callName: string; status: string }[]
}>('/api/admin/people', { server: false, key: 'admin:group:people', immediate: false })
// Only when the box can show, so nobody's list is read (and audited) for nothing (Ezra, #409).
watch(
  () => adding.value && props.canManage && data.value?.approvalRequired === false,
  (open) => {
    if (open && !everyone.value) loadEveryone()
  },
  { immediate: true },
)
const candidates = computed(() => {
  const inGroup = new Set(members.value.map((member) => member.id))
  const words = find.value.trim().toLocaleLowerCase('en-GB')
  return (everyone.value?.people ?? [])
    .filter(
      (person) =>
        person.status !== 'closed' &&
        !inGroup.has(person.id) &&
        (!words || person.callName.toLocaleLowerCase('en-GB').includes(words)),
    )
    .sort((a, b) => a.callName.localeCompare(b.callName, 'en-GB'))
    .slice(0, 8)
})
watch([find, everyone], async () => {
  await nextTick()
  matchText.value =
    find.value.trim() && everyone.value
      ? t('admin.groups.can_add_count', { count: candidates.value.length })
      : ''
})
function add(person: { id: string; callName: string }) {
  const role = addRole.value
  return change(
    `add:${person.id}`,
    () => post('/members', { personId: person.id, role }),
    t(`admin.groups.added_as.${role}`, { name: visibleText(person.callName) }),
    () => post(`/members/${person.id}/remove`),
    // Stay in Find someone, so several can be added in a row; the notice is still announced.
    '#groups-find',
  )
}
const roleChoices = computed(() =>
  (['member', 'manager'] as const).map((value) => ({
    value,
    label: t(`admin.groups.${value}`),
  })),
)
// When a group opens, focus moves to its name, or to Find someone when it has just been made,
// since the link that opened it may be hidden on a phone (Robin, #409). Not on a first page load,
// where the page's own heading takes focus as usual.
const created = useState<string | null>('admin:groups:created-refusal', () => null)
let focusWhenLoaded = !useNuxtApp().isHydrating
// A group that can't be opened: its refusal takes focus instead.
watch(refusal, async (code) => {
  if (!code || !focusWhenLoaded) return
  focusWhenLoaded = false
  await focusOn('[data-refusal]')
})
watch(
  [() => props.id, () => data.value?.group.id],
  async ([id, loaded]) => {
    if (!focusWhenLoaded || id !== loaded) return
    focusWhenLoaded = false
    // A refusal carried over from making it comes first; then Find someone, if the box shows.
    if (said.value && !said.value.ok) {
      await nextTick()
      notice.value?.focus()
      return
    }
    await focusOn(adding.value ? '#groups-find' : '#groups-title')
    if (!root.value?.contains(document.activeElement)) await focusOn('#groups-title')
  },
  { immediate: true },
)
// A team that refused the new group, when it was made with one (Robin, #409).
function takeCreatedRefusal() {
  if (!created.value) return
  said.value = { ok: false, code: created.value }
  created.value = null
}
takeCreatedRefusal()
</script>

<template>
  <div ref="root" class="groups-detail">
    <p v-if="isLoading(status, data)" role="status" class="groups-detail__pad">
      {{ t('admin.groups.loading_one') }}
    </p>
    <div v-else-if="refusal" class="groups-detail__pad flex flex-col gap-3">
      <!-- The way back on a phone, where the list is hidden while a group is open (Robin, #409). -->
      <NuxtLink to="/admin/groups" class="groups-detail__back">
        <UIcon name="i-lucide-chevron-left" class="size-4" aria-hidden="true" />
        {{ t('admin.groups.all') }}
      </NuxtLink>
      <div role="alert" tabindex="-1" data-refusal>
        <AdminPeopleRefusal :code="refusal" :retry="refresh" />
      </div>
    </div>
    <template v-else-if="data && group">
      <header class="groups-detail__head">
        <NuxtLink to="/admin/groups" class="groups-detail__back">
          <UIcon name="i-lucide-chevron-left" class="size-4" aria-hidden="true" />
          {{ t('admin.groups.all') }}
        </NuxtLink>
        <div v-if="!editing" class="flex items-center gap-2">
          <h2 id="groups-title" class="groups-detail__title" tabindex="-1">{{ group.name }}</h2>
          <UButton
            v-if="props.canManage"
            id="groups-rename-start"
            icon="i-lucide-pencil"
            variant="ghost"
            color="neutral"
            :aria-label="t('admin.groups.rename', { name: group.name })"
            @click="startRename"
          />
        </div>
        <form v-else class="groups-rename" novalidate @submit.prevent="saveRename">
          <UFormField
            :label="t('admin.groups.name')"
            :help="t('admin.groups.rename_help', { slug: group.slug })"
            name="name"
          >
            <div class="flex flex-wrap gap-2">
              <UInput
                id="groups-new-name"
                v-model="newName"
                maxlength="80"
                autocomplete="off"
                class="min-w-56 flex-1"
                @keydown.esc.prevent="stopRename"
              />
              <UButton type="submit" :loading="busy === 'rename'" :label="t('admin.groups.save')" />
              <UButton
                variant="ghost"
                color="neutral"
                :label="t('admin.groups.cancel')"
                @click="stopRename"
              />
            </div>
          </UFormField>
        </form>
        <p class="flex flex-wrap items-center gap-2">
          <span
            class="groups-badge"
            :class="{ 'groups-badge--green': group.kind === 'local_group' }"
          >
            <UIcon
              :name="group.kind === 'team' ? 'i-lucide-users' : 'i-lucide-map-pin'"
              class="size-4"
              aria-hidden="true"
            />
            {{ t(`admin.groups.kinds.${group.kind}`) }}
          </span>
          <span class="text-sm text-muted">{{ group.slug }}</span>
        </p>
      </header>

      <div
        ref="notice"
        class="groups-detail__notice"
        role="status"
        aria-live="polite"
        tabindex="-1"
      >
        <UAlert
          v-if="said?.ok"
          color="success"
          variant="subtle"
          icon="i-lucide-check"
          :title="said.text"
          :actions="
            undoLast
              ? [
                  {
                    label: t('admin.groups.undo'),
                    icon: 'i-lucide-undo-2',
                    color: 'neutral',
                    variant: 'outline',
                    loading: busy === 'undo',
                    onClick: undo,
                  },
                ]
              : []
          "
          orientation="horizontal"
        />
        <AdminPeopleRefusal v-else-if="said" :code="said.code" />
      </div>

      <dl class="groups-facts">
        <div class="groups-fact">
          <dt>{{ t('admin.groups.sits_inside') }}</dt>
          <dd>
            <span v-for="parent in data.parents" :key="parent.id" class="groups-pchip">
              <NuxtLink :to="`/admin/groups/${parent.id}`">{{ parent.name }}</NuxtLink>
              <button
                v-if="props.canManage"
                type="button"
                class="groups-pchip__x"
                :aria-label="t('admin.groups.take_out', { team: parent.name })"
                :disabled="busy !== null"
                @click="unnest(parent)"
              >
                <UIcon name="i-lucide-x" class="size-4" aria-hidden="true" />
              </button>
            </span>
            <span v-if="data.parents.length === 0" class="text-muted">{{
              t('admin.groups.nothing')
            }}</span>
            <template v-if="props.canManage && teamChoices.length">
              <UButton
                v-if="!nesting"
                id="groups-nest-start"
                variant="ghost"
                icon="i-lucide-plus"
                size="sm"
                :label="t('admin.groups.put_inside')"
                @click="startNesting"
              />
              <form
                v-else
                class="flex flex-wrap items-center gap-2"
                novalidate
                @submit.prevent="nest"
              >
                <USelect
                  id="groups-choose-team"
                  v-model="parentId"
                  :items="teamChoices"
                  :placeholder="t('admin.groups.choose_team')"
                  :aria-label="t('admin.groups.choose_team')"
                  class="min-w-56"
                />
                <UButton
                  type="submit"
                  size="sm"
                  :loading="busy === 'nest'"
                  :label="t('admin.groups.put_inside_short')"
                />
                <UButton
                  size="sm"
                  variant="ghost"
                  color="neutral"
                  :label="t('admin.groups.cancel')"
                  @click="stopNesting"
                />
              </form>
            </template>
          </dd>
        </div>
        <div class="groups-fact">
          <dt>{{ t('admin.groups.gives') }}</dt>
          <dd>
            <template v-if="data.roles.length">
              <span class="groups-badge groups-badge--line">
                <UIcon name="i-lucide-award" class="size-4" aria-hidden="true" />
                {{ rolesText }}
              </span>
              <span class="text-sm text-muted">{{
                t('admin.groups.gives_who', { roles: rolesText })
              }}</span>
            </template>
            <span v-else class="text-muted">{{ t('admin.groups.gives_nothing') }}</span>
          </dd>
        </div>
        <div v-if="group.kind === 'team'" class="groups-fact">
          <dt>{{ t('admin.groups.inside_it') }}</dt>
          <dd>
            <NuxtLink
              v-for="child in data.subgroups"
              :key="child.id"
              :to="`/admin/groups/${child.id}`"
            >
              {{ child.name }}
            </NuxtLink>
            <span v-if="data.subgroups.length === 0" class="text-muted">{{
              t('admin.groups.none_inside')
            }}</span>
          </dd>
        </div>
      </dl>

      <section class="groups-people" aria-labelledby="groups-people-h">
        <div class="groups-people__head">
          <h3 id="groups-people-h">
            {{ t('admin.groups.people') }}
            <span class="groups-people__count" aria-hidden="true">{{ members.length }}</span>
            <span class="sr-only">{{
              t('admin.groups.people_count', { count: members.length })
            }}</span>
          </h3>
          <div class="ms-auto flex flex-wrap gap-2">
            <UButton
              v-if="props.canManage && members.length > 1"
              variant="ghost"
              :label="selecting ? t('admin.groups.done') : t('admin.groups.select_several')"
              @click="toggleSelecting"
            />
            <UButton
              v-if="props.canManage && !data.approvalRequired"
              variant="outline"
              color="neutral"
              icon="i-lucide-plus"
              :aria-expanded="adding"
              aria-controls="groups-add"
              :label="t('admin.groups.add_people')"
              @click="adding = !adding"
            />
          </div>
        </div>

        <UAlert
          v-if="props.canManage && data.approvalRequired"
          class="groups-people__pad"
          color="neutral"
          variant="outline"
          icon="i-lucide-info"
          :title="t('admin.groups.approval_needed')"
        />

        <div
          v-if="props.canManage && adding && !data.approvalRequired"
          id="groups-add"
          class="groups-add"
        >
          <div class="flex flex-wrap items-end gap-4">
            <UFormField :label="t('admin.groups.find')" name="find" class="min-w-56 flex-1">
              <UInput
                id="groups-find"
                v-model="find"
                type="search"
                icon="i-lucide-search"
                autocomplete="off"
                :placeholder="t('admin.groups.find_placeholder')"
                class="w-full"
              />
            </UFormField>
            <div>
              <p id="groups-add-as" class="groups-add__label">{{ t('admin.groups.add_as') }}</p>
              <div class="groups-seg" role="group" aria-labelledby="groups-add-as">
                <button
                  v-for="choice in roleChoices"
                  :key="choice.value"
                  type="button"
                  :aria-pressed="addRole === choice.value"
                  @click="addRole = choice.value"
                >
                  {{ choice.label }}
                </button>
              </div>
            </div>
          </div>
          <p class="sr-only" role="status">
            {{ matchText }}
          </p>
          <ul
            v-if="candidates.length"
            class="groups-add__people"
            :aria-label="t('admin.groups.can_add')"
          >
            <li v-for="person in candidates" :key="person.id">
              <button
                type="button"
                class="groups-sugg"
                :disabled="busy !== null"
                @click="add(person)"
              >
                <span class="groups-avatar groups-avatar--small" aria-hidden="true">{{
                  initialsOf(person.callName)
                }}</span>
                <span class="sr-only">{{
                  t('admin.groups.add_person', { name: visibleText(person.callName) })
                }}</span>
                <span aria-hidden="true">{{ visibleText(person.callName) }}</span>
                <UIcon name="i-lucide-plus" class="size-4" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <p v-else-if="everyone" class="text-sm text-muted">
            {{ t('admin.groups.nobody_to_add') }}
          </p>
          <p v-if="data.roles.length" class="groups-add__key">
            <UIcon name="i-lucide-key-round" class="size-4 shrink-0" aria-hidden="true" />
            {{ t('admin.groups.passkey_note', { roles: rolesText }) }}
          </p>
        </div>

        <div
          v-if="selecting && chosen.length"
          class="groups-bulk"
          role="group"
          :aria-label="t('admin.groups.chosen')"
        >
          <template v-if="!bulkAsking">
            <strong class="flex-1">{{ t('admin.groups.selected', { who: chosenText }) }}</strong>
            <UButton
              color="neutral"
              variant="outline"
              :label="t('admin.groups.make_managers')"
              @click="bulk('manager')"
            />
            <UButton
              color="neutral"
              variant="outline"
              :label="t('admin.groups.make_members')"
              @click="bulk('member')"
            />
            <UButton
              color="error"
              variant="outline"
              :label="t('admin.groups.remove_short')"
              data-bulk-remove
              @click="bulkAsk"
            />
          </template>
          <template v-else>
            <strong class="flex-1">{{
              t('admin.groups.remove_ask', { name: chosenText, group: group.name })
            }}</strong>
            <UButton
              color="error"
              :loading="busy === 'bulk:remove'"
              :label="t('admin.groups.remove_them')"
              @click="bulk('remove')"
            />
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('admin.groups.keep')"
              data-keep="bulk"
              @click="bulkKeep"
            />
          </template>
        </div>

        <p v-if="members.length === 0" class="groups-people__pad text-muted">
          {{ t('admin.groups.no_members_yet') }}
        </p>
        <template v-for="block in members.length ? blocks : []" :key="block.key">
          <h4 class="groups-people__sub">{{ block.title }}</h4>
          <p v-if="block.rows.length === 0" class="groups-warn">
            <UIcon name="i-lucide-triangle-alert" class="size-4 shrink-0" aria-hidden="true" />
            {{ t('admin.groups.no_manager_help') }}
          </p>
          <ul v-else class="groups-people__list">
            <li
              v-for="member in block.rows"
              :key="member.id"
              class="groups-person"
              :class="{ 'groups-person--asking': asking === member.id }"
            >
              <template v-if="asking === member.id">
                <span class="flex-1">
                  {{
                    t('admin.groups.remove_ask', {
                      name: visibleText(member.callName),
                      group: group.name,
                    })
                  }}
                  <template v-if="data.roles.length">{{
                    t('admin.groups.remove_roles', { roles: rolesText })
                  }}</template>
                </span>
                <UButton
                  color="error"
                  size="sm"
                  :loading="busy === `remove:${member.id}`"
                  :label="t('admin.groups.remove_short')"
                  @click="remove(member)"
                />
                <UButton
                  size="sm"
                  variant="ghost"
                  color="neutral"
                  :label="t('admin.groups.keep')"
                  :data-keep="member.id"
                  @click="keep(member)"
                />
              </template>
              <template v-else>
                <UCheckbox
                  v-if="selecting"
                  :model-value="checked.includes(member.id)"
                  :aria-label="t('admin.groups.select', { name: visibleText(member.callName) })"
                  @update:model-value="toggle(member.id, $event)"
                />
                <span
                  class="groups-avatar"
                  :class="{ 'groups-avatar--manager': member.role === 'manager' }"
                  aria-hidden="true"
                  >{{ initialsOf(member.callName) }}</span
                >
                <NuxtLink :to="`/admin/people/${member.id}`" class="groups-person__name">{{
                  visibleText(member.callName)
                }}</NuxtLink>
                <span v-if="member.status === 'invited'" class="groups-badge">{{
                  t('admin.people.statuses.invited')
                }}</span>
                <span
                  v-else-if="member.status === 'suspended'"
                  class="groups-badge groups-badge--warn"
                  >{{ t('admin.people.statuses.suspended') }}</span
                >
                <!-- Not modal: a modal menu hides the rest of the page with aria-hidden while focus
                     can still reach it, which screen readers trip over (axe aria-hidden-focus). -->
                <UDropdownMenu
                  v-if="props.canManage"
                  :items="menuFor(member)"
                  :content="{ align: 'end', onCloseAutoFocus: keepFocusWhenAsking }"
                  :modal="false"
                >
                  <UButton
                    icon="i-lucide-ellipsis"
                    variant="ghost"
                    color="neutral"
                    :loading="busy === `role:${member.id}`"
                    :data-actions="member.id"
                    :aria-label="
                      t('admin.groups.actions_for', { name: visibleText(member.callName) })
                    "
                  />
                </UDropdownMenu>
              </template>
            </li>
          </ul>
        </template>
      </section>
    </template>
  </div>
</template>

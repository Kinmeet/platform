<script setup lang="ts">
// One app's details, in a slide-over like every other detail view in the admin (the founder,
// 16 December 2026). Tabs for the overview, redirect URIs, access and the secret. Edits to the
// redirect URIs and access are kept as a draft until "Save changes"; switching the app on or off,
// replacing the secret and removing it happen straight away. Every write needs a passkey check in
// the last few minutes: the server asks, and `withPasskeyCheck` opens the modal and tries again,
// so the draft is never lost to it.
import { MAX_REDIRECT_URIS } from '#shared/identity/redirect-uris'
import { p4Roles, type P4Role } from '#shared/privacy/roles'

type Tab = 'overview' | 'redirects' | 'access' | 'secret'
interface Change {
  action: string
  at: number
}

const props = defineProps<{
  app: AdminApp | null
  groups: AppGroupChoice[]
  issuer: string
  /** Something to say as the details open, such as that the app was just registered. */
  notice?: string | null
}>()
const open = defineModel<boolean>('open', { required: true })
const tab = defineModel<Tab>('tab', { default: 'overview' })
const fresh = defineModel<FreshSecret | null>('fresh', { default: null })
const emit = defineEmits<{ changed: []; removed: [name: string]; closed: [] }>()

const { t, te } = useI18n()
const uid = useId()

const TAB_TRIGGER =
  'border-0 bg-transparent data-[state=active]:bg-primary data-[state=active]:text-inverted'

// The draft: reset whenever a different app is opened.
const redirects = ref<string[]>([])
const roles = ref<P4Role[]>([])
const groupIds = ref<string[]>([])
const newUri = ref('')
const uriProblem = ref<string | null>(null)
const removing = ref(false)
const discarding = ref(false)
const secretAck = ref(false)
const busy = ref<string | null>(null)
const said = ref<{ text: string; problem: boolean } | null>(null)
const changes = ref<Change[] | null>(null)
const changesFailed = ref(false)

function resetDraft() {
  redirects.value = [...(props.app?.redirectUris ?? [])]
  roles.value = p4Roles.filter((role) => props.app?.allowedRoles.includes(role))
  groupIds.value = [...(props.app?.allowedGroups ?? [])]
  newUri.value = ''
  uriProblem.value = null
  discarding.value = false
}

watch(
  () => props.app?.id,
  (id, before) => {
    if (id === before) return
    resetDraft()
    removing.value = false
    secretAck.value = false
    said.value = props.notice ? { text: props.notice, problem: false } : null
    void loadChanges()
  },
  { immediate: true },
)

const redirectsDirty = computed(
  () => !!props.app && !sameValues(redirects.value, props.app.redirectUris),
)
const accessDirty = computed(
  () =>
    !!props.app &&
    (!sameValues(roles.value, props.app.allowedRoles) ||
      !sameValues(groupIds.value, props.app.allowedGroups)),
)
const dirty = computed(() => redirectsDirty.value || accessDirty.value)

// Closing with unsaved edits asks first rather than dropping them.
const shown = computed({
  get: () => open.value,
  set: (value: boolean) => {
    if (!value && dirty.value) {
      discarding.value = true
      void focusFirst(`${uid}-keep`)
      return
    }
    open.value = value
  },
})
// Keep editing, Undo and Save take away the button that was pressed, so focus goes back to the
// tab being edited rather than to the top of the slide-over.
const tabsRoot = useTemplateRef<HTMLElement>('tabsRoot')
async function focusActiveTab() {
  await nextTick()
  tabsRoot.value?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus()
}
function keepEditing() {
  discarding.value = false
  void focusActiveTab()
}
function undo() {
  resetDraft()
  void focusActiveTab()
}

// Opened with a secret to copy, the "won't be shown again" warning is heard first. Closed, focus
// goes back to whatever opened it, which only the page knows.
const content = {
  onOpenAutoFocus(event: Event) {
    if (!freshSecret.value && !said.value) return
    event.preventDefault()
    void focusFirst(freshSecret.value ? `${uid}-secret-once` : `${uid}-said`)
  },
  onCloseAutoFocus(event: Event) {
    event.preventDefault()
    emit('closed')
  },
}

function discard() {
  resetDraft()
  open.value = false
}

const tabs = computed(() => [
  { value: 'overview', slot: 'overview' as const, label: t('admin.apps.tabs.overview') },
  {
    value: 'redirects',
    slot: 'redirects' as const,
    label: t('admin.apps.tabs.redirects'),
    dirty: redirectsDirty.value,
  },
  {
    value: 'access',
    slot: 'access' as const,
    label: t('admin.apps.tabs.access'),
    dirty: accessDirty.value,
  },
  { value: 'secret', slot: 'secret' as const, label: t('admin.apps.tabs.secret') },
])

const roleItems = computed(() =>
  p4Roles.map((role) => ({ value: role, label: t(`forms.builder.roles.${role}`) })),
)
const groupItems = computed(() =>
  props.groups.map((group) => ({ value: group.id, label: visibleText(group.name) })),
)
const groupName = (id: string) => props.groups.find((group) => group.id === id)?.name ?? id

function whoText(roleList: readonly string[], groupList: readonly string[]) {
  if (roleList.length === 0 && groupList.length === 0) return t('admin.apps.everyone')
  return [
    ...roleList.map((role) => t(`forms.builder.roles.${role}`)),
    ...groupList.map((id) => visibleText(groupName(id))),
  ].join(', ')
}
const whoNow = computed(() => whoText(roles.value, groupIds.value))
const whoSaved = computed(() =>
  props.app ? whoText(props.app.allowedRoles, props.app.allowedGroups) : '',
)

const freshSecret = computed(() =>
  props.app && fresh.value?.appId === props.app.id ? fresh.value.secret : null,
)

function refusalText(failure: unknown) {
  const code = refusalOf(failure) ?? 'failed'
  if (code === 'step_up_required') return t('admin.apps.step_up')
  if (code === 'signed_out') return t('passkey.problem.signed_out')
  return te(`admin.apps.refusals.${code}`)
    ? t(`admin.apps.refusals.${code}`)
    : t('admin.apps.refusals.failed')
}

const path = (part: string) => `/api/admin/apps/${encodeURIComponent(props.app?.id ?? '')}/${part}`

async function act(name: string, run: () => Promise<string | null>) {
  if (busy.value || !props.app) return
  busy.value = name
  said.value = null
  try {
    const text = await run()
    if (text) said.value = { text, problem: false }
  } catch (failure) {
    said.value = { text: refusalText(failure), problem: true }
  } finally {
    busy.value = null
  }
}

async function loadChanges() {
  changes.value = null
  changesFailed.value = false
  if (!props.app) return
  const id = props.app.id
  try {
    const got = await $fetch<{ ok: true; changes: Change[] }>(path('changes'), { retry: 0 })
    if (props.app?.id === id) changes.value = got.changes
  } catch {
    if (props.app?.id === id) changesFailed.value = true
  }
}

const whenFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/London',
})
const when = (seconds: number) => whenFormat.format(new Date(seconds * 1000))
const changeText = (action: string) =>
  te(`admin.apps.actions.${action}`) ? t(`admin.apps.actions.${action}`) : action

function switchApp(on: boolean) {
  const name = visibleText(props.app?.name ?? '')
  return act('switch', async () => {
    await withPasskeyCheck(() => $fetch(path('switch'), { method: 'POST', retry: 0, body: { on } }))
    emit('changed')
    void loadChanges()
    return on ? t('admin.apps.switched_on', { name }) : t('admin.apps.switched_off', { name })
  })
}

function addUri() {
  const uri = newUri.value.trim()
  const problem = redirectProblem(uri, redirects.value)
  uriProblem.value = problem ? t(`admin.apps.redirect_errors.${problem}`) : null
  // Back in the field either way: to hear what is wrong, or to add the next one.
  void focusFirst(`${uid}-uri`)
  if (problem) return
  redirects.value.push(uri)
  newUri.value = ''
}
function removeUri(uri: string) {
  if (redirects.value.length <= 1) return
  redirects.value = redirects.value.filter((item) => item !== uri)
}

async function save() {
  // Two writes. If the first lands and the second is refused, the page still has to learn about
  // the first, so the saved part stops showing as unsaved and Undo can't bring the old list back.
  let saved = false
  await act('save', async () => {
    if (redirectsDirty.value) {
      await withPasskeyCheck(() =>
        $fetch(path('redirects'), {
          method: 'POST',
          retry: 0,
          body: { redirectUris: redirects.value },
        }),
      )
      saved = true
    }
    if (accessDirty.value) {
      await withPasskeyCheck(() =>
        $fetch(path('access'), {
          method: 'POST',
          retry: 0,
          body: { allowedRoles: roles.value, allowedGroups: groupIds.value },
        }),
      )
      saved = true
    }
    return t('admin.apps.saved')
  })
  if (saved) {
    emit('changed')
    void loadChanges()
  }
  await focusActiveTab()
}

function rotate() {
  return act('rotate', async () => {
    const made = await withPasskeyCheck(() =>
      $fetch<{ ok: true; clientSecret: string }>(path('rotate'), { method: 'POST', retry: 0 }),
    )
    if (props.app) fresh.value = { appId: props.app.id, secret: made.clientSecret }
    secretAck.value = false
    emit('changed')
    void loadChanges()
    return t('admin.apps.rotated')
  })
}
function secretDone() {
  fresh.value = null
  secretAck.value = false
}

async function askRemove() {
  removing.value = true
  await focusFirst(`${uid}-remove-check`)
}
async function cancelRemove() {
  removing.value = false
  await focusFirst(`${uid}-remove`)
}
function remove() {
  const name = visibleText(props.app?.name ?? '')
  return act('remove', async () => {
    await withPasskeyCheck(() => $fetch(path('remove'), { method: 'POST', retry: 0 }))
    if (fresh.value?.appId === props.app?.id) fresh.value = null
    removing.value = false
    open.value = false
    emit('removed', name)
    return null
  })
}
</script>

<template>
  <USlideover
    v-model:open="shown"
    :content="content"
    side="right"
    :title="app ? visibleText(app.name) : ''"
    :description="
      app
        ? app.confidential
          ? t('admin.apps.kind_confidential')
          : t('admin.apps.kind_public')
        : ''
    "
    :ui="{ content: 'sm:max-w-xl', title: 'text-2xl!', body: 'space-y-4' }"
  >
    <template #body>
      <template v-if="app">
        <div :id="`${uid}-said`" role="status" aria-live="polite" tabindex="-1">
          <UAlert
            v-if="said"
            :color="said.problem ? 'error' : 'success'"
            variant="subtle"
            :title="said.text"
          />
        </div>

        <USwitch
          :model-value="!app.disabled"
          :loading="busy === 'switch'"
          :disabled="busy !== null"
          :label="app.disabled ? t('admin.apps.switch_off') : t('admin.apps.switch_on')"
          @update:model-value="switchApp"
        />

        <div ref="tabsRoot">
          <UTabs
            v-model="tab"
            :items="tabs"
            :unmount-on-hide="false"
            :ui="{ trigger: TAB_TRIGGER, list: 'flex-wrap' }"
          >
            <template #trailing="{ item }">
              <span v-if="item.dirty" class="size-2 rounded-full bg-warning" aria-hidden="true" />
              <span v-if="item.dirty" class="sr-only">{{ t('admin.apps.unsaved_dot') }}</span>
            </template>

            <template #overview>
              <div class="space-y-6 pt-2">
                <dl class="space-y-3">
                  <div>
                    <dt class="text-sm font-medium">{{ t('admin.apps.client_id') }}</dt>
                    <dd>
                      <AdminAppsCopy :value="app.clientId" :what="t('admin.apps.client_id')" />
                    </dd>
                  </div>
                  <div>
                    <dt class="text-sm font-medium">{{ t('admin.apps.issuer') }}</dt>
                    <dd><AdminAppsCopy :value="issuer" :what="t('admin.apps.issuer')" /></dd>
                  </div>
                  <div>
                    <dt class="text-sm font-medium">{{ t('admin.apps.secret') }}</dt>
                    <dd class="text-sm">
                      <code v-if="app.secretPrefix">{{
                        t('admin.apps.secret_starts', { prefix: app.secretPrefix })
                      }}</code>
                      <template v-else>{{ t('admin.apps.secret_none') }}</template>
                    </dd>
                  </div>
                </dl>

                <section :aria-labelledby="`${uid}-access`" class="space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <h3 :id="`${uid}-access`" class="text-sm font-medium">
                      {{ t('admin.apps.access_heading') }}
                    </h3>
                    <UButton
                      variant="link"
                      size="sm"
                      :label="t('admin.apps.change')"
                      :aria-describedby="`${uid}-access`"
                      @click="tab = 'access'"
                    />
                  </div>
                  <p class="text-sm">{{ whoSaved }}</p>
                </section>

                <section :aria-labelledby="`${uid}-redirects`" class="space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <h3 :id="`${uid}-redirects`" class="text-sm font-medium">
                      {{ t('admin.apps.redirects_heading') }}
                    </h3>
                    <UButton
                      variant="link"
                      size="sm"
                      :label="t('admin.apps.change')"
                      :aria-describedby="`${uid}-redirects`"
                      @click="tab = 'redirects'"
                    />
                  </div>
                  <ul class="list-none ps-0 space-y-1 text-sm">
                    <li v-for="uri in app.redirectUris" :key="uri">
                      <code class="break-all">{{ uri }}</code>
                    </li>
                  </ul>
                </section>

                <section :aria-labelledby="`${uid}-changes`" class="space-y-2">
                  <h3 :id="`${uid}-changes`" class="text-sm font-medium">
                    {{ t('admin.apps.changes') }}
                  </h3>
                  <p v-if="changesFailed" class="text-sm text-muted">
                    {{ t('admin.apps.changes_failed') }}
                  </p>
                  <USkeleton v-else-if="changes === null" class="h-12 w-full" />
                  <p v-else-if="changes.length === 0" class="text-sm text-muted">
                    {{ t('admin.apps.changes_none') }}
                  </p>
                  <ul v-else class="list-none ps-0 divide-y divide-default text-sm">
                    <li
                      v-for="(change, index) in changes"
                      :key="`${change.at}-${index}`"
                      class="flex justify-between gap-4 py-1.5"
                    >
                      <span>{{ changeText(change.action) }}</span>
                      <span class="text-muted tabular-nums">{{ when(change.at) }}</span>
                    </li>
                  </ul>
                </section>

                <section
                  :aria-labelledby="`${uid}-remove-heading`"
                  class="space-y-2 rounded-md border border-error/40 p-4"
                >
                  <h3 :id="`${uid}-remove-heading`" class="text-sm font-medium">
                    {{ t('admin.apps.remove_heading') }}
                  </h3>
                  <p class="text-sm text-muted">{{ t('admin.apps.remove_help') }}</p>
                  <UButton
                    v-if="!removing"
                    :id="`${uid}-remove`"
                    color="error"
                    variant="outline"
                    :disabled="busy !== null"
                    :label="t('admin.apps.remove')"
                    @click="askRemove"
                  />
                  <div
                    v-else
                    role="group"
                    :aria-labelledby="`${uid}-remove-check`"
                    class="space-y-2"
                  >
                    <p :id="`${uid}-remove-check`" tabindex="-1" class="font-medium">
                      {{ t('admin.apps.remove_warning', { name: visibleText(app.name) }) }}
                    </p>
                    <p class="flex flex-wrap gap-2">
                      <UButton
                        color="error"
                        :loading="busy === 'remove'"
                        :disabled="busy !== null"
                        :label="t('admin.apps.remove_confirm')"
                        @click="remove"
                      />
                      <UButton
                        color="neutral"
                        variant="outline"
                        :label="t('admin.apps.cancel')"
                        @click="cancelRemove"
                      />
                    </p>
                  </div>
                </section>
              </div>
            </template>

            <template #redirects>
              <div class="space-y-4 pt-2">
                <p class="text-sm text-muted">{{ t('admin.apps.redirects_help') }}</p>
                <ul class="list-none ps-0 divide-y divide-default rounded-md border border-default">
                  <li
                    v-for="uri in redirects"
                    :key="uri"
                    class="flex items-center gap-2 px-3 py-2 text-sm"
                  >
                    <code class="min-w-0 flex-1 break-all">{{ uri }}</code>
                    <UBadge
                      v-if="!app.redirectUris.includes(uri)"
                      color="warning"
                      variant="subtle"
                      size="sm"
                      :label="t('admin.apps.redirect_is_new')"
                    />
                    <UButton
                      color="neutral"
                      variant="ghost"
                      size="sm"
                      icon="i-lucide-x"
                      :disabled="redirects.length <= 1"
                      :aria-label="t('admin.apps.redirect_remove', { uri })"
                      @click="removeUri(uri)"
                    />
                  </li>
                </ul>
                <p v-if="redirects.length <= 1" class="text-sm text-muted">
                  {{ t('admin.apps.redirect_errors.last') }}
                </p>
                <form class="flex items-start gap-2" novalidate @submit.prevent="addUri">
                  <UFormField
                    :label="t('admin.apps.redirect_new')"
                    :error="uriProblem ?? undefined"
                    name="redirect-new"
                    class="flex-1"
                  >
                    <UInput
                      :id="`${uid}-uri`"
                      v-model="newUri"
                      type="url"
                      inputmode="url"
                      autocomplete="off"
                      spellcheck="false"
                      placeholder="https://"
                      :disabled="redirects.length >= MAX_REDIRECT_URIS"
                      class="w-full"
                      @update:model-value="uriProblem = null"
                    />
                  </UFormField>
                  <UButton
                    type="submit"
                    color="neutral"
                    variant="outline"
                    class="mt-6"
                    :disabled="redirects.length >= MAX_REDIRECT_URIS"
                    :label="t('admin.apps.redirect_add')"
                  />
                </form>
              </div>
            </template>

            <template #access>
              <div class="space-y-4 pt-2">
                <p class="text-sm text-muted">{{ t('admin.apps.access_help') }}</p>
                <UCheckboxGroup
                  v-model="roles"
                  name="roles"
                  :legend="t('admin.apps.roles')"
                  :items="roleItems"
                  :ui="{ fieldset: 'grid gap-2 sm:grid-cols-2' }"
                />
                <UCheckboxGroup
                  v-if="groupItems.length > 0"
                  v-model="groupIds"
                  name="groups"
                  :legend="t('admin.apps.groups')"
                  :items="groupItems"
                  :ui="{ fieldset: 'grid gap-2 sm:grid-cols-2' }"
                />
                <p class="text-sm font-medium">{{ t('admin.apps.access_now', { who: whoNow }) }}</p>
              </div>
            </template>

            <template #secret>
              <div class="space-y-4 pt-2">
                <p v-if="!app.confidential" class="text-sm">{{ t('admin.apps.secret_public') }}</p>
                <template v-else-if="freshSecret">
                  <div :id="`${uid}-secret-once`" tabindex="-1">
                    <UAlert
                      color="warning"
                      variant="subtle"
                      icon="i-lucide-triangle-alert"
                      :title="t('admin.apps.secret_once')"
                    />
                  </div>
                  <AdminAppsCopy :value="freshSecret" :what="t('admin.apps.secret')" />
                  <UCheckbox v-model="secretAck" :label="t('admin.apps.secret_ack')" />
                  <UButton
                    :disabled="!secretAck"
                    :label="t('admin.apps.secret_done')"
                    @click="secretDone"
                  />
                </template>
                <template v-else>
                  <p class="text-sm">
                    <code v-if="app.secretPrefix">{{
                      t('admin.apps.secret_starts', { prefix: app.secretPrefix })
                    }}</code>
                  </p>
                  <p class="text-sm text-muted">{{ t('admin.apps.secret_help') }}</p>
                  <UButton
                    color="neutral"
                    variant="outline"
                    icon="i-lucide-key-round"
                    :loading="busy === 'rotate'"
                    :disabled="busy !== null"
                    :label="t('admin.apps.rotate')"
                    @click="rotate"
                  />
                </template>
              </div>
            </template>
          </UTabs>
        </div>
      </template>
    </template>

    <template v-if="dirty" #footer>
      <div class="flex w-full flex-wrap items-center gap-2">
        <template v-if="discarding">
          <p :id="`${uid}-discard`" class="me-auto text-sm font-medium">
            {{ t('admin.apps.discard_question') }}
          </p>
          <UButton
            :id="`${uid}-keep`"
            color="neutral"
            variant="outline"
            :label="t('admin.apps.keep_editing')"
            :aria-describedby="`${uid}-discard`"
            @click="keepEditing"
          />
          <UButton color="error" :label="t('admin.apps.discard')" @click="discard" />
        </template>
        <template v-else>
          <p class="me-auto text-sm font-medium">
            <span class="me-1 inline-block size-2 rounded-full bg-warning" aria-hidden="true" />
            {{ t('admin.apps.unsaved') }}
          </p>
          <UButton
            color="neutral"
            variant="ghost"
            icon="i-lucide-undo-2"
            :disabled="busy !== null"
            :label="t('admin.apps.undo')"
            @click="undo"
          />
          <UButton
            :loading="busy === 'save'"
            :disabled="busy !== null"
            :label="t('admin.apps.save')"
            @click="save"
          />
        </template>
      </div>
    </template>
  </USlideover>
</template>

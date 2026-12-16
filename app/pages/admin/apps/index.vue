<script setup lang="ts">
// Apps that sign people in through the platform (#233, ADR-0016): a list, with each app's
// details in a slide-over (`AdminAppsPanel`) and registering in another (`AdminAppsRegister`).
// Needs the `apps.manage` permission, checked on the server on every call; every change also
// needs a passkey check in the last few minutes, asked for in a modal on this page. A secret is
// shown once, straight after it is made, and only kept in this page's memory until "Done" or
// until the person leaves.
definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
const router = useRouter()
useHead({ title: () => t('admin.apps.title') })

const { data, status, error, refresh } = useFetch<{
  ok: true
  apps: AdminApp[]
  groups: AppGroupChoice[]
}>('/api/admin/apps', { server: false, key: 'admin:apps' })
const apps = computed(() => data.value?.apps ?? [])
const groups = computed(() => data.value?.groups ?? [])
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))

function refusalText(code: string) {
  if (code === 'step_up_required') return t('admin.apps.step_up')
  if (code === 'signed_out') return t('passkey.problem.signed_out')
  return te(`admin.apps.refusals.${code}`)
    ? t(`admin.apps.refusals.${code}`)
    : t('admin.apps.refusals.failed')
}

// Every app shares one issuer: this site.
const issuer = useRequestURL().origin
const discovery = `${issuer}/.well-known/openid-configuration`

// The open app is in the address (?app=…), so a reload or a shared link opens the same one.
const openId = computed(() => (typeof route.query.app === 'string' ? route.query.app : null))
const selected = computed(() => apps.value.find((app) => app.id === openId.value) ?? null)
const panelOpen = computed({
  get: () => selected.value !== null,
  set: (value: boolean) => {
    if (!value) void showApp(null)
  },
})
const tab = ref<'overview' | 'redirects' | 'access' | 'secret'>('overview')
const fresh = ref<FreshSecret | null>(null)
const registering = ref(false)
const said = ref<string | null>(null)
// What to say in the details as they open, such as that the app was just registered.
const notice = ref<string | null>(null)
// Where focus goes back to once a slide-over has gone (WCAG 2.4.3): the row that opened the
// details, or the row now in a removed app's place. Messages wait until then too, because the
// page is hidden from screen readers while a slide-over is open.
let lastOpened: string | null = null
let afterRemove: { text: string; index: number } | null = null
let justRegistered = false

async function showApp(id: string | null, firstTab: typeof tab.value = 'overview') {
  if (id) {
    tab.value = firstTab
    lastOpened = id
    said.value = null
  }
  const query = { ...route.query }
  if (id) query.app = id
  else delete query.app
  await router.replace({ query })
}

function rowSummary(app: AdminApp) {
  const who =
    app.allowedRoles.length === 0 && app.allowedGroups.length === 0
      ? t('admin.apps.everyone')
      : [
          ...app.allowedRoles.map((role) => t(`forms.builder.roles.${role}`)),
          ...app.allowedGroups.map((id) =>
            visibleText(groups.value.find((group) => group.id === id)?.name ?? id),
          ),
        ].join(', ')
  const addresses = t(
    'admin.apps.addresses',
    { n: app.redirectUris.length },
    app.redirectUris.length,
  )
  return t('admin.apps.row_summary', { who, addresses })
}
const initial = (name: string) => visibleText(name).trim().charAt(0).toUpperCase() || '?'

const rowId = (id: string) => `app-row-${id}`

function startRegistering() {
  said.value = null
  registering.value = true
}

async function registered(app: { id: string; name: string; secret: string | null }) {
  justRegistered = true
  if (app.secret) fresh.value = { appId: app.id, secret: app.secret }
  notice.value = t('admin.apps.created', { name: visibleText(app.name) })
  await refresh()
  await showApp(app.id, app.secret ? 'secret' : 'access')
}
async function registerClosed() {
  // Straight into the new app's details, which take focus themselves.
  if (justRegistered) {
    justRegistered = false
    return
  }
  await focusFirst('apps-register', 'apps-title')
}

async function removed(name: string) {
  afterRemove = {
    text: t('admin.apps.removed', { name }),
    index: apps.value.findIndex((app) => app.id === lastOpened),
  }
  await refresh()
}
async function panelClosed() {
  // A secret is shown once: closing without "Done" doesn't keep it for later.
  fresh.value = null
  notice.value = null
  if (afterRemove) {
    const { text, index } = afterRemove
    afterRemove = null
    said.value = text
    const next = apps.value[Math.min(index, apps.value.length - 1)]
    await focusFirst(next ? rowId(next.id) : undefined, 'apps-register', 'apps-title')
    return
  }
  await focusFirst(lastOpened ? rowId(lastOpened) : undefined, 'apps-register', 'apps-title')
}
</script>

<template>
  <div class="admin-page">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0 max-w-3xl">
        <h1 id="apps-title" tabindex="-1">{{ t('admin.apps.title') }}</h1>
        <p class="mt-2 text-muted">{{ t('admin.apps.lead') }}</p>
      </div>
      <UButton
        v-if="!refusal"
        id="apps-register"
        icon="i-lucide-plus"
        class="shrink-0"
        :label="t('admin.apps.register')"
        @click="startRegistering"
      />
    </div>

    <p class="mt-3 text-sm text-muted">
      <i18n-t keypath="admin.apps.issuer_note" scope="global">
        <template #issuer>
          <code>{{ issuer }}</code>
        </template>
        <template #discovery>
          <a :href="discovery" class="underline">{{ discovery }}</a>
        </template>
      </i18n-t>
    </p>

    <div role="status" aria-live="polite" class="mt-4">
      <UAlert v-if="said" color="success" variant="subtle" :title="said" />
    </div>

    <section aria-labelledby="apps-list" class="mt-4">
      <h2 id="apps-list" class="sr-only">{{ t('admin.apps.list') }}</h2>
      <div
        v-if="status !== 'error' && !data"
        class="divide-y divide-default rounded-md border border-default"
      >
        <span class="sr-only" role="status">{{ t('admin.apps.loading') }}</span>
        <div v-for="row in 3" :key="row" class="flex items-center gap-3 p-4">
          <USkeleton class="size-9 rounded-md" />
          <div class="flex-1 space-y-2">
            <USkeleton class="h-4 w-40" />
            <USkeleton class="h-3 w-64" />
          </div>
        </div>
      </div>
      <UAlert v-else-if="refusal" color="error" variant="subtle" :title="refusalText(refusal)">
        <template v-if="refusal === 'step_up_required'" #description>
          <AdminPasskeyCheckButton focus-after="apps-list" />
        </template>
        <template v-else-if="isSignedOut(refusal)" #description>
          <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
        </template>
        <template v-else-if="refusal !== 'forbidden'" #actions>
          <UButton :label="t('admin.apps.try_again')" variant="outline" @click="refresh()" />
        </template>
      </UAlert>
      <UEmpty
        v-else-if="apps.length === 0"
        icon="i-lucide-app-window"
        :title="t('admin.apps.none_title')"
        :description="t('admin.apps.none')"
        :actions="[
          {
            label: t('admin.apps.register'),
            icon: 'i-lucide-plus',
            onClick: startRegistering,
          },
        ]"
        variant="outline"
      />
      <ul
        v-else
        class="list-none ps-0 divide-y divide-default rounded-md border border-default bg-default"
      >
        <li v-for="app in apps" :key="app.id">
          <button
            :id="rowId(app.id)"
            type="button"
            class="flex w-full items-center gap-3 p-4 text-start hover:bg-elevated/60 focus-visible:outline-2 focus-visible:outline-primary"
            :aria-current="app.id === openId ? 'true' : undefined"
            @click="showApp(app.id)"
          >
            <span
              class="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 font-semibold text-primary"
              aria-hidden="true"
              >{{ initial(app.name) }}</span
            >
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{{ visibleText(app.name) }}</span>
              <span class="block truncate text-sm text-muted">{{ rowSummary(app) }}</span>
            </span>
            <UBadge
              :color="app.disabled ? 'neutral' : 'success'"
              variant="subtle"
              :label="app.disabled ? t('admin.apps.status_off') : t('admin.apps.status_on')"
            />
            <UIcon name="i-lucide-chevron-right" class="size-4 text-muted" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </section>

    <ClientOnly>
      <AdminAppsPanel
        v-model:open="panelOpen"
        v-model:tab="tab"
        v-model:fresh="fresh"
        :app="selected"
        :groups="groups"
        :issuer="issuer"
        :notice="notice"
        @changed="refresh()"
        @removed="removed"
        @closed="panelClosed"
      />
      <AdminAppsRegister
        v-model:open="registering"
        @registered="registered"
        @closed="registerClosed"
      />
    </ClientOnly>
  </div>
</template>

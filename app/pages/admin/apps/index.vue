<script setup lang="ts">
// Apps that sign people in through the platform (#233, ADR-0016). Needs the
// `apps.manage` permission, checked on the server on every call. Registering
// an app and replacing its secret also need a passkey check in the last five
// minutes, as does removing one. A secret is shown once, straight after it is made, and only kept
// in this page's memory until the person leaves.
import { p4Roles, type P4Role } from '#shared/privacy/roles'

interface App {
  id: string
  clientId: string
  name: string
  redirectUris: string[]
  confidential: boolean
  secretPrefix: string | null
  allowedRoles: string[]
  allowedGroups: string[]
}
interface GroupChoice {
  id: string
  name: string
}

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
useHead({ title: () => t('admin.apps.title') })

const { data, status, error, refresh } = useFetch<{
  ok: true
  apps: App[]
  groups: GroupChoice[]
}>('/api/admin/apps', { server: false, key: 'admin:apps' })
const apps = computed(() => data.value?.apps ?? [])
const groupChoices = computed(() => data.value?.groups ?? [])
const groupName = (id: string) => groupChoices.value.find((group) => group.id === id)?.name ?? id
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))
const confirmLink = computed(
  () => `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(route.path)}`,
)

function refusalText(code: string) {
  if (code === 'step_up_required') return t('admin.apps.step_up')
  if (code === 'signed_out') return t('passkey.problem.signed_out')
  return te(`admin.apps.refusals.${code}`)
    ? t(`admin.apps.refusals.${code}`)
    : t('admin.apps.refusals.failed')
}

const roleItems = computed(() =>
  p4Roles.map((role) => ({ value: role, label: t(`forms.builder.roles.${role}`) })),
)
const groupItems = computed(() =>
  groupChoices.value.map((group) => ({ value: group.id, label: visibleText(group.name) })),
)

// What the last action said: a refusal, or a secret to copy now.
const said = ref<{ text: string; problem: boolean; stepUp: boolean } | null>(null)
const shown = ref<{ clientId: string; secret: string | null } | null>(null)
const busy = ref<string | null>(null)
const removing = ref<string | null>(null)
// Ids from the row id, so each app's buttons name the app (aria-describedby) and the remove check
// can take focus when it opens and give it back when cancelled (Robin, #182).
const uid = useId()
const appId = (app: App, part: string) => `${uid}-${app.id}-${part}`
async function askRemove(app: App) {
  removing.value = app.id
  await focusFirst(appId(app, 'remove-check'))
}
async function cancelRemove(app: App) {
  removing.value = null
  await focusFirst(appId(app, 'remove'))
}
const announcement = useTemplateRef<HTMLElement>('announcement')

async function tell(text: string, { problem = false, stepUp = false } = {}) {
  said.value = { text, problem, stepUp }
  await nextTick()
  announcement.value?.focus()
}
async function failed(failure: unknown) {
  shown.value = null
  const code = refusalOf(failure) ?? 'failed'
  await tell(refusalText(code), { problem: true, stepUp: code === 'step_up_required' })
}

const name = ref('')
const redirectText = ref('')
const hasSecret = ref(true)
const roles = ref<P4Role[]>([])
const groups = ref<string[]>([])

async function register() {
  if (busy.value) return
  busy.value = 'register'
  said.value = null
  try {
    const made = await $fetch<{ ok: true; clientId: string; clientSecret: string | null }>(
      '/api/admin/apps',
      {
        method: 'POST',
        retry: 0,
        body: {
          name: name.value,
          redirectUris: redirectText.value
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean),
          confidential: hasSecret.value,
          allowedRoles: roles.value,
          allowedGroups: groups.value,
        },
      },
    )
    shown.value = { clientId: made.clientId, secret: made.clientSecret }
    name.value = ''
    redirectText.value = ''
    roles.value = []
    groups.value = []
    await refresh()
    await tell(t('admin.apps.created'))
  } catch (failure) {
    await failed(failure)
  } finally {
    busy.value = null
  }
}

async function rotate(app: App) {
  if (busy.value) return
  busy.value = app.id
  said.value = null
  try {
    const made = await $fetch<{ ok: true; clientSecret: string }>(
      `/api/admin/apps/${encodeURIComponent(app.id)}/rotate`,
      { method: 'POST', retry: 0 },
    )
    shown.value = { clientId: app.clientId, secret: made.clientSecret }
    await refresh()
    await tell(t('admin.apps.rotated'))
  } catch (failure) {
    await failed(failure)
  } finally {
    busy.value = null
  }
}

async function remove(app: App) {
  if (busy.value) return
  busy.value = app.id
  said.value = null
  try {
    await $fetch(`/api/admin/apps/${encodeURIComponent(app.id)}/remove`, {
      method: 'POST',
      retry: 0,
    })
    removing.value = null
    shown.value = null
    await refresh()
    await tell(t('admin.apps.removed'))
  } catch (failure) {
    await failed(failure)
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div class="admin-page">
    <p>
      <NuxtLink to="/admin">{{ t('admin.title') }}</NuxtLink>
    </p>
    <h1>{{ t('admin.apps.title') }}</h1>
    <p>{{ t('admin.apps.lead') }}</p>

    <div id="apps-announcement" ref="announcement" role="status" aria-live="polite" tabindex="-1">
      <UAlert
        v-if="said"
        :color="said.problem ? 'error' : 'success'"
        variant="subtle"
        :title="said.text"
      >
        <template v-if="said.stepUp" #description>
          <a :href="confirmLink">{{ t('admin.apps.confirm') }}</a>
        </template>
      </UAlert>
      <UAlert
        v-if="shown"
        color="warning"
        variant="subtle"
        :title="shown.secret ? t('admin.apps.secret_once') : t('admin.apps.created')"
      >
        <template #description>
          <dl class="forms-publish__facts">
            <dt>{{ t('admin.apps.client_id') }}</dt>
            <dd>
              <code>{{ shown.clientId }}</code>
            </dd>
            <template v-if="shown.secret">
              <dt>{{ t('admin.apps.secret') }}</dt>
              <dd>
                <code class="break-all">{{ shown.secret }}</code>
              </dd>
            </template>
          </dl>
        </template>
      </UAlert>
    </div>

    <section aria-labelledby="apps-list">
      <h2 id="apps-list">{{ t('admin.apps.list') }}</h2>
      <p v-if="status === 'pending' && !data" role="status">{{ t('admin.apps.loading') }}</p>
      <UAlert v-else-if="refusal" color="error" variant="subtle" :title="refusalText(refusal)">
        <template v-if="refusal === 'step_up_required'" #description>
          <a :href="confirmLink">{{ t('admin.apps.confirm') }}</a>
        </template>
        <template v-else-if="isSignedOut(refusal)" #description>
          <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
        </template>
        <template v-else-if="refusal !== 'forbidden'" #actions>
          <UButton :label="t('admin.apps.try_again')" variant="outline" @click="refresh()" />
        </template>
      </UAlert>
      <p v-else-if="apps.length === 0">{{ t('admin.apps.none') }}</p>
      <ul v-else class="space-y-6">
        <li v-for="app in apps" :key="app.id">
          <h3 :id="appId(app, 'name')">{{ visibleText(app.name) }}</h3>
          <dl class="forms-publish__facts">
            <dt>{{ t('admin.apps.client_id') }}</dt>
            <dd>
              <code>{{ app.clientId }}</code>
            </dd>
            <dt>{{ t('admin.apps.kind') }}</dt>
            <dd>{{ app.confidential ? t('admin.apps.confidential') : t('admin.apps.public') }}</dd>
            <template v-if="app.secretPrefix">
              <dt>{{ t('admin.apps.secret_starts') }}</dt>
              <dd>
                <code>{{ app.secretPrefix }}</code>
              </dd>
            </template>
            <dt>{{ t('admin.apps.redirects') }}</dt>
            <dd>
              <ul>
                <li v-for="uri in app.redirectUris" :key="uri">
                  <code class="break-all">{{ uri }}</code>
                </li>
              </ul>
            </dd>
            <dt>{{ t('admin.apps.who') }}</dt>
            <dd>
              <template v-if="app.allowedRoles.length === 0 && app.allowedGroups.length === 0">
                {{ t('admin.apps.everyone') }}
              </template>
              <ul v-else>
                <li v-for="role in app.allowedRoles" :key="role">
                  {{ t(`forms.builder.roles.${role}`) }}
                </li>
                <li v-for="group in app.allowedGroups" :key="group">
                  {{ visibleText(groupName(group)) }}
                </li>
              </ul>
            </dd>
          </dl>
          <p class="flex flex-wrap gap-2">
            <UButton
              v-if="app.confidential"
              variant="outline"
              :loading="busy === app.id"
              :disabled="busy !== null"
              :label="t('admin.apps.rotate')"
              :aria-describedby="appId(app, 'name')"
              @click="rotate(app)"
            />
            <UButton
              v-if="removing !== app.id"
              :id="appId(app, 'remove')"
              variant="outline"
              color="error"
              :disabled="busy !== null"
              :label="t('admin.apps.remove')"
              :aria-describedby="appId(app, 'name')"
              @click="askRemove(app)"
            />
          </p>
          <div
            v-if="removing === app.id"
            role="group"
            :aria-labelledby="appId(app, 'remove-check')"
            class="space-y-2"
          >
            <p :id="appId(app, 'remove-check')" tabindex="-1">
              {{ t('admin.apps.remove_warning') }}
            </p>
            <p class="flex flex-wrap gap-2">
              <UButton
                color="error"
                :loading="busy === app.id"
                :disabled="busy !== null"
                :label="t('admin.apps.remove_confirm')"
                :aria-describedby="appId(app, 'name')"
                @click="remove(app)"
              />
              <UButton
                variant="outline"
                :label="t('admin.apps.cancel')"
                :aria-describedby="appId(app, 'name')"
                @click="cancelRemove(app)"
              />
            </p>
          </div>
        </li>
      </ul>
    </section>

    <section v-if="!refusal" aria-labelledby="apps-new">
      <h2 id="apps-new">{{ t('admin.apps.register') }}</h2>
      <!-- Client only: Nuxt UI's controls set inline styles, which our CSP refuses in server HTML. -->
      <ClientOnly>
        <form class="forms-new" novalidate @submit.prevent="register">
          <UFormField
            :label="t('admin.apps.name')"
            :help="t('admin.apps.name_help')"
            name="name"
            required
          >
            <UInput v-model="name" autocomplete="off" maxlength="80" class="w-full" />
          </UFormField>
          <UFormField
            :label="t('admin.apps.redirect_uris')"
            :help="t('admin.apps.redirect_help')"
            name="redirect-uris"
            required
          >
            <UTextarea
              v-model="redirectText"
              :rows="3"
              autocomplete="off"
              spellcheck="false"
              class="w-full"
            />
          </UFormField>
          <UCheckbox
            v-model="hasSecret"
            name="has-secret"
            :label="t('admin.apps.has_secret')"
            :description="t('admin.apps.has_secret_help')"
          />
          <p>{{ t('admin.apps.who_help') }}</p>
          <UCheckboxGroup
            v-model="roles"
            name="roles"
            :legend="t('admin.apps.roles')"
            :items="roleItems"
          />
          <UCheckboxGroup
            v-if="groupItems.length > 0"
            v-model="groups"
            name="groups"
            :legend="t('admin.apps.groups')"
            :items="groupItems"
          />
          <UButton
            type="submit"
            :loading="busy === 'register'"
            :disabled="busy !== null"
            :label="t('admin.apps.submit')"
          />
        </form>
      </ClientOnly>
    </section>
  </div>
</template>

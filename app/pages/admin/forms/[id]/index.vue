<script setup lang="ts">
// The form builder (ADR-0011, #173): the outline and details of a form's draft, its settings,
// its translations, a preview that runs the same engine as the form's own page, and publishing.
// Changes save on their own. Every check here runs again on the server.
import { problemsByTarget } from '#shared/forms/builder/problems'
import {
  checkDefinition,
  localise,
  publishable as engineAllows,
  SOURCE_LOCALE,
  type Definition,
  type Locale,
} from '#shared/forms/engine'
import { allowedTypes, policyProblems, type FormSettings } from '#shared/forms/policy'
import { findPurpose } from '#shared/privacy/purposes'

interface Version {
  id: string
  state: 'draft' | 'pending' | 'published' | 'superseded'
  number: number | null
  definition: Definition
  settings: FormSettings
  editRevision: number
}
interface Loaded {
  ok: true
  form: {
    id: string
    slug: string
    status: 'draft' | 'open' | 'closed'
    liveVersion: number | null
  }
  live: Version | null
  working: (Version & { state: 'draft' | 'pending' }) | null
}

const { t } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id))

const { data, error, status, refresh } = useFetch<Loaded>(
  () => `/api/admin/f/${encodeURIComponent(id.value)}`,
  { server: false, key: `admin:form:${id.value}` },
)
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))

useHead({
  title: () =>
    t('forms.builder.page_title', {
      slug: data.value?.form.slug ?? '',
    }),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})

// The draft is made once, from the first load: later loads refresh the form's state, never the
// words someone is typing.
const draft = shallowRef<FormDraft | null>(null)
let scope = effectScope()
watch(
  data,
  (loaded) => {
    if (!loaded || draft.value) return
    const from = loaded.working ?? loaded.live
    if (!from) return
    draft.value = scope.run(() =>
      useFormDraft(loaded.form.id, {
        definition: from.definition,
        settings: from.settings,
        revision: loaded.working?.editRevision ?? 0,
      }),
    )!
  },
  { immediate: true },
)
// Leaving with a change not yet saved asks first; leaving within the app saves it on the way.
const warn = (event: BeforeUnloadEvent) => {
  if (draft.value?.unsaved()) event.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', warn))
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', warn)
  void draft.value?.flush()
  scope.stop()
})
/** After publishing, approving or withdrawing, the working copy starts again from the server's. */
const notice = ref('')
async function reload(said: string) {
  notice.value = said
  await draft.value?.flush()
  scope.stop()
  scope = effectScope()
  draft.value = null
  await refresh()
}
provide(
  FORM_DRAFT,
  new Proxy({} as FormDraft, { get: (_, key) => draft.value?.[key as keyof FormDraft] }),
)

const locked = computed(() => data.value?.working?.state === 'pending')
const purpose = computed(() =>
  draft.value ? findPurpose(draft.value.settings.value.purpose) : undefined,
)
const allowed = computed(() => (purpose.value ? [...allowedTypes(purpose.value)] : []))
const engineProblems = computed(() =>
  draft.value ? checkDefinition(draft.value.definition.value) : [],
)
const ruleProblems = computed(() =>
  draft.value ? policyProblems(draft.value.definition.value, draft.value.settings.value) : [],
)
const problems = computed(() => [...engineProblems.value, ...ruleProblems.value])
const byTarget = computed(() => problemsByTarget(problems.value))
const canPublish = computed(
  () => engineAllows(engineProblems.value) && ruleProblems.value.length === 0,
)
const errorCount = computed(() => problems.value.filter((p) => p.level === 'error').length)

// The first save after a publish starts a new draft on the server, so the page learns of it.
watch(
  () => draft.value?.state.value,
  (state) => {
    if (state === 'saved' && data.value && !data.value.working) void refresh()
  },
)

const selected = ref('form')
const tab = ref('build')
const tabs = computed(() => [
  { value: 'build', label: t('forms.builder.tabs.build'), slot: 'build' as const },
  { value: 'settings', label: t('forms.builder.tabs.settings'), slot: 'settings' as const },
  { value: 'stages', label: t('forms.builder.tabs.stages'), slot: 'stages' as const },
  {
    value: 'translations',
    label: t('forms.builder.tabs.translations'),
    slot: 'translations' as const,
  },
  { value: 'preview', label: t('forms.builder.tabs.preview'), slot: 'preview' as const },
  {
    value: 'publish',
    label: t('forms.builder.tabs.publish'),
    slot: 'publish' as const,
    badge: errorCount.value
      ? { label: String(errorCount.value), color: 'error' as const }
      : undefined,
  },
])

const previewLocale = ref<Locale>(SOURCE_LOCALE)
const previewKey = ref(0)
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date())
const previewed = computed(() =>
  draft.value ? localise(draft.value.definition.value, previewLocale.value) : null,
)
const previewLocales = computed(() => draft.value?.settings.value.locales ?? [SOURCE_LOCALE])

function onKey(event: KeyboardEvent) {
  if (
    !draft.value ||
    locked.value ||
    !(event.ctrlKey || event.metaKey) ||
    event.key.toLowerCase() !== 'z'
  )
    return
  const target = event.target as HTMLElement | null
  // Inside a text box, the browser's own undo comes first.
  if (target?.closest('input, textarea, [contenteditable]')) return
  event.preventDefault()
  if (event.shiftKey) draft.value.redo()
  else draft.value.undo()
}
</script>

<template>
  <div class="admin-page forms-builder" @keydown="onKey">
    <p>
      <NuxtLink to="/admin/forms">{{ t('forms.builder.back') }}</NuxtLink>
    </p>
    <p v-if="status === 'pending' && !data" role="status">{{ t('forms.fill.loading') }}</p>
    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      :title="t(`forms.builder.refusals.${refusal ?? 'failed'}`)"
    >
      <template #actions>
        <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <template v-else-if="data && draft">
      <header class="forms-builder__head">
        <h1>{{ draft.definition.value.presentation?.title || `/f/${data.form.slug}` }}</h1>
        <p class="forms-builder__address">
          /f/{{ data.form.slug }} ·
          <NuxtLink :to="`/admin/forms/${data.form.id}/responses`">
            {{ t('forms.builder.responses_link') }}
          </NuxtLink>
        </p>
        <div class="forms-builder__bar">
          <p role="status" class="forms-builder__saving">
            {{ t(`forms.builder.save.${draft.state.value}`) }}
          </p>
          <UButton
            v-if="draft.state.value === 'failed'"
            size="xs"
            variant="outline"
            :label="t('forms.fill.try_again')"
            @click="draft.flush()"
          />
          <UButton
            icon="i-lucide-undo-2"
            variant="ghost"
            :disabled="!draft.canUndo.value || locked"
            :aria-label="t('forms.builder.undo')"
            @click="draft.undo()"
          />
          <UButton
            icon="i-lucide-redo-2"
            variant="ghost"
            :disabled="!draft.canRedo.value || locked"
            :aria-label="t('forms.builder.redo')"
            @click="draft.redo()"
          />
        </div>
        <UAlert v-if="locked" color="info" variant="subtle" :title="t('forms.builder.locked')" />
        <UAlert v-if="notice" color="success" variant="subtle" :title="notice" role="status" />
      </header>

      <UTabs v-model="tab" :items="tabs" :unmount-on-hide="false" class="forms-builder__tabs">
        <template #build>
          <div class="forms-builder__build">
            <FormsBuilderOutline
              v-model:selected="selected"
              :allowed="allowed"
              :problems="byTarget"
              :locked="locked"
            />
            <FormsBuilderDetails :selected="selected" :problems="byTarget" :locked="locked" />
          </div>
        </template>
        <template #settings>
          <FormsBuilderSettings :problems="ruleProblems" :locked="locked" />
        </template>
        <template #stages>
          <FormsBuilderStages :problems="byTarget" :locked="locked" />
        </template>
        <template #translations>
          <FormsBuilderTranslations :locked="locked" />
        </template>
        <template #preview>
          <section class="forms-preview" aria-labelledby="forms-preview-heading">
            <h2 id="forms-preview-heading">{{ t('forms.builder.preview.heading') }}</h2>
            <p>{{ t('forms.builder.preview.lead') }}</p>
            <div class="forms-preview__bar">
              <USelect
                v-if="previewLocales.length > 1"
                v-model="previewLocale"
                :items="
                  previewLocales.map((value) => ({
                    value,
                    label: t(`forms.builder.languages.${value}`),
                  }))
                "
                :aria-label="t('forms.fill.language')"
              />
              <UButton
                variant="outline"
                :label="t('forms.builder.preview.restart')"
                @click="previewKey++"
              />
            </div>
            <div class="forms-preview__page">
              <FormsFill
                v-if="previewed"
                :key="previewKey"
                :definition="previewed"
                :context="{ today, guest: true }"
              />
            </div>
          </section>
        </template>
        <template #publish>
          <FormsBuilderPublish
            :form="data.form"
            :working="data.working"
            :problems="problems"
            :publishable="canPublish"
            :public-page="draft.settings.value.audience === 'anyone'"
            @changed="reload"
          />
        </template>
      </UTabs>
    </template>
  </div>
</template>

<script setup lang="ts">
// The form builder (ADR-0011, #173): the outline and details of a form's draft, its settings,
// its translations, a preview that runs the same engine as the form's own page, and publishing.
// Changes save on their own. Every check here runs again on the server.
//
// Layout (the founder's pick, option A2, 16 December 2026): the header holds the save state,
// undo, an Edit and Preview switch and the Publish button, which opens publishing in a
// slide-over. A banner names the first thing to fix. The outline sits beside a details panel
// that closes, so the outline can take the width.
import {
  problemKey,
  problemTarget,
  problemsByTarget,
  type AnyProblem,
} from '#shared/forms/builder/problems'
import {
  checkDefinition,
  localise,
  publishable as engineAllows,
  SOURCE_LOCALE,
  type Definition,
  type Locale,
} from '#shared/forms/engine'
import {
  PLATFORM_CHECKS,
  allowedTypes,
  policyProblems,
  type FormSettings,
  type SecondApprovalReason,
} from '#shared/forms/policy'
import { findPurpose } from '#shared/privacy/purposes'
import { formAreaOf } from '#shared/forms/areas'
import { ukToday } from '#shared/dates'

// The chosen half of the Edit and Preview switch: white on the site's green. Utilities, so they
// win over the theme's own button colours.
const VIEW_ON =
  'forms-builder__view--on bg-(--colour-wilder-green) text-(--colour-elevated) hover:bg-(--colour-wilder-green-deep) hover:text-(--colour-elevated)'
/** The builder's tabs: quiet words, the chosen one in bold green over the indicator line. */
const TAB_TRIGGER =
  'border-0 bg-transparent text-(--colour-text-muted) data-[state=active]:text-(--colour-heading) data-[state=active]:font-bold'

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
  /** The revision a save starts from: the draft's, else the live version's (#180). */
  revision: number
  /** What the person may do here; the server checks again on every call (#165). */
  can: { edit: boolean; publish: boolean; approve: boolean }
  /** Set while a version waits for approval: why, and whether this person may approve alone. */
  approval: { reasons: SecondApprovalReason[]; alone: boolean } | null
}

definePageMeta({ layout: 'admin' })
// The sidebar and the top bar's trail show the area this form belongs to (#321).
const adminArea = useAdminArea()
const { t, te } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id))

const { data, error, status, refresh } = useFetch<Loaded>(
  () => `/api/admin/f/${encodeURIComponent(id.value)}`,
  { server: false, key: `admin:form:${id.value}` },
)
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))
watch(data, (loaded) => (adminArea.value = formAreaOf(loaded)), { immediate: true })

// The draft is made once, from the first load: later loads refresh the form's state, never the
// words someone is typing.
const draft = shallowRef<FormDraft | null>(null)
// The tab says the form's name, as the heading does, rather than its address (D18).
// Until the form loads, the plain forms title, never "Build: " with nothing after it.
useHead({
  title: () =>
    data.value
      ? t('forms.builder.page_title', {
          name:
            draft.value?.definition.value.presentation?.title?.trim() ||
            `/f/${data.value.form.slug}`,
        })
      : t('forms.builder.list.title'),
})
// Counts the drafts made, so the panels are drawn afresh for each one (FormsBuilderDraft).
const draftNumber = ref(0)
let scope = effectScope()
watch(
  data,
  (loaded) => {
    if (!loaded || draft.value) return
    const from = loaded.working ?? loaded.live
    if (!from) return
    draftNumber.value++
    draft.value = scope.run(() =>
      useFormDraft(loaded.form.id, {
        definition: from.definition,
        settings: from.settings,
        // A first save after a publish carries the live version's revision, or the server
        // refuses it as changed (Theo, #180).
        revision: loaded.revision,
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
// Signing out from the admin bar sends a waiting change first, while the session still lets it.
const stopBeforeSignOut = inject(
  BEFORE_SIGN_OUT,
  null,
)?.(async () => {
  await draft.value?.flush()
})
onBeforeUnmount(() => {
  stopBeforeSignOut?.()
  window.removeEventListener('beforeunload', warn)
  void draft.value?.flush()
  scope.stop()
})
/**
 * After publishing, approving or withdrawing, the working copy starts again from the server's,
 * unless a change of the person's did not save: then it is kept, and saving says why. The notice
 * goes into a status region that stays on the page, and focus goes to it, as the button pressed
 * is gone (Robin, #182).
 */
const notice = ref('')
const noticeBox = useTemplateRef<HTMLElement>('noticeBox')
async function reload(said: string) {
  publishing.value = false
  notice.value = said
  await draft.value?.flush()
  if (
    !draft.value ||
    draft.value.state.value === 'saved' ||
    draft.value.state.value === 'pending'
  ) {
    scope.stop()
    scope = effectScope()
    draft.value = null
  }
  await refresh()
  await nextTick()
  noticeBox.value?.focus()
}
/** Said to screen readers only; routine saving is shown, not spoken, so typing is not talked over. */
const spoken = ref('')
function say(text: string) {
  spoken.value = ''
  void nextTick(() => (spoken.value = text))
}
// Saving is announced once a run of edits has saved, not at each step of it.
watch(
  () => draft.value?.state.value,
  (state, was) => {
    if (state === 'saved' && was === 'saving') say(t('forms.builder.save.saved'))
  },
)
function undo() {
  if (!draft.value?.canUndo.value) return
  draft.value.undo()
  say(t('forms.builder.undone'))
}
function redo() {
  if (!draft.value?.canRedo.value) return
  draft.value.redo()
  say(t('forms.builder.redone'))
}
const trouble = computed(() => {
  const state = draft.value?.state.value
  return state === 'changed' || state === 'failed' || state === 'signed_out' ? state : null
})
/** After someone else saved, the only way on is their version: reload the form from the server. */
async function reloadForm() {
  scope.stop()
  scope = effectScope()
  draft.value = null
  await refresh()
}

// Someone who reviews without editing (#165) reads the form as if it were locked.
const readOnly = computed(() => (data.value ? !data.value.can.edit : undefined))
const locked = computed(() => data.value?.working?.state === 'pending' || readOnly.value === true)
const purpose = computed(() =>
  draft.value ? findPurpose(draft.value.settings.value.purpose) : undefined,
)
const allowed = computed(() => (purpose.value ? [...allowedTypes(purpose.value)] : []))
const engineProblems = computed(() =>
  draft.value ? checkDefinition(draft.value.definition.value, PLATFORM_CHECKS) : [],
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

/** What the details panel shows; empty while it is closed. */
const selected = ref('form')
const tab = ref('build')
/** Building, or the preview in its place. */
const view = ref<'edit' | 'preview'>('edit')
const publishing = ref(false)
// Someone who only reads starts on the Preview, which shows the form as people will see it with
// every field reachable and at full contrast, rather than the builder's disabled fields (Robin,
// #254).
const unwatchReadOnly = watch(
  readOnly,
  (only) => {
    if (only === undefined) return
    if (only) view.value = 'preview'
    unwatchReadOnly?.()
  },
  { immediate: true },
)
function showView(which: 'edit' | 'preview') {
  view.value = which
  tab.value = 'build'
}
// The preview lives on the Build tab, so another tab means editing: the switch never shows
// Preview pressed over Settings, Stages or Languages.
watch(tab, (now) => {
  if (now !== 'build') view.value = 'edit'
})
/** Closing the details gives the outline the width; focus goes back to the row it showed. */
async function closeDetails() {
  const was = selected.value
  selected.value = ''
  await nextTick()
  document.querySelector<HTMLElement>(`[data-pick="${CSS.escape(was)}"]`)?.focus()
}
/** The first error, which the banner names and can take people to. */
const firstError = computed(() => problems.value.find((p) => p.level === 'error'))
async function showFirstError() {
  if (!firstError.value) return
  const at = firstError.value.at
  const target = problemTarget(at)
  view.value = 'edit'
  // Settings and stages have tabs of their own; everything else opens in the details.
  // Some stage problems are at the bare stage key (the reviewer checks in the policy).
  const workflow = draft.value?.definition.value.workflow
  const inStages =
    /^(?:stage|move):/.test(at) ||
    !!workflow?.stages.some((s) => s.key === target) ||
    !!workflow?.transitions.some((m) => m.key === target)
  const where = inStages ? 'stages' : target === 'settings' ? 'settings' : null
  if (where) tab.value = where
  else {
    tab.value = 'build'
    selected.value = target
  }
  await nextTick()
  focusHeading(where ? `forms-${where}-heading` : 'forms-details-heading')
}
/** Moves focus to a heading, so a keyboard or screen reader user lands where the problem is. */
function focusHeading(id: string) {
  const heading = document.getElementById(id)
  if (!heading) return
  heading.setAttribute('tabindex', '-1')
  heading.focus()
}
const problemText = (problem: AnyProblem) => t(problemKey(problem), problem.params ?? {})
const tabs = computed(() => [
  { value: 'build', label: t('forms.builder.tabs.build'), slot: 'build' as const },
  { value: 'settings', label: t('forms.builder.tabs.settings'), slot: 'settings' as const },
  { value: 'stages', label: t('forms.builder.tabs.stages'), slot: 'stages' as const },
  {
    value: 'translations',
    label: t('forms.builder.tabs.translations'),
    slot: 'translations' as const,
  },
])

const previewLocale = ref<Locale>(SOURCE_LOCALE)
const previewKey = ref(0)
const today = ukToday()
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
  if (event.shiftKey) redo()
  else undo()
}
</script>

<template>
  <div class="admin-page forms-builder" @keydown="onKey">
    <!-- The way back is the admin bar's trail, which names this form's area (#321). -->
    <p class="sr-only" role="status">{{ spoken }}</p>
    <div ref="noticeBox" tabindex="-1" role="status">
      <UAlert v-if="notice" color="success" variant="subtle" :title="notice" />
    </div>
    <p v-if="isLoading(status, data)" role="status">{{ t('forms.fill.loading') }}</p>
    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      :title="refusalMessage(refusal, { t, te })"
    >
      <!-- Trying again can't help once the sign-in has ended: the way on is to sign in again. -->
      <template v-if="isSignedOut(refusal)" #description>
        <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
      </template>
      <template v-else #actions>
        <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <FormsBuilderDraft v-else-if="data && draft" :key="draftNumber" :draft="draft">
      <header class="forms-builder__head">
        <div class="forms-builder__title">
          <h1>{{ draft.definition.value.presentation?.title || `/f/${data.form.slug}` }}</h1>
          <p class="forms-builder__address">
            <UBadge
              color="neutral"
              variant="outline"
              :label="
                data.form.liveVersion !== null
                  ? t('forms.builder.state_live', {
                      state: t(`forms.builder.status.${data.form.status}`),
                      n: data.form.liveVersion,
                    })
                  : t(`forms.builder.status.${data.form.status}`)
              "
            />
            <span>/f/{{ data.form.slug }}</span>
            <NuxtLink
              :to="`/admin/forms/${data.form.id}/responses`"
              class="inline-flex min-h-6 items-center"
            >
              {{ t('forms.builder.responses_link') }}
            </NuxtLink>
          </p>
        </div>
        <div class="forms-builder__bar">
          <template v-if="!readOnly">
            <p v-if="!trouble" aria-live="off" class="forms-builder__saving">
              {{ t(`forms.builder.save.${draft.state.value}`) }}
            </p>
            <UButton
              icon="i-lucide-undo-2"
              variant="ghost"
              :disabled="!draft.canUndo.value || locked"
              :aria-label="t('forms.builder.undo')"
              @click="undo"
            />
            <UButton
              icon="i-lucide-redo-2"
              variant="ghost"
              :disabled="!draft.canRedo.value || locked"
              :aria-label="t('forms.builder.redo')"
              @click="redo"
            />
          </template>
          <UFieldGroup
            role="group"
            :aria-label="t('forms.builder.view.label')"
            class="forms-builder__view"
          >
            <UButton
              variant="outline"
              color="neutral"
              :class="view === 'edit' ? VIEW_ON : undefined"
              :aria-pressed="view === 'edit' ? 'true' : 'false'"
              icon="i-lucide-pencil"
              :label="t('forms.builder.view.edit')"
              @click="showView('edit')"
            />
            <UButton
              variant="outline"
              color="neutral"
              :class="view === 'preview' ? VIEW_ON : undefined"
              :aria-pressed="view === 'preview' ? 'true' : 'false'"
              icon="i-lucide-eye"
              :label="t('forms.builder.view.preview')"
              @click="showView('preview')"
            />
          </UFieldGroup>
          <UButton :label="t('forms.builder.publish.heading')" @click="publishing = true">
            <template v-if="errorCount" #trailing>
              <UBadge
                color="error"
                variant="solid"
                size="sm"
                :label="t('forms.builder.to_fix', { count: errorCount }, errorCount)"
              />
            </template>
          </UButton>
        </div>
        <div role="alert" class="forms-builder__alerts">
          <UAlert
            v-if="trouble"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-x"
            :title="t(`forms.builder.save.${trouble}`)"
          >
            <template #actions>
              <UButton
                v-if="trouble === 'changed'"
                variant="outline"
                :label="t('forms.builder.reload')"
                @click="reloadForm"
              />
              <!-- Signing in again in a new tab keeps the unsaved change on this page, so Try again
                   can send it afterwards (APP-03). -->
              <a
                v-if="trouble === 'signed_out'"
                :href="signInAgainLink(route.path)"
                target="_blank"
                rel="noopener"
              >
                {{ t('admin.sign_in_again_new_tab') }}
              </a>
              <UButton
                v-if="trouble !== 'changed'"
                variant="outline"
                :label="t('forms.fill.try_again')"
                @click="draft.flush()"
              />
            </template>
          </UAlert>
        </div>
        <UAlert
          v-if="readOnly"
          color="info"
          variant="subtle"
          :title="
            t(data.can.approve ? 'forms.builder.read_only_approve' : 'forms.builder.read_only')
          "
        />
        <UAlert
          v-else-if="locked"
          color="info"
          variant="subtle"
          :title="t('forms.builder.locked')"
        />
      </header>

      <!-- The first thing that stops publishing, with a way to it, while building. -->
      <UAlert
        v-if="firstError && !readOnly && view === 'edit'"
        color="error"
        variant="outline"
        icon="i-lucide-circle-alert"
        class="forms-builder__banner"
        :title="t('forms.builder.banner', { count: errorCount }, errorCount)"
        :description="problemText(firstError)"
      >
        <template #actions>
          <UButton
            variant="outline"
            size="sm"
            :label="t('forms.builder.show_me')"
            @click="showFirstError"
          />
        </template>
      </UAlert>

      <!-- The chosen tab's colour is set on the tab itself: Nuxt UI draws it on a ::before that
           our CSS doesn't build, which left white words on the browser's grey button (#192). -->
      <UTabs
        v-model="tab"
        :items="tabs"
        :unmount-on-hide="false"
        variant="link"
        :ui="{ trigger: TAB_TRIGGER }"
        class="forms-builder__tabs"
      >
        <template #build>
          <section
            v-show="view === 'preview'"
            class="forms-preview"
            aria-labelledby="forms-preview-heading"
          >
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
                :text-lang="previewLocale === SOURCE_LOCALE ? undefined : previewLocale"
              />
            </div>
          </section>
          <div
            v-show="view === 'edit'"
            class="forms-builder__build"
            :class="{ 'forms-builder__build--wide': !selected }"
          >
            <FormsBuilderOutline
              v-model:selected="selected"
              :allowed="allowed"
              :problems="byTarget"
              :locked="locked"
            />
            <div v-if="selected" class="forms-builder__details">
              <UButton
                icon="i-lucide-x"
                variant="ghost"
                color="neutral"
                class="forms-builder__close"
                :aria-label="t('forms.builder.details.close')"
                @click="closeDetails"
              />
              <FormsBuilderDetails
                :selected="selected"
                :problems="byTarget"
                :locked="locked"
                :published="data.form.liveVersion !== null"
              />
            </div>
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
      </UTabs>

      <USlideover
        v-model:open="publishing"
        :title="t('forms.builder.publish.heading')"
        :description="t('forms.builder.publish.lead')"
        :ui="{ content: 'max-w-lg' }"
      >
        <template #body>
          <FormsBuilderPublish
            :form="data.form"
            :can="data.can"
            :working="data.working"
            :approval="data.approval"
            :problems="problems"
            :publishable="canPublish"
            :public-page="draft.settings.value.audience === 'anyone'"
            :headed="false"
            @changed="reload"
          />
        </template>
      </USlideover>
    </FormsBuilderDraft>
  </div>
</template>

<script setup lang="ts">
// A page: its title and help, when it is shown, and where it leads next. A route goes to a later
// page or an ending; the first route whose condition fits wins.
import type { Page, Route } from '#shared/forms/engine'

const props = defineProps<{
  page: Page
  /** Its place in the form, counting from nought. The first page is always shown. */
  index: number
}>()
const { def, t, edit, before, sentence, setVisible, setOptional } = useDetailsEdit(
  () => props.page.id,
)
const uid = useId()
const rowId = (part: string, n: number | string) => `${uid}-${part}-${n}`

const editPage = (fn: (p: Page) => void, field?: string) => edit<Page>(fn, field)
const routeQuestions = computed(() => [
  ...before.value,
  ...props.page.items.flatMap((i) =>
    i.kind === 'question' ? [i] : i.kind === 'row' ? i.items : [],
  ),
])
const targets = computed(() => [
  ...def.value.pages.slice(props.index + 1).map((p, i) => ({
    value: `page:${p.id}`,
    label: p.title.trim() || t('forms.fill.page_n', { n: props.index + i + 2 }),
  })),
  ...(def.value.endings ?? []).map((e) => ({
    value: `ending:${e.id}`,
    label: t('forms.builder.routes.ending', { title: e.title.trim() || t('forms.fill.untitled') }),
  })),
])
function setRoutes(routes: Route[]) {
  editPage((p) => {
    if (routes.length) p.routes = routes
    else delete p.routes
  })
}
function addRoute() {
  const first = targets.value[0]
  if (first)
    setRoutes([
      ...(props.page.routes ?? []),
      { when: { all: [] }, to: formsRouteTarget(first.value) },
    ])
}
const setRoute = (i: number, patch: Partial<Route>) =>
  setRoutes((props.page.routes ?? []).map((r, j) => (j === i ? { ...r, ...patch } : r)))
function removeRoute(i: number) {
  setRoutes((props.page.routes ?? []).filter((_, j) => j !== i))
  void focusFirst(rowId('route', i), rowId('route', i - 1), rowId('route', 'add'))
}
</script>

<template>
  <h2 id="forms-details-heading">{{ t('forms.builder.details.page') }}</h2>
  <UFormField :label="t('forms.builder.details.page_title')">
    <UInput
      :model-value="page.title"
      class="w-full"
      @update:model-value="editPage((p) => (p.title = String($event)), 'title')"
    />
  </UFormField>
  <UFormField :label="t('forms.builder.details.help')" :help="t('forms.builder.details.help_help')">
    <UTextarea
      :model-value="page.help ?? ''"
      autoresize
      class="w-full"
      @update:model-value="editPage((p) => setOptional(p, 'help', String($event)), 'help')"
    />
  </UFormField>
  <UFormField
    v-if="index > 0"
    :label="t('forms.builder.logic.shown_when')"
    :help="sentence(page.visibleWhen)"
  >
    <FormsBuilderCondition
      :model-value="page.visibleWhen"
      :questions="before"
      @update:model-value="setVisible"
    />
  </UFormField>
  <fieldset class="forms-details__options">
    <legend>{{ t('forms.builder.routes.heading') }}</legend>
    <p class="forms-settings__note">
      {{ t(targets.length ? 'forms.builder.routes.help' : 'forms.builder.routes.help_last') }}
    </p>
    <div v-for="(route, i) in page.routes ?? []" :key="i" class="forms-route">
      <div class="forms-details__option">
        <USelect
          :id="rowId('route', i)"
          :model-value="formsTargetOf(route)"
          :items="targets"
          class="grow"
          :aria-label="t('forms.builder.routes.go_to_n', { n: i + 1 })"
          @update:model-value="setRoute(i, { to: formsRouteTarget(String($event)) })"
        />
        <UButton
          icon="i-lucide-x"
          variant="ghost"
          size="xs"
          :aria-label="t('forms.builder.routes.remove_n', { n: i + 1 })"
          @click="removeRoute(i)"
        />
      </div>
      <p>{{ t('forms.builder.routes.when', { what: sentence(route.when) }) }}</p>
      <FormsBuilderCondition
        :model-value="route.when"
        :questions="routeQuestions"
        @update:model-value="setRoute(i, { when: $event ?? { all: [] } })"
      />
    </div>
    <UButton
      v-if="targets.length"
      :id="rowId('route', 'add')"
      icon="i-lucide-plus"
      variant="outline"
      :label="t('forms.builder.routes.add')"
      @click="addRoute"
    />
  </fieldset>
</template>

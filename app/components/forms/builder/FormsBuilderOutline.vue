<script setup lang="ts">
// The form's outline: its own words, its pages and what is on each, in order. Choosing a row
// opens it in the details panel; a page's title is changed right here. Buttons move, add and
// remove. Every change is a new definition, so it can be undone. Moving is by button rather than
// dragging, so it works the same from a keyboard. Each item and calculation is drawn by
// FormsBuilderOutlineRow, with its logic in words; this decides what its buttons do.
import {
  addCalculation,
  addItem,
  addPage,
  blankContent,
  blankGroup,
  blankQuestion,
  change,
  dependents,
  freshId,
  moveCalculation,
  moveItem,
  movePage,
  removeCalculation,
  removeItem,
  removePage,
} from '#shared/forms/builder/edit'
import type { AnyProblem } from '#shared/forms/builder/problems'
import type {
  Calculation,
  Definition,
  Group,
  Item,
  Page,
  Question,
  QuestionType,
  Row,
} from '#shared/forms/engine'

const props = defineProps<{
  allowed: readonly QuestionType[]
  problems: Map<string, AnyProblem[]>
  locked: boolean
}>()
const selected = defineModel<string>('selected', { required: true })
const draft = inject(FORM_DRAFT)!
const { t } = useI18n()
// The page's title, typed in place: the display face, with a dashed line until it is focused. The
// line is the muted text colour, so the field shows at more than 3:1 (WCAG 1.4.11).
const PAGE_TITLE =
  'px-1 py-1 rounded-none border-0 border-b-2 border-dashed border-(--colour-text-muted) focus:border-solid focus:border-(--colour-wilder-green) font-(family-name:--font-display) font-(--weight-display) text-lg text-(--colour-heading)'

const def = computed(() => draft.definition.value)
const announcement = ref('')
/** Why the last Remove did nothing, shown as well as said, until the next change. */
const blocked = ref('')
const uid = useId()
const idOf = (part: string, id: string) => `${uid}-${part}-${id}`
const problemLabel = (n: number) => t('forms.builder.problem_count', { count: n }, n)
const adding = ref<Record<string, QuestionType | 'content' | 'group' | undefined>>({})
/** The page whose list of things to add is open, if any. */
const picking = ref<string | null>(null)

const questionItems = computed(() =>
  props.allowed.map((type) => ({
    value: type as QuestionType | 'content' | 'group',
    label: t(`forms.builder.types.${type}`),
  })),
)
const typeItems = computed(() => [
  ...questionItems.value,
  { value: 'content' as const, label: t('forms.builder.outline.text_block') },
  { value: 'group' as const, label: t('forms.builder.outline.group') },
])
const typeChoices = computed(() =>
  typeItems.value.map((choice) => ({ ...choice, icon: formsTypeIcon(choice.value) })),
)
/** When an item is shown, in words, if that depends on other answers. */
const logicOf = (item: Item) =>
  'visibleWhen' in item && item.visibleWhen
    ? formsConditionSentence(item.visibleWhen, def.value, t)
    : undefined
const requiredOf = (item: Item) => item.kind === 'question' && item.required === true
const typeOf = (item: Item) => (item.kind === 'question' ? item.type : item.kind)
/** The form's title and introduction, as the card at the top shows them. */
const formTitle = computed(() => def.value.presentation?.title?.trim() || t('forms.fill.untitled'))
const formIntro = computed(() => def.value.presentation?.introduction?.trim() ?? '')
function setPageTitle(page: Page, title: string) {
  // One undo step per run of typing, as in the page's details (useDetailsEdit).
  draft.apply(
    { definition: change<Page>(def.value, page.id, (p) => (p.title = title)) },
    `${page.id}:title`,
  )
}
function togglePicking(pageId: string) {
  picking.value = picking.value === pageId ? null : pageId
}
function addOf(into: string, choice: QuestionType | 'content' | 'group') {
  adding.value = { ...adding.value, [into]: choice }
  add(into)
  picking.value = null
}

const itemName = (item: Item) => {
  if (item.kind === 'content') return item.text || t('forms.builder.outline.empty_text')
  if (item.kind === 'row') return item.items.map((q) => q.label).join(' · ')
  return ('label' in item && item.label) || t('forms.fill.untitled')
}
const itemType = (item: Item) =>
  item.kind === 'question'
    ? t(`forms.builder.types.${item.type}`)
    : t(`forms.builder.kinds.${item.kind}`)
const pageName = (page: Page, index: number) =>
  page.title || t('forms.fill.page_n', { n: index + 1 })
const count = (id: string) => props.problems.get(id)?.filter((p) => p.level === 'error').length

function add(into: string) {
  const choice = adding.value[into]
  if (!choice) return
  const item =
    choice === 'content'
      ? blankContent(def.value)
      : choice === 'group'
        ? blankGroup(def.value)
        : blankQuestion(def.value, choice)
  draft.apply({ definition: addItem(def.value, into, item) })
  selected.value = item.id
  adding.value = { ...adding.value, [into]: undefined }
  announcement.value = t('forms.builder.outline.added')
  // The button pressed may be about to hide, so focus goes to the new row, whose tools follow.
  void focusFirst(idOf('pick', item.id))
}
/** Moves a question within its repeating group or pair; a pair keeps its two in either order. */
function shiftInner(parent: Group | Row, question: Question, by: number) {
  blocked.value = ''
  const at = parent.items.indexOf(question)
  const to = at + by
  if (to < 0 || to >= parent.items.length) return
  if (parent.kind === 'group') {
    draft.apply({ definition: moveItem(def.value, question.id, parent.id, to) })
  } else {
    const swapped: Definition = structuredClone(toRaw(def.value))
    for (const p of swapped.pages)
      for (const item of p.items)
        if (item.id === parent.id && item.kind === 'row') item.items.reverse()
    draft.apply({ definition: swapped })
  }
  announcement.value = t('forms.builder.outline.moved', { name: itemName(question) })
  void keepMoving(question.id, by)
}

// ---- calculations ----
const calculationName = (c: Calculation) => c.label || c.key
function newCalculation() {
  const made = addCalculation(def.value)
  draft.apply({ definition: made.def })
  selected.value = made.id
  announcement.value = t('forms.builder.calculations.added')
}
function shiftCalculation(c: Calculation, by: number) {
  blocked.value = ''
  draft.apply({ definition: moveCalculation(def.value, c.id, by) })
  announcement.value = t('forms.builder.outline.moved', { name: calculationName(c) })
  void keepMoving(c.id, by)
}
function dropCalculation(c: Calculation) {
  const name = calculationName(c)
  if (dependents(def.value, c.id).length > 0) {
    // Shown as well as said, as for questions (Robin, #183).
    blocked.value = t('forms.builder.outline.used_elsewhere', { name })
    announcement.value = blocked.value
    return
  }
  blocked.value = ''
  const all = (def.value.calculations ?? []).map((x) => x.id)
  const at = all.indexOf(c.id)
  draft.apply({ definition: removeCalculation(def.value, c.id) })
  if (selected.value === c.id) selected.value = all[at + 1] ?? all[at - 1] ?? 'form'
  announcement.value = t('forms.builder.outline.removed', { name })
  void focusFirst(
    all[at + 1] && idOf('pick', all[at + 1]!),
    all[at - 1] && idOf('pick', all[at - 1]!),
    `${uid}-add-calculation`,
  )
}
function newPage(after?: string) {
  const made = addPage(def.value, after)
  draft.apply({ definition: made.def })
  selected.value = made.id
  announcement.value = t('forms.builder.outline.page_added')
}
/** After a move, the same button again, or the other one once the item reaches an end. */
const keepMoving = (id: string, by: number) =>
  focusFirst(idOf(by < 0 ? 'up' : 'down', id), idOf(by < 0 ? 'down' : 'up', id), idOf('pick', id))
function shift(page: Page, item: Item, by: number) {
  blocked.value = ''
  const pages = def.value.pages
  const at = page.items.indexOf(item)
  const to = at + by
  if (to >= 0 && to < page.items.length) {
    draft.apply({ definition: moveItem(def.value, item.id, page.id, to) })
  } else {
    // Off the end of a page: onto the next or previous page.
    const other = pages[pages.indexOf(page) + by]
    if (!other) return
    draft.apply({
      definition: moveItem(def.value, item.id, other.id, by > 0 ? 0 : other.items.length),
    })
  }
  announcement.value = t('forms.builder.outline.moved', { name: itemName(item) })
  void keepMoving(item.id, by)
}
function shiftPage(page: Page, by: number) {
  blocked.value = ''
  const at = def.value.pages.indexOf(page)
  const to = at + by
  if (to < 0 || to >= def.value.pages.length) return
  draft.apply({ definition: movePage(def.value, page.id, to) })
  announcement.value = t('forms.builder.outline.moved', { name: pageName(page, at) })
  void keepMoving(page.id, by)
}
function newEnding() {
  const id = freshId(def.value, 'end')
  const next: Definition = {
    ...def.value,
    endings: [...(def.value.endings ?? []), { id, title: '', submits: false }],
  }
  draft.apply({ definition: next })
  selected.value = id
  announcement.value = t('forms.builder.outline.ending_added')
}
function removeEnding(id: string, name: string) {
  blocked.value = ''
  const all = def.value.endings ?? []
  const at = all.findIndex((e) => e.id === id)
  const after = [all[at + 1]?.id, all[at - 1]?.id]
  const endings = all.filter((e) => e.id !== id)
  const next: Definition = { ...def.value }
  if (endings.length) next.endings = endings
  else delete next.endings
  draft.apply({ definition: next })
  if (selected.value === id) selected.value = 'form'
  announcement.value = t('forms.builder.outline.removed', { name })
  void focusFirst(
    after[0] && idOf('pick', after[0]),
    after[1] && idOf('pick', after[1]),
    `${uid}-add-ending`,
  )
}
const endingName = (title: string) => title || t('forms.fill.untitled')
/** What else reads this item or page, or for a page, anything on it (Theo, #182). */
function usedBy(id: string, isPage: boolean): string[] {
  const page = isPage ? def.value.pages.find((p) => p.id === id) : undefined
  const own = def.value.pages.flatMap((p) => p.items).find((i) => i.id === id)
  const inside = new Set<string>([id])
  for (const item of page?.items ?? (own ? [own] : [])) {
    inside.add(item.id)
    if (item.kind === 'row' || item.kind === 'group') for (const q of item.items) inside.add(q.id)
  }
  return [...inside].flatMap((one) => dependents(def.value, one)).filter((d) => !inside.has(d))
}
function remove(id: string, name: string, isPage = false) {
  if (usedBy(id, isPage).length > 0) {
    blocked.value = t('forms.builder.outline.used_elsewhere', { name })
    announcement.value = blocked.value
    return
  }
  blocked.value = ''
  // Where focus goes once the row is gone: the next row, else the one before, else adding.
  const pages = def.value.pages
  const page = pages.find((p) => p.items.some((i) => i.id === id))
  const parent = pages
    .flatMap((p) => p.items)
    .find(
      (i): i is Group | Row =>
        (i.kind === 'group' || i.kind === 'row') && i.items.some((q) => q.id === id),
    )
  const siblings = isPage
    ? pages.map((p) => p.id)
    : parent
      ? parent.items.map((q) => q.id)
      : (page?.items.map((i) => i.id) ?? [])
  const at = siblings.indexOf(id)
  draft.apply({ definition: isPage ? removePage(def.value, id) : removeItem(def.value, id) })
  // The row now in its place is chosen, so its tools are there to carry on with.
  if (selected.value === id) selected.value = siblings[at + 1] ?? siblings[at - 1] ?? 'form'
  announcement.value = t('forms.builder.outline.removed', { name })
  void focusFirst(
    siblings[at + 1] && idOf('pick', siblings[at + 1]!),
    siblings[at - 1] && idOf('pick', siblings[at - 1]!),
    parent && idOf('pick', parent.id),
    page && `${uid}-add-${page.id}`,
  )
}
</script>

<template>
  <nav class="forms-outline" :aria-label="t('forms.builder.outline.label')">
    <p class="sr-only" role="status">{{ announcement }}</p>
    <UAlert
      v-if="blocked"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      :title="blocked"
      close
      @update:open="blocked = ''"
    />
    <button
      type="button"
      class="forms-outline__form"
      data-pick="form"
      :aria-current="selected === 'form' ? 'true' : undefined"
      @click="selected = 'form'"
    >
      <span class="forms-outline__eyebrow">{{ t('forms.builder.outline.form') }}</span>{{ ' ' }}
      <span class="forms-outline__form-title">{{ formTitle }}</span>{{ ' ' }}
      <span v-if="formIntro" class="forms-outline__form-intro">{{ formIntro }}</span>
      <UBadge
        v-if="count('form')"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :label="problemLabel(count('form')!)"
      />
    </button>
    <ol class="forms-outline__pages">
      <li
        v-for="(page, p) in def.pages"
        :key="page.id"
        class="forms-outline__page"
        :class="{ 'forms-outline__page--current': selected === page.id }"
      >
        <div class="forms-outline__page-head">
          <span class="forms-outline__eyebrow">
            {{ t('forms.builder.outline.page_n', { n: p + 1 }) }}
          </span>
          <UInput
            :model-value="page.title"
            variant="none"
            :disabled="locked"
            :placeholder="t('forms.builder.details.page_title')"
            :aria-label="t('forms.builder.outline.page_title', { n: p + 1 })"
            class="forms-outline__page-title"
            :ui="{ base: PAGE_TITLE }"
            @update:model-value="setPageTitle(page, String($event))"
          />
          <UBadge
            v-if="count(page.id)"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-alert"
            :label="problemLabel(count(page.id)!)"
          />
          <UButton
            :id="idOf('pick', page.id)"
            icon="i-lucide-settings-2"
            variant="ghost"
            size="sm"
            class="forms-outline__pick--page"
            :data-pick="page.id"
            :aria-current="selected === page.id ? 'true' : undefined"
            :aria-label="t('forms.builder.outline.page_details', { name: pageName(page, p) })"
            @click="selected = page.id"
          />
          <span v-if="!locked" class="forms-outline__tools">
            <UButton
              :id="idOf('up', page.id)"
              icon="i-lucide-arrow-up"
              variant="ghost"
              size="sm"
              :disabled="p === 0"
              :aria-label="t('forms.builder.outline.move_up', { name: pageName(page, p) })"
              @click="shiftPage(page, -1)"
            />
            <UButton
              :id="idOf('down', page.id)"
              icon="i-lucide-arrow-down"
              variant="ghost"
              size="sm"
              :disabled="p === def.pages.length - 1"
              :aria-label="t('forms.builder.outline.move_down', { name: pageName(page, p) })"
              @click="shiftPage(page, 1)"
            />
            <UButton
              icon="i-lucide-trash-2"
              variant="ghost"
              size="sm"
              color="error"
              :disabled="def.pages.length < 2"
              :aria-label="t('forms.builder.outline.remove', { name: pageName(page, p) })"
              @click="remove(page.id, pageName(page, p), true)"
            />
          </span>
        </div>
        <p v-if="page.routes?.length" class="forms-outline__routes">
          <UIcon name="i-lucide-git-branch" aria-hidden="true" />
          {{ t('forms.builder.outline.routes', { count: page.routes.length }, page.routes.length) }}
        </p>
        <ol class="forms-outline__items">
          <li v-for="(item, i) in page.items" :key="item.id" class="forms-outline__row">
            <FormsBuilderOutlineRow
              :prefix="uid"
              :item-id="item.id"
              :name="itemName(item)"
              :type="itemType(item)"
              :icon="formsTypeIcon(typeOf(item))"
              :required="requiredOf(item)"
              :logic="logicOf(item)"
              :count="count(item.id)"
              :current="selected === item.id"
              :tools="!locked"
              :can-up="p > 0 || i > 0"
              :can-down="p < def.pages.length - 1 || i < page.items.length - 1"
              @pick="selected = item.id"
              @up="shift(page, item, -1)"
              @down="shift(page, item, 1)"
              @remove="remove(item.id, itemName(item))"
            />
            <ol
              v-if="item.kind === 'group' || item.kind === 'row'"
              class="forms-outline__items forms-outline__inner"
            >
              <li v-for="(inner, n) in item.items" :key="inner.id" class="forms-outline__row">
                <FormsBuilderOutlineRow
                  :prefix="uid"
                  :item-id="inner.id"
                  :name="itemName(inner)"
                  :type="itemType(inner)"
                  :icon="formsTypeIcon(inner.type)"
                  :required="requiredOf(inner)"
                  :logic="logicOf(inner)"
                  :count="count(inner.id)"
                  :current="selected === inner.id"
                  :tools="!locked"
                  :can-up="n > 0"
                  :can-down="n < item.items.length - 1"
                  @pick="selected = inner.id"
                  @up="shiftInner(item, inner, -1)"
                  @down="shiftInner(item, inner, 1)"
                  @remove="remove(inner.id, itemName(inner))"
                />
              </li>
              <li v-if="item.kind === 'group' && !locked">
                <form class="forms-outline__add" @submit.prevent="add(item.id)">
                  <USelect
                    v-model="adding[item.id]"
                    :items="questionItems"
                    :placeholder="t('forms.builder.outline.add_question')"
                    :aria-label="t('forms.builder.outline.add_to', { name: itemName(item) })"
                    class="grow"
                  />
                  <UButton
                    type="submit"
                    variant="outline"
                    :disabled="!adding[item.id]"
                    :label="t('forms.builder.outline.add')"
                  />
                </form>
              </li>
            </ol>
          </li>
        </ol>
        <p v-if="!page.items.length" class="forms-outline__empty">
          {{ t('forms.builder.outline.empty_page') }}
        </p>
        <template v-if="!locked">
          <UButton
            :id="`${uid}-add-${page.id}`"
            icon="i-lucide-plus"
            variant="link"
            class="forms-outline__add-button"
            :aria-expanded="picking === page.id ? 'true' : 'false'"
            :aria-controls="idOf('choices', page.id)"
            :label="t('forms.builder.outline.add_to', { name: pageName(page, p) })"
            @click="togglePicking(page.id)"
          />
          <ul
            v-show="picking === page.id"
            :id="idOf('choices', page.id)"
            class="forms-outline__choices"
          >
            <li v-for="choice in typeChoices" :key="choice.value">
              <UButton
                :icon="choice.icon"
                variant="outline"
                color="neutral"
                size="sm"
                block
                class="forms-outline__choice justify-start"
                :label="choice.label"
                @click="addOf(page.id, choice.value)"
              />
            </li>
          </ul>
        </template>
      </li>
    </ol>
    <UButton
      v-if="!locked"
      icon="i-lucide-plus"
      variant="outline"
      :label="t('forms.builder.outline.add_page')"
      @click="newPage(def.pages.at(-1)?.id)"
    />
    <div class="forms-outline__extra">
      <h3 class="forms-outline__heading">{{ t('forms.builder.endings.heading') }}</h3>
      <p class="forms-settings__note">{{ t('forms.builder.endings.lead') }}</p>
      <ol class="forms-outline__items">
        <li v-for="ending in def.endings ?? []" :key="ending.id" class="forms-outline__row">
          <button
            :id="idOf('pick', ending.id)"
            type="button"
            class="forms-outline__pick"
            :data-pick="ending.id"
            :aria-current="selected === ending.id ? 'true' : undefined"
            @click="selected = ending.id"
          >
            <span class="forms-outline__icon" aria-hidden="true"
              ><UIcon name="i-lucide-flag"
            /></span>
            <span class="forms-outline__words">
              <span class="forms-outline__name">{{ endingName(ending.title) }}</span>
            </span>
            <UBadge
              v-if="count(ending.id)"
              color="error"
              variant="subtle"
              icon="i-lucide-circle-alert"
              :label="problemLabel(count(ending.id)!)"
            />
          </button>
          <UButton
            v-if="!locked"
            icon="i-lucide-trash-2"
            variant="ghost"
            size="xs"
            color="error"
            :aria-label="t('forms.builder.outline.remove', { name: endingName(ending.title) })"
            @click="removeEnding(ending.id, endingName(ending.title))"
          />
        </li>
      </ol>
      <UButton
        v-if="!locked"
        :id="`${uid}-add-ending`"
        icon="i-lucide-plus"
        variant="link"
        :label="t('forms.builder.endings.add')"
        @click="newEnding"
      />
    </div>
    <div class="forms-outline__extra">
      <h3 class="forms-outline__heading">{{ t('forms.builder.calculations.heading') }}</h3>
      <p class="forms-settings__note">{{ t('forms.builder.calculations.lead') }}</p>
      <ol class="forms-outline__items">
        <li v-for="(calc, c) in def.calculations ?? []" :key="calc.id" class="forms-outline__row">
          <FormsBuilderOutlineRow
            :prefix="uid"
            :item-id="calc.id"
            :name="calculationName(calc)"
            :type="t(`forms.builder.calculations.types.${calc.type}`)"
            icon="i-lucide-calculator"
            :count="count(calc.id)"
            :current="selected === calc.id"
            :tools="!locked"
            :can-up="c > 0"
            :can-down="c < (def.calculations?.length ?? 0) - 1"
            @pick="selected = calc.id"
            @up="shiftCalculation(calc, -1)"
            @down="shiftCalculation(calc, 1)"
            @remove="dropCalculation(calc)"
          />
        </li>
      </ol>
      <UButton
        v-if="!locked"
        :id="`${uid}-add-calculation`"
        icon="i-lucide-plus"
        variant="link"
        :label="t('forms.builder.calculations.add')"
        @click="newCalculation"
      />
    </div>
  </nav>
</template>

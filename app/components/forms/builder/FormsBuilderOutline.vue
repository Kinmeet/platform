<script setup lang="ts">
// The form's outline: its pages and what is on each, in order. Choosing one opens it in the
// details panel; buttons move, add and remove. Every change is a new definition, so it can be
// undone. Moving is by button rather than dragging, so it works the same from a keyboard.
import {
  addCalculation,
  addItem,
  addPage,
  blankContent,
  blankGroup,
  blankQuestion,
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

const def = computed(() => draft.definition.value)
const announcement = ref('')
const adding = ref<Record<string, QuestionType | 'content' | 'group' | undefined>>({})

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
}
/** Moves a question within its repeating group or pair; a pair keeps its two in either order. */
function shiftInner(parent: Group | Row, question: Question, by: number) {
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
  draft.apply({ definition: moveCalculation(def.value, c.id, by) })
  announcement.value = t('forms.builder.outline.moved', { name: calculationName(c) })
}
function dropCalculation(c: Calculation) {
  const name = calculationName(c)
  if (dependents(def.value, c.id).length > 0) {
    announcement.value = t('forms.builder.outline.used_elsewhere', { name })
    return
  }
  draft.apply({ definition: removeCalculation(def.value, c.id) })
  if (selected.value === c.id) selected.value = 'form'
  announcement.value = t('forms.builder.outline.removed', { name })
}
function newPage(after?: string) {
  const made = addPage(def.value, after)
  draft.apply({ definition: made.def })
  selected.value = made.id
  announcement.value = t('forms.builder.outline.page_added')
}
function shift(page: Page, item: Item, by: number) {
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
}
function shiftPage(page: Page, by: number) {
  const at = def.value.pages.indexOf(page)
  const to = at + by
  if (to < 0 || to >= def.value.pages.length) return
  draft.apply({ definition: movePage(def.value, page.id, to) })
  announcement.value = t('forms.builder.outline.moved', { name: pageName(page, at) })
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
  const endings = (def.value.endings ?? []).filter((e) => e.id !== id)
  const next: Definition = { ...def.value }
  if (endings.length) next.endings = endings
  else delete next.endings
  draft.apply({ definition: next })
  if (selected.value === id) selected.value = 'form'
  announcement.value = t('forms.builder.outline.removed', { name })
}
const endingName = (title: string) => title || t('forms.fill.untitled')
function remove(id: string, name: string, isPage = false) {
  if (dependents(def.value, id).length > 0) {
    announcement.value = t('forms.builder.outline.used_elsewhere', { name })
    return
  }
  draft.apply({ definition: isPage ? removePage(def.value, id) : removeItem(def.value, id) })
  if (selected.value === id) selected.value = 'form'
  announcement.value = t('forms.builder.outline.removed', { name })
}
</script>

<template>
  <nav class="forms-outline" :aria-label="t('forms.builder.outline.label')">
    <p class="sr-only" role="status">{{ announcement }}</p>
    <button
      type="button"
      class="forms-outline__pick"
      :aria-current="selected === 'form' ? 'true' : undefined"
      @click="selected = 'form'"
    >
      {{ t('forms.builder.outline.form') }}
      <UBadge v-if="count('form')" color="error" variant="subtle" :label="String(count('form'))" />
    </button>
    <ol class="forms-outline__pages">
      <li v-for="(page, p) in def.pages" :key="page.id" class="forms-outline__page">
        <div class="forms-outline__row">
          <button
            type="button"
            class="forms-outline__pick forms-outline__pick--page"
            :aria-current="selected === page.id ? 'true' : undefined"
            @click="selected = page.id"
          >
            {{ pageName(page, p) }}
            <UBadge
              v-if="count(page.id)"
              color="error"
              variant="subtle"
              :label="String(count(page.id))"
            />
          </button>
          <span v-if="!locked" class="forms-outline__tools">
            <UButton
              icon="i-lucide-arrow-up"
              variant="ghost"
              size="xs"
              :disabled="p === 0"
              :aria-label="t('forms.builder.outline.move_up', { name: pageName(page, p) })"
              @click="shiftPage(page, -1)"
            />
            <UButton
              icon="i-lucide-arrow-down"
              variant="ghost"
              size="xs"
              :disabled="p === def.pages.length - 1"
              :aria-label="t('forms.builder.outline.move_down', { name: pageName(page, p) })"
              @click="shiftPage(page, 1)"
            />
            <UButton
              icon="i-lucide-trash-2"
              variant="ghost"
              size="xs"
              color="error"
              :disabled="def.pages.length === 1"
              :aria-label="t('forms.builder.outline.remove', { name: pageName(page, p) })"
              @click="remove(page.id, pageName(page, p), true)"
            />
          </span>
        </div>
        <ol class="forms-outline__items">
          <li v-for="(item, i) in page.items" :key="item.id" class="forms-outline__row">
            <button
              type="button"
              class="forms-outline__pick"
              :aria-current="selected === item.id ? 'true' : undefined"
              @click="selected = item.id"
            >
              <span class="forms-outline__name">{{ itemName(item) }}</span>
              <span class="forms-outline__type">{{ itemType(item) }}</span>
              <UBadge
                v-if="count(item.id)"
                color="error"
                variant="subtle"
                :label="String(count(item.id))"
              />
            </button>
            <span v-if="!locked" class="forms-outline__tools">
              <UButton
                icon="i-lucide-arrow-up"
                variant="ghost"
                size="xs"
                :disabled="p === 0 && i === 0"
                :aria-label="t('forms.builder.outline.move_up', { name: itemName(item) })"
                @click="shift(page, item, -1)"
              />
              <UButton
                icon="i-lucide-arrow-down"
                variant="ghost"
                size="xs"
                :disabled="p === def.pages.length - 1 && i === page.items.length - 1"
                :aria-label="t('forms.builder.outline.move_down', { name: itemName(item) })"
                @click="shift(page, item, 1)"
              />
              <UButton
                icon="i-lucide-trash-2"
                variant="ghost"
                size="xs"
                color="error"
                :aria-label="t('forms.builder.outline.remove', { name: itemName(item) })"
                @click="remove(item.id, itemName(item))"
              />
            </span>
            <ol
              v-if="item.kind === 'group' || item.kind === 'row'"
              class="forms-outline__items forms-outline__inner"
            >
              <li v-for="(inner, n) in item.items" :key="inner.id" class="forms-outline__row">
                <button
                  type="button"
                  class="forms-outline__pick"
                  :aria-current="selected === inner.id ? 'true' : undefined"
                  @click="selected = inner.id"
                >
                  <span class="forms-outline__name">{{ itemName(inner) }}</span>
                  <span class="forms-outline__type">{{ itemType(inner) }}</span>
                  <UBadge
                    v-if="count(inner.id)"
                    color="error"
                    variant="subtle"
                    :label="String(count(inner.id))"
                  />
                </button>
                <span v-if="!locked" class="forms-outline__tools">
                  <UButton
                    icon="i-lucide-arrow-up"
                    variant="ghost"
                    size="xs"
                    :disabled="n === 0"
                    :aria-label="t('forms.builder.outline.move_up', { name: itemName(inner) })"
                    @click="shiftInner(item, inner, -1)"
                  />
                  <UButton
                    icon="i-lucide-arrow-down"
                    variant="ghost"
                    size="xs"
                    :disabled="n === item.items.length - 1"
                    :aria-label="t('forms.builder.outline.move_down', { name: itemName(inner) })"
                    @click="shiftInner(item, inner, 1)"
                  />
                  <UButton
                    icon="i-lucide-trash-2"
                    variant="ghost"
                    size="xs"
                    color="error"
                    :aria-label="t('forms.builder.outline.remove', { name: itemName(inner) })"
                    @click="remove(inner.id, itemName(inner))"
                  />
                </span>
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
        <form v-if="!locked" class="forms-outline__add" @submit.prevent="add(page.id)">
          <USelect
            v-model="adding[page.id]"
            :items="typeItems"
            :placeholder="t('forms.builder.outline.add_what')"
            :aria-label="t('forms.builder.outline.add_to', { name: pageName(page, p) })"
            class="grow"
          />
          <UButton
            type="submit"
            variant="outline"
            :disabled="!adding[page.id]"
            :label="t('forms.builder.outline.add')"
          />
        </form>
      </li>
    </ol>
    <UButton
      v-if="!locked"
      icon="i-lucide-plus"
      variant="outline"
      :label="t('forms.builder.outline.add_page')"
      @click="newPage(def.pages.at(-1)?.id)"
    />
    <div class="forms-outline__page">
      <h3 class="forms-outline__heading">{{ t('forms.builder.endings.heading') }}</h3>
      <p class="forms-settings__note">{{ t('forms.builder.endings.lead') }}</p>
      <ol class="forms-outline__items">
        <li v-for="ending in def.endings ?? []" :key="ending.id" class="forms-outline__row">
          <button
            type="button"
            class="forms-outline__pick"
            :aria-current="selected === ending.id ? 'true' : undefined"
            @click="selected = ending.id"
          >
            <span class="forms-outline__name">{{ endingName(ending.title) }}</span>
            <UBadge
              v-if="count(ending.id)"
              color="error"
              variant="subtle"
              :label="String(count(ending.id))"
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
        icon="i-lucide-plus"
        variant="outline"
        :label="t('forms.builder.endings.add')"
        @click="newEnding"
      />
    </div>
    <div class="forms-outline__page">
      <h3 class="forms-outline__heading">{{ t('forms.builder.calculations.heading') }}</h3>
      <p class="forms-settings__note">{{ t('forms.builder.calculations.lead') }}</p>
      <ol class="forms-outline__items">
        <li v-for="(calc, c) in def.calculations ?? []" :key="calc.id" class="forms-outline__row">
          <button
            type="button"
            class="forms-outline__pick"
            :aria-current="selected === calc.id ? 'true' : undefined"
            @click="selected = calc.id"
          >
            <span class="forms-outline__name">{{ calculationName(calc) }}</span>
            <span class="forms-outline__type">
              {{ t(`forms.builder.calculations.types.${calc.type}`) }}
            </span>
            <UBadge
              v-if="count(calc.id)"
              color="error"
              variant="subtle"
              :label="String(count(calc.id))"
            />
          </button>
          <span v-if="!locked" class="forms-outline__tools">
            <UButton
              icon="i-lucide-arrow-up"
              variant="ghost"
              size="xs"
              :disabled="c === 0"
              :aria-label="t('forms.builder.outline.move_up', { name: calculationName(calc) })"
              @click="shiftCalculation(calc, -1)"
            />
            <UButton
              icon="i-lucide-arrow-down"
              variant="ghost"
              size="xs"
              :disabled="c === (def.calculations?.length ?? 0) - 1"
              :aria-label="t('forms.builder.outline.move_down', { name: calculationName(calc) })"
              @click="shiftCalculation(calc, 1)"
            />
            <UButton
              icon="i-lucide-trash-2"
              variant="ghost"
              size="xs"
              color="error"
              :aria-label="t('forms.builder.outline.remove', { name: calculationName(calc) })"
              @click="dropCalculation(calc)"
            />
          </span>
        </li>
      </ol>
      <UButton
        v-if="!locked"
        icon="i-lucide-plus"
        variant="outline"
        :label="t('forms.builder.calculations.add')"
        @click="newCalculation"
      />
    </div>
  </nav>
</template>

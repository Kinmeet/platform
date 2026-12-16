// What every details panel of the form builder shares: the draft it edits, one edit helper that
// changes the chosen page, question, group or text block on a copy, and its "shown when" logic.
// Typing in one box is one undo step, so an edit may name its field.
//
// Every panel must render exactly one `h2#forms-details-heading`: the details section is named by
// it (`aria-labelledby` in FormsBuilderDetails.vue), so a panel without one leaves it unnamed.
import { change, earlier } from '#shared/forms/builder/edit'
import type { Condition, Content, Group, Page, Question } from '#shared/forms/engine'

type Editable = Page | Question | Content | Group

export function useDetailsEdit(selected: MaybeRefOrGetter<string>) {
  const draft = inject(FORM_DRAFT)!
  const { t } = useI18n()
  const def = computed(() => draft.definition.value)

  function edit<T extends Editable>(fn: (target: T) => void, field?: string) {
    const id = toValue(selected)
    draft.apply({ definition: change<T>(def.value, id, fn) }, field ? `${id}:${field}` : undefined)
  }
  /** The questions its "shown when" may read: those that come before it. */
  const before = computed(() => earlier(def.value, toValue(selected)))
  const sentence = (c: Condition | undefined) =>
    c ? formsConditionSentence(c, def.value, t) : t('forms.builder.logic.always')
  function setVisible(c: Condition | undefined) {
    edit<Editable>((target) => {
      if (c) target.visibleWhen = c
      else delete target.visibleWhen
    })
  }
  /** Sets an optional text, or takes it away when left empty. */
  function setOptional<T extends object>(target: T, key: keyof T, value: string) {
    if (value === '') Reflect.deleteProperty(target, key)
    else (target as Record<keyof T, unknown>)[key] = value
  }
  return { draft, def, t, edit, before, sentence, setVisible, setOptional }
}

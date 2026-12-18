import type { Ref } from 'vue'

/** What Nuxt UI's UInputDate and UInputTime expose: one component per part, literals included. */
export interface SegmentedField {
  inputsRef: ({ $el?: unknown } | null | undefined)[]
}

/**
 * Gives every part of a date or time field (day, month, year; hours, minutes) the field's error,
 * hint and required state, as well as its group (Robin, #435). Focus lands on a part, not on the
 * group, so the part is what a screen reader describes when someone tabs to it.
 *
 * Nuxt UI puts `aria-describedby` and `aria-invalid` on the field's group only, and
 * has no prop or slot for its parts, so they are set on the parts' elements after each render.
 * The component calling this must render again when these attributes change, which it does when
 * it binds `$attrs` with `inheritAttrs: false`. Reka UI's own `aria-invalid` (for a date outside a
 * minimum or maximum, marked `data-invalid`) is left alone.
 */
export function useSegmentAria(
  field: Readonly<Ref<SegmentedField | null | undefined>>,
  /** Taken as a prop rather than an attribute, so it never lands on the group. */
  ariaRequired: () => boolean | 'true' | 'false' | undefined,
) {
  const attrs = useAttrs()

  function set(el: HTMLElement, name: string, value: string | undefined) {
    if (value === undefined) el.removeAttribute(name)
    else if (el.getAttribute(name) !== value) el.setAttribute(name, value)
  }

  function apply() {
    const describedBy = attrs['aria-describedby']
    const invalid = attrs['aria-invalid'] === true || attrs['aria-invalid'] === 'true'
    const required = ariaRequired() === true || ariaRequired() === 'true'
    for (const part of field.value?.inputsRef ?? []) {
      const el = part?.$el
      if (!(el instanceof HTMLElement) || !el.isConnected) continue
      if (el.dataset.segment === 'literal') continue
      set(
        el,
        'aria-describedby',
        typeof describedBy === 'string' && describedBy ? describedBy : undefined,
      )
      if (!el.hasAttribute('data-invalid')) set(el, 'aria-invalid', invalid ? 'true' : undefined)
      set(el, 'aria-required', required ? 'true' : undefined)
    }
  }

  onMounted(apply)
  onUpdated(apply)
  watch(ariaRequired, apply, { flush: 'post' })
}

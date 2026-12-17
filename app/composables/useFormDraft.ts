import type { InjectionKey } from 'vue'
import type { Definition } from '#shared/forms/engine'
import type { FormSettings } from '#shared/forms/policy'

/**
 * The builder's working copy of a form (ADR-0011): its definition and settings, every step for
 * undo and redo, and saving. Each edit replaces the definition with a new one, and a change is
 * saved after a short quiet spell, with no Save button. If someone else saved first, saving stops
 * and says so, so nobody's work is overwritten. If the sign-in has ended, the change is kept and
 * the page says to sign in again (APP-03), rather than offering a retry that can't work alone.
 */
export type SaveState =
  'saved' | 'waiting' | 'saving' | 'changed' | 'pending' | 'failed' | 'signed_out'

interface Working {
  definition: Definition
  settings: FormSettings
}

const SAVE_AFTER = 800 // milliseconds of quiet before a save
const MERGE_WITHIN = 1500 // typing in one box within this many milliseconds is one undo step
const MOST_STEPS = 200 // undo steps kept while the page is open

/**
 * The refusal code in a failed request's body, wherever the route put it. A thrown `createError`
 * comes back from the built Worker as `{ error: true, …, data: { error: '<code>' } }`, so a
 * `true` at the top is not the code (#230).
 */
export function refusalOf(error: unknown): string | null {
  const data = (error as { data?: { error?: unknown; data?: { error?: unknown } } })?.data
  const code = typeof data?.error === 'string' ? data.error : data?.data?.error
  return typeof code === 'string' ? code : null
}

/** States where the change is still ours to send: Try again, or the next edit, sends it. */
const retryable = (state: SaveState) => state === 'failed' || state === 'signed_out'

export function useFormDraft(formId: string, start: Working & { revision: number }) {
  const working = shallowRef<Working>({ definition: start.definition, settings: start.settings })
  const revision = ref(start.revision)
  const state = ref<SaveState>('saved')
  const past = shallowRef<Working[]>([])
  const future = shallowRef<Working[]>([])
  let lastMerge: { name: string; at: number } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let running: Promise<void> | null = null
  let dirty = false

  async function save(): Promise<void> {
    while (dirty && (state.value === 'waiting' || retryable(state.value))) {
      dirty = false
      state.value = 'saving'
      try {
        const saved = await $fetch<{ ok: true; revision: number }>(
          `/api/admin/f/${encodeURIComponent(formId)}/draft`,
          {
            method: 'PUT',
            body: { revision: revision.value, ...working.value },
          },
        )
        revision.value = saved.revision
        state.value = dirty ? 'waiting' : 'saved'
      } catch (error) {
        const code = refusalOf(error)
        state.value =
          code === 'changed' || code === 'pending' || code === 'signed_out' ? code : 'failed'
        // Still unsaved, so Try again (after signing in again, if need be) sends it.
        dirty = retryable(state.value)
        return
      }
    }
  }
  function flush(): Promise<void> {
    if (timer) clearTimeout(timer)
    timer = null
    running = (running ?? Promise.resolve()).then(save).finally(() => {
      running = null
    })
    return running
  }
  function changed() {
    if (state.value === 'changed' || state.value === 'pending') return
    dirty = true
    state.value = 'waiting'
    if (timer) clearTimeout(timer)
    timer = setTimeout(flush, SAVE_AFTER)
  }

  /** Replaces the working copy. Edits with the same `merge` name close together are one undo step. */
  function apply(next: Partial<Working>, merge?: string) {
    const now = Date.now()
    const joined =
      merge !== undefined &&
      lastMerge !== null &&
      lastMerge.name === merge &&
      now - lastMerge.at < MERGE_WITHIN
    if (!joined) past.value = [...past.value, working.value].slice(-MOST_STEPS)
    future.value = []
    lastMerge = merge === undefined ? null : { name: merge, at: now }
    working.value = { ...working.value, ...next }
    changed()
  }
  function undo() {
    const previous = past.value.at(-1)
    if (!previous) return
    future.value = [working.value, ...future.value]
    past.value = past.value.slice(0, -1)
    lastMerge = null
    working.value = previous
    changed()
  }
  function redo() {
    const next = future.value[0]
    if (!next) return
    past.value = [...past.value, working.value]
    future.value = future.value.slice(1)
    lastMerge = null
    working.value = next
    changed()
  }

  /** Whether a change is not on the server yet, so leaving the page should ask first. */
  const unsaved = () => state.value === 'waiting' || state.value === 'saving' || dirty

  return {
    definition: computed(() => working.value.definition),
    settings: computed(() => working.value.settings),
    revision,
    state,
    canUndo: computed(() => past.value.length > 0),
    canRedo: computed(() => future.value.length > 0),
    apply,
    undo,
    redo,
    flush,
    unsaved,
  }
}

export type FormDraft = ReturnType<typeof useFormDraft>
export const FORM_DRAFT: InjectionKey<FormDraft> = Symbol('forms.draft')

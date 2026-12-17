<script setup lang="ts">
// The acting safeguarding lead's casework (#93, plan 09.4, SG6; design D, the founder, 16 December
// 2026): every item passed on, newest first, with where each is up to, and one item opened at a
// time in a slide-over. Only the lead and deputy get past the server, after a passkey check in the
// last five minutes; opening an item is recorded in the audit log before it is decrypted, and so
// is every status change and note. The list holds only what the database keeps in clear: the
// number, the time, whether it was opened, its status and when it last had a note. The decrypted
// text lives only in this page's memory while the slide-over is open: closing it, or five minutes
// without use, drops it. There is no copy, export, print or delete control, and nothing is cached.
import { CASE_STATUSES, NOTE_MAX, type CaseStatus } from '#shared/safeguarding/casework'

definePageMeta({ layout: 'admin' })

interface Summary {
  id: string
  handedOverAt: number
  opened: boolean
  status: CaseStatus
  lastNoteAt: number | null
}
interface Note {
  id: string
  text: string
  addedAt: number
  addedBy: { id: string; name: string }
}
interface Item {
  id: string
  sourceForm: string
  content: string
  receivedAt: number
  handedOverAt: number
  handedOverBy?: { id: string; name: string }
  status: CaseStatus
  notes: Note[]
}
interface Numbers {
  from: number
  to: number
  passedOn: number
  open: number
  closed: number
}

/** How long an open item may sit untouched before it leaves the screen. */
const IDLE_MS = 5 * 60 * 1000
// A minute's warning first, with a way to keep it open (WCAG 2.2.1).
const WARN_MS = 60 * 1000

const { t, te } = useI18n()
const route = useRoute()
const router = useRouter()

useHead({ title: () => t('admin.safeguarding.title') })

const { data: me } = useFetch<{ safeguardingUnopened?: number | 'unknown' | null }>(
  '/api/admin/me',
  { server: false, key: 'admin:me' },
)
const {
  data: list,
  error,
  status,
  refresh,
} = useFetch<{ ok: true; items: Summary[]; numbers: Numbers }>('/api/admin/safeguarding', {
  server: false,
  key: 'admin:safeguarding',
})
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))

function refusalText(code: string) {
  return te(`admin.safeguarding.refusals.${code}`)
    ? t(`admin.safeguarding.refusals.${code}`)
    : t('admin.safeguarding.refusals.failed')
}

const dateTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Europe/London',
})
const monthOnly = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'Europe/London' })
const monthYear = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/London',
})
const at = (seconds: number) => dateTime.format(new Date(seconds * 1000))

// Items are numbered oldest first, so a number stays the same as new ones arrive.
const items = computed(() => {
  const all = list.value?.items ?? []
  return all.map((item, n) => ({ ...item, number: all.length - n }))
})

/** Which items to show, kept in the address so a reload or a shared link keeps it. */
type Show = 'open' | 'closed' | 'all'
const show = computed<Show>(() => {
  const asked = route.query.show
  return asked === 'closed' || asked === 'all' ? asked : 'open'
})
const counts = computed(() => {
  const closed = items.value.filter((item) => item.status === 'closed').length
  return { open: items.value.length - closed, closed, all: items.value.length }
})
const shown = computed(() =>
  items.value.filter((item) =>
    show.value === 'all' ? true : (item.status === 'closed') === (show.value === 'closed'),
  ),
)
const filters = computed(() =>
  (['open', 'closed', 'all'] as const).map((key) => ({
    key,
    label: t(`admin.safeguarding.show.${key}`, { n: counts.value[key] }),
    active: show.value === key,
  })),
)
function pick(key: Show) {
  router.replace({ query: { ...route.query, show: key === 'open' ? undefined : key } })
}

const waiting = computed(() => {
  const unopened = me.value?.safeguardingUnopened
  return typeof unopened === 'number' ? unopened : null
})
const summary = computed(() => {
  const fresh = items.value.filter((item) => item.status === 'new').length
  const handling = items.value.filter((item) => item.status === 'handling').length
  return t('admin.safeguarding.summary', { fresh, handling })
})
const boardLine = computed(() => {
  const numbers = list.value?.numbers
  if (!numbers) return null
  const from = new Date(numbers.from * 1000)
  const last = new Date((numbers.to - 1) * 1000)
  return t('admin.safeguarding.board', {
    period: t('admin.safeguarding.period', {
      from: monthOnly.format(from),
      to: monthYear.format(last),
    }),
    passed: numbers.passedOn,
    open: numbers.open,
    closed: numbers.closed,
  })
})

// The open item. Only ever one, held in memory while the slide-over is open, and dropped with it.
const open = ref<Item | null>(null)
const number = ref<number | null>(null)
const opening = ref<string | null>(null)
const said = ref<{ text: string; stepUp: boolean } | null>(null)
const hidden = ref(false)
const panelOpen = computed({
  get: () => open.value !== null,
  set: (value: boolean) => {
    if (!value) closeItem()
  },
})
const content = computed(() => (open.value ? safeguardingContent(open.value.content) : null))

function sayRefusal(failure: unknown) {
  const code = refusalOf(failure) ?? 'failed'
  said.value = { text: refusalText(code), stepUp: code === 'step_up_required' }
}

// What happened inside the open item, said inside the slide-over: the page behind it is hidden
// from screen readers while it is open.
const panelSaid = ref<{ text: string; stepUp: boolean; ok: boolean } | null>(null)
function sayInPanel(failure: unknown) {
  const code = refusalOf(failure) ?? 'failed'
  const stepUp = code === 'step_up_required'
  panelSaid.value = {
    text: stepUp ? t('admin.safeguarding.step_up_again') : refusalText(code),
    stepUp,
    ok: false,
  }
}

// The fetched list is shallow (Nuxt 4), so a change to one row replaces the list for the page to see it.
function updateRow(id: string, change: Partial<Summary>) {
  if (!list.value) return
  list.value = {
    ...list.value,
    items: list.value.items.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)),
  }
}

async function openItem(summary: Summary & { number: number }) {
  // One opening at a time: each is recorded, so a second press must not send a second request.
  if (opening.value) return
  opening.value = summary.id
  said.value = null
  try {
    // Never retried: every opening is recorded, so one click is one opening. The one exception
    // is after the passkey re-check (#377): the refusal did nothing, so the second try is the
    // first that counts.
    const got = await withPasskeyCheck(() =>
      $fetch<{ ok: true; item: Item }>(
        `/api/admin/safeguarding/${encodeURIComponent(summary.id)}`,
        { retry: 0 },
      ),
    )
    open.value = got.item
    number.value = summary.number
    lastOpened.value = summary.id
    hidden.value = false
    updateRow(summary.id, { opened: true })
    noteText.value = ''
    noteError.value = null
    touch()
  } catch (failure) {
    sayRefusal(failure)
  } finally {
    opening.value = null
  }
}

// Focus goes back to the row's button the item was opened from (the slide-over has no trigger of
// its own to return to).
const lastOpened = ref<string | null>(null)
function focusRow() {
  const id = lastOpened.value
  if (!id) return
  nextTick(() => {
    const row = document.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`)
    if (row) return row.focus()
    // The row may have left the filter (closed under "Open"): fall back to the page heading.
    const heading = document.querySelector<HTMLElement>('main h1')
    if (!heading) return
    heading.tabIndex = -1
    heading.focus()
  })
}

function closeItem() {
  open.value = null
  number.value = null
  hidden.value = false
  noteText.value = ''
  panelSaid.value = null
  warning.value = false
  clearTimers()
}

// Five minutes without use in the slide-over (a key, a pointer, scrolling, focus moving or typing)
// closes it, with a warning and a way to keep it open a minute before.
let idle: ReturnType<typeof setTimeout> | null = null
let warn: ReturnType<typeof setTimeout> | null = null
const warning = ref(false)
function clearTimers() {
  if (idle) clearTimeout(idle)
  if (warn) clearTimeout(warn)
  idle = null
  warn = null
}
function touch() {
  clearTimers()
  warning.value = false
  if (!open.value) return
  warn = setTimeout(() => (warning.value = true), IDLE_MS - WARN_MS)
  idle = setTimeout(closedForIdle, IDLE_MS)
}
function closedForIdle() {
  const n = number.value
  closeItem()
  if (n !== null) said.value = { text: t('admin.safeguarding.idle_closed', { n }), stepUp: false }
}
// Scrolling the slide-over is use too. Scroll events don't bubble, so they are caught on the way down.
function scrolled() {
  if (open.value) touch()
}
onMounted(() => document.addEventListener('scroll', scrolled, { capture: true, passive: true }))
onBeforeUnmount(() => {
  clearTimers()
  document.removeEventListener('scroll', scrolled, { capture: true })
})

const changing = ref(false)
async function setStatus(next: CaseStatus) {
  const item = open.value
  if (!item || changing.value || item.status === next) return
  changing.value = true
  panelSaid.value = null
  touch()
  try {
    await withPasskeyCheck(() =>
      $fetch(`/api/admin/safeguarding/${encodeURIComponent(item.id)}/status`, {
        method: 'POST',
        body: { status: next },
        retry: 0,
      }),
    )
    item.status = next
    updateRow(item.id, { status: next })
    panelSaid.value = {
      text: t(`admin.safeguarding.status_done.${next}`),
      stepUp: false,
      ok: true,
    }
  } catch (failure) {
    sayInPanel(failure)
  } finally {
    changing.value = false
  }
}

const noteText = ref('')
const noteError = ref<string | null>(null)
const adding = ref(false)
const noteField = ref<{ textareaRef?: HTMLTextAreaElement | null } | null>(null)
// An error moves focus to the note, so its message (tied to the field) is read out.
function noteProblem(text: string) {
  noteError.value = text
  nextTick(() => noteField.value?.textareaRef?.focus())
}
async function addNote() {
  const item = open.value
  if (!item || adding.value) return
  const text = noteText.value.trim()
  touch()
  if (!text) return noteProblem(t('admin.safeguarding.notes.empty'))
  if (text.length > NOTE_MAX) {
    return noteProblem(t('admin.safeguarding.notes.too_long', { n: NOTE_MAX }))
  }
  noteError.value = null
  panelSaid.value = null
  adding.value = true
  try {
    // A refused note is kept on screen: the passkey re-check opens on this page (#377).
    const got = await withPasskeyCheck(() =>
      $fetch<{ ok: true; note: Note }>(
        `/api/admin/safeguarding/${encodeURIComponent(item.id)}/notes`,
        { method: 'POST', body: { text }, retry: 0 },
      ),
    )
    item.notes.push(got.note)
    noteText.value = ''
    updateRow(item.id, { lastNoteAt: got.note.addedAt })
    panelSaid.value = { text: t('admin.safeguarding.note_done'), stepUp: false, ok: true }
  } catch (failure) {
    const code = refusalOf(failure) ?? 'failed'
    if (code === 'step_up_required') sayInPanel(failure)
    else noteProblem(refusalText(code))
  } finally {
    adding.value = false
  }
}

const statusColour = (value: CaseStatus) =>
  value === 'new' ? 'warning' : value === 'handling' ? 'primary' : 'neutral'
</script>

<template>
  <div class="admin-page space-y-6">
    <div>
      <h1>{{ t('admin.safeguarding.title') }}</h1>
      <p v-if="refusal !== 'forbidden'" class="mt-2 max-w-[68ch]">
        {{ t('admin.safeguarding.lead') }}
      </p>
    </div>

    <div role="status" aria-live="polite">
      <UAlert
        v-if="said"
        color="error"
        variant="subtle"
        :title="said.stepUp ? t('admin.safeguarding.step_up_again') : said.text"
      >
        <template v-if="said.stepUp" #description>
          <AdminPasskeyCheckButton />
        </template>
      </UAlert>
    </div>

    <UAlert
      v-if="refusal === 'forbidden'"
      role="alert"
      color="neutral"
      variant="subtle"
      :title="refusalText('forbidden')"
    />

    <section
      v-else-if="refusal === 'step_up_required'"
      class="admin-band admin-band--gate"
      aria-labelledby="safeguarding-gate"
    >
      <span class="admin-band__icon" aria-hidden="true">
        <UIcon name="i-lucide-lock-keyhole" class="size-6" />
      </span>
      <div class="admin-band__text">
        <h2 id="safeguarding-gate" class="admin-band__title">
          {{
            waiting === null
              ? t('admin.safeguarding.gate.title_unknown')
              : t('admin.safeguarding.gate.title', { n: waiting }, waiting)
          }}
        </h2>
        <p class="text-sm">{{ t('admin.safeguarding.gate.why') }}</p>
      </div>
      <AdminPasskeyCheckButton focus-after="safeguarding-summary" />
    </section>

    <UAlert
      v-else-if="refusal"
      role="alert"
      color="error"
      variant="subtle"
      :title="refusalText(refusal)"
    >
      <!-- Trying again can't help once the sign-in has ended: the way on is to sign in again. -->
      <template v-if="isSignedOut(refusal)" #description>
        <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
      </template>
      <template v-else-if="canTryAgain(refusal)" #actions>
        <UButton :label="t('admin.safeguarding.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>

    <template v-else>
      <section class="admin-band" aria-labelledby="safeguarding-summary">
        <span class="admin-band__icon" aria-hidden="true">
          <UIcon name="i-lucide-shield-check" class="size-6" />
        </span>
        <div class="admin-band__text">
          <h2 id="safeguarding-summary" class="admin-band__title">
            <USkeleton v-if="isLoading(status, list)" class="h-7 w-56" />
            <template v-else>{{ summary }}</template>
          </h2>
          <p class="text-sm">{{ t('admin.safeguarding.recorded') }}</p>
        </div>
      </section>

      <div class="flex flex-wrap items-center justify-between gap-4">
        <div role="group" :aria-label="t('admin.safeguarding.show.label')" class="flex gap-2">
          <UButton
            v-for="filter in filters"
            :key="filter.key"
            size="sm"
            :variant="filter.active ? 'solid' : 'outline'"
            :color="filter.active ? 'primary' : 'neutral'"
            :aria-pressed="filter.active ? 'true' : 'false'"
            :label="filter.label"
            @click="pick(filter.key)"
          />
        </div>
        <p v-if="boardLine" class="text-sm text-muted">{{ boardLine }}</p>
      </div>

      <div v-if="isLoading(status, list)" class="space-y-3" aria-hidden="true">
        <USkeleton v-for="n in 3" :key="n" class="h-14 w-full" />
      </div>
      <p v-if="isLoading(status, list)" class="sr-only" role="status">
        {{ t('admin.safeguarding.loading') }}
      </p>

      <UEmpty
        v-else-if="shown.length === 0"
        icon="i-lucide-shield-check"
        :title="
          items.length === 0 ? t('admin.safeguarding.none') : t('admin.safeguarding.none_here')
        "
        variant="naked"
      />

      <div v-else class="admin-table-scroll">
        <table class="forms-table">
          <caption class="sr-only">
            {{
              t('admin.safeguarding.caption')
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ t('admin.safeguarding.columns.item') }}</th>
              <th scope="col">{{ t('admin.safeguarding.columns.passed_on') }}</th>
              <th scope="col">{{ t('admin.safeguarding.columns.status') }}</th>
              <th scope="col">{{ t('admin.safeguarding.columns.last_note') }}</th>
              <th scope="col">
                <span class="sr-only">{{ t('admin.safeguarding.columns.action') }}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in shown" :key="row.id">
              <th scope="row" class="sg-number">#{{ row.number }}</th>
              <td class="tabular-nums">{{ at(row.handedOverAt) }}</td>
              <td>
                <span class="flex flex-wrap gap-2">
                  <UBadge
                    variant="subtle"
                    :color="statusColour(row.status)"
                    :label="t(`admin.safeguarding.statuses.${row.status}`)"
                  />
                  <UBadge
                    v-if="!row.opened"
                    variant="outline"
                    color="warning"
                    :label="t('admin.safeguarding.new')"
                  />
                </span>
              </td>
              <td class="text-sm tabular-nums text-muted">
                {{ row.lastNoteAt ? at(row.lastNoteAt) : t('admin.safeguarding.no_notes') }}
              </td>
              <td class="text-right">
                <UButton
                  size="sm"
                  variant="outline"
                  color="neutral"
                  :aria-busy="opening === row.id ? 'true' : undefined"
                  :data-item="row.id"
                  :label="t('admin.safeguarding.open', { n: row.number })"
                  @click="openItem(row)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="text-sm text-muted">{{ t('admin.safeguarding.opening_note') }}</p>
    </template>

    <USlideover
      v-model:open="panelOpen"
      :title="number !== null ? t('admin.safeguarding.item_label', { n: number }) : ''"
      :description="
        open ? t('admin.safeguarding.heading', { when: at(open.handedOverAt) }) : undefined
      "
      :ui="{ content: 'max-w-xl', title: 'text-2xl' }"
      :content="{ onCloseAutoFocus: (event: Event) => (event.preventDefault(), focusRow()) }"
    >
      <template #body>
        <div
          v-if="open && content"
          class="space-y-6"
          @pointerdown="touch"
          @keydown="touch"
          @focusin="touch"
          @input="touch"
        >
          <p class="text-sm text-muted">{{ t('admin.safeguarding.you_opened') }}</p>
          <div role="status" aria-live="polite">
            <UAlert
              v-if="panelSaid"
              :color="panelSaid.ok ? 'success' : 'error'"
              variant="subtle"
              :title="panelSaid.text"
            >
              <template v-if="panelSaid.stepUp" #description>
                <AdminPasskeyCheckButton />
              </template>
            </UAlert>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span id="sg-status-label" class="text-sm font-bold">
              {{ t('admin.safeguarding.status_label') }}
            </span>
            <div role="group" aria-labelledby="sg-status-label" class="flex flex-wrap gap-2">
              <UButton
                v-for="value in CASE_STATUSES"
                :key="value"
                size="sm"
                :variant="open.status === value ? 'solid' : 'outline'"
                :color="open.status === value ? 'primary' : 'neutral'"
                :aria-pressed="open.status === value ? 'true' : 'false'"
                :aria-busy="changing ? 'true' : undefined"
                :label="t(`admin.safeguarding.statuses.${value}`)"
                @click="setStatus(value)"
              />
            </div>
            <UButton
              size="sm"
              variant="ghost"
              color="neutral"
              class="ms-auto"
              :icon="hidden ? 'i-lucide-eye' : 'i-lucide-eye-off'"
              :label="hidden ? t('admin.safeguarding.show_again') : t('admin.safeguarding.hide')"
              @click="hidden = !hidden"
            />
          </div>

          <div v-if="hidden" class="sg-hidden">
            <p class="font-bold">{{ t('admin.safeguarding.hidden') }}</p>
            <p class="text-sm text-muted">{{ t('admin.safeguarding.hidden_help') }}</p>
          </div>

          <template v-else>
            <section aria-labelledby="sg-wrote" class="space-y-3">
              <h3 id="sg-wrote">{{ t('admin.safeguarding.wrote') }}</h3>
              <p v-if="content.raw !== null" class="whitespace-pre-wrap sg-text">
                {{ visibleText(content.raw) }}
              </p>
              <p
                v-else-if="
                  content.rows.length === 0 &&
                  content.comments.length === 0 &&
                  content.mail.length === 0
                "
              >
                {{ t('admin.safeguarding.nothing') }}
              </p>
              <dl v-else-if="content.rows.length" class="sg-answers">
                <template v-for="(row, n) in content.rows" :key="n">
                  <dt>
                    {{ row.label ? visibleText(row.label) : t('admin.safeguarding.unlabelled') }}
                  </dt>
                  <dd class="whitespace-pre-wrap sg-text">{{ visibleText(row.text) }}</dd>
                </template>
              </dl>
              <template v-if="content.raw === null && content.comments.length">
                <h4>{{ t('admin.safeguarding.comments') }}</h4>
                <dl class="sg-answers">
                  <template v-for="(c, n) in content.comments" :key="n">
                    <dt>
                      {{
                        t('admin.safeguarding.comment_by', {
                          reviewer: visibleText(c.reviewer),
                          stage: visibleText(c.stage),
                        })
                      }}
                    </dt>
                    <dd class="whitespace-pre-wrap">{{ visibleText(c.comment) }}</dd>
                  </template>
                </dl>
              </template>
              <!-- Say hello emails that went across with the message (#411). -->
              <template v-if="content.raw === null && content.mail.length">
                <h4>{{ t('admin.safeguarding.mail') }}</h4>
                <dl class="sg-answers">
                  <template v-for="(m, n) in content.mail" :key="n">
                    <dt>
                      {{
                        m.at === null
                          ? t(`admin.safeguarding.mail_${m.direction}_undated`)
                          : t(`admin.safeguarding.mail_${m.direction}`, { when: at(m.at) })
                      }}
                    </dt>
                    <dd class="whitespace-pre-wrap sg-text">{{ visibleText(m.text) }}</dd>
                  </template>
                </dl>
              </template>
            </section>

            <details class="sg-source">
              <summary>{{ t('admin.safeguarding.source') }}</summary>
              <dl class="sg-answers">
                <template v-if="content.address">
                  <dt>{{ t('admin.safeguarding.address') }}</dt>
                  <dd>{{ visibleText(content.address) }}</dd>
                </template>
                <template v-if="content.form">
                  <dt>{{ t('admin.safeguarding.form') }}</dt>
                  <dd>{{ t('admin.safeguarding.form_path', { slug: content.form }) }}</dd>
                </template>
                <template v-if="content.version !== null">
                  <dt>{{ t('admin.safeguarding.version') }}</dt>
                  <dd>{{ content.version }}</dd>
                </template>
                <template v-if="open.handedOverBy">
                  <dt>{{ t('admin.safeguarding.handed_over_by') }}</dt>
                  <dd>{{ visibleText(open.handedOverBy.name) }}</dd>
                </template>
                <dt>{{ t('admin.safeguarding.received') }}</dt>
                <dd>{{ at(open.receivedAt) }}</dd>
              </dl>
            </details>

            <section aria-labelledby="sg-notes" class="space-y-3">
              <h3 id="sg-notes">{{ t('admin.safeguarding.notes.title') }}</h3>
              <p class="text-sm text-muted">{{ t('admin.safeguarding.notes.sealed') }}</p>
              <ol v-if="open.notes.length" class="sg-notes">
                <li v-for="note in open.notes" :key="note.id">
                  <span class="block text-sm font-bold text-muted">
                    {{
                      t('admin.safeguarding.notes.by', {
                        when: at(note.addedAt),
                        name: visibleText(note.addedBy.name),
                      })
                    }}
                  </span>
                  <span class="whitespace-pre-wrap">{{ visibleText(note.text) }}</span>
                </li>
              </ol>
              <form class="space-y-3" novalidate @submit.prevent="addNote">
                <UFormField
                  :label="t('admin.safeguarding.notes.add_label')"
                  :description="t('admin.safeguarding.notes.hint')"
                  :error="noteError ?? undefined"
                  name="note"
                >
                  <UTextarea
                    ref="noteField"
                    v-model="noteText"
                    :rows="3"
                    :maxlength="NOTE_MAX"
                    class="w-full"
                  />
                </UFormField>
                <UButton
                  type="submit"
                  variant="outline"
                  color="neutral"
                  :aria-busy="adding ? 'true' : undefined"
                  :label="t('admin.safeguarding.notes.add')"
                />
              </form>
            </section>
          </template>
        </div>
      </template>
      <template #footer>
        <div role="alert" class="w-full">
          <div v-if="warning" class="flex flex-wrap items-center gap-3">
            <p class="text-sm font-bold">{{ t('admin.safeguarding.idle_warning') }}</p>
            <UButton
              size="sm"
              color="primary"
              :label="t('admin.safeguarding.keep_open')"
              @click="touch"
            />
          </div>
        </div>
        <p v-if="!warning" class="text-sm text-muted">{{ t('admin.safeguarding.idle') }}</p>
      </template>
    </USlideover>
  </div>
</template>

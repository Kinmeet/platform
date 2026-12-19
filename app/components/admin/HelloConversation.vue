<script setup lang="ts">
// One say hello message as a conversation (the founder's choice of 16 December 2026): their
// message on the left, each reply we sent from hello@ on the right (#396), and the reply box and
// actions at the foot. It slides
// over the list from the side, so the list stays where it was. The answers come from the
// response's own route, which checks and audits the read; each action's route checks again.
import { helloFields } from '#shared/forms/hello'
import { otherKey, questionsOf, type Definition, type Value } from '#shared/forms/engine'

interface Detail {
  id: string
  receivedAt: number
  address: string | null
  answers: Record<string, unknown>
  moves: { transition: string; at: number }[]
}

interface MailItem {
  id: string
  direction: 'out' | 'in'
  text: string
  at: number
  byYou: boolean
}

const props = defineProps<{
  formId: string
  messageId: string | null
  /** When the list knows it: the date the message is deleted on. */
  deleteAfter?: number | null
  can: { reply: boolean; delete: boolean; handOver: boolean }
  /** Whether replies go out from hello@ here; null when sending isn't set up. */
  sending?: 'live' | 'capture' | null
}>()
const emit = defineEmits<{
  close: []
  /** Something was recorded: the words to say, and whether the message is gone from here. */
  changed: [text: string, gone: boolean]
}>()

const { t, te } = useI18n()
const route = useRoute()
const uid = useId()

const detail = ref<{ response: Detail; definition: Definition; mail: MailItem[] } | null>(null)
// An unsent reply is kept per message while the page is open, so switching to another message and
// back finds it again (D24). In memory only, never in the browser's storage: a reload loses it.
const drafts = useState<Record<string, string>>('admin:hello-drafts', () => ({}))
const draft = computed({
  get: () => (props.messageId ? (drafts.value[props.messageId] ?? '') : ''),
  set: (text: string) => {
    if (!props.messageId) return
    const { [props.messageId]: _old, ...rest } = drafts.value
    drafts.value = text ? { ...rest, [props.messageId]: text } : rest
  },
})
const unsent = computed(() => canSend.value && draft.value.trim() !== '')
const draftProblem = ref<string | null>(null)
const REPLY_MAX = 10_000
const HELLO_ADDRESS = 'hello@kinmeet.org.uk'
const loading = ref(false)
// What is under way, so only its own button shows a spinner while every button waits.
const busyWith = ref<'send' | 'mark' | 'confirm' | null>(null)
const busy = computed(() => busyWith.value !== null)
/** `code` is kept for a message that didn't load, so the alert can offer a way on (D6). */
const problem = ref<{ text: string; stepUp?: boolean; code?: string | null } | null>(null)
// What was just done, said inside the panel: the page behind it is hidden while it is open.
const done = ref<string | null>(null)
const confirm = ref<'delete' | 'hand_over' | 'close' | null>(null)
const base = computed(
  () =>
    `/api/admin/f/${encodeURIComponent(props.formId)}/responses/${encodeURIComponent(
      props.messageId ?? '',
    )}`,
)
const confirmLink = computed(
  () => `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(route.fullPath)}`,
)
const refusalText = (code: string | null) =>
  refusalMessage(code, { t, te }, [
    'forms.responses.refusals',
    'admin.areas.hello.refusals',
    BUILDER_REFUSALS,
  ])

/** Loads the message. `keep` refreshes it in place, without clearing what is on screen. */
async function load({ keep = false } = {}) {
  if (!keep) detail.value = null
  problem.value = null
  done.value = null
  confirm.value = null
  if (!props.messageId) return
  if (!keep) loading.value = true
  try {
    const got = await $fetch<{
      ok: true
      response: Detail
      version: { definition: Definition } | null
      mail?: MailItem[]
    }>(base.value)
    if (!got.version) throw new Error('no version')
    detail.value = {
      response: got.response,
      definition: got.version.definition,
      mail: got.mail ?? [],
    }
  } catch (failure) {
    const code = refusalOf(failure)
    problem.value = {
      text: code === 'not_found' ? t('admin.areas.hello.conversation.gone') : refusalText(code),
      code,
    }
  } finally {
    loading.value = false
  }
}
watch(
  () => props.messageId,
  () => {
    draftProblem.value = null
    return load()
  },
  { immediate: true },
)

const fields = computed(() => (detail.value ? helloFields(detail.value.definition) : null))
const answer = (id: string | null | undefined) => {
  const value = id ? detail.value?.response.answers[id] : undefined
  return typeof value === 'string' && value.trim() ? value.trim() : null
}
const name = computed(() => answer(fields.value?.name) ?? t('admin.areas.hello.unnamed'))
// Any answer besides the name and the message, so nothing someone wrote is missed before it is
// passed to safeguarding, which hands over the whole response (SG6, Ezra, #397).
const others = computed(() => {
  if (!detail.value || !fields.value) return []
  const shown = new Set([fields.value.name, fields.value.message])
  return questionsOf(detail.value.definition)
    .map(({ question }) => question)
    .filter((q) => !shown.has(q.id))
    .flatMap((q) => {
      const answers = detail.value!.response.answers
      const value = answers[q.id] as Value
      if (value === undefined || value === null || value === '') return []
      // In words, as the form showed them: an option's label rather than its id, an address as
      // lines, never raw JSON (D5).
      const other = answers[otherKey(q.id)]
      const shown = answerWords(t, q, value, typeof other === 'string' ? other : undefined)
      return shown.empty ? [] : [{ id: q.id, label: q.label, text: shown.text }]
    })
})
const replies = computed(
  () => detail.value?.response.moves.filter((m) => m.transition === '@replied') ?? [],
)
const lastReply = computed(() => replies.value.at(-1)?.at ?? null)
// What happened after their message, in order: each reply we sent, and each reply marked by hand.
// Sending a reply marks it replied in the same second, so that mark isn't shown twice.
const timeline = computed(() => {
  const mail = detail.value?.mail ?? []
  const sentAt = new Set(mail.filter((m) => m.direction === 'out').map((m) => m.at))
  return [
    ...mail.map((m) => ({ kind: 'mail' as const, key: m.id, at: m.at, mail: m })),
    ...replies.value
      .filter((r) => !sentAt.has(r.at))
      .map((r) => ({ kind: 'marked' as const, key: `marked-${r.at}`, at: r.at })),
  ].sort((a, b) => a.at - b.at)
})
const canSend = computed(() => props.can.reply && !!props.sending)

const date = adminLongDay
const when = adminWhen
const iso = (seconds: number) => new Date(seconds * 1000).toISOString()

const state = computed(() =>
  lastReply.value === null
    ? t('admin.areas.hello.conversation.waiting')
    : t('admin.areas.hello.conversation.replied', { date: date(lastReply.value) }),
)
const description = computed(() =>
  [detail.value?.response.address, state.value].filter(Boolean).join(' · '),
)

async function ask(which: 'delete' | 'hand_over' | 'close') {
  confirm.value = which
  await focusFirst(`${uid}-${which}-yes`)
}
async function cancel() {
  const was = confirm.value
  confirm.value = null
  // Back to the reply after "Keep writing"; otherwise to the button that asked.
  await focusFirst(was === 'close' ? `${uid}-reply` : `${uid}-${was}`)
}

async function act(path: string, body: Record<string, unknown> | undefined, said: string) {
  if (!props.messageId || busy.value) return
  busyWith.value = path === 'event' ? 'mark' : 'confirm'
  problem.value = null
  try {
    await $fetch(`${base.value}/${path}`, { method: 'POST', body })
    const gone = path !== 'event'
    // A reply to a message that is gone can't be sent, so its draft goes with it.
    if (gone) draft.value = ''
    emit('changed', said, gone)
    if (!gone) {
      await load({ keep: true })
      done.value = said
      // The buttons are enabled again first, so focus can go back to the one pressed (Robin).
      busyWith.value = null
      await focusFirst(`${uid}-mark`, `${uid}-thread`)
    }
  } catch (failure) {
    const code = refusalOf(failure)
    problem.value = { text: refusalText(code), stepUp: code === 'step_up_required' }
    busyWith.value = null
    await focusFirst(`${uid}-problem`)
  } finally {
    // Also cleared above, before focus moves: a disabled button can't take focus.
    busyWith.value = null
  }
}
const mark = () =>
  act(
    'event',
    { event: 'replied' },
    lastReply.value === null
      ? t('admin.areas.hello.conversation.marked_done')
      : t('admin.areas.hello.conversation.marked_again_done'),
  )
async function send() {
  if (!props.messageId || busy.value) return
  const text = draft.value.trim()
  if (!text) {
    problem.value = null
    draftProblem.value = t('admin.areas.hello.conversation.reply_empty')
    await focusFirst(`${uid}-reply`)
    return
  }
  draftProblem.value = null
  busyWith.value = 'send'
  problem.value = null
  try {
    const sent = await $fetch<{ ok: true; captured: boolean }>(`${base.value}/reply`, {
      method: 'POST',
      body: { text },
    })
    const said = sent.captured
      ? t('admin.areas.hello.conversation.sent_captured_done')
      : t('admin.areas.hello.conversation.sent_done')
    draft.value = ''
    emit('changed', said, false)
    await load({ keep: true })
    done.value = said
    busyWith.value = null
    await showLatest()
    await focusFirst(`${uid}-reply`)
  } catch (failure) {
    const code = refusalOf(failure)
    problem.value = { text: refusalText(code), stepUp: code === 'step_up_required' }
    busyWith.value = null
    await focusFirst(`${uid}-problem`)
  } finally {
    // Also cleared above, before focus moves: a disabled button can't take focus.
    busyWith.value = null
  }
}
/** Scrolls our newest reply into view, smoothly unless reduced motion is asked for. */
async function showLatest() {
  await nextTick()
  const ours = document.getElementById(`${uid}-thread`)?.querySelectorAll('.hello-conv__ours')
  const latest = ours?.[ours.length - 1]
  if (!latest || typeof latest.scrollIntoView !== 'function') return
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true
  latest.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
}
// Near the limit, say how much room is left, so a long paste isn't cut short without a word.
const nearLimit = computed(() => draft.value.length >= REPLY_MAX * 0.9)
const handOver = () => act('safeguarding', undefined, t('forms.responses.handed_over'))
const remove = () => act('delete', undefined, t('forms.responses.deleted'))

// Reka gives focus back to whatever had it, which may be gone; the page decides instead.
const onCloseAutoFocus = (event: Event) => event.preventDefault()

// Closing with a reply written but not sent asks first (D24), whether by Escape, a click outside
// or the close button. Asked again while the question is showing, it stays as it is.
function requestClose() {
  if (unsent.value) {
    if (confirm.value !== 'close') void ask('close')
    return
  }
  emit('close')
}
function closeAnyway() {
  confirm.value = null
  emit('close')
}
</script>

<template>
  <USlideover
    :open="messageId !== null"
    side="right"
    :title="detail ? name : t('admin.areas.hello.conversation.label')"
    :description="detail ? description : undefined"
    :content="{ onCloseAutoFocus }"
    :dismissible="!unsent"
    :ui="{
      // On a short screen (400% zoom, or a phone with its keyboard open) the whole panel scrolls
      // as one, so neither the conversation nor the buttons are squeezed out (Robin, #411).
      content: 'max-w-xl bg-(--colour-cream) [@media(max-height:30rem)]:overflow-y-auto',
      header: 'bg-(--colour-sand) border-b border-(--colour-rule)',
      body: 'p-0 sm:p-0 [@media(max-height:30rem)]:flex-none [@media(max-height:30rem)]:overflow-visible',
      // Otherwise the foot is capped and scrolls, so it never pushes the conversation away.
      footer:
        'block max-h-[40dvh] overflow-y-auto bg-(--colour-elevated) border-t border-(--colour-rule) [@media(max-height:30rem)]:max-h-none [@media(max-height:30rem)]:overflow-visible',
    }"
    @update:open="(open: boolean) => !open && requestClose()"
    @close:prevent="requestClose"
  >
    <template #body>
      <p v-if="loading" role="status" class="hello-conv__status">
        {{ t('admin.areas.hello.conversation.loading') }}
      </p>
      <ol
        v-else-if="detail"
        :id="`${uid}-thread`"
        tabindex="0"
        class="hello-conv__thread"
        :aria-label="t('admin.areas.hello.conversation.label')"
      >
        <li class="hello-conv__theirs">
          <span class="hello-conv__who">
            <time :datetime="iso(detail.response.receivedAt)">
              {{
                t('admin.areas.hello.conversation.their_message', {
                  name,
                  when: when(detail.response.receivedAt),
                })
              }}
            </time>
          </span>
          <p class="hello-bubble">
            {{ answer(fields?.message) ?? t('admin.areas.hello.no_preview') }}
          </p>
        </li>
        <li v-if="others.length" class="hello-conv__theirs">
          <div class="hello-conv__others">
            <p class="hello-conv__who">{{ t('admin.areas.hello.conversation.other_answers') }}</p>
            <dl>
              <div v-for="other in others" :key="other.id">
                <dt>{{ other.label }}</dt>
                <dd>{{ other.text }}</dd>
              </div>
            </dl>
          </div>
        </li>
        <template v-for="item in timeline" :key="item.key">
          <li
            v-if="item.kind === 'mail'"
            :class="item.mail.direction === 'out' ? 'hello-conv__ours' : 'hello-conv__theirs'"
          >
            <span class="hello-conv__who">
              <time :datetime="iso(item.at)">
                {{
                  item.mail.direction === 'in'
                    ? t('admin.areas.hello.conversation.their_message', {
                        name,
                        when: when(item.at),
                      })
                    : item.mail.byYou
                      ? t('admin.areas.hello.conversation.you_wrote', { when: when(item.at) })
                      : t('admin.areas.hello.conversation.team_wrote', { when: when(item.at) })
                }}
              </time>
            </span>
            <p
              class="hello-bubble"
              :class="{ 'hello-bubble--ours': item.mail.direction === 'out' }"
            >
              {{ item.mail.text }}
            </p>
          </li>
          <li v-else class="hello-conv__event">
            <time :datetime="iso(item.at)">
              {{ t('admin.areas.hello.conversation.marked', { when: when(item.at) }) }}
            </time>
          </li>
        </template>
        <li v-if="deleteAfter" class="hello-conv__event">
          {{ t('admin.areas.hello.conversation.deletes_on', { date: date(deleteAfter) }) }}
        </li>
      </ol>
    </template>

    <template #footer>
      <div class="hello-conv__foot">
        <div role="status" class="hello-conv__done">
          <UAlert v-if="done" color="success" variant="subtle" :title="done" />
        </div>
        <UAlert
          v-if="problem"
          :id="`${uid}-problem`"
          tabindex="-1"
          role="alert"
          color="error"
          variant="subtle"
          :title="problem.text"
        >
          <template v-if="problem.stepUp" #description>
            <a :href="confirmLink">{{ t('forms.builder.publish.confirm') }}</a>
          </template>
          <template
            v-else-if="problem.code !== undefined && isSignedOut(problem.code)"
            #description
          >
            <a :href="signInAgainLink(route.fullPath)">{{ t('admin.sign_in_again') }}</a>
          </template>
          <template v-if="problem.code !== undefined && canTryAgain(problem.code)" #actions>
            <UButton :label="t('forms.fill.try_again')" variant="outline" @click="load()" />
          </template>
        </UAlert>

        <div v-if="confirm === 'close'" class="hello-conv__check">
          <p :id="`${uid}-close-text`">
            {{ t('admin.areas.hello.conversation.close_check') }}
          </p>
          <div class="hello-conv__buttons">
            <UButton
              :id="`${uid}-close-yes`"
              :aria-describedby="`${uid}-close-text`"
              :label="t('admin.areas.hello.conversation.keep_writing')"
              @click="cancel"
            />
            <UButton
              variant="ghost"
              :label="t('admin.areas.hello.conversation.close_anyway')"
              @click="closeAnyway"
            />
          </div>
        </div>

        <div v-else-if="confirm" class="hello-conv__check" :class="`hello-conv__check--${confirm}`">
          <p :id="`${uid}-${confirm}-text`">
            {{ t(`admin.areas.hello.conversation.${confirm}_check`) }}
          </p>
          <div class="hello-conv__buttons">
            <UButton
              :id="`${uid}-${confirm}-yes`"
              :color="confirm === 'delete' ? 'error' : 'primary'"
              :loading="busyWith === 'confirm'"
              :disabled="busy"
              :aria-describedby="`${uid}-${confirm}-text`"
              :label="
                confirm === 'delete'
                  ? t('admin.areas.hello.conversation.delete_yes')
                  : t('forms.responses.hand_over_yes')
              "
              @click="confirm === 'delete' ? remove() : handOver()"
            />
            <UButton variant="ghost" :label="t('forms.responses.cancel')" @click="cancel" />
          </div>
        </div>

        <template v-else-if="detail">
          <form v-if="canSend" class="hello-conv__compose" novalidate @submit.prevent="send">
            <UFormField
              :label="t('admin.areas.hello.conversation.reply_label')"
              :description="
                t('admin.areas.hello.conversation.reply_hint', { address: HELLO_ADDRESS })
              "
              :help="
                nearLimit
                  ? t('admin.areas.hello.conversation.reply_count', {
                      count: draft.length.toLocaleString('en-GB'),
                      max: REPLY_MAX.toLocaleString('en-GB'),
                    })
                  : undefined
              "
              :error="draftProblem ?? undefined"
              :name="`${uid}-reply`"
              :ui="{ description: 'text-(--colour-text-muted)' }"
            >
              <!-- The test-site note is part of the box's description, so it is read with it. The
                   `description` prop above must stay: Nuxt UI adds the description to the box's
                   aria-describedby only when the prop is set, and the slot only changes the text. -->
              <template #description>
                {{ t('admin.areas.hello.conversation.reply_hint', { address: HELLO_ADDRESS }) }}
                <template v-if="sending === 'capture'">
                  {{ t('admin.areas.hello.conversation.reply_test_site') }}
                </template>
              </template>
              <UTextarea
                :id="`${uid}-reply`"
                v-model="draft"
                autoresize
                :rows="3"
                :maxrows="6"
                :maxlength="REPLY_MAX"
                class="w-full"
                @input="draftProblem = null"
              />
            </UFormField>
            <div class="hello-conv__buttons">
              <UButton
                type="submit"
                :loading="busyWith === 'send'"
                :disabled="busy"
                :label="t('admin.areas.hello.conversation.send')"
              />
            </div>
          </form>
          <p class="hello-conv__note">
            {{
              canSend
                ? t('admin.areas.hello.conversation.mark_elsewhere_note')
                : t('admin.areas.hello.conversation.reply_note')
            }}
          </p>
          <div class="hello-conv__buttons">
            <UButton
              v-if="can.reply"
              :id="`${uid}-mark`"
              :loading="busyWith === 'mark'"
              :disabled="busy"
              :variant="canSend ? 'outline' : 'solid'"
              :label="
                canSend
                  ? t('admin.areas.hello.conversation.mark_elsewhere')
                  : lastReply === null
                    ? t('admin.areas.hello.conversation.mark')
                    : t('admin.areas.hello.conversation.mark_again')
              "
              @click="mark"
            />
            <UButton
              v-if="can.handOver"
              :id="`${uid}-hand_over`"
              variant="ghost"
              :label="t('forms.responses.hand_over')"
              @click="ask('hand_over')"
            />
            <UButton
              v-if="can.delete"
              :id="`${uid}-delete`"
              variant="ghost"
              color="error"
              :label="t('forms.responses.delete')"
              @click="ask('delete')"
            />
          </div>
        </template>
      </div>
    </template>
  </USlideover>
</template>

<style scoped>
.hello-conv__status {
  padding: var(--space-5);
}
.hello-conv__thread {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  margin: 0;
  padding: var(--space-5);
  list-style: none;
}
/* Focusable so the keyboard can scroll it (Robin, #411); the ring sits inside, where the panel
   does not clip it. */
.hello-conv__thread:focus:not(:focus-visible) {
  outline: none;
}
.hello-conv__thread:focus-visible {
  outline-offset: -3px;
}
.hello-conv__theirs {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.hello-conv__who {
  margin: 0 var(--space-2) var(--space-1);
  font-size: 0.8125rem;
  color: var(--colour-text-muted);
}
.hello-bubble {
  max-width: 85%;
  margin: 0;
  padding: var(--space-3) var(--space-4);
  border: var(--border-thin);
  border-radius: 18px 18px 18px 4px;
  background: var(--colour-elevated);
  box-shadow: var(--shadow-button-small);
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.hello-conv__ours {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.hello-bubble--ours {
  border-radius: 18px 18px 4px 18px;
  background: var(--colour-sand);
}
.hello-conv__compose {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.hello-conv__others {
  max-width: 85%;
  margin: 0;
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--colour-rule);
  border-radius: var(--radius-field);
  background: var(--colour-elevated);
  font-size: var(--text-small);
}
.hello-conv__others dt {
  font-weight: var(--weight-bold);
}
.hello-conv__others dd {
  margin: 0 0 var(--space-2);
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.hello-conv__event {
  align-self: center;
  max-width: 40ch;
  font-size: 0.8125rem;
  color: var(--colour-text-muted);
  text-align: center;
}
.hello-conv__foot {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.hello-conv__note {
  font-size: 0.8125rem;
  color: var(--colour-text-muted);
}
.hello-conv__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.hello-conv__check {
  padding: var(--space-3) var(--space-4);
  border: var(--border-thin);
  border-radius: var(--radius-field);
}
.hello-conv__check--delete {
  border-color: var(--colour-error);
}
.hello-conv__check p {
  margin-bottom: var(--space-3);
}
</style>

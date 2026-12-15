<script setup lang="ts">
// The review of one response (ADR-0011 phase 3d, #173): how many reviews are in, the reader's own
// vote or marks if they review at this stage, and the result once they may see it. The server
// decides what each person may see (server/forms/reviews.ts); this only shows what it sends.
import { VOTES, stageOf, type Definition, type Vote } from '#shared/forms/engine'
import type { RoundView } from '#shared/forms/reviews'

const props = defineProps<{
  review: RoundView
  definition: Definition
  /** The response's address on the API, `/api/admin/f/<id>/responses/<rid>`. */
  path: string
  at: (seconds: number) => string
}>()
const emit = defineEmits<{
  /** Something changed: the page loads the response again and says `text`. */
  changed: [text: string]
  /** The reader declared a conflict, so the response closes. */
  conflicted: [text: string]
  failed: [code: string]
}>()
const { t } = useI18n()
const uid = useId()

const criteria = computed(
  () => stageOf(props.definition, props.review.stageKey)?.review?.criteria ?? [],
)
const canWrite = computed(
  () => props.review.reviewer && props.review.open && !props.review.released,
)

const vote = ref<Vote | undefined>(props.review.mine?.vote ?? undefined)
const marks = ref<Record<string, number | undefined>>({ ...props.review.mine?.scores })
const comment = ref(props.review.mine?.comment ?? '')
const busy = ref(false)
const confirmConflict = ref(false)
const confirmRelease = ref(false)
/** The review whose comment is being passed to safeguarding, while its check shows. */
const confirmPass = ref<string | null>(null)

const voteItems = computed(() =>
  VOTES.map((value) => ({ value, label: t(`forms.responses.review.votes.${value}`) })),
)
const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 })
const shown = (n: number | null) => (n === null ? '' : number.format(n))

async function send(path: string, method: 'PUT' | 'POST', body?: Record<string, unknown>) {
  busy.value = true
  try {
    await $fetch(`${props.path}/${path}`, { method, body })
    return true
  } catch (failure) {
    emit('failed', refusalOf(failure) ?? 'failed')
    return false
  } finally {
    busy.value = false
  }
}
async function save() {
  // A secret vote takes no comment (the server drops one anyway).
  const words = props.review.secret ? {} : { comment: comment.value }
  const body =
    props.review.mode === 'vote'
      ? { vote: vote.value, ...words }
      : { scores: marks.value, ...words }
  if (await send('review', 'PUT', body)) emit('changed', t('forms.responses.review.saved'))
}
async function ask(which: 'conflict' | 'release') {
  if (which === 'conflict') confirmConflict.value = true
  else confirmRelease.value = true
  await focusFirst(`${uid}-${which}-check`)
}
async function cancel(which: 'conflict' | 'release') {
  if (which === 'conflict') confirmConflict.value = false
  else confirmRelease.value = false
  await focusFirst(`${uid}-${which}`)
}
async function declare() {
  if (await send('review/conflict', 'POST'))
    emit('conflicted', t('forms.responses.review.conflict_done'))
}
async function release() {
  if (await send('review/release', 'POST'))
    emit('changed', t('forms.responses.review.release_done'))
}
async function askPass(id: string) {
  confirmPass.value = id
  await focusFirst(`${uid}-pass-${id}-check`)
}
async function cancelPass(id: string) {
  confirmPass.value = null
  await focusFirst(`${uid}-pass-${id}`)
}
async function pass(id: string) {
  if (await send(`review/${id}/safeguarding`, 'POST')) {
    confirmPass.value = null
    emit('changed', t('forms.responses.review.pass_done'))
  }
}
const voteName = (v: Vote | null) => (v ? t(`forms.responses.review.votes.${v}`) : '')
const marksText = (scores: Record<string, number>) =>
  criteria.value
    .map((c) => t('forms.responses.review.who_mark', { label: c.label, mark: scores[c.id] ?? '' }))
    .join('; ')
</script>

<template>
  <section class="forms-review" aria-labelledby="response-review-heading">
    <!-- The page moves focus here after a review changes, as the panel is drawn again (Robin, #196). -->
    <h3 id="response-review-heading" tabindex="-1">{{ t('forms.responses.review.heading') }}</h3>
    <p>
      {{
        t(`forms.responses.review.lead_${review.mode}`, {
          stage: review.stage,
        })
      }}
    </p>
    <ul class="forms-publish__problems">
      <li>{{ t('forms.responses.review.count', { n: review.submitted }) }}</li>
      <li v-if="review.conflicted">
        {{ t('forms.responses.review.conflicts', { n: review.conflicted }) }}
      </li>
      <li v-if="review.quorum !== null">
        {{
          t('forms.responses.review.quorum', {
            n: review.quorum,
            state: t(
              review.quorate
                ? 'forms.responses.review.quorate'
                : 'forms.responses.review.not_quorate',
            ),
          })
        }}
      </li>
    </ul>
    <p v-if="!review.open" class="forms-settings__note">
      {{ t('forms.responses.review.moved_on') }}
    </p>
    <p v-else-if="review.released" class="forms-settings__note">
      {{ t('forms.responses.review.released') }}
    </p>
    <p v-else-if="!review.inTheOpen" class="forms-settings__note">
      {{ t('forms.responses.review.hidden') }}
    </p>

    <template v-if="review.tally || review.summary">
      <h4>{{ t('forms.responses.review.result') }}</h4>
      <template v-if="review.tally">
        <p>{{ t('forms.responses.review.tally', { ...review.tally }) }}</p>
        <p>
          {{
            t(
              review.tally.passed
                ? 'forms.responses.review.passed'
                : 'forms.responses.review.not_passed',
            )
          }}
        </p>
        <p v-if="review.secret" class="forms-settings__note">
          {{ t('forms.responses.review.secret') }}
        </p>
      </template>
      <table v-if="review.summary" class="forms-review__table">
        <thead>
          <tr>
            <th scope="col">{{ t('forms.responses.review.criterion') }}</th>
            <th scope="col">{{ t('forms.responses.review.average') }}</th>
            <th scope="col">{{ t('forms.responses.review.range') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="line in review.summary.criteria" :key="line.id">
            <th scope="row">{{ line.label }}</th>
            <td>
              <template v-if="line.mean === null">{{
                t('forms.responses.review.no_marks')
              }}</template>
              <template v-else>
                {{ shown(line.mean) }} {{ t('forms.responses.review.out_of', { max: line.max }) }}
              </template>
            </td>
            <td>
              <template v-if="line.low !== null">{{ line.low }}–{{ line.high }}</template>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="review.summary && review.summary.total !== null">
        {{
          t('forms.responses.review.total', {
            total: shown(review.summary.total),
            outOf: review.summary.outOf,
          })
        }}
      </p>
      <template v-if="review.reviews?.length">
        <h4>{{ t('forms.responses.review.who') }}</h4>
        <ul class="forms-publish__problems">
          <li v-for="(r, n) in review.reviews" :key="n">
            {{
              review.mode === 'vote'
                ? t('forms.responses.review.who_vote', {
                    name: visibleText(r.name),
                    vote: voteName(r.vote),
                  })
                : t('forms.responses.review.who_scores', {
                    name: visibleText(r.name),
                    marks: marksText(r.scores),
                  })
            }}
            <template v-if="r.comment">
              {{ t('forms.responses.review.who_comment', { comment: visibleText(r.comment) }) }}
              <template v-if="review.handOver && r.id !== review.mine?.id">
                <UButton
                  v-if="confirmPass !== r.id"
                  :id="`${uid}-pass-${r.id}`"
                  variant="link"
                  :disabled="busy"
                  :label="t('forms.responses.review.pass_named', { name: visibleText(r.name) })"
                  @click="askPass(r.id)"
                />
                <span v-else role="group" :aria-labelledby="`${uid}-pass-${r.id}-check`">
                  <span :id="`${uid}-pass-${r.id}-check`" tabindex="-1">
                    {{ t('forms.responses.review.pass_check') }}
                  </span>
                  <UButton
                    :loading="busy"
                    :label="t('forms.responses.review.pass_yes')"
                    @click="pass(r.id)"
                  />
                  <UButton
                    variant="ghost"
                    :label="t('forms.responses.cancel')"
                    @click="cancelPass(r.id)"
                  />
                </span>
              </template>
            </template>
          </li>
        </ul>
      </template>
    </template>

    <template v-if="review.reviewer">
      <h4>{{ t('forms.responses.review.yours') }}</h4>
      <p v-if="review.mine?.status === 'submitted'">
        {{ t('forms.responses.review.handed_in', { when: at(review.mine.at) }) }}
      </p>
      <template v-if="review.mine?.comment">
        <p v-if="!canWrite">
          {{
            t('forms.responses.review.your_comment', { comment: visibleText(review.mine.comment) })
          }}
        </p>
        <div v-if="review.handOver" class="forms-publish__actions">
          <UButton
            v-if="confirmPass !== review.mine.id"
            :id="`${uid}-pass-${review.mine.id}`"
            variant="outline"
            :disabled="busy"
            :label="t('forms.responses.review.pass_own')"
            @click="askPass(review.mine.id)"
          />
          <div v-else role="group" :aria-labelledby="`${uid}-pass-${review.mine.id}-check`">
            <p :id="`${uid}-pass-${review.mine.id}-check`" tabindex="-1">
              {{ t('forms.responses.review.pass_check') }}
            </p>
            <UButton
              :loading="busy"
              :label="t('forms.responses.review.pass_yes')"
              @click="pass(review.mine.id)"
            />
            <UButton
              variant="ghost"
              :label="t('forms.responses.cancel')"
              @click="cancelPass(review.mine.id)"
            />
          </div>
        </div>
      </template>
      <form v-if="canWrite" class="forms-review__form" @submit.prevent="save">
        <URadioGroup
          v-if="review.mode === 'vote'"
          v-model="vote"
          :legend="t('forms.responses.review.vote')"
          :items="voteItems"
          required
        />
        <template v-else>
          <UFormField
            v-for="c in criteria"
            :key="c.id"
            :label="t('forms.responses.review.mark', { label: c.label, max: c.max })"
            required
          >
            <UInput
              v-model.number="marks[c.id]"
              type="number"
              inputmode="numeric"
              :min="0"
              :max="c.max"
              step="1"
              required
              class="w-32"
            />
          </UFormField>
        </template>
        <p v-if="review.secret" class="forms-settings__note">
          {{ t('forms.responses.review.no_comment_secret') }}
        </p>
        <UFormField
          v-else
          :label="t('forms.responses.review.comment')"
          :help="t('forms.responses.review.comment_help')"
        >
          <UTextarea v-model="comment" autoresize :maxlength="2000" class="w-full" />
        </UFormField>
        <div class="forms-publish__actions">
          <UButton
            type="submit"
            :loading="busy"
            :label="
              t(
                review.mine?.status === 'submitted'
                  ? 'forms.responses.review.change'
                  : 'forms.responses.review.save',
              )
            "
          />
        </div>
      </form>
      <div v-if="canWrite" class="forms-publish__actions">
        <UButton
          v-if="!confirmConflict"
          :id="`${uid}-conflict`"
          variant="outline"
          :disabled="busy"
          :label="t('forms.responses.review.conflict')"
          @click="ask('conflict')"
        />
        <div v-else role="group" :aria-labelledby="`${uid}-conflict-check`">
          <p :id="`${uid}-conflict-check`" tabindex="-1">
            {{ t('forms.responses.review.conflict_check') }}
          </p>
          <UButton
            :loading="busy"
            :label="t('forms.responses.review.conflict_yes')"
            @click="declare"
          />
          <UButton
            variant="ghost"
            :label="t('forms.responses.cancel')"
            @click="cancel('conflict')"
          />
        </div>
      </div>
    </template>

    <div v-if="review.decider && review.open && !review.released" class="forms-publish__actions">
      <UButton
        v-if="!confirmRelease"
        :id="`${uid}-release`"
        variant="outline"
        :disabled="busy"
        :label="t('forms.responses.review.release')"
        @click="ask('release')"
      />
      <div v-else role="group" :aria-labelledby="`${uid}-release-check`">
        <p :id="`${uid}-release-check`" tabindex="-1">
          {{ t('forms.responses.review.release_check') }}
        </p>
        <UButton
          :loading="busy"
          :label="t('forms.responses.review.release_yes')"
          @click="release"
        />
        <UButton variant="ghost" :label="t('forms.responses.cancel')" @click="cancel('release')" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.forms-review__table {
  border-collapse: collapse;
  margin-block: 0.5rem;
}
.forms-review__table th,
.forms-review__table td {
  border-block-end: 1px solid var(--ui-border);
  padding: 0.25rem 0.75rem 0.25rem 0;
  text-align: start;
}
.forms-review__form {
  display: grid;
  gap: 1rem;
  margin-block: 0.5rem 1rem;
}
</style>

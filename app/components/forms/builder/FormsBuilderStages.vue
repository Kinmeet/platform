<script setup lang="ts">
// A form's stages: where a response starts, the stages it can move through, and the moves between
// them that readers make on the responses screen. A move into an accepted or declined stage is a
// decision. Keys are made once and never follow the names, because stored responses keep them.
import { problemKey, type AnyProblem } from '#shared/forms/builder/problems'
import {
  STAGE_KINDS,
  isDecision,
  type Definition,
  type Mover,
  type Stage,
  type StageKind,
  type Transition,
  type Workflow,
} from '#shared/forms/engine'

const props = defineProps<{
  problems: Map<string, AnyProblem[]>
  locked: boolean
}>()
const draft = inject(FORM_DRAFT)!
const { t } = useI18n()

const def = computed(() => draft.definition.value)
const workflow = computed(() => (def.value.workflow?.stages.length ? def.value.workflow : null))
const announcement = ref('')
/** Moves the person answering makes need them signed in; system moves need a condition. Neither is offered yet. */
const MOVERS: Mover[] = ['staff']
const uid = useId()
const idOf = (part: string, key: string) => `${uid}-${part}-${key}`
/** After a move, the same button again, or the other one once it reaches an end. */
const keepMoving = (key: string, by: number) =>
  focusFirst(idOf(by < 0 ? 'up' : 'down', key), idOf(by < 0 ? 'down' : 'up', key))

function apply(fn: (w: Workflow) => void, field?: string) {
  const next: Definition = structuredClone(toRaw(def.value))
  if (!next.workflow) next.workflow = { stages: [], transitions: [] }
  fn(next.workflow)
  // Any change can make a move a decision or stop it being one (a stage's kind, a move's end), so
  // every move is tidied after each change, not only the one edited (Theo, #183).
  for (const m of next.workflow.transitions) keepReason(next.workflow, m)
  if (!next.workflow.stages.length) delete next.workflow
  draft.apply({ definition: next }, field)
}
function freshKey(prefix: string, taken: string[]) {
  let n = taken.length + 1
  while (taken.includes(`${prefix}_${n}`)) n++
  return `${prefix}_${n}`
}

function start() {
  const name = (key: string) => t(`forms.builder.stages.starter.${key}`)
  apply((w) => {
    w.stages = [
      { key: 'received', name: name('received'), kind: 'pending' },
      { key: 'in_review', name: name('in_review'), kind: 'in_review' },
      { key: 'approved', name: name('approved'), kind: 'approved' },
      { key: 'declined', name: name('declined'), kind: 'declined' },
    ]
    w.transitions = [
      {
        key: 'start_review',
        from: 'received',
        to: 'in_review',
        label: name('start_review'),
        who: 'staff',
      },
      {
        key: 'approve',
        from: 'in_review',
        to: 'approved',
        label: name('approve'),
        who: 'staff',
        needsReason: true,
      },
      {
        key: 'decline',
        from: 'in_review',
        to: 'declined',
        label: name('decline'),
        who: 'staff',
        needsReason: true,
      },
    ]
  })
  announcement.value = t('forms.builder.stages.started')
}
function removeAll() {
  apply((w) => {
    w.stages = []
    w.transitions = []
  })
  announcement.value = t('forms.builder.stages.removed_all')
}

// ---- stages ----
const kindItems = computed(() =>
  STAGE_KINDS.filter((k) => k !== 'returned').map((value) => ({
    value: value as StageKind,
    label: t(`forms.builder.stages.kinds.${value}`),
  })),
)
const stageName = (s: Stage | undefined, n: number) =>
  s?.name.trim() || t('forms.builder.stages.stage_n', { n: n + 1 })
function editStage(key: string, fn: (s: Stage) => void, field?: string) {
  apply(
    (w) => {
      const s = w.stages.find((x) => x.key === key)
      if (s) fn(s)
    },
    field ? `stage:${key}:${field}` : undefined,
  )
}
function addStage() {
  apply((w) => {
    w.stages.push({
      key: freshKey(
        'stage',
        w.stages.map((s) => s.key),
      ),
      name: '',
      kind: 'pending',
    })
  })
  announcement.value = t('forms.builder.stages.stage_added')
}
function shiftStage(index: number, by: number) {
  const key = workflow.value?.stages[index]?.key
  apply((w) => {
    const [moved] = w.stages.splice(index, 1)
    if (moved) w.stages.splice(index + by, 0, moved)
  })
  announcement.value = t('forms.builder.outline.moved', {
    name: stageName(workflow.value?.stages[index], index),
  })
  if (key) void keepMoving(key, by)
}
function removeStage(index: number) {
  const stage = workflow.value?.stages[index]
  if (!stage) return
  apply((w) => {
    w.stages.splice(index, 1)
    // A move to or from a stage that is gone goes with it.
    w.transitions = w.transitions.filter((m) => m.from !== stage.key && m.to !== stage.key)
  })
  announcement.value = t('forms.builder.outline.removed', { name: stageName(stage, index) })
  // The stage now in its place, else the one before, else adding one (Robin, #183).
  const keys = workflow.value?.stages.map((x) => x.key) ?? []
  void focusFirst(
    keys[index] && idOf('remove', keys[index]!),
    keys[index - 1] && idOf('remove', keys[index - 1]!),
    `${uid}-add-stage`,
  )
}
function setReview(key: string, review: Stage['review'], field?: string) {
  editStage(
    key,
    (s) => {
      if (review) s.review = review
      else delete s.review
    },
    field ? `review:${field}` : undefined,
  )
}
function setStatus(key: string, value: string) {
  editStage(
    key,
    (s) => {
      if (value) s.status = value
      else delete s.status
    },
    'status',
  )
}

// ---- moves ----
const stageItems = computed(() =>
  (workflow.value?.stages ?? []).map((s, n) => ({ value: s.key, label: stageName(s, n) })),
)
const moverItems = computed(() =>
  MOVERS.map((value) => ({ value, label: t(`forms.builder.stages.movers.${value}`) })),
)
const moveName = (m: Transition, n: number) =>
  m.label.trim() || t('forms.builder.stages.move_n', { n: n + 1 })
function editMove(key: string, fn: (m: Transition) => void, field?: string) {
  apply(
    (w) => {
      const m = w.transitions.find((x) => x.key === key)
      if (m) fn(m)
    },
    field ? `move:${key}:${field}` : undefined,
  )
}
/**
 * Every decision asks for a reason, as the server requires (ADR-0011), so the author can't turn it
 * off; any other move doesn't ask (Theo and Ezra, #183).
 */
function keepReason(w: Workflow, m: Transition) {
  if (isDecision({ ...def.value, workflow: w }, m)) m.needsReason = true
  else delete m.needsReason
}
function addMove() {
  const stages = workflow.value?.stages ?? []
  if (stages.length < 2) return
  apply((w) => {
    w.transitions.push({
      key: freshKey(
        'move',
        w.transitions.map((m) => m.key),
      ),
      from: stages[0]!.key,
      to: stages[1]!.key,
      label: '',
      who: 'staff',
    })
  })
  announcement.value = t('forms.builder.stages.move_added')
}
function removeMove(index: number) {
  const move = workflow.value?.transitions[index]
  if (!move) return
  apply((w) => {
    w.transitions.splice(index, 1)
  })
  announcement.value = t('forms.builder.outline.removed', { name: moveName(move, index) })
  const keys = workflow.value?.transitions.map((x) => x.key) ?? []
  void focusFirst(
    keys[index] && idOf('remove', keys[index]!),
    keys[index - 1] && idOf('remove', keys[index - 1]!),
    `${uid}-add-move`,
  )
}
function setTo(key: string, to: string) {
  apply((w) => {
    const m = w.transitions.find((x) => x.key === key)
    if (!m) return
    m.to = to
  })
}
const decides = (m: Transition) => isDecision(def.value, m)
const problemsOf = (key: string) => props.problems.get(key) ?? []
/** Problems say which kind they are in words and an icon, not colour alone (Robin, #183). */
const problemTitle = (problem: AnyProblem) =>
  t('forms.builder.problem_title', {
    level: t(`forms.builder.problem_level.${problem.level}`),
    text: t(problemKey(problem), problem.params ?? {}),
  })
const problemIcon = (problem: AnyProblem) =>
  problem.level === 'error' ? 'i-lucide-circle-x' : 'i-lucide-triangle-alert'
/** Each stage and move is a group named by its number and name, so its fields are told apart. */
const stageLegend = (s: Stage, n: number) =>
  s.name.trim()
    ? t('forms.builder.stages.stage_named', { n: n + 1, name: s.name.trim() })
    : t('forms.builder.stages.stage_n', { n: n + 1 })
const moveLegend = (m: Transition, n: number) =>
  m.label.trim()
    ? t('forms.builder.stages.move_named', { n: n + 1, name: m.label.trim() })
    : t('forms.builder.stages.move_n', { n: n + 1 })
</script>

<template>
  <section class="forms-stages" aria-labelledby="forms-stages-heading">
    <p class="sr-only" role="status">{{ announcement }}</p>
    <h2 id="forms-stages-heading">{{ t('forms.builder.stages.heading') }}</h2>

    <template v-if="!workflow">
      <p>{{ t('forms.builder.stages.none') }}</p>
      <UButton
        v-if="!locked"
        icon="i-lucide-plus"
        variant="outline"
        :label="t('forms.builder.stages.start')"
        @click="start"
      />
    </template>

    <fieldset v-else :disabled="locked" class="forms-details__fields">
      <p class="forms-settings__note">{{ t('forms.builder.stages.lead') }}</p>

      <h3>{{ t('forms.builder.stages.stages') }}</h3>
      <ol class="forms-stages__list">
        <li v-for="(stage, n) in workflow.stages" :key="stage.key">
          <fieldset class="forms-stages__item">
            <legend class="forms-stages__legend">{{ stageLegend(stage, n) }}</legend>
            <ul v-if="problemsOf(stage.key).length" class="forms-details__problems">
              <li v-for="(problem, p) in problemsOf(stage.key)" :key="p">
                <UAlert
                  :color="problem.level === 'error' ? 'error' : 'warning'"
                  :icon="problemIcon(problem)"
                  variant="subtle"
                  :title="problemTitle(problem)"
                />
              </li>
            </ul>
            <p v-if="n === 0" class="forms-settings__note">{{ t('forms.builder.stages.first') }}</p>
            <div class="forms-details__option">
              <UFormField :label="t('forms.builder.stages.name')" required class="grow">
                <UInput
                  :model-value="stage.name"
                  class="w-full"
                  @update:model-value="
                    editStage(stage.key, (s) => (s.name = String($event)), 'name')
                  "
                />
              </UFormField>
              <UFormField :label="t('forms.builder.stages.kind')">
                <USelect
                  :model-value="stage.kind"
                  :items="kindItems"
                  class="w-48"
                  @update:model-value="editStage(stage.key, (s) => (s.kind = $event as StageKind))"
                />
              </UFormField>
            </div>
            <UFormField
              :label="t('forms.builder.stages.status')"
              :help="t('forms.builder.stages.status_help')"
            >
              <UInput
                :model-value="stage.status ?? ''"
                class="w-full"
                @update:model-value="setStatus(stage.key, String($event))"
              />
            </UFormField>
            <FormsBuilderReview
              v-if="stage.kind === 'in_review' || stage.review"
              :stage="stage"
              :locked="locked"
              @change="(review, field) => setReview(stage.key, review, field)"
            />
            <div v-if="!locked" class="forms-outline__tools">
              <UButton
                :id="idOf('up', stage.key)"
                icon="i-lucide-arrow-up"
                variant="ghost"
                size="xs"
                :disabled="n === 0"
                :aria-label="t('forms.builder.outline.move_up', { name: stageName(stage, n) })"
                @click="shiftStage(n, -1)"
              />
              <UButton
                :id="idOf('down', stage.key)"
                icon="i-lucide-arrow-down"
                variant="ghost"
                size="xs"
                :disabled="n === workflow.stages.length - 1"
                :aria-label="t('forms.builder.outline.move_down', { name: stageName(stage, n) })"
                @click="shiftStage(n, 1)"
              />
              <UButton
                :id="idOf('remove', stage.key)"
                icon="i-lucide-trash-2"
                variant="ghost"
                size="xs"
                color="error"
                :disabled="workflow.stages.length === 1"
                :aria-label="t('forms.builder.outline.remove', { name: stageName(stage, n) })"
                @click="removeStage(n)"
              />
            </div>
          </fieldset>
        </li>
      </ol>
      <UButton
        v-if="!locked"
        :id="`${uid}-add-stage`"
        icon="i-lucide-plus"
        variant="outline"
        :label="t('forms.builder.stages.add_stage')"
        @click="addStage"
      />

      <h3>{{ t('forms.builder.stages.moves') }}</h3>
      <p class="forms-settings__note">{{ t('forms.builder.stages.moves_help') }}</p>
      <ol class="forms-stages__list">
        <li v-for="(move, n) in workflow.transitions" :key="move.key">
          <fieldset class="forms-stages__item">
            <legend class="forms-stages__legend">{{ moveLegend(move, n) }}</legend>
            <ul v-if="problemsOf(move.key).length" class="forms-details__problems">
              <li v-for="(problem, p) in problemsOf(move.key)" :key="p">
                <UAlert
                  :color="problem.level === 'error' ? 'error' : 'warning'"
                  :icon="problemIcon(problem)"
                  variant="subtle"
                  :title="problemTitle(problem)"
                />
              </li>
            </ul>
            <UFormField
              :label="t('forms.builder.stages.move_label')"
              :help="t('forms.builder.stages.move_label_help')"
              required
            >
              <UInput
                :model-value="move.label"
                class="w-full"
                @update:model-value="editMove(move.key, (m) => (m.label = String($event)), 'label')"
              />
            </UFormField>
            <div class="forms-details__option">
              <UFormField :label="t('forms.builder.stages.from')" class="grow">
                <USelect
                  :model-value="move.from"
                  :items="stageItems"
                  class="w-full"
                  @update:model-value="editMove(move.key, (m) => (m.from = String($event)))"
                />
              </UFormField>
              <UFormField :label="t('forms.builder.stages.to')" class="grow">
                <USelect
                  :model-value="move.to"
                  :items="stageItems"
                  class="w-full"
                  @update:model-value="setTo(move.key, String($event))"
                />
              </UFormField>
            </div>
            <UFormField v-if="MOVERS.includes(move.who)" :label="t('forms.builder.stages.who')">
              <USelect
                :model-value="move.who"
                :items="moverItems"
                class="w-full"
                @update:model-value="editMove(move.key, (m) => (m.who = $event as Mover))"
              />
            </UFormField>
            <p v-else class="forms-settings__note">
              {{ t(`forms.builder.stages.movers.${move.who}`) }}
            </p>
            <p v-if="decides(move)" class="forms-settings__note">
              {{ t('forms.builder.stages.decision_reason') }}
            </p>
            <UButton
              v-if="!locked"
              :id="idOf('remove', move.key)"
              icon="i-lucide-trash-2"
              variant="ghost"
              size="xs"
              color="error"
              :aria-label="t('forms.builder.outline.remove', { name: moveName(move, n) })"
              @click="removeMove(n)"
            />
          </fieldset>
        </li>
      </ol>
      <UButton
        v-if="!locked && workflow.stages.length > 1"
        :id="`${uid}-add-move`"
        icon="i-lucide-plus"
        variant="outline"
        :label="t('forms.builder.stages.add_move')"
        @click="addMove"
      />

      <div v-if="!locked" class="forms-stages__end">
        <UButton
          color="error"
          variant="ghost"
          :label="t('forms.builder.stages.remove_all')"
          @click="removeAll"
        />
      </div>
    </fieldset>
  </section>
</template>

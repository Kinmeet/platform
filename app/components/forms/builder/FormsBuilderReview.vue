<script setup lang="ts">
// The review a stage of the kind "being reviewed" asks for (ADR-0011 phase 3d, #173): a vote or
// marks, by the holders of one of the form's reader roles that may read responses. Kinmeet has no
// list of people, so reviewers are always a role. Each change goes back to the stages editor whole.
import { rolePermissions } from '#shared/auth/permissions'
import {
  PASS_MARKS,
  REVIEW_MODES,
  type Criterion,
  type PassMark,
  type Review,
  type ReviewMode,
  type Stage,
} from '#shared/forms/engine'
import type { P4Role } from '#shared/privacy/roles'

const props = defineProps<{ stage: Stage; locked: boolean }>()
const emit = defineEmits<{ change: [review: Review | undefined, field?: string] }>()
const draft = inject(FORM_DRAFT)!
const { t } = useI18n()
const uid = useId()

/** The form's readers who may read responses at all: only they can review (`reviewer-cannot-read`). */
const roleItems = computed(() =>
  (draft.settings.value.readers as readonly P4Role[])
    .filter((role) => rolePermissions[role]?.includes('submissions.read'))
    .map((role) => ({ value: role, label: t(`forms.builder.roles.${role}`) })),
)
const modeItems = computed(() =>
  REVIEW_MODES.map((value) => ({ value, label: t(`forms.builder.review.modes.${value}`) })),
)
const passItems = computed(() =>
  PASS_MARKS.map((value) => ({ value, label: t(`forms.builder.review.pass_marks.${value}`) })),
)
const review = computed(() => props.stage.review)
const reviewerRole = computed(() => review.value?.reviewers.role as P4Role | undefined)
const announcement = ref('')

function change(fn: (r: Review) => void, field?: string) {
  if (!review.value) return
  const next = structuredClone(toRaw(review.value))
  fn(next)
  emit('change', next, field)
}
function turnOn(on: boolean) {
  if (!on) return emit('change', undefined)
  emit('change', {
    mode: 'vote',
    reviewers: { role: roleItems.value[0]?.value },
    pass: 'majority',
    quorum: 1,
  })
}
function setMode(mode: ReviewMode) {
  change((r) => {
    r.mode = mode
    if (mode === 'vote') {
      delete r.criteria
      r.pass ??= 'majority'
      r.quorum ??= 1
    } else {
      delete r.pass
      delete r.quorum
      delete r.secret
      r.criteria ??= [{ id: 'c1', label: '', max: 5 }]
    }
  })
}
function freshId(taken: Criterion[]) {
  let n = taken.length + 1
  while (taken.some((c) => c.id === `c${n}`)) n++
  return `c${n}`
}
function addCriterion() {
  change((r) => {
    const list = (r.criteria ??= [])
    list.push({ id: freshId(list), label: '', max: 5 })
  })
  announcement.value = t('forms.builder.review.criterion_added')
}
function removeCriterion(index: number) {
  const gone = review.value?.criteria?.[index]
  change((r) => {
    r.criteria?.splice(index, 1)
  })
  announcement.value = t('forms.builder.outline.removed', {
    name: gone?.label.trim() || t('forms.builder.review.criterion_n', { n: index + 1 }),
  })
  const ids = review.value?.criteria?.map((c) => c.id) ?? []
  void focusFirst(
    ids[index] && `${uid}-remove-${ids[index]}`,
    ids[index - 1] && `${uid}-remove-${ids[index - 1]}`,
    `${uid}-add-criterion`,
  )
}
function editCriterion(id: string, fn: (c: Criterion) => void, field?: string) {
  change(
    (r) => {
      const c = r.criteria?.find((x) => x.id === id)
      if (c) fn(c)
    },
    field ? `${id}:${field}` : undefined,
  )
}
/** A whole number within its range, or the nearest one; anything else leaves it as it was. */
function whole(value: unknown, min: number, max: number): number | undefined {
  const n = Number(value)
  if (!Number.isFinite(n)) return undefined
  return Math.min(max, Math.max(min, Math.round(n)))
}
const criterionLegend = (c: Criterion, n: number) =>
  c.label.trim()
    ? t('forms.builder.review.criterion_named', { n: n + 1, name: c.label.trim() })
    : t('forms.builder.review.criterion_n', { n: n + 1 })
</script>

<template>
  <div class="forms-review-setup">
    <p class="sr-only" role="status">{{ announcement }}</p>
    <UCheckbox
      :model-value="!!review"
      :disabled="locked"
      :label="t('forms.builder.review.ask')"
      :description="t('forms.builder.review.ask_help')"
      @update:model-value="turnOn($event === true)"
    />
    <fieldset v-if="review" :disabled="locked" class="forms-review-setup__fields">
      <legend class="sr-only">
        {{ t('forms.builder.review.heading', { stage: stage.name }) }}
      </legend>
      <div class="forms-details__option">
        <UFormField :label="t('forms.builder.review.mode')" class="grow">
          <USelect
            :model-value="review.mode"
            :items="modeItems"
            class="w-full"
            @update:model-value="setMode($event as ReviewMode)"
          />
        </UFormField>
        <UFormField
          :label="t('forms.builder.review.role')"
          :help="t('forms.builder.review.role_help')"
          class="grow"
        >
          <USelect
            :model-value="reviewerRole"
            :items="roleItems"
            class="w-full"
            @update:model-value="change((r) => (r.reviewers = { role: String($event) }))"
          />
        </UFormField>
      </div>

      <template v-if="review.mode === 'vote'">
        <div class="forms-details__option">
          <UFormField :label="t('forms.builder.review.pass')" class="grow">
            <USelect
              :model-value="review.pass ?? 'majority'"
              :items="passItems"
              class="w-full"
              @update:model-value="change((r) => (r.pass = $event as PassMark))"
            />
          </UFormField>
          <UFormField
            :label="t('forms.builder.review.quorum')"
            :help="t('forms.builder.review.quorum_help')"
          >
            <UInput
              :model-value="review.quorum ?? 1"
              type="number"
              inputmode="numeric"
              :min="1"
              :max="40"
              class="w-32"
              @update:model-value="
                change((r) => (r.quorum = whole($event, 1, 40) ?? r.quorum), 'quorum')
              "
            />
          </UFormField>
        </div>
        <UCheckbox
          :model-value="!!review.secret"
          :label="t('forms.builder.review.secret')"
          :description="t('forms.builder.review.secret_help')"
          @update:model-value="
            change((r) => {
              if ($event === true) r.secret = true
              else delete r.secret
            })
          "
        />
      </template>

      <template v-else>
        <h4>{{ t('forms.builder.review.criteria') }}</h4>
        <p class="forms-settings__note">{{ t('forms.builder.review.criteria_help') }}</p>
        <ol class="forms-stages__list">
          <li v-for="(c, n) in review.criteria ?? []" :key="c.id">
            <fieldset class="forms-stages__item">
              <legend class="forms-stages__legend">{{ criterionLegend(c, n) }}</legend>
              <div class="forms-details__option">
                <UFormField
                  :label="t('forms.builder.review.criterion_label')"
                  required
                  class="grow"
                >
                  <UInput
                    :model-value="c.label"
                    class="w-full"
                    @update:model-value="
                      editCriterion(c.id, (x) => (x.label = String($event)), 'label')
                    "
                  />
                </UFormField>
                <UFormField :label="t('forms.builder.review.max')">
                  <UInput
                    :model-value="c.max"
                    type="number"
                    inputmode="numeric"
                    :min="1"
                    :max="100"
                    class="w-24"
                    @update:model-value="
                      editCriterion(c.id, (x) => (x.max = whole($event, 1, 100) ?? x.max), 'max')
                    "
                  />
                </UFormField>
                <UFormField :label="t('forms.builder.review.weight')">
                  <UInput
                    :model-value="c.weight ?? 1"
                    type="number"
                    inputmode="numeric"
                    :min="1"
                    :max="10"
                    class="w-24"
                    @update:model-value="
                      editCriterion(
                        c.id,
                        (x) => {
                          const w = whole($event, 1, 10)
                          if (w === 1) delete x.weight
                          else if (w !== undefined) x.weight = w
                        },
                        'weight',
                      )
                    "
                  />
                </UFormField>
              </div>
              <UButton
                v-if="!locked"
                :id="`${uid}-remove-${c.id}`"
                icon="i-lucide-trash-2"
                variant="ghost"
                size="xs"
                color="error"
                :disabled="(review.criteria?.length ?? 0) === 1"
                :aria-label="t('forms.builder.outline.remove', { name: criterionLegend(c, n) })"
                @click="removeCriterion(n)"
              />
            </fieldset>
          </li>
        </ol>
        <UButton
          v-if="!locked"
          :id="`${uid}-add-criterion`"
          icon="i-lucide-plus"
          variant="outline"
          :label="t('forms.builder.review.add_criterion')"
          @click="addCriterion"
        />
      </template>

      <UCheckbox
        :model-value="!!review.open"
        :label="t('forms.builder.review.open')"
        :description="t('forms.builder.review.open_help')"
        @update:model-value="
          change((r) => {
            if ($event === true) r.open = true
            else delete r.open
          })
        "
      />
    </fieldset>
  </div>
</template>

<style scoped>
.forms-review-setup,
.forms-review-setup__fields {
  display: grid;
  gap: 1rem;
}
</style>

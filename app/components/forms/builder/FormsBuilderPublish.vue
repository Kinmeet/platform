<script setup lang="ts">
// Publishing, approving and opening a form (ADR-0011). Publishing runs the engine's checks and
// the purpose rules on the server again. Where the purpose needs a second approver, the version
// waits for someone who neither asked for it nor changed it. Publishing and approving ask for
// the passkey again. Only the controls the person's permissions allow are offered (#165).
import { problemKey, type AnyProblem } from '#shared/forms/builder/problems'

const props = defineProps<{
  form: {
    id: string
    slug: string
    status: 'draft' | 'open' | 'closed'
    liveVersion: number | null
  }
  can: { edit: boolean; publish: boolean; approve: boolean }
  working: { state: 'draft' | 'pending'; editRevision: number } | null
  problems: readonly AnyProblem[]
  publishable: boolean
  publicPage: boolean
}>()
const emit = defineEmits<{ changed: [said: string] }>()
const draft = inject(FORM_DRAFT)!
const { t, te } = useI18n()

const busy = ref(false)
const said = ref<{ tone: 'success' | 'error'; text: string } | null>(null)
const stepUp = ref(false)
const signedOut = ref(false)
const signInLink = computed(() => signInAgainLink(`/admin/forms/${props.form.id}`))
const confirmLink = computed(
  () => `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(`/admin/forms/${props.form.id}`)}`,
)
const errors = computed(() => props.problems.filter((p) => p.level === 'error'))
const warnings = computed(() => props.problems.filter((p) => p.level === 'warning'))

async function act(
  path: string,
  // Read after the flush, so a publish names the revision that save produced.
  body: () => Record<string, unknown> | undefined,
  done: (r: Record<string, unknown>) => string,
) {
  if (busy.value) return
  busy.value = true
  said.value = null
  stepUp.value = false
  signedOut.value = false
  try {
    await draft.flush()
    // Only what was saved can be published, so a change that did not save stops here, with the
    // save's own message, rather than publishing the older version under the person's eyes.
    const state = draft.state.value
    if (state !== 'saved' && state !== 'pending') {
      said.value = { tone: 'error', text: t(`forms.builder.save.${state}`) }
      return
    }
    const result = await $fetch<Record<string, unknown>>(
      `/api/admin/f/${encodeURIComponent(props.form.id)}/${path}`,
      { method: 'POST', body: body() },
    )
    // The page reloads the form, so it says what happened above the tabs.
    emit('changed', done(result))
  } catch (error) {
    const code = refusalOf(error)
    stepUp.value = code === 'step_up_required'
    signedOut.value = isSignedOut(code)
    said.value = { tone: 'error', text: refusalMessage(code, { t, te }) }
  } finally {
    busy.value = false
  }
}
const publish = () =>
  act(
    'publish',
    () => ({ revision: draft.revision.value }),
    (r) =>
      r.result === 'awaiting_approval'
        ? t('forms.builder.publish.awaiting')
        : t('forms.builder.publish.published', { n: Number(r.number) }),
  )
const approve = () =>
  act(
    'approve',
    () => ({ revision: props.working?.editRevision }),
    (r) => t('forms.builder.publish.published', { n: Number(r.number) }),
  )
const withdraw = () =>
  act(
    'withdraw',
    () => undefined,
    () => t('forms.builder.publish.withdrawn'),
  )
const setStatus = (status: 'open' | 'closed') =>
  act(
    'status',
    () => ({ status }),
    () => t(`forms.builder.publish.now_${status}`),
  )
</script>

<template>
  <section class="forms-publish" aria-labelledby="forms-publish-heading">
    <h2 id="forms-publish-heading">{{ t('forms.builder.publish.heading') }}</h2>
    <dl class="forms-publish__facts">
      <dt>{{ t('forms.builder.publish.live') }}</dt>
      <dd>
        {{
          form.liveVersion === null
            ? t('forms.builder.publish.never')
            : t('forms.builder.version', { n: form.liveVersion })
        }}
      </dd>
      <dt>{{ t('forms.builder.publish.status') }}</dt>
      <dd>{{ t(`forms.builder.status.${form.status}`) }}</dd>
    </dl>
    <p v-if="form.status === 'open' && publicPage">
      <NuxtLink :to="`/f/${form.slug}`">{{
        t('forms.builder.publish.open_page', { slug: form.slug })
      }}</NuxtLink>
    </p>

    <div role="status" aria-live="polite">
      <UAlert v-if="said" :color="said.tone" variant="subtle" :title="said.text">
        <template v-if="stepUp" #description>
          <a :href="confirmLink">{{ t('forms.builder.publish.confirm') }}</a>
        </template>
        <template v-else-if="signedOut" #description>
          <a :href="signInLink">{{ t('admin.sign_in_again') }}</a>
        </template>
      </UAlert>
    </div>

    <template v-if="working?.state === 'pending'">
      <p>{{ t('forms.builder.publish.pending') }}</p>
      <div class="forms-publish__actions">
        <UButton
          v-if="can.approve"
          :loading="busy"
          :label="t('forms.builder.publish.approve')"
          @click="approve"
        />
        <UButton
          v-if="can.edit"
          variant="outline"
          :disabled="busy"
          :label="t('forms.builder.publish.withdraw')"
          @click="withdraw"
        />
      </div>
    </template>
    <p v-else-if="!can.edit && can.approve">{{ t('forms.builder.publish.nothing_waiting') }}</p>
    <template v-else-if="can.edit">
      <h3>{{ t('forms.builder.publish.checks') }}</h3>
      <p v-if="errors.length === 0">{{ t('forms.builder.publish.ready') }}</p>
      <ul v-else class="forms-publish__problems">
        <li v-for="(problem, n) in errors" :key="n">
          {{ t(problemKey(problem), problem.params ?? {}) }}
        </li>
      </ul>
      <template v-if="warnings.length">
        <h3>{{ t('forms.builder.publish.warnings') }}</h3>
        <ul class="forms-publish__problems">
          <li v-for="(problem, n) in warnings" :key="n">
            {{ t(problemKey(problem), problem.params ?? {}) }}
          </li>
        </ul>
      </template>
      <UButton
        v-if="can.publish"
        :loading="busy"
        :disabled="!publishable || !working || draft.state.value !== 'saved'"
        :label="t('forms.builder.publish.publish')"
        @click="publish"
      />
    </template>

    <div v-if="form.liveVersion !== null && can.publish" class="forms-publish__actions">
      <h3>{{ t('forms.builder.publish.opening') }}</h3>
      <UButton
        v-if="form.status !== 'open'"
        variant="outline"
        :disabled="busy"
        :label="t('forms.builder.publish.open')"
        @click="setStatus('open')"
      />
      <UButton
        v-else
        variant="outline"
        color="error"
        :disabled="busy"
        :label="t('forms.builder.publish.close')"
        @click="setStatus('closed')"
      />
    </div>
  </section>
</template>

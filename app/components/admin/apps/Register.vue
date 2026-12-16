<script setup lang="ts">
// Registering an app, in a slide-over like the details. Only what the client needs to exist: a
// name, the first redirect URI and the client type. It starts switched off (the server makes sure
// of that), so access and more redirect URIs are set in its details before anyone signs in.
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{
  registered: [app: { id: string; name: string; confidential: boolean; secret: string | null }]
  closed: []
}>()

const { t, te } = useI18n()
const uid = useId()

const name = ref('')
const redirect = ref('')
const kind = ref<'confidential' | 'public'>('confidential')
const busy = ref(false)
const problem = ref<string | null>(null)
const uriProblem = ref<string | null>(null)
const nameProblem = ref<string | null>(null)

// Closed, focus goes back to whatever opened it, which only the page knows.
const content = {
  onCloseAutoFocus(event: Event) {
    event.preventDefault()
    emit('closed')
  },
}

watch(open, (now) => {
  if (!now) return
  name.value = ''
  redirect.value = ''
  kind.value = 'confidential'
  problem.value = null
  uriProblem.value = null
  nameProblem.value = null
})

const kinds = computed(() => [
  {
    value: 'confidential',
    label: t('admin.apps.confidential'),
    description: t('admin.apps.confidential_help'),
  },
  { value: 'public', label: t('admin.apps.public'), description: t('admin.apps.public_help') },
])

async function register() {
  if (busy.value) return
  const uri = redirect.value.trim()
  const uriFault = redirectProblem(uri, [])
  nameProblem.value = name.value.trim() ? null : t('admin.apps.name_missing')
  uriProblem.value = uriFault ? t(`admin.apps.redirect_errors.${uriFault}`) : null
  // To the first field with a problem, so its message is read.
  if (nameProblem.value || uriFault) {
    await focusFirst(nameProblem.value ? `${uid}-name` : undefined, `${uid}-redirect`)
    return
  }
  busy.value = true
  problem.value = null
  try {
    const made = await withPasskeyCheck(() =>
      $fetch<{ ok: true; id: string; clientId: string; clientSecret: string | null }>(
        '/api/admin/apps',
        {
          method: 'POST',
          retry: 0,
          body: {
            name: name.value.trim(),
            redirectUris: [uri],
            confidential: kind.value === 'confidential',
            allowedRoles: [],
            allowedGroups: [],
          },
        },
      ),
    )
    emit('registered', {
      id: made.id,
      name: name.value.trim(),
      confidential: kind.value === 'confidential',
      secret: made.clientSecret,
    })
    open.value = false
  } catch (failure) {
    const code = refusalOf(failure) ?? 'failed'
    problem.value =
      code === 'step_up_required'
        ? t('admin.apps.step_up')
        : te(`admin.apps.refusals.${code}`)
          ? t(`admin.apps.refusals.${code}`)
          : t('admin.apps.refusals.failed')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <USlideover
    v-model:open="open"
    :content="content"
    side="right"
    :title="t('admin.apps.register')"
    :description="t('admin.apps.new_lead')"
    :ui="{ content: 'sm:max-w-xl', title: 'text-2xl!' }"
  >
    <template #body>
      <form id="apps-register-form" class="space-y-5" novalidate @submit.prevent="register">
        <div role="alert">
          <UAlert v-if="problem" color="error" variant="subtle" :title="problem" />
        </div>
        <UFormField
          :label="t('admin.apps.name')"
          :help="nameProblem ? undefined : t('admin.apps.name_help')"
          :error="nameProblem ?? undefined"
          name="name"
          required
        >
          <UInput
            :id="`${uid}-name`"
            v-model="name"
            autocomplete="off"
            maxlength="80"
            class="w-full"
            @update:model-value="nameProblem = null"
          />
        </UFormField>
        <UFormField
          :label="t('admin.apps.redirect_first')"
          :help="uriProblem ? undefined : t('admin.apps.redirect_first_help')"
          :error="uriProblem ?? undefined"
          name="redirect"
          required
        >
          <UInput
            :id="`${uid}-redirect`"
            v-model="redirect"
            type="url"
            inputmode="url"
            autocomplete="off"
            spellcheck="false"
            placeholder="https://"
            class="w-full"
            @update:model-value="uriProblem = null"
          />
        </UFormField>
        <URadioGroup
          v-model="kind"
          name="kind"
          :legend="t('admin.apps.kind')"
          :items="kinds"
          variant="card"
          orientation="horizontal"
          :ui="{ fieldset: 'grid gap-2 sm:grid-cols-2', item: 'w-full' }"
        />
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('admin.apps.cancel')"
          @click="open = false"
        />
        <UButton
          type="submit"
          form="apps-register-form"
          :loading="busy"
          :disabled="busy"
          :label="t('admin.apps.submit')"
        />
      </div>
    </template>
  </USlideover>
</template>

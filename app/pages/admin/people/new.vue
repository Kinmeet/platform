<script setup lang="ts">
// Adding a person (#230 part 2, ADR-0016), in a slide-over above the people list. A managed account
// gets a Kinmeet address and a one-time passkey link, shown once here to give them out of band;
// adding one needs a passkey check in the last five minutes. An own-email account is a helper who
// signs in with their own address.
const { t, te } = useI18n()
const route = useRoute()
const router = useRouter()
useHead({ title: () => t('admin.people.new.title') })

const { data: me } = useFetch<{ permissions: string[]; address?: string }>('/api/admin/me', {
  server: false,
  key: 'admin:me',
})
const domain = computed(() => me.value?.address?.split('@')[1] ?? 'kinmeet.org.uk')

const open = ref(true)
function close() {
  open.value = false
  router.push({ path: '/admin/people', query: route.query })
}

const kind = ref<'managed' | 'own_email'>('managed')
const callName = ref('')
const mailbox = ref('')
// The mailbox follows the name until someone edits it (E3), like a group's short name.
const mailboxTouched = ref(false)
watch(callName, (value) => {
  if (!mailboxTouched.value) mailbox.value = mailboxFrom(value)
})
const address = ref('')
const busy = ref(false)
const problem = ref<string | null>(null)
const added = ref<{
  id: string
  name: string
  link: { url: string; expiresAt: number } | null
  /** Set once the link has been shown and put away with Done. */
  linkGiven?: boolean
} | null>(null)
const result = useTemplateRef<HTMLElement>('result')

const kindItems = computed(() => [
  {
    value: 'managed',
    label: t('admin.people.new.managed'),
    description: t('admin.people.new.managed_help'),
  },
  {
    value: 'own_email',
    label: t('admin.people.new.own_email'),
    description: t('admin.people.new.own_email_help'),
  },
])

// A refusal about one field is said beside that field; anything else under the form.
const fieldOf: Record<string, 'callName' | 'mailbox' | 'address'> = {
  call_name_invalid: 'callName',
  mailbox_invalid: 'mailbox',
  mailbox_taken: 'mailbox',
  address_invalid: 'address',
  address_taken: 'address',
}
const fieldProblem = (field: string) =>
  problem.value && fieldOf[problem.value] === field
    ? peopleRefusal(problem.value, { t, te })
    : undefined
const formProblem = computed(() =>
  problem.value && !fieldOf[problem.value] ? problem.value : null,
)
const preview = computed(
  () => `${mailbox.value.trim() || t('admin.people.new.name_example')}@${domain.value}`,
)

async function add() {
  if (busy.value) return
  busy.value = true
  problem.value = null
  try {
    const body =
      kind.value === 'managed'
        ? { kind: 'managed', callName: callName.value, mailbox: mailbox.value }
        : { kind: 'own_email', callName: callName.value, address: address.value }
    // Never retried: a second request would add a second invitation or replace the link.
    // The one exception is after the passkey re-check (#377): the refusal did nothing, so
    // the second try is the first that counts.
    const reply = await withPasskeyCheck(() =>
      $fetch<{
        ok: true
        id: string
        link: { url: string; expiresAt: number } | null
      }>('/api/admin/people', { method: 'POST', body, retry: 0 }),
    )
    added.value = { id: reply.id, name: callName.value.trim(), link: reply.link }
    callName.value = ''
    mailbox.value = ''
    mailboxTouched.value = false
    address.value = ''
    refreshNuxtData('admin:people')
    await nextTick()
    result.value?.focus()
  } catch (failure) {
    problem.value = refusalOf(failure) ?? 'failed'
  } finally {
    busy.value = false
  }
}

function another() {
  added.value = null
}

// While the new passkey link is on screen the panel stays open: Escape, a click outside or the
// close button would lose the link for good, so only Done puts it away (D25). The ways on (their
// page, another person) wait until then too.
const showingLink = computed(() => Boolean(added.value?.link))
async function linkDone() {
  if (added.value) added.value = { ...added.value, link: null, linkGiven: true }
  await nextTick()
  result.value?.focus()
}
</script>

<template>
  <USlideover
    :open="open"
    side="right"
    :title="t('admin.people.new.title')"
    :description="t('admin.people.new.lead')"
    :dismissible="!showingLink"
    :close="!showingLink"
    :ui="{
      content: 'max-w-xl bg-(--colour-cream)',
      body: 'person-panel flex flex-col gap-6',
      title:
        'font-(family-name:--font-display) text-2xl leading-tight font-semibold text-(--colour-heading) pe-10',
    }"
    @update:open="(value: boolean) => !value && !showingLink && close()"
  >
    <template #body>
      <div v-if="added" class="flex flex-col gap-5">
        <h3 ref="result" tabindex="-1">
          {{ t('admin.people.new.added', { name: visibleText(added.name) }) }}
        </h3>
        <AdminEnrolmentLink
          v-if="added.link"
          :url="added.link.url"
          :expires-at="added.link.expiresAt"
          @done="linkDone"
        />
        <p v-else-if="!added.linkGiven">{{ t('admin.people.new.own_email_next') }}</p>
        <p v-if="!added.link" class="flex flex-wrap gap-3">
          <UButton
            :to="{ path: `/admin/people/${added.id}`, query: route.query }"
            :label="t('admin.people.new.open')"
          />
          <UButton variant="outline" :label="t('admin.people.new.another')" @click="another" />
        </p>
      </div>

      <form v-else class="flex flex-col gap-6" novalidate @submit.prevent="add">
        <UFormField :label="t('admin.people.new.kind')" name="kind">
          <URadioGroup v-model="kind" :items="kindItems" />
        </UFormField>
        <UFormField
          :label="t('admin.people.name')"
          :help="t('admin.people.new.name_help')"
          :error="fieldProblem('callName')"
          name="callName"
          required
        >
          <UInput v-model="callName" autocomplete="off" maxlength="60" class="w-full" />
        </UFormField>
        <UFormField
          v-if="kind === 'managed'"
          :label="t('admin.people.new.mailbox')"
          :help="t('admin.people.new.mailbox_preview', { address: preview })"
          :error="fieldProblem('mailbox')"
          name="mailbox"
          required
        >
          <div class="people-mailbox">
            <UInput
              v-model.trim="mailbox"
              autocomplete="off"
              spellcheck="false"
              maxlength="64"
              class="min-w-0 flex-1"
              :ui="{ base: 'rounded-e-none' }"
              @input="mailboxTouched = true"
            />
            <span class="people-mailbox__domain" aria-hidden="true">@{{ domain }}</span>
          </div>
        </UFormField>
        <UFormField
          v-else
          :label="t('admin.people.new.address')"
          :help="t('admin.people.new.address_help')"
          :error="fieldProblem('address')"
          name="address"
          required
        >
          <UInput
            v-model.trim="address"
            type="email"
            autocomplete="off"
            spellcheck="false"
            class="w-full"
          />
        </UFormField>
        <div role="status" aria-live="polite">
          <AdminPeopleRefusal v-if="formProblem" :code="formProblem" />
          <p v-else-if="problem" class="sr-only">{{ peopleRefusal(problem, { t, te }) }}</p>
        </div>
        <div class="flex flex-wrap gap-3">
          <UButton
            type="submit"
            :loading="busy"
            :label="busy ? t('admin.people.new.adding') : t('admin.people.new.submit')"
          />
          <UButton variant="outline" :label="t('admin.people.new.cancel')" @click="close" />
        </div>
      </form>
    </template>
  </USlideover>
</template>

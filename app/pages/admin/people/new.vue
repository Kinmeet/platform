<script setup lang="ts">
// Adding a person (#230 part 2, ADR-0016). A managed account gets a Kinmeet address and a one-time
// passkey link, shown once here to give them out of band; adding one needs a passkey check in
// the last five minutes. An own-email account is a helper who signs in with their own address.
definePageMeta({ layout: 'admin' })
const { t } = useI18n()
useHead({ title: () => t('admin.people.new.title') })

const { data: me } = useFetch<{ address: string }>('/api/admin/me', {
  server: false,
  key: 'admin:me:address',
  pick: ['address'],
})
const domain = computed(() => me.value?.address.split('@')[1] ?? 'kinmeet.org.uk')

const kind = ref<'managed' | 'own_email'>('managed')
const callName = ref('')
const mailbox = ref('')
const address = ref('')
const busy = ref(false)
const problem = ref<string | null>(null)
const added = ref<{
  id: string
  name: string
  link: { url: string; expiresAt: number } | null
} | null>(null)
const result = useTemplateRef<HTMLElement>('result')

const kindItems = computed(() => [
  { value: 'managed', label: t('admin.people.new.managed') },
  { value: 'own_email', label: t('admin.people.new.own_email') },
])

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
    address.value = ''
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
</script>

<template>
  <div class="admin-page">
    <p>
      <NuxtLink to="/admin/people">{{ t('admin.people.back') }}</NuxtLink>
    </p>
    <h1>{{ t('admin.people.new.title') }}</h1>

    <div v-if="added" class="space-y-4">
      <h2 ref="result" tabindex="-1">
        {{ t('admin.people.new.added', { name: visibleText(added.name) }) }}
      </h2>
      <AdminEnrolmentLink
        v-if="added.link"
        :url="added.link.url"
        :expires-at="added.link.expiresAt"
      />
      <p v-else>{{ t('admin.people.new.own_email_next') }}</p>
      <p class="flex flex-wrap gap-3">
        <UButton :to="`/admin/people/${added.id}`" :label="t('admin.people.new.open')" />
        <UButton variant="outline" :label="t('admin.people.new.another')" @click="another" />
      </p>
    </div>

    <template v-else>
      <p>{{ t('admin.people.new.lead') }}</p>
      <ClientOnly>
        <form class="forms-new" novalidate @submit.prevent="add">
          <UFormField
            :label="t('admin.people.new.kind')"
            :help="t('admin.people.new.kind_help')"
            name="kind"
          >
            <URadioGroup v-model="kind" :items="kindItems" />
          </UFormField>
          <UFormField
            :label="t('admin.people.name')"
            :help="t('admin.people.new.name_help')"
            name="callName"
            required
          >
            <UInput v-model="callName" autocomplete="off" maxlength="60" class="w-full" />
          </UFormField>
          <UFormField
            v-if="kind === 'managed'"
            :label="t('admin.people.new.mailbox')"
            :help="t('admin.people.new.mailbox_help', { domain })"
            name="mailbox"
            required
          >
            <UInput
              v-model.trim="mailbox"
              autocomplete="off"
              spellcheck="false"
              maxlength="64"
              class="w-full"
            />
          </UFormField>
          <UFormField
            v-else
            :label="t('admin.people.new.address')"
            :help="t('admin.people.new.address_help')"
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
            <AdminPeopleRefusal v-if="problem" :code="problem" />
          </div>
          <UButton
            type="submit"
            :loading="busy"
            :label="busy ? t('admin.people.new.adding') : t('admin.people.new.submit')"
          />
        </form>
      </ClientOnly>
    </template>
  </div>
</template>

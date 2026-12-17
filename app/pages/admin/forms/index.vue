<script setup lang="ts">
// Every stored form, and starting a new one (ADR-0011, #173). Signed in through Kinmeet mail;
// the server checks the permission again on every call. Someone who only reviews (#165) sees the
// forms waiting for a second approver, and is not offered a new form. Nothing links here since #321:
// admins reach forms through their area (say hello or applications), but the page still works.
import { purposes, type PurposeId } from '#shared/privacy/purposes'

interface FormRow {
  id: string
  slug: string
  status: 'draft' | 'open' | 'closed'
  liveVersion: number | null
  responseCount: number
}

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
useHead({ title: () => t('forms.builder.list.title') })

const { data, status, error, refresh } = useFetch<{
  ok: true
  canCreate: boolean
  forms: FormRow[]
}>('/api/admin/f', {
  server: false,
  key: 'admin:forms',
})
const forms = computed(() => data.value?.forms ?? [])
const canCreate = computed(() => data.value?.canCreate ?? false)
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))

const purposeIds = Object.keys(purposes) as PurposeId[]
</script>

<template>
  <div class="admin-page">
    <h1>{{ t('forms.builder.list.title') }}</h1>
    <p>{{ t('forms.builder.list.lead') }}</p>

    <section aria-labelledby="forms-list">
      <h2 id="forms-list">{{ t('forms.builder.list.heading') }}</h2>
      <p v-if="status === 'pending' && !data" role="status">{{ t('forms.fill.loading') }}</p>
      <UAlert
        v-else-if="error"
        color="error"
        variant="subtle"
        :title="refusalMessage(refusal, { t, te })"
      >
        <!-- Trying again can't help once the sign-in has ended: the way on is to sign in again. -->
        <template v-if="isSignedOut(refusal)" #description>
          <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
        </template>
        <template v-else #actions>
          <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
        </template>
      </UAlert>
      <p v-else-if="forms.length === 0">
        {{ t(canCreate ? 'forms.builder.list.empty' : 'forms.builder.list.empty_review') }}
      </p>
      <div v-else class="admin-table-scroll">
        <table class="forms-table">
          <thead>
            <tr>
              <th scope="col">{{ t('forms.builder.list.address') }}</th>
              <th scope="col">{{ t('forms.builder.list.state') }}</th>
              <th scope="col">{{ t('forms.builder.list.responses') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="form in forms" :key="form.id">
              <td>
                <NuxtLink :to="`/admin/forms/${form.id}`">/f/{{ form.slug }}</NuxtLink>
              </td>
              <td>
                {{ t(`forms.builder.status.${form.status}`) }}
                <template v-if="form.liveVersion !== null">
                  ({{ t('forms.builder.version', { n: form.liveVersion }) }})
                </template>
              </td>
              <td>{{ form.responseCount }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="canCreate" aria-labelledby="forms-new">
      <h2 id="forms-new">{{ t('forms.builder.list.new') }}</h2>
      <p>{{ t('forms.builder.list.new_lead') }}</p>
      <FormsBuilderNew :purposes="purposeIds" />
    </section>
  </div>
</template>

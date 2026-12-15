<script setup lang="ts">
// Every stored form, and starting a new one (ADR-0011, #173). Signed in through Kinmeet mail;
// the server checks the permission again on every call.
import { purposes, type PurposeId } from '#shared/privacy/purposes'
import { RESERVED_SLUGS, SLUG_PATTERN } from '#shared/forms/settings'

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

const { data, status, error, refresh } = useFetch<{ ok: true; forms: FormRow[] }>('/api/admin/f', {
  server: false,
  key: 'admin:forms',
})
const forms = computed(() => data.value?.forms ?? [])
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))

const purposeIds = Object.keys(purposes) as PurposeId[]
const purposeItems = computed(() =>
  purposeIds.map((id) => ({ value: id, label: t(`forms.builder.purposes.${id}`) })),
)
const slug = ref('')
const purpose = ref<PurposeId | undefined>(undefined)
const creating = ref(false)
const createProblem = ref<string | null>(null)

const slugProblem = computed(() => {
  if (slug.value === '') return null
  if (!SLUG_PATTERN.test(slug.value)) return 'slug_invalid'
  if ((RESERVED_SLUGS as readonly string[]).includes(slug.value)) return 'slug_reserved'
  return null
})

async function create() {
  createProblem.value = null
  if (!purpose.value) {
    createProblem.value = 'purpose_missing'
    return
  }
  if (slug.value === '' || slugProblem.value) {
    createProblem.value = slugProblem.value ?? 'slug_invalid'
    return
  }
  creating.value = true
  try {
    const made = await $fetch<{ ok: true; id: string }>('/api/admin/f', {
      method: 'POST',
      body: {
        slug: slug.value,
        settings: {
          purpose: purpose.value,
          readers: [...purposes[purpose.value].readers],
          audience: 'anyone',
        },
      },
    })
    await navigateTo(`/admin/forms/${made.id}`)
  } catch (failure) {
    createProblem.value = refusalOf(failure) ?? 'failed'
  } finally {
    creating.value = false
  }
}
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
          <a :href="signInAgainLink(route.fullPath)">{{ t('admin.sign_in_again') }}</a>
        </template>
        <template v-else #actions>
          <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
        </template>
      </UAlert>
      <p v-else-if="forms.length === 0">{{ t('forms.builder.list.empty') }}</p>
      <table v-else class="forms-table">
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
    </section>

    <section aria-labelledby="forms-new">
      <h2 id="forms-new">{{ t('forms.builder.list.new') }}</h2>
      <p>{{ t('forms.builder.list.new_lead') }}</p>
      <!-- Client only: Nuxt UI's select sets inline styles, which our CSP refuses in server HTML. -->
      <ClientOnly>
        <form class="forms-new" novalidate @submit.prevent="create">
          <UFormField
            :label="t('forms.builder.list.purpose')"
            :help="t('forms.builder.list.purpose_help')"
            name="purpose"
            required
          >
            <USelect
              v-model="purpose"
              :items="purposeItems"
              :placeholder="t('forms.fill.choose')"
              class="w-full"
            />
          </UFormField>
          <UFormField
            :label="t('forms.builder.list.slug')"
            :help="t('forms.builder.list.slug_help')"
            :error="slugProblem ? t(`forms.builder.refusals.${slugProblem}`) : undefined"
            name="slug"
            required
          >
            <UInput v-model.trim="slug" autocomplete="off" spellcheck="false" class="w-full" />
          </UFormField>
          <p v-if="createProblem" role="alert" class="forms-problem">
            {{ refusalMessage(createProblem, { t, te }) }}
            <a v-if="isSignedOut(createProblem)" :href="signInAgainLink(route.fullPath)">
              {{ t('admin.sign_in_again') }}
            </a>
          </p>
          <UButton type="submit" :loading="creating" :label="t('forms.builder.list.create')" />
        </form>
      </ClientOnly>
    </section>
  </div>
</template>

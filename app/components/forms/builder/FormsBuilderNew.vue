<script setup lang="ts">
// Starting a new form (ADR-0011, #173): what it is for, then its web address. Shared by the
// forms list and the applications area (#321), which offers only the application purposes. The
// server checks the permission, the purpose and the address again.
import { purposes as registry, type PurposeId } from '#shared/privacy/purposes'
import { RESERVED_SLUGS, SLUG_PATTERN } from '#shared/forms/settings'

const props = defineProps<{
  /** The purposes a new form may start under. */
  purposes: readonly PurposeId[]
  /** The words for the purpose field, when the place it is used names it differently. */
  purposeLabel?: string
  purposeHelp?: string
  /** What to say when no purpose was chosen. */
  purposeMissing?: string
  /**
   * A web address chosen for the form, such as a volunteer role's (ADR-0020), so the address
   * field isn't shown. The server checks it like any other.
   */
  fixedSlug?: string
}>()

const { t, te } = useI18n()
const route = useRoute()

const purposeItems = computed(() =>
  props.purposes.map((id) => ({ value: id, label: t(`forms.builder.purposes.${id}`) })),
)
const typed = ref('')
const slug = computed(() => props.fixedSlug ?? typed.value)
// Never chosen for the admin, even when there is only one: the purpose decides the lawful basis,
// the readers, the retention and the privacy notice (P3), so choosing it is a decision.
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
  if (!purpose.value || !props.purposes.includes(purpose.value)) {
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
          readers: [...registry[purpose.value].readers],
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
  <!-- Client only: Nuxt UI's select sets inline styles, which our CSP refuses in server HTML. -->
  <ClientOnly>
    <form class="forms-new" novalidate @submit.prevent="create">
      <UFormField
        :label="purposeLabel ?? t('forms.builder.list.purpose')"
        :help="purposeHelp ?? t('forms.builder.list.purpose_help')"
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
        v-if="fixedSlug === undefined"
        :label="t('forms.builder.list.slug')"
        :help="t('forms.builder.list.slug_help')"
        :error="slugProblem ? t(`forms.builder.refusals.${slugProblem}`) : undefined"
        name="slug"
        required
      >
        <UInput v-model.trim="typed" autocomplete="off" spellcheck="false" class="w-full" />
      </UFormField>
      <p v-if="createProblem" role="alert" class="forms-problem">
        {{
          createProblem === 'purpose_missing' && purposeMissing
            ? purposeMissing
            : refusalMessage(createProblem, { t, te })
        }}
        <a v-if="isSignedOut(createProblem)" :href="signInAgainLink(route.path)">
          {{ t('admin.sign_in_again') }}
        </a>
      </p>
      <UButton type="submit" :loading="creating" :label="t('forms.builder.list.create')" />
    </form>
  </ClientOnly>
</template>

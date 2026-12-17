<script setup lang="ts">
// Creating a local group or team from the groups page (#395): what it is, its name, a short name
// filled in from the name, and optionally the team it sits inside. Then its page opens, ready to
// add the people who run it.
import type { GroupOverview } from '~/utils/groups-admin'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ groups: GroupOverview[] }>()
const { t, te } = useI18n()

const kind = ref<'local_group' | 'team'>('local_group')
const name = ref('')
const slug = ref('')
const slugTouched = ref(false)
// The short name shows as a line until someone asks to change it, or the server refuses it (E4).
const slugEditing = ref(false)
const parentId = ref<string | undefined>(undefined)
const busy = ref(false)
const said = ref<string | null>(null)
const refused = useState<string | null>('admin:groups:created-refusal', () => null)

watch(open, (now) => {
  if (!now) return
  kind.value = 'local_group'
  name.value = ''
  slug.value = ''
  slugTouched.value = false
  slugEditing.value = false
  parentId.value = undefined
  said.value = null
})
watch(name, (value) => {
  if (!slugTouched.value) slug.value = slugFrom(value)
})
// A refused short name is said on its own box, so the reason is read with the field that fixes it.
const slugRefusal = computed(() => (said.value?.startsWith('group_slug_') ? said.value : null))
const slugLine = computed(() =>
  slug.value
    ? t('admin.groups.slug_line', { slug: slug.value })
    : t('admin.groups.slug_line_empty'),
)
const kinds = computed(() =>
  (['local_group', 'team'] as const).map((value) => ({
    value,
    label: t(`admin.groups.kinds.${value}`),
  })),
)
const teams = computed(() =>
  props.groups
    .filter((group) => group.kind === 'team')
    .map((group) => ({ value: group.id, label: group.name })),
)

async function create() {
  if (busy.value) return
  busy.value = true
  said.value = null
  try {
    const made = await withPasskeyCheck(() =>
      $fetch<{ ok: true; id: string }>('/api/admin/groups', {
        method: 'POST',
        body: { kind: kind.value, name: name.value, slug: slug.value },
        retry: 0,
      }),
    )
    if (parentId.value) {
      // Created either way. If the team refuses it (it gives roles, so a passkey or the board is
      // needed), the new group's page says why in its notice (Robin, #409).
      const url: string = `/api/admin/groups/${made.id}/parents`
      const chosen = parentId.value
      await withPasskeyCheck(() =>
        $fetch(url, { method: 'POST', body: { parentId: chosen }, retry: 0 }),
      ).catch((failure) => {
        refused.value = refusalOf(failure) ?? 'failed'
      })
    }
    await refreshNuxtData('admin:groups')
    open.value = false
    await navigateTo({ path: `/admin/groups/${made.id}`, query: { new: '1' } })
  } catch (failure) {
    said.value = refusalOf(failure) ?? 'failed'
    // A short name that is taken or can't be used is fixed in its own box.
    if (slugRefusal.value) {
      slugEditing.value = true
      await focusFirst('group-new-slug')
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="t('admin.groups.new_heading')">
    <template #body>
      <form class="flex flex-col gap-5" novalidate @submit.prevent="create">
        <fieldset>
          <legend class="groups-add__label">{{ t('admin.groups.kind_question') }}</legend>
          <div class="groups-seg">
            <button
              v-for="choice in kinds"
              :key="choice.value"
              type="button"
              :aria-pressed="kind === choice.value"
              @click="kind = choice.value"
            >
              {{ choice.label }}
            </button>
          </div>
        </fieldset>
        <UFormField
          :label="t('admin.groups.name')"
          :help="t('admin.groups.name_help')"
          name="name"
          required
        >
          <UInput v-model="name" autocomplete="off" maxlength="80" class="w-full" />
        </UFormField>
        <AdminSlugField
          id="group-new-slug"
          v-model="slug"
          v-model:editing="slugEditing"
          :label="t('admin.groups.slug')"
          :help="t('admin.groups.slug_help')"
          :line="slugLine"
          :change-label="t('admin.groups.slug_change')"
          :error="slugRefusal ? peopleRefusal(slugRefusal, { t, te }) : undefined"
          :maxlength="40"
          @touched="slugTouched = true"
        />
        <UFormField v-if="teams.length" :label="t('admin.groups.parent_optional')" name="parent">
          <USelect
            v-model="parentId"
            :items="teams"
            :placeholder="t('admin.groups.parent_none')"
            class="w-full"
          />
        </UFormField>
        <div role="status" aria-live="polite">
          <AdminPeopleRefusal v-if="said && !slugRefusal" :code="said" />
        </div>
        <div class="flex flex-wrap gap-3">
          <UButton
            type="submit"
            :loading="busy"
            :label="busy ? t('admin.groups.creating') : t('admin.groups.create')"
          />
          <UButton
            variant="ghost"
            color="neutral"
            :label="t('admin.groups.cancel')"
            @click="open = false"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>

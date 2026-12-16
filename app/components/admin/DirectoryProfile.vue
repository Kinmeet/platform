<script setup lang="ts">
// One colleague in the directory, in a slide-over beside the list (the founder's rule: details
// open in a slide-over across the dashboard). Their roles, who they report to all the way up,
// who reports to them and their groups. Community names only (firm rule 3, P3): nothing here
// that the directory list doesn't already hold.
const props = defineProps<{ personId: string | null }>()
const emit = defineEmits<{ 'update:personId': [id: string | null] }>()

const { t } = useI18n()
const { personById, groupById, lines, roleTitle } = useDirectory()

const person = computed(() => (props.personId ? personById.value.get(props.personId) : undefined))
const open = computed({
  get: () => person.value !== undefined,
  set: (value) => {
    if (!value) emit('update:personId', null)
  },
})
const show = (id: string) => emit('update:personId', id)

/** The line from the top down to this person, so it reads like the org chart. */
const line = computed(() =>
  person.value
    ? lines.value
        .lineUp(person.value.id)
        .map((id) => personById.value.get(id))
        .filter((found) => found !== undefined)
        .reverse()
    : [],
)
const reportsFrom = computed(() =>
  person.value
    ? (lines.value.reportsFrom.get(person.value.id) ?? [])
        .map((id) => personById.value.get(id))
        .filter((found) => found !== undefined)
    : [],
)
const takesConcerns = computed(
  () =>
    person.value?.roles.some((held) =>
      ['group_safeguarding_contact', 'organiser'].includes(held.role),
    ) ?? false,
)
function where(groupId: string) {
  const group = groupById.value.get(groupId)
  if (!group) return ''
  const kind = t(`admin.directory.kinds.${group.kind}`)
  return group.parents.length > 0
    ? t('admin.directory.profile.where', {
        kind,
        groups: group.parents.map((parent) => visibleText(parent.name)).join(', '),
      })
    : kind
}
</script>

<template>
  <USlideover
    v-model:open="open"
    :title="person ? visibleText(person.callName) : ''"
    :description="t('admin.directory.profile.description')"
    :ui="{ content: 'max-w-md bg-(--colour-cream)', body: 'flex flex-col gap-6' }"
  >
    <template #body>
      <template v-if="person">
        <section class="directory-profile__section">
          <h3>{{ t('admin.directory.profile.roles') }}</h3>
          <ul v-if="person.roles.length > 0" class="directory-chips">
            <li
              v-for="held in person.roles"
              :key="`${held.role}:${held.group?.id ?? ''}`"
              class="directory-chip"
            >
              {{ roleTitle(held) }}
            </li>
          </ul>
          <p v-else class="text-muted">{{ t('admin.directory.no_roles') }}</p>
        </section>

        <section class="directory-profile__section">
          <h3>{{ t('admin.directory.profile.line') }}</h3>
          <ol v-if="line.length > 1" class="directory-line">
            <li
              v-for="(above, i) in line"
              :key="above.id"
              :class="['directory-line__step', `directory-line__step--${Math.min(i, 6)}`]"
            >
              <span v-if="above.id === person.id" class="font-bold" aria-current="true">
                {{ visibleText(above.callName) }}
              </span>
              <button v-else type="button" class="directory-link" @click="show(above.id)">
                {{ visibleText(above.callName) }}
              </button>
            </li>
          </ol>
          <p v-else class="text-muted">
            {{ t('admin.directory.profile.line_top', { name: visibleText(person.callName) }) }}
          </p>
          <p v-if="takesConcerns" class="directory-note">
            {{ t('admin.directory.profile.safeguarding_note') }}
          </p>
        </section>

        <section v-if="reportsFrom.length > 0" class="directory-profile__section">
          <h3>
            {{ t('admin.directory.profile.reports_from', { name: visibleText(person.callName) }) }}
          </h3>
          <ul class="directory-chips">
            <li v-for="below in reportsFrom" :key="below.id">
              <button type="button" class="directory-chip directory-link" @click="show(below.id)">
                {{ visibleText(below.callName) }}
              </button>
            </li>
          </ul>
        </section>

        <section class="directory-profile__section">
          <h3>{{ t('admin.directory.profile.groups') }}</h3>
          <ul class="directory-groups">
            <li v-for="group in person.groups" :key="group.id">
              <span class="flex flex-col">
                <strong>{{ visibleText(group.name) }}</strong>
                <span class="text-muted">{{ where(group.id) }}</span>
              </span>
              <UBadge
                v-if="group.member === 'manager'"
                :label="t('admin.directory.profile.manages')"
                class="directory-badge"
              />
            </li>
          </ul>
        </section>

        <p class="text-muted">{{ t('admin.directory.profile.change_note') }}</p>
      </template>
    </template>
  </USlideover>
</template>

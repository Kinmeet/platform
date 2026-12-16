<script setup lang="ts" generic="Item extends Record<string, string | boolean>">
// A list of like parts of a volunteer role, such as its sections or "at a glance" rows (ADR-0020):
// each part's fields, a way to move it up or down, remove it, and add another up to the limit.
// Every button names the part it acts on, and focus moves to the new part when one is added.
interface Field {
  key: keyof Item & string
  label: string
  /** A text area for longer text, a checkbox for a yes or no, a single line otherwise. */
  kind?: 'line' | 'text' | 'check'
  max?: number
}

const props = defineProps<{
  /** An id for the list, unique on the page. */
  id: string
  fields: Field[]
  /** The name of one part, such as "Section 2". */
  itemLabel: (number: number) => string
  addLabel: string
  removeLabel: (number: number) => string
  max: number
  blank: () => Item
}>()
const items = defineModel<Item[]>({ required: true })
const { t } = useI18n()

const fieldId = (index: number, key: string) => `${props.id}-${index}-${key}`

async function add() {
  if (items.value.length >= props.max) return
  items.value = [...items.value, props.blank()]
  const first = props.fields[0]
  if (first) await focusFirst(fieldId(items.value.length - 1, first.key))
}
async function remove(index: number) {
  items.value = items.value.filter((_, i) => i !== index)
  const first = props.fields[0]?.key ?? ''
  await focusFirst(fieldId(index, first), fieldId(index - 1, first), `${props.id}-add`)
}
async function move(index: number, by: -1 | 1) {
  const to = index + by
  if (to < 0 || to >= items.value.length) return
  const next = [...items.value]
  ;[next[index], next[to]] = [next[to]!, next[index]!]
  items.value = next
  await focusFirst(
    `${props.id}-${to}-${by < 0 ? 'up' : 'down'}`,
    `${props.id}-${to}-${by < 0 ? 'down' : 'up'}`,
  )
}
function setField(index: number, key: string, value: string | boolean) {
  items.value = items.value.map((item, i) => (i === index ? { ...item, [key]: value } : item))
}
</script>

<template>
  <div class="admin-role-repeat">
    <fieldset v-for="(item, index) in items" :key="index" class="admin-role-repeat__item">
      <legend>{{ itemLabel(index + 1) }}</legend>
      <template v-for="field in fields" :key="field.key">
        <UCheckbox
          v-if="field.kind === 'check'"
          :id="fieldId(index, field.key)"
          :model-value="Boolean(item[field.key])"
          :label="field.label"
          @update:model-value="(value) => setField(index, field.key, value === true)"
        />
        <UFormField v-else :label="field.label" :name="fieldId(index, field.key)">
          <UTextarea
            v-if="field.kind === 'text'"
            :id="fieldId(index, field.key)"
            :model-value="String(item[field.key] ?? '')"
            :maxlength="field.max"
            :rows="4"
            autoresize
            class="w-full"
            @update:model-value="(value) => setField(index, field.key, String(value))"
          />
          <UInput
            v-else
            :id="fieldId(index, field.key)"
            :model-value="String(item[field.key] ?? '')"
            :maxlength="field.max"
            autocomplete="off"
            class="w-full"
            @update:model-value="(value) => setField(index, field.key, String(value))"
          />
        </UFormField>
      </template>
      <div class="admin-role-repeat__actions">
        <UButton
          :id="`${id}-${index}-up`"
          size="sm"
          variant="outline"
          icon="i-lucide-arrow-up"
          :disabled="index === 0"
          :aria-label="t('admin.roles.item_up', { item: itemLabel(index + 1) })"
          @click="move(index, -1)"
        />
        <UButton
          :id="`${id}-${index}-down`"
          size="sm"
          variant="outline"
          icon="i-lucide-arrow-down"
          :disabled="index === items.length - 1"
          :aria-label="t('admin.roles.item_down', { item: itemLabel(index + 1) })"
          @click="move(index, 1)"
        />
        <UButton
          size="sm"
          variant="outline"
          color="error"
          icon="i-lucide-trash-2"
          :label="removeLabel(index + 1)"
          @click="remove(index)"
        />
      </div>
    </fieldset>
    <UButton
      v-if="items.length < max"
      :id="`${id}-add`"
      variant="outline"
      icon="i-lucide-plus"
      :label="addLabel"
      @click="add"
    />
  </div>
</template>

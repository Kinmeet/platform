<script setup lang="ts" generic="T extends string">
// The one "show only…" choice for the admin lists (D30), first drawn for the people list: a row
// of buttons, each a count above its words, with the chosen one pressed. The page keeps the choice
// in the address and decides what each one shows; this only draws the choice and says which was
// picked. The count is part of each button's name, so it is heard as well as seen.
defineProps<{
  /** What is being chosen, for screen readers, such as "Show". */
  label: string
  options: { value: T; label: string; count: number }[]
  modelValue: T
}>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
</script>

<template>
  <div class="admin-show-only" role="group" :aria-label="label">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      class="admin-show-only__option"
      :aria-pressed="modelValue === option.value"
      @click="emit('update:modelValue', option.value)"
    >
      <!-- The space keeps the count and its words apart in the button's name ("2 All"). -->
      <span class="admin-show-only__count">{{ option.count }}</span>{{ ' '
      }}<span>{{ option.label }}</span>
    </button>
  </div>
</template>

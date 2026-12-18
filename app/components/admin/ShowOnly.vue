<script setup lang="ts" generic="T extends string">
import type { RouteLocationRaw } from 'vue-router'

// The one "show only…" choice for the admin lists (D30), first drawn for the people list: a row
// of choices, each a count above its words, with the chosen one marked. The page keeps the choice
// in the address and decides what each one shows; this only draws the choice. A choice with `to`
// is a link to its own address, so it can open in a new tab, and the chosen one is the current
// page; otherwise it is a button that says which was picked, and the chosen one is pressed. The
// count is part of each one's name, so it is heard as well as seen.
defineProps<{
  /** What is being chosen, for screen readers, such as "Show". */
  label: string
  options: { value: T; label: string; count: number; to?: RouteLocationRaw }[]
  modelValue: T
}>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
</script>

<template>
  <div class="admin-show-only" role="group" :aria-label="label">
    <template v-for="option in options" :key="option.value">
      <NuxtLink
        v-if="option.to"
        :to="option.to"
        class="admin-show-only__option"
        :aria-current="modelValue === option.value ? 'page' : undefined"
      >
        <!-- The space keeps the count and its words apart in the name ("2 All"). -->
        <span class="admin-show-only__count">{{ option.count }}</span>{{ ' '
        }}<span>{{ option.label }}</span>
      </NuxtLink>
      <button
        v-else
        type="button"
        class="admin-show-only__option"
        :aria-pressed="modelValue === option.value"
        @click="emit('update:modelValue', option.value)"
      >
        <span class="admin-show-only__count">{{ option.count }}</span>{{ ' '
        }}<span>{{ option.label }}</span>
      </button>
    </template>
  </div>
</template>

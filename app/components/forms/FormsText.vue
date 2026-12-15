<script setup lang="ts">
// Text an admin wrote for a form (an introduction, a note, an ending's message), shown as plain
// text only, never as HTML or Markdown (ADR-0010, terminology rule). A blank line starts a new
// paragraph and a single line break is kept.
const props = defineProps<{ text?: string }>()
const paragraphs = computed(() =>
  (props.text ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean),
)
</script>

<template>
  <div class="space-y-3">
    <p v-for="(p, i) in paragraphs" :key="i" class="whitespace-pre-line">{{ p }}</p>
  </div>
</template>

<script setup lang="ts">
// One person's box in the org chart or its board band: their name and role, marked when they
// match the search, sit on a matching line, or take safeguarding concerns. One component, so the
// board and the tree never drift apart (Theo, #410).
const props = defineProps<{
  id: string
  /** The role line under the name; the person's first role when left out. */
  role?: string
  small?: boolean
}>()
const { t } = useI18n()
const chart = useOrgChart()
const roleText = computed(() => props.role ?? chart.role(props.id))
const classes = computed(() => [
  'org-person',
  {
    'org-person--small': props.small,
    'org-person--match': chart.matched.value.has(props.id),
    'org-person--line': chart.searching.value && chart.onLine.value.has(props.id),
    'org-person--dim': chart.searching.value && !chart.onLine.value.has(props.id),
    'org-person--safeguarding': chart.safeguarding.value.has(props.id),
  },
])
</script>

<template>
  <button type="button" aria-haspopup="dialog" :class="classes" @click="chart.open(id)">
    <span class="org-person__name">{{ chart.name(id) }}</span>
    <span v-if="roleText" class="org-person__role">{{ roleText }}</span>
    <span v-if="chart.safeguarding.value.has(id)" class="org-person__flag">{{
      t('admin.org_chart.safeguarding_badge')
    }}</span>
    <span v-if="chart.matched.value.has(id)" class="sr-only">{{ t('admin.org_chart.match') }}</span>
  </button>
</template>

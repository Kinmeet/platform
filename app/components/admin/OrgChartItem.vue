<script setup lang="ts">
// One box of the org chart and everything under it: a person, a group nobody manages yet, or a
// stack of people with nobody under them. Lists inside lists, so a screen reader hears the same
// nesting the lines draw.
import type { ChartItem } from '#shared/directory/org-chart'

defineProps<{ item: ChartItem }>()
const { t } = useI18n()
const chart = useOrgChart()

function state(id: string) {
  return {
    'org-person--match': chart.matched.value.has(id),
    'org-person--line': chart.searching.value && chart.onLine.value.has(id),
    'org-person--dim': chart.searching.value && !chart.onLine.value.has(id),
    'org-person--safeguarding': chart.safeguarding.value.has(id),
  }
}
</script>

<template>
  <li class="org-item">
    <ul v-if="item.kind === 'stack'" class="org-stack">
      <li v-for="id in item.ids" :key="id">
        <button
          type="button"
          :class="['org-person', 'org-person--small', state(id)]"
          @click="chart.open(id)"
        >
          <span class="org-person__name">{{ chart.name(id) }}</span>
          <span v-if="chart.role(id)" class="org-person__role">{{ chart.role(id) }}</span>
          <span v-if="chart.safeguarding.value.has(id)" class="org-person__flag">{{
            t('admin.org_chart.safeguarding_badge')
          }}</span>
          <span v-if="chart.matched.value.has(id)" class="sr-only">{{
            t('admin.org_chart.match')
          }}</span>
        </button>
      </li>
    </ul>
    <template v-else>
      <button
        v-if="item.kind === 'person'"
        type="button"
        :class="['org-person', state(item.id)]"
        @click="chart.open(item.id)"
      >
        <span class="org-person__name">{{ chart.name(item.id) }}</span>
        <span v-if="chart.role(item.id)" class="org-person__role">{{ chart.role(item.id) }}</span>
        <span v-if="chart.safeguarding.value.has(item.id)" class="org-person__flag">{{
          t('admin.org_chart.safeguarding_badge')
        }}</span>
        <span v-if="chart.matched.value.has(item.id)" class="sr-only">{{
          t('admin.org_chart.match')
        }}</span>
      </button>
      <div v-else class="org-vacancy">
        <strong>{{
          t('admin.org_chart.vacancy', { group: chart.groupName(item.groupId) })
        }}</strong>
        <span>{{ t('admin.org_chart.vacancy_note', { name: chart.name(item.managerId) }) }}</span>
      </div>
      <ul v-if="item.children.length > 0" class="org-branch">
        <AdminOrgChartItem
          v-for="child in item.children"
          :key="
            child.kind === 'person'
              ? child.id
              : child.kind === 'vacancy'
                ? `v:${child.groupId}`
                : 'stack'
          "
          :item="child"
        />
      </ul>
    </template>
  </li>
</template>

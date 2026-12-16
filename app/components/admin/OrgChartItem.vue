<script setup lang="ts">
// One box of the org chart and everything under it: a person, a group nobody manages yet, or a
// stack of people with nobody under them. Lists inside lists, so a screen reader hears the same
// nesting the lines draw.
import { chartKey, type ChartItem } from '#shared/directory/org-chart'

defineProps<{ item: ChartItem }>()
const { t } = useI18n()
const chart = useOrgChart()
</script>

<template>
  <li class="org-item">
    <ul v-if="item.kind === 'stack'" class="org-stack">
      <li v-for="id in item.ids" :key="id">
        <AdminOrgChartPerson :id="id" small />
      </li>
    </ul>
    <template v-else>
      <AdminOrgChartPerson v-if="item.kind === 'person'" :id="item.id" />
      <div v-else class="org-vacancy">
        <strong>{{
          t('admin.org_chart.vacancy', { group: chart.groupName(item.groupId) })
        }}</strong>
        <span>{{ t('admin.org_chart.vacancy_note', { name: chart.name(item.managerId) }) }}</span>
      </div>
      <ul v-if="item.children.length > 0" class="org-branch">
        <AdminOrgChartItem v-for="child in item.children" :key="chartKey(child)" :item="child" />
      </ul>
    </template>
  </li>
</template>

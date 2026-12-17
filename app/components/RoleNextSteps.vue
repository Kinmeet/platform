<script setup lang="ts">
import type { OpenRole } from '#shared/volunteer-roles'

// "What happens after you apply", from the role's words in the admin (ADR-0020): on the role page
// (#13) and again once an application is sent (#17), so the two never differ.
// role="list" on the steps: Safari drops the list meaning of a list styled without numbers.
defineProps<{ role: OpenRole }>()
</script>

<template>
  <ol class="role-next__steps" role="list">
    <li v-for="(step, index) in role.page.next" :key="index">
      <span class="role-next__number" aria-hidden="true">{{ index + 1 }}</span>
      <div>
        <h3 class="role-next__title">{{ step.title }}</h3>
        <p>{{ step.body }}</p>
      </div>
    </li>
  </ol>
</template>

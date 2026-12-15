<script setup lang="ts">
import { publishedRoles, roleKey } from '#shared/forms/roles'
import { hasPage } from '#shared/site-nav'

// The published roles as cards (#12, #301), on the home page and on /roles,
// so the two lists can't drift. Only published roles are listed (Q3), and a
// card links to its role page only once that page exists (W10).
const props = withDefaults(defineProps<{ headingLevel?: 2 | 3 }>(), { headingLevel: 3 })

const { t } = useI18n()

const roles = publishedRoles().map((role) => ({
  ...role,
  key: roleKey(role.slug),
  path: `/roles/${role.slug}`,
}))
const heading = `h${props.headingLevel}`
</script>

<template>
  <ul v-if="roles.length > 0" class="patch role-list">
    <li v-for="role in roles" :key="role.slug" class="role-list__item">
      <div class="role-list__about">
        <component :is="heading">{{ t(`${role.key}.title`) }}</component>
        <p>{{ t(`${role.key}.summary`) }}</p>
      </div>
      <ul class="tag-list">
        <li
          v-for="tag in role.tags"
          :key="tag.id"
          :class="tag.style === 'paid' ? 'tag tag--paid' : 'tag'"
        >
          {{ t(`${role.key}.tags.${tag.id}`) }}
        </li>
      </ul>
      <NuxtLink
        v-if="hasPage(role.path)"
        :to="role.path"
        class="button button--secondary button--small role-list__link"
        :aria-label="t('home.roles.read_more_label', { role: t(`${role.key}.title`) })"
      >
        {{ t('home.roles.read_more') }}
      </NuxtLink>
    </li>
  </ul>
</template>

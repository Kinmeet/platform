<script setup lang="ts">
import { hasPage } from '#shared/site-nav'

// The listed and open roles as cards (#12, #301), on the home page and on /roles, so the two
// lists can't drift. They come from the admin (ADR-0020): drafts aren't listed, and a card links
// to its role page only once the role is open (W10). The words are an admin's, shown as text.
// Both lists carry role="list": Safari drops the list meaning of a list styled without bullets.
const props = withDefaults(defineProps<{ headingLevel?: 2 | 3 }>(), { headingLevel: 3 })

const { t } = useI18n()

const { roles: listed, failed } = await useListedRoles()
const roles = computed(() =>
  listed.value.map((role) => ({
    ...role,
    path: role.status === 'open' ? `/roles/${role.slug}` : null,
  })),
)
const heading = `h${props.headingLevel}`
// With no roles open, Say hello is the next step for someone who'd like to help (A22).
const sayHello = hasPage('/say-hello')
</script>

<template>
  <ul v-if="roles.length > 0" class="patch role-list" role="list">
    <li v-for="role in roles" :key="role.slug" class="role-list__item">
      <div class="role-list__about">
        <component :is="heading">{{ role.title }}</component>
        <p>{{ role.summary }}</p>
        <ul class="tag-list" role="list">
          <li
            v-for="(tag, index) in role.tags"
            :key="index"
            :class="tag.paid ? 'tag tag--paid' : 'tag'"
          >
            {{ tag.text }}
          </li>
        </ul>
      </div>
      <NuxtLink
        v-if="role.path"
        :to="role.path"
        class="button button--secondary button--small role-list__link"
        :aria-label="t('home.roles.read_more_label', { role: role.title })"
      >
        {{ t('home.roles.read_more') }}
      </NuxtLink>
    </li>
  </ul>
  <p v-else-if="failed" class="role-list__empty">{{ t('home.roles.unavailable') }}</p>
  <i18n-t
    v-else-if="sayHello"
    keypath="home.roles.none_say_hello"
    tag="p"
    class="role-list__empty"
    scope="global"
  >
    <template #link>
      <NuxtLink to="/say-hello">{{ t('home.roles.none_say_hello_link') }}</NuxtLink>
    </template>
  </i18n-t>
  <p v-else class="role-list__empty">{{ t('home.roles.none') }}</p>
</template>

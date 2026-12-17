<script setup lang="ts">
import { hasPage } from '#shared/site-nav'

// One page per open role (W4, #13). Draft, listed and unknown roles are a 404, so a role only gets
// a page once it is opened in the admin (Q3, ADR-0020). Its words are an admin's, shown as text.
const { t } = useI18n()
const route = useRoute()

const role = await useOpenRole(route.params.role)

// An open role always has its application form (the server checks when it opens).
const applyPath = `/roles/${role.slug}/apply`
const sayHello = hasPage('/say-hello')

useHead({
  title: () => role.title,
  meta: [{ name: 'description', content: () => role.summary }],
})
</script>

<template>
  <div class="role-page">
    <section class="role-intro" aria-labelledby="role-title">
      <NuxtLink to="/roles" class="role-intro__back">
        <span aria-hidden="true">←</span> {{ t('role_page.all_roles') }}
      </NuxtLink>
      <h1 id="role-title">{{ role.title }}</h1>
      <p class="lede">{{ role.summary }}</p>
    </section>

    <div class="role-body">
      <aside class="patch role-glance" aria-labelledby="glance-title">
        <h2 id="glance-title">{{ t('role_page.glance') }}</h2>
        <dl class="role-glance__list">
          <div v-for="(row, index) in role.page.glance" :key="index">
            <dt>{{ row.label }}</dt>
            <dd>{{ row.value }}</dd>
          </div>
        </dl>
        <NuxtLink :to="applyPath" class="button button--primary button--block">
          {{ role.page.apply }}
        </NuxtLink>
        <i18n-t
          v-if="sayHello"
          keypath="role_page.questions"
          tag="p"
          class="role-glance__questions"
          scope="global"
        >
          <template #link>
            <NuxtLink to="/say-hello">{{ t('site.nav.say_hello') }}</NuxtLink>
          </template>
        </i18n-t>
      </aside>

      <div class="role-sections">
        <section v-for="(section, index) in role.page.sections" :key="index">
          <h2 :id="`section-${index + 1}`">{{ section.heading }}</h2>
          <p>{{ section.body }}</p>
        </section>
      </div>
    </div>

    <WaveDivider tone="sand" />
    <section class="role-next ends-on-sand" aria-labelledby="next-title">
      <h2 id="next-title">{{ t('role_page.next') }}</h2>
      <RoleNextSteps :role="role" />
      <NuxtLink :to="applyPath" class="button button--primary button--block role-next__apply">
        {{ role.page.apply }}
      </NuxtLink>
    </section>
  </div>
</template>

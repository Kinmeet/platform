<script setup lang="ts">
// A role's application (#15), drawn by the forms engine from the role's stored form (ADR-0011
// phase 4): the form's slug is the role's. Its pages, the endings that stop an application, the
// checks and the stages are in the builder. Only a published role has the page; any other answers
// 404. The route is a form page, so the spam check may load, but it loads only on the last page,
// once it's needed (#81). The frame around the form is the application's own, as before the
// engine (#308): the step list beside it, and once it is sent, what happens next.
import { roleKey } from '#shared/forms/roles'
import { hasPage } from '#shared/site-nav'

definePageMeta({ layout: 'focused' })

const { t } = useI18n()
const route = useRoute()
const role = requirePublishedRole(route.params.role)
const key = roleKey(role.slug)
const sayHello = hasPage('/say-hello')
</script>

<template>
  <FormsPage
    :slug="role.slug"
    indexed
    :spam-check-on-load="false"
    layout="steps"
    :eyebrow="t('apply.applying_for', { role: t(`${key}.title`) })"
    :sent-title="t('apply.sent.title')"
  >
    <template #sent>
      <p>{{ t('apply.sent.keep_a_note') }}</p>
      <section class="patch forms-next" aria-labelledby="sent-next">
        <h2 id="sent-next">{{ t('apply.sent.next') }}</h2>
        <RoleNextSteps :role="role" />
      </section>
      <NuxtLink to="/roles" class="button button--secondary self-start">
        {{ t('apply.sent.back_to_roles') }}
      </NuxtLink>
      <template v-if="sayHello">
        <p>{{ t('apply.sent.questions') }}</p>
        <NuxtLink to="/say-hello" class="forms-link-button self-start">
          {{ t('apply.sent.say_hello') }}
        </NuxtLink>
      </template>
    </template>
  </FormsPage>
</template>

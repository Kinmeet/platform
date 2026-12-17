<script setup lang="ts">
// A role's application (#15), drawn by the forms engine from the role's stored form (ADR-0011
// phase 4): the form's slug is the role's. Its pages, the endings that stop an application, the
// checks and the stages are in the builder. Only an open role has the page (ADR-0020); any other
// answers 404. The route is a form page, so the spam check may load, but it loads only on the last page,
// once it's needed (#81). The frame around the form is the application's own, as before the
// engine (#308): the step list beside it, and once it is sent, what happens next.
import { privacyPage } from '#shared/pages/privacy'
import { purposes } from '#shared/privacy/purposes'
import { hasPage } from '#shared/site-nav'

definePageMeta({ layout: 'focused' })

const { t } = useI18n()
const route = useRoute()
const role = await useOpenRole(route.params.role)
const sayHello = hasPage('/say-hello')
// The privacy notice link waits for its page, as on Say hello: a draft page has no public link.
const privacyLink = hasPage(privacyPage.path)
// "Where this goes" is written per application purpose, so a trustee's check step says "trustee
// record" and any other volunteer's says "volunteer record". It follows the form's P3 purpose, not
// the role's address, so any role whose form collects for a purpose says that purpose's words. Its
// keeping time comes from P3.
const whereWords = {
  trustee_application: 'apply.where_it_goes.body',
  volunteer_application: 'apply.where_it_goes.body_volunteer',
} as const
const goesTo =
  role.purpose && Object.hasOwn(whereWords, role.purpose)
    ? (role.purpose as keyof typeof whereWords)
    : null
const whereItGoes = goesTo !== null
const whereKey = goesTo ? whereWords[goesTo] : ''
const keptMonths = goesTo ? purposes[goesTo].retention.months : 0
</script>

<template>
  <FormsPage
    :slug="role.slug"
    indexed
    :spam-check-on-load="false"
    layout="steps"
    :eyebrow="t('apply.applying_for', { role: role.title })"
    :sent-title="t('apply.sent.title')"
  >
    <!-- Fixed text, as before the engine (#310): where the application goes, then where a
         disclosure goes (SG6). Shown on "check and send", once the form has that step. -->
    <template v-if="whereItGoes" #review-note>
      <div class="note" data-testid="where-it-goes">
        <!-- A heading like the check step's own sections, set like the text under it. -->
        <h2 class="forms-note__title">{{ t('apply.where_it_goes.heading') }}</h2>
        <p>{{ t(whereKey, { months: keptMonths }) }}</p>
        <p>{{ t('apply.where_it_goes.safety') }}</p>
        <i18n-t v-if="privacyLink" keypath="apply.where_it_goes.privacy" tag="p" scope="global">
          <template #link>
            <NuxtLink :to="privacyPage.path">{{ t('apply.where_it_goes.privacy_link') }}</NuxtLink>
          </template>
        </i18n-t>
      </div>
    </template>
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
        <NuxtLink to="/say-hello" class="forms-link-button forms-link-button--flush self-start">
          {{ t('apply.sent.say_hello') }}
        </NuxtLink>
      </template>
    </template>
  </FormsPage>
</template>

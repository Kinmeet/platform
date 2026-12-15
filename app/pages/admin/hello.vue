<script setup lang="ts">
// Say hello messages (#321): the say hello form's state and how many messages are kept, with the
// way to read them and to change the form. The form is found by its purpose, not its address.
// It is the same forms engine as the applications; the server checks the permission again. Each
// form is named by its address, so two say hello forms never share a heading or link name (Robin,
// #322).
definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
useHead({ title: () => t('admin.areas.hello.title') })

const { forms, error, refusal, loading, refresh } = useAreaForms('hello')
const address = (slug: string) => `/f/${slug}`
</script>

<template>
  <div class="admin-page">
    <p>
      <NuxtLink to="/admin">{{ t('admin.areas.back.home') }}</NuxtLink>
    </p>
    <h1>{{ t('admin.areas.hello.title') }}</h1>
    <p>{{ t('admin.areas.hello.lead') }}</p>

    <p v-if="loading" role="status">{{ t('forms.fill.loading') }}</p>
    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      :title="refusalMessage(refusal, { t, te })"
    >
      <!-- Trying again can't help once the sign-in has ended: the way on is to sign in again. -->
      <template v-if="isSignedOut(refusal)" #description>
        <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
      </template>
      <template v-else #actions>
        <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <p v-else-if="forms.length === 0">{{ t('admin.areas.hello.none') }}</p>
    <template v-else>
      <section
        v-for="form in forms"
        :key="form.id"
        :aria-labelledby="`hello-${form.id}`"
        class="admin-area"
      >
        <h2 :id="`hello-${form.id}`">
          {{ t('admin.areas.hello.form_heading', { address: address(form.slug) }) }}
        </h2>
        <dl class="admin-area__facts">
          <div>
            <dt>{{ t('admin.areas.state') }}</dt>
            <dd>
              {{ t(`forms.builder.status.${form.status}`) }}
              <template v-if="form.liveVersion !== null">
                ({{ t('forms.builder.version', { n: form.liveVersion }) }})
              </template>
            </dd>
          </div>
          <div>
            <dt>{{ t('admin.areas.hello.kept') }}</dt>
            <dd>{{ form.kept }}</dd>
          </div>
        </dl>
        <div class="admin-area__actions">
          <UButton
            :to="`/admin/forms/${form.id}/responses`"
            :label="t('admin.areas.hello.read')"
            :aria-label="t('admin.areas.hello.read_named', { address: address(form.slug) })"
          />
          <NuxtLink
            :to="`/admin/forms/${form.id}`"
            :aria-label="t('admin.areas.hello.change_named', { address: address(form.slug) })"
          >
            {{ t('admin.areas.hello.change') }}
          </NuxtLink>
        </div>
      </section>
    </template>
  </div>
</template>

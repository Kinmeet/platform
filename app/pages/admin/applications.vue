<script setup lang="ts">
// Applications (#321): one row per application form, by role, with how many applications wait
// for a decision and how many are kept, and links to its applications and its questions. Below,
// the way to open applications for another role: only application purposes can be chosen here
// (shared/forms/areas.ts). It is the same forms engine as say hello; the server checks the
// permission again.
import { applicationPurposes } from '#shared/forms/areas'

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
useHead({ title: () => t('admin.areas.applications.title') })

const { forms, error, refusal, loading, refresh } = useAreaForms('applications')
</script>

<template>
  <div class="admin-page">
    <h1>{{ t('admin.areas.applications.title') }}</h1>
    <p>{{ t('admin.areas.applications.lead') }}</p>

    <section aria-labelledby="applications-list">
      <h2 id="applications-list">{{ t('admin.areas.applications.heading') }}</h2>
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
      <p v-else-if="forms.length === 0">{{ t('admin.areas.applications.none') }}</p>
      <div v-else class="admin-table-scroll">
        <table class="forms-table">
          <thead>
            <tr>
              <th scope="col">{{ t('admin.areas.applications.role') }}</th>
              <th scope="col">{{ t('admin.areas.state') }}</th>
              <th scope="col" class="admin-number">
                {{ t('admin.areas.applications.waiting') }}
              </th>
              <th scope="col" class="admin-number">{{ t('admin.areas.applications.kept') }}</th>
              <th scope="col">{{ t('admin.areas.applications.links') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="form in forms" :key="form.id">
              <th :id="`role-${form.id}`" scope="row">
                {{ t(`forms.builder.purposes.${form.purpose}`) }}
                <span class="admin-area__address">/f/{{ form.slug }}</span>
              </th>
              <td>
                {{ t(`forms.builder.status.${form.status}`) }}
                <template v-if="form.liveVersion !== null">
                  ({{ t('forms.builder.version', { n: form.liveVersion }) }})
                </template>
              </td>
              <td class="admin-number">{{ form.waiting }}</td>
              <td class="admin-number">{{ form.kept }}</td>
              <td>
                <span class="admin-area__actions">
                  <!-- Each link is described by its row's role, so it makes sense on its own. -->
                  <NuxtLink
                    :to="`/admin/forms/${form.id}/responses`"
                    :aria-describedby="`role-${form.id}`"
                  >
                    {{ t('admin.areas.applications.read') }}
                  </NuxtLink>
                  <NuxtLink :to="`/admin/forms/${form.id}`" :aria-describedby="`role-${form.id}`">
                    {{ t('admin.areas.applications.change') }}
                  </NuxtLink>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section aria-labelledby="applications-new">
      <h2 id="applications-new">{{ t('admin.areas.applications.new') }}</h2>
      <p>{{ t('admin.areas.applications.new_lead') }}</p>
      <FormsBuilderNew
        :purposes="applicationPurposes"
        :purpose-label="t('admin.areas.applications.purpose')"
        :purpose-help="t('admin.areas.applications.purpose_help')"
        :purpose-missing="t('admin.areas.applications.purpose_missing')"
      />
    </section>
  </div>
</template>

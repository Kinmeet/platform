<script setup lang="ts">
// The volunteer directory (#234, plan 08.3): everyone active, by community name, with their roles
// and groups. Nothing else about anyone is sent here (firm rule 3, P3); the server checks
// `directory.read`. Read in the browser like the other admin data, so nothing is cached in the
// server-rendered page.
definePageMeta({ layout: 'admin' })
const { t } = useI18n()
const route = useRoute()
useHead({ title: () => t('admin.directory.title') })

const { data, status, refresh, refusal, refusalText, roleTitle } = useDirectory()
const people = computed(() => data.value?.people ?? [])
</script>

<template>
  <div class="admin-page">
    <h1>{{ t('admin.directory.title') }}</h1>
    <p>{{ t('admin.directory.lead') }}</p>
    <p>
      <NuxtLink to="/admin/directory/groups">{{ t('admin.directory.groups_link') }}</NuxtLink>
    </p>

    <p v-if="status === 'pending' && !data" role="status">{{ t('admin.directory.loading') }}</p>
    <UAlert v-else-if="refusal" role="alert" color="error" variant="subtle" :title="refusalText!">
      <template v-if="isSignedOut(refusal)" #description>
        <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
      </template>
      <template v-else-if="refusal !== 'forbidden'" #actions>
        <UButton :label="t('admin.directory.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <p v-else-if="people.length === 0">{{ t('admin.directory.none') }}</p>
    <div v-else class="admin-table-scroll">
      <table class="forms-table">
        <thead>
          <tr>
            <th scope="col">{{ t('admin.directory.name') }}</th>
            <th scope="col">{{ t('admin.directory.roles') }}</th>
            <th scope="col">{{ t('admin.directory.groups') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="person in people" :key="person.id">
            <th scope="row">{{ visibleText(person.callName) }}</th>
            <td>
              <ul v-if="person.roles.length > 0">
                <li v-for="held in person.roles" :key="`${held.role}:${held.group?.id ?? ''}`">
                  {{ roleTitle(held) }}
                </li>
              </ul>
              <template v-else>{{ t('admin.directory.no_roles') }}</template>
            </td>
            <td>
              <ul v-if="person.groups.length > 0">
                <li v-for="group in person.groups" :key="group.id">
                  <NuxtLink :to="`/admin/directory/groups#group-${group.slug}`">
                    {{
                      group.member === 'manager'
                        ? t('admin.directory.manages', { group: visibleText(group.name) })
                        : visibleText(group.name)
                    }}
                  </NuxtLink>
                </li>
              </ul>
              <template v-else>{{ t('admin.directory.no_groups') }}</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

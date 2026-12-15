<script setup lang="ts">
// Local groups and teams in the directory (#234, plan 08.3): who manages each, who is in it, the
// roles that come with being in it, and how groups sit inside one another. Community names only
// (firm rule 3, P3); the server checks `directory.read`.
definePageMeta({ layout: 'admin' })
const { t } = useI18n()
const route = useRoute()
useHead({ title: () => t('admin.directory.group_page.title') })

const { data, status, refresh, refusal, refusalText, roleTitle } = useDirectory()
const groups = computed(() => data.value?.groups ?? [])
const anchor = (slug: string) => `group-${slug}`
</script>

<template>
  <div class="admin-page">
    <p>
      <NuxtLink to="/admin">{{ t('admin.title') }}</NuxtLink>
    </p>
    <h1>{{ t('admin.directory.group_page.title') }}</h1>
    <p>{{ t('admin.directory.group_page.lead') }}</p>
    <p>
      <NuxtLink to="/admin/directory">{{ t('admin.directory.people_link') }}</NuxtLink>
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
    <p v-else-if="groups.length === 0">{{ t('admin.directory.group_page.none') }}</p>
    <template v-else>
      <section
        v-for="group in groups"
        :id="anchor(group.slug)"
        :key="group.id"
        :aria-labelledby="`${anchor(group.slug)}-name`"
        class="space-y-2 py-4"
      >
        <h2 :id="`${anchor(group.slug)}-name`">
          {{ visibleText(group.name) }}
          <UBadge
            class="ms-2"
            color="neutral"
            variant="subtle"
            :label="t(`admin.directory.group_page.${group.kind}`)"
          />
        </h2>
        <dl class="forms-publish__facts">
          <template v-if="group.parents.length > 0">
            <dt>{{ t('admin.directory.group_page.inside') }}</dt>
            <dd>
              <ul>
                <li v-for="parent in group.parents" :key="parent.id">
                  <a :href="`#${anchor(parent.slug)}`">{{ visibleText(parent.name) }}</a>
                </li>
              </ul>
            </dd>
          </template>
          <template v-if="group.subgroups.length > 0">
            <dt>{{ t('admin.directory.group_page.subgroups') }}</dt>
            <dd>
              <ul>
                <li v-for="child in group.subgroups" :key="child.id">
                  <a :href="`#${anchor(child.slug)}`">{{ visibleText(child.name) }}</a>
                </li>
              </ul>
            </dd>
          </template>
          <template v-if="group.roles.length > 0">
            <dt>{{ t('admin.directory.group_page.roles') }}</dt>
            <dd>
              <ul>
                <li v-for="held in group.roles" :key="`${held.role}:${held.group?.id ?? ''}`">
                  {{ roleTitle(held) }}
                </li>
              </ul>
            </dd>
          </template>
          <dt>{{ t('admin.directory.group_page.managers') }}</dt>
          <dd>
            <ul v-if="group.managers.length > 0">
              <li v-for="person in group.managers" :key="person.id">
                {{ visibleText(person.callName) }}
              </li>
            </ul>
            <template v-else>{{ t('admin.directory.group_page.no_managers') }}</template>
          </dd>
          <dt>{{ t('admin.directory.group_page.members') }}</dt>
          <dd>
            <ul v-if="group.members.length > 0">
              <li v-for="person in group.members" :key="person.id">
                {{ visibleText(person.callName) }}
              </li>
            </ul>
            <template v-else>{{ t('admin.directory.group_page.no_members') }}</template>
          </dd>
        </dl>
      </section>
    </template>
  </div>
</template>

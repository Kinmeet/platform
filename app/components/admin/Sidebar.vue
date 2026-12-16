<script setup lang="ts">
// The admin dashboard's sidebar content (layouts/admin.vue): the way home, the areas the person
// may open and who is signed in. Drawn twice by the layout, in the wide screen's sidebar and in
// the phone's slide-over menu, from the same items. Built from plain elements rather than Nuxt
// UI's dashboard sidebar, whose width is an inline style our content security policy refuses.
import type { NavigationMenuItem } from '@nuxt/ui'

defineProps<{
  navigation: NavigationMenuItem[][]
  collapsed?: boolean
  name?: string | null
  /** How many safeguarding items nobody has opened yet, when there are some. */
  unopened?: number | null
}>()

const { t } = useI18n()
</script>

<template>
  <div class="admin-sidebar flex min-h-full flex-1 flex-col">
    <div class="flex min-h-(--ui-header-height) shrink-0 items-center gap-2 px-4 py-3">
      <NuxtLink
        to="/"
        class="admin-shell__home"
        :aria-label="collapsed ? t('admin.shell.home_link') : undefined"
      >
        <span v-if="collapsed" class="admin-shell__mark" aria-hidden="true">K</span>
        <SiteWordmark v-else />
      </NuxtLink>
      <UBadge
        v-if="!collapsed"
        :label="t('admin.shell.admin_badge')"
        color="neutral"
        variant="outline"
        class="rounded-full bg-(--colour-elevated) font-(family-name:--font-display)"
      />
    </div>

    <div class="flex flex-1 flex-col overflow-y-auto px-3 py-2">
      <UNavigationMenu
        :aria-label="t('admin.shell.sidebar_label')"
        :collapsed="collapsed"
        :items="navigation"
        orientation="vertical"
        :tooltip="collapsed"
        :ui="{
          label: 'text-xs font-semibold uppercase tracking-wide text-(--colour-text-muted)',
          link: 'text-(length:--text-body) py-2',
          linkLeadingIcon: 'size-5',
        }"
      >
        <!-- The count is a reminder, read out with what it counts. -->
        <template #safeguarding-trailing>
          <UBadge
            :label="String(unopened)"
            color="neutral"
            variant="outline"
            class="rounded-full bg-(--colour-sunwarm) text-(--colour-bark) tabular-nums"
            aria-hidden="true"
          />
          <span class="sr-only">{{ t('admin.safeguarding_waiting', { n: unopened }) }}</span>
        </template>
      </UNavigationMenu>
    </div>

    <div v-if="name && !collapsed" class="shrink-0 border-t border-default px-4 py-3">
      <p class="min-w-0 truncate text-sm text-muted">
        {{ t('admin.bar.signed_in_as', { name }) }}
      </p>
    </div>
  </div>
</template>

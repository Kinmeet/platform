<script setup lang="ts">
// The admin dashboard's sidebar content (layouts/admin.vue): the way home, the areas the person
// may open and who is signed in. Drawn twice by the layout, in the wide screen's sidebar and in
// the phone's slide-over menu, from the same items. Built from plain elements rather than Nuxt
// UI's dashboard sidebar, whose width is an inline style our content security policy refuses.
import type { NavigationMenuItem } from '@nuxt/ui'

const props = defineProps<{
  navigation: NavigationMenuItem[][]
  collapsed?: boolean
  name?: string | null
  /** How many safeguarding items nobody has opened yet, when there are some. */
  unopened?: number | null
}>()

const { t } = useI18n()

// Narrowed to icons, each link still says its name to a screen reader, and on hover or focus in a
// tooltip, so it is drawn here rather than by the menu, which hides the words (Robin, #372).
const iconGroups = computed(() =>
  props.navigation.map((group) => group.filter((item) => item.type !== 'label' && item.to)),
)
// The layout marks each entry's `active` by one rule, so both sidebars agree.
const isCurrent = (item: NavigationMenuItem) => item.active === true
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
      <nav v-if="collapsed" :aria-label="t('admin.shell.sidebar_label')">
        <ul class="admin-sidebar__icons">
          <template v-for="(group, g) in iconGroups" :key="g">
            <li
              v-for="(item, i) in group"
              :key="String(item.to)"
              :class="{ 'admin-sidebar__icons-start': g > 0 && i === 0 }"
            >
              <UTooltip :text="item.label" :content="{ side: 'right' }">
                <NuxtLink
                  :to="item.to"
                  class="admin-sidebar__icon-link"
                  :aria-current="isCurrent(item) ? 'page' : undefined"
                >
                  <UIcon :name="item.icon!" class="size-5" aria-hidden="true" />
                  <span class="sr-only">
                    {{ item.label }}
                    <template v-if="item.slot === 'safeguarding'">
                      {{ t('admin.safeguarding_waiting', { n: unopened }) }}
                    </template>
                  </span>
                  <span
                    v-if="item.slot === 'safeguarding'"
                    class="admin-sidebar__dot"
                    aria-hidden="true"
                  />
                </NuxtLink>
              </UTooltip>
            </li>
          </template>
        </ul>
      </nav>
      <UNavigationMenu
        v-else
        :aria-label="t('admin.shell.sidebar_label')"
        :items="navigation"
        orientation="vertical"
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

    <div class="shrink-0 border-t border-default py-3" :class="collapsed ? 'px-3' : 'px-4'">
      <!-- A plain way back to the public site; the wordmark above goes there too, but few people
           read a logo as a link (the founder, #398). Narrowed, it is drawn like the menu's icon
           links, with its name in a tooltip and for screen readers. Wide, it is at least 24px tall, a
           target easy to hit (WCAG 2.5.8). -->
      <UTooltip v-if="collapsed" :text="t('admin.shell.site_link')" :content="{ side: 'right' }">
        <NuxtLink to="/" class="admin-sidebar__icon-link">
          <UIcon name="i-lucide-house" class="size-5" aria-hidden="true" />
          <span class="sr-only">{{ t('admin.shell.site_link') }}</span>
        </NuxtLink>
      </UTooltip>
      <NuxtLink
        v-else
        to="/"
        class="admin-sidebar__site inline-flex min-h-6 items-center gap-2 text-sm"
      >
        <UIcon name="i-lucide-house" class="size-4 shrink-0" aria-hidden="true" />
        {{ t('admin.shell.site_link') }}
      </NuxtLink>
      <p v-if="name && !collapsed" class="mt-2 min-w-0 truncate text-sm text-muted">
        {{ t('admin.bar.signed_in_as', { name }) }}
      </p>
    </div>
  </div>
</template>

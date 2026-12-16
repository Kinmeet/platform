<script setup lang="ts">
import { linkHref, liveLinks, mainNav } from '#shared/site-nav'

const { t } = useI18n()
const route = useRoute()
const links = liveLinks(mainNav)

/**
 * True on the link's own page and on the pages under it (a role's page sits under Roles), so the
 * header shows where the person is.
 */
function isCurrent(path: string): boolean {
  // The home page is everything's parent, so it only counts as current on itself.
  if (path === '/') return route.path === '/'
  return route.path === path || route.path.startsWith(`${path}/`)
}

/**
 * The same for screen readers: "page" on the link's own page, "true" on a page under it. NuxtLink
 * only sets the first, on an exact match (Robin, #369).
 */
function ariaCurrent(path: string): 'page' | 'true' | undefined {
  if (route.path === path) return 'page'
  return isCurrent(path) ? 'true' : undefined
}
</script>

<template>
  <header class="site-header">
    <NuxtLink to="/" class="site-header__home">
      <SiteWordmark />
    </NuxtLink>
    <nav v-if="links.length > 0" class="site-nav" :aria-label="t('site.nav.main_label')">
      <NuxtLink
        v-for="link in links"
        :key="link.id"
        :to="linkHref(link)"
        :aria-current="ariaCurrent(link.path)"
        :class="[
          link.id === 'say_hello' ? 'button button--secondary button--small' : 'site-nav__link',
          { 'is-current': isCurrent(link.path) },
        ]"
      >
        {{ t(`site.nav.${link.id}`) }}
      </NuxtLink>
    </nav>
  </header>
</template>

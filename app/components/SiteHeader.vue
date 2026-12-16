<script setup lang="ts">
import { linkHref, liveLinks, mainNav } from '#shared/site-nav'

const { t } = useI18n()
const route = useRoute()
const links = liveLinks(mainNav)

/**
 * True on the link's own page and on the pages under it (a role's page sits under Roles), so the
 * header shows where the person is. The link's own page also gets `aria-current="page"` from
 * NuxtLink, so screen readers hear it too.
 */
function isCurrent(path: string): boolean {
  return route.path === path || route.path.startsWith(`${path}/`)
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

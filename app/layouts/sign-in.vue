<script setup lang="ts">
// The layout for signing in and the passkey steps around it: one framed panel in the middle of
// the page and nothing else to read, so the way in is the first thing anyone sees. The pages
// draw the panel with `SignInShell`. Under it sit the two statements a person
// may want before signing in (how we handle data, accessibility); the wordmark in the panel
// is the way home. These pages are never indexed.
import { linkHref, liveLinks, footerNav } from '#shared/site-nav'

const { t } = useI18n()

useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] })

const links = liveLinks(footerNav).filter((link) => ['data', 'accessibility'].includes(link.id))
</script>

<template>
  <div class="sign-in-site">
    <SkipLink />
    <main id="main" class="sign-in-site__main" tabindex="-1">
      <slot />
    </main>
    <footer v-if="links.length > 0" class="sign-in-site__footer">
      <nav :aria-label="t('signInShell.footerLabel')">
        <ul>
          <li v-for="link in links" :key="link.id">
            <NuxtLink :to="linkHref(link)">{{ t(`site.nav.${link.id}`) }}</NuxtLink>
          </li>
        </ul>
      </nav>
    </footer>
  </div>
</template>

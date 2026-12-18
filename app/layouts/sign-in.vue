<script setup lang="ts">
// The layout for signing in and the passkey steps around it: one framed panel in the middle of
// the page and nothing else to read, so the way in is the first thing anyone sees. The pages
// draw the panel with `SignInShell`. Under it sit the link to the source code (AGPL section 13,
// as on every page) and, once published, the two statements a person may want before signing
// in (how we handle data, accessibility), after a link back to the website. The wordmark in the
// panel goes home too. These pages are never indexed.
import { SOURCE_CODE_URL, footerNav, linkHref, liveLinks } from '#shared/site-nav'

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
    <footer class="sign-in-site__footer">
      <nav :aria-label="t('signInShell.footerLabel')">
        <ul>
          <!-- The wordmark in the panel goes home too, but a link that says so is easier to find
               (the founder, #398). -->
          <li>
            <NuxtLink to="/">{{ t('signInShell.back_to_site') }}</NuxtLink>
          </li>
          <li v-for="link in links" :key="link.id">
            <NuxtLink :to="linkHref(link)">{{ t(`site.nav.${link.id}`) }}</NuxtLink>
          </li>
        </ul>
      </nav>
      <i18n-t keypath="site.footer.source" tag="p" scope="global">
        <template #link>
          <a :href="SOURCE_CODE_URL">{{ t('site.footer.source_link') }}<ExternalLinkCue /></a>
        </template>
      </i18n-t>
    </footer>
  </div>
</template>

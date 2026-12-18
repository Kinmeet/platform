<script setup lang="ts">
// The public footer (the founder's redesign, option C): the wordmark and what Kinmeet is, the main
// links, then a smaller row with the notice and statements, the source code (AGPL section 13) and
// the way in for volunteers (#398). On a phone the main links are full-width rows and the smaller
// links sit in two columns. A link waits for its page, so a draft page never shows here (W10).
import {
  SOURCE_CODE_URL,
  footerMainNav,
  footerPolicyNav,
  linkHref,
  liveLinks,
} from '#shared/site-nav'

const { t } = useI18n()
const mainLinks = liveLinks(footerMainNav)
const policyLinks = liveLinks(footerPolicyNav)
</script>

<template>
  <div class="site-footer-wrap">
    <WaveDivider tone="green" />
    <footer class="site-footer on-dark">
      <div class="site-footer__top">
        <div class="site-footer__about">
          <SiteWordmark />
          <p>{{ t('site.footer.tagline') }}</p>
        </div>
        <nav
          v-if="mainLinks.length > 0"
          class="site-footer__nav"
          :aria-label="t('site.nav.footer_label')"
        >
          <ul>
            <li v-for="link in mainLinks" :key="link.id">
              <NuxtLink :to="linkHref(link)">
                {{ t(`site.nav.${link.id}`) }}
                <UIcon
                  name="i-lucide-chevron-right"
                  class="site-footer__chevron"
                  aria-hidden="true"
                />
              </NuxtLink>
            </li>
          </ul>
        </nav>
      </div>
      <div class="site-footer__bottom">
        <nav
          v-if="policyLinks.length > 0"
          class="site-footer__policies"
          :aria-label="t('site.nav.policies_label')"
        >
          <ul>
            <li v-for="link in policyLinks" :key="link.id">
              <NuxtLink :to="linkHref(link)">{{ t(`site.nav.${link.id}`) }}</NuxtLink>
            </li>
          </ul>
        </nav>
        <div class="site-footer__actions">
          <a :href="SOURCE_CODE_URL" class="site-footer__source">
            <UIcon name="i-lucide-code-xml" aria-hidden="true" />
            {{ t('site.footer.source_code') }}
            <ExternalLinkCue />
          </a>
          <NuxtLink to="/sign-in" class="site-footer__sign-in">
            <UIcon name="i-lucide-key-round" aria-hidden="true" />
            {{ t('site.footer.volunteer_sign_in') }}
          </NuxtLink>
        </div>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
// The admin screens' layout (APP-06, #208): a small bar with the way home, who is signed in and
// a way to sign out, so a volunteer on a shared or family computer can end the session rather
// than leave it running until it expires. The admin pages are never indexed: the server says so
// in a header too, and this sets it once for every page that uses the layout.
import { SOURCE_CODE_URL, footerNav, linkHref, liveLinks } from '#shared/site-nav'

const { t } = useI18n()
const route = useRoute()

useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] })

// Who is signed in (#174). Read in the browser, like the rest of the admin data, and only the
// name is kept; if it can't be read, the bar leaves it out and Sign out still works. Its own key,
// so the `pick` never trims the admin home's copy of the same response (#244).
const { data: me } = useFetch<{ name: string }>('/api/admin/me', {
  server: false,
  key: 'admin:me:name',
  pick: ['name'],
})

// The statement and the privacy notice stay in reach on the admin screens too (Robin, #249).
const footerLinks = liveLinks(footerNav).filter((link) =>
  ['data', 'accessibility'].includes(link.id),
)

// A page (the builder) can ask to finish its work, such as an unsaved change, before signing out.
// That work gets a few seconds and can't stop the sign-out (`finishBeforeSignOut`).
const beforeSignOut = new Set<BeforeSignOut>()
provide(BEFORE_SIGN_OUT, (work) => {
  beforeSignOut.add(work)
  return () => beforeSignOut.delete(work)
})

const signingOut = ref(false)
// A form post the server refused comes back to the admin home with `?sign_out=refused`.
const refused = ref(route.query.sign_out === 'refused')
// The refusal goes in the page title too, since an alert already there when a page loads isn't
// reliably announced (Robin, #249): "Signing out didn't work – Admin – Kinmeet".
useHead({
  titleTemplate: (page) => {
    const site = t('site.name')
    const titled = page ? t('site.title_pattern', { page, site }) : site
    if (!refused.value) return titled
    return t('site.title_pattern', { page: t('admin.bar.sign_out_failed_title'), site: titled })
  },
})
const signOutButton = useTemplateRef<{ $el: HTMLElement }>('signOutButton')

/**
 * Signs out with the same post the form makes without JavaScript, then loads the home page
 * afresh, so nothing read on the admin screens stays in the page's memory.
 */
async function signOut() {
  if (signingOut.value) return
  signingOut.value = true
  refused.value = false
  try {
    await finishBeforeSignOut(beforeSignOut)
    await $fetch('/api/auth/sign-out', { method: 'POST' })
    await navigateTo('/', { external: true, replace: true })
  } catch {
    // Whatever the reason, the person must know they are still signed in.
    refused.value = true
    signingOut.value = false
    // The button was disabled while busy, so focus fell to the page; put it back (Robin, #249).
    await nextTick()
    signOutButton.value?.$el.focus()
  }
}
</script>

<template>
  <div class="site">
    <SkipLink />
    <header class="site-header">
      <NuxtLink to="/" class="site-header__home">
        <SiteWordmark />
      </NuxtLink>
      <div class="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
        <nav :aria-label="t('admin.bar.nav_label')">
          <NuxtLink to="/admin">{{ t('admin.bar.home') }}</NuxtLink>
        </nav>
        <p v-if="me?.name">
          {{ t('admin.bar.signed_in_as', { name: me.name }) }}
        </p>
        <form method="post" action="/api/auth/sign-out" @submit.prevent="signOut">
          <UButton
            ref="signOutButton"
            type="submit"
            variant="outline"
            :loading="signingOut"
            :label="t('admin.bar.sign_out')"
          />
        </form>
      </div>
    </header>
    <div role="alert">
      <p v-if="refused" class="px-4 py-2">{{ t('admin.bar.sign_out_failed') }}</p>
    </div>
    <main id="main" class="site__main" tabindex="-1">
      <slot />
    </main>
    <footer class="border-t border-default px-4 py-4">
      <nav :aria-label="t('site.nav.footer_label')" class="flex flex-wrap gap-x-6 gap-y-2">
        <NuxtLink v-for="link in footerLinks" :key="link.id" :to="linkHref(link)">
          {{ t(`site.nav.${link.id}`) }}
        </NuxtLink>
      </nav>
      <i18n-t keypath="site.footer.source" tag="p" class="mt-2 text-sm" scope="global">
        <template #link>
          <a :href="SOURCE_CODE_URL">{{ t('site.footer.source_link') }}</a>
        </template>
      </i18n-t>
    </footer>
    <!-- The passkey re-check, opened by an action that needs it (#377). -->
    <AdminPasskeyCheck />
  </div>
</template>

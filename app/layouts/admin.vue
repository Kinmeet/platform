<script setup lang="ts">
// The admin screens' layout (APP-06, #208): a small bar with the way home, who is signed in and
// a way to sign out, so a volunteer on a shared or family computer can end the session rather
// than leave it running until it expires. The admin pages are never indexed: the server says so
// in a header too, and this sets it once for every page that uses the layout.
const { t, te } = useI18n()

useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] })

// Who is signed in (#174). Read in the browser, like the rest of the admin data; if it can't be
// read, the bar just leaves it out and Sign out still works.
const { data: me } = useFetch<{ ok: true; name: string }>('/api/admin/me', {
  server: false,
  key: 'admin:me',
})

const signingOut = ref(false)
const problem = ref<string | null>(null)

/**
 * Signs out with the same post the form makes without JavaScript, then loads the home page
 * afresh, so nothing read on the admin screens stays in the page's memory.
 */
async function signOut() {
  if (signingOut.value) return
  signingOut.value = true
  problem.value = null
  try {
    await $fetch('/api/auth/sign-out', { method: 'POST' })
    await navigateTo('/', { external: true, replace: true })
  } catch (failure) {
    problem.value = refusalMessage(refusalOf(failure), { t, te })
    signingOut.value = false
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
        <NuxtLink to="/admin">{{ t('admin.bar.home') }}</NuxtLink>
        <p v-if="me?.name">
          {{ t('admin.bar.signed_in_as', { name: me.name }) }}
        </p>
        <form method="post" action="/api/auth/sign-out" @submit.prevent="signOut">
          <UButton
            type="submit"
            variant="outline"
            :loading="signingOut"
            :label="t('admin.bar.sign_out')"
          />
        </form>
      </div>
    </header>
    <div role="alert">
      <p v-if="problem" class="px-4 py-2">{{ problem }}</p>
    </div>
    <main id="main" class="site__main" tabindex="-1">
      <slot />
    </main>
  </div>
</template>

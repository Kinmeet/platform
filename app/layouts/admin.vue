<script setup lang="ts">
// The admin screens' layout (APP-06, #208), as a dashboard: a sidebar that names every area the
// person may open, grouped by what it is for, and a top bar with where they are, who is signed in
// and a way to sign out, so a volunteer on a shared or family computer can end the session rather
// than leave it running until it expires. On a phone the sidebar opens from the top bar. The admin
// pages are never indexed: the server says so in a header too, and this sets it once for every
// page that uses the layout.
import type { BreadcrumbItem, NavigationMenuItem } from '@nuxt/ui'
import { SOURCE_CODE_URL, footerNav, linkHref, liveLinks } from '#shared/site-nav'

const { t } = useI18n()
const route = useRoute()

useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] })

// Who is signed in and what they may open (#174). Read in the browser, like the rest of the admin
// data, under the admin home's own key, so the two share one request. If it can't be read, the bar
// leaves the name out, the sidebar shows only the overview, and Sign out still works. The server
// checks every permission again; the sidebar only saves a click that would end at a refusal.
const { data: me } = useFetch<{
  name: string
  permissions: string[]
  safeguardingUnopened?: number | 'unknown' | null
}>('/api/admin/me', { server: false, key: 'admin:me' })
const can = (permission: string) => me.value?.permissions?.includes(permission) ?? false

// The statement and the privacy notice stay in reach on the admin screens too (Robin, #249).
const footerLinks = liveLinks(footerNav).filter((link) =>
  ['data', 'accessibility'].includes(link.id),
)

/**
 * Whether an entry is the current area, by one rule for both sidebars: the path is the entry's
 * own or below it, so a role's own page marks Roles. An `exact` entry (the overview, and the
 * directory, which the org chart sits below) marks only its own path.
 */
function isCurrentPath(to: string, exact = false) {
  return route.path === to || (!exact && route.path.startsWith(`${to}/`))
}

/** One sidebar entry: a path, its words and its icon, marked when it is the current area. */
function entry(
  key: string,
  to: string,
  icon: string,
  { exact, active, ...extra }: NavigationMenuItem = {},
) {
  return {
    label: t(`admin.shell.nav.${key}`),
    to,
    icon,
    active: active || isCurrentPath(to, exact === true),
    ...extra,
  } satisfies NavigationMenuItem
}

// The areas, grouped by purpose (the founder's ruling): say hello, applications and safeguarding
// are separate areas, and there is no general forms entry. A form's own pages light up the area
// they belong to, which the page says through `useAdminArea`.
const area = useAdminArea()
// A page that sets the area sets it again once loaded; leaving it clears it first. A change to
// the query alone (a view or filter on the same page, #387) stays in the same area.
const removeGuard = useRouter().beforeEach((to, from) => {
  if (to.path !== from.path) area.value = null
})
onUnmounted(removeGuard)
const unopened = computed(() => me.value?.safeguardingUnopened)
const waitingCount = computed(() =>
  typeof unopened.value === 'number' && unopened.value > 0 ? unopened.value : null,
)
const navigation = computed<NavigationMenuItem[][]>(() => {
  const groups: NavigationMenuItem[][] = [
    [entry('overview', '/admin', 'i-lucide-layout-dashboard', { exact: true })],
  ]
  const inbox: NavigationMenuItem[] = []
  // Say hello needs only `submissions.read`, so the central team, who read but don't edit forms,
  // can find it too (Theo, #397). Applications still read the forms list, which needs `forms.edit`.
  if (can('submissions.read')) {
    inbox.push(
      entry('hello', '/admin/hello', 'i-lucide-message-circle-heart', {
        active: area.value === 'hello',
      }),
    )
  }
  if (can('forms.edit')) {
    inbox.push(
      entry('applications', '/admin/applications', 'i-lucide-clipboard-list', {
        active: area.value === 'applications',
      }),
    )
  }
  if (can('submissions.read')) {
    inbox.push(entry('reviews', '/admin/forms/reviews', 'i-lucide-list-checks'))
  }
  if (inbox.length) groups.push([{ label: t('admin.shell.groups.inbox'), type: 'label' }, ...inbox])

  if (can('safeguarding.read')) {
    // The count is a reminder, never the way in: the entry shows whatever the count says (#244).
    const waiting = typeof unopened.value === 'number' && unopened.value > 0
    groups.push([
      { label: t('admin.shell.groups.safeguarding'), type: 'label' },
      entry('safeguarding', '/admin/safeguarding', 'i-lucide-shield-check', {
        slot: waiting ? ('safeguarding' as const) : undefined,
      }),
    ])
  }

  const people: NavigationMenuItem[] = []
  if (can('people.read')) {
    people.push(
      entry('people', '/admin/people', 'i-lucide-users'),
      entry('groups', '/admin/groups', 'i-lucide-tent-tree'),
    )
  }
  if (can('directory.read')) {
    people.push(
      entry('directory', '/admin/directory', 'i-lucide-book-user', { exact: true }),
      entry('org_chart', '/admin/directory/org-chart', 'i-lucide-network'),
    )
  }
  if (people.length)
    groups.push([{ label: t('admin.shell.groups.people'), type: 'label' }, ...people])

  // The words the public site shows about volunteering (ADR-0020).
  if (can('volunteer_roles.edit')) {
    groups.push([
      { label: t('admin.shell.groups.website'), type: 'label' },
      entry('roles', '/admin/roles', 'i-lucide-id-card'),
    ])
  }

  const signIn: NavigationMenuItem[] = []
  if (can('apps.manage')) signIn.push(entry('apps', '/admin/apps', 'i-lucide-app-window'))
  signIn.push(entry('passkey', '/admin/passkey', 'i-lucide-key-round'))
  groups.push([{ label: t('admin.shell.groups.sign_in'), type: 'label' }, ...signIn])
  return groups
})

// Where the person is, for the top bar: the overview, then the area, as links. The page's own
// heading says the rest, so the trail never repeats it.
const areaOfPath: [string, string][] = [
  ['/admin/hello', 'hello'],
  ['/admin/applications', 'applications'],
  ['/admin/forms/reviews', 'reviews'],
  ['/admin/safeguarding', 'safeguarding'],
  ['/admin/people', 'people'],
  ['/admin/groups', 'groups'],
  // Before the directory, whose path it starts with.
  ['/admin/directory/org-chart', 'org_chart'],
  ['/admin/directory', 'directory'],
  ['/admin/roles', 'roles'],
  ['/admin/apps', 'apps'],
  ['/admin/passkey', 'passkey'],
]
const areaPaths: Record<string, string> = Object.fromEntries(
  areaOfPath.map(([path, key]) => [key, path]),
)
const breadcrumb = computed<BreadcrumbItem[]>(() => {
  const overview = { label: t('admin.shell.nav.overview'), to: '/admin' }
  const found = areaOfPath.find(
    ([path]) => route.path === path || route.path.startsWith(`${path}/`),
  )?.[1]
  const key = found ?? area.value
  if (!key) return [overview]
  return [overview, { label: t(`admin.shell.nav.${key}`), to: areaPaths[key] }]
})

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

// Nothing is remembered between visits (`persistent` off), so the layout sets no cookie and
// writes nothing to storage.

// The wide screen's sidebar can be narrowed to its icons; the phone menu closes once a link in it
// is followed.
const collapsed = ref(false)

// After moving to another admin page in the browser, focus goes to the new page's heading, so a
// screen reader reads where the person now is and the next Tab starts in the page (Robin, #372).
// A page that has already put focus inside itself keeps it; the first load is left alone.
/** Puts focus on the page's heading, unless the page already put it somewhere inside itself. */
function focusPage() {
  const main = document.getElementById('main')
  if (!main || main.contains(document.activeElement)) return
  const heading = main.querySelector<HTMLElement>('h1')
  if (heading && !heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
  ;(heading ?? main).focus({ preventScroll: true })
}
if (import.meta.client) {
  let loaded = false
  // A page with child pages that open over it (people and a person) counts as one page: opening or
  // closing a child leaves focus to the page, which puts it in the slide-over or back on its row.
  let shownPage = route.matched[0]?.path
  const removePageHook = useNuxtApp().hook('page:finish', () => {
    const page = route.matched[0]?.path
    const samePage = page === shownPage
    shownPage = page
    if (!loaded) {
      loaded = true
      return
    }
    if (samePage) return
    nextTick(() => {
      // A page that opened in a slide-over (a person, adding a person) has put focus in it.
      if (document.querySelector('[role="dialog"][data-state="open"]')) return
      focusPage()
    })
  })
  onUnmounted(removePageHook)
}

// The phone menu closes once a link in it is followed. Closing would hand focus back to the menu
// button; after a link, it goes to the new page's heading instead (Robin, #372).
const menuOpen = ref(false)
let closedByLink = false
watch(
  () => route.fullPath,
  () => {
    if (menuOpen.value) closedByLink = true
    menuOpen.value = false
  },
)
function onMenuCloseAutoFocus(event: Event) {
  if (!closedByLink) return
  closedByLink = false
  event.preventDefault()
  nextTick(focusPage)
}
</script>

<template>
  <UDashboardGroup :persistent="false" class="admin-shell">
    <SkipLink />
    <aside
      class="admin-shell__sidebar hidden lg:flex"
      :class="collapsed ? 'w-18' : 'w-64'"
      :aria-label="t('admin.shell.sidebar_aside')"
    >
      <AdminSidebar
        :navigation="navigation"
        :collapsed="collapsed"
        :name="me?.name"
        :unopened="waitingCount"
      />
    </aside>
    <!-- On a phone, the same menu slides over the page from the top bar's menu button. -->
    <USlideover
      v-model:open="menuOpen"
      :content="{ onCloseAutoFocus: onMenuCloseAutoFocus }"
      side="left"
      :title="t('admin.shell.sidebar_label')"
      :ui="{
        content: 'max-w-72 bg-(--colour-sand)',
        // The menu's own top row has the way home; the close button sits at its end.
        header: 'absolute end-2 top-3 z-10 border-0 p-0 sm:p-0 min-h-0',
        title: 'sr-only',
        body: 'p-0 sm:p-0 flex flex-col',
      }"
    >
      <template #body>
        <AdminSidebar :navigation="navigation" :name="me?.name" :unopened="waitingCount" />
      </template>
    </USlideover>

    <UDashboardPanel id="admin-page" :ui="{ body: 'gap-0 sm:gap-0 p-0 sm:p-0' }">
      <template #header>
        <UDashboardNavbar
          :as="{ root: 'header', title: 'div' }"
          :toggle="false"
          :ui="{ root: 'bg-(--colour-cream) gap-3', right: 'gap-3' }"
        >
          <template #leading>
            <UButton
              class="lg:hidden"
              icon="i-lucide-menu"
              color="neutral"
              variant="ghost"
              square
              :aria-label="t('admin.shell.open_menu')"
              @click="menuOpen = true"
            />
            <UButton
              class="hidden lg:inline-flex"
              :icon="collapsed ? 'i-lucide-panel-left-open' : 'i-lucide-panel-left-close'"
              color="neutral"
              variant="ghost"
              square
              :aria-label="t('admin.shell.narrow_menu')"
              :aria-pressed="collapsed"
              @click="collapsed = !collapsed"
            />
          </template>
          <template #title>
            <!-- On a phone the bar has room for one place, not a trail cut to "Overv… > Peo…",
                 so only the current one shows; the menu has the overview (D20). The earlier
                 places are hidden from screen readers too, on purpose: the menu is the way
                 there, so don't bring them back with visibility tricks. -->
            <UBreadcrumb
              :items="breadcrumb"
              :aria-label="t('admin.shell.breadcrumb_label')"
              :ui="{
                link: 'text-base font-semibold',
                separatorIcon: 'size-4',
                item: 'max-sm:not-last:hidden',
                separator: 'max-sm:hidden',
              }"
            />
          </template>
          <template #right>
            <form method="post" action="/api/auth/sign-out" @submit.prevent="signOut">
              <UButton
                ref="signOutButton"
                type="submit"
                size="sm"
                variant="outline"
                icon="i-lucide-log-out"
                :loading="signingOut"
                :label="t('admin.bar.sign_out')"
              />
            </form>
          </template>
        </UDashboardNavbar>
      </template>

      <template #body>
        <main id="main" class="admin-shell__content" tabindex="-1">
          <div role="alert">
            <p v-if="refused" class="border-b border-default bg-(--colour-sand) px-6 py-3">
              {{ t('admin.bar.sign_out_failed') }}
            </p>
          </div>
          <slot />
        </main>
        <footer class="admin-shell__footer">
          <nav :aria-label="t('site.nav.footer_label')" class="flex flex-wrap gap-x-6 gap-y-2">
            <NuxtLink v-for="link in footerLinks" :key="link.id" :to="linkHref(link)">
              {{ t(`site.nav.${link.id}`) }}
            </NuxtLink>
          </nav>
          <i18n-t keypath="site.footer.source" tag="p" class="mt-2" scope="global">
            <template #link>
              <a :href="SOURCE_CODE_URL">{{ t('site.footer.source_link') }}</a>
            </template>
          </i18n-t>
        </footer>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>

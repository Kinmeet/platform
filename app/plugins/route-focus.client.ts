// After moving to another page in the browser, focus goes to the new page's h1 (or main, if it
// has none), so a screen reader reads where the person now is and the next Tab starts in the
// page, rather than on a link that has gone (WCAG 2.4.3). It uses the admin layout's helper
// (focusPage in utils/focus.ts, #372), so public and admin pages behave alike. NuxtRouteAnnouncer
// isn't used: it writes an inline style, which the CSP refuses.
//
// The first load is left alone, as is a move within the same page or to a #section (the browser
// takes focus there). A page that has already put focus inside itself keeps it. The admin layout
// moves focus itself, after its own checks for slide-overs, so its pages are left to it.
export default defineNuxtPlugin((nuxtApp) => {
  const router = useRouter()
  let shownPath: string | undefined

  nuxtApp.hook('page:finish', () => {
    const route = router.currentRoute.value
    const previous = shownPath
    shownPath = route.path
    if (previous === undefined || previous === route.path || route.hash) return
    if (route.path === '/admin' || route.path.startsWith('/admin/')) return
    nextTick(focusPage)
  })
})

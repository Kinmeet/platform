<script setup lang="ts">
// A light-hearted cookie note on public pages (#366). The site sets no
// tracking cookies, so no consent banner is needed; the founder wanted one
// anyway, to say so. It is not a dialog: it never takes focus or blocks the
// page. On wide screens it floats in a corner; on phones and when zoomed in
// it sits in the page just above the footer (cookie-note.css), below the
// fold, so it neither covers anything nor pushes the page down when it
// appears after the app loads.
//
// Closing it is remembered in sessionStorage, never a cookie, so it lasts
// until the tab is closed and leaves nothing behind on a shared device.
// Nothing is sent anywhere.
//
// While it floats, its height (plus its gap from the window's edge) is kept
// in --cookie-note-space on <html>, so the page can scroll focused controls
// and the footer's last links clear of it (WCAG 2.4.11).
import { privacyPage } from '#shared/pages/privacy'
import { hasPage } from '#shared/site-nav'

const STORAGE_KEY = 'kinmeet-cookie-note-closed'
const SPACE_VAR = '--cookie-note-space'

const { t } = useI18n()
// The privacy notice link waits for its page, as on Say hello: a draft page has no public link.
const privacyLink = hasPage(privacyPage.path)
const open = ref(false)
const section = useTemplateRef<HTMLElement>('section')
let observer: ResizeObserver | undefined

// Also runs while the note sits in the page on phones. The variable is only used inside the
// wide-screen media query, so there it does nothing.
function measure() {
  const element = section.value
  if (!element) return
  const offset = window.innerHeight - element.getBoundingClientRect().bottom
  const space = element.offsetHeight + Math.max(offset, 0)
  document.documentElement.style.setProperty(SPACE_VAR, `${Math.ceil(space)}px`)
}

function stopMeasuring() {
  observer?.disconnect()
  observer = undefined
  document.documentElement.style.removeProperty(SPACE_VAR)
}

watch(section, (element) => {
  stopMeasuring()
  if (!element || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(measure)
  observer.observe(element)
})

onMounted(() => {
  try {
    open.value = sessionStorage.getItem(STORAGE_KEY) !== 'yes'
  } catch {
    // Storage can be switched off. Show the note; closing then lasts for this page only.
    open.value = true
  }
})

onBeforeUnmount(stopMeasuring)

function close() {
  open.value = false
  try {
    sessionStorage.setItem(STORAGE_KEY, 'yes')
  } catch {
    // Nothing to do: the note stays closed until the next page load.
  }
  // The button that had focus has gone, so give focus to the page's content.
  document.getElementById('main')?.focus()
}
</script>

<template>
  <section v-if="open" ref="section" class="cookie-note" aria-labelledby="cookie-note-title">
    <UIcon name="i-lucide-cookie" class="cookie-note__icon" aria-hidden="true" />
    <div class="cookie-note__text">
      <p id="cookie-note-title" class="cookie-note__title">{{ t('site.cookie_note.title') }}</p>
      <p>{{ t('site.cookie_note.body') }}</p>
      <i18n-t
        v-if="privacyLink"
        keypath="site.cookie_note.privacy"
        tag="p"
        class="small"
        scope="global"
      >
        <template #link>
          <NuxtLink :to="privacyPage.path">{{ t('site.cookie_note.privacy_link') }}</NuxtLink>
        </template>
      </i18n-t>
    </div>
    <button type="button" class="button button--small button--primary" @click="close">
      {{ t('site.cookie_note.close') }}
    </button>
  </section>
</template>

<script setup lang="ts">
// A light-hearted cookie note on public pages (#366). The site sets no
// tracking cookies, so no consent banner is needed; the founder wanted one
// anyway, to say so. It starts as a small "About cookies" button that rides in
// the bottom corner while the page scrolls and comes to rest over the end of
// the page, just above the footer (a sticky dock that takes no room,
// cookie-note.css). Pressing it grows the button into the note; "Fair enough"
// puts it away for the visit. It never takes focus on its own or blocks the
// page, and the footer never makes room for it, so the footer stays the same
// size.
//
// Closing it is remembered in sessionStorage, never a cookie, so it lasts
// until the tab is closed and leaves nothing behind on a shared device.
// Nothing is sent anywhere.
//
// Its height (plus its gap from the window's edge) is kept in
// --cookie-note-space on <html>, so the page scrolls focused controls clear of
// it (WCAG 2.4.11). While the note is open, the same room is kept in
// --cookie-note-room at the end of the page's last section, so the open note
// never covers the last of the content where it rests.
import { privacyPage } from '#shared/pages/privacy'
import { hasPage } from '#shared/site-nav'

const STORAGE_KEY = 'kinmeet-cookie-note-closed'
const SPACE_VAR = '--cookie-note-space'
const ROOM_VAR = '--cookie-note-room'
const DOCK_VAR = '--cookie-note-dock'
// How long the button takes to grow into the note, or shrink back.
const MORPH_MS = 320

const { t } = useI18n()
// The privacy notice link waits for its page, as on Say hello: a draft page has no public link.
const privacyLink = hasPage(privacyPage.path)
// Shown only once the app has loaded and checked sessionStorage.
const shown = ref(false)
// Room kept at the end of the page for the button to rest in (cookie-note.css). It stays for
// as long as this layout does, even after "Fair enough", so closing never moves the page.
const reserved = ref(false)
const open = ref(false)
const shell = useTemplateRef<HTMLElement>('shell')
const toggle = useTemplateRef<HTMLButtonElement>('toggle')
const panel = useTemplateRef<HTMLElement>('panel')
const dock = useTemplateRef<HTMLElement>('dock')
let observer: ResizeObserver | undefined

function measure() {
  const element = shell.value
  if (!element) return
  const gap = parseFloat(getComputedStyle(element).bottom) || 0
  const space = `${Math.ceil(element.offsetHeight + gap)}px`
  document.documentElement.style.setProperty(SPACE_VAR, space)
  // Once opened, the room stays (after hiding and "Fair enough" too), so the page never moves.
  if (open.value) document.documentElement.style.setProperty(ROOM_VAR, space)
}

function stopMeasuring() {
  observer?.disconnect()
  observer = undefined
  document.documentElement.style.removeProperty(SPACE_VAR)
}

watch(shell, (element) => {
  stopMeasuring()
  if (!element || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(measure)
  observer.observe(element)
})

onMounted(() => {
  try {
    shown.value = sessionStorage.getItem(STORAGE_KEY) !== 'yes'
  } catch {
    // Storage can be switched off. Show it; closing then lasts for this page only.
    shown.value = true
  }
  reserved.value = shown.value
})

onBeforeUnmount(() => {
  stopMeasuring()
  document.documentElement.style.removeProperty(ROOM_VAR)
  document.documentElement.style.removeProperty(DOCK_VAR)
})

/**
 * Switch between the button and the note, growing or shrinking the shell from
 * its old size to its new one (a FLIP animation with the Web Animations API,
 * so no inline style attribute is written). Skipped when motion is reduced.
 */
async function morph(next: boolean) {
  const element = shell.value
  const before = element?.getBoundingClientRect()
  open.value = next
  await nextTick()
  const after = element?.getBoundingClientRect()
  if (!element || !before || !after || typeof element.animate !== 'function') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const timing = { duration: MORPH_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
  // A second press during the morph starts afresh. The old animation's handlers are cleared
  // first, because its cancel event arrives later and would take the clip off the new one.
  for (const animation of element.getAnimations({ subtree: true })) {
    animation.onfinish = animation.oncancel = null
    animation.cancel()
  }
  element.classList.add('is-morphing')
  const growing = element.animate(
    [
      { width: `${before.width}px`, height: `${before.height}px` },
      { width: `${after.width}px`, height: `${after.height}px` },
    ],
    timing,
  )
  element.querySelector('.cookie-note__content')?.animate([{ opacity: 0 }, { opacity: 1 }], {
    ...timing,
    duration: MORPH_MS * 0.6,
    delay: MORPH_MS * 0.4,
    fill: 'backwards',
  })
  growing.onfinish = growing.oncancel = () => element.classList.remove('is-morphing')
}

async function expand() {
  await morph(true)
  // Move to the note, so a screen reader reads it and Tab carries on inside it. Without
  // preventScroll the window would jump to where the note rests above the footer.
  panel.value?.focus({ preventScroll: true })
}

async function collapse() {
  await morph(false)
  toggle.value?.focus({ preventScroll: true })
}

function close() {
  // In a short window the dock is in the page (cookie-note.css): it keeps its height after
  // closing, so the page doesn't move.
  const height = dock.value?.offsetHeight
  if (height) document.documentElement.style.setProperty(DOCK_VAR, `${height}px`)
  shown.value = false
  open.value = false
  try {
    sessionStorage.setItem(STORAGE_KEY, 'yes')
  } catch {
    // Nothing to do: the note stays closed until the next page load.
  }
  // The button that had focus has gone, so focus stays at the note's place in the page: Tab
  // goes on to the footer, Shift+Tab back into the content. Without preventScroll the window
  // would jump to where the dock is.
  dock.value?.focus({ preventScroll: true })
}
</script>

<template>
  <!-- The dock takes no room itself: the button rests in room kept inside the page's own
       last section, so it never gets a band of its own. -->
  <div v-if="reserved" ref="dock" class="cookie-note-dock" tabindex="-1">
    <!-- A landmark of its own, so a screen reader moving by region finds the button: the dock
         sits between main and the footer, outside both. -->
    <aside
      v-if="shown"
      ref="shell"
      class="cookie-note"
      :class="{ 'is-open': open }"
      :aria-label="t('site.cookie_note.label')"
    >
      <section
        v-if="open"
        id="cookie-note-panel"
        ref="panel"
        class="cookie-note__content cookie-note__panel"
        aria-labelledby="cookie-note-title"
        tabindex="-1"
        @keydown.esc.stop="collapse"
      >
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
        <button
          type="button"
          class="cookie-note__hide"
          :aria-label="t('site.cookie_note.hide')"
          @click="collapse"
        >
          <UIcon name="i-lucide-x" aria-hidden="true" />
        </button>
        <button type="button" class="button button--small button--primary" @click="close">
          {{ t('site.cookie_note.close') }}
        </button>
      </section>
      <button
        v-else
        ref="toggle"
        type="button"
        class="cookie-note__content cookie-note__toggle"
        aria-expanded="false"
        @click="expand"
      >
        <UIcon name="i-lucide-cookie" class="cookie-note__icon" aria-hidden="true" />
        <span>{{ t('site.cookie_note.open') }}</span>
      </button>
    </aside>
  </div>
</template>

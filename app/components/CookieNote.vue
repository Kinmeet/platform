<script setup lang="ts">
// A light-hearted cookie note on public pages (#366). The site sets no
// tracking cookies, so no consent banner is needed; the founder wanted one
// anyway, to say so. It is not a dialog: it never takes focus or blocks the
// page. On wide screens it floats in a corner; on phones and when zoomed in
// it sits in the page under the header (cookie-note.css).
//
// Closing it is remembered in sessionStorage, never a cookie, so it lasts
// until the tab is closed and leaves nothing behind on a shared device. The
// privacy notice says so. Nothing is sent anywhere.
const STORAGE_KEY = 'kinmeet-cookie-note-closed'

const { t } = useI18n()
const open = ref(false)

onMounted(() => {
  try {
    open.value = sessionStorage.getItem(STORAGE_KEY) !== 'yes'
  } catch {
    // Storage can be switched off. Show the note; closing then lasts for this page only.
    open.value = true
  }
})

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
  <section v-if="open" class="cookie-note" aria-labelledby="cookie-note-title">
    <UIcon name="i-lucide-cookie" class="cookie-note__icon" aria-hidden="true" />
    <div class="cookie-note__text">
      <p id="cookie-note-title" class="cookie-note__title">{{ t('site.cookie_note.title') }}</p>
      <p>{{ t('site.cookie_note.body') }}</p>
      <i18n-t keypath="site.cookie_note.privacy" tag="p" class="small" scope="global">
        <template #link>
          <NuxtLink to="/privacy">{{ t('site.cookie_note.privacy_link') }}</NuxtLink>
        </template>
      </i18n-t>
    </div>
    <button type="button" class="button button--small button--primary" @click="close">
      {{ t('site.cookie_note.close') }}
    </button>
  </section>
</template>

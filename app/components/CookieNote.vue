<script setup lang="ts">
// A light-hearted cookie note on public pages (#366). The site sets no
// tracking cookies, so no consent banner is needed; the founder wanted one
// anyway, to say so. It is not a dialog: it never takes focus or blocks the
// page. Closing it is remembered in this browser's own storage, never in a
// cookie, and nothing is sent anywhere.
const STORAGE_KEY = 'kinmeet-cookie-note-closed'

const { t } = useI18n()
const open = ref(false)

onMounted(() => {
  try {
    open.value = localStorage.getItem(STORAGE_KEY) !== 'yes'
  } catch {
    // Storage can be switched off. Show the note; closing then lasts for this page only.
    open.value = true
  }
})

function close() {
  open.value = false
  try {
    localStorage.setItem(STORAGE_KEY, 'yes')
  } catch {
    // Nothing to do: the note stays closed until the next page load.
  }
}
</script>

<template>
  <section v-if="open" class="cookie-note" :aria-label="t('site.cookie_note.label')">
    <UIcon name="i-lucide-cookie" class="cookie-note__icon" aria-hidden="true" />
    <div class="cookie-note__text">
      <p class="cookie-note__title">{{ t('site.cookie_note.title') }}</p>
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

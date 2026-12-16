<script setup lang="ts">
// The way on from a "confirm it's you" refusal (#377): opens the passkey re-check on this page
// rather than sending the person away. Once confirmed, the page's data is read again (a list
// that needed the re-check now loads) and the button says they can try again.
const { t } = useI18n()
const confirmed = ref(false)
const said = useTemplateRef<HTMLElement>('said')

async function check() {
  if (!(await askForPasskey())) return
  confirmed.value = true
  await refreshNuxtData()
  // The button has gone, so its focus would be lost: it goes to what the page says now, which
  // is also what a screen reader reads next (WCAG 2.4.3), once the modal has closed.
  await nextTick()
  if (said.value) givePasskeyCheckFocusTo(said.value)
}
</script>

<template>
  <p v-if="confirmed" ref="said" role="status" tabindex="-1">
    {{ t('passkey.check.confirmed') }}
  </p>
  <UButton
    v-else
    color="neutral"
    variant="outline"
    size="sm"
    icon="i-lucide-key-round"
    :label="t('passkey.check.open_button')"
    @click="check"
  />
</template>

<script setup lang="ts">
// The way on from a "confirm it's you" refusal (#377): opens the passkey re-check on this page
// rather than sending the person away. Once confirmed, the page's data is read again (a list
// that needed the re-check now loads) and the button says they can try again.
const { t } = useI18n()
const confirmed = ref(false)

async function check() {
  if (!(await askForPasskey())) return
  confirmed.value = true
  await refreshNuxtData()
}
</script>

<template>
  <p v-if="confirmed" role="status">{{ t('passkey.check.confirmed') }}</p>
  <UButton
    v-else
    color="neutral"
    variant="outline"
    size="sm"
    icon="i-lucide-key-round"
    :label="t('passkey.check.try_again_button')"
    @click="check"
  />
</template>

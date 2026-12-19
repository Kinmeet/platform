<script setup lang="ts">
// A refusal from the people or groups routes (#230), in words, with the way on: confirm with a
// passkey when the action needs it, or sign in again when the sign-in has ended. Given `retry`,
// a list or page that didn't load offers to try again when that could help (D6).
const props = defineProps<{ code: string; retry?: () => unknown }>()
const { t, te } = useI18n()
const route = useRoute()
const text = computed(() => peopleRefusal(props.code, { t, te }))
</script>

<template>
  <UAlert color="error" variant="subtle" :title="text">
    <template v-if="props.code === 'step_up_required'" #description>
      <AdminPasskeyCheckButton />
    </template>
    <template v-else-if="isSignedOut(props.code)" #description>
      <a :href="signInAgainLink(route.fullPath)">{{ t('admin.sign_in_again') }}</a>
    </template>
    <template v-if="props.retry && canTryAgain(props.code)" #actions>
      <UButton :label="t('forms.fill.try_again')" variant="outline" @click="props.retry()" />
    </template>
  </UAlert>
</template>

<script setup lang="ts">
// A refusal from the people or groups routes (#230), in words, with the way on: confirm with a
// passkey when the action needs it, or sign in again when the sign-in has ended.
const props = defineProps<{ code: string }>()
const { t, te } = useI18n()
const route = useRoute()
const text = computed(() => peopleRefusal(props.code, { t, te }))
</script>

<template>
  <UAlert color="error" variant="subtle" :title="text">
    <template v-if="props.code === 'step_up_required'" #description>
      <a :href="passkeyConfirmLink(route.fullPath)">{{ t('admin.people.confirm') }}</a>
    </template>
    <template v-else-if="isSignedOut(props.code)" #description>
      <a :href="signInAgainLink(route.fullPath)">{{ t('admin.sign_in_again') }}</a>
    </template>
  </UAlert>
</template>

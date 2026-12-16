<script setup lang="ts">
// The framed panel every sign-in page sits in (the `sign-in` layout). On the left, on wilder
// green: the wordmark, a sticker saying who the page is for, the page's heading and a short
// intro. On the right, on white: the one thing to do. On a phone the green part sits on top.
// The intro can be words (`intro`) or richer content (the `intro` slot).
defineProps<{ title: string; intro?: string }>()

const { t } = useI18n()
</script>

<template>
  <div class="sign-in-shell">
    <div class="sign-in-shell__aside on-dark">
      <NuxtLink to="/" class="sign-in-shell__home">
        <SiteWordmark />
      </NuxtLink>
      <div class="sign-in-shell__heading">
        <span class="sticker">{{ t('signInShell.sticker') }}</span>
        <h1>{{ title }}</h1>
        <div v-if="intro || $slots.intro" class="sign-in-shell__intro">
          <slot name="intro">
            <p>{{ intro }}</p>
          </slot>
        </div>
      </div>
    </div>
    <div class="sign-in-shell__body">
      <slot />
    </div>
  </div>
</template>

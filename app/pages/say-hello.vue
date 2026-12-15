<script setup lang="ts">
// Say hello (#14), drawn by the forms engine from its stored form (ADR-0011 phase 4): what to call
// you, an address to reply to and a message, nothing else. Its questions are in the builder; the
// notes above it are fixed text, since its purpose and so its keeping time are fixed (P3). The
// route is a form page, so the spam check loads with it, and moving onto or off it loads a new
// document (#20).
import { privacyPage } from '#shared/pages/privacy'
import { hasPage } from '#shared/site-nav'

const { t } = useI18n()
// The privacy notice link waits for its page (Sprint 2), like the footer's.
const PRIVACY_PATH = privacyPage.path
const privacyLink = hasPage(PRIVACY_PATH)
</script>

<template>
  <FormsPage slug="hello" indexed>
    <!-- Both notes come before the questions (plan 6.3, go-live condition 2): danger first, then
         how the message is kept, which only matters while the form is there to send. -->
    <template #before="{ open }">
      <div class="note">
        <h2 class="text-lg font-semibold">{{ t('hello.danger.heading') }}</h2>
        <p>{{ t('hello.danger.body') }}</p>
      </div>
      <div v-if="open" class="note">
        <h2 class="text-lg font-semibold">{{ t('hello.kept.heading') }}</h2>
        <p>{{ t('hello.kept.body') }}</p>
        <p>{{ t('hello.kept.safety') }}</p>
        <i18n-t v-if="privacyLink" keypath="hello.kept.privacy" tag="p" scope="global">
          <template #link>
            <NuxtLink :to="PRIVACY_PATH">{{ t('hello.kept.privacy_link') }}</NuxtLink>
          </template>
        </i18n-t>
      </div>
    </template>
  </FormsPage>
</template>

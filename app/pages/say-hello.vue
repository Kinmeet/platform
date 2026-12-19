<script setup lang="ts">
// Say hello (#14), drawn by the forms engine from its stored form (ADR-0011 phase 4): what to call
// you, an address to reply to and a message, nothing else. Its questions are in the builder; the
// notes above it are fixed text, since its purpose and so its keeping time are fixed (P3). The
// route is a form page, so the spam check loads with it, and moving onto or off it loads a new
// document (#20).
import { privacyPage } from '#shared/pages/privacy'
import { hasPage } from '#shared/site-nav'
import { HELLO_ADDRESS } from '#shared/contact'

const { t } = useI18n()
// The privacy notice link waits for its page (Sprint 2), like the footer's.
const PRIVACY_PATH = privacyPage.path
const privacyLink = hasPage(PRIVACY_PATH)
</script>

<template>
  <FormsPage
    slug="hello"
    indexed
    :contact="HELLO_ADDRESS"
    layout="card"
    :sent-title="t('hello.sent.title')"
  >
    <!-- Both notes come before the questions (plan 6.3, go-live condition 2): danger first, then
         how the message is kept. On a wide screen they sit beside the form, as before the engine
         (#308), but stay first in reading order. That second note is true only of messages
         sent through the form, so it shows only where the form can run: not when it can't load,
         and not with JavaScript off, when the page offers email instead (ADR-0018, #259). -->
    <template #before="{ hasForm }">
      <div class="note">
        <h2 class="forms-note__title">{{ t('hello.danger.heading') }}</h2>
        <p>{{ t('hello.danger.body') }}</p>
      </div>
      <ClientOnly v-if="hasForm">
        <div class="note">
          <h2 class="forms-note__title">{{ t('hello.kept.heading') }}</h2>
          <p>{{ t('hello.kept.body') }}</p>
          <p>{{ t('hello.kept.safety') }}</p>
          <i18n-t v-if="privacyLink" keypath="hello.kept.privacy" tag="p" scope="global">
            <template #link>
              <NuxtLink :to="PRIVACY_PATH">{{ t('hello.kept.privacy_link') }}</NuxtLink>
            </template>
          </i18n-t>
        </div>
      </ClientOnly>
    </template>
    <!-- How a reply comes, with no promise of when (B30): by email where one was given. -->
    <template #sent="{ again, replyTo }">
      <p>{{ replyTo ? t('hello.sent.reply') : t('hello.sent.no_reply') }}</p>
      <button type="button" class="button button--secondary self-start" @click="again">
        {{ t('hello.sent.again') }}
      </button>
    </template>
  </FormsPage>
</template>

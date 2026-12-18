<script setup lang="ts">
// The page shown for a missing page (W10, #18), and for any other error. Nuxt
// shows this in place of app.vue, so it sets the site head itself and wraps
// itself in the default layout. A link away clears the error (Nuxt does this
// on any navigation), and a link onto a form page loads a fresh document
// (#20). The say hello link waits for its page, like the header's. A page
// that failed to load offers to try again (A27): a plain link to the same
// address, so it loads the page afresh from the server, with or without
// JavaScript, and focus starts at the top of the new page as on any load.
import type { NuxtError } from '#app'
import { hasPage } from '#shared/site-nav'

const props = defineProps<{ error: NuxtError }>()
const { t } = useI18n()

const head = useSiteHead()
const uiLocale = useUiLocale()

const kind = computed(() => (props.error.statusCode === 404 ? 'not_found' : 'failed'))
const sayHello = hasPage('/say-hello')
const route = useRoute()
// The address without its fragment, since a link that only changes the fragment doesn't reload, and
// with one leading slash, so an address like "//elsewhere" can never become a link to another site.
const retryHref = computed(() => `/${route.fullPath.replace(/#.*$/, '').replace(/^\/+/, '')}`)

useHead({ title: () => t(`error_page.${kind.value}.page_title`) })
</script>

<template>
  <Html :lang="head.htmlAttrs?.lang">
    <Body>
      <UApp :locale="uiLocale" :toaster="null">
        <NuxtLayout name="default">
          <div class="error-page">
            <div class="patch error-page__patch">
              <p class="sticker">{{ t(`error_page.${kind}.sticker`) }}</p>
              <h1>{{ t(`error_page.${kind}.title`) }}</h1>
              <p class="lede">{{ t(`error_page.${kind}.body`) }}</p>
              <div class="error-page__links">
                <!-- A native link, not NuxtLink, so it is a full load (A27). -->
                <a v-if="kind === 'failed'" :href="retryHref" class="button button--primary">{{
                  t('error_page.try_again')
                }}</a>
                <NuxtLink
                  to="/"
                  :class="['button', kind === 'failed' ? 'button--secondary' : 'button--primary']"
                  >{{ t('error_page.home') }}</NuxtLink
                >
                <NuxtLink v-if="sayHello" to="/say-hello" class="button button--secondary">
                  {{ t('site.nav.say_hello') }}
                </NuxtLink>
              </div>
            </div>
          </div>
        </NuxtLayout>
      </UApp>
    </Body>
  </Html>
</template>
